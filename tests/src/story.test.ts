import { describe, expect, test } from "vitest";
import { ArenaMaps } from "../../client/src/arena/arenaMaps.ts";
import { getArenaRules } from "../../client/src/arena/arenaRules.ts";
import {
    ARENA_ROUND_COUNTDOWN,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
    arenaStartProblem,
    type StoryStatus,
} from "../../client/src/arena/arenaTypes.ts";
import { StoryGame, ZombiePlayer } from "../../client/src/arena/host/storyGame.ts";
import { Config } from "../../server/src/config.ts";
import { Client } from "../../server/src/game/client.ts";
import type { Player } from "../../server/src/game/objects/player.ts";
import { NoOpSocket } from "../../server/src/game/socket.ts";
import { type MapDefKey, MapDefs } from "../../shared/defs/mapDefs.ts";
import { GameConfig } from "../../shared/gameConfig.ts";
import * as net from "../../shared/net/net.ts";
import { coldet } from "../../shared/utils/coldet.ts";
import { collider } from "../../shared/utils/collider.ts";
import { mapHelpers } from "../../shared/utils/mapHelpers.ts";
import { v2 } from "../../shared/utils/v2.ts";
import "./testHelpers.ts";

Config.logging.logDate = false;
Config.logging.debugLogs = false;
Config.logging.infoLogs = false;

function createStory(count: number) {
    const players: ArenaRoundPlayer[] = [];
    for (let i = 0; i < count; i++) {
        players.push({ id: `p${i}`, joinToken: `token-${i}`, team: 0, kit: "assault" });
    }
    const results: ArenaRoundResult[] = [];
    const statuses: StoryStatus[] = [];
    const game = new StoryGame("story-test", 1, players, (winner) => results.push(winner));
    game.onStoryStatus = (status) => statuses.push(status);
    return { game, players, results, statuses };
}

