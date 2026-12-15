import type { Game } from "../../../../../server/src/game/game.ts";
import type { Loot } from "../../../../../server/src/game/objects/loot.ts";
import type { Player } from "../../../../../server/src/game/objects/player.ts";
import { GameObjectDefs } from "../../../../../shared/defs/register.ts";
import { GameConfig, GasMode } from "../../../../../shared/gameConfig.ts";
import * as net from "../../../../../shared/net/net.ts";
import { math } from "../../../../../shared/utils/math.ts";
import { v2, type Vec2 } from "../../../../../shared/utils/v2.ts";
import type { BotProfile, BotSkill } from "../../arenaBots.ts";
import type { NavGrid } from "./botNav.ts";
import { nearestLoot, nearestVisibleEnemy } from "./botPerception.ts";

/** What a bot is doing */
export type BotState = "patrol" | "chase" | "attack" | "flee" | "heal";

/** What the brain needs from the match it plays in */
export interface BotWorld {
    game: Game;
    nav: NavGrid;
    /** true for a player the bot has to fight */
    isEnemy: (self: Player, other: Player) => boolean;
    /** random number in [0, 1), replaced in the tests to get the same game every time */
    rand: () => number;
}

/** Seconds between two decisions of a bot, the inputs stay as they are in between */
export const BOT_THINK_INTERVAL = 0.1;

/** Fewest seconds between two weapon switches, so a bot does not flicker between two guns */
const SWITCH_COOLDOWN = 1.2;
/** Seconds the bot knows it was hit (it does not heal while someone is shooting at it) */
const UNDER_FIRE_TIME = 2;
/** The bot sees at least this far, whatever the scope */
const MIN_VIEW_RANGE = 28;
/** Distance of the melee attack */
const MELEE_RANGE = 2.3;
/** Seconds without moving much before the bot gives up its path */
const STUCK_TIME = 0.6;
/** Distance to a loot that a bot takes it from */
const LOOT_SEARCH_RANGE = 30;
/** Seconds a patrol destination is kept at most */
const PATROL_TIME = 12;
/** How far from an enemy the destination of a hunting patrol is (the bot does not know exactly where it is) */
const HUNT_BLUR = 12;

