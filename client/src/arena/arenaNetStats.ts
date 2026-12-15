import type { ArenaNetInfo, ArenaNetPath } from "./arenaTypes.ts";

/** How often the arena sessions sample the peer connections */
export const NET_SAMPLE_MS = 2000;

interface CandidatePairStats {
    id: string;
    type: "candidate-pair";
    state?: string;
    nominated?: boolean;
    selected?: boolean;
    localCandidateId?: string;
    remoteCandidateId?: string;
    currentRoundTripTime?: number;
    bytesSent?: number;
    bytesReceived?: number;
}

interface CandidateStats {
    candidateType?: "host" | "srflx" | "prflx" | "relay";
}

function findSelectedPair(report: RTCStatsReport): CandidatePairStats | undefined {
    let pair: CandidatePairStats | undefined;
    // chrome / safari: the transport points to the selected pair
    report.forEach((s) => {
        if (s.type === "transport" && s.selectedCandidatePairId) {
            pair = report.get(s.selectedCandidatePairId);
        }
    });
    if (pair) return pair;
    // firefox: the pair itself is flagged
    report.forEach((s) => {
        if (s.type !== "candidate-pair") return;
        if (s.selected || (s.nominated && s.state === "succeeded")) pair = s;
    });
    return pair;
}

function pathOf(local?: CandidateStats, remote?: CandidateStats): ArenaNetPath {
    const l = local?.candidateType;
    const r = remote?.candidateType;
    if (!l || !r) return "unknown";
    if (l === "relay" || r === "relay") return "relay";
    if (l === "host" && r === "host") return "lan";
    return "direct";
}

/**
 * Samples a peer connection: RTT and path from the selected ICE candidate pair,
 * throughput from the byte counters between two samples.
 * Also keeps a summary of every sample so a session can be measured end to end.
 */
export class NetSampler {
    private lastAt = 0;
    private lastRx = 0;
    private lastTx = 0;

    samples = 0;
    rttMin = Infinity;
    rttMax = 0;
    rttSum = 0;
    rttCount = 0;
    paths = new Set<ArenaNetPath>();
    info: ArenaNetInfo = { rtt: null, path: "unknown", rxKBps: 0, txKBps: 0 };

    constructor(readonly pc: RTCPeerConnection) {}

    async sample(): Promise<ArenaNetInfo> {
        if (this.pc.connectionState !== "connected") return this.info;
        const report = await this.pc.getStats();
        const pair = findSelectedPair(report);
        if (!pair) return this.info;

        const now = performance.now();
        const rx = pair.bytesReceived ?? 0;
        const tx = pair.bytesSent ?? 0;
        const dt = (now - this.lastAt) / 1000;
        const first = this.lastAt === 0;
        const rtt = pair.currentRoundTripTime !== undefined ? pair.currentRoundTripTime * 1000 : null;

        this.info = {
            rtt: rtt === null ? null : Math.round(rtt),
            path: pathOf(report.get(pair.localCandidateId ?? ""), report.get(pair.remoteCandidateId ?? "")),
            rxKBps: first ? 0 : Math.round(((rx - this.lastRx) / 1024 / dt) * 10) / 10,
            txKBps: first ? 0 : Math.round(((tx - this.lastTx) / 1024 / dt) * 10) / 10,
        };
        this.lastAt = now;
        this.lastRx = rx;
        this.lastTx = tx;

        this.samples++;
        this.paths.add(this.info.path);
        if (rtt !== null) {
            this.rttMin = Math.min(this.rttMin, rtt);
            this.rttMax = Math.max(this.rttMax, rtt);
            this.rttSum += rtt;
            this.rttCount++;
        }
        return this.info;
    }

    summary() {
        return {
            samples: this.samples,
            paths: [...this.paths].join(","),
            rttMinMs: this.rttCount ? Math.round(this.rttMin) : null,
            rttAvgMs: this.rttCount ? Math.round(this.rttSum / this.rttCount) : null,
            rttMaxMs: this.rttCount ? Math.round(this.rttMax) : null,
            lastRxKBps: this.info.rxKBps,
            lastTxKBps: this.info.txKBps,
        };
    }
}

export const NetPathLabels: Record<ArenaNetPath, string> = {
    lan: "LAN",
    direct: "direct",
    relay: "relay (TURN)",
    unknown: "…",
};

/** "42 ms · direct", or "…" while there's no sample yet */
export function formatNet(info: ArenaNetInfo | undefined) {
    if (!info || info.rtt === null) return "…";
    return `${info.rtt} ms · ${NetPathLabels[info.path]}`;
}

/** Summaries exposed on the console as `arenaNetStats()`, to record measurements */
const registry = new Map<string, () => unknown>();

export function registerNetStats(key: string, getter: () => unknown) {
    registry.set(key, getter);
    (globalThis as { arenaNetStats?: () => unknown }).arenaNetStats = () => {
        const out: Record<string, unknown> = {};
        for (const [k, get] of registry) out[k] = get();
        console.table(out);
        return out;
    };
}

export function unregisterNetStats(key: string) {
    registry.delete(key);
}
