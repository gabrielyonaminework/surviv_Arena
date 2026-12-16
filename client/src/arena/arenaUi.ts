import type { MapDefKey } from "../../../shared/defs/mapDefs.ts";
import { GameObjectDefs } from "../../../shared/defs/register.ts";
import type { Connection } from "../../../shared/net/connection.ts";
import {
    ARENA_DEFAULT_BOT_LEVEL,
    ARENA_MAX_BOTS,
    type ArenaBotLevel,
    ArenaBotLevelLabel,
    ArenaBotLevels,
    isArenaBotLevel,
} from "./arenaBots.ts";
import { arenaMapLabel, ArenaMaps } from "./arenaMaps.ts";
import { formatNet, NetPathLabels } from "./arenaNetStats.ts";
import { getArenaRules, intermissionSeconds, lobbyRules, modeHasAugments } from "./arenaRules.ts";
import { ArenaGuestSession, ArenaHostSession, type ArenaSession } from "./arenaSession.ts";
import {
    ARENA_MAX_SPECTATORS,
    ARENA_ROUND_INTERVAL,
    ArenaKits,
    type ArenaLobbyState,
    type ArenaMode,
    arenaModeCapacity,
    ArenaModeLabel,
    ArenaModes,
    ArenaModeTeamCount,
    ArenaModeTeamSize,
    type ArenaPlayerInfo,
    type ArenaScoreboard,
    type ArenaTeam,
    isStoryMode,
} from "./arenaTypes.ts";
import { type AugmentRoomOption, getAugment, nextAugmentOption } from "./augments.ts";
import { inviteHash, parseInvite } from "./signal/arenaInvite.ts";
import { BUILD_SIGNAL_URL, currentSignalConfig } from "./signal/createSignalTransport.ts";
import { inviteSignalParams } from "./signal/signalConfig.ts";

/**
 * What the arena needs from the main Application
 */
export interface ArenaAppBridge {
    getPlayerName(): string;
    /** origin used on invite links, eg "http://203.0.113.7:3000" */
    getInviteOrigin(): string;
    /** true while the game canvas is on screen */
    isInGame(): boolean;
    startRound(createConnection: () => Connection, joinToken: string): void;
    leaveGame(): void;
}

const TEAM_NAMES = ["Blue", "Red", "Green", "Yellow"] as const;
const TEAM_COLORS = ["#4a8fe7", "#e74a4a", "#5cc35c", "#e7c84a"] as const;
const KIT_KEY = "survev_arena_kit";
/** not bound by the game (see inputBinds.ts) */
const KIT_PICKER_KEY = "KeyK";

