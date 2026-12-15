import { describe, expect, test } from "vitest";
import { type ArenaRules, eliminationVictory, getArenaRules, giveArenaKit } from "../../client/src/arena/arenaRules.ts";
import {
    ARENA_ROUND_COUNTDOWN,
    type ArenaMode,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
} from "../../client/src/arena/arenaTypes.ts";
import { ArenaGame } from "../../client/src/arena/host/arenaGame.ts";
import { Config } from "../../server/src/config.ts";
import type { Client } from "../../server/src/game/client.ts";
import type { Player } from "../../server/src/game/objects/player.ts";
import { NoOpSocket } from "../../server/src/game/socket.ts";
import { GameConfig, GasMode } from "../../shared/gameConfig.ts";
import * as net from "../../shared/net/net.ts";
import { v2 } from "../../shared/utils/v2.ts";
import "./testHelpers.ts";

Config.logging.logDate = false;
Config.logging.debugLogs = false;
Config.logging.infoLogs = false;

function createArena(modeOrRules: ArenaMode | ArenaRules, kits: string[] = []) {
    const rules = typeof modeOrRules === "string" ? getArenaRules(modeOrRules) : modeOrRules;
    const size = rules.teamSize;
    const players: ArenaRoundPlayer[] = [];
    for (let i = 0; i < size * rules.teamCount; i++) {
        players.push({
            id: `p${i}`,
            joinToken: `token-${i}`,
            team: Math.floor(i / size),
            kit: kits[i] ?? "assault",
        });
    }
    const results: ArenaRoundResult[] = [];
    const game = new ArenaGame("arena-test", rules, 1, players, (winner) => results.push(winner));
    return { game, players, results };
}

function join(game: ArenaGame, token: string, name: string): Player {
    const joinMsg = new net.JoinMsg();
    joinMsg.protocol = GameConfig.protocolVersion;
    joinMsg.joinToken = token;
    joinMsg.name = name;
    const stream = new net.MsgStream(new ArrayBuffer(8192));
    stream.serializeMsg(net.MsgType.Join, joinMsg);
    const buf = stream.getBuffer();

    const socket = new NoOpSocket<Client>();
    game.clientBarn.handleMsg(buf.buffer.slice(0, buf.byteLength), socket);
    const client = game.clientBarn.clients.find((c) => c.socket === socket);
    expect(client?.player).toBeDefined();
    return client!.player!;
}

function joinAll(game: ArenaGame, players: ArenaRoundPlayer[]) {
    return players.map((p) => join(game, p.joinToken, p.id));
}

function kill(player: Player, source: Player) {
    for (let i = 0; i < 4 && !player.dead; i++) {
        player.damage({
            amount: 999,
            damageType: GameConfig.DamageType.Player,
            dir: v2.randomUnit(),
            source,
        });
        player.game.step(0.1);
    }
}

