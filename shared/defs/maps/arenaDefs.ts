import { MapId } from "../../gameConfig.ts";
import { util } from "../../utils/util.ts";
import { v2 } from "../../utils/v2.ts";
import type { MapDef } from "../mapDefs.ts";
import { Main, type PartialMapDef } from "./baseDefs.ts";

export const Arena = util.mergeDeep({}, Main, {
    mapId: MapId.Arena,
    desc: { name: "The Yard" },
    gameMode: { maxPlayers: 6, killLeaderEnabled: false },
    /* STRIP_FROM_PROD_CLIENT:START */
    gameConfig: { planes: { timings: [] } },
    lootTable: {
        tier_world: [
            { name: "tier_guns", count: 1, weight: 6 },
            { name: "tier_medical", count: 1, weight: 2 },
            { name: "tier_armor", count: 1, weight: 1 },
        ],
    },
    mapGen: {
        map: {
            baseWidth: 144,
            baseHeight: 144,
            scale: { small: 1, large: 1 },
            extension: 32,
            shoreInset: 16,
            grassInset: 8,
            rivers: { lakes: [], weights: [{ weight: 1, widths: [] }], spawnCabins: false },
        },
        places: [{ name: "The Yard", pos: v2.create(0.5, 0.5) }],
        customSpawnRules: {
            locationSpawns: [
                { type: "container_01", pos: v2.create(0.4, 0.55), rad: 3, retryOnFailure: false },
                { type: "container_01", pos: v2.create(0.6, 0.45), rad: 3, retryOnFailure: false },
            ],
            placeSpawns: [],
        },
        densitySpawns: [{}],
        fixedSpawns: [{ crate_01: 8, stone_01: 12, tree_01: 10, loot_tier_1: 20 }],
        randomSpawns: [],
        spawnReplacements: [{}],
        importantSpawns: [],
    },
    /* STRIP_FROM_PROD_CLIENT:END */
} satisfies PartialMapDef) as MapDef;
