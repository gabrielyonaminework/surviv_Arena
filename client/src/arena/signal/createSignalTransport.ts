import { api } from "../../api.ts";
import { HttpSignalTransport } from "./httpSignalTransport.ts";
import { resolveSignalConfig } from "./signalConfig.ts";
import type { SignalTransport } from "./signalTransport.ts";
import { type JoinTrysteroRoom, type TrysteroRoom, TrysteroSignalTransport } from "./trysteroSignalTransport.ts";
import { WorkerSignalTransport } from "./workerSignalTransport.ts";

/** Set when the client is built for a deployed Worker (see HOSTING.md), the default transport then */
export const BUILD_SIGNAL_URL: string | undefined = import.meta.env.VITE_ARENA_SIGNAL_URL || undefined;

/**
 * Loads the Trystero strategy only when a session asks for it, so the others do not pay for the
 * library. With a relay address (`?signalUrl=`) it is the self-hosted relay of `@trystero-p2p/ws-relay`,
 * without one the public Nostr relays of `trystero`.
 */
async function loadTrystero(relayUrl: string | undefined): Promise<JoinTrysteroRoom> {
    if (relayUrl) {
        const { joinRoom } = await import("@trystero-p2p/ws-relay");
        return (config, roomId) =>
            joinRoom({ ...config, relayConfig: { urls: [relayUrl] } }, roomId) as unknown as TrysteroRoom;
    }
    const { joinRoom } = await import("trystero");
    return joinRoom as unknown as JoinTrysteroRoom;
}

/** The transport this page uses: the query of the page, or else what the build was made for. */
export function currentSignalConfig() {
    return resolveSignalConfig(window.location.search, BUILD_SIGNAL_URL);
}

/**
 * Opens the signaling transport of this session, `onOpen` runs when it is ready to send.
 * `room` is the code a guest joins (the host has none yet).
 */
export function createSignalTransport(onOpen: () => void, room?: string): SignalTransport {
    const config = currentSignalConfig();
    if (config.kind === "worker" && config.url) return new WorkerSignalTransport(config.url, room, onOpen);
    if (config.kind === "trystero") {
        return new TrysteroSignalTransport(() => loadTrystero(config.url), room, onOpen);
    }
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    return new HttpSignalTransport(`${protocol}://${api.resolveRoomHost()}/arena_signal`, onOpen);
}
