import { afterEach, describe, expect, test, vi } from "vitest";
import { ArenaModeRules, getArenaRules, lobbyRules, modeHasAugments } from "../../client/src/arena/arenaRules.ts";
import {
    type ArenaCtlMsg,
    type ArenaMode,
    ArenaModes,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
} from "../../client/src/arena/arenaTypes.ts";
import { augmentsOf } from "../../client/src/arena/augmentEffects.ts";
import {
    AUGMENT_INTERMISSION,
    AUGMENT_OFFER_SIZE,
    AugmentCatalog,
    AugmentDraft,
    type AugmentRoomOption,
    augmentStacks,
    AugmentValues,
    canPickAugment,
    drawAugmentOffer,
    getAugment,
    nextAugmentOption,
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

/** a random generator that repeats a fixed sequence of numbers in [0, 1) */
function sequence(...values: number[]) {
    let i = 0;
    return () => values[i++ % values.length];
}

/** a deterministic generator with a different draw each time (a small LCG) */
function seeded(seed: number) {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
    };
}

describe("Augment catalog", () => {
    test("Has 15 to 20 augments, each one with its numbers", () => {
        expect(AugmentCatalog.length).toBeGreaterThanOrEqual(15);
        expect(AugmentCatalog.length).toBeLessThanOrEqual(20);
        const ids = AugmentCatalog.map((a) => a.id);
        expect(ids).toHaveNoDuplicates();
        expect(Object.keys(AugmentValues).sort()).toEqual([...ids].sort());
        for (const augment of AugmentCatalog) {
            expect(augment.max).toBeGreaterThanOrEqual(1);
            expect(augment.name.length).toBeGreaterThan(0);
            expect(augment.desc.length).toBeGreaterThan(0);
        }
    });

    test("Has no rarity: an augment is only an id, a name, a text, a limit and a kind", () => {
        for (const augment of AugmentCatalog) {
            expect(Object.keys(augment).sort()).toEqual(["desc", "id", "kind", "max", "name"]);
        }
    });
});

describe("Augment draw", () => {
    test("Draws 3 different augments, every time", () => {
        const rng = seeded(7);
        for (let i = 0; i < 200; i++) {
            const offer = drawAugmentOffer([], rng);
            expect(offer.length).toBe(AUGMENT_OFFER_SIZE);
            expect(offer).toHaveNoDuplicates();
            for (const id of offer) expect(getAugment(id)).toBeDefined();
        }
    });

    test("The draw follows the generator and gives every augment a chance", () => {
        expect(drawAugmentOffer([], sequence(0, 0, 0))).toEqual([
            AugmentCatalog[0].id,
            AugmentCatalog[1].id,
            AugmentCatalog[2].id,
        ]);
        const seen = new Set<string>();
        const rng = seeded(3);
        for (let i = 0; i < 300; i++) for (const id of drawAugmentOffer([], rng)) seen.add(id);
        expect(seen.size).toBe(AugmentCatalog.length);
    });

    test("Does not offer an augment at its stack limit", () => {
        const regen = getAugment("regen")!;
        const picked = Array<string>(regen.max).fill("regen");
        expect(canPickAugment(picked, "regen")).toBe(false);
        expect(canPickAugment(picked.slice(1), "regen")).toBe(true);
        expect(canPickAugment([], "not-an-augment")).toBe(false);

        const rng = seeded(11);
        for (let i = 0; i < 100; i++) expect(drawAugmentOffer(picked, rng)).not.toContain("regen");
    });

    test("Offers fewer when there are fewer left", () => {
        const picked = AugmentCatalog.filter((a) => a.id !== "tough" && a.id !== "fleet")
            .flatMap((a) => Array<string>(a.max).fill(a.id));
        expect(drawAugmentOffer(picked).sort()).toEqual(["fleet", "tough"]);
        const all = AugmentCatalog.flatMap((a) => Array<string>(a.max).fill(a.id));
        expect(drawAugmentOffer(all)).toEqual([]);
    });
});

