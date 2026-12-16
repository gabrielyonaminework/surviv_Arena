import { afterEach, describe, expect, test, vi } from "vitest";
import { ArenaModeRules, getArenaRules, hasStartWindow, modeHasAugments } from "../../client/src/arena/arenaRules.ts";
import {
    type ArenaMode,
    ArenaModes,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
} from "../../client/src/arena/arenaTypes.ts";
import { augmentsOf } from "../../client/src/arena/augmentEffects.ts";
import {
    AUGMENT_OFFER_SIZE,
    AugmentCatalog,
    AugmentDraft,
    type AugmentRoomOption,
    AugmentValues,
    CHAOS_EXTRA_STACKS,
    drawAugmentOffer,
    getAugment,
} from "../../client/src/arena/augments.ts";
import { ArenaGame } from "../../client/src/arena/host/arenaGame.ts";
import { Config } from "../../server/src/config.ts";
import type { Client } from "../../server/src/game/client.ts";
import type { Player } from "../../server/src/game/objects/player.ts";
import { NoOpSocket } from "../../server/src/game/socket.ts";
import { GameConfig } from "../../shared/gameConfig.ts";
import * as net from "../../shared/net/net.ts";
import { v2 } from "../../shared/utils/v2.ts";
import "./testHelpers.ts";

Config.logging.logDate = false;
Config.logging.debugLogs = false;
Config.logging.infoLogs = false;

const CHAOS_IDS = [
    "glass_cannon",
    "executioner",
    "berserker",
    "thorns",
    "reload_shield",
    "bandoleer",
    "adrenal_surge",
] as const;

function seeded(seed: number) {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
    };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Chaos profile: the rules of each mode", () => {
    const rules = (mode: ArenaMode) => getArenaRules(mode, "chaos").augments!;

    test("Rounds: 1 choice before the match and 2 in each interval, up to 9", () => {
        for (const mode of ["1v1", "2v2", "3v3", "1v1v1"] as const) {
            expect(rules(mode).triggers).toEqual([{ on: "start", picks: 1 }, { on: "intermission", picks: 2 }]);
            expect(rules(mode).maxPicks).toBe(9);
            expect(hasStartWindow(getArenaRules(mode, "chaos"))).toBe(true);
            expect(getArenaRules(mode, "chaos").intermission).toBe(rules(mode).chooseSeconds);
        }
    });

    test("Deathmatch: 2 at the start, every 3 kills (up to 4) and every 4 deaths (up to 2), 8 in all", () => {
        expect(rules("dm").triggers).toEqual([
            { on: "start", picks: 2 },
            { on: "kills", every: 3, picks: 1, scope: "player", max: 4 },
            { on: "deaths", every: 4, picks: 1, max: 2 },
        ]);
        expect(rules("dm").maxPicks).toBe(8);
    });

    test("Team Deathmatch: the kills of the team and the deaths of the player", () => {
        expect(rules("tdm").triggers).toEqual([
            { on: "start", picks: 2 },
            { on: "kills", every: 3, picks: 1, scope: "team", max: 4 },
            { on: "deaths", every: 4, picks: 1, max: 2 },
        ]);
        expect(rules("tdm").maxPicks).toBe(8);
    });

    test("Gungame: 2 at the start and every 3 kills (up to 3), 5 in all", () => {
        expect(rules("gungame").triggers).toEqual([
            { on: "start", picks: 2 },
            { on: "kills", every: 3, picks: 1, scope: "player", max: 3 },
        ]);
        expect(rules("gungame").maxPicks).toBe(5);
    });

    test("Story: 2 at the start and 2 at each checkpoint, 6 in all", () => {
        expect(rules("story").triggers).toEqual([{ on: "start", picks: 2 }, { on: "checkpoint", picks: 2 }]);
        expect(rules("story").maxPicks).toBe(6);
        expect(rules("story").teamSees).toBe(true);
        expect(rules("story").pickSeconds).toBeUndefined();
    });

    test("The time to choose stays the one of the normal profile", () => {
        for (const mode of ArenaModes.filter(modeHasAugments)) {
            const normal = getArenaRules(mode, "normal").augments!;
            expect(rules(mode).chooseSeconds).toBe(normal.chooseSeconds);
            expect(rules(mode).pickSeconds).toBe(normal.pickSeconds);
        }
    });
});

