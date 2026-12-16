import { Client } from "../../../../server/src/game/client.ts";
import type { DamageParams } from "../../../../server/src/game/objects/gameObject.ts";
import type { MapIndicator } from "../../../../server/src/game/objects/mapIndicator.ts";
import type { Obstacle } from "../../../../server/src/game/objects/obstacle.ts";
import { Player } from "../../../../server/src/game/objects/player.ts";
import { NoOpSocket } from "../../../../server/src/game/socket.ts";
import { GameConfig } from "../../../../shared/gameConfig.ts";
import { MsgType } from "../../../../shared/net/net.ts";
import { collider } from "../../../../shared/utils/collider.ts";
import { util } from "../../../../shared/utils/util.ts";
import { v2, type Vec2 } from "../../../../shared/utils/v2.ts";
import { getArenaRules } from "../arenaRules.ts";
import type { ArenaRoundPlayer, ArenaRoundResult, ArenaTeam, StoryStatus } from "../arenaTypes.ts";
import { hookAugmentTarget } from "../augmentEffects.ts";
import type { AugmentRoomOption } from "../augments.ts";
import { ArenaGame } from "./arenaGame.ts";

type InventoryItem = Parameters<Player["invManager"]["set"]>[0];

//
// Mission "Supply Run": the survivors start on a street, walk to the local market,
// break the supply crates and then fight through the horde to the extraction point.
//
// All positions are offsets from the map center, x grows east and y grows north.
//

const START_POS = v2.create(-118, 0);
const MARKET_POS = v2.create(78, 32);
const MARKET_RADIUS = 36;
const EXTRACTION_POS = v2.create(112, -58);
/** half the side of the square yard framed in yellow */
const EXTRACTION_RADIUS = 11;
/** seconds every living survivor must stay at the extraction point */
const EXTRACTION_TIME = 6;

const MISSION_BUILDINGS: Array<{ type: string; pos: Vec2; ori: number }> = [
    // north side of the street
    { type: "house_red_01", pos: v2.create(-82, 30), ori: 0 },
    { type: "bank_01", pos: v2.create(-36, 38), ori: 1 },
    { type: "house_red_02", pos: v2.create(14, 32), ori: 0 },
    // the local market
    { type: "warehouse_01", pos: MARKET_POS, ori: 0 },
    // south side of the street
    { type: "police_01", pos: v2.create(-74, -43), ori: 0 },
    { type: "house_red_01", pos: v2.create(-14, -34), ori: 2 },
    { type: "shack_03a", pos: v2.create(30, -31), ori: 0 },
    { type: "house_red_02", pos: v2.create(64, -40), ori: 2 },
];

/** street props: abandoned cars are containers, plus barricades */
const MISSION_PROPS: Array<{ type: string; pos: Vec2; ori: number }> = [
    // start barricade behind the survivors
    { type: "container_01", pos: v2.create(-132, 12), ori: 0 },
    { type: "container_02", pos: v2.create(-132, -12), ori: 0 },
    { type: "barrel_01", pos: v2.create(-104, 10), ori: 0 },
    { type: "barrel_01", pos: v2.create(-104, -9), ori: 0 },
    // wrecks along the street
    { type: "container_03", pos: v2.create(-52, 4), ori: 1 },
    { type: "container_01", pos: v2.create(-4, -6), ori: 1 },
    { type: "container_06", pos: v2.create(40, 6), ori: 1 },
    // extraction yard
    { type: "container_02", pos: v2.create(92, -64), ori: 1 },
    { type: "container_03", pos: v2.create(126, -46), ori: 0 },
    { type: "barrel_01", pos: v2.create(102, -68), ori: 0 },
    { type: "barrel_01", pos: v2.create(122, -70), ori: 0 },
];

