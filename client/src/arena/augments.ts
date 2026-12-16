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

/**
 * When a player is offered a choice of augments (`picks` choices, one after the other). The counters of
 * `kills` and `deaths` count what happens in the round, `every` is how many it takes for each choice and
 * `max` how many times the trigger can fire in the match.
 */
export type AugmentTrigger =
    /** before the first round, in a window of `ArenaAugmentRules.chooseSeconds` */
    | { on: "start"; picks: number }
    /** between the rounds (only on the modes with more than one round) */
    | { on: "intermission"; picks: number }
    /** every `every` kills against other teams, of the player or of its whole team (each member is offered) */
    | { on: "kills"; every: number; picks: number; scope: "player" | "team"; max?: number }
    /** every `every` deaths of the player (helps who is losing) */
    | { on: "deaths"; every: number; picks: number; max?: number }
    /** each time the squad reaches a checkpoint of the map (the story), for every player */
    | { on: "checkpoint"; picks: number };

/** What a mode has that makes an augment fit it or not (see `AugmentDef.needs` and `forbids`) */
export type ModeCapability =
    /** the dead come back in the same match */
    | "respawn"
    /** one life per round (or per mission) */
    | "noRespawn"
    /** the weapon follows the level of the player (Gungame) */
    | "levels"
    /** nothing is picked up or dropped */
    | "noLoot"
    /** against zombies or bots on the same side, not against players */
    | "pve"
    /** the teams have more than one player */
    | "team";

/** How a mode runs the augments (`ArenaRules.augments`, already resolved for the profile of the room) */
export interface ArenaAugmentRules {
    profile: AugmentProfile;
    triggers: AugmentTrigger[];
    /** seconds of the window before a round, to choose (the `start` and `intermission` triggers) */
    chooseSeconds?: number;
    /**
     * seconds to choose in the middle of a match (`kills` and `deaths`), whoever does not gets one of the
     * options at random. undefined: the choice stays open until the player makes it
     */
    pickSeconds?: number;
    /** most choices a player can have in a match, whatever the triggers say */
    maxPicks: number;
    /**
     * the players of a team see the augments each one picked (not the options), for the co-op mode where
     * there is no human opponent to hide them from
     */
    teamSees?: boolean;
    /** the augments this mode offers: the catalog without what does not fit the mode (`augmentPool`) */
    pool: AugmentId[];
    /** lower limit of stacks than the `max` of the augment, in this mode */
    limits: Partial<Record<AugmentId, number>>;
}

/** What a mode declares: the rules of the normal profile and what the chaos profile changes */
export interface ArenaAugmentModeRules {
    normal: Omit<ArenaAugmentRules, "profile" | "pool">;
    chaos?: Partial<Omit<ArenaAugmentRules, "profile" | "pool">>;
    /** augments that work in the mode but are not balanced for it, the normal profile leaves them out */
    exclude?: AugmentId[];
    /** what stays out in the chaos profile too: the ones that have nothing to do in the mode */
    chaosExclude?: AugmentId[];
}

/** Levels the chaos profile adds to the limit of the augments that are attributes */
export const CHAOS_EXTRA_STACKS = 1;

/** The augments that fit a mode with these capabilities and this profile, minus the ones left out */
export function augmentPool(
    capabilities: readonly ModeCapability[],
    profile: AugmentProfile,
    exclude: readonly AugmentId[] = [],
): AugmentId[] {
    return AugmentCatalog.filter((def) => {
        if (def.chaos && profile !== "chaos") return false;
        if (def.needs?.some((need) => !capabilities.includes(need))) return false;
        if (def.forbids?.some((no) => capabilities.includes(no))) return false;
        return !exclude.includes(def.id);
    }).map((def) => def.id);
}

