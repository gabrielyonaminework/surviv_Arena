/**
 * Control messages a guest wants to send before the data channel to the host is open.
 * Kept latest-wins per message type, in the order they were last asked for, so the host ends in
 * the same state as if the channel had been open (a team change resets ready on the host, so
 * "ready, team" must not turn into "team, ready").
 */
export class ArenaCtlQueue<T extends { t: string }> {
    private msgs: T[] = [];

    push(msg: T) {
        this.msgs = this.msgs.filter((m) => m.t !== msg.t);
        this.msgs.push(msg);
    }

    drain(): T[] {
        const msgs = this.msgs;
        this.msgs = [];
        return msgs;
    }
}
