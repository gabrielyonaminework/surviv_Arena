import { describe, expect, test, vi } from "vitest";
import { ArenaModeRules, getArenaRules, hasStartWindow, modeCapabilities } from "../../client/src/arena/arenaRules.ts";
import {
    ARENA_ROUND_COUNTDOWN,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
} from "../../client/src/arena/arenaTypes.ts";
import { augmentsOf } from "../../client/src/arena/augmentEffects.ts";
import {
    AUGMENT_OFFER_SIZE,
    AugmentDraft,
    type AugmentRoomOption,
    AugmentValues,
} from "../../client/src/arena/augments.ts";
import type { AugmentEvent } from "../../client/src/arena/augments.ts";
import { StoryGame, type ZombiePlayer } from "../../client/src/arena/host/storyGame.ts";
import { Config } from "../../server/src/config.ts";
import { Client } from "../../server/src/game/client.ts";
import type { Player } from "../../server/src/game/objects/player.ts";
import { NoOpSocket } from "../../server/src/game/socket.ts";
import { GameConfig } from "../../shared/gameConfig.ts";
import * as net from "../../shared/net/net.ts";
import { v2 } from "../../shared/utils/v2.ts";
import "./testHelpers.ts";

Config.logging.logDate = false;
Config.logging.debugLogs = false;
Config.logging.infoLogs = false;

function seeded(seed: number) {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
    };
}