/** The rules a mode runs with in the profile of the room, for a mode with these capabilities */
export function resolveAugmentRules(
    mode: ArenaAugmentModeRules,
    profile: AugmentProfile,
    capabilities: readonly ModeCapability[],
): ArenaAugmentRules {
    const rules = { ...mode.normal, ...(profile === "chaos" ? mode.chaos : undefined) };
    // the soft exclusions are for the normal profile, chaos brings them back (but for what the mode cannot use)
    const exclude = profile === "chaos" ? mode.chaosExclude : mode.exclude;
    const limits = { ...rules.limits };
    if (profile === "chaos") {
        // higher ceilings: one more level of every attribute, unless the mode sets its own limit
        for (const def of AugmentCatalog) {
            if (def.kind === "attribute" && limits[def.id] === undefined) limits[def.id] = def.max + CHAOS_EXTRA_STACKS;
        }
    }
    return { ...rules, limits, profile, pool: augmentPool(capabilities, profile, exclude) };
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
    /** fraction of damage added with any gun, for the Gungame where the weapon changes at every kill */
    gun_damage: { bonus: 0.06 },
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
    // chaos (only in the chaos profile, see `AugmentDef.chaos`)
    /** fraction of damage added to what you deal and to what you take (hits and explosions, not gas) */
    glass_cannon: { dealt: 0.3, taken: 0.2 },
    /** fraction of damage added against an enemy under `below` health */
    executioner: { bonus: 0.25, below: 40 },
    /** fraction of damage added when your health is at 0, fading to nothing at full health */
    berserker: { maxBonus: 0.4 },
    /** fraction of the damage of a bullet or a blow that goes back to who dealt it (not explosions, not gas) */
    thorns: { reflect: 0.15 },
    /** seconds of protection when you start to reload, at most once per `cooldown` seconds */
    reload_shield: { seconds: 0.5, cooldown: 8 },
    /** frag grenades given on every kill (up to what the backpack holds) */
    bandoleer: { frag: 1 },
    /** when a hit takes you under `below` health: `seconds` of haste, at most once per `cooldown` seconds */
    adrenal_surge: { below: 50, seconds: 3, cooldown: 12 },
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
    /** the mode must have all of these, or the augment is not offered in it */
    needs?: ModeCapability[];
    /** the mode must have none of these: the augment would break it */
    forbids?: ModeCapability[];
    /** only in the chaos profile */
    chaos?: boolean;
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
        id: "gun_damage",
        name: "Gun Training",
        desc: `+${pct(V.gun_damage.bonus)} damage with any gun`,
        max: 3,
        kind: "attribute",
        needs: ["levels"],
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
    // the chaos ones: stronger or stranger, only in the chaos profile
    {
        id: "glass_cannon",
        name: "Glass Cannon",
        desc: `Deal ${pct(V.glass_cannon.dealt)} more damage, take ${pct(V.glass_cannon.taken)} more`,
        max: 2,
        kind: "effect",
        chaos: true,
    },
    {
        id: "executioner",
        name: "Executioner",
        desc: `+${pct(V.executioner.bonus)} damage against enemies under ${V.executioner.below}% health`,
        max: 2,
        kind: "effect",
        chaos: true,
    },
    {
        id: "berserker",
        name: "Berserker",
        desc: `The lower your health, the more damage you deal: up to +${pct(V.berserker.maxBonus)}`,
        max: 2,
        kind: "effect",
        chaos: true,
    },
    {
        id: "thorns",
        name: "Thorns",
        desc: `${pct(V.thorns.reflect)} of the bullet and melee damage you take goes back to who dealt it`,
        max: 2,
        kind: "effect",
        chaos: true,
    },
    {
        id: "reload_shield",
        name: "Reload Shield",
        desc:
            `Starting a reload protects you for ${V.reload_shield.seconds}s (once every ${V.reload_shield.cooldown}s)`,
        max: 1,
        kind: "effect",
        chaos: true,
    },
    {
        id: "bandoleer",
        name: "Bandoleer",
        desc: `Every kill gives you ${V.bandoleer.frag} frag grenade`,
        max: 2,
        kind: "effect",
        chaos: true,
    },
    {
        id: "adrenal_surge",
        name: "Adrenal Surge",
        desc:
            `When a hit takes you under ${V.adrenal_surge.below} health, haste for ${V.adrenal_surge.seconds}s (once every ${V.adrenal_surge.cooldown}s)`,
        max: 1,
        kind: "effect",
        chaos: true,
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

/** Most times `id` can be picked: the `max` of the augment, or the limit the mode set for it (`limits`) */
export function augmentLimit(id: string, limits: Partial<Record<string, number>> = {}) {
    const def = getAugment(id);
    return def ? limits[id] ?? def.max : 0;
}

/** false for an unknown augment or one that reached its stack limit */
export function canPickAugment(picked: readonly string[], id: string, limits?: Partial<Record<string, number>>) {
    return augmentStacks(picked, id) < augmentLimit(id, limits);
}

/**
 * Draws `count` different augments of `pool` the player can still pick (not at the stack limit), or fewer
 * when there are fewer. `rng` returns a number in [0, 1), like `Math.random`. Without a `pool`, the
 * augments that fit any mode.
 */
export function drawAugmentOffer(
    picked: readonly string[],
    rng = Math.random,
    count = AUGMENT_OFFER_SIZE,
    pool: readonly AugmentId[] = augmentPool([], "normal"),
    limits?: Partial<Record<string, number>>,
    chaosCard = false,
) {
    const left = pool.filter((id) => canPickAugment(picked, id, limits));
    const offer: AugmentId[] = [];
    while (offer.length < count && left.length > 0) {
        offer.push(left.splice(Math.floor(rng() * left.length), 1)[0]);
    }
    // the chaos profile offers at least one of its own augments, when there is one left to offer
    if (chaosCard && offer.length > 0 && !offer.some((id) => getAugment(id)?.chaos)) {
        const chaos = left.filter((id) => getAugment(id)?.chaos);
        if (chaos.length > 0) {
            offer[Math.floor(rng() * offer.length)] = chaos[Math.floor(rng() * chaos.length)];
        }
    }
    return offer;
}

/** What a player knows about its own augments: the picks and, while it has a choice to make, the options */
export interface ArenaAugmentView {
    picked: string[];
    /** the options still to choose from, undefined when there is nothing to choose */
    offer?: string[];
    /** seconds left to choose before one of the options is taken at random, undefined: no time limit */
    seconds?: number;
    /** choices waiting after this one */
    queued?: number;
    /** what the others of the team picked, by player id, only in a mode where the team sees it (`teamSees`) */
    mates?: Record<string, string[]>;
}

/** What happened in the round that the triggers of the augments count (see `AugmentDraft.event`) */
export type AugmentEvent =
    | { on: "kill"; killer?: string; victim: string }
    /** the squad reached a checkpoint of the map */
    | { on: "checkpoint" }
    /** the overtime starts: nobody is offered anything else */
    | { on: "overtime" };

/** Choices a player can have waiting, the oldest is taken at random when one more arrives */
export const AUGMENT_MAX_PENDING = 2;

interface Offer {
    options: string[];
    /** `now()` at which the offer is taken at random, undefined: stays open */
    deadline?: number;
}

/** A player of the room, for the triggers that count teams */
export interface AugmentRosterEntry {
    id: string;
    team: number;
}

/**
 * Private state of the augments of a match, kept by the host and nowhere else. Players get only
 * their own `view`: the lobby state that goes to everybody has the option of the room, nothing else.
 *
 * Each player has the augments it picked, the choice it can make now (`current`, the options are drawn
 * when it opens) and the ones waiting behind it. A choice is made with `pick`, or taken at random when
 * the time runs out (`expire`) or the window closes (`autoPick`).
 */
export class AugmentDraft {
    private picked = new Map<string, string[]>();
    private current = new Map<string, Offer>();
    /** seconds to choose of each choice waiting behind the current one */
    private waiting = new Map<string, Array<number | undefined>>();
    /** what the triggers count, keyed by trigger and player or team */
    private counters = new Map<string, number>();
    private rules?: ArenaAugmentRules;

    constructor(private rng: () => number = Math.random, private now: () => number = () => Date.now()) {}

    /** the rules of the match, set when it starts: the options come from its pool, in its limits */
    configure(rules: ArenaAugmentRules | undefined) {
        this.rules = rules;
    }

    /** a new match: everything goes away */
    reset() {
        this.picked.clear();
        this.current.clear();
        this.waiting.clear();
        this.counters.clear();
    }

    remove(playerId: string) {
        this.picked.delete(playerId);
        this.current.delete(playerId);
        this.waiting.delete(playerId);
    }

    pickedBy(playerId: string): string[] {
        return [...(this.picked.get(playerId) ?? [])];
    }

    /** choices of the player not made yet: the current one and the ones waiting */
    pending(playerId: string) {
        return (this.current.has(playerId) ? 1 : 0) + (this.waiting.get(playerId)?.length ?? 0);
    }

    /** true while any of these players has a choice to make */
    anyPending(playerIds: readonly string[]) {
        return playerIds.some((id) => this.pending(id) > 0);
    }

    private draw(playerId: string) {
        return drawAugmentOffer(
            this.pickedBy(playerId),
            this.rng,
            AUGMENT_OFFER_SIZE,
            this.rules?.pool,
            this.rules?.limits,
            this.rules?.profile === "chaos",
        );
    }

    /** opens the next choice of the player, if any: the options are drawn now, with what it picked so far */
    private open(playerId: string) {
        const queue = this.waiting.get(playerId) ?? [];
        while (queue.length > 0) {
            const seconds = queue.shift();
            const options = this.draw(playerId);
            if (options.length === 0) continue;
            this.current.set(playerId, {
                options,
                ...(seconds !== undefined ? { deadline: this.now() + seconds * 1000 } : {}),
            });
            return;
        }
    }

    /**
     * `picks` more choices for each player (up to `maxPicks`): one opens now, the rest wait their turn.
     * Returns the players that got at least one.
     */
    offer(playerIds: readonly string[], picks = 1, seconds?: number) {
        const got: string[] = [];
        for (const id of playerIds) {
            for (let i = 0; i < picks; i++) {
                const limit = this.rules?.maxPicks ?? Infinity;
                if (this.pickedBy(id).length + this.pending(id) >= limit) break;
                const queue = this.waiting.get(id) ?? [];
                queue.push(seconds);
                this.waiting.set(id, queue);
                if (!got.includes(id)) got.push(id);
                if (!this.current.has(id)) this.open(id);
                // one too many: the oldest is decided for the player
                if (this.pending(id) > AUGMENT_MAX_PENDING) this.take(id);
            }
        }
        return got;
    }

    /** the player takes one of its options. Returns false for anything else */
    pick(playerId: string, augmentId: string) {
        const offer = this.current.get(playerId);
        if (!offer?.options.includes(augmentId)) return false;
        if (!canPickAugment(this.pickedBy(playerId), augmentId, this.rules?.limits)) return false;
        this.picked.set(playerId, [...this.pickedBy(playerId), augmentId]);
        this.current.delete(playerId);
        this.open(playerId);
        return true;
    }

    /** the current choice of the player, one of its options at random */
    private take(playerId: string) {
        const offer = this.current.get(playerId);
        if (!offer) return false;
        return this.pick(playerId, offer.options[Math.floor(this.rng() * offer.options.length)]);
    }

    /**
     * Every choice of the player, the current one and the ones waiting, goes to a random option (a bot, the
     * overtime, the end of the window). Returns whether it had any.
     */
    autoPickPlayer(playerId: string) {
        let any = false;
        while (this.current.has(playerId) && this.take(playerId)) any = true;
        this.current.delete(playerId);
        this.waiting.delete(playerId);
        return any;
    }

    /** the window is closed: whoever did not choose gets random options, to the last. Returns who */
    autoPick(): string[] {
        const auto: string[] = [];
        for (const playerId of new Set([...this.current.keys(), ...this.waiting.keys()])) {
            if (this.autoPickPlayer(playerId)) auto.push(playerId);
        }
        return auto;
    }

    /** the choices whose time ran out are taken at random. Returns who got a pick (and maybe a new choice) */
    expire(): string[] {
        const changed: string[] = [];
        const now = this.now();
        // a copy: taking a choice opens the next one, which changes the map
        for (const [playerId, offer] of Array.from(this.current)) {
            if (offer.deadline === undefined || offer.deadline > now) continue;
            this.take(playerId);
            changed.push(playerId);
        }
        return changed;
    }

    /**
     * Counts what happened in the round (a kill, which is also a death for the victim) and offers the
     * choices the triggers give for it. `roster` has the players of the room, for the triggers of a team.
     * Returns who has a choice open after it.
     */
    event(event: AugmentEvent, roster: readonly AugmentRosterEntry[]): string[] {
        const rules = this.rules;
        if (!rules || event.on === "overtime") return [];
        const teamOf = (id: string) => roster.find((p) => p.id === id)?.team;
        const offered = new Set<string>();

        const count = (key: string, every: number, max: number | undefined) => {
            const n = (this.counters.get(key) ?? 0) + 1;
            this.counters.set(key, n);
            return n % every === 0 && (max === undefined || n / every <= max);
        };
        const give = (ids: readonly string[], picks: number) => {
            for (const id of this.offer(ids, picks, rules.pickSeconds)) offered.add(id);
        };

        if (event.on === "checkpoint") {
            for (const trigger of rules.triggers) {
                if (trigger.on === "checkpoint") give(roster.map((p) => p.id), trigger.picks);
            }
            return [...offered];
        }

        rules.triggers.forEach((trigger, i) => {
            if (trigger.on === "kills" && event.killer !== undefined) {
                const team = teamOf(event.killer);
                if (trigger.scope === "team") {
                    if (team !== undefined && count(`${i}:team:${team}`, trigger.every, trigger.max)) {
                        give(roster.filter((p) => p.team === team).map((p) => p.id), trigger.picks);
                    }
                } else if (count(`${i}:player:${event.killer}`, trigger.every, trigger.max)) {
                    give([event.killer], trigger.picks);
                }
            } else if (trigger.on === "deaths" && count(`${i}:player:${event.victim}`, trigger.every, trigger.max)) {
                give([event.victim], trigger.picks);
            }
        });
        return [...offered];
    }

    /** What this player (and only this player) may know */
    view(playerId: string): ArenaAugmentView {
        const offer = this.current.get(playerId);
        const queued = this.waiting.get(playerId)?.length ?? 0;
        return {
            picked: this.pickedBy(playerId),
            ...(offer && offer.options.length > 0 ? { offer: [...offer.options] } : {}),
            ...(offer?.deadline !== undefined
                ? { seconds: Math.max(0, Math.round((offer.deadline - this.now()) / 100) / 10) }
                : {}),
            ...(offer && queued > 0 ? { queued } : {}),
        };
    }
}
