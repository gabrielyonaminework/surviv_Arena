/**
 * What the augments do in the game (see `augments.ts` for the catalog and the numbers).
 *
 * The host's game applies them, so they are authoritative. Nothing is added to the game's own
 * classes: `applyAugments` wraps three methods of each `Player` of the match (damage, speed and
 * actions) and `updateAugments` runs the effects over time (regeneration, burn). Nothing here
 * goes through the game's perks, because those are sent to every player who sees the owner.
 * Only effects that the game already shows (the slow of frostbite, haste, an explosion) are
 * visible to the others, never the augment itself.
 */

import type { Game } from "../../../server/src/game/game.ts";
import type { DamageParams } from "../../../server/src/game/objects/gameObject.ts";
import type { Player } from "../../../server/src/game/objects/player.ts";
import { GameObjectDefs } from "../../../shared/defs/register.ts";
import { GameConfig } from "../../../shared/gameConfig.ts";
import { ObjectType } from "../../../shared/net/objectSerializeFns.ts";
import { v2 } from "../../../shared/utils/v2.ts";
import { AUGMENT_AMMO_GROUPS, type AugmentId, augmentStacks, AugmentValues as V, isAugmentId } from "./augments.ts";

/** Explosion of Death Blast: 42 damage near the center plus shrapnel, much less than a frag */
const DEATH_BLAST_EXPLOSION = "explosion_usas";
/** Explosion of the frostbite hit, only the slow is used (the game's snowball) */
const FROST_TYPE = "explosion_snowball";
/** Seconds after Death Blast in which the owner takes no damage from explosions it caused */
const BLAST_SELF_GRACE = 0.5;

interface Burn {
    source: Player;
    left: number;
    dps: number;
}

interface PlayerAugments {
    picked: readonly string[];
    /** times Second Wind can still be used in this round */
    windLeft: number;
    /** `game.timeRunning` of the last Death Blast */
    lastBlast: number;
    /** `game.timeRunning` of the last protection of Reload Shield */
    lastShield: number;
    /** `game.timeRunning` of the last haste of Adrenal Surge */
    lastSurge: number;
    burn?: Burn;
}

interface AugmentRuntime {
    players: Map<Player, PlayerAugments>;
    /** `game.timeRunning` of the last update */
    lastTime: number;
}

/** one runtime per game with augments, created by the first `applyAugments` */
const runtimes = new WeakMap<Game, AugmentRuntime>();
const hooked = new WeakSet<Player>();
/** above 0 while Thorns sends damage back: that damage does not set off the augments (no loops) */
let thornsDepth = 0;

function isGas(params: DamageParams) {
    return params.damageType === GameConfig.DamageType.Gas
        || params.damageType === GameConfig.DamageType.Bleeding;
}

function stacks(state: PlayerAugments | undefined, id: AugmentId) {
    return state ? augmentStacks(state.picked, id) : 0;
}

/** The ammo family of the weapon that did the damage, for the "damage" augments */
type DamageAugment = "smg_damage" | "rifle_damage" | "shotgun_damage";

function weaponGroup(gameSourceType: string | undefined): DamageAugment | undefined {
    const def = GameObjectDefs.typeToDefSafe(gameSourceType ?? "");
    if (def?.type !== "gun") return undefined;
    const ammo = def.ammo as string;
    if ((AUGMENT_AMMO_GROUPS.smg as readonly string[]).includes(ammo)) return "smg_damage";
    if ((AUGMENT_AMMO_GROUPS.rifle as readonly string[]).includes(ammo)) return "rifle_damage";
    if ((AUGMENT_AMMO_GROUPS.shotgun as readonly string[]).includes(ammo)) return "shotgun_damage";
    return undefined;
}

/**
 * What the chaos augments of the attacker add to a hit on an enemy: Glass Cannon (more damage), Executioner
 * (against who is under 40 health) and Berserker (more damage the lower its own health is).
 */
function chaosDamageBonus(source: Player, state: PlayerAugments, target: Player) {
    let bonus = 1 + stacks(state, "glass_cannon") * V.glass_cannon.dealt;
    const executioner = stacks(state, "executioner");
    if (executioner > 0 && target.health < V.executioner.below) bonus *= 1 + executioner * V.executioner.bonus;
    const berserker = stacks(state, "berserker");
    if (berserker > 0) {
        const lost = 1 - Math.min(1, Math.max(0, source.health / GameConfig.player.health));
        bonus *= 1 + berserker * V.berserker.maxBonus * lost;
    }
    return bonus;
}