describe("Chaos profile: the catalog", () => {
    const modes = ArenaModes.filter(modeHasAugments);

    test("The 7 augments of chaos are in the pool of the chaos profile of every mode and never in the normal one", () => {
        for (const mode of modes) {
            const chaos = getArenaRules(mode, "chaos").augments!.pool;
            const normal = getArenaRules(mode, "normal").augments!.pool;
            for (const id of CHAOS_IDS) {
                expect(chaos, `${mode} ${id}`).toContain(id);
                expect(normal, `${mode} ${id}`).not.toContain(id);
            }
        }
    });

    test("The exclusions of balance fall in the chaos, the ones of the mode stay", () => {
        const pool = (mode: ArenaMode) => getArenaRules(mode, "chaos").augments!.pool;
        for (const id of ["smg_damage", "rifle_damage", "shotgun_damage", "death_blast", "gun_damage"] as const) {
            expect(pool("gungame")).toContain(id);
        }
        // Bloodlust comes back in the story, the other two have nothing to do there
        expect(pool("story")).toContain("bloodlust");
        expect(pool("story")).not.toContain("blast_ward");
        expect(pool("story")).not.toContain("adrenaline");
        // Gun Training needs levels, whatever the profile
        expect(pool("dm")).not.toContain("gun_damage");
        expect(pool("1v1")).not.toContain("gun_damage");
    });

    test("The ceilings go up: one more level of each attribute, no cap of the respawn modes", () => {
        const { limits } = getArenaRules("dm", "chaos").augments!;
        for (const def of AugmentCatalog.filter((a) => a.kind === "attribute")) {
            expect(limits[def.id], def.id).toBe(def.max + CHAOS_EXTRA_STACKS);
        }
        // effects keep their own limit
        expect(limits.vampirism).toBeUndefined();
        expect(getArenaRules("story", "chaos").augments!.limits.fleet).toBe(getAugment("fleet")!.max + 1);
        // so one can pick a 4th Thick Skin and a 3rd Grenadier, which the normal profile does not allow
        const draw = (picked: string[], mode: ArenaMode, option: AugmentRoomOption) => {
            const r = getArenaRules(mode, option).augments!;
            return drawAugmentOffer(picked, seeded(1), 30, ["tough", "grenadier"], r.limits);
        };
        expect(draw(["tough", "tough", "tough"], "dm", "chaos")).toContain("tough");
        expect(draw(["tough", "tough", "tough"], "dm", "normal")).not.toContain("tough");
        expect(draw(["grenadier", "grenadier"], "dm", "chaos")).toContain("grenadier");
        expect(draw(["grenadier", "grenadier"], "dm", "normal")).not.toContain("grenadier");
        expect(draw(["tough", "tough", "tough", "tough"], "dm", "chaos")).not.toContain("tough");
    });

    test("Every offer of the chaos has at least one augment of chaos, when one is left", () => {
        const rules = getArenaRules("1v1", "chaos").augments!;
        for (let seed = 1; seed < 150; seed++) {
            const offer = drawAugmentOffer([], seeded(seed), AUGMENT_OFFER_SIZE, rules.pool, rules.limits, true);
            expect(offer.length).toBe(AUGMENT_OFFER_SIZE);
            expect(offer).toHaveNoDuplicates();
            expect(offer.some((id) => getAugment(id)?.chaos), `seed ${seed}`).toBe(true);
        }
        // without the guarantee the draw can come with none
        const without = Array.from({ length: 150 }, (_, i) => {
            return drawAugmentOffer([], seeded(i + 1), AUGMENT_OFFER_SIZE, rules.pool, rules.limits);
        });
        expect(without.some((offer) => !offer.some((id) => getAugment(id)?.chaos))).toBe(true);
        // none of chaos left: the offer is what there is
        const picked = CHAOS_IDS.flatMap((id) => Array<string>(getAugment(id)!.max).fill(id));
        const rest = drawAugmentOffer(picked, seeded(1), AUGMENT_OFFER_SIZE, rules.pool, rules.limits, true);
        expect(rest.length).toBe(AUGMENT_OFFER_SIZE);
        expect(rest.some((id) => getAugment(id)?.chaos)).toBe(false);
    });

    test("The draft of a chaos match offers chaos augments, the normal one never does", () => {
        for (const [option, expected] of [["chaos", true], ["normal", false]] as const) {
            const draft = new AugmentDraft(seeded(9), () => 0);
            draft.configure(getArenaRules("dm", option).augments);
            let seen = false;
            for (let i = 0; i < 20; i++) {
                draft.reset();
                draft.offer(["p0"]);
                seen ||= draft.view("p0").offer!.some((id) => getAugment(id)?.chaos);
            }
            expect(seen).toBe(expected);
        }
    });
});

