import { v2 } from "../../utils/v2.ts";
import type { MapLayoutItem } from "../mapDefs.ts";

/** Rounds away the float noise of a rotation (1e-16 and -0), items stay readable in a diff */
function clean(n: number) {
    return Math.round(n * 1000) / 1000 + 0;
}

/**
 * Rotates a group of layout items around the center of the map by `quarterTurns` quarter turns
 * (the same direction as `ori`): positions turn and every `ori` goes up by the same amount.
 */
export function rotateLayout(items: MapLayoutItem[], quarterTurns: number): MapLayoutItem[] {
    const turns = ((quarterTurns % 4) + 4) % 4;
    return items.map((item) => {
        const pos = v2.rotate(item.pos, (turns * Math.PI) / 2);
        return {
            ...item,
            pos: v2.create(clean(pos.x), clean(pos.y)),
            ori: ((item.ori ?? 0) + turns) % 4,
        };
    });
}

/**
 * A symmetric map is written once: `items` plus a rotated copy for each of `turns`
 * (`[0, 2]` is a point symmetry, `[0, 1, 2, 3]` is four equal sides), so the symmetry does not
 * depend on the eye.
 */
export function withRotations(items: MapLayoutItem[], turns: number[]): MapLayoutItem[] {
    return turns.flatMap((n) => rotateLayout(items, n));
}