function join(game: StoryGame, token: string, name: string): Player {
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

function start(game: StoryGame, players: ArenaRoundPlayer[]) {
    const joined = players.map((p) => join(game, p.joinToken, p.id));
    game.step(ARENA_ROUND_COUNTDOWN + 0.5);
    expect(game.started).toBe(true);
    return joined;
}

function teleport(player: Player, pos: ReturnType<typeof v2.create>) {
    v2.set(player.pos, pos);
    player.game.grid.updateObject(player);
}

/** keeps the zombies away from the test survivors */
function clearZombies(game: StoryGame) {
    for (const z of game.zombies) {
        if (!z.dead) teleport(z, v2.add(game.map.center, v2.create(-120, 110)));
        z.state = "idle";
        z.target = undefined;
    }
}

describe("Story mode", () => {
    test("Builds the mission: market, supply crates and roaming zombies", () => {
        const { game } = createStory(1);

        expect(game.map.buildings.some((b) => b.type === "warehouse_01")).toBe(true);
        expect(game.supplyCrates.length).toBe(4);
        expect(game.supplyCrates.every((c) => !c.dead)).toBe(true);

        const zombies = game.zombies.filter((z) => !z.dead);
        expect(zombies.length).toBeGreaterThan(10);
        for (const z of zombies) {
            expect(z).toBeInstanceOf(ZombiePlayer);
            expect(z.outfit).toBe("outfitZombie");
            expect(z.activeWeapon).toBe("fists");
            expect(v2.distance(z.pos, game.startPos)).toBeGreaterThan(40);
        }
    });

    test("Buildings don't overlap each other or block the street", () => {
        const { game } = createStory(1);
        const houses = game.map.buildings
            .filter((b) => /^(house|bank|warehouse|police|shack)_/.test(b.type))
            .map((b) => {
                const bound = mapHelpers.getBoundingCollider(b.type);
                return { type: b.type, aabb: collider.toAabb(collider.transform(bound, b.pos, b.rot, 1)) };
            });
        expect(houses.length).toBe(8);

        const c = game.map.center;
        const sideStreet = collider.createAabb(v2.create(c.x + 104, c.y - 68), v2.create(c.x + 120, c.y));
        for (const o of game.map.obstacles) {
            if (/^(tree|bush|stone)_/.test(o.type)) expect(coldet.test(o.collider, sideStreet), o.type).toBe(false);
        }
        const street = collider.createAabb(v2.create(c.x - 138, c.y - 8), v2.create(c.x + 126, c.y + 8));
        for (const [i, a] of houses.entries()) {
            expect(coldet.test(a.aabb, street), a.type).toBe(false);
            for (const b of houses.slice(i + 1)) {
                expect(coldet.test(a.aabb, b.aabb), `${a.type} / ${b.type}`).toBe(false);
            }
        }
    });

    test("The beach is wide enough for the grass outline to never touch the shore", () => {
        // when they get too close the client fails to cut the grass out of the beach
        // and the whole island renders as sand
        const { shoreVariation, grassVariation } = GameConfig.map;
        for (const name of Object.keys(ArenaMaps) as MapDefKey[]) {
            const { grassInset } = MapDefs[name].mapGen.map;
            // the inset points to the map center, on the corners only 1 / sqrt(2) of it counts
            expect(grassInset / Math.SQRT2, name).toBeGreaterThan(shoreVariation + grassVariation);
        }
    });

    test("Up to 4 survivors spawn together at the start, in the same group", () => {
        const { game, players } = createStory(4);
        const survivors = start(game, players);

        expect(new Set(survivors.map((s) => s.groupId)).size).toBe(1);
        for (const s of survivors) {
            expect(v2.distance(s.pos, game.startPos)).toBeLessThan(12);
            expect(s.weapons[0].type).toBe("ak47");
        }
        // zombies are not part of the squad
        expect(game.zombies.every((z) => z.groupId !== survivors[0].groupId)).toBe(true);
    });

    test("Zombies chase and hit a nearby survivor, but never each other", () => {
        const { game, players } = createStory(1);
        const [survivor] = start(game, players);
        clearZombies(game);

        const pos = v2.add(game.startPos, v2.create(14, 0));
        const zombie = game.spawnZombie(pos, false)!;
        const zombie2 = game.spawnZombie(v2.add(pos, v2.create(0, 3)), false)!;
        expect(zombie).toBeDefined();

        for (let i = 0; i < 60; i++) game.step(0.1);

        expect(zombie.state).toBe("chase");
        expect(v2.distance(zombie.pos, survivor.pos)).toBeLessThan(6);
        expect(survivor.health).toBeLessThan(100);
        expect(zombie2.health).toBe(70);
    });

    test("Full mission: reach the market, take the supplies, extract", () => {
        const { game, players, results, statuses } = createStory(2);
        const survivors = start(game, players);
        for (const s of survivors) s.debug.godMode = true;
        clearZombies(game);

        expect(game.status.step).toBe("reach");

        for (const s of survivors) teleport(s, v2.add(game.marketPos, v2.create(0, -24)));
        game.step(0.1);
        expect(game.status.step).toBe("collect");

        for (const crate of game.supplyCrates) {
            crate.kill({ damageType: GameConfig.DamageType.Player, dir: v2.create(1, 0), source: survivors[0] });
        }
        game.step(0.1);
        expect(game.status.supplies).toBe(4);
        expect(game.status.step).toBe("extract");
        // the horde came out
        expect(game.zombies.filter((z) => !z.dead && z.state === "chase").length).toBeGreaterThan(7);

        // only one survivor at the extraction point is not enough
        teleport(survivors[0], game.extractionPos);
        for (let i = 0; i < 80; i++) game.step(0.1);
        expect(results).toEqual([]);

        teleport(survivors[1], v2.add(game.extractionPos, v2.create(2, 0)));
        for (let i = 0; i < 80 && !results.length; i++) {
            teleport(survivors[0], game.extractionPos);
            teleport(survivors[1], v2.add(game.extractionPos, v2.create(2, 0)));
            game.step(0.1);
        }
        expect(results).toEqual([0]);
        expect(statuses.at(-1)?.objective).toBe("Mission complete");
    });

    test("The lobby starts with 1 to 4 players and offers no bots", () => {
        expect(arenaStartProblem("story", [0])).toBeDefined();
        for (const count of [1, 2, 3, 4]) expect(arenaStartProblem("story", [count])).toBeUndefined();

        const rules = getArenaRules("story");
        expect(rules.noBots).toBe(true);
        expect(rules.roundsToWin).toBe(1);
        expect(rules.maps).toEqual(["story"]);
    });

    test("Spectators follow the survivors, never a zombie", () => {
        const { game, players } = createStory(2);
        const ready: string[] = [];
        game.onSpectatorReady = (token) => ready.push(token);

        // the zombies are already on the map, but there is nobody to follow yet
        game.addSpectator("watcher");
        expect(ready).toEqual([]);

        const survivors = start(game, players);
        expect(ready).toEqual(["watcher"]);

        clearZombies(game);
        const client = survivors[0].client;
        expect(client.getSpectablePlayers().every((p) => survivors.includes(p))).toBe(true);

        // a watcher without a player, following a survivor killed by a zombie
        const watcher = new Client(game, new NoOpSocket<Client>(), null, "watcher");
        watcher.spectating = survivors[0];
        survivors[0].killedBy = game.zombies[0];
        survivors[0].dead = true;
        expect(watcher.getNewPlayerToSpectate()).toBe(survivors[1]);
    });

    test("Mission fails when every survivor dies", () => {
        const { game, players, results } = createStory(1);
        const [survivor] = start(game, players);
        clearZombies(game);

        survivor.damage({
            amount: 999,
            damageType: GameConfig.DamageType.Player,
            dir: v2.create(1, 0),
            source: game.zombies[0],
        });
        game.step(0.1);
        expect(survivor.dead).toBe(true);
        expect(results).toEqual([-1]);
    });
});
