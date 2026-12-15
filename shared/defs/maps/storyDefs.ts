import { GasMode } from "../../gameConfig.ts";
import { util } from "../../utils/util.ts";
import type { MapDef } from "../mapDefs.ts";
import { Main, type PartialMapDef } from "./baseDefs.ts";

/**
 * Small town used by the co-op story mode (P2P, up to 4 players against zombies).
 *
 * The map generator only creates the island: the mission layout (street, houses,
 * market, extraction point, cover and zombies) is placed by the story game itself.
 * The gas never moves.
 */
export const Story = util.mergeDeep(
    {},
    Main,
    {
        desc: {
            name: "Story",
            buttonText: "story",
        },
        gameMode: {
            maxPlayers: 4,
            killLeaderEnabled: false,
        },
        gameConfig: {
            planes: {
                timings: [],
            },
            // single inactive stage covering the whole map: the story game never advances it
            gasStages: [
                { mode: GasMode.Inactive, duration: 0, rad: 1.5, damage: 0 },
            ],
        },
        mapGen: {
            map: {
                baseWidth: 272,
                baseHeight: 272,
                scale: { small: 1, large: 1 },
                extension: 48,
                // a thinner beach breaks the grass outline: the whole island renders as sand on some seeds
                shoreInset: 12,
                grassInset: 12,
                rivers: {
                    lakes: [],
                    weights: [{ weight: 1, widths: [] }],
                    spawnCabins: false,
                    masks: [],
                },
            },
            places: [],
            customSpawnRules: {
                locationSpawns: [],
                placeSpawns: [],
            },
            densitySpawns: [{}],
            fixedSpawns: [{}],
            randomSpawns: [],
            spawnReplacements: [{}],
            importantSpawns: [],
        },
    } satisfies PartialMapDef,
) as MapDef;
