import { describe, expect, test } from "vitest";
import { ArenaMaps, SPAWN_SEARCH_RADIUS } from "../../client/src/arena/arenaMaps.ts";
import {
    type ArenaRules,
    DEATHMATCH_OVERTIME_GAS,
    DEATHMATCH_RESPAWN_DELAY,
    DEATHMATCH_TIME_LIMIT,
    eliminationVictory,
    getArenaRules,
    giveArenaKit,
    GUNGAME_GEAR,
    GUNGAME_WEAPONS,
    killsVictory,
    levelsVictory,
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
import type { GunDef } from "../../shared/defs/gameObjects/gunDefs.ts";
import type { MapDefKey } from "../../shared/defs/mapDefs.ts";
import { GameObjectDefs } from "../../shared/defs/register.ts";
import { GameConfig, GasMode } from "../../shared/gameConfig.ts";
import * as net from "../../shared/net/net.ts";
import { v2 } from "../../shared/utils/v2.ts";
import "./testHelpers.ts";

Config.logging.logDate = false;
Config.logging.debugLogs = false;
Config.logging.infoLogs = false;

function createArena(modeOrRules: ArenaMode | ArenaRules, kits: string[] = [], map?: MapDefKey) {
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
    const game = new ArenaGame("arena-test", rules, 1, players, (winner) => results.push(winner), map);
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

        // the random fill may put a tree or a rock right in front of the player: try the 4 directions
        let moved = 0;
        for (const dir of ["moveRight", "moveLeft", "moveUp", "moveDown"] as const) {
            a[dir] = true;
            game.step(0.5);
            a[dir] = false;
            moved = Math.max(moved, v2.distance(a.pos, startPos));
            if (moved > 1) break;
        }
        expect(moved).toBeGreaterThan(1);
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
            // the arena stays the default, only the Patio Quadrado is offered besides it (not in the 3v3)
            expect(rules.maps).toEqual(mode === "3v3" ? ["arena"] : ["arena", "patio_quadrado"]);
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
        // the map may have an AK-47 lying around (random loot), only the one dropped counts
        const onMap = game.lootBarn.loots.filter((l) => l.type === "ak47").length;
        kill(b, a);
        // the kit swapped (key K) while dead
        game.setKit("p1", "cqb");
        const dropped = game.lootBarn.loots.filter((l) => l.type === "ak47");
        expect(dropped.length).toBe(onMap + 1);
        expect(dropped.some((l) => v2.distance(l.pos, deathPos) < 10)).toBe(true);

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

    test("A tie when the time is up is a draw on a rule without overtime", () => {
        const noOvertime: ArenaRules = { ...getArenaRules("dm"), overtime: undefined };
        const { game, players, results } = createArena(noOvertime);
        joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.1);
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

describe("Deathmatch overtime", () => {
    const { respawn, spawnProtection } = getArenaRules("dm");
    const DELAY = respawn.type === "timed" ? respawn.delay : 0;

    function start(mode: "dm" | "tdm", rules?: ArenaRules) {
        const arena = createArena(rules ?? mode);
        const joined = joinAll(arena.game, arena.players);
        arena.game.step(ARENA_ROUND_COUNTDOWN + 0.1);
        expect(arena.game.started).toBe(true);
        return { ...arena, joined };
    }

    /** kills a player (through the downed state on teams) without waiting for it to come back */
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
    }

    function toTimeLimit(game: ArenaGame) {
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime + 0.5);
    }

    function gameOverMsgs(player: Player) {
        return player.client.msgsToSend.filter((m) => m.type === net.MsgType.GameOver).length;
    }

    test("Only the deathmatch modes have an overtime, with a gas of about 60 seconds", () => {
        for (const mode of ["dm", "tdm"] as const) {
            expect(getArenaRules(mode).overtime?.gasStages).toBe(DEATHMATCH_OVERTIME_GAS);
        }
        for (const mode of ["1v1", "2v2", "3v3", "1v1v1"] as const) {
            expect(getArenaRules(mode).overtime).toBeUndefined();
        }
        const total = DEATHMATCH_OVERTIME_GAS.reduce((sum, stage) => sum + stage.duration, 0);
        expect(total).toBe(60);
        expect(DEATHMATCH_OVERTIME_GAS.at(-1)!.rad).toBe(0);
    });

    test("Kills victory: a tie at the top asks for the overtime of the tied teams, then only surviving counts", () => {
        const rule = killsVictory(15, 480, true);
        expect(rule({ aliveTeams: [], kills: [5, 5, 2], elapsed: 480 })).toEqual({ overtime: [0, 1] });
        expect(rule({ aliveTeams: [], kills: [0, 0], elapsed: 480 })).toEqual({ overtime: [0, 1] });
        // no tie, or not the time yet: as before
        expect(rule({ aliveTeams: [], kills: [4, 6, 2], elapsed: 480 })).toBe(1);
        expect(rule({ aliveTeams: [], kills: [5, 5], elapsed: 479 })).toBeUndefined();
        // in the overtime the kills decide nothing, the last team alive wins
        const view = { kills: [1, 99, 2], elapsed: 500, overtime: [0, 2] };
        expect(rule({ ...view, aliveTeams: [0, 2] })).toBeUndefined();
        expect(rule({ ...view, aliveTeams: [2] })).toBe(2);
        expect(rule({ ...view, aliveTeams: [] })).toBe(-1);
    });

    test("A tie when the time is up starts the overtime instead of ending the round", () => {
        const { game, results, joined } = start("dm");
        toTimeLimit(game);

        expect(game.overtime).toBe(true);
        expect(game.over).toBe(false);
        expect(results).toEqual([]);
        // 0 - 0: everybody is tied and stays, alive, with the loadout
        expect(game.roundView().overtime).toEqual([0, 1, 2, 3]);
        for (const player of joined) {
            expect(player.dead).toBe(false);
            expect(player.health).toBe(GameConfig.player.health);
            expect(player.weapons[0].type).toBe("ak47");
        }
    });

    test("Only the tied players stay: the others leave the round and watch it, without the end screen", () => {
        const { game, results, joined } = start("dm");
        const [a, b, c, d] = joined;
        // a and b are tied on top, c and d are behind
        a.kills = 2;
        b.kills = 2;
        c.kills = 1;
        toTimeLimit(game);

        expect(game.overtime).toBe(true);
        expect(game.roundView().overtime).toEqual([0, 1]);
        expect(a.dead).toBe(false);
        expect(b.dead).toBe(false);
        expect(game.over).toBe(false);
        expect(results).toEqual([]);

        // c and d are out for good, nobody sends them to the game over screen
        for (const out of [c, d]) {
            expect(out.dead).toBe(true);
            expect(game.playerBarn.livingPlayers).not.toContain(out);
            game.step(DELAY + 5);
            expect(out.dead).toBe(true);
            expect(out.sentGameOverMsg).toBe(false);
            expect(gameOverMsgs(out)).toBe(0);
            // ...and they follow one of the two that still fight
            expect([a, b]).toContain(out.client.spectating);
        }
        expect(game.over).toBe(false);
    });

    test("The tied that were waiting to come back return once, with full health and the loadout", () => {
        const { game, joined } = start("dm");
        const [a, b] = joined;
        // everybody is tied on 0 - 0. a dies (no kill for anybody) a moment before the time is up
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime - 1);
        a.damage({ amount: 999, damageType: GameConfig.DamageType.Gas, dir: v2.randomUnit() });
        game.step(0.2);
        expect(a.dead).toBe(true);
        // b is alive but hurt and out of ammo
        b.health = 7;
        b.weapons[0].ammo = 0;
        game.step(1);

        expect(game.overtime).toBe(true);
        expect(game.roundView().overtime).toEqual([0, 1, 2, 3]);
        expect(a.dead).toBe(false);
        expect(a.health).toBe(GameConfig.player.health);
        expect(a.weapons[0].type).toBe("ak47");
        expect(b.health).toBe(GameConfig.player.health);
        expect(b.weapons[0].ammo).toBeGreaterThan(0);
        // the pending respawn is gone: it does not come back a second time
        game.step(DELAY + 1);
        expect(game.playerBarn.livingPlayers.filter((p) => p === a).length).toBe(1);
    });

    test("A waiting player that is not tied does not come back", () => {
        const { game, joined } = start("dm");
        const [a, b, c, d] = joined;
        a.kills = 1;
        b.kills = 1;
        // c dies right before the end of the time, with the respawn pending
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime - 1);
        c.damage({ amount: 999, damageType: GameConfig.DamageType.Gas, dir: v2.randomUnit() });
        game.step(0.2);
        expect(c.dead).toBe(true);
        game.step(1);

        expect(game.roundView().overtime).toEqual([0, 1]);
        game.step(DELAY + 3);
        expect(c.dead).toBe(true);
        expect(d.dead).toBe(true);
        expect(game.playerBarn.livingPlayers).not.toContain(c);
        expect(gameOverMsgs(c)).toBe(0);
    });

    test("Nobody respawns in the overtime", () => {
        const { game, joined } = start("dm");
        const [a, b] = joined;
        toTimeLimit(game);
        expect(game.overtime).toBe(true);

        slay(b, a);
        game.step(DELAY + spawnProtection + 5);
        expect(b.dead).toBe(true);
        expect(game.playerBarn.livingPlayers).not.toContain(b);
        expect(b.sentGameOverMsg).toBe(false);
        // c and d still fight
        expect(game.over).toBe(false);
    });

    test("The gas starts closing with the overtime, the map has none before it", () => {
        const { game, joined } = start("dm");
        game.step(60);
        expect(game.gas.mode).toBe(GasMode.Inactive);
        toTimeLimit(game);

        // the first stage only shows the next circle
        const first = DEATHMATCH_OVERTIME_GAS[0];
        expect(game.gas.mode).toBe(GasMode.Waiting);
        expect(game.gas.damage).toBe(first.damage);
        expect(game.gas.radNew).toBeCloseTo(first.rad * game.gas.mapSize);
        const wide = game.gas.currentRad;

        game.step(first.duration + 5);
        expect(game.gas.mode).toBe(GasMode.Moving);
        expect(game.gas.currentRad).toBeLessThan(wide);

        // the gas goes on to the last circle (the players are kept alive so the round goes on)
        const circle = DEATHMATCH_OVERTIME_GAS[2].rad * game.gas.mapSize;
        for (let i = 0; i < 9; i++) {
            game.step(5);
            for (const player of joined) player.health = GameConfig.player.health;
        }
        expect(game.over).toBe(false);
        expect(game.gas.currentRad).toBeLessThanOrEqual(circle + 0.01);
    });

    test("The last player alive wins, the kills of the overtime do not decide", () => {
        const { game, results, joined } = start("dm");
        const [a, b, c, d] = joined;
        toTimeLimit(game);
        expect(game.overtime).toBe(true);

        slay(a, d);
        slay(b, d);
        expect(game.over).toBe(false);
        slay(c, d);
        expect(game.over).toBe(true);
        expect(results).toEqual([3]);
    });

    test("The kills of the overtime do not decide: the last one alive wins even with fewer kills", () => {
        const { game, results, joined } = start("dm");
        const [a, b, c, d] = joined;
        a.kills = 5;
        b.kills = 5;
        toTimeLimit(game);
        expect(game.roundView().overtime).toEqual([0, 1]);

        // b gets ahead on kills, a stays alive
        b.kills = 9;
        slay(b, c);
        expect(d.dead).toBe(true);
        expect(game.over).toBe(true);
        expect(game.roundView().kills[1]).toBeGreaterThan(game.roundView().kills[0]);
        expect(results).toEqual([0]);
    });

    test("Team Deathmatch: both tied teams fight, the last team alive wins", () => {
        const { game, results, joined } = start("tdm");
        const [a1, a2, a3, b1, b2, b3] = joined;
        toTimeLimit(game);

        expect(game.roundView().overtime).toEqual([0, 1]);
        for (const player of joined) expect(player.dead).toBe(false);

        slay(b1, a1);
        slay(b2, a1);
        expect(game.over).toBe(false);
        slay(b3, a2);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
        expect(a3.dead).toBe(false);
    });

    test("Team Deathmatch: a team ahead on kills at the time wins the usual way", () => {
        const { game, results, joined } = start("tdm");
        const [a1, , , b1] = joined;
        slay(b1, a1);
        game.step(DELAY + spawnProtection);
        toTimeLimit(game);
        expect(game.overtime).toBe(false);
        expect(results).toEqual([0]);
    });

    test("Dying together in the overtime is a draw", () => {
        const { game, results, joined } = start("dm");
        const [a, b, c, d] = joined;
        // c and d have the fewest kills and leave the overtime
        a.kills = 2;
        b.kills = 2;
        toTimeLimit(game);
        expect(game.roundView().overtime).toEqual([0, 1]);
        expect(c.dead && d.dead).toBe(true);

        // the circle covers everybody and both are about to die in the same tick of the gas
        game.gas.currentRad = 0;
        a.health = 1;
        b.health = 1;
        game.step(GameConfig.gas.damageTickRate + 0.5);
        expect(a.dead).toBe(true);
        expect(b.dead).toBe(true);
        expect(game.over).toBe(true);
        expect(results).toEqual([-1]);
    });

    test("A rule without an overtime setting keeps the draw", () => {
        const rules: ArenaRules = { ...getArenaRules("dm"), overtime: undefined };
        const { game, results } = start("dm", rules);
        toTimeLimit(game);
        expect(game.overtime).toBe(false);
        expect(game.over).toBe(true);
        expect(results).toEqual([-1]);
    });

    test("Old modes never start an overtime", () => {
        const { game, players, results } = createArena("1v1");
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        kill(b, a);
        expect(game.overtime).toBe(false);
        expect(results).toEqual([0]);
    });
});

