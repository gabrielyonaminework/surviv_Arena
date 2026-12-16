/**
 * Signaling transport of the peer to peer arena: how the host and the guests find each other and
 * exchange their WebRTC offers, answers and ICE candidates. No game traffic goes through it.
 *
 * Protocol (JSON), same for every transport (see server/src/arenaSignal.ts):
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

export type SignalMsg =
    | { t: "room"; room: string; peerId: string }
    | { t: "peer"; peerId: string }
    | { t: "peerLeft"; peerId: string }
    | { t: "hostLeft" }
    | { t: "signal"; from: string; data: SignalData }
    | { t: "error"; error: string };

export type SignalData =
    | { kind: "sdp"; sdp: RTCSessionDescriptionInit }
    | { kind: "ice"; candidate: RTCIceCandidateInit };

export type SignalClientMsg =
    | { t: "host" }
    | { t: "join"; room: string }
    | { t: "signal"; to: string; data: SignalData };

export type SignalTransportKind = "http" | "worker" | "trystero";

export interface SignalTransport {
    readonly kind: SignalTransportKind;
    /** every message from the signaling side */
    onMsg: (msg: SignalMsg) => void;
    /** the signaling side went away, not called after `close()` */
    onClose: () => void;
    send(msg: SignalClientMsg): void;
    /** relays WebRTC data to another peer of the room */
    signal(to: string, data: SignalData): void;
    close(): void;
}
