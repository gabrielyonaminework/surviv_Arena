/**
 * Draws the floor plan of the arena maps to `docs/maps/<id>.svg`, so a map can be reviewed in a
 * pull request without running the game.
 *
 *   pnpm exec tsx scripts/arena-map-svg.ts            every map with spawn points
 *   pnpm exec tsx scripts/arena-map-svg.ts <id>...    only those maps
 *   --free                                            red dots where a player can start (to place spawns)
 *
 * It generates the map the way the game does (so the random fill shows too) and draws the
 * colliders of the objects: ground on the left, underground on the right when the map has any.
 * Axes are in game units from the center of the map (x to the right, y down), grid every 10.
 */
import fs from "node:fs";
import path from "node:path";
import { ArenaMaps } from "../client/src/arena/arenaMaps.ts";
import { Config } from "../server/src/config.ts";
import { Game } from "../server/src/game/game.ts";
import type { Building } from "../server/src/game/objects/building.ts";
import type { Obstacle } from "../server/src/game/objects/obstacle.ts";
import { type MapDefKey, MapDefs } from "../shared/defs/mapDefs.ts";
import { TeamMode } from "../shared/gameConfig.ts";
import type { AABB, Collider } from "../shared/utils/coldet.ts";
import { collider } from "../shared/utils/collider.ts";

Config.logging.logDate = false;
Config.logging.debugLogs = false;
Config.logging.infoLogs = false;

const SCALE = 6;
const MARGIN = 28;
const TEAM_COLORS = ["#3b82f6", "#ef4444", "#22c55e", "#eab308"];

function obstacleColor(o: Obstacle) {
    const t = o.type;
    if (t.includes("stairs")) return "#e0a800";
    if (t.includes("door")) return "#a0522d";
    if (t.includes("window") || t.includes("glass")) return "#7ec8e3";
    if (t.includes("wall") || t.includes("column")) return "#3f3f46";
    if (t.startsWith("tree") || t.startsWith("bush")) return "#2e7d32";
    if (t.startsWith("stone") || t.startsWith("silo")) return "#8b8b94";
    if (t.startsWith("crate") || t.startsWith("barrel") || t.startsWith("woodpile")) return "#b5843c";
    if (t.startsWith("sandbags") || t.startsWith("hedgehog")) return "#c2b280";
    return "#6b6b75";
}

function shape(c: Collider, cx: number, cy: number, attrs: string) {
    const x = (v: number) => ((v - cx) * SCALE).toFixed(1);
    const y = (v: number) => ((v - cy) * SCALE).toFixed(1);
    if (c.type === collider.Type.Circle) {
        return `<circle cx="${x(c.pos.x)}" cy="${y(c.pos.y)}" r="${(c.rad * SCALE).toFixed(1)}" ${attrs}/>`;
    }
    const a = collider.toAabb(c) as AABB;
    return `<rect x="${x(a.min.x)}" y="${y(a.min.y)}" width="${((a.max.x - a.min.x) * SCALE).toFixed(1)}" height="${
        ((a.max.y - a.min.y) * SCALE).toFixed(1)
    }" ${attrs}/>`;
}

