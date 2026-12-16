/**
 * Augments of the arena modes with augments (M3): the catalog, the draw of the 3 options and
 * the private state of a match (what each player picked and is being offered).
 *
 * Kept free of DOM / node / server imports so the host session, the UI and the tests can all
 * import it. What each augment does in the game is in `augmentEffects.ts`.
 *
 * To add, remove or tune an augment: edit `AugmentValues` (the numbers) and `AugmentCatalog` (the
 * list the players see), then the effect in `augmentEffects.ts`. The ids are the keys of
 * `AugmentValues`, and the tests check that every catalog entry has its numbers and its effect.
 */

/** Options a player is offered each time, it picks one */
export const AUGMENT_OFFER_SIZE = 3;
/** Seconds between two rounds of a mode with augments, the time the players have to choose */
export const AUGMENT_INTERMISSION = 15;

/** Profile of the augments of a match: the usual ones, or the stranger and stronger ones (chaos) */
export type AugmentProfile = "normal" | "chaos";

/**
 * What the host of the room picks in the lobby, in any mode that accepts augments: no augments,
 * or one of the profiles. The room shows it to everybody, only what each player is offered and
 * picks stays secret.
 */
export type AugmentRoomOption = "off" | AugmentProfile;

export const AugmentRoomOptions: readonly AugmentRoomOption[] = ["off", "normal", "chaos"];

export function isAugmentRoomOption(option: unknown): option is AugmentRoomOption {
    return AugmentRoomOptions.includes(option as AugmentRoomOption);
}

/** The lobby selector goes off -> normal -> chaos -> off, one click at a time */
export function nextAugmentOption(option: AugmentRoomOption): AugmentRoomOption {
    return AugmentRoomOptions[(AugmentRoomOptions.indexOf(option) + 1) % AugmentRoomOptions.length];
}

/** When a player is offered a choice of augments */
export type AugmentTrigger =
    /** between the rounds (only on the modes with more than one round) */
    { on: "intermission"; picks: number };

/** How a mode runs the augments (`ArenaRules.augments`, already resolved for the profile of the room) */
export interface ArenaAugmentRules {
    profile: AugmentProfile;
    triggers: AugmentTrigger[];
    /** seconds to choose, whoever does not gets one of the options at random */
    chooseSeconds: number;
}

/** What a mode declares: the rules of the normal profile and what the chaos profile changes */
export interface ArenaAugmentModeRules {
    normal: Omit<ArenaAugmentRules, "profile">;
    chaos?: Partial<Omit<ArenaAugmentRules, "profile">>;
}

/** The rules a mode runs with in the profile of the room */
export function resolveAugmentRules(mode: ArenaAugmentModeRules, profile: AugmentProfile): ArenaAugmentRules {
    return { ...mode.normal, ...(profile === "chaos" ? mode.chaos : undefined), profile };
}

/** Ammo that each weapon family of the "damage" augments uses (see `ammo` of the gun defs) */
export const AUGMENT_AMMO_GROUPS = {
    smg: ["9mm", "45acp", "50AE"],
    rifle: ["556mm", "762mm", "308sub"],
    shotgun: ["12gauge"],
} as const;

/**
 * The numbers of each augment, per stack unless said otherwise. Change them here, the
 * descriptions on the screen are built from them.
 */
