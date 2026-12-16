import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { MAX_MSGS_PER_SECOND, MAX_PEERS_PER_ROOM, ROOM_CODE_LEN } from "../src/protocol.ts";

const ORIGIN = "http://127.0.0.1:4500";
let nextIp = 1;

/** one side of a signaling socket, keeps what the server sent */
class Client {
    msgs: any[] = [];
    closed?: { code: number; reason: string };
    private waiting: Array<() => void> = [];

    constructor(readonly ws: WebSocket) {
        ws.accept();
        ws.addEventListener("message", (e) => {
            this.msgs.push(JSON.parse(String(e.data)));
            this.waiting.splice(0).forEach((wake) => wake());
        });
        ws.addEventListener("close", (e) => {
            this.closed = { code: e.code, reason: e.reason };
            this.waiting.splice(0).forEach((wake) => wake());
        });
    }

    /** `path` of the Worker, a new IP for every socket unless `ip` is given */
    static async open(path: string, options: { ip?: string; origin?: string | null } = {}) {
        const headers: Record<string, string> = {
            "Upgrade": "websocket",
            "CF-Connecting-IP": options.ip ?? `10.1.${nextIp >> 8}.${nextIp++ & 255}`,
        };
        if (options.origin !== null) headers.Origin = options.origin ?? ORIGIN;
        const res = await exports.default.fetch(`https://signal.test${path}`, { headers });
        if (!res.webSocket) return { res };
        return { res, client: new Client(res.webSocket) };
    }

    static async host(auth?: string) {
        const { client } = await Client.open("/signal");
        client!.send({ t: "host", auth });
        const room = await client!.next();
        return { host: client!, code: room.room as string, room };
    }

    static async guest(code: string, auth?: string) {
        const { client } = await Client.open(`/signal?room=${code}`);
        client!.send({ t: "join", room: code, auth });
        return client!;
    }

    send(msg: unknown) {
        this.ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
    }

    /** the next message, waiting for it when it has not come yet */
    async next(): Promise<any> {
        while (!this.msgs.length) {
            if (this.closed) throw new Error(`closed ${this.closed.code} ${this.closed.reason}`);
            await new Promise<void>((resolve) => this.waiting.push(resolve));
        }
        return this.msgs.shift();
    }

    async waitClosed() {
        while (!this.closed) await new Promise<void>((resolve) => this.waiting.push(resolve));
        return this.closed;
    }

    /** gives the room time to deliver what is on its way, then returns and clears what arrived */
    async drain() {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return this.msgs.splice(0);
    }
}

describe("access", () => {
    test("/health answers to the allowed origin only", async () => {
        const ok = await exports.default.fetch("https://signal.test/health", { headers: { Origin: ORIGIN } });
        expect(await ok.text()).toBe("ok");
        expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);

        const other = await exports.default.fetch("https://signal.test/health", {
            headers: { Origin: "https://evil.example" },
        });
        expect(other.status).toBe(403);
        expect(other.headers.get("Access-Control-Allow-Origin")).toBeNull();
    });

    test("a socket from another origin is refused, a client with no origin is not", async () => {
        const refused = await Client.open("/signal", { origin: "https://evil.example" });
        expect(refused.res.status).toBe(403);
        const plain = await Client.open("/signal", { origin: null });
        expect(plain.res.status).toBe(101);
    });

    test("only a WebSocket is served, only on /signal", async () => {
        const noUpgrade = await exports.default.fetch("https://signal.test/signal");
        expect(noUpgrade.status).toBe(426);
        const other = await exports.default.fetch("https://signal.test/other");
        expect(other.status).toBe(404);
    });
});

