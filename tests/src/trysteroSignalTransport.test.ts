import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { SignalMsg } from "../../client/src/arena/signal/signalTransport.ts";
import {
    type JoinTrysteroRoom,
    type TrysteroRoom,
    TrysteroSignalTransport,
} from "../../client/src/arena/signal/trysteroSignalTransport.ts";

/**
 * A stand-in for Trystero: rooms keyed by their id and password, every peer of a room sees every
 * other one, and what one sends to a peer arrives at it. Nothing here touches a relay.
 */
class FakeHub {
    private rooms = new Map<string, Map<string, FakeRoom>>();
    private nextId = 1;
    config: Array<{ appId: string; password?: string; identity: string; roomId: string }> = [];

    joinRoom: JoinTrysteroRoom = (config, roomId) => {
        this.config.push({ ...config, roomId });
        const key = `${config.appId}|${roomId}|${config.password ?? ""}`;
        const peers = this.rooms.get(key) ?? new Map<string, FakeRoom>();
        this.rooms.set(key, peers);
        const room = new FakeRoom(`peer${this.nextId++}`, peers);
        for (const other of peers.values()) {
            // they find each other a moment later, like the real thing
            queueMicrotask(() => {
                other.joined(room.id);
                room.joined(other.id);
            });
        }
        peers.set(room.id, room);
        return room;
    };
}

class FakeRoom implements TrysteroRoom {
    private joinHandlers: Array<(c: { peerId: string }) => unknown> = [];
    private leaveHandlers: Array<(c: { peerId: string }) => unknown> = [];
    private actions = new Map<string, Array<(data: any, c: { peerId: string }) => unknown>>();
    errorHandlers: Array<(e: { code?: string }) => unknown> = [];
    left = false;

    constructor(readonly id: string, private peers: Map<string, FakeRoom>) {}

    joined(peerId: string) {
        this.joinHandlers.forEach((h) => h({ peerId }));
    }
    onPeerJoin(handler: (c: { peerId: string }) => unknown) {
        this.joinHandlers.push(handler);
    }
    onPeerLeave(handler: (c: { peerId: string }) => unknown) {
        this.leaveHandlers.push(handler);
    }
    onError(handler: (e: { code?: string }) => unknown) {
        this.errorHandlers.push(handler);
    }
    makeAction<T>(namespace: string) {
        return {
            send: async (data: T, options?: { target?: string }) => {
                const target = options?.target ? this.peers.get(options.target) : undefined;
                if (!target) return;
                // a copy, as over the wire
                const copy = JSON.parse(JSON.stringify(data));
                queueMicrotask(() => target.actions.get(namespace)?.forEach((h) => h(copy, { peerId: this.id })));
            },
            onMessage: (handler: (data: T, c: { peerId: string }) => unknown) => {
                this.actions.set(namespace, [...(this.actions.get(namespace) ?? []), handler]);
            },
        };
    }
    async leave() {
        this.left = true;
        this.peers.delete(this.id);
        for (const other of this.peers.values()) other.leaveHandlers.forEach((h) => h({ peerId: this.id }));
    }
}

const AUTH = "a".repeat(64);

/** let the fake network deliver what is on its way */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function open(hub: FakeHub, room?: string, timeoutMs?: number) {
    const msgs: SignalMsg[] = [];
    let opened = false;
    const transport = new TrysteroSignalTransport(async () => hub.joinRoom, room, () => (opened = true), timeoutMs);
    transport.onMsg = (msg) => msgs.push(msg);
    return { transport, msgs, isOpen: () => opened };
}

async function hostAndGuest(hub: FakeHub, hostAuth: string | undefined = AUTH, guestAuth: string | undefined = AUTH) {
    const host = open(hub);
    await settle();
    host.transport.send({ t: "host", auth: hostAuth });
    await settle();
    const code = (host.msgs[0] as { room: string }).room;
    const guest = open(hub, code);
    await settle();
    guest.transport.send({ t: "join", room: code, auth: guestAuth });
    await settle();
    return { host, guest, code };
}