describe("Augment draft of a match", () => {
    test("Each player gets its own options and the pick is added to its augments", () => {
        const draft = new AugmentDraft(seeded(5));
        draft.offer(["host", "p1"]);
        const hostOffer = draft.view("host").offer!;
        expect(hostOffer.length).toBe(3);

        expect(draft.pick("host", hostOffer[1])).toBe(true);
        expect(draft.view("host")).toEqual({ picked: [hostOffer[1]] });
        // the other player still has its options
        expect(draft.view("p1").offer?.length).toBe(3);
        expect(draft.view("p1").picked).toEqual([]);
    });

    test("Only one of the options can be picked, and only once", () => {
        const draft = new AugmentDraft(seeded(5));
        draft.offer(["p1"]);
        const offer = draft.view("p1").offer!;
        const outside = AugmentCatalog.map((a) => a.id).find((id) => !offer.includes(id))!;

        expect(draft.pick("p1", outside)).toBe(false);
        expect(draft.pick("p1", "nonsense")).toBe(false);
        expect(draft.pick("nobody", offer[0])).toBe(false);
        expect(draft.pick("p1", offer[0])).toBe(true);
        // a second pick of the same offer does nothing
        expect(draft.pick("p1", offer[1])).toBe(false);
        expect(draft.pickedBy("p1")).toEqual([offer[0]]);
    });

    test("The picks add up round after round, up to the stack limit", () => {
        // always the same first options, so the same augment is offered every round
        const draft = new AugmentDraft(sequence(0, 0, 0));
        const first = AugmentCatalog[0];
        for (let round = 0; round < first.max + 2; round++) {
            draft.offer(["p1"]);
            const offer = draft.view("p1").offer!;
            if (round < first.max) {
                expect(offer).toContain(first.id);
                expect(draft.pick("p1", first.id)).toBe(true);
            } else {
                // at the limit it is no longer offered
                expect(offer).not.toContain(first.id);
                expect(offer.length).toBe(3);
                draft.pick("p1", offer[0]);
            }
        }
        expect(augmentStacks(draft.pickedBy("p1"), first.id)).toBe(first.max);
        expect(draft.pickedBy("p1").length).toBe(first.max + 2);
    });

    test("When the time is up, who did not choose gets one of its options", () => {
        const draft = new AugmentDraft(seeded(9));
        draft.offer(["host", "p1", "p2"]);
        const p1Offer = draft.view("p1").offer!;
        draft.pick("p1", p1Offer[2]);

        const auto = draft.autoPick();
        expect(auto.sort()).toEqual(["host", "p2"]);
        for (const id of ["host", "p2"]) {
            expect(draft.pickedBy(id).length).toBe(1);
            expect(draft.view(id).offer).toBeUndefined();
        }
        // the one that had chosen keeps its choice
        expect(draft.pickedBy("p1")).toEqual([p1Offer[2]]);
        // nothing left to choose: another call does nothing
        expect(draft.autoPick()).toEqual([]);
    });

    test("The auto pick is one of the 3 options that player was offered", () => {
        for (let seed = 1; seed < 30; seed++) {
            const draft = new AugmentDraft(seeded(seed));
            draft.offer(["p1"]);
            const offer = draft.view("p1").offer!;
            draft.autoPick();
            expect(offer).toContain(draft.pickedBy("p1")[0]);
        }
    });

    test("A new match starts from zero", () => {
        const draft = new AugmentDraft(seeded(1));
        draft.offer(["host", "p1"]);
        draft.autoPick();
        draft.offer(["host", "p1"]);
        expect(draft.pickedBy("host").length).toBe(1);

        draft.reset();
        for (const id of ["host", "p1"]) {
            expect(draft.view(id)).toEqual({ picked: [] });
        }
        expect(draft.autoPick()).toEqual([]);
    });

    test("A player that left takes its augments with it", () => {
        const draft = new AugmentDraft(seeded(2));
        draft.offer(["p1", "p2"]);
        draft.remove("p1");
        expect(draft.view("p1")).toEqual({ picked: [] });
        expect(draft.autoPick()).toEqual(["p2"]);
    });

    test("The message of a player has its own augments and options and nobody else's", () => {
        const draft = new AugmentDraft(seeded(4));
        draft.offer(["host", "p1", "p2"]);
        draft.pick("p1", draft.view("p1").offer![0]);
        draft.offer(["host", "p1", "p2"]);

        // what the host session sends to each guest, one message per player
        const messages = new Map<string, ArenaCtlMsg>(
            ["p1", "p2"].map((id) => [id, { t: "augments", view: draft.view(id) }]),
        );
        const text1 = JSON.stringify(messages.get("p1"));
        const text2 = JSON.stringify(messages.get("p2"));

        const own1 = draft.view("p1");
        expect(JSON.parse(text1).view).toEqual(own1);
        expect(JSON.parse(text2).view).toEqual(draft.view("p2"));
        // p1 has a pick, p2 has none, and p2's message does not carry p1's pick
        expect(own1.picked.length).toBe(1);
        expect(JSON.parse(text2).view.picked).toEqual([]);
        // the options of the others are not in the message either (3 ids each, only its own)
        expect(Object.keys(JSON.parse(text1))).toEqual(["t", "view"]);
        expect(Object.keys(JSON.parse(text1).view).sort()).toEqual(["offer", "picked"]);
    });
});