function isGun(gameSourceType: string | undefined) {
    return GameObjectDefs.typeToDefSafe(gameSourceType ?? "")?.type === "gun";
}

function isEnemy(source: Player, target: Player) {
    return source !== target && source.teamId !== target.teamId;
}

/** Items of the kit plus what the augments add, never above what the backpack holds */
function addItem(player: Player, item: string, amount: number) {
    if (amount <= 0 || !player.invManager.isValid(item)) return;
    const total = Math.min(player.invManager.get(item) + amount, player.invManager.getMaxCapacity(item));
    player.invManager.set(item, total);
}

/**
 * Gives the augments to a player: called by the loadout of the modes with augments, right
 * after the kit, so it runs again whenever the kit does (a new round, a respawn). The
 * augments replace the ones the player had, they are not added to them.
 */
export function applyAugments(player: Player, picked: readonly string[]) {
    const game = player.game;
    let runtime = runtimes.get(game);
    if (!runtime) {
        runtime = { players: new Map(), lastTime: game.timeRunning };
        runtimes.set(game, runtime);
    }
    const state: PlayerAugments = {
        picked,
        windLeft: augmentStacks(picked, "second_wind"),
        lastBlast: -Infinity,
        lastShield: -Infinity,
        lastSurge: -Infinity,
        burn: undefined,
    };
    runtime.players.set(player, state);
    hookPlayer(player, runtime);

    // attributes of the start of the round
    if (stacks(state, "adrenaline") > 0) {
        player.boost = stacks(state, "adrenaline") * V.adrenaline.boost;
    }
    const supplies = stacks(state, "supplies");
    addItem(player, "bandage", supplies * V.supplies.bandage);
    addItem(player, "healthkit", supplies * V.supplies.healthkit);
    const grenades = stacks(state, "grenadier");
    if (grenades > 0) {
        addItem(player, "frag", grenades * V.grenadier.frag);
        player.weaponManager.showNextThrowable();
    }
    player.inventoryDirty = true;
    player.setDirty();
}

/**
 * Makes a player without augments (a zombie) a target of the augments of the others: the effects of the
 * damage live in the `damage` of who receives it, so the bonus damage, the lifesteal, the slow, the fire
 * and Death Blast only work against a player that was hooked.
 */
export function hookAugmentTarget(player: Player) {
    applyAugments(player, []);
}

/**
 * Gives one more augment to a player in the middle of its life (a choice made during the match). Only
 * the new one is added: what the player already has keeps going, so Second Wind is not recharged, the
 * burn is not put out and the time of the last Death Blast is not forgotten. What an augment gives at
 * the start of a round (adrenaline, items) is given on the spot.
 */
export function grantAugment(player: Player, id: AugmentId) {
    const state = runtimes.get(player.game)?.players.get(player);
    if (!state) {
        applyAugments(player, [id]);
        return;
    }
    state.picked = [...state.picked, id];

    if (id === "adrenaline") player.boost = Math.min(100, player.boost + V.adrenaline.boost);
    if (id === "supplies") {
        addItem(player, "bandage", V.supplies.bandage);
        addItem(player, "healthkit", V.supplies.healthkit);
    }
    if (id === "grenadier") {
        addItem(player, "frag", V.grenadier.frag);
        player.weaponManager.showNextThrowable();
    }
    // a new stack of Second Wind is a new use, the ones left stay
    if (id === "second_wind") state.windLeft++;
    player.inventoryDirty = true;
    player.setDirty();
}

/**
 * Brings a living player to the list of augments `picked`: the ones it does not have yet are given with
 * `grantAugment`. A player that has none yet (it died before the first loadout) gets the whole list.
 */
export function grantNewAugments(player: Player, picked: readonly string[]) {
    const have = runtimes.get(player.game)?.players.get(player)?.picked;
    if (!have) {
        applyAugments(player, picked);
        return;
    }
    const missing = [...have];
    for (const id of picked) {
        const at = missing.indexOf(id);
        if (at !== -1) missing.splice(at, 1);
        else if (isAugmentId(id)) grantAugment(player, id);
    }
}

/** The augments of a player in a game with augments, for tests and debugging */
export function augmentsOf(player: Player): readonly string[] {
    return runtimes.get(player.game)?.players.get(player)?.picked ?? [];
}