/** streets and yards drawn on the ground, from bottom to top */
const ASPHALT = 0x5a5c5e;
const SIDEWALK = 0x9b978c;
const ROAD_LINE = 0xd8d2b4;
const MISSION_GROUND: Array<{ min: Vec2; max: Vec2; color: number }> = [
    // sidewalks
    { min: v2.create(-138, -10), max: v2.create(128, 10), color: SIDEWALK },
    { min: v2.create(102, -60), max: v2.create(122, 0), color: SIDEWALK },
    // main street and the side street to the extraction point
    { min: v2.create(-138, -8), max: v2.create(126, 8), color: ASPHALT },
    { min: v2.create(104, -60), max: v2.create(120, 0), color: ASPHALT },
    // market parking lot
    { min: v2.create(50, 8), max: v2.create(106, 18), color: ASPHALT },
    // extraction yard, the yellow frame is the area survivors have to hold
    { min: v2.create(101, -69), max: v2.create(123, -47), color: 0xffc000 },
    { min: v2.create(102, -68), max: v2.create(122, -48), color: ASPHALT },
];
for (let x = -132; x < 100; x += 10) {
    MISSION_GROUND.push({ min: v2.create(x, -0.3), max: v2.create(x + 5, 0.3), color: ROAD_LINE });
}
for (let y = -44; y < -10; y += 10) {
    MISSION_GROUND.push({ min: v2.create(111.7, y), max: v2.create(112.3, y + 5), color: ROAD_LINE });
}

/** supply crates around the market loading area */
const SUPPLY_POSITIONS: Vec2[] = [
    v2.create(56, 12),
    v2.create(70, 10),
    v2.create(86, 10),
    v2.create(100, 12),
];

const DECORATION: Record<string, number> = {
    tree_01: 34,
    bush_01: 30,
    stone_01: 18,
    crate_01: 10,
    barrel_01: 8,
};

/** streets and yards are kept clear of random decoration, with some margin for tree crowns */
function inStreet(p: Vec2) {
    const margin = 3;
    return MISSION_GROUND.some(({ min, max }) => {
        return p.x > min.x - margin && p.x < max.x + margin && p.y > min.y - margin && p.y < max.y + margin;
    });
}

/** zombies already on the map at the start, plus some for each survivor */
const WANDERING_ZOMBIES = 10;
const WANDERING_ZOMBIES_PER_PLAYER = 4;
const ZOMBIE_CAP = 60;
/** after the supplies are taken, zombies keep coming every few seconds */
const TRICKLE_INTERVAL = 7;

//
// Zombies
//

const ZOMBIE_AGGRO_RANGE = 30;
const ZOMBIE_FORGET_RANGE = 90;
const ZOMBIE_ATTACK_RANGE = 3.2;
const ZOMBIE_ATTACK_COOLDOWN = 1.3;

/**
 * Server controlled zombie: a regular player with a zombie skin and fists,
 * slower than survivors (runners are almost as fast) and with less health.
 * Zombies don't hurt each other.
 */
export class ZombiePlayer extends Player {
    speedMult = 0.72;
    state: "idle" | "chase" = "idle";
    target: Player | undefined;
    wanderDir = v2.randomUnit();
    wanderTicker = 0;
    attackTicker = 0;
    /** steering around obstacles when stuck */
    stuckTicker = 0;
    avoidTicker = 0;
    avoidSign = 1;
    lastPos = v2.create(0, 0);

    override recalculateSpeed(hasTreeClimbing: boolean): void {
        super.recalculateSpeed(hasTreeClimbing);
        this.speed *= this.speedMult;
    }

    override damage(params: DamageParams): void {
        if (params.source instanceof ZombiePlayer) return;
        // a survivor got close enough to hurt us
        if (params.source instanceof Player) {
            this.state = "chase";
            this.target = params.source;
        }
        super.damage(params);
    }
}

export class StoryGame extends ArenaGame {
    onStoryStatus: (status: StoryStatus) => void = () => {};