describe("Gungame", () => {
    const rules = getArenaRules("gungame");
    const { respawn, spawnProtection } = rules;
    const DELAY = respawn.type === "timed" ? respawn.delay : 0;
    /** time for a victim to come back and lose the protection of the spawn */
    const BACK = DELAY + spawnProtection + 0.3;
    const LAST = GUNGAME_WEAPONS.length;

    function start() {
        const arena = createArena("gungame");
        const joined = joinAll(arena.game, arena.players);
        arena.game.step(ARENA_ROUND_COUNTDOWN + 0.1);
        expect(arena.game.started).toBe(true);
        return { ...arena, joined };
    }

    /** kills a player with a weapon (a gun by default) and waits for it to come back, if the round goes on */
    function slay(victim: Player, killer: Player, weapon = "ak47") {
        for (let i = 0; i < 200 && !victim.dead; i++) {
            victim.damage({
                amount: 999,
                damageType: GameConfig.DamageType.Player,
                gameSourceType: weapon,
                dir: v2.randomUnit(),
                source: killer,
            });
            victim.game.step(0.1);
        }
        expect(victim.dead).toBe(true);
        victim.game.step(BACK);
    }

    /** the killer makes `kills` kills against the victim with guns */
    function climb(killer: Player, victim: Player, kills: number) {
        for (let i = 0; i < kills; i++) slay(victim, killer);
    }

    test("The mode is declared with the decided rules", () => {
        expect(GUNGAME_WEAPONS.length).toBe(12);
        expect(new Set(GUNGAME_WEAPONS).size).toBe(12);
        // the last weapon is a melee one, the others are guns
        expect(GameObjectDefs.typeToDef(GUNGAME_WEAPONS[11]).type).toBe("melee");
        for (const type of GUNGAME_WEAPONS.slice(0, 11)) {
            expect(GameObjectDefs.typeToDef(type).type).toBe("gun");
        }
        expect(rules.teamSize).toBe(1);
        expect(rules.teamCount).toBe(4);
        expect(rules.gas).toBe(false);
        expect(rules.roundsToWin).toBe(1);
        expect(rules.respawn).toEqual({ type: "timed", delay: 3 });
        expect(rules.spawnProtection).toBe(2);
        expect(rules.timeLimit).toBe(8 * 60);
        expect(rules.killsToWin).toBeUndefined();
        expect(rules.noLoot).toBe(true);
        expect(rules.overtime?.gasStages).toBe(DEATHMATCH_OVERTIME_GAS);
        expect(rules.levels?.weapons).toBe(GUNGAME_WEAPONS);
        expect(rules.levels?.meleeDeathPenalty).toBe(1);
        // the other modes have no levels
        for (const mode of ["1v1", "dm", "tdm"] as const) {
            expect(getArenaRules(mode).levels).toBeUndefined();
            expect(getArenaRules(mode).noLoot).toBeUndefined();
        }
        expect(arenaStartProblem("gungame", [1, 0, 0, 0])).toBeDefined();
        expect(arenaStartProblem("gungame", [1, 1, 0, 0])).toBeUndefined();
        expect(arenaStartProblem("gungame", [1, 1, 1, 1])).toBeUndefined();
    });

    test("Everybody starts at level 1 with the first weapon and the same gear", () => {
        const { game, joined } = start();
        for (const player of joined) {
            expect(game.levelOf(player)).toBe(0);
            expect(player.weapons[0].type).toBe(GUNGAME_WEAPONS[0]);
            expect(player.weapons[1].type).toBe("");
            expect(player.weapons[2].type).toBe("fists");
            expect(player.curWeapIdx).toBe(GameConfig.WeaponSlot.Primary);
            expect(player.helmet).toBe(GUNGAME_GEAR.helmet);
            expect(player.chest).toBe(GUNGAME_GEAR.chest);
            expect(player.backpack).toBe(GUNGAME_GEAR.backpack);
            expect(player.invManager.get("bandage")).toBe(10);
            expect(player.invManager.get("healthkit")).toBe(1);
        }
    });

    test("A kill raises the level and swaps the weapon on the spot, loaded and with ammo", () => {
        const { game, joined } = start();
        const [a, b] = joined;
        a.weapons[0].ammo = 0;
        a.invManager.set("762mm", 0);

        slay(b, a);
        expect(game.levelOf(a)).toBe(1);
        expect(a.weapons[0].type).toBe(GUNGAME_WEAPONS[1]);
        expect(a.weapons[0].ammo).toBe((GameObjectDefs.typeToDef("ak47") as GunDef).maxClip);
        expect(a.invManager.get("762mm")).toBeGreaterThan(0);
        expect(a.curWeapIdx).toBe(GameConfig.WeaponSlot.Primary);
        expect(game.roundView().levels).toEqual([1, 0, 0, 0]);

        // the swap does not wait for anybody to come back: check it right at the kill
        const c = joined[2];
        c.protectionTicker = 0;
        c.damage({
            amount: 999,
            damageType: GameConfig.DamageType.Player,
            gameSourceType: "ak47",
            dir: v2.randomUnit(),
            source: a,
        });
        game.step(0.2);
        expect(c.dead).toBe(true);
        expect(a.weapons[0].type).toBe(GUNGAME_WEAPONS[2]);
        expect(game.levelOf(a)).toBe(2);
        // the rest of the gear stays: the swap does not heal
        a.invManager.set("bandage", 3);
        slay(b, a);
        expect(a.invManager.get("bandage")).toBe(3);
    });

    test("Dying does not lower the level, the dead come back with the weapon of their level", () => {
        const { game, joined } = start();
        const [a, b] = joined;
        climb(b, a, 2);
        expect(game.levelOf(b)).toBe(2);

        slay(b, a);
        expect(game.levelOf(b)).toBe(2);
        expect(b.dead).toBe(false);
        expect(b.weapons[0].type).toBe(GUNGAME_WEAPONS[2]);
        expect(b.weapons[0].ammo).toBeGreaterThan(0);
    });

    test("Dying to a melee weapon lowers the level by one, never below the first", () => {
        const { game, joined } = start();
        const [a, b] = joined;
        climb(a, b, 3);
        expect(game.levelOf(a)).toBe(3);

        slay(a, b, "fists");
        expect(game.levelOf(a)).toBe(2);
        expect(a.weapons[0].type).toBe(GUNGAME_WEAPONS[2]);
        // the one that killed with the fists climbs as for any kill
        expect(game.levelOf(b)).toBe(1);

        // a player at the first level stays there
        slay(b, a, "fists");
        slay(b, a, "fists");
        expect(game.levelOf(b)).toBe(0);
        slay(b, a, "fists");
        expect(game.levelOf(b)).toBe(0);
    });

    test("The kill with the knife on the last level wins", () => {
        const { game, results, joined } = start();
        const [a, b] = joined;
        climb(a, b, LAST - 1);
        expect(game.levelOf(a)).toBe(LAST - 1);
        expect(game.over).toBe(false);

        // on the knife: only the melee weapon, in hand
        expect(a.weapons[0].type).toBe("");
        expect(a.weapons[2].type).toBe(GUNGAME_WEAPONS[LAST - 1]);
        expect(a.curWeapIdx).toBe(GameConfig.WeaponSlot.Melee);

        slay(b, a, GUNGAME_WEAPONS[LAST - 1]);
        expect(game.over).toBe(true);
        expect(results).toEqual([0]);
    });

    test("Dying to a melee weapon on the knife level goes back to the last gun", () => {
        const { game, joined } = start();
        const [a, b] = joined;
        climb(a, b, LAST - 1);
        slay(a, b, "bowie");
        expect(game.levelOf(a)).toBe(LAST - 2);
        expect(a.weapons[0].type).toBe(GUNGAME_WEAPONS[LAST - 2]);
        expect(game.over).toBe(false);
    });

    test("Levels victory: the last weapon, the time, the highest level and the tie", () => {
        const rule = levelsVictory(12, 480, true);
        expect(rule({ aliveTeams: [], kills: [], levels: [11, 3], elapsed: 100 })).toBeUndefined();
        expect(rule({ aliveTeams: [], kills: [], levels: [3, 12], elapsed: 100 })).toBe(1);
        expect(rule({ aliveTeams: [], kills: [], levels: [4, 6, 2], elapsed: 480 })).toBe(1);
        expect(rule({ aliveTeams: [], kills: [], levels: [5, 5, 2], elapsed: 480 })).toEqual({ overtime: [0, 1] });
        expect(rule({ aliveTeams: [], kills: [], levels: [0, 0], elapsed: 479 })).toBeUndefined();
        expect(levelsVictory(12, 480)({ aliveTeams: [], kills: [], levels: [5, 5], elapsed: 480 })).toBe(-1);
    });

    test("When the time is up the highest level wins", () => {
        const { game, results, joined } = start();
        const [a, b] = joined;
        climb(b, a, 2);
        climb(a, b, 1);
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime + 1);
        expect(game.over).toBe(true);
        expect(results).toEqual([1]);
    });

    test("A tie at the top when the time is up goes to the overtime of the tied players", () => {
        const { game, results, joined } = start();
        const [a, b, c] = joined;
        climb(a, c, 2);
        climb(b, c, 2);
        game.step(DEATHMATCH_TIME_LIMIT - game.startedTime + 1);

        expect(game.overtime).toBe(true);
        expect(game.over).toBe(false);
        expect(results).toEqual([]);
        expect(game.roundView().overtime).toEqual([0, 1]);
        // the tied come back with the weapon of their level, the others watch
        expect(a.weapons[0].type).toBe(GUNGAME_WEAPONS[2]);
        expect(c.dead).toBe(true);

        // the overtime is decided by surviving, the levels stay as they are
        slay(a, b);
        expect(game.over).toBe(true);
        expect(results).toEqual([1]);
        expect(game.levelOf(b)).toBe(2);
    });

    test("There is no loot: the dead drop nothing and nothing can be picked up from the ground", () => {
        const { game, joined } = start();
        const [a, b] = joined;
        const before = game.lootBarn.loots.length;

        slay(b, a);
        game.step(1);
        expect(game.lootBarn.loots.length).toBe(before);

        // a gun, a knife and healing lying next to the player
        for (const type of ["awc", "bayonet", "healthkit", "chest03"]) {
            game.lootBarn.addLoot(type, a.pos, 0, 1, { noSideAmmo: true });
            const loot = game.lootBarn.loots.at(-1)!;
            const gear = [a.weapons[0].type, a.weapons[2].type, a.invManager.get("healthkit"), a.chest];
            a.pickupTicker = 0;
            a.pickupLoot(loot);
            expect([a.weapons[0].type, a.weapons[2].type, a.invManager.get("healthkit"), a.chest]).toEqual(gear);
            expect(loot.destroyed).toBe(false);
        }

        // the own weapon cannot be dropped either
        const drop = new net.DropItemMsg();
        drop.item = a.weapons[0].type;
        drop.weapIdx = GameConfig.WeaponSlot.Primary;
        a.dropItem(drop);
        expect(a.weapons[0].type).toBe(GUNGAME_WEAPONS[1]);
    });

    test("The other modes still drop loot and allow pickups", () => {
        const { game, players } = createArena("dm");
        const [a, b] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.1);
        expect(game.allowsLoot()).toBe(true);
        const before = game.lootBarn.loots.length;
        for (let i = 0; i < 200 && !b.dead; i++) {
            b.damage({ amount: 999, damageType: GameConfig.DamageType.Player, dir: v2.randomUnit(), source: a });
            game.step(0.1);
        }
        expect(b.dead).toBe(true);
        expect(game.lootBarn.loots.length).toBeGreaterThan(before);
    });
});

