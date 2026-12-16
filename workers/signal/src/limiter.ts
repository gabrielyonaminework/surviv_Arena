import { DurableObject } from "cloudflare:workers";

/** [most attempts, per this many ms] */
const LIMITS = {
    /** any socket, host or guest */
    connect: [30, 60_000],
    /** a new room */
    host: [10, 60_000],
} as const;

export type LimitKind = keyof typeof LIMITS;

/**
 * Counts what one IP address does, one object per address (the Worker names it with the address).
 * shortcut: the counters live in memory, an object that slept forgets them, which only forgives an
 * address that was quiet anyway; there is no cap on sockets open at once, add one if abused.
 */
export class IpLimiter extends DurableObject {
    private hits: Record<LimitKind, number[]> = { connect: [], host: [] };

    /** true when this attempt is within the limit (and it counts), false when it is too much */
    allow(kind: LimitKind): boolean {
        const [most, perMs] = LIMITS[kind];
        const now = Date.now();
        const recent = this.hits[kind].filter((at) => now - at < perMs);
        if (recent.length >= most) {
            this.hits[kind] = recent;
            return false;
        }
        recent.push(now);
        this.hits[kind] = recent;
        return true;
    }
}
