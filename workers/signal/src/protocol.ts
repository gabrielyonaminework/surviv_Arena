/**
 * Protocol of the arena signaling, the same JSON messages `server/src/arenaSignal.ts` speaks:
 *  client -> server
 *    { t: "host" }                       create a room, you are the host
 *    { t: "join", room: string }         join a room as a guest
 *    { t: "signal", to: string, data }   relay data to another peer of the room
 *  server -> client
 *    { t: "room", room, peerId }         room created / joined, peerId is your id
 *    { t: "peer", peerId }               (host only) a guest joined the room
 *    { t: "peerLeft", peerId }           (host only) a guest left
 *    { t: "hostLeft" }                   (guests only) the host left, room is closed
 *    { t: "signal", from, data }         data relayed from another peer
 *    { t: "error", error }               room_not_found | room_full | invalid_msg
 */

/** biggest arena mode (3v3) plus the spectators, the same cap as the Node server */
export const MAX_PEERS_PER_ROOM = 10;
/** an SDP offer is a few kB, this is the same cap as the Node server */
export const MAX_MSG_LEN = 16 * 1024;
/** messages per second one socket may send before it is closed */
export const MAX_MSGS_PER_SECOND = 200;
/** a room closes this long after it was created, a match never takes that long */
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
/** a socket must say `host` or `join` this fast after it connects */
export const HANDSHAKE_MS = 30 * 1000;

const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LEN = 8;
const ROOM_CODE_RE = new RegExp(`^[${ROOM_CODE_CHARS}]{${ROOM_CODE_LEN}}$`);

export type ClientMsg =
    | { t: "host" }
    | { t: "join"; room: string }
    | { t: "signal"; to: string; data: unknown };

/** 8 characters of 32, 40 bits, from the crypto generator (32 divides 256, so no value is more likely) */
export function newRoomCode(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(ROOM_CODE_LEN));
    return Array.from(bytes, (b) => ROOM_CODE_CHARS[b % ROOM_CODE_CHARS.length]).join("");
}

export function isRoomCode(code: unknown): code is string {
    return typeof code === "string" && ROOM_CODE_RE.test(code);
}

/** the message, or undefined when it is not one the protocol knows */
export function parseClientMsg(raw: string): ClientMsg | undefined {
    let msg: unknown;
    try {
        msg = JSON.parse(raw);
    } catch {
        return undefined;
    }
    if (typeof msg !== "object" || msg === null) return undefined;
    const m = msg as Record<string, unknown>;
    switch (m.t) {
        case "host":
            return { t: "host" };
        case "join":
            return { t: "join", room: String(m.room ?? "").toUpperCase().trim() };
        case "signal":
            return typeof m.to === "string" ? { t: "signal", to: m.to, data: m.data } : undefined;
        default:
            return undefined;
    }
}

/** Origins from the `ALLOWED_ORIGINS` variable: "a, b" -> ["a", "b"] */
export function parseOrigins(list: string | undefined): string[] {
    return (list ?? "").split(",").map((o) => o.trim()).filter(Boolean);
}
