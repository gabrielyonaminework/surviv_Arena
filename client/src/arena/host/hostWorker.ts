/// <reference lib="webworker" />

/**
 * Web worker that runs the authoritative arena game for the P2P host.
 *
 * It plays the same role as server/src/game/gameProcess.ts does on a dedicated server:
 * owns the Game instance, ticks it and moves bytes between the game and the client sockets.
 * The main thread relays the bytes from / to the RTC data channels of each peer
 * (and the host's own local client).
 *
 * Running it on a worker keeps the tick rate stable even when the host tab is on background.
 */

import type { Client } from "../../../../server/src/game/client.ts";
import { ClientSocket } from "../../../../server/src/game/socket.ts";
import type { GameWsDisconnectReason } from "../../../../shared/types/api.ts";
import { getArenaRules } from "../arenaRules.ts";
import { type ArenaRoundResult, type FromWorkerMsg, isStoryMode, type ToWorkerMsg } from "../arenaTypes.ts";
import { ArenaGame } from "./arenaGame.ts";
import { Config } from "./serverConfig.ts";
import { StoryGame } from "./storyGame.ts";

declare const self: DedicatedWorkerGlobalScope;

function post(msg: FromWorkerMsg, transfer: Transferable[] = []) {
    self.postMessage(msg, transfer);
}

class WorkerSocket extends ClientSocket<Client> {
    _closed = false;

    constructor(readonly connId: number) {
        super();
    }

    ip(): string {
        return `peer-${this.connId}`;
    }

    closed(): boolean {
        return this._closed;
    }

    send(data: Uint8Array<ArrayBuffer>): void {
        if (this._closed) return;
        // the game reuses its stream buffers, so we need a copy
        const copy = data.slice().buffer;
        post({ t: "send", connId: this.connId, data: copy }, [copy]);
    }

    close(reason?: GameWsDisconnectReason): void {
        if (this._closed) return;
        this._closed = true;
        post({ t: "closeConn", connId: this.connId, reason });
    }
}

let game: ArenaGame | undefined;
const sockets = new Map<number, WorkerSocket>();

/** Kills and time of the round, for the modes that score by kills */
function postScore() {
    if (!game || (game.rules.killsToWin === undefined && !game.rules.levels)) return;
    const { kills, levels, elapsed } = game.roundView();
    post({
        t: "score",
        score: { round: game.round, kills, levels, elapsed: Math.floor(elapsed), overtime: game.overtime },
    });
}

function stopGame() {
    if (!game) return;
    game.stop();
    game = undefined;
    sockets.clear();
}

self.onmessage = (e: MessageEvent<ToWorkerMsg>) => {
    const msg = e.data;
    try {
        switch (msg.t) {
            case "startRound": {
                stopGame();
                const round = msg.round;
                const id = `arena-${round}-${Math.random().toString(16).slice(2)}`;
                const onRoundOver = (winner: ArenaRoundResult) => {
                    // the final score goes out before the result
                    postScore();
                    post({ t: "roundOver", round, winner });
                };
                if (isStoryMode(msg.mode)) {
                    const story = new StoryGame(id, round, msg.players, onRoundOver, msg.augments);
                    story.onStoryStatus = (status) => post({ t: "story", round, status });
                    game = story;
                } else {
                    game = new ArenaGame(
                        id,
                        getArenaRules(msg.mode, msg.augments),
                        round,
                        msg.players,
                        onRoundOver,
                        msg.map,
                    );
                }
                game.onSpectatorReady = (token) => {
                    post({ t: "spectatorReady", round, token });
                };
                game.onAugmentEvent = (event) => post({ t: "augmentEvent", round, ...event });
                break;
            }
            case "spectate": {
                if (game && game.round === msg.round) game.addSpectator(msg.token);
                break;
            }
            case "setKit": {
                if (game && game.round === msg.round) game.setKit(msg.id, msg.kit);
                break;
            }
            case "setAugments": {
                if (game && game.round === msg.round) game.setAugments(msg.id, msg.augments);
                break;
            }
            case "open": {
                sockets.set(msg.connId, new WorkerSocket(msg.connId));
                break;
            }
            case "msg": {
                const socket = sockets.get(msg.connId);
                if (!socket || !game) return;
                game.clientBarn.handleMsg(msg.data, socket);
                break;
            }
            case "close": {
                const socket = sockets.get(msg.connId);
                if (!socket) return;
                socket._closed = true;
                sockets.delete(msg.connId);
                game?.clientBarn.handleSocketClose(socket);
                break;
            }
            case "stop": {
                stopGame();
                break;
            }
        }
    } catch (err) {
        console.error(err);
        post({ t: "error", message: String(err) });
    }
};

//
// Loop performance, reported to the main thread so the host can see if it's overloaded
//
const SCORE_INTERVAL_MS = 500;
const PERF_WINDOW_MS = 2000;
let perfTicks = 0;
let perfTotalMs = 0;
let perfMaxMs = 0;
let perfWindowStart = performance.now();

function measure(fn: () => void) {
    const start = performance.now();
    fn();
    const ms = performance.now() - start;
    perfTotalMs += ms;
    perfMaxMs = Math.max(perfMaxMs, ms);
}

setInterval(() => {
    if (!game) return;
    if (game.stopped) {
        game = undefined;
        sockets.clear();
        return;
    }
    const g = game;
    measure(() => g.update());
    perfTicks++;
}, 1000 / Config.gameTps);

setInterval(() => {
    const g = game;
    if (g) measure(() => g.netSync());
}, 1000 / Config.netSyncTps);

setInterval(postScore, SCORE_INTERVAL_MS);

setInterval(() => {
    const now = performance.now();
    const elapsed = now - perfWindowStart;
    if (game && perfTicks > 0) {
        post({
            t: "perf",
            perf: {
                tickMs: perfTotalMs / perfTicks,
                maxTickMs: perfMaxMs,
                tps: (perfTicks * 1000) / elapsed,
            },
        });
    }
    perfTicks = 0;
    perfTotalMs = 0;
    perfMaxMs = 0;
    perfWindowStart = now;
}, PERF_WINDOW_MS);