describe("Arena game", () => {
    test("Rejects players without a valid join token", () => {
        const { game } = createArena("1v1");
        const joinMsg = new net.JoinMsg();
        joinMsg.protocol = GameConfig.protocolVersion;
        joinMsg.joinToken = "not-a-token";
        joinMsg.name = "intruder";
        const stream = new net.MsgStream(new ArrayBuffer(8192));
        stream.serializeMsg(net.MsgType.Join, joinMsg);
        const buf = stream.getBuffer();
        const socket = new NoOpSocket<Client>();
        game.clientBarn.handleMsg(buf.buffer.slice(0, buf.byteLength), socket);
        expect(socket.closed()).toBe(true);
        expect(game.playerBarn.players.length).toBe(0);
    });

    test("Gives each player its kit", () => {
        const { game, players } = createArena("1v1", ["marksman", "cqb"]);
        const [a, b] = joinAll(game, players);

        expect(a.weapons[0].type).toBe("mosin");
        expect(a.weapons[1].type).toBe("mp5");
        expect(a.helmet).toBe("helmet02");
        expect(a.chest).toBe("chest02");
        expect(a.invManager.get("762mm")).toBeGreaterThan(0);
        expect(a.invManager.get("healthkit")).toBe(1);

        expect(b.weapons[0].type).toBe("spas12");
        expect(b.weapons[1].type).toBe("vector");
        expect(b.invManager.get("12gauge")).toBeGreaterThan(0);
    });

    test("Spectators wait for a player, then watch without taking a slot", () => {
        const { game, players } = createArena("1v1");
        const ready: string[] = [];
        game.onSpectatorReady = (token) => ready.push(token);

        // nobody to follow yet, the token isn't usable
        game.addSpectator("spec-token");
        expect(ready).toEqual([]);
        expect(game.joinTokens.has("spec-token")).toBe(false);

        const [a, b] = joinAll(game, players);
        expect(ready).toEqual(["spec-token"]);

        const joinMsg = new net.JoinMsg();
        joinMsg.protocol = GameConfig.protocolVersion;
        joinMsg.joinToken = "spec-token";
        joinMsg.name = "watcher";
        const stream = new net.MsgStream(new ArrayBuffer(8192));
        stream.serializeMsg(net.MsgType.Join, joinMsg);
        const buf = stream.getBuffer();
        const socket = new NoOpSocket<Client>();
        game.clientBarn.handleMsg(buf.buffer.slice(0, buf.byteLength), socket);

        const spectator = game.clientBarn.clients.find((c) => c.socket === socket);
        expect(socket.closed()).toBe(false);
        expect(spectator?.player).toBeUndefined();
        expect([a, b]).toContain(spectator?.spectating);
        expect(game.playerBarn.players.length).toBe(2);

        // the round still ends when a team is eliminated
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        const followed = spectator!.spectating!;
        kill(followed, followed === a ? b : a);
        game.step(0.1);
        expect(game.over).toBe(true);
    });

    test("Spectators joining later get a token right away", () => {
        const { game, players } = createArena("1v1");
        joinAll(game, players);
        const ready: string[] = [];
        game.onSpectatorReady = (token) => ready.push(token);
        game.addSpectator("late-token");
        expect(ready).toEqual(["late-token"]);
        expect(game.joinTokens.get("late-token")?.type).toBe("spectate");
    });

    test("Teams spawn on opposite sides", () => {
        const { game, players } = createArena("3v3");
        const joined = joinAll(game, players);
        const teamA = joined.slice(0, 3);
        const teamB = joined.slice(3);

        for (const a of teamA) {
            for (const a2 of teamA) {
                expect(v2.distance(a.pos, a2.pos)).toBeLessThan(20);
            }
            for (const b of teamB) {
                expect(v2.distance(a.pos, b.pos)).toBeGreaterThan(40);
            }
        }
        // same group for teammates on team modes
        expect(new Set(teamA.map((p) => p.groupId)).size).toBe(1);
        expect(new Set(teamB.map((p) => p.groupId)).size).toBe(1);
        expect(teamA[0].groupId).not.toBe(teamB[0].groupId);
    });

    test("Waits for every player, then counts down while players are frozen", () => {
        const { game, players } = createArena("2v2");
        const [a] = [join(game, players[0].joinToken, "a")];
        game.step(1);
        expect(game.started).toBe(false);
        expect(game.countdown).toBe(-1);

        for (const p of players.slice(1)) join(game, p.joinToken, p.id);
        game.step(0.2);
        expect(game.countdown).toBeGreaterThan(0);

        const startPos = v2.copy(a.pos);
        a.moveRight = true;
        game.step(0.5);
        expect(v2.distance(a.pos, startPos)).toBeLessThan(0.01);

        game.step(ARENA_ROUND_COUNTDOWN);
        expect(game.started).toBe(true);

        a.moveRight = true;
        game.step(0.5);
        expect(v2.distance(a.pos, startPos)).toBeGreaterThan(1);
    });

    test("Round ends when a team is eliminated", () => {
        const { game, players, results } = createArena("1v1");
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        expect(game.started).toBe(true);

        kill(b, a);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
    });

    test("Downed players keep the round going on team modes", () => {
        const { game, players, results } = createArena("2v2");
        const [a1, _a2, b1, b2] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        kill(b1, a1);
        expect(game.over).toBe(false);

        kill(b2, a1);
        game.step(0.5);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
    });

    test("Free for all spawns 3 players apart in different groups", () => {
        const { game, players } = createArena("1v1v1");
        const joined = joinAll(game, players);
        expect(joined.length).toBe(3);

        for (let i = 0; i < joined.length; i++) {
            for (let j = i + 1; j < joined.length; j++) {
                expect(v2.distance(joined[i].pos, joined[j].pos)).toBeGreaterThan(40);
                expect(joined[i].teamId).not.toBe(joined[j].teamId);
            }
        }
    });

    test("Free for all round goes on until only one player is left", () => {
        const { game, players, results } = createArena("1v1v1");
        const [a, b, c] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        expect(game.started).toBe(true);

        kill(a, c);
        expect(game.over).toBe(false);

        kill(b, c);
        expect(game.over).toBe(true);
        expect(results).toEqual([2]);
    });
});

