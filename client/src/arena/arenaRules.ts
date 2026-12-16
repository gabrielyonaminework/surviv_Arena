/**
 * Rules of an arena mode. `ArenaGame` has no mode logic of its own: it reads everything that
 * changes from one mode to another from an `ArenaRules` object, so a new mode is a new object
 * (see `ArenaModeRules` below), not a copy of `ArenaGame`.
 *
 * Kept free of DOM / node imports so the host worker and the session can both import it.
 */

import type { StageData } from "../../../server/src/game/objects/gas.ts";
import type { Player } from "../../../server/src/game/objects/player.ts";
import type { MapDefKey } from "../../../shared/defs/mapDefs.ts";
import { GameObjectDefs } from "../../../shared/defs/register.ts";
import { GameConfig, GasMode } from "../../../shared/gameConfig.ts";
import { ArenaMaps } from "./arenaMaps.ts";
import {
    ARENA_ROUND_INTERVAL,
    ARENA_ROUNDS_TO_WIN,
    type ArenaKit,
    type ArenaLobbyState,
    type ArenaMode,
    ArenaModeTeamCount,
    ArenaModeTeamSize,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
    type ArenaTeam,
    getArenaKit,
    isStoryMode,
} from "./arenaTypes.ts";
import { applyAugments } from "./augmentEffects.ts";
import {
    type ArenaAugmentModeRules,
    type ArenaAugmentRules,
    AUGMENT_INTERMISSION,
    type AugmentRoomOption,
    type ModeCapability,
    resolveAugmentRules,
} from "./augments.ts";

type InventoryItem = Parameters<Player["invManager"]["set"]>[0];

/** What the victory rule sees of the round in progress, rebuilt on every check */
export interface ArenaRoundView {
    /** teams with at least one living player */
    aliveTeams: ArenaTeam[];
    /** kills made against other teams, one entry per team */
    kills: number[];
    /** seconds since the round started (after the countdown) */
    elapsed: number;
    /**
     * levels reached by each team (its best player), only on the modes with `ArenaRules.levels`.
     * A team with `levels.weapons.length` levels made the kill with the last weapon.
     */
    levels?: number[];
    /** teams still fighting in the overtime, undefined while it has not started */
    overtime?: ArenaTeam[];
}

/** What `victory` answers when the tie at the top goes on: only `overtime` teams stay in the round */
export interface ArenaOvertimeStart {
    overtime: ArenaTeam[];
}

/** The answer of a victory rule: the winning team, -1 for a draw, an overtime or undefined to go on */
export type ArenaVerdict = ArenaRoundResult | ArenaOvertimeStart | undefined;

/**
 * Overtime, read by `ArenaGame` when `victory` answers with an `ArenaOvertimeStart`:
 * - only the teams of the tie stay in the round, the others watch it
 * - nobody respawns: the tied players that were waiting come back one last time, and all of them
 *   start with full health and the loadout
 * - the gas starts closing with `gasStages` (they replace the stages of the map)
 * - the round goes on to `victory` with `ArenaRoundView.overtime` set: the last team alive wins
 */
export interface ArenaOvertime {
    gasStages: StageData[];
}

/**
 * Respawn rule, read by `ArenaGame`:
 * - "none": dead players stay dead until the next round
 * - "timed": a dead player comes back in the same match, in the same `Player`, `delay` seconds
 *   after dying. It gets `rules.loadout` again, with the kit it has picked at that moment.
 *   Spawn protection, kills to win and the like belong to the modes that use it.
 */
export type ArenaRespawn =
    | { type: "none" }
    | { type: "timed"; delay: number };

/**
 * Levels, read by `ArenaGame` (the Gungame): a player starts at level 0 and every kill it makes
 * (not against its own team) raises it by one, until the kill with the last weapon, which wins.
 * The weapon in use is `weapons[level]`. Levels do not change in the overtime.
 * - the new weapon is handed out at once (`giveWeapon`), with the rest of the gear untouched
 * - a player that comes back after dying gets the weapon of its level with `ArenaRules.loadout`
 */