describe("rooms", () => {
    test("the host gets a room code made by the server", async () => {
        const { code, room } = await Client.host();
        expect(code).toMatch(new RegExp(`^[A-HJ-NP-Z2-9]{${ROOM_CODE_LEN}}$`));
        expect(room).toEqual({ t: "room", room: code, peerId: "host" });
    });

    test("every room gets its own code", async () => {
        const codes = new Set<string>();
        for (let i = 0; i < 5; i++) codes.add((await Client.host()).code);
        expect(codes.size).toBe(5);
    });

    test("a guest joins, the host is told, and they exchange signals", async () => {
        const { host, code } = await Client.host();
        const guest = await Client.guest(code);
        expect(await guest.next()).toEqual({ t: "room", room: code, peerId: "p1" });
        expect(await host.next()).toEqual({ t: "peer", peerId: "p1" });

        host.send({ t: "signal", to: "p1", data: { kind: "sdp", sdp: { type: "offer", sdp: "x" } } });
        expect(await guest.next()).toEqual({
            t: "signal",
            from: "host",
            data: { kind: "sdp", sdp: { type: "offer", sdp: "x" } },
        });
        guest.send({ t: "signal", to: "host", data: { kind: "ice", candidate: { candidate: "c" } } });
        expect(await host.next()).toEqual({
            t: "signal",
            from: "p1",
            data: { kind: "ice", candidate: { candidate: "c" } },
        });
    });

    test("the code of a guest is not case sensitive", async () => {
        const { code } = await Client.host();
        const { client } = await Client.open(`/signal?room=${code.toLowerCase()}`);
        client!.send({ t: "join", room: code.toLowerCase() });
        expect((await client!.next()).peerId).toBe("p1");
    });

    test("guests cannot talk to each other, only to the host", async () => {
        const { host, code } = await Client.host();
        const a = await Client.guest(code);
        const b = await Client.guest(code);
        await a.next();
        await b.next();
        a.send({ t: "signal", to: "p2", data: "secret" });
        expect(await a.drain()).toEqual([]);
        expect(await b.drain()).toEqual([]);
        expect((await host.drain()).map((m) => m.t)).toEqual(["peer", "peer"]);
    });

    test("a room that does not exist is refused, so is a code that cannot exist", async () => {
        for (const code of ["ABCDEFGH", "abc", "!!!"]) {
            const { client } = await Client.open(`/signal?room=${code}`);
            client!.send({ t: "join", room: code });
            expect(await client!.next()).toEqual({ t: "error", error: "room_not_found" });
            expect((await client!.waitClosed()).code).toBe(1000);
        }
    });

    test("a guest cannot ask for another room than the one it connected to", async () => {
        const { code } = await Client.host();
        const other = await Client.host();
        const { client } = await Client.open(`/signal?room=${code}`);
        client!.send({ t: "join", room: other.code });
        expect(await client!.next()).toEqual({ t: "error", error: "room_not_found" });
    });

    test("the room takes the host and 8 guests, then it is full", async () => {
        const { host, code } = await Client.host();
        const guests = [];
        for (let i = 0; i < MAX_PEERS_PER_ROOM - 1; i++) {
            const guest = await Client.guest(code);
            expect((await guest.next()).t).toBe("room");
            guests.push(guest);
        }
        const late = await Client.guest(code);
        expect(await late.next()).toEqual({ t: "error", error: "room_full" });
        expect((await host.drain()).filter((m) => m.t === "peer")).toHaveLength(MAX_PEERS_PER_ROOM - 1);
    });

    test("the host leaves: the guests are told and the room is gone", async () => {
        const { host, code } = await Client.host();
        const guest = await Client.guest(code);
        await guest.next();
        host.ws.close(1000, "bye");
        expect(await guest.next()).toEqual({ t: "hostLeft" });
        expect((await guest.waitClosed()).reason).toBe("host_left");

        const late = await Client.guest(code);
        expect(await late.next()).toEqual({ t: "error", error: "room_not_found" });
    });

    test("a guest leaves: the host is told", async () => {
        const { host, code } = await Client.host();
        const guest = await Client.guest(code);
        await guest.next();
        await host.next();
        guest.ws.close(1000, "bye");
        expect(await host.next()).toEqual({ t: "peerLeft", peerId: "p1" });
    });

    test("a host and a guest cannot take each other's part", async () => {
        const { host, code } = await Client.host();
        host.send({ t: "join", room: code });
        host.send({ t: "host" });
        const guest = await Client.guest(code);
        await guest.next();
        guest.send({ t: "host" });
        expect(await host.drain()).toEqual([{ t: "peer", peerId: "p1" }]);
        expect(await guest.drain()).toEqual([]);
    });
});