describe("Arena hand-made maps", () => {
    const MAP: MapDefKey = "rua_sem_saida";
    const spawns = (game: ArenaGame, team?: number) => {
        return ArenaMaps[MAP]!.spawns
            .filter((s) => team === undefined || s.team === team)
            .map((s) => v2.add(game.map.center, s.pos));
    };
    const near = (points: Array<{ x: number; y: number }>, pos: { x: number; y: number }) => {
        return points.some((p) => v2.distance(p, pos) <= SPAWN_SEARCH_RADIUS);
    };

    test("The mode picks the map it accepts and falls back to the first one", () => {
        expect(createArena("dm", [], MAP).game.mapName).toBe(MAP);
        expect(createArena("dm").game.mapName).toBe("arena");
        // the classic 1v1 only accepts the arena
        expect(createArena("1v1", [], MAP).game.mapName).toBe("arena");
    });

    test("Team Deathmatch starts every team on its own spawn points", () => {
        const { game, players } = createArena("tdm", [], MAP);
        const joined = joinAll(game, players);
        joined.forEach((p, i) => {
            const team = players[i].team;
            expect(near(spawns(game, team), p.pos), `player ${i} of team ${team}`).toBe(true);
            expect(game.map.canPlayerSpawn(p.pos)).toBe(true);
        });
        // nobody on the same place
        for (let i = 0; i < joined.length; i++) {
            for (let j = i + 1; j < joined.length; j++) {
                expect(v2.distance(joined[i].pos, joined[j].pos)).toBeGreaterThan(2);
            }
        }
    });

    test("Deathmatch starts each player on a different spawn point, then they come back on a spawn point", () => {
        const { game, players } = createArena("dm", [], MAP);
        const joined = joinAll(game, players);
        const all = spawns(game);
        for (const p of joined) expect(near(all, p.pos)).toBe(true);
        const used = new Set(joined.map((p) => all.findIndex((s) => v2.distance(s, p.pos) <= SPAWN_SEARCH_RADIUS)));
        expect(used.size).toBe(joined.length);

        game.step(ARENA_ROUND_COUNTDOWN + 0.5);
        const [a, b] = joined;
        for (let i = 0; i < 6; i++) {
            kill(b, a);
            game.step(DEATHMATCH_RESPAWN_DELAY + 1);
            expect(b.dead).toBe(false);
            expect(near(all, b.pos)).toBe(true);
            expect(game.map.canPlayerSpawn(b.pos)).toBe(true);
            // the farthest point from the enemies that is free, at least the distance of any other free one
            for (const other of joined.filter((p) => p !== b && !p.dead)) {
                expect(v2.distance(b.pos, other.pos)).toBeGreaterThan(4);
            }
        }
    });

    test("The Patio Quadrado starts every team in its own corner, in the classic modes too", () => {
        for (const mode of ["1v1", "2v2", "1v1v1", "dm", "gungame"] as const) {
            const { game, players } = createArena(mode, [], "patio_quadrado");
            expect(game.mapName, mode).toBe("patio_quadrado");
            const joined = joinAll(game, players);
            joined.forEach((p, i) => {
                const own = ArenaMaps.patio_quadrado!.spawns
                    .filter((s) => s.team === players[i].team)
                    .map((s) => v2.add(game.map.center, s.pos));
                expect(near(own, p.pos), `${mode}, player ${i}`).toBe(true);
            });
            for (let i = 0; i < joined.length; i++) {
                for (let j = i + 1; j < joined.length; j++) {
                    expect(v2.distance(joined[i].pos, joined[j].pos), mode).toBeGreaterThan(2);
                }
            }
        }
        // the modes that did not ask for it keep the arena
        expect(createArena("tdm", [], "patio_quadrado").game.mapName).toBe("arena");
        expect(createArena("aug1v1", [], "patio_quadrado").game.mapName).toBe("arena");
    });

    test("The generated map keeps its way of starting: no spawn points", () => {
        expect(ArenaMaps.arena!.spawns).toEqual([]);
        const { game, players } = createArena("dm");
        const joined = joinAll(game, players);
        for (const p of joined) expect(game.map.canPlayerSpawn(p.pos)).toBe(true);
    });

    test("A player that is moved to its team spawn does not crowd its own new spot", () => {
        // the player joins on a random point and is then moved: when that point was within the
        // spawn distance of the team spawn, every try failed and the player started on a bad spot
        const { game, players } = createArena("dm");
        const [a] = joinAll(game, players);
        const arena = game as unknown as {
            _getTeamSpawnCenter(team: number): { x: number; y: number };
            _findTeamSpawn(player: Player, team: number): { x: number; y: number };
        };
        for (let i = 0; i < 100; i++) {
            v2.set(a.pos, arena._getTeamSpawnCenter(0));
            const pos = arena._findTeamSpawn(a, 0);
            expect(game.map.canPlayerSpawn(pos)).toBe(true);
        }
    });

    test("Every stair of the map takes a player down to the underground and back up", () => {
        const { game, players } = createArena("dm", [], MAP);
        const [a] = joinAll(game, players);
        game.step(ARENA_ROUND_COUNTDOWN + 0.5);

        const walk = (dir: { x: number; y: number }, seconds: number) => {
            a.touchMoveActive = true;
            a.touchMoveLen = 1;
            a.touchMoveDir = v2.copy(dir);
            for (let i = 0; i < seconds * 10; i++) game.step(0.1);
            a.touchMoveActive = false;
        };

        const stairs = game.map.structures.flatMap((s) => s.stairs);
        expect(stairs.length).toBeGreaterThan(0);
        for (const stair of stairs) {
            // a few steps up the stair, then the way down
            const length = Math.abs(stair.downDir.x) * (stair.collision.max.x - stair.collision.min.x)
                + Math.abs(stair.downDir.y) * (stair.collision.max.y - stair.collision.min.y);
            v2.set(a.pos, v2.sub(stair.center, v2.mul(stair.downDir, length / 2 + 2)));
            a.layer = 0;
            game.grid.updateObject(a);

            walk(stair.downDir, 2.5);
            expect(a.layer & 1, `down the stair at ${stair.center.x},${stair.center.y}`).toBe(1);
            walk(v2.mul(stair.downDir, -1), 2.5);
            expect(a.layer & 1, `up the stair at ${stair.center.x},${stair.center.y}`).toBe(0);
        }
    });
});
