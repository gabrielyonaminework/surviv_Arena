import { api } from "../../api.ts";
import { HttpSignalTransport } from "./httpSignalTransport.ts";
import type { SignalTransport } from "./signalTransport.ts";

/** Opens the signaling transport of this session, `onOpen` runs when it is ready to send. */
export function createSignalTransport(onOpen: () => void): SignalTransport {
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    return new HttpSignalTransport(`${protocol}://${api.resolveRoomHost()}/arena_signal`, onOpen);
}
