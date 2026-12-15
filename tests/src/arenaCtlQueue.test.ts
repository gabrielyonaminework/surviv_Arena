import { describe, expect, test } from "vitest";
import { ArenaCtlQueue } from "../../client/src/arena/arenaCtlQueue.ts";
import type { ArenaCtlMsg } from "../../client/src/arena/arenaTypes.ts";

/** the host side of the lobby messages: hello adds the player, setTeam resets ready */
function hostApply(msgs: ArenaCtlMsg[]) {
    let player: { team: number; ready: boolean } | undefined;
    for (const msg of msgs) {
        if (msg.t === "hello") player = { team: 0, ready: false };
        else if (!player) continue;
        else if (msg.t === "ready") player.ready = msg.ready;
        else if (msg.t === "setTeam") {
            player.team = msg.team;
            player.ready = false;
        }
    }
    return player;
}

/** the guest: sends straight away once the channel is open, holds messages until then */
function createGuest() {
    const queue = new ArenaCtlQueue<ArenaCtlMsg>();
    const sent: ArenaCtlMsg[] = [];
    let open = false;
    const send = (msg: ArenaCtlMsg) => {
        if (open) sent.push(msg);
        else queue.push(msg);
    };
    return {
        sent,
        send,
        open() {
            open = true;
            send({ t: "hello", name: "guest", kit: "" });
            for (const msg of queue.drain()) send(msg);
        },
    };
}

describe("arena ctl queue", () => {
    test("a ready clicked before the channel opens reaches the host after hello", () => {
        const guest = createGuest();
        guest.send({ t: "ready", ready: true });
        expect(guest.sent).toEqual([]);
        guest.open();
        expect(guest.sent.map((m) => m.t)).toEqual(["hello", "ready"]);
        expect(hostApply(guest.sent)?.ready).toBe(true);
    });

    test("only the last ready is sent", () => {
        const guest = createGuest();
        guest.send({ t: "ready", ready: true });
        guest.send({ t: "ready", ready: false });
        guest.send({ t: "ready", ready: true });
        guest.open();
        expect(guest.sent.filter((m) => m.t === "ready")).toEqual([{ t: "ready", ready: true }]);
    });

    test("ready then team keeps the order, so the host resets ready like it would live", () => {
        const guest = createGuest();
        guest.send({ t: "ready", ready: true });
        guest.send({ t: "setTeam", team: 1 });
        guest.open();
        expect(hostApply(guest.sent)).toEqual({ team: 1, ready: false });
    });

    test("team then ready ends ready on the new team", () => {
        const guest = createGuest();
        guest.send({ t: "setTeam", team: 1 });
        guest.send({ t: "ready", ready: true });
        guest.open();
        expect(hostApply(guest.sent)).toEqual({ team: 1, ready: true });
    });

    test("messages after the channel opened go out directly", () => {
        const guest = createGuest();
        guest.open();
        guest.send({ t: "ready", ready: true });
        expect(guest.sent.map((m) => m.t)).toEqual(["hello", "ready"]);
    });
});
