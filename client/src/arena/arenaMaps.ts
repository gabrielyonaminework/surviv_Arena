/**
 * What the arena knows about each of its maps, on top of the `MapDef` in `shared/defs/mapDefs.ts`:
 * the name in the lobby and where the players start. A mode lists the maps it accepts in
 * `ArenaRules.maps`.
 *
 * Kept free of DOM / node imports so the host worker, the session and the UI can all import it.
 */

import type { MapDefKey } from "../../../shared/defs/mapDefs.ts";
import type { Vec2 } from "../../../shared/utils/v2.ts";

/** A place where a player starts or comes back after dying */
export interface ArenaMapSpawn {
    /** team that starts here, undefined: any team (free for all modes use these) */
    team?: number;
    /** game units from the center of the map */
    pos: Vec2;
}

export interface ArenaMapInfo {
    id: MapDefKey;
    /** name in the lobby */
    label: string;
    /**
     * The map looks the same turned around its center: 2 is half a turn (point symmetry), 4 is a
     * quarter turn (four equal sides). The test checks the layout and the spawn points.
     */
    symmetry?: 2 | 4;
    /**
     * Where players start (one point for each player of the team, with some room between) and come
     * back after dying. Empty: the map is generated and `ArenaGame` spreads the teams around the
     * center and respawns on any free point, as it always did (the `arena` map).
     */
    spawns: ArenaMapSpawn[];
}

const at = (x: number, y: number, team?: number): ArenaMapSpawn => ({ team, pos: { x, y } });

export const ArenaMaps: Partial<Record<MapDefKey, ArenaMapInfo>> = {
    arena: { id: "arena", label: "Arena", spawns: [] },
    rua_sem_saida: {
        id: "rua_sem_saida",
        label: "Rua Sem Saída",
        symmetry: 2,
        spawns: [
            // team 0 in the yard strip east of the north-east house, team 1 the same turned 180 degrees
            at(61, -44, 0),
            at(61, -34, 0),
            at(61, -24, 0),
            at(-61, 44, 1),
            at(-61, 34, 1),
            at(-61, 24, 1),
            // free for all: the ends of the street and the corners behind the two big houses
            at(-60, -16),
            at(60, 16),
            at(-62, -48),
            at(62, 48),
        ],
    },
    patio_quadrado: {
        id: "patio_quadrado",
        label: "Pátio Quadrado",
        symmetry: 4,
        spawns: [
            // one corner for each team, two points side by side (6 apart) for the teams of 2.
            // The free for all modes use the first point of each corner
            at(-40, -40, 0),
            at(-34, -40, 0),
            at(40, 40, 1),
            at(34, 40, 1),
            at(40, -40, 2),
            at(40, -34, 2),
            at(-40, 40, 3),
            at(-40, 34, 3),
        ],
    },
    // the town and the start of the survivors are built by `StoryGame`
    story: { id: "story", label: "Supply Run", spawns: [] },
};

/** Name of the map in the lobby */
export function arenaMapLabel(id: MapDefKey) {
    return ArenaMaps[id]?.label ?? id;
}

/** How far from a spawn point `freeSpotNear` looks for a free place, game units */
export const SPAWN_SEARCH_RADIUS = 4;

/**
 * The point itself when a player fits there, else the closest free place around it (a tree or a
 * crate of the random fill may sit on a spawn point). undefined when there is none.
 */
export function freeSpotNear(pos: Vec2, isFree: (pos: Vec2) => boolean): Vec2 | undefined {
    if (isFree(pos)) return pos;
    for (let rad = 1; rad <= SPAWN_SEARCH_RADIUS; rad++) {
        for (let i = 0; i < 12; i++) {
            const angle = (i / 12) * Math.PI * 2;
            const spot = { x: pos.x + Math.cos(angle) * rad, y: pos.y + Math.sin(angle) * rad };
            if (isFree(spot)) return spot;
        }
    }
    return undefined;
}