    status: StoryStatus = {
        step: "reach",
        objective: "Reach the market",
        detail: "Follow the street east",
        supplies: 0,
        suppliesNeeded: SUPPLY_POSITIONS.length,
        zombiesKilled: 0,
    };
    private _lastStatusJson = "";

    readonly startPos: Vec2;
    readonly marketPos: Vec2;
    readonly extractionPos: Vec2;
    zombies: ZombiePlayer[] = [];
    supplyCrates: Obstacle[] = [];
    private _indicator: MapIndicator | undefined;
    private _trickleTicker = 0;
    private _extractTicker = 0;
    private _zombieNames = 0;

    constructor(
        id: string,
        round: number,
        players: ArenaRoundPlayer[],
        onRoundOver: (winner: ArenaRoundResult) => void,
        /** the augments of the room, off when missing */
        augments?: AugmentRoomOption,
    ) {
        super(id, getArenaRules("story", augments), round, players, onRoundOver);

        const center = this.map.center;
        this.startPos = v2.add(center, START_POS);
        this.marketPos = v2.add(center, MARKET_POS);
        this.extractionPos = v2.add(center, EXTRACTION_POS);

        this._buildMission();

        // a few zombies already roam the street, spread between the start and the market
        const wandering = WANDERING_ZOMBIES + WANDERING_ZOMBIES_PER_PLAYER * players.length;
        for (let i = 0; i < wandering; i++) {
            const pos = this._findZombieSpawn(() => {
                return v2.add(center, v2.create(util.random(-80, 125), util.random(-70, 70)));
            }, 45);
            if (pos) this.spawnZombie(pos, false, Math.random() < 0.15);
        }

        this._indicator = this.mapIndicatorBarn.allocIndicator("story_objective", false);
        this._indicator?.updatePosition(this.marketPos);
    }

    //
    // Mission layout
    //

    private _buildMission() {
        const map = this.map;
        const center = map.center;

        for (const b of MISSION_BUILDINGS) {
            map.genAuto(b.type, v2.add(center, b.pos), 0, b.ori);
        }
        for (const p of MISSION_PROPS) {
            const pos = v2.add(center, p.pos);
            if (map.canSpawn(p.type, pos, p.ori)) map.genAuto(p.type, pos, 0, p.ori);
        }
        for (const offset of SUPPLY_POSITIONS) {
            const pos = v2.add(center, offset);
            const crate = map.genObstacle("crate_supply_01", pos, 0, 0, 1);
            this.supplyCrates.push(crate);
        }

        // random cover everywhere except the streets
        const grass = map.grassBounds;
        for (const [type, count] of Object.entries(DECORATION)) {
            for (let i = 0; i < count; i++) {
                for (let attempt = 0; attempt < 30; attempt++) {
                    const pos = v2.create(
                        util.random(grass.min.x + 4, grass.max.x - 4),
                        util.random(grass.min.y + 4, grass.max.y - 4),
                    );
                    const offset = v2.sub(pos, center);
                    if (inStreet(offset)) continue;
                    if (v2.distance(offset, START_POS) < 16) continue;
                    if (!map.canSpawn(type, pos, 0)) continue;
                    map.genAuto(type, pos, 0, 0);
                    break;
                }
            }
        }

        for (const patch of MISSION_GROUND) {
            map.msg.groundPatches.push({
                bound: collider.createAabb(v2.add(center, patch.min), v2.add(center, patch.max)),
                color: patch.color,
                roughness: 0,
                offsetDist: 0,
                order: 0,
                useAsMapShape: true,
            });
        }

        // the map message was serialized before we added the mission, refresh it
        map.mapStream.stream.index = 0;
        map.mapStream.serializeMsg(MsgType.Map, map.msg);
    }

    protected override _getTeamSpawnCenter(_team: ArenaTeam): Vec2 {
        return this.startPos;
    }

