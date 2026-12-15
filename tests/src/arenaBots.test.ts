import { describe, expect, test } from "vitest";
import { type ArenaBotLevel, BotSkills } from "../../client/src/arena/arenaBots.ts";
import { type ArenaRules, getArenaRules } from "../../client/src/arena/arenaRules.ts";
import {
    ARENA_ROUND_COUNTDOWN,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
} from "../../client/src/arena/arenaTypes.ts";
import { ArenaGame } from "../../client/src/arena/host/arenaGame.ts";
import type { Bot } from "../../client/src/arena/host/bots/botManager.ts";
import { sightBlocked } from "../../client/src/arena/host/bots/botPerception.ts";
import { Config } from "../../server/src/config.ts";
import type { Player } from "../../server/src/game/objects/player.ts";
import { GameConfig } from "../../shared/gameConfig.ts";
import { collider } from "../../shared/utils/collider.ts";
import { v2, type Vec2 } from "../../shared/utils/v2.ts";
import "./testHelpers.ts";

Config.logging.logDate = false;
Config.logging.debugLogs = false;
Config.logging.infoLogs = false;
// rounds with many players on a small map log "Failed to spawn player" when the spawn is crowded
Config.logging.warnLogs = false;

interface Slot {
    team: number;
    level?: ArenaBotLevel;
}

/** A started round where every slot is a bot (the ones that are not `awake` stand still) */
function createBotGame(rules: ArenaRules, slots: Slot[], awake: boolean[] = []) {
    const players: ArenaRoundPlayer[] = slots.map((s, i) => ({
        id: `bot-${i}`,
        name: `Bot ${i}`,
        joinToken: `token-${i}`,
        team: s.team,
        kit: "assault",
        bot: s.level ?? "normal",
    }));
    const results: ArenaRoundResult[] = [];
    const game = new ArenaGame("bots-test", rules, 1, players, (winner) => results.push(winner));
    const bots = game.bots.bots;
    bots.forEach((bot, i) => {
        if (awake[i] === false) game.bots.sleep(bot);
    });
    game.step(ARENA_ROUND_COUNTDOWN + 0.5);
    expect(game.started).toBe(true);
    return { game, bots, results };
}

/** A map without gas where two sides can be set up (the classic gas would move the bots) */
function duelRules(teamSize = 1, teamCount = 2): ArenaRules {
    // nothing ends the round: the tests look at what the bots do
    return { ...getArenaRules("1v1"), teamSize, teamCount, gas: false, victory: () => undefined };
}

/** Every player on a team of its own, with respawn, so the round goes on while the bots kill each other */
function ffaRules(teamCount: number): ArenaRules {
    return { ...getArenaRules("dm"), teamCount, victory: () => undefined };
}

function placeAt(player: Player, pos: Vec2) {
    v2.set(player.pos, pos);
    player.game.grid.updateObject(player);
    player.setDirty();
}

function blockedBy(player: Player, pos: Vec2, rad: number) {
    return player.game.map.obstacles.some((o) => {
        return !o.dead && o.collidable && collider.intersectCircle(o.collider, pos, rad) !== null;
    });
}

/** Two free points `min` to `max` apart with an obstacle in the way of the straight line */
function pointsAroundAnObstacle(game: ArenaGame, min: number, max: number) {
    const nav = game.bots.nav;
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 4000; i++) {
        const a = nav.randomFreePos(rand)!;
        const b = nav.randomFreePos(rand)!;
        const dist = v2.distance(a, b);
        if (dist >= min && dist <= max && !nav.lineClear(a, b) && nav.findPath(a, b)) return [a, b] as const;
    }
    throw new Error("no points found");
}

/** Two free points `dist` apart that see each other */
function pointsInSight(game: ArenaGame, dist: number) {
    const nav = game.bots.nav;
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 4000; i++) {
        const a = nav.randomFreePos(rand)!;
        const angle = rand() * Math.PI * 2;
        const b = v2.add(a, v2.mul(v2.create(Math.cos(angle), Math.sin(angle)), dist));
        if (nav.blockedAt(b) || sightBlocked(game, a, b) || nav.findPath(a, b) === undefined) continue;
        // far from the sides of the map, the gas of the round is off
        return [a, b] as const;
    }
    throw new Error("no points found");
}

function runFor(game: ArenaGame, seconds: number, each?: () => void) {
    const ticks = Math.round(seconds / 0.05);
    for (let i = 0; i < ticks && !game.over; i++) {
        game.update(0.05);
        each?.();
    }
}

