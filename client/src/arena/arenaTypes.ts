/**
 * Types shared by the arena host (web worker), the arena session (peer to peer) and the arena UI.
 * Kept free of DOM / node imports so the worker can import it too.
 */

import type { MapDefKey } from "../../../shared/defs/mapDefs.ts";
import type { ArenaBotLevel } from "./arenaBots.ts";
import type { ArenaAugmentView, AugmentEvent, AugmentRoomOption } from "./augments.ts";

export type ArenaMode =
    | "1v1"
    | "2v2"
    | "3v3"
    | "1v1v1"
    | "dm"
    | "tdm"
    | "gungame"
    /** co-op mission against zombies, see `StoryGame` */
    | "story"
    /** only for development, see `ArenaModeRules.training`: not in the lobby */
    | "training";

/** The modes the lobby offers */
export const ArenaModes: ArenaMode[] = [
    "1v1",
    "2v2",
    "3v3",
    "1v1v1",
    "dm",
    "tdm",
    "gungame",
    "story",
];

/** co-op mission against zombies instead of a pvp match */
export function isStoryMode(mode: ArenaMode) {
    return mode === "story";
}

/** Name of the mode on the lobby buttons */
export const ArenaModeLabel: Record<ArenaMode, string> = {
    "1v1": "1v1",
    "2v2": "2v2",
    "3v3": "3v3",
    "1v1v1": "1v1v1",
    "dm": "Deathmatch",
    "tdm": "Team Deathmatch",
    "gungame": "Gungame",
    "story": "Story (co-op)",
    "training": "Training",
};

/** Players per team (at most, see `arenaStartProblem`) */
export const ArenaModeTeamSize: Record<ArenaMode, number> = {
    "1v1": 1,
    "2v2": 2,
    "3v3": 3,
    "1v1v1": 1,
    "dm": 1,
    "tdm": 3,
    "gungame": 1,
    "story": 4,
    "training": 1,
};

/** Number of teams (sides) in the match */
export const ArenaModeTeamCount: Record<ArenaMode, number> = {
    "1v1": 2,
    "2v2": 2,
    "3v3": 2,
    "1v1v1": 3,
    "dm": 4,
    "tdm": 2,
    "gungame": 4,
    "story": 1,
    "training": 4,
};

/** Max players a room of this mode holds */
export function arenaModeCapacity(mode: ArenaMode) {
    return ArenaModeTeamSize[mode] * ArenaModeTeamCount[mode];
}

/**
 * Why the room cannot start yet, from the number of players in each team, or undefined when
 * the teams are right. The classic modes need every team full. Deathmatch starts with 2 to 4
 * players, Team Deathmatch with 2 or 3 players on each team (the same on both).
 */
export function arenaStartProblem(mode: ArenaMode, counts: number[]): string | undefined {
    const size = ArenaModeTeamSize[mode];
    // training: one player is enough to walk the map
    if (mode === "training") return counts.some((c) => c > 0) ? undefined : "Training needs 1 player";
    // co-op: any squad from 1 to 4 players
    if (isStoryMode(mode)) return counts[0] > 0 ? undefined : "The mission needs 1 to 4 players";
    if (mode === "dm" || mode === "gungame") {
        const players = counts.reduce((a, b) => a + b, 0);
        return players >= 2 ? undefined : `${ArenaModeLabel[mode]} needs 2 to 4 players`;
    }
    if (mode === "tdm") {
        const ok = counts.every((c) => c === counts[0]) && counts[0] >= 2;
        return ok ? undefined : "Each team needs the same number of players, 2 or 3";
    }
    if (counts.some((c) => c !== size)) {
        if (mode === "1v1v1") return "Free for all needs 3 players";
        return `Each team needs ${size} player${size > 1 ? "s" : ""}`;
    }
    return undefined;
}

/** Team index, 0 = blue, 1 = red, 2 = green, 3 = yellow */
export type ArenaTeam = number;

/** Winner of a round: a team index or -1 for a draw */
export type ArenaRoundResult = ArenaTeam | -1;

/** Rounds a team needs to win to take the match */
export const ARENA_ROUNDS_TO_WIN = 3;
/** Seconds between the end of a round and the start of the next one */
export const ARENA_ROUND_INTERVAL = 6;
/** Seconds players are frozen at their spawn before the round starts */
export const ARENA_ROUND_COUNTDOWN = 3;
/**
 * People who can watch a room on top of the players. Each one costs the host about the
 * same upload as a player, keep in sync with MAX_SPECTATORS_PER_ROOM in server/src/arenaSignal.ts
 */
