import { newRoomCode } from "./arenaInvite.ts";
import type { SignalClientMsg, SignalData, SignalMsg, SignalTransport } from "./signalTransport.ts";

/**
 * Signaling through Trystero (path D of docs/design/networking.md, the plan B when there is no
 * Cloudflare Worker): the host and the guests meet in a Trystero room, whose relays (public Nostr
 * relays, or a relay of our own) only see hashed topics and encrypted handshakes. No server of
 * ours is needed. Trystero opens its own WebRTC links between the peers of the room, and the WebRTC
 * offers and answers of the arena travel over them as ordinary messages.
 *
 * Nobody makes room codes for us here: the host makes the code. The room is protected by the
 * `auth` of the invite (the hash of the secret in the link), which is the password of the Trystero
 * room: without it a peer cannot even read the handshakes. So a wrong or missing secret does not
 * answer `invalid_secret` as the other transports do, the guest just never finds the room.
 */

/** the part of a Trystero room that this adapter uses */
export interface TrysteroRoom {
    onPeerJoin(handler: (context: { peerId: string }) => unknown): unknown;
    onPeerLeave(handler: (context: { peerId: string }) => unknown): unknown;
    onError(handler: (error: { code?: string; message?: string }) => unknown): unknown;
    makeAction<T>(namespace: string): {
        send(data: T, options?: { target?: string }): Promise<unknown>;
        onMessage(handler: (data: T, context: { peerId: string }) => unknown): unknown;
    };
    leave(): Promise<unknown>;
}

export interface TrysteroRoomConfig {
    appId: string;
    /** the `auth` of the invite */
    password?: string;
    /** throwaway ids: two tabs of one browser are two different peers, and nothing is kept on disk */
    identity: "none";
}

export type JoinTrysteroRoom = (config: TrysteroRoomConfig, roomId: string) => TrysteroRoom;

/** what travels between the adapters of the room, over one Trystero action */
type Packet =
    | { k: "join" }
    | { k: "room"; room: string; peerId: string }
    | { k: "error"; error: string }
    | { k: "signal"; data: SignalData };

/** keep apart from other apps on the shared relays */
const APP_ID = "gabrielyonaminework/surviv_Arena";
/** the host and its guests, same cap as the other transports */
const MAX_PEERS_PER_ROOM = 10;
/** a guest that gets no answer this long gives up: no such room, a wrong secret, or no relay reachable */
const JOIN_TIMEOUT_MS = 20_000;

export class TrysteroSignalTransport implements SignalTransport {
    readonly kind = "trystero";
    onMsg: (msg: SignalMsg) => void = () => {};
    onClose: () => void = () => {};

    private room?: TrysteroRoom;
    private send_?: (packet: Packet, target: string) => void;
    private closed = false;
    private joinTimer?: ReturnType<typeof setTimeout>;

    private role?: "host" | "guest";
    private code = "";
    /** host: Trystero peer id -> arena peer id (`p1`...), guests: only the host is there */
    private peerIds = new Map<string, string>();
    private nextPeer = 1;
    /** guest: the Trystero peer id of the host, known when it answers */
    private hostPeer?: string;

    /**
     * @param loadJoinRoom loads the Trystero strategy (a dynamic import, the library is only paid for when used)
     * @param roomCode the room of a guest, the host makes its own
     * @param onOpen runs when the library is loaded and the transport can send
     */
    constructor(
        private loadJoinRoom: () => Promise<JoinTrysteroRoom>,
        private roomCode: string | undefined,
        onOpen: () => void,
        private timeoutMs = JOIN_TIMEOUT_MS,
    ) {
        this.loadJoinRoom().then(
            (joinRoom) => {
                if (this.closed) return;
                this.joinRoom = joinRoom;
                onOpen();
            },
            (err) => {
                console.error("Could not load the Trystero signaling", err);
                this.fail();
            },
        );
    }

    private joinRoom?: JoinTrysteroRoom;