function panel(title: string, layer: number, game: Game, id: MapDefKey, withSpawns: boolean, showFree: boolean) {
    const map = game.map;
    const cx = map.width / 2;
    const cy = map.height / 2;
    const inset = map.shoreInset + map.grassInset;
    const half = { x: map.width / 2 - inset, y: map.height / 2 - inset };
    const w = half.x * 2 * SCALE;
    const h = half.y * 2 * SCALE;
    const out: string[] = [];
    // the local origin is the center of the map, the group moves it to the middle of the panel
    out.push(`<g transform="translate(${MARGIN + w / 2},${MARGIN + 18 + h / 2})">`);
    out.push(
        `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" fill="${
            layer === 0 ? "#b9d77f" : "#4b4a52"
        }" stroke="#222" stroke-width="2"/>`,
    );
    for (let gx = Math.ceil(-half.x / 10) * 10; gx <= half.x; gx += 10) {
        out.push(
            `<line x1="${gx * SCALE}" y1="${-h / 2}" x2="${gx * SCALE}" y2="${h / 2}" stroke="#000" stroke-opacity="${
                gx === 0 ? 0.35 : 0.1
            }"/>`,
        );
        if (gx % 20 === 0) {
            out.push(`<text x="${gx * SCALE}" y="${-h / 2 - 4}" font-size="10" text-anchor="middle">${gx}</text>`);
        }
    }
    for (let gy = Math.ceil(-half.y / 10) * 10; gy <= half.y; gy += 10) {
        out.push(
            `<line x1="${-w / 2}" y1="${gy * SCALE}" x2="${w / 2}" y2="${gy * SCALE}" stroke="#000" stroke-opacity="${
                gy === 0 ? 0.35 : 0.1
            }"/>`,
        );
        if (gy % 20 === 0) {
            out.push(`<text x="${-w / 2 - 4}" y="${gy * SCALE + 3}" font-size="10" text-anchor="end">${gy}</text>`);
        }
    }

    const buildings = map.buildings as Building[];
    for (const b of buildings) {
        if (b.layer !== layer) continue;
        for (const s of b.surfaces) {
            const fill = s.type === "asphalt" ? "#8d8d93" : s.type === "grass" ? "#9ccc65" : "#e9dfc9";
            for (const c of s.colliders) out.push(shape(c, cx, cy, `fill="${fill}" stroke="none"`));
        }
    }
    for (const o of map.obstacles as Obstacle[]) {
        if (o.layer !== layer || o.dead) continue;
        const bush = o.type.startsWith("bush");
        out.push(
            shape(
                o.collider,
                cx,
                cy,
                `fill="${obstacleColor(o)}" fill-opacity="${bush ? 0.45 : 1}" stroke="#111" stroke-width="0.5"`,
            ),
        );
    }

    if (showFree && layer === 0) {
        // a dot where a player fits with 1.5 units to spare, to choose spawn points
        const ok = (x: number, y: number) => {
            for (const [dx, dy] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
                if (!map.canPlayerSpawn({ x: cx + x + dx, y: cy + y + dy })) return false;
            }
            return true;
        };
        for (let y = -half.y + 2; y < half.y; y += 4) {
            for (let x = -half.x + 2; x < half.x; x += 4) {
                if (ok(x, y)) out.push(`<circle cx="${x * SCALE}" cy="${y * SCALE}" r="1.6" fill="#d00"/>`);
            }
        }
    }

    const info = ArenaMaps[id];
    if (withSpawns && info) {
        info.spawns.forEach((s, i) => {
            const color = s.team === undefined ? "#ffffff" : TEAM_COLORS[s.team % TEAM_COLORS.length];
            out.push(
                `<circle cx="${s.pos.x * SCALE}" cy="${
                    s.pos.y * SCALE
                }" r="9" fill="${color}" stroke="#000" stroke-width="1.5"/>`,
            );
            out.push(
                `<text x="${s.pos.x * SCALE}" y="${
                    s.pos.y * SCALE + 4
                }" font-size="11" font-weight="bold" text-anchor="middle" fill="#000">${i + 1}</text>`,
            );
        });
    }
    out.push("</g>");
    out.push(`<text x="${MARGIN}" y="${MARGIN + 6}" font-size="13" font-weight="bold">${title}</text>`);
    return { svg: out.join("\n"), w: w + MARGIN * 2, h: h + MARGIN * 2 + 18 };
}

function drawMap(id: MapDefKey, showFree: boolean) {
    const game = new Game("svg", { mapName: id, teamMode: TeamMode.Solo });
    const hasUnderground = game.map.buildings.some((b) => b.layer === 1);
    const info = ArenaMaps[id];
    const ground = panel(`${info?.label ?? id} (${id}): ground`, 0, game, id, true, showFree);
    const panels = [ground];
    if (hasUnderground) panels.push(panel("underground", 1, game, id, false, false));

    let x = 0;
    const body = panels.map((p) => {
        const g = `<g transform="translate(${x},0)">${p.svg}</g>`;
        x += p.w;
        return g;
    }).join("\n");

    const counts = new Map<string, number>();
    for (const o of game.map.obstacles) counts.set(o.type, (counts.get(o.type) ?? 0) + 1);
    const pieces = [...game.map.buildings].filter((b) => b.layer === 0).length;
    const legend =
        `${game.map.obstacles.length} obstacles, ${game.map.buildings.length} buildings (${pieces} on the ground)`;
    const height = Math.max(...panels.map((p) => p.h)) + 20;
    game.stop();
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${x}" height="${height}" viewBox="0 0 ${x} ${height}" font-family="sans-serif">
<rect width="${x}" height="${height}" fill="#f5f5f5"/>
${body}
<text x="${MARGIN}" y="${
        height - 6
    }" font-size="11" fill="#333">${legend}. Positions are game units from the center. White = spawn for any team.</text>
</svg>
`;
}

const showFree = process.argv.includes("--free");
const requested = process.argv.slice(2).filter((a) => !a.startsWith("--")) as MapDefKey[];
const ids = requested.length
    ? requested
    : (Object.keys(ArenaMaps) as MapDefKey[]).filter((id) => ArenaMaps[id]!.spawns.length > 0);
const dir = path.join(import.meta.dirname, "..", "docs", "maps");
fs.mkdirSync(dir, { recursive: true });
for (const id of ids) {
    if (!MapDefs[id]) throw new Error(`Unknown map ${id}`);
    const file = path.join(dir, `${id}.svg`);
    fs.writeFileSync(file, drawMap(id, showFree));
    console.log(`wrote ${file}`);
}
// the game timers keep the process alive
process.exit(0);