    protected override _moveToTeamSpawn(player: Player, _team: ArenaTeam) {
        const pos = this.map.getRandomSpawnPos(
            () => v2.add(this.startPos, util.randomPointInCircle(7)),
            player.group,
            player.team,
        );
        v2.set(player.pos, pos);
        player.layer = 0;
        this.grid.updateObject(player);
        player.setDirty();
    }

    //
    // Zombies
    //

    private _findZombieSpawn(getPos: () => Vec2, minSurvivorDist: number): Vec2 | undefined {
        const survivors = this.survivors();
        for (let attempt = 0; attempt < 40; attempt++) {
            const pos = getPos();
            if (!this.map.canPlayerSpawn(pos)) continue;
            const grass = this.map.grassBounds;
            if (pos.x < grass.min.x || pos.y < grass.min.y || pos.x > grass.max.x || pos.y > grass.max.y) continue;
            if (v2.distance(pos, this.startPos) < minSurvivorDist) continue;
            if (survivors.some((s) => v2.distance(s.pos, pos) < minSurvivorDist)) continue;
            return pos;
        }
        return undefined;
    }

    spawnZombie(pos: Vec2, chase: boolean, runner = false): ZombiePlayer | undefined {
        if (this.zombies.filter((z) => !z.dead).length >= ZOMBIE_CAP) return undefined;

        // zombies get a client that is never synced, nobody is behind it
        const client = new Client(this, new NoOpSocket<Client>(), null, "zombie");
        const zombie = new ZombiePlayer(this, pos, 0, client, `Zombie ${++this._zombieNames}`, false, false);
        client.player = zombie;
        // squad mode needs a group for everyone, a group of one also means
        // zombies die right away instead of getting knocked down
        this.playerBarn.activatePlayer(zombie, this.playerBarn.addGroup(false));

        // the augments of the survivors (bonus damage, lifesteal, slow, fire, Death Blast) work on what they hit
        if (this.rules.augments) hookAugmentTarget(zombie);

        zombie.outfit = "outfitZombie";
        zombie.backpack = "backpack00";
        zombie.helmet = "";
        zombie.chest = "";
        for (const item of Object.keys(zombie.invManager.items) as InventoryItem[]) {
            if (item === "1xscope") continue;
            zombie.invManager.set(item, 0);
        }
        for (let slot = 0; slot < GameConfig.WeaponSlot.Count; slot++) {
            if (slot === GameConfig.WeaponSlot.Melee) continue;
            zombie.weaponManager.setWeapon(slot, "", 0);
        }
        zombie.weaponManager.setWeapon(GameConfig.WeaponSlot.Melee, "fists", 0);
        zombie.weaponManager.setCurWeapIndex(GameConfig.WeaponSlot.Melee, true);

        zombie.speedMult = runner ? 0.95 : util.random(0.62, 0.78);
        zombie.health = runner ? 45 : 70;
        zombie.state = chase ? "chase" : "idle";
        zombie.dirNew = v2.randomUnit();
        v2.set(zombie.lastPos, pos);
        zombie.inventoryDirty = true;
        zombie.weapsDirty = true;
        zombie.setDirty();

        this.zombies.push(zombie);
        return zombie;
    }

    /** spawns a horde out of sight, around the survivors */
    spawnHorde(count: number) {
        const survivors = this.survivors();
        if (!survivors.length) return;
        // hordes are sized for 4 survivors, a lone one gets less than half of it
        const scaled = Math.ceil(count * (0.2 + 0.2 * Math.min(survivors.length, 4)));
        for (let i = 0; i < scaled; i++) {
            const anchor = survivors[util.randomInt(0, survivors.length - 1)].pos;
            const pos = this._findZombieSpawn(() => {
                return v2.add(anchor, v2.mul(v2.randomUnit(), util.random(48, 70)));
            }, 42);
            if (pos) this.spawnZombie(pos, true, Math.random() < 0.3);
        }
    }