export const ARENA_MAX_SPECTATORS = 4;

export interface ArenaKit {
    id: string;
    name: string;
    /** primary, secondary, melee */
    weapons: [string, string, string];
    helmet: string;
    chest: string;
    backpack: string;
    scope: string;
    items: Record<string, number>;
}

export const ArenaKits: ArenaKit[] = [
    {
        id: "assault",
        name: "Assault (AK-47 + M870)",
        weapons: ["ak47", "m870", "machete"],
        helmet: "helmet02",
        chest: "chest02",
        backpack: "backpack02",
        scope: "2xscope",
        items: { bandage: 10, healthkit: 1, soda: 2, frag: 1 },
    },
    {
        id: "marksman",
        name: "Marksman (Mosin + MP5)",
        weapons: ["mosin", "mp5", "karambit"],
        helmet: "helmet02",
        chest: "chest02",
        backpack: "backpack02",
        scope: "4xscope",
        items: { bandage: 10, healthkit: 1, painkiller: 1, smoke: 1 },
    },
    {
        id: "cqb",
        name: "CQB (SPAS-12 + Vector)",
        weapons: ["spas12", "vector", "machete"],
        helmet: "helmet02",
        chest: "chest02",
        backpack: "backpack02",
        scope: "1xscope",
        items: { bandage: 10, healthkit: 1, soda: 2, frag: 1 },
    },
    {
        id: "rifle",
        name: "Rifleman (SCAR-H + MP220)",
        weapons: ["scar", "mp220", "karambit"],
        helmet: "helmet02",
        chest: "chest02",
        backpack: "backpack02",
        scope: "2xscope",
        items: { bandage: 10, healthkit: 1, soda: 1, smoke: 1 },
    },
];

export function isArenaKit(id: unknown): id is string {
    return typeof id === "string" && ArenaKits.some((k) => k.id === id);
}

export function getArenaKit(id: string): ArenaKit {
    return ArenaKits.find((k) => k.id === id) ?? ArenaKits[0];
}

/** A player slot inside an arena match */
export interface ArenaPlayerInfo {
    /** peer id, "host" for the host, "bot-N" for a bot */
    id: string;
    name: string;
    team: ArenaTeam;
    kit: string;
    ready: boolean;
    /** the level of a bot, undefined for a person */
    bot?: ArenaBotLevel;
}

export interface ArenaSpectatorInfo {
    /** peer id */
    id: string;
    name: string;
}

/** Network path of a peer connection, from the selected ICE candidate pair */
export type ArenaNetPath = "lan" | "direct" | "relay" | "unknown";

/** Connection quality of a peer, measured by the host with RTCPeerConnection.getStats() */
export interface ArenaNetInfo {
    /** round trip time in ms, null while unknown */
    rtt: number | null;
    path: ArenaNetPath;
    /** kB/s received and sent, from the point of view of whoever measured it */
    rxKBps: number;
    txKBps: number;
}

/** Performance of the host web worker game loop */
export interface ArenaHostPerf {
    /** average ms spent on game.update + netSync per tick */
    tickMs: number;
    /** slowest tick in the last sample window */
    maxTickMs: number;
    /** game updates per second actually achieved */
    tps: number;
}

/** Kills of each team and the time played, sent while a round with a kill score is on */
export interface ArenaScoreboard {
    round: number;
    kills: number[];
    /** levels reached by each team, only on the modes with levels (Gungame, see `ArenaLevels`) */
    levels?: number[];
    /** seconds since the round started, after the countdown */
    elapsed: number;
    /** the overtime started: the time left is not shown, the last one alive wins */
    overtime?: boolean;
}

/** Progress of the story mission, sent by the host to every player */
export interface StoryStatus {
    step: "reach" | "collect" | "extract" | "done";
    /** main objective text */
    objective: string;
    /** secondary line (progress, warnings) */
    detail: string;
    supplies: number;
    suppliesNeeded: number;
    zombiesKilled: number;
}