export const AugmentValues = {
    // attributes
    /** fraction of the damage taken that is ignored (bullets and explosions, not gas) */
    tough: { reduction: 0.08 },
    /** fraction of the explosion damage taken that is ignored, on top of `tough` */
    blast_ward: { reduction: 0.3 },
    /** fraction of speed added */
    fleet: { speed: 0.06 },
    /** adrenaline (0-100) at the start of the round */
    adrenaline: { boost: 25 },
    /** fraction taken off the reload time */
    quick_hands: { reduction: 0.15 },
    /** fraction taken off the time to use a healing item */
    quick_heal: { reduction: 0.25 },
    /** fraction of damage added with a gun of the family */
    smg_damage: { bonus: 0.1 },
    rifle_damage: { bonus: 0.1 },
    shotgun_damage: { bonus: 0.1 },
    /** items added to the kit at the start of the round (up to what the backpack holds) */
    supplies: { bandage: 5, healthkit: 1 },
    grenadier: { frag: 1 },
    /** health per second */
    regen: { perSecond: 0.6 },
    // effects
    /** fraction of the damage dealt to enemies that comes back as health */
    vampirism: { steal: 0.1 },
    /** seconds an enemy is slowed (the game's frozen state) after being hit: base + per extra stack */
    frostbite: { seconds: 0.6, perStack: 0.4 },
    /** enemy burns for `seconds`, taking `dps` per second (renewed by every hit, not added) */
    burn: { dps: 4, seconds: 3 },
    /** on a kill: health, and `haste` seconds of speed */
    bloodlust: { heal: 25, haste: 2 },
    /** on a kill: a small explosion where the victim was, at most once per `cooldown` seconds */
    death_blast: { cooldown: 1 },
    /** once per round and stack: when a hit leaves you below `below` health, you heal `heal` */
    second_wind: { below: 25, heal: 35 },
} as const;

export type AugmentId = keyof typeof AugmentValues;

export interface AugmentDef {
    id: AugmentId;
    name: string;
    /** what one stack does, shown on the choice card */
    desc: string;
    /** most times the same augment can be picked in a match */
    max: number;
    kind: "attribute" | "effect";
}

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;
const V = AugmentValues;

export const AugmentCatalog: AugmentDef[] = [
    {
        id: "tough",
        name: "Thick Skin",
        desc: `Take ${pct(V.tough.reduction)} less damage`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "blast_ward",
        name: "Blast Ward",
        desc: `Take ${pct(V.blast_ward.reduction)} less explosion damage`,
        max: 2,
        kind: "attribute",
    },
    { id: "fleet", name: "Fleet Foot", desc: `Move ${pct(V.fleet.speed)} faster`, max: 3, kind: "attribute" },
    {
        id: "adrenaline",
        name: "Adrenaline Rush",
        desc: `Start every round with ${V.adrenaline.boost} adrenaline`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "quick_hands",
        name: "Quick Hands",
        desc: `Reload ${pct(V.quick_hands.reduction)} faster`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "quick_heal",
        name: "Field Medic",
        desc: `Use healing items ${pct(V.quick_heal.reduction)} faster`,
        max: 2,
        kind: "attribute",
    },
    {
        id: "smg_damage",
        name: "SMG Training",
        desc: `+${pct(V.smg_damage.bonus)} damage with 9mm, .45 ACP and .50 AE guns`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "rifle_damage",
        name: "Rifle Training",
        desc: `+${pct(V.rifle_damage.bonus)} damage with 5.56, 7.62 and .308 guns`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "shotgun_damage",
        name: "Shotgun Training",
        desc: `+${pct(V.shotgun_damage.bonus)} damage with 12 gauge guns`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "supplies",
        name: "Supply Cache",
        desc: `Start every round with +${V.supplies.bandage} bandages and +${V.supplies.healthkit} medkit`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "grenadier",
        name: "Grenadier",
        desc: `Start every round with +${V.grenadier.frag} frag grenade`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "regen",
        name: "Regeneration",
        desc: `Heal ${V.regen.perSecond} health per second`,
        max: 3,
        kind: "attribute",
    },
    {
        id: "vampirism",
        name: "Vampirism",
        desc: `Heal ${pct(V.vampirism.steal)} of the damage you deal`,
        max: 3,
        kind: "effect",
    },
    {
        id: "frostbite",
        name: "Frostbite",
        desc: `Your hits slow the enemy for ${V.frostbite.seconds}s (+${V.frostbite.perStack}s per extra stack)`,
        max: 2,
        kind: "effect",
    },
    {
        id: "burn",
        name: "Incendiary Rounds",
        desc: `Your hits set the enemy on fire: ${V.burn.dps} damage per second for ${V.burn.seconds}s`,
        max: 2,
        kind: "effect",
    },
    {
        id: "bloodlust",
        name: "Bloodlust",
        desc: `Kills heal ${V.bloodlust.heal} health and give ${V.bloodlust.haste}s of haste`,
        max: 2,
        kind: "effect",
    },
    {
        id: "death_blast",
        name: "Death Blast",
        desc: "Kills blow up where the enemy fell",
        max: 1,
        kind: "effect",
    },
    {
        id: "second_wind",
        name: "Second Wind",
        desc: `Once per round, when a hit leaves you under ${V.second_wind.below} health, heal ${V.second_wind.heal}`,
        max: 2,
        kind: "effect",
    },
];