export interface ArenaLevels {
    /** one weapon per level, first to last; the last one is the knife of the final kill */
    weapons: string[];
    /** levels lost by dying to a melee weapon (never below level 0) */
    meleeDeathPenalty: number;
    /** puts the weapon of `level` in the hands of a player, loaded, replacing the one it has */
    giveWeapon: (player: Player, level: number) => void;
}

export interface ArenaRules {
    id: string;
    /** players per team, 1 makes every player its own team */
    teamSize: number;
    teamCount: number;
    /**
     * Maps of `shared/defs/mapDefs.ts` the mode accepts, the host picks one in the lobby and the
     * first one is the default. On the `arena` map the size follows the team size. A map with
     * spawn points (see `arenaMaps.ts`) needs one for each player of a team.
     */
    maps: MapDefKey[];
    /** whether the gas starts closing when the round starts (stages come from the map) */
    gas: boolean;
    /** match score: rounds a team needs to win to take the match */
    roundsToWin: number;
    respawn: ArenaRespawn;
    /** seconds a player takes no damage when the round starts and after each respawn, 0 for none */
    spawnProtection: number;
    /** kills a team needs to win the round, shown on the score. undefined: no kill score */
    killsToWin?: number;
    /**
     * Round length in seconds, undefined for no limit. Once it is reached `victory` is asked on
     * every tick (not only when someone dies), so it must end the round, with the winner or -1.
     */
    timeLimit?: number;
    /**
     * Gives the loadout to a player that just joined the round. Runs again whenever a rule
     * (a respawn, the overtime) needs to hand it out. `level` is 0 on the modes without `levels`.
     */
    loadout: (player: Player, arenaPlayer: ArenaRoundPlayer, level: number) => void;
    /** levels of the player, raised by kills. undefined: the mode has none */
    levels?: ArenaLevels;
    /** true: nothing is dropped by the dead and nothing is picked up or dropped (see `Game.allowsLoot`) */
    noLoot?: boolean;
    /**
     * What the mode accepts of the augments (see `augments.ts`), undefined: the mode has none and the
     * lobby does not offer the option. This is what the mode declares, the rules the game follows are
     * in `augments`, which `getArenaRules` fills in when the room turns the option on.
     */
    augmentModes?: ArenaAugmentModeRules;
    /** how the augments run in this match, only with the room option on (see `getArenaRules`) */
    augments?: ArenaAugmentRules;
    /** the lobby offers no bots */
    noBots?: boolean;
    /** seconds between a round and the next one, `ARENA_ROUND_INTERVAL` when undefined */
    intermission?: number;
    /** what happens when `victory` answers with an overtime. undefined: the mode has none */
    overtime?: ArenaOvertime;
    /**
     * Victory rule, asked every time a player dies or leaves. Returns the winning team, -1 for
     * a draw, an overtime (see `overtime`) or undefined to keep the round going.
     */
    victory: (round: ArenaRoundView) => ArenaVerdict;
}

/** Kills a team needs to win a deathmatch */
export const DEATHMATCH_KILLS_TO_WIN = 15;
/** Seconds a deathmatch lasts at most */
export const DEATHMATCH_TIME_LIMIT = 8 * 60;
/** Seconds a dead player waits to come back in a deathmatch */
export const DEATHMATCH_RESPAWN_DELAY = 3;
/** Seconds without taking damage when a deathmatch player spawns */
export const DEATHMATCH_SPAWN_PROTECTION = 2;

/**
 * Gas of the deathmatch overtime, about 60 s from the start to the last circle (the sum of the
 * durations). `rad` is a fraction of the map size, `damage` is per gas tick. Adjust here.
 * A waiting stage only shows the next circle, the moving one after it closes to it.
 */
export const DEATHMATCH_OVERTIME_GAS: StageData[] = [
    { mode: GasMode.Waiting, duration: 5, rad: 0.3, damage: 4 },
    { mode: GasMode.Moving, duration: 20, rad: 0.3, damage: 4 },
    { mode: GasMode.Waiting, duration: 5, rad: 0.12, damage: 8 },
    { mode: GasMode.Moving, duration: 15, rad: 0.12, damage: 8 },
    { mode: GasMode.Waiting, duration: 3, rad: 0, damage: 14 },
    { mode: GasMode.Moving, duration: 12, rad: 0, damage: 20 },
];