export interface ArenaLobbyState {
    room: string;
    /** map of the match, one of `ArenaRules.maps` of the mode. The host picks it, everybody sees it */
    map: MapDefKey;
    /** connection quality of each guest, keyed by peer id (filled by the host) */
    net?: Record<string, ArenaNetInfo>;
    hostPerf?: ArenaHostPerf;
    mode: ArenaMode;
    /**
     * The augments of the room (off, normal or chaos), picked by the host and seen by everybody.
     * Only the options and picks of each player are secret. Missing means off. Use
     * `lobbyRules` to read the rules of the room.
     */
    augments?: AugmentRoomOption;
    players: ArenaPlayerInfo[];
    /** people watching, they join every round as spectators */
    spectators: ArenaSpectatorInfo[];
    /** rounds won, one entry per team */
    score: number[];
    round: number;
    phase: "lobby" | "playing" | "intermission" | "finished";
    /** winner of the match when phase is finished, -1 for a draw */
    winner?: ArenaRoundResult;
    /** winner of the last round */
    lastRoundWinner?: ArenaRoundResult;
    /** story mode mission progress */
    story?: StoryStatus;
}

//
// Messages sent over the "ctl" RTC data channel (JSON)
//
export type ArenaCtlMsg =
    /** `version`: the build of the guest (`arenaVersion()`), missing on older builds */
    | { t: "hello"; name: string; kit: string; version?: string }
    /** host -> guest: the build of the host, so the guest can warn when it is another one */
    | { t: "version"; version: string }
    | { t: "lobby"; state: ArenaLobbyState; you: string }
    | { t: "setKit"; kit: string }
    | { t: "setTeam"; team: ArenaTeam }
    | { t: "ready"; ready: boolean }
    /** guest -> host: takes one of the augments it is offered (only the host sees it) */
    | { t: "pickAugment"; id: string }
    /** host -> one guest: its own augments and options, never sent to anyone else (`AugmentDraft.view`) */
    | { t: "augments"; view: ArenaAugmentView }
    | { t: "score"; score: ArenaScoreboard }
    /** a player moves to the spectators (in the lobby) */
    | { t: "spectate" }
    /** joinToken is a spectate token for spectators, same join flow as players */
    | { t: "round"; round: number; joinToken: string; channel: string }
    | { t: "kick"; reason: string };

//
// Messages between the main thread and the host web worker
//
export interface ArenaRoundPlayer {
    id: string;
    joinToken: string;
    team: ArenaTeam;
    kit: string;
    /** augments picked so far (only in the modes with augments), seen by the host and its game only */
    augments?: string[];
    /** a bot of this level plays this slot, no client joins it (`joinToken` is unused) */
    bot?: ArenaBotLevel;
    /** name in the game, used by the bots (a human sends its own when it joins) */
    name?: string;
}

export type ToWorkerMsg =
    | {
        t: "startRound";
        mode: ArenaMode;
        /** the augments of the room, off when missing */
        augments?: AugmentRoomOption;
        map: MapDefKey;
        round: number;
        players: ArenaRoundPlayer[];
    }
    | { t: "open"; connId: number }
    | { t: "msg"; connId: number; data: ArrayBuffer }
    | { t: "close"; connId: number }
    /** let a spectator watch the current round, answered with spectatorReady */
    | { t: "spectate"; round: number; token: string }
    /** kit picked during the round, used the next time the player respawns */
    | { t: "setKit"; round: number; id: string; kit: string }
    /**
     * the player picked an augment in the middle of the round: `augments` is the whole list it has now.
     * The game gives the new ones on the spot (without applying the others again) and keeps the list for
     * the next respawn. Only on the host, never over the network
     */
    | { t: "setAugments"; round: number; id: string; augments: string[] }
    | { t: "stop" };

export type FromWorkerMsg =
    | { t: "send"; connId: number; data: ArrayBuffer }
    | { t: "closeConn"; connId: number; reason?: string }
    | { t: "roundOver"; round: number; winner: ArenaRoundResult }
    | { t: "score"; score: ArenaScoreboard }
    | { t: "perf"; perf: ArenaHostPerf }
    | { t: "spectatorReady"; round: number; token: string }
    | { t: "story"; round: number; status: StoryStatus }
    /** something the augment triggers count happened in the round (a kill, the overtime), host only */
    | ({ t: "augmentEvent"; round: number } & AugmentEvent)
    | { t: "error"; message: string };