function gaussian(rand: () => number) {
    // Box-Muller
    const u = 1 - rand();
    const v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** What the bot has to know about the gun in its hands */
interface GunInfo {
    slot: number;
    clip: number;
    reserve: number;
    maxClip: number;
    fireMode: "auto" | "single" | "burst";
    /** damage per second at the target if every shot hits */
    dps: number;
    /** distance up to which the gun is worth firing */
    range: number;
    bulletSpeed: number;
}

/**
 * The decisions of one bot. Every `BOT_THINK_INTERVAL` the manager calls `think`, which looks
 * at the world, picks a state (see `BotState`) and answers with the same `InputMsg` a human
 * client would send, so a bot plays by the rules of any other player.
 */
export class BotBrain {
    state: BotState = "patrol";
    readonly skill: BotSkill;

    private clock = 0;
    /** the enemy in sight right now */
    private visible?: Player;
    /** seconds the enemy has been in sight without a break */
    private seenFor = 0;
    private lostFor = Infinity;
    private lastSeenPos?: Vec2;
    private underFire = 0;
    private lastHealth: number;

    private path: Vec2[] = [];
    private pathGoal?: Vec2;
    private pathAt = -Infinity;
    private patrolGoal?: Vec2;
    private patrolAt = -Infinity;
    private fleeGoal?: Vec2;
    private fleeAt = -Infinity;

    private strafe = 1;
    private strafeUntil = 0;
    private aimError = 0;

    private lastPos: Vec2;
    private stuckFor = 0;
    private nudge?: { dir: Vec2; until: number };
    private lastSwitch = -Infinity;
    private lastHeal = -Infinity;
    private lastLoot = -Infinity;

    // what the current decision asks for, answered by `think` as an input message
    private moveDir?: Vec2;
    private aimDir?: Vec2;
    private fire = false;
    private inputs: number[] = [];
    private useItem = "";

    constructor(
        readonly player: Player,
        private readonly world: BotWorld,
        readonly profile: BotProfile,
    ) {
        this.skill = profile.skill;
        this.lastHealth = player.health;
        this.lastPos = v2.copy(player.pos);
    }

    /** Sends the bot walking to `goal` while it has nothing else to do (for whoever directs the bots) */
    patrolTo(goal: Vec2) {
        this.patrolGoal = v2.copy(goal);
        this.patrolAt = this.clock;
    }

    /** Forgets what it was doing: used when the bot dies or comes back */
    reset() {
        this.state = "patrol";
        this.visible = undefined;
        this.seenFor = 0;
        this.lostFor = Infinity;
        this.lastSeenPos = undefined;
        this.underFire = 0;
        this.path = [];
        this.pathGoal = undefined;
        this.patrolGoal = undefined;
        this.fleeGoal = undefined;
        this.nudge = undefined;
        this.stuckFor = 0;
        this.lastHealth = this.player.health;
        this.lastPos = v2.copy(this.player.pos);
    }

    /** The enemy the bot has in sight, for the tests and the debugging */
    get target(): Player | undefined {
        return this.visible;
    }

    think(dt: number): net.InputMsg {
        const player = this.player;
        const msg = new net.InputMsg();
        this.clock += dt;

        if (player.dead || player.downed) {
            this.reset();
            return msg;
        }

        this.moveDir = undefined;
        this.aimDir = undefined;
        this.fire = false;
        this.inputs = [];
        this.useItem = "";

        this.perceive(dt);
        const before = this.state;
        this.state = this.decide();
        // the bot stops healing when something shows up
        if (before === "heal" && this.state !== "heal" && player.actionType === GameConfig.Action.UseItem) {
            this.inputs.push(GameConfig.Input.Cancel);
        }

        switch (this.state) {
            case "attack":
                this.attack();
                break;
            case "chase":
                this.chase();
                break;
            case "flee":
                this.flee();
                break;
            case "heal":
                this.heal();
                break;
            case "patrol":
                this.patrol();
                break;
        }

        this.handleWeapons();
        this.checkStuck(dt);

        // the bot looks where it goes when it has nothing to look at
        const move = this.nudge && this.nudge.until > this.clock ? this.nudge.dir : this.moveDir;
        const aim = this.aimDir ?? move;
        if (aim) {
            msg.toMouseDir = v2.normalizeSafe(aim);
            msg.toMouseLen = this.visible ? v2.distance(player.pos, this.visible.pos) : 10;
        } else {
            msg.toMouseDir = v2.copy(player.dirNew);
        }
        if (move) {
            msg.touchMoveActive = true;
            msg.touchMoveDir = v2.normalizeSafe(move);
            msg.touchMoveLen = 255;
        }
        msg.shootHold = this.fire;
        msg.shootStart = this.fire;
        msg.inputs = this.inputs;
        msg.useItem = this.useItem;
        return msg;
    }

    //
    // Perception
    //

    private get health() {
        return this.player.health / GameConfig.player.health;
    }

    private get viewRange() {
        return Math.max(this.player.zoom, MIN_VIEW_RANGE);
    }

    private perceive(dt: number) {
        const player = this.player;
        const { game, isEnemy } = this.world;

        if (player.health < this.lastHealth - 0.01) this.underFire = UNDER_FIRE_TIME;
        else this.underFire = Math.max(0, this.underFire - dt);
        this.lastHealth = player.health;

        const seen = nearestVisibleEnemy(game, player, (other) => isEnemy(player, other), this.viewRange);
        if (seen) {
            if (seen !== this.visible) this.seenFor = 0;
            this.seenFor += dt;
            this.lostFor = 0;
            this.lastSeenPos = v2.copy(seen.pos);
        } else {
            this.seenFor = 0;
            this.lostFor += dt;
            if (this.lostFor > this.memory) this.lastSeenPos = undefined;
        }
        this.visible = seen;
    }

    /** Seconds a bot goes on to where it last saw an enemy */
    private get memory() {
        return 1.5 + 4 * this.skill.aggression;
    }

    //
    // Decision
    //

    private decide(): BotState {
        const { skill } = this;
        const player = this.player;
        const hp = this.health;
        const threat = this.visible;
        const engaged = threat !== undefined && this.seenFor >= skill.reactionTime;
        const threatDist = threat ? v2.distance(player.pos, threat.pos) : Infinity;

        if (hp < skill.fleeHealth && (threat || this.underFire > 0 || (this.state === "flee" && this.lostFor < 2))) {
            // cornered: an enemy right there is fought, not turned the back to
            const cornered = threatDist < 5 && skill.aggression >= 0.5;
            if (!cornered) return "flee";
        }

        if (this.healItem() && hp < skill.healHealth) {
            const busy = player.actionType === GameConfig.Action.UseItem;
            if (busy && this.state === "heal" && !threat) return "heal";
            if (!threat && this.underFire <= 0) return "heal";
        }

        if (threat) {
            if (engaged || this.state === "attack") return "attack";
            return "chase";
        }
        if (this.lastSeenPos) return "chase";
        return "patrol";
    }

    /** The item the bot uses to heal now, or undefined when it has none */
    private healItem(): "healthkit" | "bandage" | undefined {
        const inv = this.player.invManager;
        const hp = this.health;
        if (hp < 0.5 && inv.has("healthkit")) return "healthkit";
        if (inv.has("bandage")) return "bandage";
        if (inv.has("healthkit")) return "healthkit";
        return undefined;
    }

    //
    // States
    //

    private attack() {
        const player = this.player;
        const target = this.visible!;
        const gun = this.gunInfo(player.curWeapIdx);
        const dist = v2.distance(player.pos, target.pos);
        const toTarget = v2.sub(target.pos, player.pos);
        const engaged = this.seenFor >= this.skill.reactionTime;

        // the aim is a little off, drawn again every time the bot thinks
        this.aimError = (gaussian(this.world.rand) * this.skill.aimErrorDeg * Math.PI) / 180;
        const lead = gun ? (this.skill.predict * dist) / gun.bulletSpeed : 0;
        const predicted = v2.add(toTarget, v2.mul(target.moveVel, lead));
        this.aimDir = v2.rotate(v2.normalizeSafe(predicted), this.aimError);

        if (gun) {
            this.fire = engaged && gun.clip > 0 && dist <= gun.range;
            // a gun that fires one shot at a time needs a new press for each shot, which `think` sends
            this.moveInFight(target, dist, v2.normalizeSafe(toTarget), this.preferredDistance(gun));
        } else {
            // melee: get close and swing
            this.fire = engaged && dist <= MELEE_RANGE && player.curWeapIdx === GameConfig.WeaponSlot.Melee;
            this.goTo(target.pos, 0.5);
            this.moveDir = dist > MELEE_RANGE * 0.7 ? this.steer() : undefined;
        }
    }

    /** Where the bot likes to stand: close for a gun that is weak far away, farther for the others */
    private preferredDistance(gun: GunInfo) {
        const want = math.clamp(gun.range * 0.45, 7, 24);
        return want * (1.2 - 0.5 * this.skill.aggression);
    }

    /** Walks toward the enemy when too far, away when too close, and sideways in between */
    private moveInFight(target: Player, dist: number, toTarget: Vec2, preferred: number) {
        const player = this.player;

        if (dist > preferred * 1.25) {
            this.goTo(target.pos, 0.6);
            this.moveDir = this.steer();
            return;
        }

        const side = v2.perp(toTarget);
        if (this.clock > this.strafeUntil) {
            this.strafe = this.world.rand() < 0.5 ? -1 : 1;
            this.strafeUntil = this.clock + 0.7 + this.world.rand() * 1.1;
        }
        let dir = v2.mul(side, this.strafe);
        if (dist < preferred * 0.6) dir = v2.add(dir, v2.mul(toTarget, -1));

        // a wall or a tree in the way: the other side
        const nav = this.world.nav;
        if (nav.blockedAt(v2.add(player.pos, v2.mul(v2.normalizeSafe(dir), 2.5)))) {
            this.strafe = -this.strafe;
            this.strafeUntil = this.clock + 0.7;
            dir = v2.mul(side, this.strafe);
            if (nav.blockedAt(v2.add(player.pos, v2.mul(v2.normalizeSafe(dir), 2.5)))) dir = v2.mul(toTarget, 0.3);
        }
        this.moveDir = dir;
    }

    private chase() {
        const player = this.player;
        const target = this.visible;
        const goal = target?.pos ?? this.lastSeenPos;
        if (!goal) return;
        if (target) this.aimDir = v2.sub(target.pos, player.pos);

        if (!target && v2.distance(player.pos, goal) < 3) {
            // got there and found nobody: the search is over
            this.lastSeenPos = undefined;
            return;
        }
        this.goTo(goal, 0.6);
        this.moveDir = this.steer();
    }

    private flee() {
        const player = this.player;
        const enemy = this.visible?.pos ?? this.lastSeenPos;
        if (this.clock - this.fleeAt > 1.2 || !this.fleeGoal) {
            this.fleeAt = this.clock;
            this.fleeGoal = this.pickHideout(enemy);
        }
        if (this.fleeGoal) {
            this.goTo(this.fleeGoal, 1.2);
            this.moveDir = this.steer();
        }
        // no place found (or got there): straight away from the enemy
        if (!this.moveDir && enemy) this.moveDir = v2.sub(player.pos, enemy);
    }

    /** The free point around the bot that is the farthest from the enemy */
    private pickHideout(enemy: Vec2 | undefined): Vec2 | undefined {
        const player = this.player;
        const nav = this.world.nav;
        let best: Vec2 | undefined;
        let bestScore = -Infinity;
        const rand = this.world.rand;
        for (let i = 0; i < 10; i++) {
            const angle = (i / 10) * Math.PI * 2 + rand() * 0.3;
            const radius = 18 + rand() * 10;
            const point = v2.add(player.pos, v2.mul(v2.create(Math.cos(angle), Math.sin(angle)), radius));
            if (nav.blockedAt(point) || this.inGas(point)) continue;
            // never toward the enemy, far from it is better, and something between them better still
            let score = enemy ? v2.distance(point, enemy) : rand();
            if (enemy && score < v2.distance(player.pos, enemy) + 4) continue;
            if (enemy && !nav.lineClear(enemy, point)) score += 8;
            if (score > bestScore) {
                best = point;
                bestScore = score;
            }
        }
        return best;
    }

    private heal() {
        const player = this.player;
        const item = this.healItem();
        if (!item || player.actionType === GameConfig.Action.UseItem) return;
        // an item takes a few seconds, the same one is not asked again while the game takes it
        if (this.clock - this.lastHeal < 0.3) return;
        this.lastHeal = this.clock;
        this.useItem = item;
    }

    private patrol() {
        const player = this.player;
        const { game, nav } = this.world;
        const gas = game.gas;

        // out of the safe circle: go in, nothing else matters
        if (gas.mode !== GasMode.Inactive && v2.distance(player.pos, gas.posNew) > gas.radNew * 0.85) {
            this.goTo(gas.posNew, 1);
            this.moveDir = this.steer();
            return;
        }

        const loot = this.neededLoot();
        if (loot) {
            this.goTo(loot.pos, 0.8);
            this.moveDir = this.steer();
            if (v2.distance(player.pos, loot.pos) < player.rad + loot.rad && this.clock - this.lastLoot > 0.5) {
                this.lastLoot = this.clock;
                this.inputs.push(GameConfig.Input.Interact);
            }
            return;
        }

        const goal = this.patrolGoal;
        const reached = goal && v2.distance(player.pos, goal) < 3;
        if (!goal || reached || this.clock - this.patrolAt > PATROL_TIME) {
            this.patrolGoal = this.pickPatrolGoal();
            this.patrolAt = this.clock;
        }
        if (this.patrolGoal) {
            this.goTo(this.patrolGoal, 3);
            this.moveDir = this.steer();
        } else if (!nav.blockedAt(player.pos)) {
            this.moveDir = undefined;
        }
    }

    /** A place to walk to: where the enemies are, more or less, or any free place */
    private pickPatrolGoal(): Vec2 | undefined {
        const { game, nav, rand, isEnemy } = this.world;
        const player = this.player;

        if (rand() < this.skill.aggression) {
            const enemies = game.playerBarn.livingPlayers.filter((p) => !p.dead && isEnemy(player, p));
            if (enemies.length > 0) {
                const enemy = enemies[Math.floor(rand() * enemies.length)];
                const blur = v2.create((rand() - 0.5) * 2 * HUNT_BLUR, (rand() - 0.5) * 2 * HUNT_BLUR);
                return v2.add(enemy.pos, blur);
            }
        }
        for (let i = 0; i < 10; i++) {
            const point = nav.randomFreePos(rand);
            if (point && !this.inGas(point)) return point;
        }
        return undefined;
    }

    private inGas(pos: Vec2) {
        const gas = this.world.game.gas;
        return gas.mode !== GasMode.Inactive && v2.distance(pos, gas.posNew) > gas.radNew * 0.95;
    }

    /** A loot the bot needs: healing when it has none, ammo for a gun that has none */
    private neededLoot(): Loot | undefined {
        const player = this.player;
        const needHeal = !player.invManager.has("bandage") && !player.invManager.has("healthkit");
        const ammoNeeded = new Set<string>();
        for (const slot of [GameConfig.WeaponSlot.Primary, GameConfig.WeaponSlot.Secondary]) {
            const gun = this.gunInfo(slot);
            if (gun && gun.clip === 0 && gun.reserve === 0) {
                ammoNeeded.add((GameObjectDefs.typeToDef(player.weapons[slot].type, "gun")).ammo);
            }
        }
        if (!needHeal && ammoNeeded.size === 0) return undefined;

        return nearestLoot(this.world.game, player, LOOT_SEARCH_RANGE, (loot) => {
            const def = GameObjectDefs.typeToDefSafe(loot.type);
            if (!def) return false;
            if (def.type === "heal") return needHeal;
            return def.type === "ammo" && ammoNeeded.has(loot.type);
        });
    }

    //
    // Weapons
    //

    private gunInfo(slot: number): GunInfo | undefined {
        if (this.profile.meleeOnly) return undefined;
        const weapon = this.player.weapons[slot];
        if (!weapon?.type) return undefined;
        const def = GameObjectDefs.typeToDefSafe(weapon.type);
        if (!def || def.type !== "gun") return undefined;
        const bullet = GameObjectDefs.typeToDef(def.bulletType, "bullet");
        const reserve = this.player.invManager.isValid(def.ammo)
            ? this.player.invManager.get(def.ammo as Parameters<Player["invManager"]["get"]>[0])
            : 0;
        return {
            slot,
            clip: weapon.ammo,
            reserve,
            maxClip: def.maxClip,
            fireMode: def.fireMode,
            dps: (bullet.damage * (def.bulletCount || 1)) / Math.max(def.fireDelay, 0.05),
            range: Math.min(bullet.distance * 0.5, this.viewRange),
            bulletSpeed: bullet.speed,
        };
    }

    /** Picks the gun for the fight (or the knife when no gun has ammo) and reloads when it is safe */
    private handleWeapons() {
        const player = this.player;
        const dist = this.visible ? v2.distance(player.pos, this.visible.pos) : 15;

        let bestSlot: number = GameConfig.WeaponSlot.Melee;
        let bestScore = 0;
        for (const slot of [GameConfig.WeaponSlot.Primary, GameConfig.WeaponSlot.Secondary]) {
            const gun = this.gunInfo(slot);
            if (!gun || (gun.clip === 0 && gun.reserve === 0)) continue;
            let score = gun.dps * (dist <= gun.range ? 1 : Math.max(0.15, gun.range / dist));
            // an empty clip is a few seconds without shooting
            if (gun.clip === 0) score *= 0.15;
            if (score > bestScore) {
                bestScore = score;
                bestSlot = slot;
            }
        }

        const cur = player.curWeapIdx;
        if (
            cur !== bestSlot
            && (cur === GameConfig.WeaponSlot.Throwable || this.clock - this.lastSwitch > SWITCH_COOLDOWN)
        ) {
            this.lastSwitch = this.clock;
            this.inputs.push(
                bestSlot === GameConfig.WeaponSlot.Primary
                    ? GameConfig.Input.EquipPrimary
                    : bestSlot === GameConfig.WeaponSlot.Secondary
                    ? GameConfig.Input.EquipSecondary
                    : GameConfig.Input.EquipMelee,
            );
            return;
        }

        // reload a gun that is not full while nobody is around (the game reloads the last bullet by itself)
        const gun = this.gunInfo(cur);
        const busy = player.actionType !== GameConfig.Action.None;
        if (gun && !this.visible && !busy && gun.reserve > 0 && gun.clip < gun.maxClip * 0.6) {
            this.inputs.push(GameConfig.Input.Reload);
        }
    }

    //
    // Movement
    //

    /** Asks for a path to `goal`, kept for `replan` seconds unless the goal moves */
    private goTo(goal: Vec2, replan: number) {
        const moved = !this.pathGoal || v2.distance(goal, this.pathGoal) > 3;
        if (!moved && this.clock - this.pathAt < replan) return;

        this.pathGoal = v2.copy(goal);
        this.pathAt = this.clock;
        this.path = this.world.nav.findPath(this.player.pos, goal) ?? [];
    }

    /** The direction to the next point of the path, undefined at the end of it */
    private steer(): Vec2 | undefined {
        const player = this.player;
        const nav = this.world.nav;
        const path = this.path;
        while (path.length > 0 && v2.distance(player.pos, path[0]) < (path.length > 1 ? 1.5 : 1)) path.shift();
        if (path.length === 0) return undefined;
        if (path.length > 1 && nav.lineClear(player.pos, path[1])) path.shift();
        return v2.sub(path[0], player.pos);
    }

    /** A bot that wants to move and does not gets a new path and a push to the side */
    private checkStuck(dt: number) {
        const player = this.player;
        const moved = v2.distance(player.pos, this.lastPos);
        this.lastPos = v2.copy(player.pos);

        if (!this.moveDir || moved > 0.15 * dt * 10) {
            this.stuckFor = 0;
            return;
        }
        this.stuckFor += dt;
        if (this.stuckFor < STUCK_TIME) return;

        this.stuckFor = 0;
        this.path = [];
        this.pathGoal = undefined;
        this.patrolGoal = undefined;
        const side = v2.perp(v2.normalizeSafe(this.moveDir));
        const sign = this.world.rand() < 0.5 ? -1 : 1;
        this.nudge = { dir: v2.mul(side, sign), until: this.clock + 0.5 };
    }
}
