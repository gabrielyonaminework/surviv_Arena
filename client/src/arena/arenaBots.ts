/**
 * Bots of the arena: how many a room holds and how well they play.
 *
 * PROVISIONAL: the maximum number of bots and the difficulty levels are still a product decision
 * (see F3 in `ROADMAP.md` and `docs/decisions/0007-bots.md`). Change them here, nothing else in the
 * code depends on the numbers.
 *
 * Kept free of DOM / node imports so the host worker, the session and the UI can all import it.
 */

export type ArenaBotLevel = "easy" | "normal" | "hard";

export const ArenaBotLevels: ArenaBotLevel[] = ["easy", "normal", "hard"];

export const ArenaBotLevelLabel: Record<ArenaBotLevel, string> = {
    easy: "Easy",
    normal: "Normal",
    hard: "Hard",
};

/** Level of a bot added without choosing one */
export const ARENA_DEFAULT_BOT_LEVEL: ArenaBotLevel = "normal";

/** Bots a room holds at most (humans and spectators are not counted). Provisional */
export const ARENA_MAX_BOTS = 8;

export function isArenaBotLevel(level: unknown): level is ArenaBotLevel {
    return typeof level === "string" && (ArenaBotLevels as string[]).includes(level);
}

/** What changes from one difficulty level to another */
export interface BotSkill {
    /**
     * Standard deviation of the aim error, in degrees. It is drawn again every time the bot
     * thinks, so the shots of a burst spread around the target
     */
    aimErrorDeg: number;
    /** seconds an enemy must stay in sight before the bot reacts (aims and shoots at it) */
    reactionTime: number;
    /**
     * 0 to 1. How much the bot goes after enemies instead of waiting: the chance that patrolling
     * heads for where the enemies are, how close it dares to get, how long it keeps a lost target
     */
    aggression: number;
    /** 0 to 1. How much the aim leads a moving target (0 aims where it is, 1 where it will be) */
    predict: number;
    /** fraction of the health under which the bot runs away from a fight */
    fleeHealth: number;
    /** fraction of the health under which the bot heals when nobody is shooting at it */
    healHealth: number;
}

/**
 * A kind of bot: how well it plays and how it fights. `ArenaGame` builds one for each level of the
 * lobby; other modes (the arena PvE, the campaigns) make their own kinds from the same fields.
 *
 * Extension points that are not here yet, because they need a change in the shared `Player`
 * (see `docs/decisions/0007-bots.md`): maximum health, damage and speed multipliers per bot.
 */
export interface BotProfile {
    /** name of the kind, `BotManager.count` counts the living bots by it */
    kind: string;
    skill: BotSkill;
    /** fights with the melee weapon only, whatever guns it carries */
    meleeOnly?: boolean;
}

export function botProfileOf(level: ArenaBotLevel): BotProfile {
    return { kind: level, skill: BotSkills[level] };
}

export const BotSkills: Record<ArenaBotLevel, BotSkill> = {
    easy: {
        aimErrorDeg: 9,
        reactionTime: 0.7,
        aggression: 0.3,
        predict: 0,
        fleeHealth: 0.35,
        healHealth: 0.5,
    },
    normal: {
        aimErrorDeg: 4,
        reactionTime: 0.4,
        aggression: 0.6,
        predict: 0.6,
        fleeHealth: 0.25,
        healHealth: 0.6,
    },
    hard: {
        aimErrorDeg: 1.2,
        reactionTime: 0.15,
        aggression: 0.9,
        predict: 1,
        fleeHealth: 0.15,
        healHealth: 0.7,
    },
};
