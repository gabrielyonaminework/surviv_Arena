import type { SignalTransportKind } from "./signalTransport.ts";

/** Which signaling transport a session uses, and where the service is when it is not the page's own server */
export interface SignalConfig {
    kind: SignalTransportKind;
    /** ws:// or wss:// address: the Worker's `/signal` for `worker`, a relay of our own for `trystero` (optional) */
    url?: string;
}

/** the transports that exist */
const KINDS: readonly SignalTransportKind[] = ["http", "worker", "trystero"];

/** `signal` picks the transport and `signalUrl` the address of the Worker, in the query of the page */
export const SIGNAL_PARAM = "signal";
export const SIGNAL_URL_PARAM = "signalUrl";

function wsUrl(value: string | null | undefined): string | undefined {
    if (!value) return undefined;
    try {
        const url = new URL(value);
        return url.protocol === "ws:" || url.protocol === "wss:" ? url.href : undefined;
    } catch {
        return undefined;
    }
}

/**
 * The default is the local server (`http`) until a Worker is deployed. A build made with
 * `VITE_ARENA_SIGNAL_URL` set (see HOSTING.md) defaults to that Worker instead. The query of the
 * page (`?signal=http|worker|trystero&signalUrl=wss://...`) wins over the default, which is how the
 * transports are tested and how an invite link makes the guest use the transport of the host.
 */
export function resolveSignalConfig(search: string, buildUrl?: string): SignalConfig {
    const params = new URLSearchParams(search);
    const built = wsUrl(buildUrl);
    const fallbackKind: SignalTransportKind = built ? "worker" : "http";
    const asked = params.get(SIGNAL_PARAM);
    const kind = KINDS.find((k) => k === asked) ?? fallbackKind;
    if (kind === "http") return { kind };
    const askedUrl = wsUrl(params.get(SIGNAL_URL_PARAM));
    if (kind === "trystero") {
        // `signalUrl` is optional here: a relay of our own (ws-relay), the public relays when there is none
        return askedUrl ? { kind, url: askedUrl } : { kind };
    }
    const url = askedUrl ?? built;
    // a Worker with no address cannot be used, the local server is the one that always exists
    return url ? { kind, url } : { kind: "http" };
}

/** What an invite link adds to its query so that the guest uses the same transport as the host. */
export function inviteSignalParams(config: SignalConfig, buildUrl?: string): Record<string, string> {
    const fallback = resolveSignalConfig("", buildUrl);
    if (config.kind === fallback.kind && config.url === fallback.url) return {};
    return config.url
        ? { [SIGNAL_PARAM]: config.kind, [SIGNAL_URL_PARAM]: config.url }
        : { [SIGNAL_PARAM]: config.kind };
}
