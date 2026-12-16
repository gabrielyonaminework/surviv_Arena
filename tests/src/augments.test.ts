import { afterEach, describe, expect, test, vi } from "vitest";
import {
    ArenaModeRules,
    getArenaRules,
    hasStartWindow,
    intermissionSeconds,
    lobbyRules,
    modeCapabilities,
    modeHasAugments,
} from "../../client/src/arena/arenaRules.ts";
import {
    type ArenaCtlMsg,
    type ArenaMode,
    ArenaModes,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
} from "../../client/src/arena/arenaTypes.ts";
import { augmentsOf, grantAugment } from "../../client/src/arena/augmentEffects.ts";
import {
    AUGMENT_INTERMISSION,
    AUGMENT_OFFER_SIZE,
    AugmentCatalog,
    AugmentDraft,
    augmentPool,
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
        // the usual ones (with Gun Training of the Gungame) and, apart, the 7 of the chaos profile
        const usual = AugmentCatalog.filter((a) => !a.chaos);
        expect(usual.length).toBeGreaterThanOrEqual(15);
        expect(usual.length).toBeLessThanOrEqual(20);
        expect(AugmentCatalog.filter((a) => a.chaos).map((a) => a.id)).toEqual([
            "glass_cannon",
            "executioner",
            "berserker",
            "thorns",
            "reload_shield",
            "bandoleer",
            "adrenal_surge",
        ]);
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
            // only the tags of the modes (`needs`, `forbids`, `chaos`) may come on top
            const tags = ["chaos", "forbids", "needs"];
            expect(Object.keys(augment).filter((k) => !tags.includes(k)).sort()).toEqual([
                "desc",
                "id",
                "kind",
                "max",
                "name",
            ]);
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
        // the augments that fit any mode, Gun Training needs the Gungame
        expect(seen.size).toBe(augmentPool([], "normal").length);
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
                expect(rules.augments?.triggers).toEqual(
                    option === "normal"
                        ? [{ on: "intermission", picks: 1 }]
                        : [{ on: "start", picks: 1 }, { on: "intermission", picks: 2 }],
                );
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

//
// The catalog of each mode
//

describe("Augment catalog by mode", () => {
    const augmentModes = ArenaModes.filter(modeHasAugments);

    test("The modes of the lobby that accept the option: the rounds, the deathmatches, the Gungame and the story", () => {
        expect(augmentModes).toEqual(["1v1", "2v2", "3v3", "1v1v1", "dm", "tdm", "gungame", "story"]);
    });

    test("The capabilities come from the rules of the mode", () => {
        const caps = (mode: ArenaMode) => modeCapabilities(ArenaModeRules[mode]).sort();
        expect(caps("1v1")).toEqual(["noRespawn"]);
        expect(caps("2v2")).toEqual(["noRespawn", "team"]);
        expect(caps("dm")).toEqual(["respawn"]);
        expect(caps("tdm")).toEqual(["respawn", "team"]);
        expect(caps("gungame")).toEqual(["levels", "noLoot", "respawn"]);
        expect(caps("story")).toEqual(["noRespawn", "pve", "team"]);
    });

    test("No augment of the pool of a mode breaks it, in any profile", () => {
        for (const mode of augmentModes) {
            for (const option of ["normal", "chaos"] as const) {
                const rules = getArenaRules(mode, option).augments!;
                const caps = modeCapabilities(ArenaModeRules[mode]);
                expect(rules.pool.length, `${mode} ${option}`).toBeGreaterThanOrEqual(AUGMENT_OFFER_SIZE);
                expect(rules.pool).toHaveNoDuplicates();
                for (const id of rules.pool) {
                    const def = getAugment(id)!;
                    for (const need of def.needs ?? []) expect(caps, `${mode} ${id}`).toContain(need);
                    for (const no of def.forbids ?? []) expect(caps, `${mode} ${id}`).not.toContain(no);
                    if (option === "normal") expect(def.chaos, `${mode} ${id}`).toBeFalsy();
                }
            }
        }
    });

    test("Gun Training is only for the mode where the weapon follows the level", () => {
        for (const mode of augmentModes) {
            const pool = getArenaRules(mode, "normal").augments!.pool;
            expect(pool.includes("gun_damage"), mode).toBe(mode === "gungame");
        }
    });

    test("The Gungame leaves out the weapon families and Death Blast, the chaos brings them back", () => {
        const normal = getArenaRules("gungame", "normal").augments!.pool;
        const chaos = getArenaRules("gungame", "chaos").augments!.pool;
        for (const id of ["smg_damage", "rifle_damage", "shotgun_damage", "death_blast"] as const) {
            expect(normal).not.toContain(id);
            expect(chaos).toContain(id);
        }
        // the rest of the catalog is there
        for (const id of ["tough", "vampirism", "second_wind", "gun_damage"] as const) expect(normal).toContain(id);
        // nothing else of the modes in rounds and deathmatches is left out
        for (const mode of ["1v1", "dm", "tdm"] as const) {
            expect(getArenaRules(mode, "normal").augments!.pool).toEqual(augmentPool([], "normal"));
        }
    });

    test("The augments that come back with every life are capped at 2 where there is a respawn", () => {
        for (const mode of ["dm", "tdm", "gungame"] as const) {
            const { limits } = getArenaRules(mode, "normal").augments!;
            expect(limits).toEqual({ grenadier: 2, supplies: 2, adrenaline: 2 });
            expect(canPickAugment(["grenadier", "grenadier"], "grenadier", limits)).toBe(false);
            expect(canPickAugment(["grenadier"], "grenadier", limits)).toBe(true);
            // the other augments keep their own limit
            expect(canPickAugment(["tough", "tough"], "tough", limits)).toBe(true);
            const offer = drawAugmentOffer(["grenadier", "grenadier"], seeded(2), 30, ["grenadier", "tough"], limits);
            expect(offer).toEqual(["tough"]);
        }
        expect(getArenaRules("1v1", "normal").augments!.limits).toEqual({});
    });

    test("Each mode runs its own triggers and limits", () => {
        const rules = (mode: ArenaMode) => getArenaRules(mode, "normal").augments!;
        expect(rules("1v1").triggers).toEqual([{ on: "intermission", picks: 1 }]);
        expect(rules("1v1").maxPicks).toBe(4);
        expect(rules("dm").triggers).toEqual([
            { on: "start", picks: 1 },
            { on: "kills", every: 5, picks: 1, scope: "player", max: 2 },
        ]);
        expect(rules("dm").maxPicks).toBe(3);
        expect(rules("tdm").triggers).toEqual([
            { on: "start", picks: 1 },
            { on: "kills", every: 4, picks: 1, scope: "team", max: 3 },
        ]);
        expect(rules("tdm").maxPicks).toBe(4);
        expect(rules("gungame").triggers).toEqual([
            { on: "start", picks: 1 },
            { on: "kills", every: 4, picks: 1, scope: "player", max: 2 },
        ]);
        expect(rules("gungame").maxPicks).toBe(3);
        for (const mode of ["dm", "tdm", "gungame"] as const) expect(rules(mode).pickSeconds).toBe(20);
    });

    test("The modes with a start trigger open a window before the first round", () => {
        for (const mode of ["dm", "tdm", "gungame"] as const) {
            const rules = getArenaRules(mode, "normal");
            expect(hasStartWindow(rules)).toBe(true);
            expect(intermissionSeconds(rules, 0)).toBe(AUGMENT_INTERMISSION);
            // no round to come after the only one: nothing between rounds
            expect(rules.intermission).toBeUndefined();
            expect(hasStartWindow(getArenaRules(mode))).toBe(false);
        }
        // the rounds have no choice before the first one, only between them
        expect(hasStartWindow(getArenaRules("1v1", "normal"))).toBe(false);
        expect(intermissionSeconds(getArenaRules("1v1", "normal"), 3)).toBe(AUGMENT_INTERMISSION);
        expect(intermissionSeconds(getArenaRules("1v1"), 3)).toBe(6);
    });
});

//
// The triggers and the queue of choices
//

describe("Augment triggers", () => {
    const draftFor = (mode: ArenaMode, now = () => 0) => {
        const draft = new AugmentDraft(seeded(3), now);
        draft.configure(getArenaRules(mode, "normal").augments);
        return draft;
    };
    const killsBy = (draft: AugmentDraft, killer: string, roster: Array<{ id: string; team: number }>, n = 1) => {
        const offered: string[][] = [];
        for (let i = 0; i < n; i++) offered.push(draft.event({ on: "kill", killer, victim: "x" }, roster));
        return offered;
    };
    const dm = ["p0", "p1", "p2", "p3"].map((id, team) => ({ id, team }));

    test("Deathmatch: a choice at the 5th and the 10th kill of the player, none at the 15th", () => {
        const draft = draftFor("dm");
        const offered = killsBy(draft, "p0", dm, 15);
        const at = offered.flatMap((who, i) => (who.length > 0 ? [i + 1] : []));
        // the 15th is out because of `max: 2`, and the choice of the 10th is also past `maxPicks`: start + 2
        expect(at).toEqual([5, 10]);
        expect(offered[4]).toEqual(["p0"]);
        expect(draft.view("p0").offer?.length).toBe(AUGMENT_OFFER_SIZE);
        // each player counts for itself
        expect(killsBy(draft, "p1", dm, 4).flat()).toEqual([]);
    });

    test("The choice of a kill has a time and, past it, one of the options is taken", () => {
        let now = 1000;
        const draft = draftFor("dm", () => now);
        killsBy(draft, "p0", dm, 5);
        const offer = draft.view("p0").offer!;
        expect(draft.view("p0").seconds).toBe(20);

        now += 19_000;
        expect(draft.expire()).toEqual([]);
        expect(draft.view("p0").seconds).toBe(1);
        now += 1000;
        expect(draft.expire()).toEqual(["p0"]);
        expect(offer).toContain(draft.pickedBy("p0")[0]);
        expect(draft.view("p0")).toEqual({ picked: draft.pickedBy("p0") });
        // nothing left to expire
        now += 60_000;
        expect(draft.expire()).toEqual([]);
    });

    test("A choice without a time (`start`, between rounds) never expires", () => {
        let now = 0;
        const draft = draftFor("dm", () => now);
        draft.offer(["p0"]);
        expect(draft.view("p0").seconds).toBeUndefined();
        now += 10 * 60_000;
        expect(draft.expire()).toEqual([]);
        expect(draft.view("p0").offer).toBeDefined();
    });

    test("Team Deathmatch: every 4 kills of the team offer one choice to each player of the team", () => {
        const draft = draftFor("tdm");
        const roster = [
            { id: "a1", team: 0 },
            { id: "a2", team: 0 },
            { id: "a3", team: 0 },
            { id: "b1", team: 1 },
            { id: "b2", team: 1 },
            { id: "b3", team: 1 },
        ];
        // the kills of the team add up, whoever makes them
        expect(killsBy(draft, "a1", roster, 2).flat()).toEqual([]);
        expect(killsBy(draft, "a2", roster, 1).flat()).toEqual([]);
        expect(killsBy(draft, "a3", roster, 1)[0].sort()).toEqual(["a1", "a2", "a3"]);
        for (const id of ["a1", "a2", "a3"]) expect(draft.view(id).offer).toBeDefined();
        // the other team has nothing, and its own count is separate
        for (const id of ["b1", "b2", "b3"]) expect(draft.view(id)).toEqual({ picked: [] });
        expect(killsBy(draft, "b1", roster, 3).flat()).toEqual([]);
        expect(killsBy(draft, "b2", roster, 1)[0].sort()).toEqual(["b1", "b2", "b3"]);
        // the 8th and the 12th of team 0, and no more
        const more = killsBy(draft, "a1", roster, 8).map((who) => who.length);
        expect(more).toEqual([0, 0, 0, 3, 0, 0, 0, 3]);
        expect(killsBy(draft, "a1", roster, 4).flat()).toEqual([]);
    });

    test("Gungame: a choice at the 4th and the 8th kill", () => {
        const draft = draftFor("gungame");
        const roster = ["p0", "p1"].map((id, team) => ({ id, team }));
        const at = killsBy(draft, "p0", roster, 12).flatMap((who, i) => (who.length > 0 ? [i + 1] : []));
        expect(at).toEqual([4, 8]);
    });

    test("A kill is also a death for the victim, and the deaths trigger counts it", () => {
        const draft = new AugmentDraft(seeded(1), () => 0);
        draft.configure({
            ...getArenaRules("dm", "normal").augments!,
            triggers: [{ on: "deaths", every: 2, picks: 1, max: 2 }],
        });
        const die = () => draft.event({ on: "kill", killer: "p1", victim: "p0" }, dm);
        expect([die(), die(), die(), die(), die()].map((who) => who.length)).toEqual([0, 1, 0, 1, 0]);
        // a death by the gas has no killer and counts the same
        const gas = new AugmentDraft(seeded(1), () => 0);
        gas.configure({ ...getArenaRules("dm", "normal").augments!, triggers: [{ on: "deaths", every: 1, picks: 1 }] });
        expect(gas.event({ on: "kill", victim: "p2" }, dm)).toEqual(["p2"]);
    });

    test("A player has at most `maxPicks` choices in the match, counting the picks and the open ones", () => {
        const draft = draftFor("dm");
        for (let i = 0; i < 6; i++) {
            draft.offer(["p0"]);
            draft.autoPick();
        }
        expect(draft.pickedBy("p0").length).toBe(3);
        draft.offer(["p0"]);
        expect(draft.view("p0").offer).toBeUndefined();
    });

    test("At most 2 choices wait, a third decides the oldest one at random", () => {
        const draft = new AugmentDraft(seeded(8), () => 0);
        draft.configure({ ...getArenaRules("dm", "normal").augments!, maxPicks: 10 });
        draft.offer(["p0"], 3);
        expect(draft.pending("p0")).toBe(2);
        expect(draft.pickedBy("p0").length).toBe(1);
        expect(draft.view("p0").queued).toBe(1);
        // picking opens the one that waited, with options drawn now
        const first = draft.view("p0").offer!;
        expect(draft.pick("p0", first[0])).toBe(true);
        expect(draft.view("p0").offer).toBeDefined();
        expect(draft.view("p0").queued).toBeUndefined();
        expect(draft.pending("p0")).toBe(1);
    });

    test("The options come from the pool of the mode, never from outside it", () => {
        const draft = draftFor("gungame");
        const pool = getArenaRules("gungame", "normal").augments!.pool;
        for (let i = 0; i < 40; i++) {
            draft.reset();
            draft.offer(["p0"]);
            for (const id of draft.view("p0").offer!) expect(pool).toContain(id);
        }
    });

    test("The overtime and the bots: everything open is decided at once", () => {
        const draft = draftFor("dm");
        draft.offer(["p0", "p1"]);
        expect(draft.autoPickPlayer("p0")).toBe(true);
        expect(draft.autoPickPlayer("p0")).toBe(false);
        expect(draft.pickedBy("p0").length).toBe(1);
        expect(draft.autoPick()).toEqual(["p1"]);
    });

    test("A mode without rules offers nothing to count", () => {
        const draft = new AugmentDraft(seeded(1));
        expect(draft.event({ on: "kill", killer: "p0", victim: "p1" }, dm)).toEqual([]);
        draft.configure(getArenaRules("1v1", "normal").augments);
        expect(draft.event({ on: "kill", killer: "p0", victim: "p1" }, dm)).toEqual([]);
        expect(draft.event({ on: "overtime" }, dm)).toEqual([]);
    });

    test("Only the owner can know what was offered: the others' views stay as they were", () => {
        const draft = draftFor("tdm");
        const roster = [
            { id: "a1", team: 0 },
            { id: "a2", team: 0 },
            { id: "b1", team: 1 },
            { id: "b2", team: 1 },
        ];
        killsBy(draft, "a1", roster, 4);
        const message = (id: string): ArenaCtlMsg => ({ t: "augments", view: draft.view(id) });
        // the message of an opponent, spectator or anybody else has no trace of the team's options
        const teamOffer = draft.view("a1").offer!;
        expect(teamOffer.length).toBe(AUGMENT_OFFER_SIZE);
        for (const id of ["b1", "b2", "nobody"]) {
            expect(JSON.parse(JSON.stringify(message(id)))).toEqual({ t: "augments", view: { picked: [] } });
        }
        // a teammate has its own draw, and picking one of the options of another player does nothing
        const own = draft.view("a2").offer!;
        const foreign = teamOffer.find((id) => !own.includes(id));
        if (foreign) expect(draft.pick("a2", foreign)).toBe(false);
        expect(draft.pick("b1", teamOffer[0])).toBe(false);
    });
});

//
// What the game tells the session and what the session tells the game
//

describe("Augments in the middle of a round", () => {
    function startedMatch(mode: ArenaMode, augments: string[][] = [], option: AugmentRoomOption = "normal") {
        const arena = createAugArena(mode, augments, option);
        const joined = arena.players.map((p) => join(arena.game, p.joinToken, p.id));
        // past the countdown and the protection of the start of the round
        arena.game.step(3.5 + arena.game.rules.spawnProtection + 0.5);
        expect(arena.game.started).toBe(true);
        const events: Array<Parameters<ArenaGame["onAugmentEvent"]>[0]> = [];
        arena.game.onAugmentEvent = (event) => events.push(event);
        return { ...arena, joined, events };
    }

    test("A kill against another team is reported with the killer and the victim", () => {
        const { joined: [a, b], events } = startedMatch("dm");
        hit(b, a, 999);
        expect(b.dead).toBe(true);
        expect(events).toEqual([{ on: "kill", killer: "p0", victim: "p1" }]);
    });

    test("A death with no killer (the gas, itself) is reported without a killer", () => {
        const { joined: [a, b], events } = startedMatch("dm");
        hit(a, a, 999);
        expect(a.dead).toBe(true);
        hit(b, b, 999, { damageType: GameConfig.DamageType.Gas, source: undefined });
        expect(events).toEqual([
            { on: "kill", killer: undefined, victim: "p0" },
            { on: "kill", killer: undefined, victim: "p1" },
        ]);
    });

    test("On a team, the kill counts when the enemy dies and not for a teammate", () => {
        const { joined, events } = startedMatch("tdm");
        // teams of 3: players 0 to 2 against 3 to 5
        hit(joined[1], joined[0], 999);
        for (let i = 0; i < 100 && !joined[1].dead; i++) {
            hit(joined[1], joined[0], 999);
            joined[1].game.step(0.1);
        }
        expect(events.length).toBe(0);
        for (let i = 0; i < 100 && !joined[3].dead; i++) {
            hit(joined[3], joined[0], 999);
            joined[3].game.step(0.1);
        }
        expect(joined[3].dead).toBe(true);
        expect(events).toEqual([{ on: "kill", killer: "p0", victim: "p3" }]);
    });

    test("Nothing is reported when the room has no augments, or after the round is over", () => {
        const off = startedMatch("dm", [], "off");
        hit(off.joined[1], off.joined[0], 999);
        expect(off.events).toEqual([]);

        const { game, joined, events } = startedMatch("dm");
        game.over = true;
        hit(joined[1], joined[0], 999);
        expect(events).toEqual([]);
    });

    test("The overtime is reported once and no kill counts in it", () => {
        const { game, joined, events } = startedMatch("dm");
        // two players tied at the top when the time is up
        hit(joined[2], joined[0], 999);
        hit(joined[3], joined[1], 999);
        game.step(ArenaModeRules.dm.timeLimit! - game.startedTime + 0.5);
        expect(game.overtime).toBe(true);
        expect(events.filter((e) => e.on === "overtime").length).toBe(1);
        const before = events.length;
        for (let i = 0; i < 50 && !joined[1].dead; i++) {
            hit(joined[1], joined[0], 999);
            game.step(0.1);
        }
        expect(events.length).toBe(before);
    });

    test("Giving an augment in the middle of the life does not reset what the player has", () => {
        const { game, joined: [a, b] } = startedMatch("dm", [["second_wind", "tough"], ["burn"]]);

        // Second Wind already used: a new augment does not charge it again
        a.health = 30;
        hit(a, b, 10);
        a.health = 30;
        const noWind = hit(a, b, 10);
        expect(a.health).toBeCloseTo(30 - noWind, 5);

        // a burning player keeps burning
        hit(a, b, 1);
        const burning = a.health;
        game.setAugments("p0", ["second_wind", "tough", "fleet"]);
        expect(augmentsOf(a)).toEqual(["second_wind", "tough", "fleet"]);
        game.step(1);
        expect(burning - a.health).toBeGreaterThan(AugmentValues.burn.dps / 2);

        // and it is still used up
        a.health = 30;
        const stillNoWind = hit(a, b, 10);
        expect(a.health).toBeCloseTo(30 - stillNoWind, 5);
    });

    test("The new augment works at once, the old ones stay", () => {
        const { game, joined: [a, b] } = startedMatch("dm", [["tough"], []]);
        a.recalculateSpeed(false);
        b.recalculateSpeed(false);
        const base = b.speed;
        expect(a.speed).toBeCloseTo(base, 5);

        game.setAugments("p0", ["tough", "fleet"]);
        a.recalculateSpeed(false);
        expect(a.speed / base).toBeCloseTo(1 + AugmentValues.fleet.speed, 5);
        // Thick Skin is still there
        const reduced = hit(a, b, 40) / hit(b, a, 40);
        expect(reduced).toBeCloseTo(1 - AugmentValues.tough.reduction, 5);
        // the same list again gives nothing twice
        game.setAugments("p0", ["tough", "fleet"]);
        a.recalculateSpeed(false);
        expect(a.speed / base).toBeCloseTo(1 + AugmentValues.fleet.speed, 5);
    });

    test("What an augment gives at the start of a round is given on the spot", () => {
        const { game, joined: [a] } = startedMatch("dm");
        const bandages = a.invManager.get("bandage");
        const frags = a.invManager.get("frag");
        game.setAugments("p0", ["adrenaline"]);
        expect(a.boost).toBe(AugmentValues.adrenaline.boost);
        game.setAugments("p0", ["adrenaline", "supplies", "grenadier"]);
        expect(a.invManager.get("bandage")).toBe(
            Math.min(bandages + AugmentValues.supplies.bandage, a.invManager.getMaxCapacity("bandage")),
        );
        expect(a.invManager.get("frag")).toBe(
            Math.min(frags + AugmentValues.grenadier.frag, a.invManager.getMaxCapacity("frag")),
        );
        // the adrenaline of before is not given again
        expect(a.boost).toBe(AugmentValues.adrenaline.boost);
    });

    test("A player waiting to respawn gets the list when it comes back, with the loadout", () => {
        const { game, joined: [a, b] } = startedMatch("dm");
        hit(a, b, 999);
        expect(a.dead).toBe(true);
        game.setAugments("p0", ["fleet", "regen"]);
        // nothing is given to the dead
        expect(augmentsOf(a)).toEqual([]);
        game.step(4);
        expect(a.dead).toBe(false);
        expect(augmentsOf(a)).toEqual(["fleet", "regen"]);
    });

    test("setAugments with a player that is not there does nothing", () => {
        const { game } = startedMatch("dm");
        expect(() => game.setAugments("nobody", ["fleet"])).not.toThrow();
    });

    test("grantAugment adds one stack and keeps the state of the player", () => {
        const { joined: [a] } = startedMatch("dm", [["fleet"]]);
        grantAugment(a, "fleet");
        expect(augmentsOf(a)).toEqual(["fleet", "fleet"]);
    });

    test("Second Wind given in the middle of a life is a new use", () => {
        const { game, joined: [a, b] } = startedMatch("dm", [[], []]);
        game.setAugments("p0", ["second_wind"]);
        a.health = 30;
        const healed = hit(a, b, 10);
        expect(a.health).toBeCloseTo(30 - healed + AugmentValues.second_wind.heal, 5);
    });

    test("The Gungame loadout gives the augments, and the weapon of the level stays", () => {
        const { game, joined: [a, b] } = startedMatch("gungame", [["fleet", "gun_damage"], []]);
        expect(augmentsOf(a)).toEqual(["fleet", "gun_damage"]);
        expect(a.weapons[GameConfig.WeaponSlot.Primary].type).toBe(game.rules.levels!.weapons[0]);
        a.recalculateSpeed(false);
        b.recalculateSpeed(false);
        expect(a.speed / b.speed).toBeCloseTo(1 + AugmentValues.fleet.speed, 5);
    });

    test("Gun Training raises the damage with any gun, not with the knife", () => {
        vi.spyOn(Math, "random").mockReturnValue(0.99);
        const { joined: [a, b] } = startedMatch("gungame", [["gun_damage", "gun_damage"], []]);
        const boosted = hit(b, a, 20, { gameSourceType: "mp5" });
        const plain = hit(a, b, 20, { gameSourceType: "mp5" });
        expect(boosted / plain).toBeCloseTo(1 + 2 * AugmentValues.gun_damage.bonus, 5);
        const knife = hit(b, a, 20, { gameSourceType: "bowie" }) / hit(a, b, 20, { gameSourceType: "bowie" });
        expect(knife).toBeCloseTo(1, 5);
    });

    test("The augments reach the deathmatch kit at every respawn", () => {
        const { game, joined: [a, b] } = startedMatch("dm", [["adrenaline"], []]);
        hit(a, b, 999);
        // the adrenaline goes with the life
        expect(a.boost).toBe(0);
        game.step(4);
        expect(a.dead).toBe(false);
        // it fades a little each second, so it is a bit under what it started with
        expect(a.boost).toBeGreaterThan(AugmentValues.adrenaline.boost - 8);
    });
});
