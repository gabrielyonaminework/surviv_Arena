import { describe, expect, test } from "vitest";
// arenaSignal.ts and the API server import each other: the API side has to load first
import "../../server/src/api/apiHelpers.ts";
import { ArenaSignalServer } from "../../server/src/arenaSignal.ts";
import { Config } from "../../server/src/config.ts";
import "./testHelpers.ts";

Config.logging.infoLogs = false;

/** a socket that keeps what the server sent to it */
function fakeSocket() {
    const sent: any[] = [];
    const ws: any = {
        raw: { ip: "127.0.0.1", rateLimit: {} },
        send: (text: string) => sent.push(JSON.parse(text)),
        sent,
    };
    return ws;
}

function host(server: ArenaSignalServer, auth?: string) {
    const ws = fakeSocket();
    server.onMsg(ws, JSON.stringify({ t: "host", auth }));
    return { ws, code: ws.sent[0].room as string };
}

function join(server: ArenaSignalServer, code: string, auth?: string) {
    const ws = fakeSocket();
    server.onMsg(ws, JSON.stringify({ t: "join", room: code, auth }));
    return ws;
}

const AUTH = "c".repeat(64);

describe("ArenaSignalServer room codes", () => {
    test("a room code has 8 characters of the alphabet without look-alikes", () => {
        const server = new ArenaSignalServer();
        for (let i = 0; i < 50; i++) expect(host(server).code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    });

    test("codes do not repeat", () => {
        const server = new ArenaSignalServer();
        const codes = new Set(Array.from({ length: 200 }, () => host(server).code));
        expect(codes.size).toBe(200);
    });
});

describe("ArenaSignalServer invite secret", () => {
    test("a guest with the secret of the host joins", () => {
        const server = new ArenaSignalServer();
        const room = host(server, AUTH);
        const guest = join(server, room.code, AUTH);
        expect(guest.sent[0]).toEqual({ t: "room", room: room.code, peerId: "p1" });
        expect(room.ws.sent[1]).toEqual({ t: "peer", peerId: "p1" });
    });

    test("a guest with no secret or another one is refused and the host is not told", () => {
        const server = new ArenaSignalServer();
        const room = host(server, AUTH);
        for (const auth of [undefined, "d".repeat(64), "c".repeat(63), 7 as unknown as string]) {
            expect(join(server, room.code, auth).sent).toEqual([{ t: "error", error: "invalid_secret" }]);
        }
        expect(room.ws.sent).toHaveLength(1);
    });

    test("a room made without a secret still takes anybody with the code", () => {
        const server = new ArenaSignalServer();
        const room = host(server);
        expect(join(server, room.code).sent[0].t).toBe("room");
    });

    test("a secret that is not a sha-256 in hex is an invalid message and makes no room", () => {
        const server = new ArenaSignalServer();
        const ws = fakeSocket();
        server.onMsg(ws, JSON.stringify({ t: "host", auth: "secret" }));
        expect(ws.sent).toEqual([{ t: "error", error: "invalid_msg" }]);
        expect(server.rooms.size).toBe(0);
    });
});