/** Armor, backpack, scope and healing items of a kit, without the weapons */
function giveArenaGear(player: Player, kit: Omit<ArenaKit, "id" | "name" | "weapons">) {
    player.backpack = kit.backpack;
    player.helmet = kit.helmet;
    player.chest = kit.chest;

    for (const [item, amount] of Object.entries(kit.items)) {
        if (!player.invManager.isValid(item)) continue;
        player.invManager.set(item as InventoryItem, amount);
    }

    if (player.invManager.isValid(kit.scope)) {
        player.invManager.set(kit.scope as InventoryItem, 1);
        player.scope = kit.scope;
    }
}

/**
 * Weapons of the Gungame, level 1 to 12: the strong automatic ones first, then the weaker guns,
 * pistols last and the knife at the end (the kill with the last one wins). Edit the list here,
 * any `shared/defs` gun or melee works (a melee weapon only makes sense as the last one).
 */
export const GUNGAME_WEAPONS = [
    "scar",
    "ak47",
    "m4a1",
    "mp5",
    "vector",
    "spas12",
    "m870",
    "mp220",
    "deagle",
    "m1911",
    "m9",
    "bowie",
];
/** Levels lost by dying to a melee weapon in the Gungame */
export const GUNGAME_MELEE_DEATH_PENALTY = 1;
/** Same gear for everybody in the Gungame, picked by nobody: armor, backpack, scope and healing */
export const GUNGAME_GEAR = {
    helmet: "helmet02",
    chest: "chest02",
    backpack: "backpack02",
    scope: "2xscope",
    items: { bandage: 10, healthkit: 1, soda: 2 },
};

/**
 * Puts the weapon of the level in the hands of the player, loaded and with the ammo of the
 * backpack full, in place of the one it has. Everything else it carries stays as it is.
 */
export function giveGungameWeapon(player: Player, level: number) {
    const type = GUNGAME_WEAPONS[Math.min(level, GUNGAME_WEAPONS.length - 1)];
    const def = GameObjectDefs.typeToDef(type);
    const weapons = player.weaponManager;
    const { Primary, Secondary, Melee } = GameConfig.WeaponSlot;

    // a reload or a burst of the old weapon does not go on with the new one
    player.cancelAction();
    weapons.bursts.length = 0;
    weapons.scheduledReload = false;

    weapons.setWeapon(Secondary, "", 0);
    if (def.type === "gun") {
        const ammoType = def.ammo as InventoryItem;
        if (player.invManager.isValid(ammoType)) {
            player.invManager.set(ammoType, player.invManager.getMaxCapacity(ammoType));
        }
        weapons.setWeapon(Melee, "fists", 0);
        weapons.setWeapon(Primary, type, def.maxClip);
        weapons.setCurWeapIndex(Primary, true);
    } else {
        weapons.setWeapon(Primary, "", 0);
        weapons.setWeapon(Melee, type, 0);
        weapons.setCurWeapIndex(Melee, true);
    }

    player.inventoryDirty = true;
    player.weapsDirty = true;
    player.setDirty();
}

/** The Gungame loadout: the fixed gear and the weapon of the level of the player */
export function giveGungameLoadout(player: Player, _arenaPlayer: ArenaRoundPlayer, level: number) {
    giveArenaGear(player, GUNGAME_GEAR);
    giveGungameWeapon(player, level);
    player.weaponManager.showNextThrowable();
    player.zoomDirty = true;
    player.recalculateScale();
}