    send(msg: SignalClientMsg) {
        if (this.closed || !this.joinRoom) return;
        if (msg.t === "host") {
            if (this.role) return;
            this.role = "host";
            this.code = newRoomCode();
            this.enter(msg.auth);
            // the same answer the other transports give, there is no server to ask
            queueMicrotask(() => this.emit({ t: "room", room: this.code, peerId: "host" }));
        } else if (msg.t === "join") {
            if (this.role) return;
            this.role = "guest";
            this.code = (this.roomCode ?? msg.room).toUpperCase();
            this.enter(msg.auth);
            this.joinTimer = setTimeout(() => {
                if (!this.hostPeer) this.emit({ t: "error", error: "room_not_found" });
            }, this.timeoutMs);
        } else {
            this.signal(msg.to, msg.data);
        }
    }

    signal(to: string, data: SignalData) {
        if (this.role === "guest") {
            if (to === "host" && this.hostPeer) this.send_?.({ k: "signal", data }, this.hostPeer);
            return;
        }
        for (const [peer, id] of this.peerIds) {
            if (id === to) this.send_?.({ k: "signal", data }, peer);
        }
    }

    close() {
        this.closed = true;
        this.onClose = () => {};
        clearTimeout(this.joinTimer);
        this.room?.leave().catch(() => {});
    }

    private emit(msg: SignalMsg) {
        if (!this.closed) this.onMsg(msg);
    }

    /** the signaling service is gone: tell the session once */
    private fail() {
        if (this.closed) return;
        this.onClose();
    }

    private enter(password?: string) {
        const room = (this.room = this.joinRoom!({ appId: APP_ID, password, identity: "none" }, this.code));
        const action = room.makeAction<Packet>("signal");
        this.send_ = (packet, target) => {
            action.send(packet, { target }).catch((err) => console.warn("Arena signaling over Trystero failed", err));
        };
        action.onMessage((packet, { peerId }) => this.onPacket(packet, peerId));

        room.onPeerJoin(({ peerId }) => {
            // a guest asks every peer it meets, the host is the one that answers
            if (this.role === "guest") this.send_?.({ k: "join" }, peerId);
        });
        room.onPeerLeave(({ peerId }) => {
            if (this.role === "host") {
                const id = this.peerIds.get(peerId);
                if (id === undefined) return;
                this.peerIds.delete(peerId);
                this.emit({ t: "peerLeft", peerId: id });
            } else if (peerId === this.hostPeer) {
                this.emit({ t: "hostLeft" });
            }
        });
        room.onError((error) => {
            console.warn("Trystero signaling error", error);
            if (error.code === "relay-failed") this.fail();
        });
    }

    private onPacket(packet: Packet, from: string) {
        if (!packet || typeof packet !== "object") return;
        if (this.role === "host") {
            if (packet.k === "join") {
                if (this.peerIds.has(from)) return;
                if (this.peerIds.size + 1 >= MAX_PEERS_PER_ROOM) {
                    this.send_?.({ k: "error", error: "room_full" }, from);
                    return;
                }
                const id = `p${this.nextPeer++}`;
                this.peerIds.set(from, id);
                this.send_?.({ k: "room", room: this.code, peerId: id }, from);
                this.emit({ t: "peer", peerId: id });
            } else if (packet.k === "signal") {
                // only from a guest that joined
                const id = this.peerIds.get(from);
                if (id !== undefined) this.emit({ t: "signal", from: id, data: packet.data });
            }
        } else if (this.role === "guest") {
            if (packet.k === "room" && !this.hostPeer) {
                this.hostPeer = from;
                clearTimeout(this.joinTimer);
                this.emit({ t: "room", room: packet.room, peerId: packet.peerId });
            } else if (packet.k === "error" && !this.hostPeer) {
                clearTimeout(this.joinTimer);
                this.emit({ t: "error", error: String(packet.error) });
            } else if (packet.k === "signal" && from === this.hostPeer) {
                this.emit({ t: "signal", from: "host", data: packet.data });
            }
        }
    }
}
