import type { SignalTransportKind } from "./signal/signalTransport.ts";

/** What the player reads for each signaling transport, on the lobby and in the failure messages */
export const SignalTransportLabels: Record<SignalTransportKind, string> = {
    http: "local server",
    worker: "signaling service",
    trystero: "public relays (Trystero)",
};

type IceCandidateKind = "host" | "srflx" | "prflx" | "relay";

/** `typ srflx` of an SDP candidate line, for browsers that don't fill `RTCIceCandidate.type` */
function candidateKind(candidate: RTCIceCandidate | null): IceCandidateKind | undefined {
    if (!candidate) return undefined;
    const kind = candidate.type ?? /\btyp (\w+)/.exec(candidate.candidate)?.[1];
    return kind === "host" || kind === "srflx" || kind === "prflx" || kind === "relay" ? kind : undefined;
}

/**
 * Remembers which kinds of ICE candidates a peer connection gathered, which tells why it failed:
 * `host` only means the STUN server never answered, `srflx` means the machine is reachable from
 * outside but the two networks could not talk to each other, `relay` means a TURN server was used.
 */
export class IceTracker {
    readonly gathered = new Set<IceCandidateKind>();
    /** error codes of the STUN / TURN servers that did not answer */
    readonly errorCodes: number[] = [];

    constructor(pc: RTCPeerConnection) {
        pc.addEventListener("icecandidate", (e) => {
            const kind = candidateKind(e.candidate);
            if (kind) this.gathered.add(kind);
        });
        pc.addEventListener("icecandidateerror", (e) => {
            this.errorCodes.push((e as RTCPeerConnectionIceErrorEvent).errorCode);
        });
    }

    /** the most likely reason the connection failed, as a short sentence */
    failureReason(): string {
        const g = this.gathered;
        if (g.has("relay")) return "even the TURN relay could not connect";
        if (g.has("srflx") || g.has("prflx")) {
            return "the direct path is blocked: closed network (strict NAT or firewall), a TURN relay is needed";
        }
        const stun = this.errorCodes.length ? ` (STUN error ${this.errorCodes[0]})` : "";
        return g.size
            ? `no public address found, the STUN server did not answer${stun}: no internet, or a network that blocks UDP`
            : `no network address found${stun}: no internet, or a network that blocks UDP`;
    }

    /** for `arenaNetStats()`: the candidate kinds seen so far */
    summary() {
        return [...this.gathered].join(",");
    }
}