/** Gives the kit picked by the player: weapons, armor, backpack, scope, items and ammo */
export function giveArenaKit(player: Player, arenaPlayer: ArenaRoundPlayer) {
    const kit = getArenaKit(arenaPlayer.kit);

    giveArenaGear(player, kit);

    for (let slot = 0; slot < kit.weapons.length; slot++) {
        const type = kit.weapons[slot];
        const def = GameObjectDefs.typeToDefSafe(type);
        if (!def) continue;

        if (def.type === "gun") {
            const ammoType = def.ammo as InventoryItem;
            if (player.invManager.isValid(ammoType)) {
                player.invManager.set(ammoType, player.invManager.getMaxCapacity(ammoType));
            }
            player.weaponManager.setWeapon(slot, type, def.maxClip);
        } else if (def.type === "melee") {
            player.weaponManager.setWeapon(GameConfig.WeaponSlot.Melee, type, 0);
        }
    }

    player.weaponManager.showNextThrowable();
    player.weaponManager.setCurWeapIndex(GameConfig.WeaponSlot.Primary, true);
    player.inventoryDirty = true;
    player.weapsDirty = true;
    player.zoomDirty = true;
    player.recalculateScale();
    player.setDirty();
}

/** The round ends when one team (or nobody, a draw) is left alive */
export function eliminationVictory(round: ArenaRoundView): ArenaRoundResult | undefined {
    if (round.aliveTeams.length > 1) return undefined;
    return round.aliveTeams.length === 1 ? round.aliveTeams[0] : -1;
}

/**
 * The first team to reach `killsToWin` kills wins. When the time is up, the team with the most
 * kills wins. A tie at the top is a draw (-1), or with `overtime` goes on to the overtime of the
 * tied teams, where only surviving counts: the last team alive wins and the kills do not decide
 * anymore. Kills against the own team do not count (see `Player.kill`), so `round.kills`
 * already has only kills against other teams.
 */
export function killsVictory(killsToWin: number, timeLimit: number, overtime = false) {
    return scoreVictory((round) => round.kills, killsToWin, timeLimit, overtime);
}

/**
 * Same as `killsVictory` for the levels: the first team to reach `levelsToWin` levels wins (the
 * kill with the last weapon), or the team with the highest level when the time is up, and a
 * tie at the top goes to overtime with `overtime`.
 */
export function levelsVictory(levelsToWin: number, timeLimit: number, overtime = false) {
    return scoreVictory((round) => round.levels ?? [], levelsToWin, timeLimit, overtime);
}

function scoreVictory(
    score: (round: ArenaRoundView) => number[],
    goal: number,
    timeLimit: number,
    overtime: boolean,
) {
    return (round: ArenaRoundView): ArenaVerdict => {
        if (round.overtime) return eliminationVictory(round);

        const points = score(round);
        const best = Math.max(...points);
        if (best < goal && round.elapsed < timeLimit) return undefined;

        const leaders = points.flatMap((k, team) => (k === best ? [team] : []));
        if (leaders.length === 1) return leaders[0];
        return overtime ? { overtime: leaders } : -1;
    };
}

function classicRules(mode: ArenaMode): ArenaRules {
    return {
        id: mode,
        teamSize: ArenaModeTeamSize[mode],
        teamCount: ArenaModeTeamCount[mode],
        maps: ["arena"],
        gas: true,
        roundsToWin: ARENA_ROUNDS_TO_WIN,
        respawn: { type: "none" },
        spawnProtection: 0,
        loadout: giveArenaKit,
        victory: eliminationVictory,
    };
}

/**
 * Augments of the modes played in rounds: 1 of 3 between the rounds, `AUGMENT_INTERMISSION` seconds to
 * choose. The first round has no choice.
 */
const ROUNDS_AUGMENTS: ArenaAugmentModeRules = {
    normal: {
        triggers: [{ on: "intermission", picks: 1 }],
        chooseSeconds: AUGMENT_INTERMISSION,
        // one choice for each interval of a match of 5 rounds
        maxPicks: 4,
        limits: {},
    },
    // chaos: 1 choice before the match and 2 in each interval, up to 9
    chaos: {
        triggers: [{ on: "start", picks: 1 }, { on: "intermission", picks: 2 }],
        maxPicks: 9,
    },
};

/** Seconds to choose in the middle of a match (`kills` and `deaths` triggers) */
const AUGMENT_PICK_SECONDS = 20;

/**
 * The augments that come back with every life are capped at 2 stacks on the modes with respawn, where
 * the loadout runs again at each respawn and they would pile up much more than in rounds.
 */
const RESPAWN_LIMITS = { grenadier: 2, supplies: 2, adrenaline: 2 } as const;

