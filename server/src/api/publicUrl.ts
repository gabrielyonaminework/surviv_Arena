import { isIP } from "node:net";
import type { Log } from "./upnp.ts";

/** true for an address that can be reached from the internet (not private, loopback, CGNAT...) */
export function isPublicIp(ip: string): boolean {
    const version = isIP(ip);
    if (version === 4) {
        const [a, b] = ip.split(".").map(Number);
        return !(
            a === 0
            || a === 10
            || a === 127
            || (a === 100 && b >= 64 && b <= 127)
            || (a === 169 && b === 254)
            || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168)
            || a >= 224
        );
    }
    if (version === 6) {
        const lower = ip.toLowerCase();
        return !(
            lower === "::"
            || lower === "::1"
            || lower.startsWith("fe80:")
            || lower.startsWith("fc")
            || lower.startsWith("fd")
            || lower.startsWith("ff")
            || lower.startsWith("::ffff:")
        );
    }
    return false;
}

export interface AutoPublicUrlOptions {
    port: number;
    protocol: "http" | "https";
    intervalSeconds: number;
    timeoutMs: number;
    /** plain text services that answer with the caller's IP */
    services: string[];
}

export interface PublicUrlOptions {
    /** `arenaPublicUrl`: when set, it always wins and nothing is discovered */
    fixedUrl?: string;
    auto: AutoPublicUrlOptions & { enabled: boolean };
    /** asks the router for its external IP, only set when UPnP is on */
    getRouterIp?: () => Promise<string>;
    /** only changed by tests */
    fetchFn?: typeof fetch;
}

/**
 * Keeps the public address used in the arena invite links. A fixed `arenaPublicUrl` wins. In auto
 * mode the public IP is looked up again every `intervalSeconds` (router first, then web services),
 * so the link follows the home IP without restarting the API. A failed lookup keeps the last address.
 */
export class PublicUrl {
    private discovered?: string;
    private timer?: ReturnType<typeof setInterval>;
    private running = false;
    private failing = false;

    constructor(
        private options: PublicUrlOptions,
        private log: Log,
    ) {}

    /** the address for invite links, undefined when unknown (the client then uses the page origin) */
    get url(): string | undefined {
        return this.options.fixedUrl || this.discovered;
    }

    start() {
        if (this.options.fixedUrl || !this.options.auto.enabled) return;
        void this.refresh();
        this.timer = setInterval(() => void this.refresh(), this.options.auto.intervalSeconds * 1000);
        this.timer.unref?.();
    }

    stop() {
        clearInterval(this.timer);
    }

    private async lookup(): Promise<string | undefined> {
        const { auto, getRouterIp, fetchFn = fetch } = this.options;
        const candidates: Array<() => Promise<string>> = [];
        if (getRouterIp) candidates.push(getRouterIp);
        for (const service of auto.services) {
            candidates.push(async () => {
                const res = await fetchFn(service, {
                    redirect: "error",
                    signal: AbortSignal.timeout(auto.timeoutMs),
                });
                if (!res.ok) throw new Error(`${service} answered ${res.status}`);
                return (await res.text()).trim().slice(0, 64);
            });
        }
        for (const candidate of candidates) {
            try {
                const ip = await candidate();
                if (isPublicIp(ip)) return ip;
            } catch {
                // try the next source
            }
        }
    }

    /** Looks the IP up once. Never throws. */
    async refresh() {
        if (this.running) return;
        this.running = true;
        try {
            const ip = await this.lookup();
            if (!ip) {
                if (!this.failing) {
                    this.log.warn("Public IP lookup failed, keeping the last address and trying again");
                }
                this.failing = true;
                return;
            }
            this.failing = false;
            const { protocol, port } = this.options.auto;
            const url = new URL(`${protocol}://${isIP(ip) === 6 ? `[${ip}]` : ip}:${port}`).origin;
            if (url !== this.discovered) {
                this.log.info(`Arena public URL is now ${url}`);
                this.discovered = url;
            }
        } catch (err) {
            this.log.warn("Public IP lookup failed", err);
        } finally {
            this.running = false;
        }
    }
}
