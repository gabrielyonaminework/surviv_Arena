import { describe, expect, test } from "vitest";
import {
    type ArenaRules,
    DEATHMATCH_TIME_LIMIT,
    eliminationVictory,
    getArenaRules,
    giveArenaKit,
    killsVictory,
} from "../../client/src/arena/arenaRules.ts";
import {
    ARENA_ROUND_COUNTDOWN,
    type ArenaMode,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
    arenaStartProblem,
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

describe("Arena respawn", () => {
    const DELAY = 3;

    function respawnRules(base: "1v1" | "2v2" | "1v1v1" = "1v1"): ArenaRules {
        return {
            ...getArenaRules(base),
            id: "respawn-test",
            gas: false,
            respawn: { type: "timed", delay: DELAY },
            // the round never ends, like a deathmatch that has not reached its goal
            victory: () => undefined,
        };
    }

    function gameOverMsgs(player: Player) {
        return player.client.msgsToSend.filter((m) => m.type === net.MsgType.GameOver).length;
    }

    /** One hit: on a team mode with a living teammate it only knocks the player down */
    function hit(player: Player, source: Player) {
        player.damage({
            amount: 999,
            damageType: GameConfig.DamageType.Player,
            dir: v2.randomUnit(),
            source,
        });
    }

    test("A dead player waits, then comes back in the same Player and the same game", () => {
        const { game, players } = createArena(respawnRules());
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        kill(b, a);
        expect(b.dead).toBe(true);
        expect(game.playerBarn.livingPlayers).not.toContain(b);

        // still waiting
        game.step(DELAY - 1);
        expect(b.dead).toBe(true);

        game.step(2);
        expect(b.dead).toBe(false);
        expect(b.health).toBe(GameConfig.player.health);
        expect(game.playerBarn.livingPlayers).toContain(b);
        expect(game.playerBarn.players.length).toBe(2);
        expect(game.playerBarn.players).toContain(b);
        expect(game.over).toBe(false);
    });

    test("The client of the dead player gets no game over message", () => {
        const { game, players } = createArena(respawnRules("1v1v1"));
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        kill(b, a);
        game.step(DELAY + 1);
        expect(b.dead).toBe(false);
        expect(b.sentGameOverMsg).toBe(false);
        expect(gameOverMsgs(b)).toBe(0);
    });

    test("Modes without respawn keep the dead dead and send the game over message", () => {
        const { game, players } = createArena({ ...respawnRules("1v1v1"), respawn: { type: "none" } });
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        kill(b, a);
        game.step(60);
        expect(b.dead).toBe(true);
        expect(b.sentGameOverMsg).toBe(true);
        expect(gameOverMsgs(b)).toBe(1);
    });

    test("The respawned player gets the kit picked at that moment, the old items stay on the ground", () => {
        const { game, players } = createArena(respawnRules(), ["assault", "assault"]);
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        expect(b.weapons[0].type).toBe("ak47");

        const deathPos = v2.copy(b.pos);
        kill(b, a);
        // the kit swapped (key K) while dead
        game.setKit("p1", "cqb");
        const dropped = game.lootBarn.loots.filter((l) => l.type === "ak47");
        expect(dropped.length).toBe(1);
        expect(v2.distance(dropped[0].pos, deathPos)).toBeLessThan(10);

        game.step(DELAY + 1);
        expect(b.dead).toBe(false);
        expect(b.weapons[0].type).toBe("spas12");
        expect(b.weapons[1].type).toBe("vector");
        expect(b.activeWeapon).toBe("spas12");
        expect(b.helmet).toBe("helmet02");
        expect(b.chest).toBe("chest02");
        expect(b.backpack).toBe("backpack02");
        expect(b.invManager.get("12gauge")).toBeGreaterThan(0);
        expect(b.invManager.get("762mm")).toBe(0);
        expect(b.invManager.get("healthkit")).toBe(1);
        // the dropped gun is still there, nobody took it back
        expect(game.lootBarn.loots.some((l) => l.type === "ak47")).toBe(true);
    });

    test("Respawns on a free spot away from the enemy, every time", () => {
        const { game, players } = createArena(respawnRules());
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        for (let i = 0; i < 20; i++) {
            kill(b, a);
            game.step(DELAY + 1);
            expect(b.dead).toBe(false);
            expect(game.map.canPlayerSpawn(b.pos)).toBe(true);
            expect(v2.distance(b.pos, a.pos)).toBeGreaterThanOrEqual(GameConfig.player.minSpawnRad);
        }
    });

    test("Kills of the match stay after dying and respawning", () => {
        const { game, players } = createArena(respawnRules());
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        kill(b, a);
        expect(a.kills).toBe(1);
        game.step(DELAY + 1);

        // the one that got killed makes a kill, then dies again
        kill(a, b);
        expect(b.kills).toBe(1);
        game.step(DELAY + 1);
        kill(b, a);
        game.step(DELAY + 1);

        expect(a.kills).toBe(2);
        expect(b.kills).toBe(1);
        expect(a.dead).toBe(false);
        expect(b.dead).toBe(false);
    });

    test("A dead player waiting does not count as alive for the elimination rule", () => {
        const rules: ArenaRules = { ...respawnRules(), victory: eliminationVictory };
        const { game, players, results } = createArena(rules);
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        kill(b, a);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);

        // the round ended while b was waiting: it gets the end message it was spared
        game.step(0.5);
        expect(b.dead).toBe(true);
        expect(gameOverMsgs(b)).toBe(1);
        game.step(DELAY + 1);
        expect(b.dead).toBe(true);
    });

    test("A downed player can be revived and only respawns after dying", () => {
        const { game, players } = createArena(respawnRules("2v2"));
        const [a1, a2, b1, b2] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        // b1 is downed, not dead: nothing is scheduled
        hit(b1, a1);
        expect(b1.downed).toBe(true);
        expect(b1.dead).toBe(false);

        // its teammate revives it
        v2.set(b2.pos, b1.pos);
        b2.revive(b1);
        game.step(GameConfig.player.reviveDuration + 0.5);
        expect(b1.downed).toBe(false);
        expect(b1.dead).toBe(false);
        game.step(DELAY + 1);
        expect(b1.dead).toBe(false);
        expect(b1.kills).toBe(0);

        // downed again, and now it dies: it comes back after the delay
        hit(b1, a2);
        expect(b1.downed).toBe(true);
        game.step(GameConfig.player.downedDamageBuffer + 0.5);
        hit(b1, a2);
        expect(b1.dead).toBe(true);
        game.step(DELAY + 1);
        expect(b1.dead).toBe(false);
        expect(b1.downed).toBe(false);
        expect(b1.health).toBe(GameConfig.player.health);
    });

    test("The team counts the player as alive again after the respawn", () => {
        const { game, players } = createArena(respawnRules("2v2"));
        const [a1, , b1, b2] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        // both of team b die
        kill(b1, a1);
        kill(b2, a1);
        expect(b1.dead).toBe(true);
        expect(b2.dead).toBe(true);
        expect(b1.group!.livingPlayers.length).toBe(0);
        expect(b1.group!.allDeadOrDisconnected).toBe(true);

        game.step(DELAY + 3);
        expect(b1.dead).toBe(false);
        expect(b2.dead).toBe(false);
        expect(b1.group!.livingPlayers).toContain(b1);
        expect(b1.group!.allDeadOrDisconnected).toBe(false);
    });
});