/**
 * Augments of the Deathmatch: one choice before the match and one for every 5 kills of the player (the
 * 5th and the 10th, the match ends at 15), at most 3 in the match.
 */
const DEATHMATCH_AUGMENTS: ArenaAugmentModeRules = {
    normal: {
        triggers: [{ on: "start", picks: 1 }, { on: "kills", every: 5, picks: 1, scope: "player", max: 2 }],
        chooseSeconds: AUGMENT_INTERMISSION,
        pickSeconds: AUGMENT_PICK_SECONDS,
        maxPicks: 3,
        limits: RESPAWN_LIMITS,
    },
    // chaos: 2 before the match, a choice every 3 kills (3rd, 6th, 9th, 12th) and, to help who is losing,
    // one every 4 deaths (up to 2), up to 8; the limits of the respawn go away
    chaos: {
        triggers: [
            { on: "start", picks: 2 },
            { on: "kills", every: 3, picks: 1, scope: "player", max: 4 },
            { on: "deaths", every: 4, picks: 1, max: 2 },
        ],
        maxPicks: 8,
        limits: {},
    },
};

/**
 * Augments of the Team Deathmatch: one choice before the match and, for every 4 kills of the team (the
 * 4th, 8th and 12th), one for each player of the team. The team counts because 15 kills split between
 * 2 or 3 players seldom give 5 to each one.
 */
const TEAM_DEATHMATCH_AUGMENTS: ArenaAugmentModeRules = {
    normal: {
        triggers: [{ on: "start", picks: 1 }, { on: "kills", every: 4, picks: 1, scope: "team", max: 3 }],
        chooseSeconds: AUGMENT_INTERMISSION,
        pickSeconds: AUGMENT_PICK_SECONDS,
        maxPicks: 4,
        limits: RESPAWN_LIMITS,
    },
    // chaos: 2 before the match, every 3 kills of the team (3rd to 12th) for each player of the team and one
    // every 4 deaths of the player (up to 2), up to 8
    chaos: {
        triggers: [
            { on: "start", picks: 2 },
            { on: "kills", every: 3, picks: 1, scope: "team", max: 4 },
            { on: "deaths", every: 4, picks: 1, max: 2 },
        ],
        maxPicks: 8,
        limits: {},
    },
};

/**
 * Augments of the Gungame: one choice before the match and one for every 4 kills of the player (the 4th
 * and the 8th, the 12th wins). The weapon changes at every kill, so the damage of one weapon family is
 * noise (Gun Training takes its place) and a kill that also kills a neighbour would skip a level
 * (Death Blast): those are left out of the normal profile.
 */
const GUNGAME_AUGMENTS: ArenaAugmentModeRules = {
    normal: {
        triggers: [{ on: "start", picks: 1 }, { on: "kills", every: 4, picks: 1, scope: "player", max: 2 }],
        chooseSeconds: AUGMENT_INTERMISSION,
        pickSeconds: AUGMENT_PICK_SECONDS,
        maxPicks: 3,
        limits: RESPAWN_LIMITS,
    },
    // chaos: 2 before the match and every 3 kills (3rd, 6th, 9th), up to 5; the weapon families and Death Blast return
    chaos: {
        triggers: [{ on: "start", picks: 2 }, { on: "kills", every: 3, picks: 1, scope: "player", max: 3 }],
        maxPicks: 5,
        limits: {},
    },
    exclude: ["smg_damage", "rifle_damage", "shotgun_damage", "death_blast"],
};

/**
 * Augments of the story: one choice at the start of the mission and one for each checkpoint (today the
 * steps of the mission: the market and the supply crates), at most 3. There is no clock: the choice stays on
 * the screen until the player makes it, the game does not stop and there are zombies. The squad sees what
 * each one picked, there is no human opponent to hide it from. Left out: Bloodlust (every zombie would heal
 * 25: it farms them), Blast Ward (no zombie explodes yet) and Adrenaline Rush (the adrenaline fades in
 * seconds if given in the middle of a mission); Fleet Foot and Regeneration are capped at 2 (the runner
 * zombie moves at 95% of the speed of a player and the stretch between hordes loses its tension).
 */
