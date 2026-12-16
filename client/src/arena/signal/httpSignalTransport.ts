import type { SignalClientMsg, SignalData, SignalMsg, SignalTransport } from "./signalTransport.ts";

/**
 * Signaling over the WebSocket `/arena_signal` of the local server (home hosting, path A of
 * docs/design/networking.md). The same server serves the page.
 */
export class HttpSignalTransport implements SignalTransport {
    readonly kind = "http";
    ws: WebSocket;
    onMsg: (msg: SignalMsg) => void = () => {};
    onClose: () => void = () => {};

    /** @param url ws:// or wss:// address of `/arena_signal`, @param onOpen runs when the socket is ready */
    constructor(url: string, onOpen: () => void) {
        this.ws = new WebSocket(url);
        this.ws.onopen = onOpen;
        this.ws.onmessage = (e) => {
            try {
                this.onMsg(JSON.parse(e.data));
            } catch (err) {
                console.error("Invalid arena signal msg", err);
            }
        };
        this.ws.onclose = () => this.onClose();
        this.ws.onerror = () => this.ws.close();
    }

    send(msg: SignalClientMsg) {
        if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }

    signal(to: string, data: SignalData) {
        this.send({ t: "signal", to, data });
    }

    close() {
        this.onClose = () => {};
        this.ws.close();
    }
}
