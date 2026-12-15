/**
 * Rules of an arena mode. `ArenaGame` has no mode logic of its own: it reads everything that
 * changes from one mode to another from an `ArenaRules` object, so a new mode is a new object
 * (see `ArenaModeRules` below), not a copy of `ArenaGame`.
 *
 * Kept free of DOM / node imports so the host worker and the session can both import it.
 */

import type { Player } from "../../../server/src/game/objects/player.ts";
import type { MapDefKey } from "../../../shared/defs/mapDefs.ts";
import { GameObjectDefs } from "../../../shared/defs/register.ts";
import { GameConfig } from "../../../shared/gameConfig.ts";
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
    /**
     * Gives the loadout to a player that just joined the round. Runs again whenever a rule
     * (a respawn, a level up) needs to hand it out.
     */
    loadout: (player: Player, arenaPlayer: ArenaRoundPlayer) => void;
    /**
     * Victory rule, asked every time a player dies or leaves. Returns the winning team, -1 for
     * a draw, or undefined to keep the round going.
     */
    victory: (round: ArenaRoundView) => ArenaRoundResult | undefined;
}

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

function classicRules(mode: ArenaMode): ArenaRules {
    return {
        id: mode,
        teamSize: ArenaModeTeamSize[mode],
        teamCount: ArenaModeTeamCount[mode],
        mapName: "arena",
        gas: true,
        roundsToWin: ARENA_ROUNDS_TO_WIN,
        respawn: { type: "none" },
        loadout: giveArenaKit,
        victory: eliminationVictory,
    };
}

/** The modes the lobby offers. A new mode adds its entry here and its id to `ArenaMode` */
export const ArenaModeRules: Record<ArenaMode, ArenaRules> = {
    "1v1": classicRules("1v1"),
    "2v2": classicRules("2v2"),
    "3v3": classicRules("3v3"),
    // free for all, every player is its own team
    "1v1v1": classicRules("1v1v1"),
};

export function getArenaRules(mode: ArenaMode): ArenaRules {
    return ArenaModeRules[mode];
}
