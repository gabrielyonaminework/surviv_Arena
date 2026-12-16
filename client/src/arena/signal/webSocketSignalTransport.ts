import type {
    SignalClientMsg,
    SignalData,
    SignalMsg,
    SignalTransport,
    SignalTransportKind,
} from "./signalTransport.ts";

/** A signaling transport over one WebSocket that speaks the JSON protocol of `signalTransport.ts`. */
export abstract class WebSocketSignalTransport implements SignalTransport {
    abstract readonly kind: SignalTransportKind;
    ws: WebSocket;
    onMsg: (msg: SignalMsg) => void = () => {};
    onClose: () => void = () => {};

    /** @param url ws:// or wss:// address to connect to, @param onOpen runs when the socket is ready */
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
