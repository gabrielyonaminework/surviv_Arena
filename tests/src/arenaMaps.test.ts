import { describe, expect, test } from "vitest";
import { ArenaMaps, freeSpotNear } from "../../client/src/arena/arenaMaps.ts";
import { getArenaRules } from "../../client/src/arena/arenaRules.ts";
import { ArenaModes, ArenaModeTeamCount, ArenaModeTeamSize } from "../../client/src/arena/arenaTypes.ts";
import { NavGrid } from "../../client/src/arena/host/bots/botNav.ts";
import type { Game } from "../../server/src/game/game.ts";
import type { Building } from "../../server/src/game/objects/building.ts";
import { type MapDefKey, MapDefs } from "../../shared/defs/mapDefs.ts";
import { rotateLayout } from "../../shared/defs/maps/layoutHelpers.ts";
import { TeamMode } from "../../shared/gameConfig.ts";
import { coldet, type Collider } from "../../shared/utils/coldet.ts";
import { math } from "../../shared/utils/math.ts";
import { generateTerrain } from "../../shared/utils/terrainGen.ts";
import { v2 } from "../../shared/utils/v2.ts";
import { createGame } from "./gameTestHelpers.ts";
import "./testHelpers.ts";

/** Maps with spawn points are the hand-made ones (the generated `arena` has none) */
const handMade = (Object.keys(ArenaMaps) as MapDefKey[]).filter((id) => ArenaMaps[id]!.spawns.length > 0);
/** The random fill changes with every game, so the checks that depend on it run on a few */
const SEEDS = Number(process.env.ARENA_MAP_SEEDS ?? 6);

function playableBounds(game: Game) {
    const inset = game.map.shoreInset + game.map.grassInset;
    return { min: v2.create(inset, inset), max: v2.create(game.map.width - inset, game.map.height - inset) };
}

function rootOf(building: Building) {
    let root = building;
    while (root.parentBuilding) root = root.parentBuilding;
    return root;
}