    survivors(): Player[] {
        return this.playerBarn.players.filter((p) => {
            return !(p instanceof ZombiePlayer) && !p.dead && !p.disconnected;
        });
    }

    private _updateZombies(dt: number) {
        const survivors = this.survivors();

        for (const zombie of this.zombies) {
            if (zombie.dead) continue;

            zombie.shootStart = false;
            zombie.shootHold = false;
            zombie.attackTicker -= dt;

            // pick a target
            let target = zombie.target;
            if (target && (target.dead || target.disconnected)) target = undefined;
            let nearest: Player | undefined;
            let nearestDist = Infinity;
            for (const s of survivors) {
                const dist = v2.distance(s.pos, zombie.pos);
                if (dist < nearestDist) {
                    nearest = s;
                    nearestDist = dist;
                }
            }
            if (zombie.state === "idle" && nearest && nearestDist < ZOMBIE_AGGRO_RANGE) {
                zombie.state = "chase";
            }
            if (zombie.state === "chase") {
                // always go for whoever is closest, unless too far away
                target = nearest;
                if (!target || nearestDist > ZOMBIE_FORGET_RANGE) {
                    zombie.state = "idle";
                    target = undefined;
                }
            }
            zombie.target = target;

            let moveDir: Vec2 | undefined;
            if (target) {
                const toTarget = v2.sub(target.pos, zombie.pos);
                const dist = v2.length(toTarget);
                const dir = v2.normalizeSafe(toTarget, v2.create(1, 0));
                zombie.dirNew = dir;

                if (dist < ZOMBIE_ATTACK_RANGE) {
                    if (zombie.attackTicker <= 0) {
                        zombie.shootStart = true;
                        zombie.shootHold = true;
                        zombie.attackTicker = ZOMBIE_ATTACK_COOLDOWN;
                    }
                    // stay a bit away so we don't push the target around
                    moveDir = dist > 2.4 ? dir : undefined;
                } else {
                    moveDir = dir;
                }
            } else {
                // shamble around
                zombie.wanderTicker -= dt;
                if (zombie.wanderTicker <= 0) {
                    zombie.wanderTicker = util.random(2, 5);
                    zombie.wanderDir = Math.random() < 0.4 ? v2.create(0, 0) : v2.randomUnit();
                }
                if (v2.length(zombie.wanderDir) > 0) {
                    moveDir = zombie.wanderDir;
                    zombie.dirNew = zombie.wanderDir;
                }
            }

            // steer around walls when we stop making progress
            if (moveDir) {
                const moved = v2.distance(zombie.pos, zombie.lastPos);
                zombie.stuckTicker = moved < 2 * dt ? zombie.stuckTicker + dt : 0;
                if (zombie.stuckTicker > 0.35 && zombie.avoidTicker <= 0) {
                    zombie.avoidTicker = util.random(0.6, 1.2);
                    zombie.avoidSign = Math.random() < 0.5 ? -1 : 1;
                    zombie.stuckTicker = 0;
                    if (!target) zombie.wanderDir = v2.randomUnit();
                }
                if (zombie.avoidTicker > 0) {
                    zombie.avoidTicker -= dt;
                    moveDir = v2.rotate(moveDir, zombie.avoidSign * Math.PI * 0.5);
                }
            }
            v2.set(zombie.lastPos, zombie.pos);

            zombie.touchMoveActive = !!moveDir;
            zombie.touchMoveLen = 255;
            if (moveDir) zombie.touchMoveDir = v2.normalizeSafe(moveDir, v2.create(1, 0));
            zombie.moveLeft =
                zombie.moveRight =
                zombie.moveUp =
                zombie.moveDown =
                    false;
        }
    }

    //
    // Objectives
    //

    private _setStatus(patch: Partial<StoryStatus>) {
        Object.assign(this.status, patch);
    }

    private _flushStatus() {
        const json = JSON.stringify(this.status);
        if (json === this._lastStatusJson) return;
        this._lastStatusJson = json;
        this.onStoryStatus({ ...this.status });
    }

