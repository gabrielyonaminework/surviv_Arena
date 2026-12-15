import type { Game } from "../../../../../server/src/game/game.ts";
import { collider } from "../../../../../shared/utils/collider.ts";
import { v2, type Vec2 } from "../../../../../shared/utils/v2.ts";

/** Side of a cell of the navigation grid, in world units (a player is 2 units wide) */
export const NAV_CELL = 2;
/** A cell is blocked when an obstacle is closer than this to its center: the radius of a player and a margin */
export const NAV_CLEARANCE = 1.35;

/** Side of a cell of the fine grid, `NAV_CELL` must be a multiple of it */
const FINE_CELL = 0.5;
/** The radius of a player: the center of a player cannot be closer than this to an obstacle */
const FINE_CLEARANCE = 1;

const SQRT2 = Math.SQRT2;
/** Neighbours of a cell: dx, dy, cost. The first four are the straight ones */
const STEPS = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, SQRT2],
    [1, -1, SQRT2],
    [-1, 1, SQRT2],
    [-1, -1, SQRT2],
] as const;

/**
 * Occupancy grid of the map and an A* search on it, to walk around the obstacles.
 *
 * The grid is built once when the round starts from the obstacles that block movement, with
 * their size grown by the radius of a player, so a path of free cells is a path a player fits in.
 *
 * shortcut: the grid is not rebuilt when an obstacle is destroyed (a crate or a barrel), so the
 * bots keep walking around the place it was. Rebuild it from `map.obstacles` if that ever matters.
 */
export class NavGrid {
    readonly cols: number;
    readonly rows: number;
    /** 1 for a cell a player cannot stand in */
    readonly blocked: Uint8Array;
    /** world position of the corner of the cell 0 */
    private readonly originX: number;
    private readonly originY: number;

    /**
     * A finer grid (`FINE_CELL`) of the positions where the center of a player is out of every
     * obstacle, used to tell if a straight line is walkable. The coarse one above only decides
     * where the search goes, a line between two free coarse cells may still cut a corner.
     */
    private readonly fine: Uint8Array;
    private readonly fineCols: number;
    private readonly fineRows: number;

    // scratch of the search, reused so a search allocates nothing but its result
    private readonly gScore: Float32Array;
    private readonly parent: Int32Array;
    private readonly seen: Uint32Array;
    private readonly closed: Uint32Array;
    private stamp = 0;
    private heapCell: Int32Array;
    private heapCost: Float32Array;
    private heapSize = 0;

    constructor(
        game: Game,
        readonly cell = NAV_CELL,
        readonly clearance = NAV_CLEARANCE,
    ) {
        const map = game.map;
        const inset = map.shoreInset + map.grassInset;
        this.originX = inset;
        this.originY = inset;
        this.cols = Math.max(1, Math.floor((map.width - 2 * inset) / cell));
        this.rows = Math.max(1, Math.floor((map.height - 2 * inset) / cell));
        const count = this.cols * this.rows;

        this.blocked = new Uint8Array(count);
        this.gScore = new Float32Array(count);
        this.parent = new Int32Array(count);
        this.seen = new Uint32Array(count);
        this.closed = new Uint32Array(count);
        this.heapCell = new Int32Array(count * STEPS.length);
        this.heapCost = new Float32Array(count * STEPS.length);

        const per = Math.round(cell / FINE_CELL);
        this.fineCols = this.cols * per;
        this.fineRows = this.rows * per;
        this.fine = new Uint8Array(this.fineCols * this.fineRows);

        for (const obstacle of map.obstacles) {
            if (obstacle.dead || !obstacle.collidable || obstacle.layer !== 0) continue;
            const box = collider.toAabb(obstacle.collider);
            this.mark(this.blocked, this.cols, this.rows, cell, box, obstacle.collider, clearance);
            this.mark(this.fine, this.fineCols, this.fineRows, FINE_CELL, box, obstacle.collider, FINE_CLEARANCE);
        }
    }