describe("TrysteroSignalTransport", () => {
    let hub: FakeHub;
    beforeEach(() => {
        hub = new FakeHub();
    });
    afterEach(() => vi.useRealTimers());

    test("tells when the library is loaded, and says so once it cannot be", async () => {
        const ok = open(hub);
        expect(ok.isOpen()).toBe(false);
        await settle();
        expect(ok.isOpen()).toBe(true);

        const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
        const onClose = vi.fn();
        const broken = new TrysteroSignalTransport(() => Promise.reject(new Error("offline")), undefined, () => {});
        broken.onClose = onClose;
        await settle();
        quiet.mockRestore();
        expect(onClose).toHaveBeenCalledOnce();
    });

    test("the host makes the room code and answers like the other transports do", async () => {
        const host = open(hub);
        await settle();
        host.transport.send({ t: "host", auth: AUTH });
        await settle();
        expect(host.msgs).toEqual([{ t: "room", room: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/), peerId: "host" }]);
        // the invite secret is the password of the room, and ids are throwaway
        expect(hub.config[0]).toMatchObject({ password: AUTH, identity: "none" });
    });

    test("a guest joins, the host is told, and they exchange signals", async () => {
        const { host, guest, code } = await hostAndGuest(hub);
        expect(guest.msgs).toEqual([{ t: "room", room: code, peerId: "p1" }]);
        expect(host.msgs[1]).toEqual({ t: "peer", peerId: "p1" });

        const offer = { kind: "sdp", sdp: { type: "offer", sdp: "x" } } as const;
        host.transport.signal("p1", offer);
        await settle();
        expect(guest.msgs[1]).toEqual({ t: "signal", from: "host", data: offer });

        const ice = { kind: "ice", candidate: { candidate: "c" } } as const;
        guest.transport.signal("host", ice);
        await settle();
        expect(host.msgs[2]).toEqual({ t: "signal", from: "p1", data: ice });
    });

    test("two guests get their own ids and cannot reach each other", async () => {
        const { host, guest, code } = await hostAndGuest(hub);
        const second = open(hub, code);
        await settle();
        second.transport.send({ t: "join", room: code, auth: AUTH });
        await settle();
        expect(second.msgs[0]).toEqual({ t: "room", room: code, peerId: "p2" });

        guest.transport.signal("p2", { kind: "ice", candidate: { candidate: "secret" } });
        await settle();
        expect(second.msgs).toHaveLength(1);
        expect(host.msgs.filter((m) => m.t === "signal")).toEqual([]);
    });

    test("a wrong or missing secret never finds the room, the guest gives up", async () => {
        vi.useFakeTimers();
        const host = open(hub);
        await vi.advanceTimersByTimeAsync(5);
        host.transport.send({ t: "host", auth: AUTH });
        await vi.advanceTimersByTimeAsync(5);
        const code = (host.msgs[0] as { room: string }).room;

        for (const auth of [undefined, "b".repeat(64)]) {
            const guest = open(hub, code, 1000);
            await vi.advanceTimersByTimeAsync(5);
            guest.transport.send({ t: "join", room: code, auth });
            await vi.advanceTimersByTimeAsync(1100);
            expect(guest.msgs).toEqual([{ t: "error", error: "room_not_found" }]);
        }
        expect(host.msgs).toHaveLength(1);
    });

    test("a guest leaves: the host is told. The host leaves: the guest is told", async () => {
        const { host, guest } = await hostAndGuest(hub);
        guest.transport.close();
        await settle();
        expect(host.msgs.at(-1)).toEqual({ t: "peerLeft", peerId: "p1" });

        const second = open(hub, (host.msgs[0] as { room: string }).room);
        await settle();
        second.transport.send({ t: "join", room: "", auth: AUTH });
        await settle();
        host.transport.close();
        await settle();
        expect(second.msgs.at(-1)).toEqual({ t: "hostLeft" });
    });

    test("the room takes the host and 9 guests, then it is full", async () => {
        const { code } = await hostAndGuest(hub);
        for (let i = 0; i < 8; i++) {
            const guest = open(hub, code);
            await settle();
            guest.transport.send({ t: "join", room: code, auth: AUTH });
            await settle();
            expect(guest.msgs[0]).toMatchObject({ t: "room" });
        }
        const late = open(hub, code);
        await settle();
        late.transport.send({ t: "join", room: code, auth: AUTH });
        await settle();
        expect(late.msgs).toEqual([{ t: "error", error: "room_full" }]);
    });

    test("nothing is sent before the library is loaded or after the transport is closed", async () => {
        const early = open(hub);
        early.transport.send({ t: "host" });
        await settle();
        expect(early.msgs).toEqual([]);

        early.transport.send({ t: "host" });
        await settle();
        expect(early.msgs).toHaveLength(1);
        early.transport.close();
        early.transport.signal("p1", { kind: "ice", candidate: {} });
        await settle();
        expect(early.msgs).toHaveLength(1);
    });

    test("every relay failing tells the session the signaling is gone", async () => {
        const host = open(hub);
        await settle();
        const onClose = vi.fn();
        host.transport.onClose = onClose;
        host.transport.send({ t: "host" });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const room = [...(hub as any).rooms.values()][0].values().next().value as FakeRoom;
        room.errorHandlers.forEach((h) => h({ code: "relay-failed" }));
        warn.mockRestore();
        expect(onClose).toHaveBeenCalledOnce();
    });
});
