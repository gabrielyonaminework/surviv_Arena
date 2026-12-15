import { util } from "../../utils/util.ts";
import type { MapDef, MapLayoutItem } from "../mapDefs.ts";
import { Arena } from "./arenaDefs.ts";
import type { PartialMapDef } from "./baseDefs.ts";
import { withRotations } from "./layoutHelpers.ts";

const item = (type: string, x: number, y: number, ori = 0): MapLayoutItem => ({ type, pos: { x, y }, ori });

/**
 * One side of the courtyard. The map is this side four times, each turned a quarter around the
 * center, so every corner is the same fight. Containers in the middle of each edge, sandbags that
 * shelter each corner, a pair of crates and a rock between the corner and the middle, and an arm
 * of the pinwheel of containers around the center.
 */
const side: MapLayoutItem[] = [
    // edge of the map
    item("container_02", 0, -40, 1),
    // the corner: two sandbags shelter the two spawn points from the middle
    item("sandbags_01", -37, -31, 0),
    item("sandbags_01", -28, -39, 1),
    // between the corner and the middle
    item("crate_02", -22, -20),
    item("crate_02", -17.4, -20),
    item("barrel_01", -19.7, -24.2),
    item("stone_03", -12, -32),
    item("hedgehog_01", -30, -12),
    // the pinwheel around the center: every arm leaves the center free
    item("container_01", 6, -10, 0),
];

export const PatioQuadradoLayout: MapLayoutItem[] = [
    ...withRotations(side, [0, 1, 2, 3]),
    // the center, on every axis of the symmetry
    item("crate_02", 0, 0),
];

/** Small, closed and fair: nothing random (D7), no building with a door, no underground (D8) */
export const PatioQuadrado = util.mergeDeep(
    {},
    Arena,
    {
        desc: { name: "Patio Quadrado", buttonText: "patio quadrado" },
        mapGen: {
            map: { baseWidth: 100, baseHeight: 100 },
            densitySpawns: [{}],
            fixedSpawns: [{}],
            layout: PatioQuadradoLayout,
        },
    } satisfies PartialMapDef,
) as MapDef;
