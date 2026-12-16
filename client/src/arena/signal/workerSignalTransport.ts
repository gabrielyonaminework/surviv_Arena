import { WebSocketSignalTransport } from "./webSocketSignalTransport.ts";

/**
 * Signaling through the Cloudflare Worker of `workers/signal` (path E of docs/design/networking.md):
 * a Durable Object per room. The host connects to the bare address and the Worker makes the room
 * code, a guest connects with `?room=CODE` so the Worker can send it to the right room.
 */
export class WorkerSignalTransport extends WebSocketSignalTransport {
    readonly kind = "worker";

    /** @param serviceUrl ws:// or wss:// address of the Worker's `/signal`, @param room set for a guest */
    constructor(serviceUrl: string, room: string | undefined, onOpen: () => void) {
        const url = new URL(serviceUrl);
        if (room) url.searchParams.set("room", room);
        super(url.href, onOpen);
    }
}