describe("invite secret", () => {
    const AUTH = "a".repeat(64);

    test("a guest with the right secret joins", async () => {
        const { host, code } = await Client.host(AUTH);
        const guest = await Client.guest(code, AUTH);
        expect((await guest.next()).peerId).toBe("p1");
        expect(await host.next()).toEqual({ t: "peer", peerId: "p1" });
    });

    test("a guest with no secret, or another one, is refused and the host is not told", async () => {
        const { host, code } = await Client.host(AUTH);
        for (const auth of [undefined, "b".repeat(64), "a".repeat(63) + "b"]) {
            const guest = await Client.guest(code, auth);
            expect(await guest.next()).toEqual({ t: "error", error: "invalid_secret" });
            expect((await guest.waitClosed()).code).toBe(1000);
        }
        expect(await host.drain()).toEqual([]);
    });

    test("the secret only has to be right once the host asked for one", async () => {
        const { code } = await Client.host();
        const guest = await Client.guest(code, AUTH);
        expect((await guest.next()).peerId).toBe("p1");
    });

    test("a secret that is not a sha-256 in hex is an invalid message", async () => {
        const { client } = await Client.open("/signal");
        client!.send({ t: "host", auth: "secret" });
        expect(await client!.next()).toEqual({ t: "error", error: "invalid_msg" });
    });
});

describe("limits", () => {
    test("garbage, unknown and too big messages are answered with invalid_msg", async () => {
        const { host } = await Client.host();
        host.send("not json");
        host.send({ t: "dance" });
        host.send({ t: "signal", to: 7 });
        host.send(JSON.stringify({ t: "signal", to: "p1", data: "x".repeat(17 * 1024) }));
        const answers = [];
        for (let i = 0; i < 4; i++) answers.push(await host.next());
        expect(answers).toEqual(Array(4).fill({ t: "error", error: "invalid_msg" }));
    });

    test("a socket that sends too many messages is closed", async () => {
        const { host } = await Client.host();
        for (let i = 0; i < MAX_MSGS_PER_SECOND + 20; i++) host.send({ t: "nothing" });
        expect((await host.waitClosed()).reason).toBe("rate_limited");
    });

    test("an address can only make so many rooms a minute", async () => {
        const ip = "203.0.113.50";
        const statuses = [];
        for (let i = 0; i < 12; i++) statuses.push((await Client.open("/signal", { ip })).res.status);
        expect(statuses.slice(0, 10)).toEqual(Array(10).fill(101));
        expect(statuses.slice(10)).toEqual([429, 429]);
        // another address is not affected
        expect((await Client.open("/signal", { ip: "203.0.113.51" })).res.status).toBe(101);
    });

    test("a socket that says nothing is closed after the handshake time", async () => {
        const code = "ABCDEFGH";
        const { client } = await Client.open(`/signal?room=${code}`);
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        await runInDurableObject(stub, async (_room, state) => {
            for (const ws of state.getWebSockets()) {
                ws.serializeAttachment({ ...(ws.deserializeAttachment() as object), connectedAt: 0 });
            }
        });
        expect(await runDurableObjectAlarm(stub)).toBe(true);
        expect((await client!.waitClosed()).reason).toBe("handshake_timeout");
    });
    test("a room closes when it is too old", async () => {
        const { host, code } = await Client.host();
        const guest = await Client.guest(code);
        await guest.next();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        await runInDurableObject(stub, async (_room, state) => {
            await state.storage.put("claimed", 0);
        });
        expect(await runDurableObjectAlarm(stub)).toBe(true);
        expect(await guest.next()).toEqual({ t: "hostLeft" });
        expect((await host.waitClosed()).reason).toBe("room_expired");
    });
});