function createStory(augments: string[][] = [], option: AugmentRoomOption = "normal") {
    const players: ArenaRoundPlayer[] = augments.map((picked, i) => ({
        id: `p${i}`,
        joinToken: `token-${i}`,
        team: 0,
        kit: "assault",
        augments: picked,
    }));
    const results: ArenaRoundResult[] = [];
    const game = new StoryGame("story-aug", 1, players, (winner) => results.push(winner), option);
    const events: AugmentEvent[] = [];
    game.onAugmentEvent = (event) => events.push(event);
    return { game, players, results, events };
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

function startedStory(augments: string[][], option: AugmentRoomOption = "normal") {
    const story = createStory(augments, option);
    const joined = story.players.map((p) => join(story.game, p.joinToken, p.id));
    story.game.step(ARENA_ROUND_COUNTDOWN + 0.5);
    expect(story.game.started).toBe(true);
    // the street is left to the test: the zombies of the start wait far away and quiet
    for (const z of story.game.zombies) {
        v2.set(z.pos, v2.add(story.game.map.center, v2.create(-120, 110)));
        z.state = "idle";
        z.target = undefined;
    }
    return { ...story, joined };
}

function teleport(player: Player, pos: ReturnType<typeof v2.create>) {
    v2.set(player.pos, pos);
    player.game.grid.updateObject(player);
}

/** a zombie standing still near the survivor, hurt only by what the test does */
function zombieNear(game: StoryGame, survivor: Player, offset = v2.create(6, 0)) {
    const zombie = game.spawnZombie(v2.add(survivor.pos, offset), false)!;
    zombie.health = 100;
    zombie.speedMult = 0.7;
    return zombie;
}

function hit(target: Player, source: Player, amount: number, extra: Partial<Parameters<Player["damage"]>[0]> = {}) {
    const before = target.damageTaken;
    target.damage({
        amount,
        damageType: GameConfig.DamageType.Player,
        dir: v2.create(1, 0),
        source,
        ...extra,
    });
    return target.damageTaken - before;
}

describe("Story with augments: rules", () => {
    test("One choice at the start and one for each checkpoint, with no clock and no window", () => {
        const rules = getArenaRules("story", "normal");
        expect(rules.augments?.triggers).toEqual([{ on: "start", picks: 1 }, { on: "checkpoint", picks: 1 }]);
        expect(rules.augments?.maxPicks).toBe(3);
        expect(rules.augments?.pickSeconds).toBeUndefined();
        expect(rules.augments?.chooseSeconds).toBeUndefined();
        expect(rules.augments?.teamSees).toBe(true);
        // the first choice is given inside the round, there is no window before it
        expect(hasStartWindow(rules)).toBe(false);
        expect(rules.intermission).toBeUndefined();
        expect(getArenaRules("story").augments).toBeUndefined();
        expect(modeCapabilities(ArenaModeRules.story)).toContain("pve");
    });

    test("Bloodlust, Blast Ward and Adrenaline Rush are left out, Fleet Foot and Regeneration capped at 2", () => {
        const { pool, limits } = getArenaRules("story", "normal").augments!;
        for (const id of ["bloodlust", "blast_ward", "adrenaline"] as const) expect(pool).not.toContain(id);
        for (const id of ["tough", "vampirism", "frostbite", "burn", "death_blast", "second_wind"] as const) {
            expect(pool).toContain(id);
        }
        expect(pool).not.toContain("gun_damage");
        expect(limits).toEqual({ fleet: 2, regen: 2 });
        // the chaos brings back the ones left out for balance
        expect(getArenaRules("story", "chaos").augments!.pool).toContain("bloodlust");
    });

    test("The checkpoint trigger gives each player one choice with no time limit, up to 3 in the mission", () => {
        const draft = new AugmentDraft(seeded(4), () => 0);
        draft.configure(getArenaRules("story", "normal").augments);
        const squad = ["p0", "p1", "p2"].map((id) => ({ id, team: 0 }));

        // the choice of the start, then the two checkpoints
        draft.offer(["p0", "p1", "p2"]);
        for (const id of ["p0", "p1", "p2"]) expect(draft.pick(id, draft.view(id).offer![0])).toBe(true);
        expect(draft.event({ on: "checkpoint" }, squad).sort()).toEqual(["p0", "p1", "p2"]);
        for (const { id } of squad) {
            expect(draft.view(id).offer?.length).toBe(AUGMENT_OFFER_SIZE);
            expect(draft.view(id).seconds).toBeUndefined();
        }
        // it stays open as long as it takes, a player that waits keeps it
        expect(draft.expire()).toEqual([]);
        for (const { id } of squad) draft.pick(id, draft.view(id).offer![0]);
        expect(draft.event({ on: "checkpoint" }, squad).length).toBe(3);
        for (const { id } of squad) draft.pick(id, draft.view(id).offer![0]);
        // the third checkpoint is past the 3 choices of the mission
        expect(draft.event({ on: "checkpoint" }, squad).length).toBe(0);
        expect(draft.pickedBy("p1").length).toBe(3);
    });

    test("A checkpoint does nothing in a mode without that trigger", () => {
        const draft = new AugmentDraft(seeded(4), () => 0);
        draft.configure(getArenaRules("dm", "normal").augments);
        expect(draft.event({ on: "checkpoint" }, [{ id: "p0", team: 0 }])).toEqual([]);
    });
});

describe("Story with augments: the mission", () => {
    test("The survivors start with the augments they picked, the others have none", () => {
        const { joined: [a, b] } = startedStory([["tough", "fleet"], []]);
        expect(augmentsOf(a)).toEqual(["tough", "fleet"]);
        expect(augmentsOf(b)).toEqual([]);
    });

    test("Each step of the mission is a checkpoint, and the room without augments reports nothing", () => {
        const { game, joined: [a], events } = startedStory([[]]);
        expect(game.status.step).toBe("reach");
        teleport(a, game.marketPos);
        game.step(0.2);
        expect(game.status.step).toBe("collect");
        expect(events).toEqual([{ on: "checkpoint" }]);

        for (const crate of game.supplyCrates) crate.dead = true;
        game.step(0.2);
        expect(game.status.step).toBe("extract");
        expect(events).toEqual([{ on: "checkpoint" }, { on: "checkpoint" }]);
        // nothing more while the squad holds the yard
        game.step(1);
        expect(events.length).toBe(2);

        const off = startedStory([[]], "off");
        expect(off.game.rules.augments).toBeUndefined();
        teleport(off.joined[0], off.game.marketPos);
        off.game.step(0.2);
        expect(off.game.status.step).toBe("collect");
        expect(off.events).toEqual([]);
    });

    test("A new augment in the middle of the mission works at once and keeps the others", () => {
        const { game, joined: [a] } = startedStory([["tough"]]);
        game.setAugments("p0", ["tough", "fleet"]);
        expect(augmentsOf(a)).toEqual(["tough", "fleet"]);
    });
});

describe("Story with augments: the effects against zombies", () => {
    test("Every zombie is a target of the augments, only in a room with them", () => {
        const { game, joined: [a] } = startedStory([["vampirism"]]);
        const zombie = zombieNear(game, a);
        // the damage of the zombie is wrapped, its own damage still reaches it
        const taken = hit(zombie, a, 10);
        expect(taken).toBeGreaterThan(0);
        expect(zombie.state).toBe("chase");
    });

    test("Rifle Training raises the damage to a zombie", () => {
        vi.spyOn(Math, "random").mockReturnValue(0.99);
        const { game, joined: [a, b] } = startedStory([["rifle_damage", "rifle_damage"], []]);
        const z1 = zombieNear(game, a);
        const z2 = zombieNear(game, b, v2.create(-6, 0));
        const boosted = hit(z1, a, 10, { gameSourceType: "ak47" });
        const plain = hit(z2, b, 10, { gameSourceType: "ak47" });
        expect(boosted / plain).toBeCloseTo(1 + 2 * AugmentValues.rifle_damage.bonus, 5);
        vi.restoreAllMocks();
    });

    test("Vampirism heals with the damage dealt to a zombie", () => {
        const { game, joined: [a] } = startedStory([["vampirism", "vampirism"]]);
        const zombie = zombieNear(game, a);
        a.health = 40;
        const dealt = hit(zombie, a, 20);
        expect(dealt).toBeGreaterThan(0);
        expect(a.health).toBeCloseTo(40 + dealt * 2 * AugmentValues.vampirism.steal, 5);
    });

    test("Frostbite slows a zombie, and the zombie really moves slower while it lasts", () => {
        const { game, joined: [a] } = startedStory([["frostbite", "frostbite"]]);
        teleport(a, v2.add(game.map.center, v2.create(0, 0)));
        const slowed = zombieNear(game, a, v2.create(20, 0));
        const free = zombieNear(game, a, v2.create(-20, 0));
        for (const z of [slowed, free]) {
            z.state = "chase";
            z.target = a;
        }
        hit(slowed, a, 1);
        expect(slowed.frozen).toBe(true);
        expect(free.frozen).toBe(false);

        const from = [v2.copy(slowed.pos), v2.copy(free.pos)];
        game.step(0.5);
        const slowedMoved = v2.distance(slowed.pos, from[0]);
        const freeMoved = v2.distance(free.pos, from[1]);
        expect(freeMoved).toBeGreaterThan(0.5);
        expect(slowedMoved).toBeLessThan(freeMoved * 0.8);
    });

    test("Incendiary Rounds burn a zombie over time, and the kill by fire is the survivor's", () => {
        const { game, joined: [a] } = startedStory([["burn"]]);
        const zombie = zombieNear(game, a, v2.create(30, 0));
        // little enough for the 12 damage of the fire (4 per second for 3 s) to finish it
        zombie.health = 8;
        hit(zombie, a, 1);
        const afterHit = zombie.health;
        game.step(1);
        expect(afterHit - zombie.health).toBeGreaterThan(AugmentValues.burn.dps * 0.5);
        const kills = a.kills;
        game.step(AugmentValues.burn.seconds + 1);
        expect(zombie.dead).toBe(true);
        expect(a.kills).toBe(kills + 1);
    });

    test("Death Blast explodes where a zombie fell", () => {
        const { game, joined: [a] } = startedStory([["death_blast"]]);
        const zombie = zombieNear(game, a, v2.create(10, 0));
        const where = v2.copy(zombie.pos);
        hit(zombie, a, 999);
        expect(zombie.dead).toBe(true);
        const blast = game.explosionBarn.explosions.find((e) => e.type === "explosion_usas");
        expect(blast).toBeDefined();
        expect(blast!.pos).toEqual(where);
        expect(blast!.damageParams.source).toBe(a);
    });

    test("Bloodlust heals the survivor that kills a zombie (it is not offered, but it works if it is there)", () => {
        const { game, joined: [a] } = startedStory([["bloodlust"]]);
        const zombie = zombieNear(game, a);
        a.health = 40;
        hit(zombie, a, 999);
        expect(zombie.dead).toBe(true);
        expect(a.health).toBe(40 + AugmentValues.bloodlust.heal);
    });

    test("The zombies keep hurting the survivors with Thick Skin on the survivor", () => {
        const { game, joined: [a, b] } = startedStory([["tough", "tough"], []]);
        const zombie = zombieNear(game, a);
        const reduced = hit(a, zombie as unknown as Player, 20);
        const plain = hit(b, zombie as unknown as Player, 20);
        expect(reduced / plain).toBeCloseTo(1 - 2 * AugmentValues.tough.reduction, 5);
    });

    test("A full horde with augments on every zombie fits the tick of the host", () => {
        const measure = (option: AugmentRoomOption) => {
            const { game, joined } = startedStory([["burn", "frostbite", "vampirism"]], option);
            const survivor = joined[0];
            const zombies: ZombiePlayer[] = [];
            for (let i = 0; i < 60; i++) {
                const z = game.spawnZombie(
                    v2.add(survivor.pos, v2.create(8 + (i % 10), -20 + 4 * Math.floor(i / 10))),
                    true,
                );
                if (z) zombies.push(z);
            }
            // the game holds at most 60 zombies alive, the ones of the start count
            expect(game.zombies.filter((z) => !z.dead).length).toBe(60);
            const ticks = 200;
            const start = performance.now();
            for (let i = 0; i < ticks; i++) game.update(1 / 100);
            return (performance.now() - start) / ticks;
        };
        measure("normal");
        const plain = measure("off");
        const withAugments = measure("normal");
        console.log(`story tick with 60+ zombies (ms): off ${plain.toFixed(2)}, augments ${withAugments.toFixed(2)}`);
        // the host runs at 100 ticks per second: 10 ms in all, the augments must not eat a large part of it
        expect(withAugments).toBeLessThan(10);
        expect(withAugments - plain).toBeLessThan(3);
    });
});
