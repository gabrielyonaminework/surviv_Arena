import { describe, expect, test } from "vitest";
import { IceTracker, SignalTransportLabels } from "../../client/src/arena/arenaIceReport.ts";

/** an EventTarget is all the tracker needs from a RTCPeerConnection */
function track() {
    const pc = new EventTarget();
    const tracker = new IceTracker(pc as unknown as RTCPeerConnection);
    const candidate = (type: string | undefined, line = "candidate:1 1 udp 1 1.2.3.4 5 typ host") => {
        const event = Object.assign(new Event("icecandidate"), {
            candidate: type === "end" ? null : { type, candidate: line },
        });
        pc.dispatchEvent(event);
    };
    const error = (errorCode: number) => pc.dispatchEvent(Object.assign(new Event("icecandidateerror"), { errorCode }));
    return { tracker, candidate, error };
}

describe("IceTracker", () => {
    test("host candidates only: the STUN server never answered", () => {
        const { tracker, candidate, error } = track();
        candidate("host");
        error(701);
        expect(tracker.summary()).toBe("host");
        expect(tracker.failureReason()).toContain("STUN server did not answer (STUN error 701)");
    });

    test("nothing gathered at all", () => {
        const { tracker, candidate } = track();
        candidate("end");
        expect(tracker.failureReason()).toContain("no network address found");
    });

    test("a server reflexive candidate means a closed network that needs TURN", () => {
        const { tracker, candidate } = track();
        candidate("host");
        candidate("srflx");
        expect(tracker.summary()).toBe("host,srflx");
        expect(tracker.failureReason()).toContain("TURN relay is needed");
    });

    test("a relay candidate that still failed says so", () => {
        const { tracker, candidate } = track();
        candidate("srflx");
        candidate("relay");
        expect(tracker.failureReason()).toContain("even the TURN relay could not connect");
    });

    test("reads the type from the candidate line when the browser has no `type`", () => {
        const { tracker, candidate } = track();
        candidate(undefined, "candidate:2 1 udp 1 5.6.7.8 9 typ srflx raddr 0.0.0.0 rport 0");
        expect(tracker.summary()).toBe("srflx");
    });
});

test("every signaling transport has a label", () => {
    expect(Object.keys(SignalTransportLabels).sort()).toEqual(["http", "trystero", "worker"]);
});