describe("Chaos profile: the triggers", () => {
    const dm = ["p0", "p1", "p2", "p3"].map((id, team) => ({ id, team }));
    const draftFor = (mode: ArenaMode) => {
        const draft = new AugmentDraft(seeded(5), () => 0);
        draft.configure(getArenaRules(mode, "chaos").augments);
        return draft;
    };

    test("Deathmatch: 2 choices at the start, then one at the 3rd, 6th, 9th and 12th kill, none at the 15th", () => {
        const draft = draftFor("dm");
        draft.offer(["p0"], 2);
        expect(draft.pending("p0")).toBe(2);
        draft.autoPick();
        expect(draft.pickedBy("p0").length).toBe(2);

        const at: number[] = [];
        for (let kill = 1; kill <= 15; kill++) {
            if (draft.event({ on: "kill", killer: "p0", victim: "x" }, dm).includes("p0")) {
                at.push(kill);
                draft.autoPick();
            }
        }
        // 2 + 4 = 6 of the 8: the deaths of the player give the rest
        expect(at).toEqual([3, 6, 9, 12]);
    });

    test("Every 4th death of the player gives a choice, at most 2, and the total stays under 8", () => {
        const draft = draftFor("dm");
        const at: number[] = [];
        for (let death = 1; death <= 16; death++) {
            if (draft.event({ on: "kill", killer: "p1", victim: "p0" }, dm).includes("p0")) {
                at.push(death);
                draft.autoPick();
            }
        }
        expect(at).toEqual([4, 8]);
        expect(draft.pickedBy("p0").length).toBe(2);

        // everything at once: 2 + 4 + 2 = 8, the most
        const full = draftFor("dm");
        full.offer(["p0"], 2);
        full.autoPick();
        for (let i = 0; i < 40; i++) {
            full.event({ on: "kill", killer: "p0", victim: "p1" }, dm);
            full.event({ on: "kill", killer: "p1", victim: "p0" }, dm);
            full.autoPick();
        }
        expect(full.pickedBy("p0").length).toBe(8);
    });

    test("Gungame: the 3rd, 6th and 9th kill, 5 in all", () => {
        const draft = draftFor("gungame");
        draft.offer(["p0"], 2);
        draft.autoPick();
        const roster = [{ id: "p0", team: 0 }, { id: "p1", team: 1 }];
        for (let kill = 1; kill <= 15; kill++) {
            if (draft.event({ on: "kill", killer: "p0", victim: "p1" }, roster).includes("p0")) draft.autoPick();
        }
        expect(draft.pickedBy("p0").length).toBe(5);
    });

    test("Team Deathmatch: every 3 kills of the team, for each player of the team", () => {
        const draft = draftFor("tdm");
        const roster = [
            { id: "a1", team: 0 },
            { id: "a2", team: 0 },
            { id: "b1", team: 1 },
            { id: "b2", team: 1 },
        ];
        const results = [1, 2, 3].map(() => draft.event({ on: "kill", killer: "a1", victim: "b1" }, roster));
        expect(results.map((who) => who.length)).toEqual([0, 0, 2]);
        expect(draft.view("a2").offer).toBeDefined();
        expect(draft.view("b1")).toEqual({ picked: [] });
    });

    test("Rounds: 2 choices in each interval, one after the other", () => {
        const draft = draftFor("1v1");
        draft.offer(["p0"], 2);
        const first = draft.view("p0");
        expect(first.queued).toBe(1);
        draft.pick("p0", first.offer![0]);
        expect(draft.view("p0").offer).toBeDefined();
        expect(draft.view("p0").queued).toBeUndefined();
    });

    test("Story: 2 choices at each checkpoint, 6 in all", () => {
        const draft = draftFor("story");
        const squad = [{ id: "p0", team: 0 }, { id: "p1", team: 0 }];
        draft.offer(["p0", "p1"], 2);
        draft.autoPick();
        for (let i = 0; i < 4; i++) {
            const offered = draft.event({ on: "checkpoint" }, squad);
            if (i < 2) expect(offered.sort()).toEqual(["p0", "p1"]);
            draft.autoPick();
        }
        expect(draft.pickedBy("p0").length).toBe(6);
    });
});

