import { WebSocketSignalTransport } from "./webSocketSignalTransport.ts";

/**
 * Signaling over the WebSocket `/arena_signal` of the local server (home hosting, path A of
 * docs/design/networking.md). The same server serves the page.
 */
export class HttpSignalTransport extends WebSocketSignalTransport {
    readonly kind = "http";
}