const STORY_AUGMENTS: ArenaAugmentModeRules = {
    normal: {
        triggers: [{ on: "start", picks: 1 }, { on: "checkpoint", picks: 1 }],
        maxPicks: 3,
        limits: { fleet: 2, regen: 2 },
        teamSees: true,
    },
    // chaos: 2 at the start and 2 at each checkpoint, up to 6; Bloodlust returns, the other two have nothing to do here
    chaos: {
        triggers: [{ on: "start", picks: 2 }, { on: "checkpoint", picks: 2 }],
        maxPicks: 6,
        limits: {},
    },
    exclude: ["bloodlust", "blast_ward", "adrenaline"],
    chaosExclude: ["blast_ward", "adrenaline"],
};

/** What the augments check of a mode to leave out what would break it (`AugmentDef.needs` and `forbids`) */
export function modeCapabilities(rules: ArenaRules): ModeCapability[] {
    const capabilities: ModeCapability[] = [rules.respawn.type === "none" ? "noRespawn" : "respawn"];
    if (rules.levels) capabilities.push("levels");
    if (rules.noLoot) capabilities.push("noLoot");
    if (isStoryMode(rules.id as ArenaMode)) capabilities.push("pve");
    if (rules.teamSize > 1) capabilities.push("team");
    return capabilities;
}

/**
 * Seconds of the pause between two rounds, or before the first one (round 0) when the augments open a
 * window to choose. The 6 s of `ARENA_ROUND_INTERVAL` when nothing is chosen.
 */
export function intermissionSeconds(rules: ArenaRules, round: number) {
    if (round === 0) return rules.augments?.chooseSeconds ?? ARENA_ROUND_INTERVAL;
    return rules.intermission ?? ARENA_ROUND_INTERVAL;
}

/** true when the mode opens a window to choose before the first round */
export function hasStartWindow(rules: ArenaRules) {
    const augments = rules.augments;
    return augments?.chooseSeconds !== undefined && augments.triggers.some((t) => t.on === "start");
}

/** Deathmatch and Team Deathmatch: a single round, respawn, no gas, the kills decide, a tie goes to overtime */
function deathmatchRules(mode: ArenaMode): ArenaRules {
    return {
        ...classicRules(mode),
        maps: ["arena", "rua_sem_saida"],
        gas: false,
        roundsToWin: 1,
        respawn: { type: "timed", delay: DEATHMATCH_RESPAWN_DELAY },
        spawnProtection: DEATHMATCH_SPAWN_PROTECTION,
        killsToWin: DEATHMATCH_KILLS_TO_WIN,
        timeLimit: DEATHMATCH_TIME_LIMIT,
        overtime: { gasStages: DEATHMATCH_OVERTIME_GAS },
        victory: killsVictory(DEATHMATCH_KILLS_TO_WIN, DEATHMATCH_TIME_LIMIT, true),
    };
}

/**
 * Gungame: free for all with the rules of the Deathmatch (single round, respawn after 3 s, 2 s of
 * protection, no gas, 8 minutes, a tie goes to overtime), but the score is the level: every kill
 * swaps the weapon for the next of `GUNGAME_WEAPONS` and the kill with the last one wins. Nobody
 * loses a level by dying, except to a melee weapon. No loot: the gear is the same for all.
 */
function gungameRules(): ArenaRules {
    const count = GUNGAME_WEAPONS.length;
    return {
        ...deathmatchRules("gungame"),
        maps: ["arena", "rua_sem_saida", "patio_quadrado"],
        killsToWin: undefined,
        loadout: giveGungameLoadout,
        levels: {
            weapons: GUNGAME_WEAPONS,
            meleeDeathPenalty: GUNGAME_MELEE_DEATH_PENALTY,
            giveWeapon: giveGungameWeapon,
        },
        noLoot: true,
        victory: levelsVictory(count, DEATHMATCH_TIME_LIMIT, true),
    };
}

/**
 * Story: one squad against zombies, a single round without respawn or gas. `StoryGame` runs the
 * mission and decides when it ends: team 0 wins when it is complete, -1 when everyone died.
 * No bots: they don't follow the objectives and the extraction waits for every survivor.
 */