/** Wraps the methods of the player once: the stacks are read when they run, so a new loadout is enough */
function hookPlayer(player: Player, runtime: AugmentRuntime) {
    if (hooked.has(player)) return;
    hooked.add(player);

    const game = player.game;
    const stateOf = (p: Player) => runtime.players.get(p);

    const damage = player.damage.bind(player);
    player.damage = (params: DamageParams) => {
        if (thornsDepth > 0) {
            damage(params);
            return;
        }
        const source = params.source?.__type === ObjectType.Player ? (params.source as Player) : undefined;
        const sourceState = source ? stateOf(source) : undefined;
        const mine = stateOf(player);
        const enemyHit = source !== undefined && isEnemy(source, player);
        const direct = !isGas(params);
        let amount = params.amount ?? 0;

        // a Death Blast does not hurt who caused it
        if (
            params.isExplosion && source === player
            && game.timeRunning - (mine?.lastBlast ?? -Infinity) < BLAST_SELF_GRACE
        ) {
            return;
        }

        if (enemyHit && direct && !params.isExplosion) {
            const group = weaponGroup(params.gameSourceType);
            if (group) amount *= 1 + stacks(sourceState, group) * V[group].bonus;
            if (isGun(params.gameSourceType)) amount *= 1 + stacks(sourceState, "gun_damage") * V.gun_damage.bonus;
        }
        if (enemyHit && direct && sourceState) amount *= chaosDamageBonus(source!, sourceState, player);
        if (direct) {
            // Glass Cannon: what you deal and what you take
            amount *= 1 + stacks(mine, "glass_cannon") * V.glass_cannon.taken;
            amount *= 1 - Math.min(0.9, stacks(mine, "tough") * V.tough.reduction);
            if (params.isExplosion) {
                amount *= 1 - Math.min(0.9, stacks(mine, "blast_ward") * V.blast_ward.reduction);
            }
        }

        const wasOut = player.dead || player.downed;
        const taken = player.damageTaken;
        const healthBefore = player.health;
        damage({ ...params, amount });
        const dealt = player.damageTaken - taken;

        // Thorns: a part of the bullet or blow goes back to who dealt it (not explosions, not gas)
        const thorns = stacks(mine, "thorns");
        if (thorns > 0 && source && enemyHit && direct && !params.isExplosion && dealt > 0) {
            thornsDepth++;
            try {
                source.damage({
                    amount: dealt * thorns * V.thorns.reflect,
                    damageType: GameConfig.DamageType.Player,
                    dir: v2.mul(params.dir, -1),
                    source: player,
                    // no weapon: a melee one would cost a level in the Gungame
                    gameSourceType: "",
                });
            } finally {
                thornsDepth--;
            }
        }

        // Adrenal Surge: a hit takes the player under half of its health
        if (
            mine && stacks(mine, "adrenal_surge") > 0 && dealt > 0 && !player.dead && !player.downed
            && healthBefore >= V.adrenal_surge.below && player.health < V.adrenal_surge.below
            && game.timeRunning - mine.lastSurge >= V.adrenal_surge.cooldown
        ) {
            mine.lastSurge = game.timeRunning;
            player.giveHaste(GameConfig.HasteType.Windwalk, V.adrenal_surge.seconds);
        }

        if (enemyHit && source && sourceState && dealt > 0) {
            // burn only comes from hits, not from its own damage over time (that is Bleeding)
            if (params.damageType !== GameConfig.DamageType.Bleeding) {
                onHit(source, sourceState, player, dealt, game);
            }
            if (!wasOut && (player.dead || player.downed)) onKill(source, sourceState, player, game);
        }

        if (mine && mine.windLeft > 0 && !player.dead && !player.downed && dealt > 0) {
            if (player.health < V.second_wind.below) {
                mine.windLeft--;
                player.health += V.second_wind.heal;
                player.healEffectTicker = 0.5;
                player.setDirty();
            }
        }
    };

    const recalculateSpeed = player.recalculateSpeed.bind(player);
    player.recalculateSpeed = (hasTreeClimbing: boolean) => {
        recalculateSpeed(hasTreeClimbing);
        player.speed *= 1 + stacks(stateOf(player), "fleet") * V.fleet.speed;
    };

    const doAction = player.doAction.bind(player);
    player.doAction = (item: string, type: number, duration: number, targetId?: number) => {
        const state = stateOf(player);
        if (type === GameConfig.Action.Reload || type === GameConfig.Action.ReloadAlt) {
            duration *= 1 - Math.min(0.8, stacks(state, "quick_hands") * V.quick_hands.reduction);
            // Reload Shield: starting a reload protects for a moment, with a wait between two of them
            if (
                state && stacks(state, "reload_shield") > 0
                && game.timeRunning - state.lastShield >= V.reload_shield.cooldown
            ) {
                state.lastShield = game.timeRunning;
                // never shortens the protection the player already has (the start of a round)
                player.protect(Math.max(player.protectionTicker, V.reload_shield.seconds));
            }
        } else if (type === GameConfig.Action.UseItem) {
            duration *= 1 - Math.min(0.8, stacks(state, "quick_heal") * V.quick_heal.reduction);
        }
        doAction(item, type, duration, targetId);
    };
}

