import { afterEach, describe, expect, test, vi } from "vitest";
import { HttpSignalTransport } from "../../client/src/arena/signal/httpSignalTransport.ts";
import type { SignalMsg } from "../../client/src/arena/signal/signalTransport.ts";

/** just enough of a WebSocket to drive the transport */
class FakeWebSocket {
    static OPEN = 1;
    static last: FakeWebSocket;
    readyState = 0;
    sent: string[] = [];
    closed = false;
    onopen: () => void = () => {};
    onmessage: (e: { data: string }) => void = () => {};
    onclose: () => void = () => {};
    onerror: () => void = () => {};
    constructor(readonly url: string) {
        FakeWebSocket.last = this;
    }
    send(data: string) {
        this.sent.push(data);
    }
    close() {
        this.closed = true;
        this.onclose();
    }
}

afterEach(() => vi.unstubAllGlobals());

function open() {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const onOpen = vi.fn();
    const transport = new HttpSignalTransport("ws://host/arena_signal", onOpen);
    return { transport, ws: FakeWebSocket.last, onOpen };
}

describe("HttpSignalTransport", () => {
    test("connects to the url, tells when it is ready and sends JSON only while open", () => {
        const { transport, ws, onOpen } = open();
        expect(transport.kind).toBe("http");
        expect(ws.url).toBe("ws://host/arena_signal");
        transport.send({ t: "host" });
        expect(ws.sent).toEqual([]);
        ws.readyState = FakeWebSocket.OPEN;
        ws.onopen();
        expect(onOpen).toHaveBeenCalledOnce();
        transport.send({ t: "join", room: "ABCDE" });
        transport.signal("host", { kind: "ice", candidate: { candidate: "x" } });
        expect(ws.sent.map((m) => JSON.parse(m))).toEqual([
            { t: "join", room: "ABCDE" },
            { t: "signal", to: "host", data: { kind: "ice", candidate: { candidate: "x" } } },
        ]);
    });

    test("delivers the messages and survives garbage", () => {
        const { transport, ws } = open();
        const got: SignalMsg[] = [];
        transport.onMsg = (msg) => got.push(msg);
        const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
        ws.onmessage({ data: "not json" });
        ws.onmessage({ data: JSON.stringify({ t: "peer", peerId: "p1" }) });
        quiet.mockRestore();
        expect(got).toEqual([{ t: "peer", peerId: "p1" }]);
    });

    test("tells when the server goes away, but not after close()", () => {
        const first = open();
        const onClose = vi.fn();
        first.transport.onClose = onClose;
        first.ws.onclose();
        expect(onClose).toHaveBeenCalledOnce();

        const second = open();
        const onClose2 = vi.fn();
        second.transport.onClose = onClose2;
        second.transport.close();
        expect(second.ws.closed).toBe(true);
        expect(onClose2).not.toHaveBeenCalled();
    });
});