describe("Bots", () => {
    test("A bot is a player without a client that counts in its team", () => {
        const { game, bots } = createBotGame(getArenaRules("2v2"), [
            { team: 0 },
            { team: 0 },
            { team: 1 },
            { team: 1 },
        ]);
        expect(game.playerBarn.players.length).toBe(4);
        expect(bots.map((b) => game.getArenaTeam(b.player))).toEqual([0, 0, 1, 1]);
        // the bots of a team share its group, like humans do
        expect(bots[0].player.groupId).toBe(bots[1].player.groupId);
        expect(bots[0].player.groupId).not.toBe(bots[2].player.groupId);
        // the kit of the lobby slot
        expect(bots[0].player.weapons[0].type).toBe("ak47");
        expect(bots[0].player.disconnected).toBe(false);
        // nothing is sent to a bot
        game.netSync();
        expect(bots[0].client.msgsToSend.length).toBe(0);
    });

    test("A bot walks to a point around the obstacles without crossing them", () => {
        // everybody on the same team: nobody to fight, the bot only walks
        const { game, bots } = createBotGame(duelRules(2, 1), [{ team: 0 }, { team: 0 }], [true, false]);
        const [walker, still] = bots;
        const [from, to] = pointsAroundAnObstacle(game, 25, 70);
        placeAt(walker.player, from);
        placeAt(still.player, from);
        walker.brain.patrolTo(to);

        let closest = Infinity;
        runFor(game, 30, () => {
            closest = Math.min(closest, v2.distance(walker.player.pos, to));
            // the player slides along an obstacle at worst, its center never gets inside
            expect(blockedBy(walker.player, walker.player.pos, 0.5)).toBe(false);
        });
        expect(closest).toBeLessThan(4);
    });

    test("The paths of the grid stay out of the obstacles", () => {
        const { game } = createBotGame(duelRules(2, 1), [{ team: 0 }, { team: 0 }]);
        const nav = game.bots.nav;
        let seed = 3;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        let paths = 0;
        for (let i = 0; i < 60; i++) {
            const a = nav.randomFreePos(rand)!;
            const b = nav.randomFreePos(rand)!;
            const path = nav.findPath(a, b);
            if (!path) continue;
            paths++;
            let at = a;
            for (const point of path) {
                for (let t = 0; t <= 1; t += 0.1) {
                    const p = v2.lerp(t, at, point);
                    expect(blockedBy(game.playerBarn.players[0], p, 0.5)).toBe(false);
                }
                at = point;
            }
        }
        expect(paths).toBeGreaterThan(40);
    });

    test("A bot sees an enemy, shoots it and kills it", () => {
        const { game, bots } = createBotGame(duelRules(), [{ team: 0, level: "hard" }, { team: 1 }], [true, false]);
        const [shooter, target] = bots;
        const [a, b] = pointsInSight(game, 18);
        placeAt(shooter.player, a);
        placeAt(target.player, b);

        const states = new Set<string>();
        runFor(game, 12, () => states.add(shooter.brain.state));
        expect(states.has("attack")).toBe(true);
        expect(target.player.dead || target.player.health < 60).toBe(true);
    });

    test("A bot does not see an enemy behind an obstacle", () => {
        const { game, bots } = createBotGame(duelRules(), [{ team: 0 }, { team: 1 }], [true, false]);
        const nav = game.bots.nav;
        let seed = 5;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        let found: readonly [Vec2, Vec2] | undefined;
        for (let i = 0; i < 4000 && !found; i++) {
            const a = nav.randomFreePos(rand)!;
            const b = nav.randomFreePos(rand)!;
            const dist = v2.distance(a, b);
            if (dist > 8 && dist < 24 && sightBlocked(game, a, b)) found = [a, b];
        }
        expect(found).toBeDefined();
        placeAt(bots[0].player, found![0]);
        placeAt(bots[1].player, found![1]);
        bots[0].brain.think(0.1);
        expect(bots[0].brain.target).toBeUndefined();

        // out in the open it does
        const [a, b] = pointsInSight(game, 15);
        placeAt(bots[0].player, a);
        placeAt(bots[1].player, b);
        bots[0].brain.think(0.1);
        expect(bots[0].brain.target).toBe(bots[1].player);
    });

    test("A bot with little health heals when nobody is around", () => {
        const { game, bots } = createBotGame(duelRules(2, 1), [{ team: 0 }, { team: 0 }], [true, false]);
        const bot = bots[0].player;
        bot.health = 30;
        expect(bot.invManager.has("bandage")).toBe(true);
        const states = new Set<string>();
        runFor(game, 10, () => states.add(bots[0].brain.state));
        expect(states.has("heal")).toBe(true);
        expect(bot.health).toBeGreaterThan(30);
    });

    test("A bot with little health runs away from an enemy", () => {
        const { game, bots } = createBotGame(duelRules(), [{ team: 0, level: "normal" }, { team: 1 }], [true, false]);
        const [runner, enemy] = bots;
        const [a, b] = pointsInSight(game, 12);
        placeAt(runner.player, a);
        placeAt(enemy.player, b);
        runner.player.health = 10;
        const start = v2.distance(a, b);

        const states = new Set<string>();
        runFor(game, 3, () => states.add(runner.brain.state));
        expect(states.has("flee")).toBe(true);
        expect(v2.distance(runner.player.pos, enemy.player.pos)).toBeGreaterThan(start + 4);
    });

    test("A bot that fights with its fists only walks up to the enemy and hits it", () => {
        const { game, bots } = createBotGame(duelRules(), [{ team: 0 }, { team: 1 }], [true, false]);
        const [fighter, target] = bots;
        fighter.profile.meleeOnly = true;
        const [a, b] = pointsInSight(game, 14);
        placeAt(fighter.player, a);
        placeAt(target.player, b);

        runFor(game, 15);
        expect(fighter.player.curWeapIdx).toBe(GameConfig.WeaponSlot.Melee);
        expect(target.player.dead || target.player.health < GameConfig.player.health).toBe(true);
    });

    test("The difficulty changes how far the aim is from the target", () => {
        const errorOf = (level: ArenaBotLevel) => {
            const { game, bots } = createBotGame(duelRules(), [{ team: 0, level }, { team: 1 }], [true, false]);
            const [shooter, target] = bots;
            const [a, b] = pointsInSight(game, 20);
            placeAt(shooter.player, a);
            placeAt(target.player, b);

            // the bot may have taken a step in the tick above: aim is measured from where it is now
            const from = shooter.player.pos;
            const to = target.player.pos;
            const ideal = Math.atan2(to.y - from.y, to.x - from.x);
            let sum = 0;
            let samples = 0;
            for (let i = 0; i < 400; i++) {
                const msg = shooter.brain.think(0.1);
                // the reaction time passes first, then the bot aims
                if (!msg.shootHold) continue;
                let diff = Math.atan2(msg.toMouseDir.y, msg.toMouseDir.x) - ideal;
                diff = Math.atan2(Math.sin(diff), Math.cos(diff));
                sum += diff * diff;
                samples++;
            }
            expect(samples).toBeGreaterThan(300);
            return Math.sqrt(sum / samples) * (180 / Math.PI);
        };

        const easy = errorOf("easy");
        const normal = errorOf("normal");
        const hard = errorOf("hard");
        expect(easy).toBeGreaterThan(normal);
        expect(normal).toBeGreaterThan(hard);
        // around the standard deviation of the level
        expect(easy).toBeGreaterThan(BotSkills.easy.aimErrorDeg * 0.6);
        expect(easy).toBeLessThan(BotSkills.easy.aimErrorDeg * 1.6);
        expect(hard).toBeLessThan(BotSkills.hard.aimErrorDeg * 1.6);
    });

    test("The reaction time delays the first shot", () => {
        const firstShot = (level: ArenaBotLevel) => {
            const { game, bots } = createBotGame(duelRules(), [{ team: 0, level }, { team: 1 }], [true, false]);
            const [shooter, target] = bots;
            const [a, b] = pointsInSight(game, 15);
            placeAt(shooter.player, a);
            placeAt(target.player, b);
            for (let i = 1; i < 40; i++) {
                if (shooter.brain.think(0.1).shootHold) return i * 0.1;
            }
            return Infinity;
        };
        expect(firstShot("easy")).toBeGreaterThan(firstShot("hard"));
    });

    test("A bot comes back in a deathmatch, with a new start", () => {
        const rules = { ...getArenaRules("dm"), victory: () => undefined };
        const { game, bots } = createBotGame(rules, [{ team: 0 }, { team: 1 }], [true, false]);
        // the protection of the start of the round
        game.step(2.5);
        const [bot, other] = bots;
        const same = bot.player;

        for (let i = 0; i < 4 && !same.dead; i++) {
            same.damage({
                amount: 999,
                damageType: GameConfig.DamageType.Player,
                dir: v2.randomUnit(),
                source: other.player,
            });
            game.step(0.1);
        }
        expect(same.dead).toBe(true);
        // the kill counts for the team of the killer
        expect(game.roundView().kills[1]).toBe(1);

        game.step(rules.respawn.type === "timed" ? rules.respawn.delay + 0.5 : 1);
        expect(same.dead).toBe(false);
        expect(bot.player).toBe(same);
        expect(same.health).toBe(GameConfig.player.health);

        // and it plays again
        const start = v2.copy(same.pos);
        runFor(game, 6);
        expect(v2.distance(start, same.pos)).toBeGreaterThan(2);
    });

    test("Bots play a gungame, changing guns with the level", () => {
        const { game, bots } = createBotGame(getArenaRules("gungame"), [{ team: 0, level: "hard" }, {
            team: 1,
            level: "hard",
        }]);
        // the protection of the start of the round
        game.step(2.5);
        const first = bots[0].player.weapons[0].type;
        runFor(game, 90);
        const kills = bots[0].player.kills + bots[1].player.kills;
        expect(kills).toBeGreaterThan(0);
        // the gun of the new level, not the one it started with, in at least one of them
        const guns = [bots[0].player.weapons[0].type, bots[1].player.weapons[0].type];
        expect(guns.some((g) => g !== first) || game.over).toBe(true);
    });

    test("The ones that run the bots can count, sleep, wake and remove them", () => {
        const { game, bots } = createBotGame(duelRules(4, 1), [
            { team: 0, level: "easy" },
            { team: 0, level: "hard" },
            { team: 0, level: "hard" },
            { team: 0, level: "hard" },
        ]);
        const manager = game.bots;
        expect(manager.count()).toBe(4);
        expect(manager.count("hard")).toBe(3);
        expect(manager.count("easy")).toBe(1);

        const [sleeper] = bots;
        manager.sleep(sleeper);
        const pos = v2.copy(sleeper.player.pos);
        runFor(game, 2);
        expect(v2.distance(pos, sleeper.player.pos)).toBeLessThan(0.5);
        manager.wake(sleeper);
        runFor(game, 3);
        expect(sleeper.asleep).toBe(false);

        const removed = bots[3];
        manager.remove(removed);
        expect(manager.count("hard")).toBe(2);
        expect(game.playerBarn.players.length).toBe(3);
        expect(manager.has(removed.player)).toBe(false);
    });

    test("Only some of the bots think in each tick", () => {
        const slots: Slot[] = [];
        for (let i = 0; i < 20; i++) slots.push({ team: i });
        const { game } = createBotGame(ffaRules(20), slots);
        game.bots.resetStats();
        runFor(game, 2);
        const ticks = game.bots.updates;
        // a bot thinks every 0.1 s, so about 20 bots * 10 thinks * 2 s over 40 ticks
        const perTick = game.bots.thinks / ticks;
        expect(perTick).toBeGreaterThan(3);
        expect(perTick).toBeLessThan(12);
    });

    test("Bots at 1, 5 and 20 fit the tick of the host", () => {
        const results: Record<number, { updateMs: number; botMs: number }> = {};
        for (const count of [0, 1, 5, 20]) {
            const slots: Slot[] = [];
            for (let i = 0; i < Math.max(count, 2); i++) slots.push({ team: i });
            const { game, bots } = createBotGame(
                ffaRules(slots.length),
                slots,
                slots.map((_, i) => count > 0 && i < count),
            );
            // a few seconds first: the paths and the first fights
            runFor(game, 5);
            game.bots.resetStats();

            const ticks = 400;
            const start = performance.now();
            for (let i = 0; i < ticks; i++) {
                if (game.over) break;
                game.update(0.01);
                if (i % 3 === 0) game.netSync();
            }
            const total = (performance.now() - start) / ticks;
            results[count] = { updateMs: total, botMs: game.bots.updateMs / Math.max(1, game.bots.updates) };
            expect(bots.length).toBe(slots.length);
        }
        console.log("bot tick (ms per game tick, 100 tps, netSync every 3rd tick):", JSON.stringify(results));
        // the budget of a tick is 10 ms
        expect(results[20].updateMs).toBeLessThan(10);
    });
});

// the tests above find their points on the map of the round, so the same bot class of test runs on the big one too
describe("Bots on a bigger map", () => {
    test("Bots of a 3v3 round go to the enemy and fight", () => {
        const { game, bots } = createBotGame(getArenaRules("3v3"), [
            { team: 0, level: "hard" },
            { team: 0, level: "hard" },
            { team: 0, level: "hard" },
            { team: 1, level: "hard" },
            { team: 1, level: "hard" },
            { team: 1, level: "hard" },
        ]);
        runFor(game, 60);
        const damaged = bots.some((b) => b.player.dead || b.player.health < GameConfig.player.health);
        expect(damaged).toBe(true);
    });
});