describe("Deathmatch modes", () => {
    const { respawn, spawnProtection } = getArenaRules("dm");
    const DELAY = respawn.type === "timed" ? respawn.delay : 0;
    /** time for a victim to come back and lose the protection of the spawn */
    const BACK = DELAY + spawnProtection + 0.3;

    /** kills (through the downed state if the player has living teammates) and waits for the return */
    function slay(victim: Player, killer: Player) {
        for (let i = 0; i < 200 && !victim.dead; i++) {
            victim.damage({
                amount: 999,
                damageType: GameConfig.DamageType.Player,
                dir: v2.randomUnit(),
                source: killer,
            });
            victim.game.step(0.1);
        }
        expect(victim.dead).toBe(true);
        victim.game.step(BACK);
    }

    function start(mode: "dm" | "tdm") {
        const arena = createArena(mode);
        const joined = joinAll(arena.game, arena.players);
        arena.game.step(ARENA_ROUND_COUNTDOWN + 0.1);
        expect(arena.game.started).toBe(true);
        return { ...arena, joined };
    }

    test("Both modes are declared with the decided rules", () => {
        for (const mode of ["dm", "tdm"] as const) {
            const rules = getArenaRules(mode);
            expect(rules.gas).toBe(false);
            expect(rules.roundsToWin).toBe(1);
            expect(rules.respawn).toEqual({ type: "timed", delay: 3 });
            expect(rules.spawnProtection).toBe(2);
            expect(rules.killsToWin).toBe(15);
            expect(rules.timeLimit).toBe(8 * 60);
            expect(rules.loadout).toBe(giveArenaKit);
        }
        // free for all: every player is a team, up to 4 players
        expect(getArenaRules("dm").teamSize).toBe(1);
        expect(getArenaRules("dm").teamCount).toBe(4);
        // two teams of up to 3
        expect(getArenaRules("tdm").teamSize).toBe(3);
        expect(getArenaRules("tdm").teamCount).toBe(2);
        // the other modes have no protection and no kill score
        for (const mode of ["1v1", "2v2", "3v3", "1v1v1"] as const) {
            expect(getArenaRules(mode).spawnProtection).toBe(0);
            expect(getArenaRules(mode).killsToWin).toBeUndefined();
            expect(getArenaRules(mode).timeLimit).toBeUndefined();
        }
    });

    test("The lobby accepts 2 to 4 players on Deathmatch and equal teams of 2 or 3 on Team Deathmatch", () => {
        expect(arenaStartProblem("dm", [1, 0, 0, 0])).toBeDefined();
        expect(arenaStartProblem("dm", [1, 1, 0, 0])).toBeUndefined();
        expect(arenaStartProblem("dm", [1, 0, 1, 1])).toBeUndefined();
        expect(arenaStartProblem("dm", [1, 1, 1, 1])).toBeUndefined();
        expect(arenaStartProblem("tdm", [1, 1])).toBeDefined();
        expect(arenaStartProblem("tdm", [2, 1])).toBeDefined();
        expect(arenaStartProblem("tdm", [2, 2])).toBeUndefined();
        expect(arenaStartProblem("tdm", [3, 3])).toBeUndefined();
        // the classic modes still need full teams
        expect(arenaStartProblem("2v2", [2, 2])).toBeUndefined();
        expect(arenaStartProblem("2v2", [2, 1])).toBe("Each team needs 2 players");
        expect(arenaStartProblem("1v1v1", [1, 1, 0])).toBe("Free for all needs 3 players");
    });

    test("Kills victory: the goal, the time, the leader and the tie", () => {
        const rule = killsVictory(15, 480);
        expect(rule({ aliveTeams: [], kills: [14, 3], elapsed: 100 })).toBeUndefined();
        expect(rule({ aliveTeams: [], kills: [3, 15], elapsed: 100 })).toBe(1);
        // time is up: most kills wins
        expect(rule({ aliveTeams: [], kills: [4, 6, 2], elapsed: 480 })).toBe(1);
        expect(rule({ aliveTeams: [], kills: [0, 0], elapsed: 479 })).toBeUndefined();
        // a tie at the top is a draw, also at 0 - 0
        expect(rule({ aliveTeams: [], kills: [5, 5, 2], elapsed: 480 })).toBe(-1);
        expect(rule({ aliveTeams: [], kills: [0, 0], elapsed: 480 })).toBe(-1);
    });

    test("Deathmatch: the first player to 15 kills wins, dying and coming back on the way", () => {
        const { game, results, joined } = start("dm");
        const [a, b, c] = joined;

        for (let i = 0; i < 14; i++) slay(i % 2 ? b : c, a);
        expect(a.kills).toBe(14);
        expect(game.over).toBe(false);
        // the leader dies once, its kills stay
        slay(a, b);
        expect(a.kills).toBe(14);
        expect(game.over).toBe(false);

        slay(c, a);
        expect(a.kills).toBe(15);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
        expect(game.gas.mode).toBe(GasMode.Inactive);
    });

    test("Team Deathmatch: the kills of the team add up", () => {
        const { game, results, joined } = start("tdm");
        const [a1, a2, , b1, b2, b3] = joined;

        for (let i = 0; i < 8; i++) slay([b1, b2, b3][i % 3], a1);
        // the other team scores too
        slay(a1, b1);
        for (let i = 0; i < 6; i++) slay([b1, b2, b3][i % 3], a2);
        expect(a1.kills + a2.kills).toBe(14);
        expect(game.over).toBe(false);

        slay(b1, a2);
        expect(a1.kills + a2.kills).toBe(15);
        expect(a1.kills).toBeLessThan(15);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
    });

    test("Kills against the own team do not count and teammates cannot hurt each other", () => {
        const { game, joined } = start("tdm");
        const [a1, a2] = joined;
        game.step(spawnProtection + 0.1);

        a1.damage({
            amount: 999,
            damageType: GameConfig.DamageType.Player,
            dir: v2.randomUnit(),
            source: a2,
        });
        expect(a1.health).toBe(GameConfig.player.health);
        expect(a1.dead).toBe(false);
        expect(a2.kills).toBe(0);

        // a self kill is not a kill either
        a1.damage({
            amount: 999,
            damageType: GameConfig.DamageType.Player,
            dir: v2.randomUnit(),
            source: a1,
        });
        game.step(0.2);
        expect(a1.kills).toBe(0);
        expect(game.roundView().kills).toEqual([0, 0]);
    });

    test("When the time is up the player with more kills wins", () => {
        const { game, results, joined } = start("dm");
        const [a, b] = joined;

        slay(b, a);
        slay(b, a);
        slay(a, b);
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime - 1);
        expect(game.over).toBe(false);
        game.step(2);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
    });

    test("When the time is up the team with more kills wins", () => {
        const { game, results, joined } = start("tdm");
        const [a1, , , b1, b2] = joined;

        slay(a1, b1);
        slay(a1, b2);
        slay(b1, a1);
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime + 1);
        expect(game.over).toBe(true);
        expect(results).toEqual([1]);
    });

    test("A tie when the time is up is a draw", () => {
        const empty = start("dm");
        empty.game.step(DEATHMATCH_TIME_LIMIT - empty.game.startedTime + 1);
        expect(empty.results).toEqual([-1]);

        const { game, results, joined } = start("dm");
        const [a, b] = joined;
        slay(b, a);
        slay(a, b);
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime + 1);
        expect(game.over).toBe(true);
        expect(results).toEqual([-1]);
    });

    test("The round is not asked to end by time before the limit", () => {
        const { game, results } = start("dm");
        game.step(DEATHMATCH_TIME_LIMIT - 20);
        expect(game.over).toBe(false);
        expect(results).toEqual([]);
    });

    test("Players take no damage for 2 seconds when the round starts", () => {
        const { game, joined } = start("dm");
        const [a, b] = joined;

        hitFor(b, a, 30);
        expect(b.health).toBe(GameConfig.player.health);
        // the protection is shown with the blue effect of the client
        expect(b.lastStandEffect).toBe(true);

        game.step(1.5);
        hitFor(b, a, 30);
        expect(b.health).toBe(GameConfig.player.health);

        game.step(0.7);
        expect(b.lastStandEffect).toBe(false);
        hitFor(b, a, 30);
        expect(b.health).toBeLessThan(GameConfig.player.health);
    });

    test("The countdown does not use the protection of the start", () => {
        const { game, players } = createArena("dm");
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN - 1);
        expect(game.started).toBe(false);
        expect(b.protectionTicker).toBe(0);
        game.step(1.2);
        expect(game.started).toBe(true);
        expect(b.protectionTicker).toBeGreaterThan(1.5);
        expect(a.protectionTicker).toBeGreaterThan(1.5);
    });

    test("A player that comes back takes no damage for 2 seconds, then takes it", () => {
        const { game, joined } = start("dm");
        const [a, b] = joined;
        game.step(spawnProtection + 0.1);

        kill(b, a);
        expect(b.dead).toBe(true);
        game.step(DELAY + 0.1);
        expect(b.dead).toBe(false);
        expect(b.protectionTicker).toBeGreaterThan(1.5);

        hitFor(b, a, 999);
        expect(b.dead).toBe(false);
        expect(b.health).toBe(GameConfig.player.health);
        expect(a.kills).toBe(1);

        game.step(spawnProtection + 0.1);
        hitFor(b, a, 999);
        expect(b.dead).toBe(true);
        expect(a.kills).toBe(2);
    });

    test("The gas never closes", () => {
        const { game } = start("tdm");
        game.step(120);
        expect(game.gas.mode).toBe(GasMode.Inactive);
        expect(game.gas.isInGas(v2.create(1, 1))).toBe(false);
    });

    test("Old modes keep their rules: no protection, the dead stay dead", () => {
        const { game, players, results } = createArena("1v1");
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.1);
        expect(a.protectionTicker).toBe(0);
        // the first hit already counts
        kill(b, a);
        expect(b.dead).toBe(true);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
    });

    function hitFor(player: Player, source: Player, amount: number) {
        player.damage({
            amount,
            damageType: GameConfig.DamageType.Player,
            dir: v2.randomUnit(),
            source,
        });
    }
});