const CSS = `
#arena-root { position: fixed; inset: 0; z-index: 1000; pointer-events: none; font-family: "Roboto Condensed", Arial, sans-serif; color: #fff; }
#arena-root .arena-panel-wrap { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.55); pointer-events: auto; }
#arena-root .arena-panel { width: min(640px, 94vw); max-height: 92vh; overflow-y: auto; background: rgba(20,20,20,0.92); border-radius: 6px; box-shadow: 0 0 12px rgba(0,0,0,0.6); padding: 18px 20px; }
#arena-root h2 { margin: 0 0 4px; font-size: 26px; text-align: center; letter-spacing: 1px; }
#arena-root .arena-sub { text-align: center; color: #bbb; margin-bottom: 14px; font-size: 14px; }
#arena-root .arena-row { display: flex; gap: 8px; margin: 8px 0; align-items: center; flex-wrap: wrap; }
#arena-root .arena-btn { flex: 1; min-width: 110px; padding: 10px 12px; border: none; border-radius: 5px; cursor: pointer; font-size: 17px; font-weight: bold; color: #fff; background: #50afab; box-shadow: inset 0 -3px rgba(0,0,0,0.25); font-family: inherit; }
#arena-root .arena-btn:hover { filter: brightness(1.1); }
#arena-root .arena-btn:disabled { opacity: 0.45; cursor: default; filter: none; }
#arena-root .arena-btn.green { background: #7aa641; }
#arena-root .arena-btn.grey { background: #555; }
#arena-root .arena-btn.red { background: #b34141; }
#arena-root .arena-btn.small { flex: 0 0 auto; min-width: 54px; font-size: 15px; padding: 6px 10px; }
#arena-root .arena-btn.sel { outline: 3px solid #ffd54a; }
#arena-root .arena-augtoggle { display: inline-flex; align-items: center; gap: 8px; }
#arena-root .arena-augtoggle .box { display: inline-block; width: 1.1em; text-align: center; font-weight: bold; }
#arena-root .arena-augtoggle.normal { outline: 3px solid #ffd54a; }
#arena-root .arena-augtoggle.chaos { background: #b3201f; outline: 3px solid #ff5a4d; }
#arena-root .arena-augtoggle .chaos-word { letter-spacing: 2px; font-weight: bold; }
#arena-root .arena-augtoggle[aria-disabled="true"] { cursor: default; filter: none; }
#arena-root .arena-btn:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
#arena-root input.arena-input, #arena-root select.arena-input { flex: 1; padding: 9px 10px; border-radius: 5px; border: none; font-size: 16px; font-family: inherit; background: #eee; color: #222; min-width: 120px; }
#arena-root .arena-code { font-size: 30px; letter-spacing: 6px; font-weight: bold; text-align: center; background: #000a; border-radius: 5px; padding: 6px; user-select: all; cursor: pointer; }
#arena-root input.arena-link { width: 100%; box-sizing: border-box; margin-top: 6px; font-size: 13px; text-align: center; background: #222; color: #ddd; }
#arena-root .arena-teams { display: flex; gap: 10px; margin: 12px 0; }
#arena-root .arena-team { flex: 1; background: rgba(255,255,255,0.06); border-radius: 5px; padding: 8px; border-top: 4px solid; min-height: 120px; }
#arena-root .arena-team h3 { margin: 0 0 6px; font-size: 18px; display: flex; justify-content: space-between; align-items: center; }
#arena-root .arena-player { display: flex; justify-content: space-between; align-items: center; padding: 5px 6px; margin: 3px 0; background: rgba(0,0,0,0.35); border-radius: 4px; font-size: 15px; }
#arena-root .arena-player.you { outline: 1px solid #ffd54a; }
#arena-root .arena-player .kit { color: #aaa; font-size: 12px; }
#arena-root .arena-empty { color: #777; font-style: italic; padding: 5px 6px; font-size: 14px; }
#arena-root .arena-specs { margin: 4px 0 10px; font-size: 14px; color: #ccc; display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; }
#arena-root .arena-spec { background: rgba(0,0,0,0.35); border-radius: 4px; padding: 3px 8px; }
#arena-root .arena-spec.you { outline: 1px solid #ffd54a; }
#arena-root .arena-spec .net { color: #8fd18f; font-size: 12px; }
#arena-root .arena-status { text-align: center; color: #ffd54a; min-height: 20px; margin: 6px 0; }
#arena-root .arena-error { text-align: center; color: #ff7a7a; margin: 8px 0; }
#arena-root .arena-hud { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); background: rgba(0,0,0,0.5); border-radius: 5px; padding: 4px 14px; font-size: 20px; font-weight: bold; display: flex; gap: 12px; align-items: center; white-space: nowrap; }
#arena-root .arena-hud .you { font-size: 14px; }
#arena-root .arena-hud .round { color: #ddd; font-size: 14px; font-weight: normal; }
#arena-root .arena-hud .gungame { font-size: 14px; }
#arena-root .arena-hud .gungame .weapon { color: #ddd; font-weight: normal; }
#arena-root .arena-hud .gungame .weapon.knife { color: #ff6a4d; font-weight: bold; }
#arena-root .arena-player .net { color: #8fd18f; font-size: 12px; margin-left: 6px; }
#arena-root .arena-net { position: absolute; top: 44px; left: 50%; transform: translateX(-50%); background: rgba(0,0,0,0.4); border-radius: 4px; padding: 2px 10px; font-size: 12px; color: #cfe8cf; white-space: nowrap; }
#arena-root .arena-net:empty { display: none; }
#arena-root .arena-kitbar { position: absolute; top: 72px; left: 50%; transform: translateX(-50%); pointer-events: auto; text-align: center; }
#arena-root .arena-kitbar .arena-btn.small { font-size: 13px; padding: 4px 10px; opacity: 0.85; }
#arena-root .arena-kitlist { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; background: rgba(0,0,0,0.7); border-radius: 5px; padding: 6px; }
#arena-root .arena-kitlist .arena-btn.small { opacity: 1; text-align: left; }
#arena-root .arena-augs.mates { color: #9fd3ff; }
#arena-root .arena-augs.mates.hud { top: 128px; white-space: normal; max-width: 90vw; text-align: center; }
#arena-root .arena-augpick { background: rgba(0,0,0,0.78); border-radius: 6px; padding: 12px 16px; text-align: center; pointer-events: auto; margin: 10px 0; }
#arena-root .arena-augpick.float { position: absolute; top: 20%; left: 50%; transform: translateX(-50%); width: min(620px, 94vw); box-sizing: border-box; }
#arena-root .arena-augpick h3 { margin: 0 0 8px; font-size: 20px; color: #ffd54a; }
#arena-root .arena-augcards { display: flex; gap: 8px; }
#arena-root .arena-augstrip { position: absolute; bottom: 150px; left: 50%; transform: translateX(-50%); width: min(520px, 92vw); box-sizing: border-box; background: rgba(0,0,0,0.6); border: 1px solid #ffd54a; border-radius: 6px; padding: 6px 8px; text-align: center; pointer-events: auto; }
#arena-root .arena-augstrip h3 { margin: 0 0 4px; font-size: 14px; color: #ffd54a; font-weight: bold; }
#arena-root .arena-augstrip .arena-augcard { padding: 4px 4px; }
#arena-root .arena-augstrip .arena-augcard .aug-name { font-size: 14px; }
#arena-root .arena-augstrip .arena-augcard .aug-desc { font-size: 11px; line-height: 1.2; }
#arena-root .arena-augstrip .arena-augcard .aug-kind, #arena-root .arena-augstrip .arena-augcard .aug-have { display: none; }
#arena-root .arena-augcard { flex: 1 1 0; min-width: 0; box-sizing: border-box; cursor: pointer; border: 2px solid #555; border-radius: 6px; background: rgba(255,255,255,0.08); color: #fff; padding: 8px 6px; font-family: inherit; }
#arena-root .arena-augcard.chaos { border-color: #b3201f; background: rgba(179,32,31,0.18); }
#arena-root .arena-augcard.chaos .aug-kind { color: #ff7a6d; font-weight: bold; letter-spacing: 1px; }
#arena-root .arena-augstrip .arena-augcard.chaos .aug-kind { display: block; font-size: 10px; }
#arena-root .arena-augcard:hover { border-color: #ffd54a; background: rgba(255,255,255,0.15); }
#arena-root .arena-augcard .aug-name { font-size: 17px; font-weight: bold; }
#arena-root .arena-augcard .aug-kind { color: #aaa; font-size: 12px; text-transform: uppercase; }
#arena-root .arena-augcard .aug-desc { font-size: 14px; color: #ddd; margin-top: 4px; }
#arena-root .arena-augcard .aug-have { font-size: 12px; color: #8fd18f; margin-top: 4px; }
#arena-root .arena-augs { font-size: 13px; color: #ffd54a; margin: 6px 0; text-align: center; }
#arena-root .arena-augs.hud { position: absolute; top: 104px; left: 50%; transform: translateX(-50%); background: rgba(0,0,0,0.45); border-radius: 4px; padding: 2px 10px; white-space: nowrap; pointer-events: auto; }
#arena-root .arena-next-kit { color: #ffd54a; font-size: 13px; margin-top: 4px; }
#arena-root .arena-banner { position: absolute; bottom: 20%; left: 50%; transform: translateX(-50%); background: rgba(0,0,0,0.65); border-radius: 6px; padding: 14px 26px; text-align: center; pointer-events: auto; }
#arena-root .arena-banner .big { font-size: 34px; font-weight: bold; }
#arena-root .arena-banner .small { font-size: 16px; color: #ccc; margin-top: 4px; }
#arena-root .arena-objective { position: absolute; top: 190px; left: 12px; max-width: 230px; background: rgba(0,0,0,0.55); border-radius: 5px; padding: 6px 14px; border-left: 4px solid #ffc000; }
body.arena-story-over #ui-stats, body.arena-story #ui-waiting-text, body.arena-story #ui-leaderboard, body.arena-story #ui-alive-info, body.arena-story #ui-gas-icon, body.arena-story #ui-gas-timer { display: none !important; }
/* below the objective, which would cover the buttons (on phones and tablets they are at the bottom) */
@media (min-width: 851px) { body.arena-story #ui-spectate-options-wrapper:not(.ui-spectate-options-wrapper-tablet) { top: 275px !important; } }
#arena-root .arena-objective .obj { font-size: 20px; font-weight: bold; color: #ffd54a; }
#arena-root .arena-objective .det { font-size: 14px; color: #ddd; margin-top: 2px; }
#arena-root .arena-objective .kills { font-size: 12px; color: #9fb98a; margin-top: 2px; }
#arena-root .arena-score { font-size: 42px; font-weight: bold; text-align: center; margin: 6px 0; }
`;