    /**
     * The squad cleared a step of the mission (the market, then the crates): the choice of the augments.
     * Until the M5 has real checkpoints (safe rooms) these steps are the checkpoints.
     */
    private _checkpoint() {
        if (this.rules.augments) this.onAugmentEvent({ on: "checkpoint" });
    }

    private _updateObjectives(dt: number) {
        const survivors = this.survivors();
        const status = this.status;

        status.zombiesKilled = this.zombies.filter((z) => z.dead).length;

        if (status.step === "reach") {
            if (survivors.some((s) => v2.distance(s.pos, this.marketPos) < MARKET_RADIUS)) {
                this._setStatus({
                    step: "collect",
                    objective: "Grab the supplies",
                    detail: `Break the yellow supply crates (0/${status.suppliesNeeded})`,
                });
                // the noise draws a few zombies in
                this.spawnHorde(6);
                this._checkpoint();
            }
        } else if (status.step === "collect") {
            const taken = this.supplyCrates.filter((c) => c.dead).length;
            if (taken !== status.supplies) {
                status.supplies = taken;
                status.detail = `Break the yellow supply crates (${taken}/${status.suppliesNeeded})`;
                if (taken < status.suppliesNeeded) this.spawnHorde(3);
            }
            if (taken >= status.suppliesNeeded) {
                this._setStatus({
                    step: "extract",
                    objective: "Get to the extraction point",
                    detail: "Here they come! Everyone to the marked yard",
                });
                this._indicator?.updatePosition(this.extractionPos);
                this.spawnHorde(18);
                this._checkpoint();
            }
        } else if (status.step === "extract") {
            this._trickleTicker -= dt;
            if (this._trickleTicker <= 0) {
                this._trickleTicker = TRICKLE_INTERVAL;
                this.spawnHorde(3);
            }

            const standing = survivors.filter((s) => !s.downed);
            const inside = standing.filter((s) => {
                const offset = v2.sub(s.pos, this.extractionPos);
                return Math.max(Math.abs(offset.x), Math.abs(offset.y)) < EXTRACTION_RADIUS;
            });
            if (standing.length > 0 && inside.length === standing.length) {
                this._extractTicker += dt;
                const left = Math.max(0, Math.ceil(EXTRACTION_TIME - this._extractTicker));
                status.detail = `Hold the yard: leaving in ${left}s`;
                if (this._extractTicker >= EXTRACTION_TIME) {
                    this._finishMission(true);
                }
            } else {
                this._extractTicker = 0;
                status.detail = inside.length
                    ? `Waiting for everyone (${inside.length}/${standing.length})`
                    : "Here they come! Everyone to the marked yard";
            }
        }
    }

    private _finishMission(victory: boolean) {
        if (this.over) return;
        this._setStatus(
            victory
                ? { step: "done", objective: "Mission complete", detail: "You made it out" }
                : { step: "done", objective: "Mission failed", detail: "Everyone is down" },
        );
        this._flushStatus();

        this.over = true;
        const winner = victory ? this.survivors()[0] : undefined;
        this.winningTeamId = winner?.teamId ?? 0;
        this.playerBarn.sendWinEmoteTicker = 1;
        this.stopTicker = 4;
        this.updateData();

        if (!this._roundOverSent) {
            this._roundOverSent = true;
            this.onRoundOver(victory ? 0 : -1);
        }
    }

    override update(dt?: number) {
        if (this.stopped) return;
        const step = dt ?? 1 / 100;
        if (this.started && !this.over) {
            this._updateZombies(step);
            this._updateObjectives(step);
            this._flushStatus();
        } else if (!this.started) {
            this._flushStatus();
        }
        super.update(dt);
    }

    override checkGameOver() {
        if (this.over || !this.started) return;
        // only survivors count: zombies never end the game
        if (!this.survivors().length) this._finishMission(false);
    }
}
