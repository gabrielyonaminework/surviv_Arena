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
import {
    ARENA_ROUNDS_TO_WIN,
    type ArenaMode,
    ArenaModeTeamCount,
    ArenaModeTeamSize,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
    type ArenaTeam,
    getArenaKit,
} from "./arenaTypes.ts";

type InventoryItem = Parameters<Player["invManager"]["set"]>[0];

/** What the victory rule sees of the round in progress, rebuilt on every check */
export interface ArenaRoundView {
    /** teams with at least one living player */
    aliveTeams: ArenaTeam[];
    /** kills made against other teams, one entry per team */
    kills: number[];
    /** seconds since the round started (after the countdown) */
    elapsed: number;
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

export interface ArenaRules {
    id: string;
    /** players per team, 1 makes every player its own team */
    teamSize: number;
    teamCount: number;
    /** map of `shared/defs/mapDefs.ts`; its size follows the team size */
    mapName: MapDefKey;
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
     * (a respawn, a level up) needs to hand it out.
     */
    loadout: (player: Player, arenaPlayer: ArenaRoundPlayer) => void;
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

/** Gives the kit picked by the player: weapons, armor, backpack, scope, items and ammo */
export function giveArenaKit(player: Player, arenaPlayer: ArenaRoundPlayer) {
    const kit = getArenaKit(arenaPlayer.kit);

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
    return (round: ArenaRoundView): ArenaVerdict => {
        if (round.overtime) return eliminationVictory(round);

        const best = Math.max(...round.kills);
        if (best < killsToWin && round.elapsed < timeLimit) return undefined;

        const leaders = round.kills.flatMap((k, team) => (k === best ? [team] : []));
        if (leaders.length === 1) return leaders[0];
        return overtime ? { overtime: leaders } : -1;
    };
}

function classicRules(mode: ArenaMode): ArenaRules {
    return {
        id: mode,
        teamSize: ArenaModeTeamSize[mode],
        teamCount: ArenaModeTeamCount[mode],
        mapName: "arena",
        gas: true,
        roundsToWin: ARENA_ROUNDS_TO_WIN,
        respawn: { type: "none" },
        spawnProtection: 0,
        loadout: giveArenaKit,
        victory: eliminationVictory,
    };
}

/** Deathmatch and Team Deathmatch: a single round, respawn, no gas, the kills decide, a tie goes to overtime */
function deathmatchRules(mode: ArenaMode): ArenaRules {
    return {
        ...classicRules(mode),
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

/** The modes the lobby offers. A new mode adds its entry here and its id to `ArenaMode` */
export const ArenaModeRules: Record<ArenaMode, ArenaRules> = {
    "1v1": classicRules("1v1"),
    "2v2": classicRules("2v2"),
    "3v3": classicRules("3v3"),
    // free for all, every player is its own team
    "1v1v1": classicRules("1v1v1"),
    // free for all with respawn, every player is its own team
    "dm": deathmatchRules("dm"),
    // two teams with respawn, the kills of the team add up
    "tdm": deathmatchRules("tdm"),
};

export function getArenaRules(mode: ArenaMode): ArenaRules {
    return ArenaModeRules[mode];
}
