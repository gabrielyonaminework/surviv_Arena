import { api } from "../../api.ts";
import { HttpSignalTransport } from "./httpSignalTransport.ts";
import { resolveSignalConfig } from "./signalConfig.ts";
import type { SignalTransport } from "./signalTransport.ts";
import { WorkerSignalTransport } from "./workerSignalTransport.ts";

/** Set when the client is built for a deployed Worker (see HOSTING.md), the default transport then */
export const BUILD_SIGNAL_URL: string | undefined = import.meta.env.VITE_ARENA_SIGNAL_URL || undefined;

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
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    return new HttpSignalTransport(`${protocol}://${api.resolveRoomHost()}/arena_signal`, onOpen);
}