//
// The effects, in a game
//

function createChaosArena(mode: ArenaMode, augments: string[][], option: AugmentRoomOption = "chaos") {
    const rules = getArenaRules(mode, option);
    const players: ArenaRoundPlayer[] = [];
    for (let i = 0; i < rules.teamSize * rules.teamCount; i++) {
        players.push({
            id: `p${i}`,
            joinToken: `token-${i}`,
            team: Math.floor(i / rules.teamSize),
            kit: "assault",
            augments: augments[i] ?? [],
        });
    }
    const results: ArenaRoundResult[] = [];
    const game = new ArenaGame("chaos-test", rules, 1, players, (winner) => results.push(winner));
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

/** a 1v1 of the chaos profile with the augments of each player, the round started */
function duel(a: string[], b: string[] = []) {
    const { game, players } = createChaosArena("1v1", [a, b]);
    const [pa, pb] = players.map((p) => join(game, p.joinToken, p.id));
    game.step(3.5);
    expect(game.started).toBe(true);
    return { game, a: pa, b: pb };
}

function hit(
    target: Player,
    source: Player | undefined,
    amount: number,
    extra: Partial<Parameters<Player["damage"]>[0]> = {},
) {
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

describe("Chaos augments: the effects", () => {
    test("They hide nothing from the opponent: no perks, no size, no role", () => {
        const { a, b } = duel([...CHAOS_IDS], []);
        expect(augmentsOf(a)).toEqual([...CHAOS_IDS]);
        for (const p of [a, b]) {
            expect(p.perks.length).toBe(0);
            expect(p.scale).toBe(1);
            expect(p.role).toBe("");
        }
    });

    test("C1 Glass Cannon: more damage dealt and more damage taken, per level, the gas is not touched", () => {
        const { a, b } = duel(["glass_cannon", "glass_cannon"], []);
        const dealt = hit(b, a, 20);
        const plain = hit(a, b, 20) / (1 + 2 * AugmentValues.glass_cannon.taken);
        expect(dealt / plain).toBeCloseTo(1 + 2 * AugmentValues.glass_cannon.dealt, 5);
        // taken: the same hit on the one with the augment and on the one without
        a.health = 100;
        b.health = 100;
        const takenWith = hit(a, b, 10);
        const takenWithout = hit(b, a, 10) / (1 + 2 * AugmentValues.glass_cannon.dealt);
        expect(takenWith / takenWithout).toBeCloseTo(1 + 2 * AugmentValues.glass_cannon.taken, 5);
        // gas
        const gas = (p: Player) => hit(p, undefined, 10, { damageType: GameConfig.DamageType.Gas });
        expect(gas(a)).toBeCloseTo(gas(b), 5);
    });

    test("C2 Executioner: more damage against who is under 40 health", () => {
        const { a, b } = duel(["executioner", "executioner"], []);
        b.health = 80;
        const healthy = hit(b, a, 10);
        b.health = 30;
        const weak = hit(b, a, 10);
        expect(weak / healthy).toBeCloseTo(1 + 2 * AugmentValues.executioner.bonus, 5);
        // exactly at the limit is not under it
        b.health = AugmentValues.executioner.below;
        expect(hit(b, a, 10) / healthy).toBeCloseTo(1, 5);
        // the one without the augment gets nothing out of it
        a.health = 30;
        const base = hit(a, b, 10);
        a.health = 80;
        expect(hit(a, b, 10) / base).toBeCloseTo(1, 5);
    });

    test("C3 Berserker: the lower the health of the attacker, the more damage", () => {
        const { a, b } = duel(["berserker"], []);
        a.health = 100;
        b.health = 100;
        const full = hit(b, a, 10);
        a.health = 50;
        b.health = 100;
        const half = hit(b, a, 10);
        a.health = 1;
        b.health = 100;
        const low = hit(b, a, 10);
        expect(half / full).toBeCloseTo(1 + AugmentValues.berserker.maxBonus * 0.5, 5);
        expect(low / full).toBeCloseTo(1 + AugmentValues.berserker.maxBonus * 0.99, 5);
    });

    test("C4 Thorns: a part of the bullet damage goes back, not the explosions and not the gas", () => {
        const { a, b } = duel(["thorns", "thorns"], []);
        const healthB = b.health;
        const dealt = hit(a, b, 20);
        expect(dealt).toBeGreaterThan(0);
        const gave = healthB - b.health;
        // what b loses is a hit of 30% of what a took, through its armor like any other
        b.health = healthB;
        const reference = hit(b, undefined, dealt * 2 * AugmentValues.thorns.reflect);
        expect(gave).toBeCloseTo(reference, 5);

        const before = b.health;
        hit(a, b, 20, { isExplosion: true });
        expect(b.health).toBe(before);
        hit(a, undefined, 20, { damageType: GameConfig.DamageType.Gas });
        expect(b.health).toBe(before);
    });

    test("C4 Thorns: two players with it do not answer each other forever", () => {
        const { a, b } = duel(["thorns"], ["thorns"]);
        const healthA = a.health;
        const healthB = b.health;
        const dealt = hit(a, b, 20);
        expect(healthA - a.health).toBeCloseTo(dealt, 5);
        // b got 15% of it once and nothing more
        const gave = healthB - b.health;
        b.health = healthB;
        expect(gave).toBeCloseTo(hit(b, undefined, dealt * AugmentValues.thorns.reflect), 5);
    });

    test("C4 Thorns: the kill by the thorns is the one who has them", () => {
        const { a, b } = duel(["thorns", "thorns", "thorns"], []);
        b.health = 1;
        // the hit does little to a, but the thorns finish b
        hit(a, b, 40);
        expect(a.dead).toBe(false);
        expect(b.dead).toBe(true);
        expect(a.kills).toBe(1);
    });

    test("C5 Reload Shield: starting a reload protects for half a second, once every 8 seconds", () => {
        const { game, a, b } = duel(["reload_shield"], []);
        a.protectionTicker = 0;
        a.doAction("ak47", GameConfig.Action.Reload, 2);
        expect(a.protectionTicker).toBeCloseTo(AugmentValues.reload_shield.seconds, 5);
        // protected: a hit does nothing
        const health = a.health;
        hit(a, b, 30);
        expect(a.health).toBe(health);
        a.cancelAction();

        // the second one right away does not protect
        a.protectionTicker = 0;
        a.doAction("ak47", GameConfig.Action.Reload, 2);
        expect(a.protectionTicker).toBe(0);
        a.cancelAction();

        // after the wait it does again
        game.step(AugmentValues.reload_shield.cooldown + 0.1);
        a.protectionTicker = 0;
        a.doAction("ak47", GameConfig.Action.Reload, 2);
        expect(a.protectionTicker).toBeCloseTo(AugmentValues.reload_shield.seconds, 5);
        a.cancelAction();

        // the protection of the start of a round is not made shorter
        game.step(AugmentValues.reload_shield.cooldown + 0.1);
        a.protectionTicker = 2;
        a.doAction("ak47", GameConfig.Action.Reload, 2);
        expect(a.protectionTicker).toBe(2);
        // the opponent without the augment is never protected
        b.protectionTicker = 0;
        b.doAction("ak47", GameConfig.Action.Reload, 2);
        expect(b.protectionTicker).toBe(0);
    });

    test("C6 Bandoleer: a frag grenade for every kill, up to the backpack", () => {
        const { a, b } = duel(["bandoleer"], []);
        const frags = a.invManager.get("frag");
        hit(b, a, 999);
        expect(b.dead).toBe(true);
        expect(a.invManager.get("frag")).toBe(Math.min(frags + 1, a.invManager.getMaxCapacity("frag")));

        const full = duel(["bandoleer"], []);
        full.a.invManager.set("frag", full.a.invManager.getMaxCapacity("frag"));
        hit(full.b, full.a, 999);
        expect(full.a.invManager.get("frag")).toBe(full.a.invManager.getMaxCapacity("frag"));
    });

    test("C7 Adrenal Surge: haste when a hit takes the player under half of its health, with a wait", () => {
        const { game, a, b } = duel(["adrenal_surge"], []);
        a.health = 80;
        hit(a, b, 10);
        expect(a.hasteType).toBe(GameConfig.HasteType.None);
        // takes it under 50
        a.health = 55;
        hit(a, b, 20);
        expect(a.health).toBeLessThan(AugmentValues.adrenal_surge.below);
        expect(a.hasteType).toBe(GameConfig.HasteType.Windwalk);
        // it lasts 3 seconds
        game.step(AugmentValues.adrenal_surge.seconds - 1);
        expect(a.hasteType).toBe(GameConfig.HasteType.Windwalk);
        game.step(1.5);
        expect(a.hasteType).toBe(GameConfig.HasteType.None);

        // already under: nothing; and a second crossing inside the wait does nothing
        a.hasteType = GameConfig.HasteType.None;
        a.health = 55;
        hit(a, b, 20);
        expect(a.hasteType).toBe(GameConfig.HasteType.None);
        // after the wait
        game.step(AugmentValues.adrenal_surge.cooldown + 0.1);
        a.health = 55;
        hit(a, b, 20);
        expect(a.hasteType).toBe(GameConfig.HasteType.Windwalk);
        // the one without the augment gets nothing
        b.health = 55;
        hit(b, a, 20);
        expect(b.hasteType).toBe(GameConfig.HasteType.None);
    });

    test("The chaos augments work with the others: Glass Cannon on top of Thick Skin", () => {
        const { a, b } = duel(["glass_cannon", "tough"], []);
        const taken = hit(a, b, 20);
        const plain = hit(b, a, 20);
        expect(taken / (plain / (1 + AugmentValues.glass_cannon.dealt))).toBeCloseTo(
            (1 + AugmentValues.glass_cannon.taken) * (1 - AugmentValues.tough.reduction),
            5,
        );
    });

    test("The Gungame with chaos: Thorns does not cost the attacker a level (no melee weapon in the kill)", () => {
        const { game, players } = createChaosArena("gungame", [["thorns", "thorns", "thorns"], []]);
        const [a, b] = players.map((p) => join(game, p.joinToken, p.id));
        game.step(3.5 + game.rules.spawnProtection + 0.5);
        const level = game.levelOf(b);
        b.health = 1;
        hit(a, b, 40);
        expect(a.dead).toBe(false);
        expect(b.dead).toBe(true);
        expect(game.levelOf(b)).toBe(level);
        expect(game.levelOf(a)).toBe(1);
    });

    test("Every chaos augment has numbers, a description and a limit", () => {
        for (const id of CHAOS_IDS) {
            const def = getAugment(id)!;
            expect(def.chaos).toBe(true);
            expect(def.desc.length).toBeGreaterThan(5);
            expect(AugmentValues[id]).toBeDefined();
        }
        expect(ArenaModeRules.dm.augmentModes?.chaos).toBeDefined();
    });
});