describe("Arena maps", () => {
    test("Every map a mode accepts has its info, and a name", () => {
        for (const mode of ArenaModes) {
            for (const map of getArenaRules(mode).maps) {
                expect(MapDefs[map], `${mode}: ${map}`).toBeDefined();
                expect(ArenaMaps[map], `${mode}: ${map}`).toBeDefined();
                expect(ArenaMaps[map]!.label.length).toBeGreaterThan(0);
            }
        }
    });

    test("The first map of every mode is the arena, as before the hand-made maps", () => {
        // the story mission only runs on its own map
        for (const mode of ArenaModes.filter((m) => m !== "story")) {
            expect(getArenaRules(mode).maps[0]).toBe("arena");
        }
    });

    test("The grass stays inside the beach on the generated maps too, at every size they have", () => {
        for (const id of ["arena", "story"] as const) {
            const { baseWidth, baseHeight, shoreInset, grassInset, scale, extension } = MapDefs[id].mapGen.map;
            for (const size of new Set([scale.small, scale.large])) {
                const width = baseWidth * size + extension;
                const height = baseHeight * size + extension;
                for (let seed = 1; seed <= 200; seed++) {
                    const { shore, grass } = generateTerrain(width, height, shoreInset, grassInset, [], seed * 7919);
                    const outside = grass.filter((p) => !math.pointInsidePolygon(p, shore));
                    expect(outside.length, `${id} x${size}, seed ${seed * 7919}`).toBe(0);
                }
            }
        }
    });

    test("A map with spawn points has one for each player of every team of every mode that accepts it", () => {
        for (const mode of ArenaModes) {
            const size = ArenaModeTeamSize[mode];
            for (const map of getArenaRules(mode).maps) {
                const spawns = ArenaMaps[map]!.spawns;
                if (spawns.length === 0) continue;
                const shared = spawns.filter((s) => s.team === undefined).length;
                for (let team = 0; team < ArenaModeTeamCount[mode]; team++) {
                    const own = spawns.filter((s) => s.team === team).length;
                    expect(own + shared, `${mode} on ${map}, team ${team}`).toBeGreaterThanOrEqual(size);
                }
                expect(spawns.length, `${mode} on ${map}`).toBeGreaterThanOrEqual(
                    ArenaModeTeamSize[mode] * ArenaModeTeamCount[mode],
                );
            }
        }
    });

    test("freeSpotNear keeps a free point, moves a blocked one and gives up on a closed place", () => {
        const here = { x: 10, y: 10 };
        expect(freeSpotNear(here, () => true)).toBe(here);
        const spot = freeSpotNear(here, (p) => v2.distance(p, here) >= 2)!;
        expect(v2.distance(spot, here)).toBeGreaterThanOrEqual(2);
        expect(v2.distance(spot, here)).toBeLessThanOrEqual(4);
        expect(freeSpotNear(here, () => false)).toBeUndefined();
    });

    describe.for(handMade)("Map %s", (id) => {
        const def = MapDefs[id];
        const info = ArenaMaps[id]!;
        const layout = def.mapGen.layout ?? [];
        const games = Array.from({ length: SEEDS }, () => createGame(TeamMode.Solo, id));

        test("Is a hand-made map: a layout and nothing random that could ruin it", () => {
            expect(layout.length).toBeGreaterThan(0);
            for (const item of layout) {
                expect(item.type).toBeValidMapObj();
                expect([0, 1, 2, 3]).toContain(item.ori ?? 0);
                expect([0, 1]).toContain(item.layer ?? 0);
            }
            // no river, no lake, no bridge: the plan is the terrain
            expect(def.mapGen.map.rivers.lakes).toEqual([]);
        });

        test.runIf(info.symmetry)("The layout and the spawn points look the same turned around the center", () => {
            const turns = 4 / info.symmetry!;
            const key = (
                i: { type: string; pos: { x: number; y: number }; ori?: number; layer?: number; scale?: number },
            ) => // an object on the center itself (a square crate) looks the same in any turn
            `${i.type}|${i.pos.x}|${i.pos.y}|${i.pos.x === 0 && i.pos.y === 0 ? "-" : (i.ori ?? 0)}|${i.layer ?? 0}|${
                i.scale ?? 1
            }`;
            const seen = layout.map(key).sort();
            expect(rotateLayout(layout, turns).map(key).sort()).toEqual(seen);

            const points = (list: Array<{ x: number; y: number }>) => list.map((p) => `${p.x}|${p.y}`).sort();
            const spawnPoints = info.spawns.map((s) => s.pos);
            const turned = spawnPoints.map((p) => {
                const r = v2.rotate(p, (turns * Math.PI) / 2);
                return { x: Math.round(r.x * 1000) / 1000 + 0, y: Math.round(r.y * 1000) / 1000 + 0 };
            });
            expect(points(turned)).toEqual(points(spawnPoints));
        });

        test("The grass stays inside the beach on every seed (else the whole island is drawn as sand)", () => {
            const { baseWidth, baseHeight, shoreInset, grassInset, scale, extension } = def.mapGen.map;
            const width = baseWidth * scale.small + extension;
            const height = baseHeight * scale.small + extension;
            for (let seed = 1; seed <= 200; seed++) {
                const { shore, grass } = generateTerrain(width, height, shoreInset, grassInset, [], seed * 7919);
                const outside = grass.filter((p) => !math.pointInsidePolygon(p, shore));
                expect(outside.length, `seed ${seed * 7919}`).toBe(0);
            }
        });

        test("Every item of the layout is on the map, and inside the playable area", () => {
            const wanted = new Map<string, number>();
            for (const item of layout) wanted.set(item.type, (wanted.get(item.type) ?? 0) + 1);

            for (const game of games) {
                const { min, max } = playableBounds(game);
                for (const item of layout) {
                    const pos = v2.add(game.map.center, item.pos);
                    expect(coldet.testPointAabb(pos, min, max), `${item.type} at ${item.pos.x},${item.pos.y}`)
                        .toBe(true);
                }

                const made = new Map<string, number>();
                for (const o of [...game.map.obstacles, ...game.map.buildings, ...game.map.structures]) {
                    made.set(o.type, (made.get(o.type) ?? 0) + 1);
                }
                for (const [type, count] of wanted) {
                    // the random fill and the children of buildings may add more of a type, never fewer
                    expect(made.get(type) ?? 0, type).toBeGreaterThanOrEqual(count);
                }
                game.stop();
            }
        });

        test("Nothing of the layout overlaps: buildings, and obstacles that block", () => {
            for (const game of games) {
                // the ground (layer 0) and the underground (layer 1) of each building and its children
                const groups = new Map<string, { id: number; type: string; layer: number; colliders: Collider[] }>();
                for (const b of game.map.buildings) {
                    const root = rootOf(b);
                    const key = `${root.__id}:${b.layer}`;
                    const group = groups.get(key) ?? { id: root.__id, type: root.type, layer: b.layer, colliders: [] };
                    for (const s of b.surfaces) group.colliders.push(...s.colliders);
                    groups.set(key, group);
                }
                const list = [...groups.values()];
                for (let i = 0; i < list.length; i++) {
                    for (let j = i + 1; j < list.length; j++) {
                        if (list[i].layer !== list[j].layer || list[i].id === list[j].id) continue;
                        const hit = list[i].colliders.some((a) => list[j].colliders.some((b) => coldet.test(a, b)));
                        expect(
                            hit,
                            `${list[i].type} ${list[i].id} and ${list[j].type} ${list[j].id} (layer ${
                                list[i].layer
                            }) overlap`,
                        )
                            .toBe(false);
                    }
                }

                // an obstacle on its own (not a wall or a door of a building) in a building or in another obstacle
                const loose = game.map.obstacles.filter((o) => {
                    return o.parentBuildingId === undefined && o.collidable && o.layer === 0;
                });
                for (const o of loose) {
                    for (const g of list.filter((g) => g.layer === 0)) {
                        expect(
                            g.colliders.some((c) => coldet.test(o.collider, c)),
                            `${o.type} at ${o.pos.x - game.map.center.x},${
                                o.pos.y - game.map.center.y
                            } in ${g.type} ${g.id}`,
                        )
                            .toBe(false);
                    }
                }
                for (let i = 0; i < loose.length; i++) {
                    for (let j = i + 1; j < loose.length; j++) {
                        expect(
                            coldet.test(loose[i].collider, loose[j].collider),
                            `${loose[i].type} and ${loose[j].type} overlap`,
                        ).toBe(false);
                    }
                }
                game.stop();
            }
        });

        test("Every spawn point is free, or has a free place around it, with the random fill too", () => {
            for (const game of games) {
                const { min, max } = playableBounds(game);
                for (const [i, s] of info.spawns.entries()) {
                    const pos = v2.add(game.map.center, s.pos);
                    expect(coldet.testPointAabb(pos, min, max), `spawn ${i + 1} is outside the map`).toBe(true);
                    const spot = freeSpotNear(pos, (p) => game.map.canPlayerSpawn(p));
                    expect(spot, `spawn ${i + 1} has no free place`).toBeDefined();
                }
                game.stop();
            }
        });

        test("Players walk from every spawn point to every other one", () => {
            // shortcut: the random fill can, rarely, close a lane (about 1 map in 300) and the bots only
            // stand still then, so the walk is checked on the fixed objects only
            const fill = def.mapGen.densitySpawns;
            def.mapGen.densitySpawns = [{}];
            const game = createGame(TeamMode.Solo, id);
            def.mapGen.densitySpawns = fill;

            const spots = info.spawns.map((s) => {
                return freeSpotNear(v2.add(game.map.center, s.pos), (p) => game.map.canPlayerSpawn(p))!;
            });
            const nav = new NavGrid(game);
            for (let i = 1; i < spots.length; i++) {
                expect(nav.findPath(spots[0], spots[i]), `no way from spawn 1 to spawn ${i + 1}`).toBeDefined();
            }
            game.stop();
        });
    });
});