function storyRules(): ArenaRules {
    return {
        ...classicRules("story"),
        maps: ["story"],
        gas: false,
        roundsToWin: 1,
        noBots: true,
        augmentModes: STORY_AUGMENTS,
        victory: () => undefined,
    };
}

/**
 * Development only (`?arenaMap=<id>`, see `ArenaUi.openTraining`): walk a map alone or with bots,
 * to see it. Deathmatch without a score: nobody wins, the dead come back after 3 s, on any map.
 */
function trainingRules(): ArenaRules {
    return {
        ...deathmatchRules("training"),
        // the story map is an empty island without `StoryGame`
        maps: (Object.keys(ArenaMaps) as MapDefKey[]).filter((map) => map !== "story"),
        killsToWin: undefined,
        timeLimit: undefined,
        overtime: undefined,
        victory: () => undefined,
    };
}

/** The modes the lobby offers (and `training`, not offered). A new mode adds its entry here and its id to `ArenaMode` */
export const ArenaModeRules: Record<ArenaMode, ArenaRules> = {
    "1v1": { ...classicRules("1v1"), maps: ["arena", "patio_quadrado"], augmentModes: ROUNDS_AUGMENTS },
    "2v2": { ...classicRules("2v2"), maps: ["arena", "patio_quadrado"], augmentModes: ROUNDS_AUGMENTS },
    "3v3": { ...classicRules("3v3"), augmentModes: ROUNDS_AUGMENTS },
    // free for all, every player is its own team
    "1v1v1": { ...classicRules("1v1v1"), maps: ["arena", "patio_quadrado"], augmentModes: ROUNDS_AUGMENTS },
    // free for all with respawn, every player is its own team
    "dm": {
        ...deathmatchRules("dm"),
        maps: ["arena", "rua_sem_saida", "patio_quadrado"],
        augmentModes: DEATHMATCH_AUGMENTS,
    },
    // two teams with respawn, the kills of the team add up
    "tdm": { ...deathmatchRules("tdm"), augmentModes: TEAM_DEATHMATCH_AUGMENTS },
    // free for all with respawn where every kill swaps the weapon, the knife kill wins
    "gungame": { ...gungameRules(), augmentModes: GUNGAME_AUGMENTS },
    // co-op mission against zombies
    "story": storyRules(),
    // development only
    "training": trainingRules(),
};

/** true when the mode accepts augments, the lobby only offers the option to these */
export function modeHasAugments(mode: ArenaMode) {
    return ArenaModeRules[mode].augmentModes !== undefined;
}

/** The rules of the room, with the augments of its option (what the lobby, the HUD and the session read) */
export function lobbyRules(state: Pick<ArenaLobbyState, "mode" | "augments">): ArenaRules {
    return getArenaRules(state.mode, state.augments);
}

const resolvedRules = new Map<string, ArenaRules>();

/**
 * The rules of the mode. With the room option of the augments on (`normal` or `chaos`) and a mode
 * that accepts it, the rules come with `augments` and a loadout that gives the augments the player
 * picked after the loadout of the mode, so it also works with the kit of any mode. Any other
 * option, or a mode without augments, gives the rules of the mode as they are.
 */
export function getArenaRules(mode: ArenaMode, option: AugmentRoomOption = "off"): ArenaRules {
    const base = ArenaModeRules[mode];
    if (option === "off" || !base.augmentModes) return base;

    const key = `${mode}:${option}`;
    let rules = resolvedRules.get(key);
    if (!rules) {
        const augments = resolveAugmentRules(base.augmentModes, option, modeCapabilities(base));
        rules = {
            ...base,
            augments,
            loadout: (player, arenaPlayer, level) => {
                base.loadout(player, arenaPlayer, level);
                applyAugments(player, arenaPlayer.augments ?? []);
            },
            // the interval of the modes in rounds is the time to choose
            intermission: augments.triggers.some((t) => t.on === "intermission")
                ? augments.chooseSeconds
                : base.intermission,
        };
        resolvedRules.set(key, rules);
    }
    return rules;
}