describe("Augments as an option of the room", () => {
    const roundModes: ArenaMode[] = ["1v1", "2v2", "3v3", "1v1v1"];

    test("The old augment modes are gone, the option on 1v1 and 2v2 takes their place", () => {
        for (const old of ["aug1v1", "aug2v2"]) {
            expect(ArenaModes as string[]).not.toContain(old);
            expect(Object.keys(ArenaModeRules)).not.toContain(old);
        }
    });

    test("The modes in rounds accept the option and run it with an interval to choose", () => {
        for (const mode of roundModes) {
            expect(modeHasAugments(mode)).toBe(true);
            for (const option of ["normal", "chaos"] as const) {
                const rules = getArenaRules(mode, option);
                const base = getArenaRules(mode);
                expect(rules.augments?.profile).toBe(option);
                expect(rules.augments?.triggers).toEqual([{ on: "intermission", picks: 1 }]);
                expect(rules.intermission).toBe(AUGMENT_INTERMISSION);
                expect(rules.teamSize).toBe(base.teamSize);
                expect(rules.teamCount).toBe(base.teamCount);
                expect(rules.roundsToWin).toBe(base.roundsToWin);
                expect(rules.victory).toBe(base.victory);
                expect(rules.maps).toEqual(base.maps);
            }
        }
    });

    test("Off gives the rules of the mode as they were, with no augments and the old interval", () => {
        for (const mode of ArenaModes) {
            for (const rules of [getArenaRules(mode), getArenaRules(mode, "off"), lobbyRules({ mode })]) {
                expect(rules).toBe(ArenaModeRules[mode]);
                expect(rules.augments).toBeUndefined();
                expect(rules.intermission).toBeUndefined();
            }
        }
    });

    test("A mode without augments ignores the option", () => {
        for (const mode of ArenaModes.filter((m) => !modeHasAugments(m))) {
            expect(getArenaRules(mode, "normal")).toBe(ArenaModeRules[mode]);
            expect(getArenaRules(mode, "chaos").augments).toBeUndefined();
        }
    });

    test("The rules of an option are the same object every time", () => {
        expect(getArenaRules("1v1", "normal")).toBe(getArenaRules("1v1", "normal"));
        expect(lobbyRules({ mode: "1v1", augments: "chaos" })).toBe(getArenaRules("1v1", "chaos"));
        expect(lobbyRules({ mode: "1v1", augments: "chaos" })).not.toBe(getArenaRules("1v1", "normal"));
    });

    test("The selector goes off, normal, chaos and back to off", () => {
        expect(nextAugmentOption("off")).toBe("normal");
        expect(nextAugmentOption("normal")).toBe("chaos");
        expect(nextAugmentOption("chaos")).toBe("off");
    });

    test("The loadout of the room gives the kit and then the augments of the player", () => {
        const { game, players } = createAugArena("2v2", [["fleet"], [], [], []]);
        const [a] = players.map((p) => join(game, p.joinToken, p.id));
        expect(augmentsOf(a)).toEqual(["fleet"]);
        expect(a.weapons[0].type).toBe("ak47");
    });
});