function esc(text: string) {
    return text.replace(/[&<>"']/g, (c) => {
        return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]!;
    });
}

/** Query param of the invite links, eg http://host:3000/?arena=ABCDE */
export const ARENA_INVITE_PARAM = "arena";

/**
 * Copies to the clipboard. navigator.clipboard only exists on secure contexts (https or
 * localhost), guests on plain http over the internet fall back to execCommand.
 */
async function copyText(text: string): Promise<boolean> {
    try {
        if (navigator.clipboard) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // try the fallback
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
        ok = document.execCommand("copy");
    } catch {
        ok = false;
    }
    area.remove();
    return ok;
}

function kitName(id: string) {
    return ArenaKits.find((k) => k.id === id)?.name ?? id;
}

function teamIndexes(state: ArenaLobbyState): ArenaTeam[] {
    return [...Array(ArenaModeTeamCount[state.mode]).keys()];
}

function isFreeForAll(state: ArenaLobbyState) {
    return ArenaModeTeamSize[state.mode] === 1 && ArenaModeTeamCount[state.mode] > 2;
}

/** "Red team", or the player name on free for all */
function teamLabel(state: ArenaLobbyState, team: ArenaTeam) {
    if (isFreeForAll(state)) {
        const player = state.players.find((p) => p.team === team);
        if (player) return esc(player.name);
    }
    return `${TEAM_NAMES[team]} team`;
}

/** true when the mode is won by kills or levels (deathmatch, gungame) and not by rounds */
function scoresByKills(state: ArenaLobbyState) {
    const rules = getArenaRules(state.mode);
    return rules.killsToWin !== undefined || rules.levels !== undefined;
}

/** The teams that have a player: a deathmatch room may have empty teams */
function activeTeams(state: ArenaLobbyState): ArenaTeam[] {
    return teamIndexes(state).filter((team) => state.players.some((p) => p.team === team));
}

/** "7/12" for a player of the Gungame: the level of the weapon in use out of the weapons */
function levelText(reached: number, count: number) {
    return `${Math.min(reached + 1, count)}/${count}`;
}

/** Name of the weapon of the level, and whether it is the last one (the knife) */
function levelWeapon(reached: number, weapons: string[]) {
    const type = weapons[Math.min(reached, weapons.length - 1)];
    const def = GameObjectDefs.typeToDefSafe(type) as { name?: string } | undefined;
    return { name: def?.name ?? type, knife: reached >= weapons.length - 1 };
}

/** Kills of the round on modes that score by kills, else undefined */
function killBoard(state: ArenaLobbyState, board: ArenaScoreboard | undefined) {
    if (!scoresByKills(state)) return undefined;
    return board?.round === state.round ? board : undefined;
}

/** What a team has: kills on deathmatch modes, rounds won on the others */
function teamPoints(state: ArenaLobbyState, board: ArenaScoreboard | undefined, team: ArenaTeam) {
    const levels = getArenaRules(state.mode).levels;
    if (levels) return levelText(killBoard(state, board)?.levels?.[team] ?? 0, levels.weapons.length);
    if (scoresByKills(state)) return killBoard(state, board)?.kills[team] ?? 0;
    return state.score[team] ?? 0;
}

function scoreLine(state: ArenaLobbyState, board: ArenaScoreboard | undefined) {
    const teams = scoresByKills(state) ? activeTeams(state) : teamIndexes(state);
    return teams.map((team) => teamPoints(state, board, team)).join(" - ");
}