describe("Arena rules", () => {
    // a mode declared only by its rules: the first team to kill anyone wins the round
    const firstBlood: ArenaRules = {
        ...getArenaRules("2v2"),
        id: "first-blood",
        victory: (round) => {
            const winner = round.kills.findIndex((k) => k >= 1);
            return winner === -1 ? undefined : winner;
        },
    };

    test("Built-in modes keep the elimination rules", () => {
        for (const mode of ["1v1", "2v2", "3v3", "1v1v1"] as const) {
            const rules = getArenaRules(mode);
            expect(rules.victory).toBe(eliminationVictory);
            expect(rules.loadout).toBe(giveArenaKit);
            expect(rules.respawn).toEqual({ type: "none" });
            expect(rules.mapName).toBe("arena");
            expect(rules.gas).toBe(true);
            expect(rules.roundsToWin).toBe(3);
        }
        expect(getArenaRules("2v2").teamSize).toBe(2);
        expect(getArenaRules("1v1v1").teamCount).toBe(3);
    });

    test("Elimination victory", () => {
        expect(eliminationVictory({ aliveTeams: [0, 1], kills: [0, 0], elapsed: 0 })).toBe(undefined);
        expect(eliminationVictory({ aliveTeams: [1], kills: [0, 0], elapsed: 0 })).toBe(1);
        expect(eliminationVictory({ aliveTeams: [], kills: [0, 0], elapsed: 0 })).toBe(-1);
    });

    test("A mode with its own victory rule ends the round by its own terms", () => {
        const { game, players, results } = createArena(firstBlood);
        const [a1, _a2, b1] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        // one kill, three players still alive: elimination would keep going
        kill(b1, a1);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
    });

    test("Victory rule sees the kills of each team", () => {
        const views: number[][] = [];
        const rules: ArenaRules = {
            ...getArenaRules("2v2"),
            victory: (round) => {
                views.push([...round.kills]);
                return undefined;
            },
        };
        const { game, players } = createArena(rules);
        const [a1, a2, b1, b2] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        kill(b1, a1);
        kill(a2, b2);
        expect(views.at(-1)).toEqual([1, 1]);
        expect(game.over).toBe(false);
    });

    test("Loadout rule decides what players get", () => {
        const given: string[] = [];
        const rules: ArenaRules = {
            ...getArenaRules("1v1"),
            loadout: (player, arenaPlayer) => {
                given.push(arenaPlayer.id);
                // same fixed weapon for everybody, whatever kit was picked
                player.weaponManager.setWeapon(0, "mp5", 30);
            },
        };
        const { game, players } = createArena(rules, ["marksman", "cqb"]);
        const [a, b] = joinAll(game, players);
        expect(given).toEqual(["p0", "p1"]);
        expect(a.weapons[0].type).toBe("mp5");
        expect(b.weapons[0].type).toBe("mp5");
    });

    test("Gas rule decides if the gas closes", () => {
        const withGas = createArena("1v1");
        joinAll(withGas.game, withGas.players);
        withGas.game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        expect(withGas.game.gas.mode).not.toBe(GasMode.Inactive);

        const noGas = createArena({ ...getArenaRules("1v1"), gas: false });
        joinAll(noGas.game, noGas.players);
        noGas.game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        expect(noGas.game.started).toBe(true);
        expect(noGas.game.gas.mode).toBe(GasMode.Inactive);
    });

    test("Team layout comes from the rules", () => {
        const { game, players } = createArena({ ...getArenaRules("1v1"), id: "four-way", teamCount: 4 });
        expect(players.length).toBe(4);
        expect(game.teamCount).toBe(4);
        const joined = joinAll(game, players);
        expect(new Set(joined.map((p) => p.teamId)).size).toBe(4);
    });
});
