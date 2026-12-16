import { DurableObject } from "cloudflare:workers";
import {
    HANDSHAKE_MS,
    isRoomCode,
    MAX_MSG_LEN,
    MAX_MSGS_PER_SECOND,
    MAX_PEERS_PER_ROOM,
    parseClientMsg,
    ROOM_TTL_MS,
    sameAuth,
} from "./protocol.ts";

/** What each socket carries across hibernation (`serializeAttachment`, 2 kB at most) */
interface Peer {
    /** what the URL asked for: `host` made the room code, `guest` came with one */
    role: "host" | "guest";
    code: string;
    /** `host`, `p1`, `p2`... set when the socket said `host` or `join` */
    peerId?: string;
    connectedAt: number;
    /** start of the current second and the messages seen in it, for the rate limit */
    window: number;
    count: number;
}

/**
 * One room of the arena: the host and its guests are sockets of this Durable Object. It speaks the
 * protocol of `protocol.ts`, same as `server/src/arenaSignal.ts`. Hibernatable WebSockets: the
 * object sleeps while nobody talks and only keeps what is in the sockets' attachments and in storage.
 */
export class SignalRoom extends DurableObject {
    /** the Worker sends the socket here with `?role=host|guest&code=ROOMCODE` */
    override async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url);
        const role = url.searchParams.get("role");
        const code = url.searchParams.get("code");
        if (
            request.headers.get("Upgrade") !== "websocket" || (role !== "host" && role !== "guest") || !isRoomCode(code)
        ) {
            return new Response("bad request", { status: 400 });
        }
        if (role === "host") {
            // the same code came up twice, the Worker tries another one
            if (await this.ctx.storage.get("claimed")) return new Response("room exists", { status: 409 });
            await this.ctx.storage.put({ claimed: Date.now(), next: 1 });
        }

        const { 0: client, 1: server } = new WebSocketPair();
        this.ctx.acceptWebSocket(server);
        this.save(server, { role, code, connectedAt: Date.now(), window: 0, count: 0 });
        if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + HANDSHAKE_MS);
        return new Response(null, { status: 101, webSocket: client });
    }

    override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
        const peer = this.peerOf(ws);
        if (!peer) return ws.close(1011, "no_state");

        const now = Date.now();
        if (now - peer.window >= 1000) {
            peer.window = now;
            peer.count = 0;
        }
        if (++peer.count > MAX_MSGS_PER_SECOND) return ws.close(1008, "rate_limited");
        this.save(ws, peer);

        if (typeof message !== "string" || message.length > MAX_MSG_LEN) {
            return this.send(ws, { t: "error", error: "invalid_msg" });
        }
        const msg = parseClientMsg(message);
        if (!msg) return this.send(ws, { t: "error", error: "invalid_msg" });

        switch (msg.t) {
            case "host": {
                if (peer.role !== "host" || peer.peerId) return;
                peer.peerId = "host";
                this.save(ws, peer);
                if (msg.auth) await this.ctx.storage.put("auth", msg.auth);
                this.send(ws, { t: "room", room: peer.code, peerId: "host" });
                break;
            }
            case "join": {
                if (peer.role !== "guest" || peer.peerId) return;
                const host = this.findHost();
                if (msg.room !== peer.code || !host) return this.refuse(ws, "room_not_found");
                // the secret of the invite: the host sent a hash of it, a guest must send the same
                const auth = await this.ctx.storage.get<string>("auth");
                if (auth && !sameAuth(auth, msg.auth)) return this.refuse(ws, "invalid_secret");
                if (this.guests().length + 1 >= MAX_PEERS_PER_ROOM) return this.refuse(ws, "room_full");
                const next = (await this.ctx.storage.get<number>("next")) ?? 1;
                await this.ctx.storage.put("next", next + 1);
                peer.peerId = `p${next}`;
                this.save(ws, peer);
                this.send(ws, { t: "room", room: peer.code, peerId: peer.peerId });
                this.send(host, { t: "peer", peerId: peer.peerId });
                break;
            }
            case "signal": {
                // guests can only talk to the host
                if (!peer.peerId || (peer.peerId !== "host" && msg.to !== "host")) return;
                const target = msg.to === "host"
                    ? this.findHost()
                    : this.guests().find((g) => this.peerOf(g)?.peerId === msg.to);
                if (target) this.send(target, { t: "signal", from: peer.peerId, data: msg.data });
                break;
            }
        }
    }

    override async webSocketClose(ws: WebSocket) {
        await this.left(ws);
        // answer the close handshake of the other side
        try {
            ws.close(1000);
        } catch {
            // already closed
        }
    }

    override async webSocketError(ws: WebSocket) {
        await this.left(ws);
    }

    /** Closes the sockets that never said `host` or `join`, and the room that is too old. */
    override async alarm() {
        const now = Date.now();
        const claimed = await this.ctx.storage.get<number>("claimed");
        if (claimed !== undefined && now - claimed >= ROOM_TTL_MS) {
            await this.closeRoom("room_expired");
            return;
        }
        for (const ws of this.ctx.getWebSockets()) {
            const peer = this.peerOf(ws);
            if (!peer?.peerId && now - (peer?.connectedAt ?? 0) >= HANDSHAKE_MS) ws.close(1008, "handshake_timeout");
        }
        if (this.ctx.getWebSockets().length) await this.ctx.storage.setAlarm(now + HANDSHAKE_MS);
    }

    private peerOf(ws: WebSocket): Peer | null {
        return ws.deserializeAttachment() as Peer | null;
    }

    private save(ws: WebSocket, peer: Peer) {
        ws.serializeAttachment(peer);
    }

    private send(ws: WebSocket, msg: object) {
        try {
            ws.send(JSON.stringify(msg));
        } catch {
            // the socket is closing, its close handler cleans up
        }
    }

    private refuse(ws: WebSocket, error: string) {
        this.send(ws, { t: "error", error });
        ws.close(1000, error);
    }

    private findHost() {
        return this.ctx.getWebSockets().find((ws) => this.peerOf(ws)?.peerId === "host");
    }

    private guests() {
        return this.ctx.getWebSockets().filter((ws) => {
            const id = this.peerOf(ws)?.peerId;
            return id && id !== "host";
        });
    }

    private async left(ws: WebSocket) {
        const peer = this.peerOf(ws);
        if (peer?.peerId === "host") {
            await this.closeRoom("host_left", ws);
        } else if (peer?.peerId) {
            const host = this.findHost();
            if (host) this.send(host, { t: "peerLeft", peerId: peer.peerId });
        }
    }

    /** Tells the guests the host is gone, closes every socket and forgets the room. */
    private async closeRoom(reason: string, except?: WebSocket) {
        for (const ws of this.ctx.getWebSockets()) {
            if (ws === except) continue;
            if (this.peerOf(ws)?.peerId !== "host") this.send(ws, { t: "hostLeft" });
            ws.close(1000, reason);
        }
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
    }
}