/** 7:05 */
function formatTime(seconds: number) {
    const s = Math.max(0, Math.ceil(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export class ArenaUi {
    root: HTMLDivElement;
    session: ArenaSession | null = null;
    /** main menu screen shown while there's no session */
    menuOpen = false;
    status = "";
    error = "";
    intermissionStart = 0;
    private lastRenderKey = "";
    private kit = localStorage.getItem(KIT_KEY) ?? ArenaKits[0].id;
    private createMode: ArenaMode = "1v1";
    /** the augments of the room the menu creates */
    private createAugments: AugmentRoomOption = "off";
    /** in game kit picker, a new pick applies on the next round */
    private kitPickerOpen = false;
    /** level of the bots the host adds next */
    private botLevel: ArenaBotLevel = ARENA_DEFAULT_BOT_LEVEL;

    constructor(readonly app: ArenaAppBridge) {
        const style = document.createElement("style");
        style.textContent = CSS;
        document.head.appendChild(style);

        this.root = document.createElement("div");
        this.root.id = "arena-root";
        document.body.appendChild(this.root);

        this.root.addEventListener("click", (e) => this.onClick(e));
        this.root.addEventListener("change", (e) => this.onChange(e));
        // don't let the game input handler eat key presses on our inputs
        this.root.addEventListener("keydown", (e) => e.stopPropagation());
        // the game listens for clicks on the whole window: clicking the kit picker would shoot
        for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "touchstart"]) {
            this.root.addEventListener(type, (e) => e.stopPropagation());
        }
        // K opens the kit picker while playing
        window.addEventListener("keydown", (e) => {
            if (e.code !== KIT_PICKER_KEY || e.repeat || !this.session?.you || !this.app.isInGame()) return;
            const active = document.activeElement;
            if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
            this.kitPickerOpen = !this.kitPickerOpen;
            this.render(true);
        });

        setInterval(() => {
            this.render();
            this.updateNet();
        }, 200);
    }

    /**
     * Development only (`?arenaMap=<id>&bots=N`): a room of one player that starts at once on the
     * map, with `bots` bots to fight, to walk a map without anybody else. See `ArenaModeRules.training`.
     */
    openTraining(map: string, bots = 0) {
        if (this.session || !(map in ArenaMaps)) return;
        this.createMode = "training";
        this.createSession(true);
        this.createMode = "1v1";
        // createSession set it, but TypeScript still thinks it is null from the check above
        const host = this.session as ArenaSession | null;
        if (!(host instanceof ArenaHostSession)) return;
        host.setMap(map as MapDefKey);
        // every bot in a team of its own, the player is in the first one
        for (let i = 0; i < Math.min(bots, ARENA_MAX_BOTS); i++) host.addBot(i + 1);
        host.startMatch();
    }

    /** Joins a room straight away, used by the invite links */
    joinRoom(code: string, secret?: string) {
        const room = code.trim().toUpperCase();
        if (this.session || !/^[A-Z0-9]{4,8}$/.test(room)) return;
        this.createSession(false, room, secret);
    }

    inviteLink() {
        const room = this.session?.state.room;
        if (!room) return "";
        const url = new URL(this.app.getInviteOrigin() || window.location.origin);
        url.pathname = "/";
        url.search = `?${ARENA_INVITE_PARAM}=${encodeURIComponent(room)}`;
        // a guest must use the signaling transport of the host
        for (const [key, value] of Object.entries(inviteSignalParams(currentSignalConfig(), BUILD_SIGNAL_URL))) {
            url.searchParams.set(key, value);
        }
        // the secret is only in the # part, which the browser never sends to a server
        url.hash = this.session?.inviteSecret ? inviteHash(this.session.inviteSecret) : "";
        return url.toString();
    }

    open() {
        if (this.session) return;
        this.menuOpen = true;
        this.error = "";
        this.render(true);
    }

    //
    // Session lifecycle
    //

    private createSession(host: boolean, room = "", secret?: string) {
        const events = {
            onLobby: (state: ArenaLobbyState) => {
                if (state.phase === "intermission" && !this.intermissionStart) {
                    this.intermissionStart = performance.now();
                } else if (state.phase !== "intermission") {
                    this.intermissionStart = 0;
                }
                if (state.phase === "lobby" && this.app.isInGame()) {
                    // host went back to the lobby, leave the last round game
                    this.app.leaveGame();
                }
                // not forced: the host broadcasts the lobby every couple of seconds with fresh
                // measurements, the render key skips those so open dropdowns stay open
                this.render();
            },
            onScore: () => this.render(),
            onAugments: () => this.render(),
            onStartRound: (createConnection: () => Connection, joinToken: string) => {
                this.app.startRound(createConnection, joinToken);
                this.render(true);
            },
            onClosed: (reason: string) => {
                this.session = null;
                this.status = "";
                this.error = reason;
                this.menuOpen = !!reason;
                if (this.app.isInGame()) this.app.leaveGame();
                this.render(true);
            },
            onStatus: (text: string) => {
                this.status = text;
                this.render(true);
            },
        };

        const name = this.app.getPlayerName() || "Player";
        this.error = "";
        this.menuOpen = false;
        this.session = host
            ? new ArenaHostSession(events, name, this.kit, this.createMode, this.createAugments)
            : new ArenaGuestSession(events, room, name, this.kit, secret);
        this.render(true);
    }

    leave() {
        if (this.app.isInGame()) this.app.leaveGame();
        if (this.session) {
            this.session.close();
        }
        this.session = null;
        this.menuOpen = false;
        this.error = "";
        this.render(true);
    }

    //
    // Events
    //

    private onClick(e: MouseEvent) {
        const target = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
        if (!target) return;
        const act = target.dataset.act!;
        const arg = target.dataset.arg ?? "";
        const host = this.session instanceof ArenaHostSession ? this.session : null;

        switch (act) {
            case "close-menu":
                this.menuOpen = false;
                this.error = "";
                break;
            case "create-mode":
                this.createMode = arg as ArenaMode;
                break;
            case "create":
                this.createSession(true);
                break;
            case "join": {
                const input = this.root.querySelector<HTMLInputElement>("#arena-join-code");
                // the whole invite link works too, it is the one that carries the secret
                const invite = parseInvite(input?.value ?? "", ARENA_INVITE_PARAM);
                if (!invite) {
                    this.error = "Paste the invite link or enter the room code";
                    break;
                }
                this.createSession(false, invite.room, invite.secret);
                break;
            }
            case "select-link":
                (target as HTMLInputElement).select();
                // keep the selection, a re-render would replace the input
                return;
            case "copy-code": {
                const link = this.inviteLink();
                if (!link) break;
                copyText(link).then((ok) => {
                    this.status = ok ? "Invite link copied!" : "Copy the link below";
                    this.render(true);
                    setTimeout(() => {
                        if (this.status === "Invite link copied!") {
                            this.status = "";
                            this.render(true);
                        }
                    }, 2000);
                });
                break;
            }
            case "create-augments":
                this.createAugments = nextAugmentOption(this.createAugments);
                break;
            case "augments":
                host?.setAugmentOption(nextAugmentOption(host.state.augments ?? "off"));
                break;
            case "mode":
                host?.setMode(arg as ArenaMode);
                break;
            case "map":
                host?.setMap(arg as MapDefKey);
                break;
            case "team":
                this.session?.setTeam(Number(arg));
                break;
            case "move":
                host?.movePlayer(arg, Number(target.dataset.team));
                break;
            case "add-bot":
                host?.addBot(Number(arg), this.botLevel);
                break;
            case "remove-bot":
                host?.removeBot(arg);
                break;
            case "kit-picker":
                this.kitPickerOpen = !this.kitPickerOpen;
                break;
            case "pick-augment":
                this.session?.pickAugment(arg);
                break;
            case "pick-kit":
                this.pickKit(arg);
                this.kitPickerOpen = false;
                break;
            case "spectate":
                this.session?.spectate();
                break;
            case "ready":
                this.session?.setReady(!this.session.wantsReady);
                break;
            case "start":
                host?.startMatch();
                break;
            case "lobby":
                host?.backToLobby();
                break;
            case "leave":
                this.leave();
                break;
            case "quit-round":
                this.app.leaveGame();
                break;
        }
        this.render(true);
    }

    private pickKit(kit: string) {
        if (!ArenaKits.some((k) => k.id === kit)) return;
        this.kit = kit;
        localStorage.setItem(KIT_KEY, kit);
        this.session?.setKit(kit);
    }

    /** "Next round: Marksman (Mosin + MP5)" when the pick differs from the kit in use */
    private nextKitText(s: ArenaSession) {
        const you = s.you;
        if (!you || s.state.phase === "lobby" || you.kit === this.kit) return "";
        return `Next round: ${kitName(this.kit)}`;
    }

    private onChange(e: Event) {
        const target = e.target as HTMLSelectElement;
        if (target.id === "arena-kit") {
            this.pickKit(target.value);
            this.render(true);
        } else if (target.id === "arena-bot-level" && isArenaBotLevel(target.value)) {
            this.botLevel = target.value;
            this.render(true);
        }
    }

    //
    // Rendering
    //

    render(force = false) {
        const inGame = this.app.isInGame();
        const s = this.session;
        const interval = s ? intermissionSeconds(lobbyRules(s.state), s.state.round) : ARENA_ROUND_INTERVAL;
        const countdown = this.intermissionStart
            ? Math.max(0, Math.ceil(interval - (performance.now() - this.intermissionStart) / 1000))
            : 0;
        const key = JSON.stringify([
            inGame,
            this.menuOpen,
            this.status,
            this.error,
            countdown,
            this.createMode,
            this.createAugments,
            this.kitPickerOpen,
            this.kit,
            // measurements are updated in place by updateNet()
            s ? { ...s.state, net: undefined, hostPerf: undefined } : undefined,
            s?.youId,
            s?.scoreboard,
            s?.augments,
            s ? this.augmentSecondsLeft(s) : undefined,
            // the public url arrives with site_info, which may load after the room is created
            this.inviteLink(),
        ]);
        if (!force && key === this.lastRenderKey) return;
        // don't rebuild the DOM while the user is typing a room code
        const active = document.activeElement;
        if (!force && active instanceof HTMLInputElement && !active.readOnly && this.root.contains(active)) {
            return;
        }
        this.lastRenderKey = key;
        // the toggle is replaced on every click, the keyboard user keeps the focus on it
        const focusAct = active instanceof HTMLElement && this.root.contains(active) ? active.dataset.act : undefined;
        // hides the battle royale HUD parts that make no sense on the story mission
        const storyInGame = !!s && inGame && isStoryMode(s.state.mode);
        document.body.classList.toggle("arena-story", storyInGame);
        document.body.classList.toggle("arena-story-over", storyInGame && s.state.phase === "finished");

        if (!s) {
            this.root.innerHTML = this.menuOpen ? this.renderMenu() : "";
            if (focusAct === "create-augments") {
                this.root.querySelector<HTMLElement>(`[data-act="${focusAct}"]`)?.focus();
            }
            return;
        }

        if (inGame) {
            this.root.innerHTML = this.renderHud(s.state, s.you, countdown, s.scoreboard);
        } else {
            this.root.innerHTML = this.renderLobby(s, countdown);
        }
        if (focusAct === "augments" || focusAct === "create-augments") {
            this.root.querySelector<HTMLElement>(`[data-act="${focusAct}"]`)?.focus();
        }
        this.updateNet();
    }

    /**
     * Fills the [data-net] spans in place: the measurements change every couple of seconds
     * and rebuilding the whole lobby for them would close open dropdowns.
     */
    private updateNet() {
        const s = this.session;
        if (!s) return;
        const state = s.state;
        const guestNet = s instanceof ArenaGuestSession ? s.net.info : undefined;

        for (const el of this.root.querySelectorAll<HTMLElement>("[data-net]")) {
            const id = el.dataset.net!;
            let text: string;
            if (id === "hud") {
                text = this.hudNetText(s);
            } else if (id === "host") {
                const perf = state.hostPerf;
                text = perf ? `host · tick ${perf.tickMs.toFixed(2)} ms` : "host";
            } else if (id === s.youId && guestNet) {
                text = formatNet(guestNet);
            } else {
                text = formatNet(state.net?.[id]);
            }
            if (el.textContent !== text) el.textContent = text;
        }
    }

    private hudNetText(s: ArenaSession) {
        if (s instanceof ArenaGuestSession) {
            const n = s.net.info;
            if (n.rtt === null) return "";
            return `Ping ${n.rtt} ms · ${NetPathLabels[n.path]} · ↓${n.rxKBps} ↑${n.txKBps} kB/s`;
        }
        const perf = s.state.hostPerf;
        const parts = perf
            ? [`Host tick ${perf.tickMs.toFixed(2)} ms (max ${perf.maxTickMs.toFixed(1)}) · ${
                Math.round(perf.tps)
            } tps`]
            : [];
        for (const p of [...s.state.players, ...(s.state.spectators ?? [])]) {
            if (p.id === "host") continue;
            const n = s.state.net?.[p.id];
            if (n) parts.push(`${p.name} ${formatNet(n)} ↑${n.txKBps} kB/s`);
        }
        return parts.join(" | ");
    }

    private renderMenu() {
        const modes = ArenaModes.map((m) => {
            return `<button class="arena-btn small ${
                this.createMode === m ? "sel" : ""
            }" data-act="create-mode" data-arg="${m}">${ArenaModeLabel[m]}</button>`;
        }).join("");
        return `
        <div class="arena-panel-wrap"><div class="arena-panel">
            <h2>ARENA</h2>
            <div class="arena-sub">1v1 · 2v2 · 3v3 teams or 1v1v1 free for all on small maps,
                Deathmatch, Team Deathmatch and Gungame with respawn, or the co-op Story against zombies.
                Peer to peer: the room creator hosts the match.</div>
            ${this.error ? `<div class="arena-error">${esc(this.error)}</div>` : ""}
            <div class="arena-row">${this.renderKitSelect(this.createMode)}</div>
            <div class="arena-row"><span>Mode:</span>${modes}${
            modeHasAugments(this.createMode)
                ? this.renderAugmentToggle(this.createAugments, "create-augments", true)
                : ""
        }</div>
            <div class="arena-row"><button class="arena-btn green" data-act="create">Create room</button></div>
            <div class="arena-row">
                <input id="arena-join-code" class="arena-input" maxlength="300" placeholder="Invite link or room code" autocomplete="off" />
                <button class="arena-btn" data-act="join">Join room</button>
            </div>
            <div class="arena-row"><button class="arena-btn grey" data-act="close-menu">Back</button></div>
        </div></div>`;
    }

    /**
     * The augments selector next to the mode, three states in one checkbox: off (empty box), on (checked,
     * Normal) and chaos (red, with the word CAOS). Every state has a text, not only a color, and the
     * button is reachable and togglable with the keyboard. Only who can edit changes it, the others see it.
     */
    private renderAugmentToggle(option: AugmentRoomOption, act: string, canEdit: boolean) {
        const box = option === "off" ? "☐" : option === "normal" ? "☑" : "☒";
        const spoken = option === "off" ? "off" : option === "normal" ? "on, normal" : "on, chaos";
        const word = option === "chaos" ? `<span class="chaos-word">CAOS</span>` : "";
        const aria = option === "off" ? "false" : option === "normal" ? "true" : "mixed";
        return `<button type="button" role="checkbox" aria-checked="${aria}" aria-label="Augments: ${spoken}${
            canEdit ? ", click to change" : ""
        }" aria-disabled="${canEdit ? "false" : "true"}" class="arena-btn small arena-augtoggle ${option}" ${
            canEdit ? `data-act="${act}"` : ""
        } title="Augments: the players pick 1 of 3 during the match. Click: on, again: CAOS, again: off"><span class="box" aria-hidden="true">${box}</span>Augments ${word}</button>`;
    }

    private renderKitSelect(mode: ArenaMode) {
        // the Gungame hands out the same gear to everybody
        if (getArenaRules(mode).levels) return `<span>Same gear for everybody</span>`;
        const options = ArenaKits.map((k) => {
            return `<option value="${k.id}" ${k.id === this.kit ? "selected" : ""}>${esc(k.name)}</option>`;
        }).join("");
        return `<span>Kit:</span><select id="arena-kit" class="arena-input">${options}</select>`;
    }

    private renderTeam(s: ArenaSession, team: ArenaTeam) {
        const state = s.state;
        const size = ArenaModeTeamSize[state.mode];
        const players = state.players.filter((p) => p.team === team);
        const isHost = s instanceof ArenaHostSession;
        const canEdit = state.phase === "lobby";

        // the host can move a player to the next team that has a free slot
        const teams = teamIndexes(state);
        const moveTarget = teams
            .map((_, i) => (team + 1 + i) % teams.length)
            .find((t) => t !== team && state.players.filter((p) => p.team === t).length < size);

        let rows = players.map((p) => {
            const move = isHost && canEdit && p.id !== s.youId && moveTarget !== undefined
                ? `<button class="arena-btn small grey" data-act="move" data-arg="${p.id}" data-team="${moveTarget}" title="Move to ${
                    TEAM_NAMES[moveTarget]
                }">⇄</button>`
                : "";
            const ready = p.id === "host"
                ? "HOST"
                : p.bot
                ? `BOT · ${ArenaBotLevelLabel[p.bot]}`
                : p.ready
                ? "✔ READY"
                : "…";
            const remove = isHost && canEdit && p.bot
                ? `<button class="arena-btn small red" data-act="remove-bot" data-arg="${
                    esc(p.id)
                }" title="Remove the bot">✕</button>`
                : "";
            return `<div class="arena-player ${p.id === s.youId ? "you" : ""}">
                <span>${esc(p.name)}<br><span class="kit">${
                getArenaRules(state.mode).levels ? "" : esc(kitName(p.kit))
            }</span>
                    <span class="net" data-net="${esc(p.id)}"></span></span>
                <span>${ready} ${move} ${remove}</span>
            </div>`;
        }).join("");
        for (let i = players.length; i < size; i++) {
            rows += `<div class="arena-empty">Empty slot</div>`;
        }

        const you = s.you;
        // players switch teams, spectators take a free slot
        const canJoin = you ? you.team !== team : s.isSpectator;
        const join = canEdit && canJoin && players.length < size
            ? `<button class="arena-btn small" data-act="team" data-arg="${team}">Join</button>`
            : "";

        // the host fills a free slot with a bot
        const addBot = isHost && canEdit && !getArenaRules(state.mode).noBots && players.length < size
                && state.players.length < arenaModeCapacity(state.mode)
                && state.players.filter((p) => p.bot).length < ARENA_MAX_BOTS
            ? `<button class="arena-btn small grey" data-act="add-bot" data-arg="${team}">+ bot</button>`
            : "";

        // the lobby shows rounds won, deathmatch has a single round and shows its kills in the HUD
        const points = scoresByKills(state) ? "" : ` · ${state.score[team] ?? 0}`;
        return `<div class="arena-team" style="border-color:${TEAM_COLORS[team]}">
            <h3><span style="color:${TEAM_COLORS[team]}">${
            isStoryMode(state.mode) ? "Survivors" : `${TEAM_NAMES[team]}${points}`
        }</span><span>${addBot} ${join}</span></h3>
            ${rows}
        </div>`;
    }

    private renderSpectators(s: ArenaSession) {
        const specs = s.state.spectators ?? [];
        if (specs.length === 0) return "";
        const rows = specs.map((spec) => {
            return `<span class="arena-spec ${spec.id === s.youId ? "you" : ""}">👁 ${esc(spec.name)}
                <span class="net" data-net="${esc(spec.id)}"></span></span>`;
        }).join("");
        return `<div class="arena-specs"><b>Spectators ${specs.length}/${ARENA_MAX_SPECTATORS}</b> ${rows}</div>`;
    }

    private renderLobby(s: ArenaSession, countdown: number) {
        const state = s.state;
        const isHost = s instanceof ArenaHostSession;
        const you = s.you;

        let title = "ARENA LOBBY";
        let body = "";
        let actions = "";

        if (state.phase === "lobby") {
            const modes = ArenaModes.map((m) => {
                const enabled = isHost && (s as ArenaHostSession).canSetMode(m);
                return `<button class="arena-btn small ${
                    state.mode === m ? "sel" : ""
                }" data-act="mode" data-arg="${m}" ${enabled ? "" : "disabled"}>${ArenaModeLabel[m]}</button>`;
            }).join("");
            // the host picks among the maps of the mode, the guests see the one picked
            const maps = getArenaRules(state.mode).maps.map((m) => {
                return `<button class="arena-btn small ${
                    state.map === m ? "sel" : ""
                }" data-act="map" data-arg="${m}" ${isHost ? "" : "disabled"}>${esc(arenaMapLabel(m))}</button>`;
            }).join("");
            body = `
                <div class="arena-row"><span>Mode:</span>${modes}${
                modeHasAugments(state.mode) ? this.renderAugmentToggle(state.augments ?? "off", "augments", isHost) : ""
            }</div>
                <div class="arena-row"><span>Map:</span>${maps}</div>
                <div class="arena-row">${this.renderKitSelect(state.mode)}</div>`;
            if (isHost && !getArenaRules(state.mode).noBots) {
                const levels = ArenaBotLevels.map((l) => {
                    return `<option value="${l}" ${l === this.botLevel ? "selected" : ""}>${
                        ArenaBotLevelLabel[l]
                    }</option>`;
                }).join("");
                body += `<div class="arena-row"><span>Bots:</span>
                    <select id="arena-bot-level" class="arena-input">${levels}</select></div>`;
            }
            if (isHost) {
                const can = (s as ArenaHostSession).canStart();
                actions = `<button class="arena-btn green" data-act="start" ${
                    can === true ? "" : "disabled"
                }>Start match</button>`;
                if (can !== true) body += `<div class="arena-status">${esc(can)}</div>`;
            } else if (s.isSpectator) {
                body +=
                    `<div class="arena-status">You are spectating · click Join on a team with a free slot to play</div>`;
            } else {
                const wants = s.wantsReady;
                // before the channel opens the click is kept and sent once it does
                const label = s.connecting
                    ? (wants ? "Ready, connecting..." : "Ready (connecting...)")
                    : (wants ? "Not ready" : "Ready");
                actions = `<button class="arena-btn ${wants ? "grey" : "green"}" data-act="ready">${label}</button>`;
                if (state.spectators.length < ARENA_MAX_SPECTATORS) {
                    actions += `<button class="arena-btn grey" data-act="spectate">Spectate</button>`;
                }
            }
        } else if (state.phase === "playing" && isStoryMode(state.mode)) {
            title = "MISSION IN PROGRESS";
            body = `<div class="arena-status">${esc(state.story?.objective ?? "")}</div>`;
        } else if (state.phase === "finished" && isStoryMode(state.mode)) {
            const won = state.lastRoundWinner === 0;
            title = "MISSION OVER";
            body = `<div class="arena-score" style="color:${won ? "#7aa641" : "#e74a4a"}">${
                won ? "Mission complete!" : "Mission failed"
            }</div>
                <div class="arena-sub">Zombies killed: ${state.story?.zombiesKilled ?? 0}</div>`;
            actions = isHost
                ? `<button class="arena-btn green" data-act="lobby">Back to lobby</button>`
                : `<div class="arena-status">Waiting for the host…</div>`;
        } else if (state.phase === "playing") {
            title = `ROUND ${state.round}`;
            body = s.isSpectator
                ? `<div class="arena-status">Joining the round as a spectator…</div>`
                : `<div class="arena-status">Round in progress, wait for the next one…</div>`;
        } else if (state.phase === "intermission" && state.round === 0) {
            // the window to choose the first augment, before the match
            title = "CHOOSE YOUR AUGMENT";
            body = `<div class="arena-status">The match starts in ${countdown}s</div>`;
        } else if (state.phase === "intermission") {
            title = `ROUND ${state.round} OVER`;
            body = `<div class="arena-status">${this.roundResultText(state)} · next round in ${countdown}s</div>`;
        } else if (state.phase === "finished") {
            const w = state.winner ?? 0;
            title = "MATCH OVER";
            body = w === -1
                ? `<div class="arena-score">Draw!</div>`
                : `<div class="arena-score" style="color:${TEAM_COLORS[w]}">${teamLabel(state, w)} wins!</div>`;
            if (scoresByKills(state)) {
                const what = getArenaRules(state.mode).levels ? "Levels" : "Kills";
                body += `<div class="arena-sub">${what}: ${scoreLine(state, s.scoreboard)}</div>`;
            }
            actions = isHost
                ? `<button class="arena-btn green" data-act="lobby">Back to lobby</button>`
                : `<div class="arena-status">Waiting for the host…</div>`;
        }

        // during a match the pick applies on the next round
        if (state.phase !== "lobby" && you && !getArenaRules(state.mode).levels && !isStoryMode(state.mode)) {
            const next = this.nextKitText(s);
            body += `<div class="arena-row">${this.renderKitSelect(state.mode)}</div>
                <div class="arena-sub">${next ? esc(next) : "Kit changes apply on the next round"}</div>`;
        }

        const rules = getArenaRules(state.mode);
        const tieNote = rules.overtime ? " (a tie goes to overtime)" : "";
        const goal = isStoryMode(state.mode)
            ? "co-op mission, 1 to 4 survivors"
            : rules.levels
            ? `every kill gives the next weapon, the kill with the knife wins, or highest level after ${
                formatTime(rules.timeLimit ?? 0)
            }${tieNote}`
            : rules.killsToWin !== undefined
            ? `first to ${rules.killsToWin} kills, or most kills after ${formatTime(rules.timeLimit ?? 0)}${tieNote}`
            : `first to ${rules.roundsToWin} rounds wins`;
        const roomCode = state.room
            ? `<div class="arena-code" data-act="copy-code" title="Click to copy the invite link">${
                esc(state.room)
            }</div>
               <input class="arena-input arena-link" data-act="select-link" readonly value="${
                esc(this.inviteLink())
            }" />
               <div class="arena-sub">Click the code to copy the invite link · ${goal}</div>
               <div class="arena-sub" data-signal="${s.signalKind}">Signaling: ${esc(s.signalLabel)}</div>`
            : "";

        return `
        <div class="arena-panel-wrap"><div class="arena-panel">
            <h2>${title}</h2>
            ${roomCode}
            ${this.status ? `<div class="arena-status">${esc(this.status)}</div>` : ""}
            ${body}
            ${this.renderAugments(s, countdown, false)}
            <div class="arena-teams">${teamIndexes(state).map((team) => this.renderTeam(s, team)).join("")}</div>
            ${this.renderSpectators(s)}
            <div class="arena-row">${actions}<button class="arena-btn red" data-act="leave">Leave room</button></div>
        </div></div>`;
    }

    /** in game kit button + list, players only (spectators have no kit) */
    private renderKitBar(you: ArenaPlayerInfo | undefined) {
        const s = this.session;
        if (!s || !you || getArenaRules(s.state.mode).levels) return "";
        const next = this.nextKitText(s);
        const list = this.kitPickerOpen
            ? `<div class="arena-kitlist">${
                ArenaKits.map((k) => {
                    return `<button class="arena-btn small ${
                        k.id === this.kit ? "sel" : ""
                    }" data-act="pick-kit" data-arg="${k.id}">${esc(k.name)}</button>`;
                }).join("")
            }<div class="arena-sub">Applies on the next round</div></div>`
            : "";
        return `<div class="arena-kitbar">
            <button class="arena-btn small grey" data-act="kit-picker" title="Change kit for the next round">Kit [K]: ${
            esc(kitName(you.kit))
        }</button>
            ${next ? `<div class="arena-next-kit">${esc(next)}</div>` : ""}
            ${list}
        </div>`;
    }

    private roundResultText(state: ArenaLobbyState) {
        const w = state.lastRoundWinner;
        if (w === undefined) return "";
        if (w === -1) return "Draw!";
        return `<span style="color:${TEAM_COLORS[w]}">${teamLabel(state, w)}</span> won the round`;
    }

    /**
     * The augments of this player only: the choice between the rounds (1 of 3 cards) and the list
     * of what it has. Both come from `session.augments`, which the host fills for this player alone.
     */
    /** what the squad picked, in the modes where the team sees it (the story): the host sends it to the players of the team only */
    private renderMates(s: ArenaSession, float: boolean) {
        const mates = s.augments.mates;
        if (!mates) return "";
        const lines = Object.entries(mates).flatMap(([id, picks]) => {
            if (picks.length === 0) return [];
            const name = s.state.players.find((p) => p.id === id)?.name ?? id;
            const counts = new Map<string, number>();
            for (const pick of picks) counts.set(pick, (counts.get(pick) ?? 0) + 1);
            const names = [...counts].map(([aug, n]) => `${esc(getAugment(aug)?.name ?? aug)}${n > 1 ? ` x${n}` : ""}`);
            return [`${esc(name)}: ${names.join(", ")}`];
        });
        if (lines.length === 0) return "";
        return `<div class="arena-augs mates ${float ? "hud" : ""}">Squad · ${lines.join(" | ")}</div>`;
    }

    /** seconds left of the choice in the middle of a round (it counts from when the host sent it), undefined: no limit */
    private augmentSecondsLeft(s: ArenaSession) {
        const { seconds, offer } = s.augments;
        if (seconds === undefined || !offer) return undefined;
        return Math.max(0, Math.ceil(seconds - (performance.now() - s.augmentsAt) / 1000));
    }

    private renderAugments(s: ArenaSession, countdown: number, float: boolean) {
        if (!lobbyRules(s.state).augments || !s.you) return "";
        const { picked, offer, queued } = s.augments;

        const counts = new Map<string, number>();
        for (const id of picked) counts.set(id, (counts.get(id) ?? 0) + 1);
        const own = counts.size > 0
            ? `<div class="arena-augs ${float ? "hud" : ""}">Augments: ${
                [...counts].map(([id, n]) => `${esc(getAugment(id)?.name ?? id)}${n > 1 ? ` x${n}` : ""}`).join(" · ")
            }</div>`
            : "";

        const list = own + this.renderMates(s, float);

        const phase = s.state.phase;
        if ((phase !== "intermission" && phase !== "playing") || !offer) return list;
        const cards = offer.map((id) => {
            const def = getAugment(id);
            if (!def) return "";
            const have = counts.get(id) ?? 0;
            return `<button class="arena-augcard ${def.chaos ? "chaos" : ""}" data-act="pick-augment" data-arg="${
                esc(id)
            }">
                <div class="aug-kind">${def.chaos ? "CAOS" : def.kind}</div>
                <div class="aug-name">${esc(def.name)}</div>
                <div class="aug-desc">${esc(def.desc)}</div>
                ${have > 0 ? `<div class="aug-have">You have ${have} / ${def.max}</div>` : ""}
            </button>`;
        }).join("");
        if (phase === "playing") {
            // in the middle of a round: a small strip, the game does not stop. The choice is taken at random
            // when the time runs out, or stays until it is made when the mode has no limit
            const left = this.augmentSecondsLeft(s);
            const more = queued ? ` · ${queued} more waiting` : "";
            return `<div class="arena-augstrip" role="group" aria-label="Augment ready">
                <h3>Augment ready${left !== undefined ? ` · ${left}s` : ""}${more}</h3>
                <div class="arena-augcards">${cards}</div>
            </div>${list}`;
        }
        return `<div class="arena-augpick ${float ? "float" : ""}">
            <h3>Choose an augment · ${countdown}s${queued ? ` · ${queued} more after this` : ""}</h3>
            <div class="arena-augcards">${cards}</div>
        </div>${list}`;
    }

    private renderStoryHud(state: ArenaLobbyState) {
        const story = state.story;
        let hud = "";
        if (story) {
            hud = `<div class="arena-objective">
                <div class="obj">${esc(story.objective)}</div>
                <div class="det">${esc(story.detail)}</div>
                <div class="kills">Zombies killed: ${story.zombiesKilled}</div>
            </div>`;
        }
        if (state.phase === "finished") {
            const won = state.lastRoundWinner === 0;
            hud += `<div class="arena-banner">
                <div class="big" style="color:${won ? "#7aa641" : "#e74a4a"}">${
                won ? "MISSION COMPLETE" : "MISSION FAILED"
            }</div>
                <div class="small">Zombies killed: ${story?.zombiesKilled ?? 0}</div>
                <div class="arena-row"><button class="arena-btn small" data-act="quit-round">Continue</button></div>
            </div>`;
        }
        return hud;
    }

    private renderHud(
        state: ArenaLobbyState,
        you: ArenaPlayerInfo | undefined,
        countdown: number,
        board: ArenaScoreboard | undefined,
    ) {
        if (isStoryMode(state.mode)) {
            return this.renderStoryHud(state)
                + (this.session ? this.renderAugments(this.session, countdown, true) : "");
        }
        const rules = getArenaRules(state.mode);
        const score = (team: ArenaTeam) => {
            const levels = rules.levels;
            if (!levels) return `<span style="color:${TEAM_COLORS[team]}">${teamPoints(state, board, team)}</span>`;
            // gungame: who, the level and the weapon, the ones on the knife stand out
            const weapon = levelWeapon(killBoard(state, board)?.levels?.[team] ?? 0, levels.weapons);
            return `<span class="gungame" style="color:${TEAM_COLORS[team]}">${teamLabel(state, team)} ${
                teamPoints(state, board, team)
            } <span class="weapon${weapon.knife ? " knife" : ""}">${
                weapon.knife ? "KNIFE" : esc(weapon.name)
            }</span></span>`;
        };
        // deathmatch: the time left and the kills to win instead of the round
        // the overtime shows OVERTIME instead of the time left: only surviving decides it
        const label = !scoresByKills(state)
            ? `ROUND ${state.round}`
            : killBoard(state, board)?.overtime
            ? `<b style="color:#ff6a4d">OVERTIME</b> · LAST ALIVE`
            : `${formatTime((rules.timeLimit ?? 0) - (killBoard(state, board)?.elapsed ?? 0))} · ${
                rules.levels ? "KNIFE KILL WINS" : `FIRST TO ${rules.killsToWin}`
            }`;
        const round = `<span class="round">${label}${
            you
                ? ` · <span class="you" style="color:${TEAM_COLORS[you.team]}">${
                    isFreeForAll(state) ? "YOU" : TEAM_NAMES[you.team].toUpperCase()
                }</span>`
                : ""
        }</span>`;
        // the game only hides "Waiting for players..." when the gas starts, a mode without gas
        // would keep it on screen for the whole round: hide it once the round is running
        if (!rules.gas && (killBoard(state, board)?.elapsed ?? 0) >= 1) {
            document.getElementById("ui-waiting-text")?.style.setProperty("display", "none");
        }
        const teams = scoresByKills(state) ? activeTeams(state) : teamIndexes(state);
        // 2 teams: blue score · round · red score, free for all: round · every score
        const hud = `<div class="arena-hud">${
            teams.length === 2 ? `${score(teams[0])}${round}${score(teams[1])}` : `${round}${teams.map(score).join("")}`
        }</div><div class="arena-net" data-net="hud"></div>${this.renderKitBar(you)}${
            this.session ? this.renderAugments(this.session, countdown, true) : ""
        }`;

        let banner = "";
        if (state.phase === "intermission") {
            banner = `<div class="arena-banner">
                <div class="big">${this.roundResultText(state)}</div>
                <div class="small">${scoreLine(state, board)} · next round in ${countdown}s</div>
            </div>`;
        } else if (state.phase === "finished") {
            const w = state.winner ?? 0;
            // spectators have no team, they just see who won
            const title = w === -1 ? "DRAW" : !you ? "MATCH OVER" : you.team === w ? "VICTORY" : "DEFEAT";
            const tie = killBoard(state, board)?.overtime
                ? "Nobody survived the overtime"
                : rules.levels
                ? "Tied on level"
                : "Tied on kills";
            const result = w === -1 ? tie : `${teamLabel(state, w)} wins`;
            banner = `<div class="arena-banner">
                <div class="big" style="${w === -1 ? "" : `color:${TEAM_COLORS[w]}`}">${title}</div>
                <div class="small">${result} · ${scoreLine(state, board)}</div>
                <div class="arena-row"><button class="arena-btn small" data-act="quit-round">Continue</button></div>
            </div>`;
        }
        return hud + banner;
    }
}