//
// The effects in a game
//

function createAugArena(mode: ArenaMode, augments: string[][] = [], option: AugmentRoomOption = "normal") {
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
    const game = new ArenaGame("aug-test", rules, 1, players, (winner) => results.push(winner));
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

/** A 1v1 with the augments of each player, the round already started: [a, b] */
function startedDuel(a: string[], b: string[] = []) {
    const { game, players, results } = createAugArena("1v1", [a, b]);
    const [pa, pb] = players.map((p) => join(game, p.joinToken, p.id));
    game.step(3.5);
    expect(game.started).toBe(true);
    // far from each other: the tests do the damage themselves
    return { game, a: pa, b: pb, results, players };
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

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Augment effects", () => {
    test("Gives nothing to the others and shows nothing to the opponent", () => {
        const { game, players } = createAugArena("1v1", [["tough", "regen", "death_blast", "vampirism"], []]);
        const [a, b] = players.map((p) => join(game, p.joinToken, p.id));

        expect(augmentsOf(a)).toEqual(["tough", "regen", "death_blast", "vampirism"]);
        expect(augmentsOf(b)).toEqual([]);
        // what the game sends about a player to the others: no perks, no size change
        for (const p of [a, b]) {
            expect(p.perks.length).toBe(0);
            expect(p.scale).toBe(1);
            expect(p.role).toBe("");
        }
    });

    test("Thick Skin takes a part of the damage, per stack", () => {
        const { a, b } = startedDuel(["tough", "tough"], []);
        const base = hit(b, a, 40);
        const reduced = hit(a, b, 40);
        const ratio = reduced / base;
        expect(ratio).toBeCloseTo(1 - 2 * AugmentValues.tough.reduction, 5);
    });

    test("Blast Ward only reduces explosions", () => {
        const { a, b } = startedDuel(["blast_ward", "blast_ward"], []);
        const bullet = hit(a, b, 40) / hit(b, a, 40);
        expect(bullet).toBeCloseTo(1, 5);
        const blast = hit(a, b, 40, { isExplosion: true }) / hit(b, a, 40, { isExplosion: true });
        expect(blast).toBeCloseTo(1 - 2 * AugmentValues.blast_ward.reduction, 5);
    });

    test("Gas is not reduced by the damage augments", () => {
        const { a, b } = startedDuel(["tough", "tough", "tough"], []);
        const gas = (p: Player) => hit(p, b, 10, { damageType: GameConfig.DamageType.Gas, source: undefined });
        expect(gas(a)).toBeCloseTo(gas(b), 5);
    });

    test("Fleet Foot makes the player faster, per stack", () => {
        const { a, b } = startedDuel(["fleet", "fleet"], []);
        a.recalculateSpeed(false);
        b.recalculateSpeed(false);
        expect(a.speed / b.speed).toBeCloseTo(1 + 2 * AugmentValues.fleet.speed, 5);
    });

    test("Adrenaline Rush starts the round with adrenaline", () => {
        const { game, players } = createAugArena("1v1", [["adrenaline", "adrenaline"], []]);
        const [a, b] = players.map((p) => join(game, p.joinToken, p.id));
        expect(a.boost).toBe(2 * AugmentValues.adrenaline.boost);
        expect(b.boost).toBe(0);
    });

    test("Quick Hands shortens the reload and Field Medic the healing", () => {
        const { a, b } = startedDuel(["quick_hands", "quick_heal", "quick_heal"], []);

        a.doAction("ak47", GameConfig.Action.Reload, 2);
        expect(a.action.duration).toBeCloseTo(2 * (1 - AugmentValues.quick_hands.reduction), 5);
        a.cancelAction();
        a.doAction("bandage", GameConfig.Action.UseItem, 3);
        expect(a.action.duration).toBeCloseTo(3 * (1 - 2 * AugmentValues.quick_heal.reduction), 5);

        // the others are not touched
        b.doAction("ak47", GameConfig.Action.Reload, 2);
        expect(b.action.duration).toBe(2);
        b.cancelAction();
        b.doAction("bandage", GameConfig.Action.UseItem, 3);
        expect(b.action.duration).toBe(3);
    });

    test("The damage augments only work with their weapon family", () => {
        // not a headshot: the damage of the gun is not random in this test
        vi.spyOn(Math, "random").mockReturnValue(0.99);
        const { a, b } = startedDuel(["rifle_damage", "rifle_damage", "smg_damage"], []);
        // reference: the same hit from the player without augments
        const rifle = hit(b, a, 20, { gameSourceType: "ak47" });
        const smg = hit(b, a, 20, { gameSourceType: "mp5" });
        const shotgun = hit(b, a, 20, { gameSourceType: "m870" });
        const melee = hit(b, a, 20, { gameSourceType: "machete" });
        const plain = hit(a, b, 20, { gameSourceType: "ak47" });

        // `a` has armor like `b`, so the ratio against the plain hit is the bonus
        expect(rifle / plain).toBeCloseTo(1 + 2 * AugmentValues.rifle_damage.bonus, 5);
        expect(smg / plain).toBeCloseTo(1 + AugmentValues.smg_damage.bonus, 5);
        expect(shotgun / plain).toBeCloseTo(1, 5);
        expect(melee / plain).toBeCloseTo(1, 5);
    });

    test("Shotgun Training raises the damage of 12 gauge guns", () => {
        vi.spyOn(Math, "random").mockReturnValue(0.99);
        const { a, b } = startedDuel(["shotgun_damage"], []);
        const boosted = hit(b, a, 20, { gameSourceType: "spas12" });
        const plain = hit(a, b, 20, { gameSourceType: "spas12" });
        expect(boosted / plain).toBeCloseTo(1 + AugmentValues.shotgun_damage.bonus, 5);
    });

    test("Supply Cache and Grenadier add items to the kit, up to the backpack", () => {
        const none = createAugArena("1v1", [[], []]);
        const [base] = none.players.map((p) => join(none.game, p.joinToken, p.id));

        const { game, players } = createAugArena("1v1", [["supplies", "grenadier", "grenadier"], []]);
        const [a] = players.map((p) => join(game, p.joinToken, p.id));

        const cap = (p: Player, item: "bandage" | "healthkit" | "frag") => p.invManager.getMaxCapacity(item);
        expect(a.invManager.get("bandage")).toBe(
            Math.min(base.invManager.get("bandage") + AugmentValues.supplies.bandage, cap(a, "bandage")),
        );
        expect(a.invManager.get("healthkit")).toBe(
            Math.min(base.invManager.get("healthkit") + AugmentValues.supplies.healthkit, cap(a, "healthkit")),
        );
        expect(a.invManager.get("frag")).toBe(base.invManager.get("frag") + 2 * AugmentValues.grenadier.frag);
    });

    test("Regeneration heals over time, per stack", () => {
        const { game, a, b } = startedDuel(["regen", "regen"], []);
        a.health = 50;
        b.health = 50;
        game.step(5);
        expect(a.health - 50).toBeCloseTo(2 * AugmentValues.regen.perSecond * 5, 0);
        expect(b.health).toBe(50);
    });

    test("Vampirism returns a part of the damage dealt to enemies", () => {
        const { a, b } = startedDuel(["vampirism", "vampirism"], []);
        a.health = 40;
        const dealt = hit(b, a, 30);
        expect(dealt).toBeGreaterThan(0);
        expect(a.health).toBeCloseTo(40 + dealt * 2 * AugmentValues.vampirism.steal, 5);

        // no healing from hurting yourself, and the one without the augment gets nothing
        b.health = 60;
        hit(a, b, 30);
        expect(b.health).toBe(60);
    });

    test("Frostbite slows the enemy that was hit", () => {
        const { a, b } = startedDuel(["frostbite", "frostbite"], []);
        hit(b, a, 10);
        expect(b.frozen).toBe(true);
        expect(b.frozenTicker).toBeCloseTo(AugmentValues.frostbite.seconds + AugmentValues.frostbite.perStack, 5);
        // the attacker is not slowed, and the one without the augment slows nobody
        expect(a.frozen).toBe(false);
        hit(a, b, 10);
        expect(a.frozen).toBe(false);
    });

    test("Incendiary Rounds burn the enemy over time, ignoring armor", () => {
        const { game, a, b } = startedDuel(["burn"], []);
        hit(b, a, 10);
        const afterHit = b.health;
        game.step(1);
        const first = afterHit - b.health;
        expect(first).toBeCloseTo(AugmentValues.burn.dps, 0);
        game.step(AugmentValues.burn.seconds + 1);
        // it stops after `seconds`: the total is dps * seconds
        expect(afterHit - b.health).toBeCloseTo(AugmentValues.burn.dps * AugmentValues.burn.seconds, 0);
        const final = b.health;
        game.step(2);
        expect(b.health).toBe(final);
    });

    test("A kill by fire counts for the one that lit it", () => {
        const { game, a, b } = startedDuel(["burn"], []);
        b.health = 6;
        hit(b, a, 1);
        game.step(3);
        expect(b.dead).toBe(true);
        expect(a.kills).toBe(1);
    });

    test("Bloodlust heals and hastens after a kill", () => {
        const { a, b } = startedDuel(["bloodlust"], []);
        a.health = 40;
        hit(b, a, 999);
        expect(b.dead).toBe(true);
        expect(a.health).toBe(40 + AugmentValues.bloodlust.heal);
        expect(a.hasteType).toBe(GameConfig.HasteType.Takedown);
    });

    test("Death Blast explodes where the enemy fell, and does not hurt its owner at once", () => {
        const { game, a, b } = startedDuel(["death_blast"], []);
        const where = v2.copy(b.pos);
        hit(b, a, 999);
        expect(b.dead).toBe(true);

        const blast = game.explosionBarn.explosions.find((e) => e.type === "explosion_usas");
        expect(blast).toBeDefined();
        expect(blast!.pos).toEqual(where);
        expect(blast!.damageParams.source).toBe(a);

        // the explosion of the owner right after the kill does nothing to it
        const health = a.health;
        hit(a, a, 50, { isExplosion: true });
        expect(a.health).toBe(health);
    });

    test("Second Wind heals once when a hit leaves the player low", () => {
        const { a, b } = startedDuel(["second_wind"], []);
        a.health = 60;
        // not low yet
        const first = hit(a, b, 5);
        expect(a.health).toBeCloseTo(60 - first, 5);

        a.health = 30;
        const second = hit(a, b, 10);
        expect(a.health).toBeCloseTo(30 - second + AugmentValues.second_wind.heal, 5);

        // used up in this round
        a.health = 30;
        const third = hit(a, b, 10);
        expect(a.health).toBeCloseTo(30 - third, 5);
    });

    test("A new loadout replaces the augments, the stacks add up from the picks", () => {
        const { game, players } = createAugArena("1v1", [["fleet"], []]);
        const [a] = players.map((p) => join(game, p.joinToken, p.id));
        const rules = game.rules;

        a.recalculateSpeed(false);
        const one = a.speed;

        // the next round: the same player with one more stack
        rules.loadout(a, { ...players[0], augments: ["fleet", "fleet"] }, 0);
        a.recalculateSpeed(false);
        expect(a.speed / one).toBeCloseTo((1 + 2 * AugmentValues.fleet.speed) / (1 + AugmentValues.fleet.speed), 5);

        // a new match: no augments
        rules.loadout(a, { ...players[0], augments: [] }, 0);
        a.recalculateSpeed(false);
        expect(a.speed / one).toBeCloseTo(1 / (1 + AugmentValues.fleet.speed), 5);
        expect(augmentsOf(a)).toEqual([]);
    });

    test("The classic modes do not change", () => {
        const rules = getArenaRules("1v1");
        const base = { ...rules };
        expect(rules.augments).toBeUndefined();
        expect(base.loadout).toBe(getArenaRules("2v2").loadout);
        expect(getArenaRules("1v1", "normal").loadout).not.toBe(rules.loadout);
    });
});
