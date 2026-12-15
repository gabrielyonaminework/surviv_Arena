import { util } from "../../utils/util.ts";
import type { MapDef, MapLayoutItem } from "../mapDefs.ts";
import { Arena } from "./arenaDefs.ts";
import type { PartialMapDef } from "./baseDefs.ts";
import { withRotations } from "./layoutHelpers.ts";

const item = (type: string, x: number, y: number, ori = 0, layer = 0): MapLayoutItem => ({
    type,
    pos: { x, y },
    ori,
    layer,
});

// half of the map, the other half is the same turned 180 degrees around the center
const half: MapLayoutItem[] = [
    // the big house on the north side, door to the street
    item("mansion_structure_01", -22, -34, 0),
    // yard buildings
    item("house_red_01", 36, -35, 0),
    item("shack_01", 42, -9, 0),
    item("outhouse_01", 57, -14, 0),
    item("shack_02", 12, -50, 0),
    item("bunker_structure_03", 24, -22, 0),
    // the street: a bus, cars, a hedgehog and sandbags to cross it
    item("container_01", -12, 2, 1),
    item("hedgehog_01", -4, -3, 0),
    item("sandbags_01", -20, -6, 0),
    item("crate_02", -34, -3),
    item("crate_02", -29.4, -3),
    item("barrel_01", -31.7, 1.4),
    // the dead end
    item("container_02", -66, 0, 0),
    item("sandbags_01", -66, -12, 0),
    item("sandbags_01", -66, 12, 0),
    item("stone_01", 34, -16),
    item("woodpile_01", 29, -56),
];

export const RuaSemSaidaLayout: MapLayoutItem[] = withRotations(half, [0, 2]);

export const RuaSemSaida = util.mergeDeep(
    {},
    Arena,
    {
        desc: { name: "Rua Sem Saida", buttonText: "rua sem saida" },
        mapGen: {
            // same beach and grass border as the Patio Quadrado (see there)
            map: { baseWidth: 150, baseHeight: 130, shoreInset: 12, grassInset: 12 },
            // a light random fill around the fixed objects: a few trees, bushes, rocks and boxes
            densitySpawns: [{ tree_01: 80, bush_01: 120, stone_01: 40, crate_01: 20, barrel_01: 15 }],
            fixedSpawns: [{}],
            layout: RuaSemSaidaLayout,
        },
    } satisfies PartialMapDef,
) as MapDef;