/** An enemy took `dealt` damage from `source`: lifesteal, slow and fire */
function onHit(source: Player, state: PlayerAugments, target: Player, dealt: number, game: Game) {
    const steal = stacks(state, "vampirism");
    if (steal > 0 && !source.dead && !source.downed) {
        source.health += dealt * steal * V.vampirism.steal;
    }

    const frost = stacks(state, "frostbite");
    if (frost > 0 && !target.dead && !target.downed) {
        target.freeze(FROST_TYPE, 0, V.frostbite.seconds + (frost - 1) * V.frostbite.perStack);
    }

    const fire = stacks(state, "burn");
    const runtime = runtimes.get(game);
    const targetState = runtime?.players.get(target);
    if (fire > 0 && targetState && !target.dead && !target.downed) {
        targetState.burn = { source, left: V.burn.seconds, dps: V.burn.dps * fire };
    }
}

/** `source` killed (or downed) `target` */
function onKill(source: Player, state: PlayerAugments, target: Player, game: Game) {
    const lust = stacks(state, "bloodlust");
    if (lust > 0 && !source.dead && !source.downed) {
        source.health += lust * V.bloodlust.heal;
        source.giveHaste(GameConfig.HasteType.Takedown, V.bloodlust.haste);
        source.healEffectTicker = 0.5;
        source.setDirty();
    }

    // Bandoleer: a frag grenade for every kill, up to what the backpack holds
    const bandoleer = stacks(state, "bandoleer");
    if (bandoleer > 0 && !source.dead && !source.downed) {
        addItem(source, "frag", bandoleer * V.bandoleer.frag);
        source.weaponManager.showNextThrowable();
        source.inventoryDirty = true;
        source.setDirty();
    }

    if (stacks(state, "death_blast") > 0 && game.timeRunning - state.lastBlast >= V.death_blast.cooldown) {
        state.lastBlast = game.timeRunning;
        game.explosionBarn.addExplosion(DEATH_BLAST_EXPLOSION, v2.copy(target.pos), target.layer, {
            damageType: GameConfig.DamageType.Player,
            gameSourceType: "frag",
            source,
        });
    }

    const targetState = runtimes.get(game)?.players.get(target);
    if (targetState) targetState.burn = undefined;
}

/**
 * Runs the effects that go on over time: regeneration and burning. Called by the game on every
 * update, and does nothing before the round starts or after it ends.
 */
export function updateAugments(game: Game) {
    const runtime = runtimes.get(game);
    if (!runtime) return;
    const dt = Math.max(0, game.timeRunning - runtime.lastTime);
    runtime.lastTime = game.timeRunning;
    if (!game.started || game.over || dt === 0) return;

    for (const [player, state] of runtime.players) {
        if (player.dead || player.disconnected) {
            state.burn = undefined;
            continue;
        }

        const regen = stacks(state, "regen");
        if (regen > 0 && !player.downed) player.health += regen * V.regen.perSecond * dt;

        const burn = state.burn;
        if (burn) {
            if (player.downed) {
                state.burn = undefined;
                continue;
            }
            const seconds = Math.min(dt, burn.left);
            burn.left -= dt;
            if (burn.left <= 0) state.burn = undefined;
            // Bleeding ignores armor, and `source` still gets the kill
            player.damage({
                amount: burn.dps * seconds,
                damageType: GameConfig.DamageType.Bleeding,
                dir: v2.create(0, 1),
                source: burn.source,
            });
        }
    }
}