export function getAugment(id: string): AugmentDef | undefined {
    return AugmentCatalog.find((a) => a.id === id);
}

export function isAugmentId(id: unknown): id is AugmentId {
    return typeof id === "string" && getAugment(id) !== undefined;
}

/** How many times `id` is in the list of picks */
export function augmentStacks(picked: readonly string[], id: string) {
    return picked.filter((p) => p === id).length;
}

/** false for an unknown augment or one that reached its stack limit */
export function canPickAugment(picked: readonly string[], id: string) {
    const def = getAugment(id);
    return def !== undefined && augmentStacks(picked, id) < def.max;
}

/**
 * Draws `count` different augments the player can still pick (not at the stack limit), or fewer
 * when there are fewer. `rng` returns a number in [0, 1), like `Math.random`.
 */
export function drawAugmentOffer(picked: readonly string[], rng = Math.random, count = AUGMENT_OFFER_SIZE) {
    const pool = AugmentCatalog.filter((a) => canPickAugment(picked, a.id)).map((a) => a.id);
    const offer: AugmentId[] = [];
    while (offer.length < count && pool.length > 0) {
        offer.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    }
    return offer;
}

/** What a player knows about its own augments: the picks and, between rounds, the options */
export interface ArenaAugmentView {
    picked: string[];
    /** the 3 options still to choose from, undefined when there is nothing to choose */
    offer?: string[];
}

/**
 * Private state of the augments of a match, kept by the host and nowhere else. Players get only
 * their own `view`: the lobby state that goes to everybody has no augments in it.
 */
export class AugmentDraft {
    private picked = new Map<string, string[]>();
    private offers = new Map<string, string[]>();

    constructor(private rng: () => number = Math.random) {}

    /** a new match: everything goes away */
    reset() {
        this.picked.clear();
        this.offers.clear();
    }

    remove(playerId: string) {
        this.picked.delete(playerId);
        this.offers.delete(playerId);
    }

    pickedBy(playerId: string): string[] {
        return [...(this.picked.get(playerId) ?? [])];
    }

    /** gives each player 3 options to choose from, replacing the ones not chosen yet */
    offer(playerIds: readonly string[]) {
        for (const id of playerIds) {
            this.offers.set(id, drawAugmentOffer(this.pickedBy(id), this.rng));
        }
    }

    /** the player takes one of its options. Returns false for anything else */
    pick(playerId: string, augmentId: string) {
        const offer = this.offers.get(playerId);
        if (!offer?.includes(augmentId) || !canPickAugment(this.pickedBy(playerId), augmentId)) return false;
        this.picked.set(playerId, [...this.pickedBy(playerId), augmentId]);
        this.offers.delete(playerId);
        return true;
    }

    /** the time is up: whoever did not choose gets one of its options at random. Returns who */
    autoPick(): string[] {
        const auto: string[] = [];
        for (const [playerId, offer] of this.offers) {
            if (offer.length === 0) {
                this.offers.delete(playerId);
                continue;
            }
            this.pick(playerId, offer[Math.floor(this.rng() * offer.length)]);
            auto.push(playerId);
        }
        return auto;
    }

    /** What this player (and only this player) may know */
    view(playerId: string): ArenaAugmentView {
        const offer = this.offers.get(playerId);
        return {
            picked: this.pickedBy(playerId),
            ...(offer && offer.length > 0 ? { offer: [...offer] } : {}),
        };
    }
}