    /** Marks the cells of `grid` whose center is closer than `clearance` to the obstacle */
    private mark(
        grid: Uint8Array,
        cols: number,
        rows: number,
        size: number,
        box: { min: Vec2; max: Vec2 },
        shape: Parameters<typeof collider.intersectCircle>[0],
        clearance: number,
    ) {
        const x0 = Math.max(0, Math.floor((box.min.x - clearance - this.originX) / size));
        const x1 = Math.min(cols - 1, Math.floor((box.max.x + clearance - this.originX) / size));
        const y0 = Math.max(0, Math.floor((box.min.y - clearance - this.originY) / size));
        const y1 = Math.min(rows - 1, Math.floor((box.max.y + clearance - this.originY) / size));
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const i = y * cols + x;
                if (grid[i]) continue;
                const center = v2.create(this.originX + (x + 0.5) * size, this.originY + (y + 0.5) * size);
                if (collider.intersectCircle(shape, center, clearance)) grid[i] = 1;
            }
        }
    }

    private colOf(worldX: number) {
        return Math.floor((worldX - this.originX) / this.cell);
    }

    private rowOf(worldY: number) {
        return Math.floor((worldY - this.originY) / this.cell);
    }

    private centerOf(col: number, row: number): Vec2 {
        return v2.create(
            this.originX + (col + 0.5) * this.cell,
            this.originY + (row + 0.5) * this.cell,
        );
    }

    private inside(col: number, row: number) {
        return col >= 0 && row >= 0 && col < this.cols && row < this.rows;
    }

    /** True when a player cannot stand at `pos` (an obstacle, or out of the playable area) */
    blockedAt(pos: Vec2): boolean {
        const col = Math.floor((pos.x - this.originX) / FINE_CELL);
        const row = Math.floor((pos.y - this.originY) / FINE_CELL);
        if (col < 0 || row < 0 || col >= this.fineCols || row >= this.fineRows) return true;
        return this.fine[row * this.fineCols + col] === 1;
    }

    /** True when the straight line from a to b stays out of the obstacles (a player fits along all of it) */
    lineClear(a: Vec2, b: Vec2): boolean {
        const dist = v2.distance(a, b);
        const steps = Math.ceil(dist / FINE_CELL);
        for (let i = 0; i <= steps; i++) {
            const t = steps === 0 ? 0 : i / steps;
            const x = a.x + (b.x - a.x) * t;
            const y = a.y + (b.y - a.y) * t;
            if (this.blockedAt({ x, y })) return false;
        }
        return true;
    }

    /** The free cell closest to the one asked for, or -1 when there is none nearby */
    private nearestFree(col: number, row: number): number {
        col = Math.min(this.cols - 1, Math.max(0, col));
        row = Math.min(this.rows - 1, Math.max(0, row));
        if (!this.blocked[row * this.cols + col]) return row * this.cols + col;

        for (let ring = 1; ring <= 6; ring++) {
            let best = -1;
            let bestDist = Infinity;
            for (let dy = -ring; dy <= ring; dy++) {
                for (let dx = -ring; dx <= ring; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const x = col + dx;
                    const y = row + dy;
                    if (!this.inside(x, y) || this.blocked[y * this.cols + x]) continue;
                    const dist = dx * dx + dy * dy;
                    if (dist < bestDist) {
                        bestDist = dist;
                        best = y * this.cols + x;
                    }
                }
            }
            if (best !== -1) return best;
        }
        return -1;
    }

    /** A free position of the grid picked with `rand`, or undefined when the grid is full */
    randomFreePos(rand: () => number = Math.random): Vec2 | undefined {
        for (let tries = 0; tries < 40; tries++) {
            const col = Math.floor(rand() * this.cols);
            const row = Math.floor(rand() * this.rows);
            if (!this.blocked[row * this.cols + col]) return this.centerOf(col, row);
        }
        return undefined;
    }

    private heapPush(cell: number, cost: number) {
        let i = this.heapSize++;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (this.heapCost[up] <= cost) break;
            this.heapCell[i] = this.heapCell[up];
            this.heapCost[i] = this.heapCost[up];
            i = up;
        }
        this.heapCell[i] = cell;
        this.heapCost[i] = cost;
    }

    private heapPop(): number {
        const top = this.heapCell[0];
        const cell = this.heapCell[--this.heapSize];
        const cost = this.heapCost[this.heapSize];
        let i = 0;
        for (;;) {
            let child = 2 * i + 1;
            if (child >= this.heapSize) break;
            if (child + 1 < this.heapSize && this.heapCost[child + 1] < this.heapCost[child]) child++;
            if (this.heapCost[child] >= cost) break;
            this.heapCell[i] = this.heapCell[child];
            this.heapCost[i] = this.heapCost[child];
            i = child;
        }
        this.heapCell[i] = cell;
        this.heapCost[i] = cost;
        return top;
    }

    /**
     * Waypoints from `from` to `to` (the start is not in the list, the end is `to`, or the free
     * cell closest to it when `to` is inside an obstacle), straightened where the line is free.
     * undefined when there is no path.
     */
    findPath(from: Vec2, to: Vec2): Vec2[] | undefined {
        const start = this.nearestFree(this.colOf(from.x), this.rowOf(from.y));
        const goal = this.nearestFree(this.colOf(to.x), this.rowOf(to.y));
        if (start === -1 || goal === -1) return undefined;

        const goalX = goal % this.cols;
        const goalY = (goal - goalX) / this.cols;
        const end = this.blockedAt(to) ? this.centerOf(goalX, goalY) : to;
        if (start === goal) return [end];

        const stamp = ++this.stamp;
        this.heapSize = 0;
        this.gScore[start] = 0;
        this.parent[start] = -1;
        this.seen[start] = stamp;
        this.heapPush(start, 0);

        let found = false;
        while (this.heapSize > 0) {
            const cur = this.heapPop();
            if (this.closed[cur] === stamp) continue;
            this.closed[cur] = stamp;
            if (cur === goal) {
                found = true;
                break;
            }

            const cx = cur % this.cols;
            const cy = (cur - cx) / this.cols;
            for (let s = 0; s < STEPS.length; s++) {
                const [dx, dy, cost] = STEPS[s];
                const nx = cx + dx;
                const ny = cy + dy;
                if (!this.inside(nx, ny)) continue;
                const next = ny * this.cols + nx;
                if (this.blocked[next] || this.closed[next] === stamp) continue;
                // no cutting the corner of an obstacle
                if (s >= 4 && (this.blocked[cy * this.cols + nx] || this.blocked[ny * this.cols + cx])) continue;

                const g = this.gScore[cur] + cost;
                if (this.seen[next] === stamp && g >= this.gScore[next]) continue;
                this.seen[next] = stamp;
                this.gScore[next] = g;
                this.parent[next] = cur;
                // octile distance to the goal
                const ex = Math.abs(goalX - nx);
                const ey = Math.abs(goalY - ny);
                this.heapPush(next, g + Math.max(ex, ey) + (SQRT2 - 1) * Math.min(ex, ey));
            }
        }
        if (!found) return undefined;

        const cells: Vec2[] = [];
        for (let c = goal; c !== -1 && c !== start; c = this.parent[c]) {
            const x = c % this.cols;
            cells.push(this.centerOf(x, (c - x) / this.cols));
        }
        cells.reverse();
        cells[cells.length - 1] = end;

        // string pulling: from each point jump to the farthest one it sees
        const path: Vec2[] = [];
        let at = from;
        let i = 0;
        while (i < cells.length) {
            let far = i;
            for (let j = cells.length - 1; j > i; j--) {
                if (this.lineClear(at, cells[j])) {
                    far = j;
                    break;
                }
            }
            path.push(cells[far]);
            at = cells[far];
            i = far + 1;
        }
        return path;
    }
}
