import type { MapDefKey } from "../../../shared/defs/mapDefs.ts";
import type { Connection } from "../../../shared/net/connection.ts";
import { ARENA_DEFAULT_BOT_LEVEL, ARENA_MAX_BOTS, type ArenaBotLevel, isArenaBotLevel } from "./arenaBots.ts";
import { LocalConnection, RtcConnection } from "./arenaConnections.ts";
import { ArenaCtlQueue } from "./arenaCtlQueue.ts";
import { IceTracker, SignalTransportLabels } from "./arenaIceReport.ts";
import { NET_SAMPLE_MS, NetSampler, registerNetStats, unregisterNetStats } from "./arenaNetStats.ts";
import { getArenaRules, hasStartWindow, intermissionSeconds, lobbyRules, modeHasAugments } from "./arenaRules.ts";
import {
    ARENA_MAX_SPECTATORS,
    ARENA_ROUND_INTERVAL,
    type ArenaCtlMsg,
    ArenaKits,
    type ArenaLobbyState,
    type ArenaMode,
    arenaModeCapacity,
    ArenaModeTeamCount,
    ArenaModeTeamSize,
    type ArenaPlayerInfo,
    type ArenaRoundPlayer,
    type ArenaRoundResult,
    type ArenaScoreboard,
    arenaStartProblem,
    type ArenaTeam,
    type FromWorkerMsg,
    isArenaKit,
    isStoryMode,
    type ToWorkerMsg,
} from "./arenaTypes.ts";
import { type ArenaAugmentView, AugmentDraft, type AugmentEvent, type AugmentRoomOption } from "./augments.ts";
import { arenaVersion, inviteAuth, newInviteSecret, versionWarning } from "./signal/arenaInvite.ts";
import { createSignalTransport } from "./signal/createSignalTransport.ts";
import type { SignalData, SignalMsg, SignalTransport, SignalTransportKind } from "./signal/signalTransport.ts";

/**
 * Peer to peer arena session.
 *
 * Topology: star. The host player runs the authoritative game (in a web worker) and every guest
 * opens a WebRTC connection to the host. Signaling (room codes + SDP / ICE exchange) goes through
 * the signaling transport (signal/), all the game traffic goes peer to peer.
 *
 * Each peer connection has:
 * - one "ctl" data channel, JSON messages for the lobby (teams, kits, ready, round start)
 * - one "game-N" data channel per round, carrying the regular survev binary game protocol
 */

export interface ArenaSessionEvents {
    onLobby(state: ArenaLobbyState, youId: string): void;
    /** the kills / time of the round changed (`session.scoreboard`) */
    onScore(): void;
    /** the augments or the options of this player changed (`session.augments`) */
    onAugments(): void;
    onStartRound(createConnection: () => Connection, joinToken: string, round: number): void;
    onClosed(reason: string): void;
    onStatus(text: string): void;
}

const ICE_SERVERS_KEY = "survev_arena_ice_servers";
/** ms between the checks for a choice of the augments that ran out of time */
const AUGMENT_CHECK_MS = 500;

function getIceServers(): RTCIceServer[] {
    try {
        const custom = localStorage.getItem(ICE_SERVERS_KEY);
        if (custom) return JSON.parse(custom);
    } catch {
        // ignore invalid custom servers
    }
    return [{ urls: "stun:stun.l.google.com:19302" }];
}

function emptyScore(mode: ArenaMode) {
    return new Array<number>(ArenaModeTeamCount[mode]).fill(0);
}

function randomToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function wirePeerSignaling(pc: RTCPeerConnection, signal: SignalTransport, remoteId: string) {
    pc.onicecandidate = (e) => {
        if (e.candidate) {
            signal.signal(remoteId, { kind: "ice", candidate: e.candidate.toJSON() });
        }
    };
}

const signalQueues = new WeakMap<RTCPeerConnection, Promise<void>>();

/**
 * Signaling messages must be applied in order
 * (eg: ICE candidates can't be added before the remote description is set)
 */
function handleSignalData(
    pc: RTCPeerConnection,
    signal: SignalTransport,
    remoteId: string,
    data: SignalData,
) {
    const prev = signalQueues.get(pc) ?? Promise.resolve();
    const next = prev
        .then(() => applySignalData(pc, signal, remoteId, data))
        .catch((err) => console.error("Arena signaling error", err));
    signalQueues.set(pc, next);
}

async function applySignalData(
    pc: RTCPeerConnection,
    signal: SignalTransport,
    remoteId: string,
    data: SignalData,
) {
    if (data.kind === "sdp") {
        await pc.setRemoteDescription(data.sdp);
        if (data.sdp.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            signal.signal(remoteId, { kind: "sdp", sdp: pc.localDescription!.toJSON() });
        }
    } else if (data.kind === "ice") {
        try {
            await pc.addIceCandidate(data.candidate);
        } catch (err) {
            console.warn("Failed to add ICE candidate", err);
        }
    }
}

export abstract class ArenaSession {
    abstract readonly isHost: boolean;
    youId = "";
    state: ArenaLobbyState = {
        room: "",
        mode: "1v1",
        map: "arena",
        players: [],
        spectators: [],
        score: [0, 0],
        round: 0,
        phase: "lobby",
    };
    closed = false;
    /** kills and time of the round in progress, only on modes that score by kills */
    scoreboard: ArenaScoreboard | undefined;
    /** the augments and options of this player only, the host never sends anyone else's */
    augments: ArenaAugmentView = { picked: [] };
    /** `performance.now()` when `augments` arrived, the seconds left of a choice count from it */
    augmentsAt = 0;

    protected setAugmentView(view: ArenaAugmentView) {
        this.augments = view;
        this.augmentsAt = performance.now();
        this.events.onAugments();
    }

    constructor(readonly events: ArenaSessionEvents) {}

    get you(): ArenaPlayerInfo | undefined {
        return this.state.players.find((p) => p.id === this.youId);
    }

    get isSpectator(): boolean {
        return (this.state.spectators ?? []).some((s) => s.id === this.youId);
    }

    abstract setKit(kit: string): void;
    /** joins a team, spectators use it to become players */
    abstract setTeam(team: ArenaTeam): void;
    /** a player moves to the spectators (lobby only, not for the host) */
    abstract spectate(): void;
    abstract setReady(ready: boolean): void;
    /** the ready state to show: a guest's own click counts before the host has confirmed it */
    get wantsReady(): boolean {
        return !!this.you?.ready;
    }
    /** a guest is still opening the channel to the host, its clicks are held until it opens */
    get connecting(): boolean {
        return false;
    }
    /** takes one of the augments offered between the rounds */
    abstract pickAugment(id: string): void;
    /** the secret of the invite link, only the host makes one (it is on the link, never on a server) */
    inviteSecret?: string;
    abstract close(reason?: string): void;
    /** how this session finds the other peers, shown on the lobby */
    abstract get signalKind(): SignalTransportKind;
    get signalLabel(): string {
        return SignalTransportLabels[this.signalKind];
    }
}

//
// Host
//

interface HostPeer {
    id: string;
    pc: RTCPeerConnection;
    ctl: RTCDataChannel;
    net: NetSampler;
    ice: IceTracker;
}

export class ArenaHostSession extends ArenaSession {
    readonly isHost = true;
    get signalKind() {
        return this.signal.kind;
    }
    private signal: SignalTransport;
    private peers = new Map<string, HostPeer>();
    private worker: Worker;

    private nextConnId = 1;
    private rtcConns = new Map<number, RTCDataChannel>();
    private localConns = new Map<number, LocalConnection>();
    private roundTimeout = 0;
    /** spectate token -> peer id, for the round being played */
    private spectateTokens = new Map<string, string>();
    /** last kit each guest picked, so a spectator taking a slot keeps it */
    private peerKits = new Map<string, string>();
    /** kits picked during a match, applied when the next round starts (hidden until then) */
    private nextKits = new Map<string, string>();
    /** augments of every player, only the host has all of them */
    private draft = new AugmentDraft();
    private netTimer = 0;
    /** takes at random the choices of the middle of a round whose time ran out */
    private augmentTimer = 0;
    private perfSamples = 0;
    private perfTickSum = 0;
    private perfMaxTick = 0;

    constructor(
        events: ArenaSessionEvents,
        name: string,
        kit: string,
        mode: ArenaMode,
        augments: AugmentRoomOption = "off",
    ) {
        super(events);
        this.youId = "host";
        this.state.mode = mode;
        this.state.augments = modeHasAugments(mode) ? augments : "off";
        this.state.map = getArenaRules(mode).maps[0];
        this.state.score = emptyScore(mode);
        this.state.players.push({ id: "host", name, team: 0, kit, ready: true });
        this.state.net = {};

        this.netTimer = window.setInterval(() => this.sampleNet(), NET_SAMPLE_MS);
        this.augmentTimer = window.setInterval(() => this.expireAugments(), AUGMENT_CHECK_MS);
        registerNetStats("host", () => ({
            hostTickAvgMs: this.perfSamples ? +(this.perfTickSum / this.perfSamples).toFixed(2) : null,
            hostTickMaxMs: +this.perfMaxTick.toFixed(2),
            hostTps: this.state.hostPerf ? Math.round(this.state.hostPerf.tps) : null,
        }));

        this.worker = new Worker(new URL("./host/hostWorker.ts", import.meta.url), {
            type: "module",
        });
        this.worker.onmessage = (e: MessageEvent<FromWorkerMsg>) => this.onWorkerMsg(e.data);
        this.worker.onerror = (e) => {
            console.error("Arena host worker error", e);
            this.events.onStatus("Host game crashed");
        };

        events.onStatus("Creating room...");
        // the secret stays on this computer and in the invite link, the server only gets its hash
        this.inviteSecret = newInviteSecret();
        const auth = inviteAuth(this.inviteSecret);
        this.signal = createSignalTransport(() => this.signal.send({ t: "host", auth }));
        this.signal.onMsg = (msg) => this.onSignalMsg(msg);
        this.signal.onClose = () => {
            if (!this.state.room) {
                this.close("Failed to connect to the signaling server");
            }
        };
    }

    private postWorker(msg: ToWorkerMsg, transfer: Transferable[] = []) {
        this.worker.postMessage(msg, transfer);
    }

    private onSignalMsg(msg: SignalMsg) {
        switch (msg.t) {
            case "room":
                this.state.room = msg.room;
                this.events.onStatus("");
                this.broadcastLobby();
                break;
            case "peer":
                this.addPeer(msg.peerId);
                break;
            case "peerLeft":
                // the RTC connection may still be alive, only drop it if it isn't
                if (this.peers.get(msg.peerId)?.pc.connectionState !== "connected") {
                    this.removePeer(msg.peerId);
                }
                break;
            case "signal": {
                const peer = this.peers.get(msg.from);
                if (peer) handleSignalData(peer.pc, this.signal, peer.id, msg.data);
                break;
            }
            case "error":
                this.events.onStatus(`Signaling error: ${msg.error}`);
                break;
        }
    }

    private async addPeer(peerId: string) {
        const pc = new RTCPeerConnection({ iceServers: getIceServers() });
        const ctl = pc.createDataChannel("ctl", { ordered: true });
        const peer: HostPeer = { id: peerId, pc, ctl, net: new NetSampler(pc), ice: new IceTracker(pc) };
        registerNetStats(peerId, () => ({
            ...peer.net.summary(),
            name: this.playerName(peerId),
            ice: peer.ice.summary(),
            signal: this.signal.kind,
        }));
        this.peers.set(peerId, peer);

        wirePeerSignaling(pc, this.signal, peerId);

        pc.onconnectionstatechange = () => {
            if (pc.connectionState === "failed") {
                this.events.onStatus(`${this.playerName(peerId)} could not connect: ${peer.ice.failureReason()}`);
            }
            if (pc.connectionState === "failed" || pc.connectionState === "closed") {
                this.removePeer(peerId);
            }
        };

        ctl.onmessage = (e) => {
            try {
                this.onCtlMsg(peer, JSON.parse(e.data));
            } catch (err) {
                console.error("Invalid arena ctl msg", err);
            }
        };
        ctl.onclose = () => this.removePeer(peerId);

        pc.ondatachannel = (e) => this.onGameChannel(peer, e.channel);

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        this.signal.signal(peerId, { kind: "sdp", sdp: pc.localDescription!.toJSON() });
    }

    private removePeer(peerId: string) {
        const peer = this.peers.get(peerId);
        if (!peer) return;
        this.peers.delete(peerId);
        peer.pc.close();
        unregisterNetStats(peerId);
        delete this.state.net?.[peerId];

        const idx = this.state.players.findIndex((p) => p.id === peerId);
        if (idx !== -1) this.state.players.splice(idx, 1);
        const specIdx = this.spectatorIndex(peerId);
        if (specIdx !== -1) this.state.spectators.splice(specIdx, 1);
        this.peerKits.delete(peerId);
        this.nextKits.delete(peerId);
        this.draft.remove(peerId);
        this.broadcastLobby();
    }

    private playerName(id: string) {
        return this.state.players.find((p) => p.id === id)?.name ?? id;
    }

    /** measures every guest connection and shares the result with the whole room */
    private async sampleNet() {
        const net: NonNullable<ArenaLobbyState["net"]> = {};
        await Promise.all([...this.peers.values()].map(async (peer) => {
            try {
                net[peer.id] = await peer.net.sample();
            } catch (err) {
                console.warn("Failed to read arena peer stats", err);
            }
        }));
        if (this.closed) return;
        this.state.net = net;
        if (this.peers.size > 0 || this.state.phase === "playing") this.broadcastLobby();
    }

    private onCtlMsg(peer: HostPeer, msg: ArenaCtlMsg) {
        const player = this.state.players.find((p) => p.id === peer.id);
        switch (msg.t) {
            case "hello": {
                if (player || this.spectatorIndex(peer.id) !== -1) return;
                const name = String(msg.name).slice(0, 16) || "Player";
                const warning = versionWarning(arenaVersion(), msg.version ?? "older", name);
                if (warning) this.events.onStatus(warning);
                this.sendCtl(peer, { t: "version", version: arenaVersion() });
                this.peerKits.set(peer.id, msg.kit);
                if (this.state.players.length < arenaModeCapacity(this.state.mode)) {
                    this.state.players.push({
                        id: peer.id,
                        name,
                        team: this.smallestTeam(),
                        kit: msg.kit,
                        ready: false,
                    });
                    break;
                }
                // no free slot: watch instead, or turn them away if there are enough people watching
                if (this.state.spectators.length >= ARENA_MAX_SPECTATORS) {
                    this.sendCtl(peer, { t: "kick", reason: "The room is full" });
                    setTimeout(() => this.removePeer(peer.id), 500);
                    return;
                }
                this.state.spectators.push({ id: peer.id, name });
                // the lobby goes out first so the guest knows it's a spectator before the round msg
                this.broadcastLobby();
                if (this.state.phase === "playing") this.requestSpectate(peer.id);
                return;
            }
            case "setKit":
                if (!isArenaKit(msg.kit)) break;
                this.peerKits.set(peer.id, msg.kit);
                if (player) this.setPlayerKit(player, msg.kit);
                break;
            case "setTeam": {
                if (this.state.phase !== "lobby" || !this.isValidTeam(msg.team) || !this.teamHasRoom(msg.team)) {
                    break;
                }
                if (player) {
                    player.team = msg.team;
                    player.ready = false;
                    break;
                }
                // a spectator takes a free slot
                const idx = this.spectatorIndex(peer.id);
                if (idx === -1) break;
                const [spec] = this.state.spectators.splice(idx, 1);
                this.state.players.push({
                    id: spec.id,
                    name: spec.name,
                    team: msg.team,
                    kit: this.peerKits.get(spec.id) ?? "",
                    ready: false,
                });
                break;
            }
            case "spectate": {
                if (!player || this.state.phase !== "lobby") break;
                if (this.state.spectators.length >= ARENA_MAX_SPECTATORS) break;
                this.state.players.splice(this.state.players.indexOf(player), 1);
                this.state.spectators.push({ id: player.id, name: player.name });
                break;
            }
            case "ready":
                if (player) player.ready = !!msg.ready;
                break;
            case "pickAugment":
                // the answer goes to this peer only, nobody else is told
                if (player) this.takeAugment(player.id, String(msg.id));
                return;
        }
        this.broadcastLobby();
    }

    private spectatorIndex(id: string) {
        return this.state.spectators.findIndex((s) => s.id === id);
    }

    /** asks the worker for a spectate token, the round msg goes out once it's usable */
    private requestSpectate(peerId: string) {
        const token = randomToken();
        this.spectateTokens.set(token, peerId);
        this.postWorker({ t: "spectate", round: this.state.round, token });
    }

    private onSpectatorReady(round: number, token: string) {
        const peerId = this.spectateTokens.get(token);
        this.spectateTokens.delete(token);
        if (!peerId || round !== this.state.round || this.state.phase !== "playing") return;
        const peer = this.peers.get(peerId);
        if (!peer || this.spectatorIndex(peerId) === -1) return;
        this.sendCtl(peer, { t: "round", round, joinToken: token, channel: `game-${round}` });
    }

    private onGameChannel(_peer: HostPeer, channel: RTCDataChannel) {
        if (!channel.label.startsWith("game-")) return;
        channel.binaryType = "arraybuffer";
        const connId = this.nextConnId++;

        const open = () => {
            this.rtcConns.set(connId, channel);
            this.postWorker({ t: "open", connId });
        };
        if (channel.readyState === "open") open();
        else channel.onopen = open;

        channel.onmessage = (e) => {
            if (!(e.data instanceof ArrayBuffer)) return;
            this.postWorker({ t: "msg", connId, data: e.data }, [e.data]);
        };
        channel.onclose = () => {
            if (!this.rtcConns.has(connId)) return;
            this.rtcConns.delete(connId);
            this.postWorker({ t: "close", connId });
        };
    }

    private onWorkerMsg(msg: FromWorkerMsg) {
        switch (msg.t) {
            case "send": {
                const channel = this.rtcConns.get(msg.connId);
                if (channel) {
                    if (channel.readyState === "open") channel.send(msg.data);
                    return;
                }
                this.localConns.get(msg.connId)?.receive(msg.data);
                break;
            }
            case "closeConn": {
                const channel = this.rtcConns.get(msg.connId);
                if (channel) {
                    this.rtcConns.delete(msg.connId);
                    if (channel.readyState === "open") {
                        if (msg.reason) channel.send(msg.reason);
                        // give the data some time to be flushed before closing
                        setTimeout(() => channel.close(), 250);
                    }
                    return;
                }
                const local = this.localConns.get(msg.connId);
                if (local) {
                    this.localConns.delete(msg.connId);
                    local.remoteClose(msg.reason);
                }
                break;
            }
            case "spectatorReady":
                this.onSpectatorReady(msg.round, msg.token);
                break;
            case "perf":
                // shared with the next lobby broadcast (every NET_SAMPLE_MS)
                this.state.hostPerf = msg.perf;
                this.perfSamples++;
                this.perfTickSum += msg.perf.tickMs;
                this.perfMaxTick = Math.max(this.perfMaxTick, msg.perf.maxTickMs);
                break;
            case "score":
                if (msg.score.round !== this.state.round || this.state.phase === "lobby") break;
                this.scoreboard = msg.score;
                for (const peer of this.peers.values()) this.sendCtl(peer, { t: "score", score: msg.score });
                this.events.onScore();
                break;
            case "roundOver":
                this.onRoundOver(msg.round, msg.winner);
                break;
            case "augmentEvent":
                this.onAugmentEvent(msg, msg.round);
                break;
            case "story":
                if (msg.round !== this.state.round || this.state.phase !== "playing") return;
                this.state.story = msg.status;
                this.broadcastLobby();
                break;
            case "error":
                console.error("Arena host error:", msg.message);
                break;
        }
    }

    private sendCtl(peer: HostPeer, msg: ArenaCtlMsg) {
        if (peer.ctl.readyState === "open") {
            peer.ctl.send(JSON.stringify(msg));
        }
    }

    private broadcastLobby() {
        for (const peer of this.peers.values()) {
            this.sendCtl(peer, { t: "lobby", state: this.state, you: peer.id });
        }
        this.events.onLobby(this.state, this.youId);
    }

    private get teams(): ArenaTeam[] {
        return [...Array(ArenaModeTeamCount[this.state.mode]).keys()];
    }

    private isValidTeam(team: unknown): team is ArenaTeam {
        return Number.isInteger(team) && (team as number) >= 0 && (team as number) < this.teams.length;
    }

    private playersInTeam(team: ArenaTeam) {
        return this.state.players.filter((p) => p.team === team).length;
    }

    private teamHasRoom(team: ArenaTeam) {
        return this.playersInTeam(team) < ArenaModeTeamSize[this.state.mode];
    }

    private smallestTeam(): ArenaTeam {
        let best = 0;
        for (const team of this.teams) {
            if (this.playersInTeam(team) < this.playersInTeam(best)) best = team;
        }
        return best;
    }

    //
    // Host only actions
    //

    /** false when the room has more players than the mode holds */
    canSetMode(mode: ArenaMode) {
        return this.state.players.length <= arenaModeCapacity(mode);
    }

    setMode(mode: ArenaMode) {
        if (this.state.phase !== "lobby" || !this.canSetMode(mode)) return;
        this.state.mode = mode;
        if (getArenaRules(mode).noBots) this.state.players = this.state.players.filter((p) => !p.bot);
        // the map stays when the new mode accepts it, else the default of the mode
        const maps = getArenaRules(mode).maps;
        if (!maps.includes(this.state.map)) this.state.map = maps[0];
        this.state.score = emptyScore(mode);
        // move players out of teams that no longer exist or got too big
        const size = ArenaModeTeamSize[mode];
        const counts = new Map<ArenaTeam, number>();
        const homeless: ArenaPlayerInfo[] = [];
        for (const player of this.state.players) {
            const count = counts.get(player.team) ?? 0;
            if (this.isValidTeam(player.team) && count < size) {
                counts.set(player.team, count + 1);
            } else {
                homeless.push(player);
            }
        }
        for (const player of homeless) {
            const team = this.teams.find((t) => (counts.get(t) ?? 0) < size) ?? 0;
            counts.set(team, (counts.get(team) ?? 0) + 1);
            player.team = team;
        }
        this.broadcastLobby();
    }

    /** Turns the augments of the room off, normal or chaos (lobby only, only on the modes that accept them) */
    setAugmentOption(option: AugmentRoomOption) {
        if (this.state.phase !== "lobby" || !modeHasAugments(this.state.mode)) return;
        this.state.augments = option;
        this.broadcastLobby();
    }

    /** Picks the map of the match, one the mode accepts (lobby only) */
    setMap(map: MapDefKey) {
        if (this.state.phase !== "lobby" || !getArenaRules(this.state.mode).maps.includes(map)) return;
        this.state.map = map;
        this.broadcastLobby();
    }

    movePlayer(id: string, team: ArenaTeam) {
        const player = this.state.players.find((p) => p.id === id);
        if (!player || this.state.phase !== "lobby" || player.team === team) return;
        if (!this.isValidTeam(team) || !this.teamHasRoom(team)) return;
        player.team = team;
        this.broadcastLobby();
    }

    get botCount() {
        return this.state.players.filter((p) => p.bot).length;
    }

    /** Adds a bot to a team (lobby only, while the room and the team have room and the limit allows it) */
    addBot(team: ArenaTeam, level: ArenaBotLevel = ARENA_DEFAULT_BOT_LEVEL) {
        if (this.state.phase !== "lobby" || !this.isValidTeam(team) || !this.teamHasRoom(team)) return;
        if (getArenaRules(this.state.mode).noBots) return;
        if (this.botCount >= ARENA_MAX_BOTS || !isArenaBotLevel(level)) return;
        if (this.state.players.length >= arenaModeCapacity(this.state.mode)) return;

        // the first free number, so a removed "Bot 1" is not repeated while "Bot 2" is still there
        let n = 1;
        while (this.state.players.some((p) => p.id === `bot-${n}`)) n++;
        this.state.players.push({
            id: `bot-${n}`,
            name: `Bot ${n}`,
            team,
            kit: ArenaKits[Math.floor(Math.random() * ArenaKits.length)].id,
            // bots are always ready
            ready: true,
            bot: level,
        });
        this.broadcastLobby();
    }

    removeBot(id: string) {
        if (this.state.phase !== "lobby") return;
        const idx = this.state.players.findIndex((p) => p.id === id && p.bot);
        if (idx === -1) return;
        this.state.players.splice(idx, 1);
        this.broadcastLobby();
    }

    canStart(): string | true {
        const problem = arenaStartProblem(this.state.mode, this.teams.map((team) => this.playersInTeam(team)));
        if (problem) return problem;
        if (this.state.players.some((p) => !p.ready)) {
            return "Waiting for everyone to be ready";
        }
        return true;
    }

    startMatch() {
        if (this.canStart() !== true) return;
        if (this.state.phase !== "lobby" && this.state.phase !== "finished") return;
        this.state.score = emptyScore(this.state.mode);
        this.state.round = 0;
        this.state.winner = undefined;
        this.state.lastRoundWinner = undefined;
        // a new match starts from zero augments
        this.draft.reset();
        this.draft.configure(this.rules.augments);
        this.syncAugments();
        this.state.story = undefined;
        // the augments may open a window to choose before the first round
        if (!this.openStartWindow()) this.startRound();
    }

    backToLobby() {
        clearTimeout(this.roundTimeout);
        this.postWorker({ t: "stop" });
        this.applyNextKits();
        this.draft.reset();
        this.syncAugments();
        this.state.phase = "lobby";
        this.state.score = emptyScore(this.state.mode);
        this.state.round = 0;
        this.state.winner = undefined;
        this.scoreboard = undefined;
        this.state.story = undefined;
        for (const p of this.state.players) {
            if (p.id !== "host" && !p.bot) p.ready = false;
        }
        this.broadcastLobby();
    }

    private startRound() {
        // players left and only one team is still in the room, it takes the match
        const teamsLeft = this.teams.filter((team) => this.playersInTeam(team) > 0);
        // training and the co-op story are fine with a single team
        const minTeams = this.state.mode === "training" || isStoryMode(this.state.mode) ? 1 : 2;
        if (teamsLeft.length < minTeams) {
            this.finishMatch(teamsLeft[0] ?? this.leadingTeam());
            return;
        }

        this.state.round++;
        this.state.phase = "playing";
        this.scoreboard = undefined;
        const round = this.state.round;

        this.applyNextKits();
        // who did not choose in time gets one of its options
        this.draft.autoPick();
        // a mode with no window before the match (the story) offers the first choice inside the round, with no clock
        const start = this.rules.augments?.triggers.find((t) => t.on === "start");
        if (round === 1 && start && !hasStartWindow(this.rules)) this.offerAugments(this.playerIds, start.picks);
        const roundPlayers: ArenaRoundPlayer[] = this.state.players.map((p) => ({
            id: p.id,
            joinToken: randomToken(),
            team: p.team,
            kit: p.kit,
            ...(this.hasAugments ? { augments: this.draft.pickedBy(p.id) } : {}),
            bot: p.bot,
            name: p.name,
        }));

        this.postWorker({
            t: "startRound",
            mode: this.state.mode,
            augments: this.state.augments,
            map: this.state.map,
            round,
            players: roundPlayers,
        });

        this.syncAugments();
        this.broadcastLobby();

        for (const rp of roundPlayers) {
            if (rp.id === "host") {
                this.events.onStartRound(() => this.createLocalConnection(), rp.joinToken, round);
                continue;
            }
            const peer = this.peers.get(rp.id);
            if (peer) {
                this.sendCtl(peer, {
                    t: "round",
                    round,
                    joinToken: rp.joinToken,
                    channel: `game-${round}`,
                });
            }
        }

        this.spectateTokens.clear();
        for (const spec of this.state.spectators) this.requestSpectate(spec.id);
    }

    private createLocalConnection() {
        const connId = this.nextConnId++;
        const conn = new LocalConnection(
            (data) => this.postWorker({ t: "msg", connId, data }, [data]),
            () => {
                if (!this.localConns.has(connId)) return;
                this.localConns.delete(connId);
                this.postWorker({ t: "close", connId });
            },
        );
        this.localConns.set(connId, conn);
        this.postWorker({ t: "open", connId });
        return conn;
    }

    private onRoundOver(round: number, winner: ArenaRoundResult) {
        if (round !== this.state.round || this.state.phase !== "playing") return;
        if (winner !== -1) this.state.score[winner]++;
        this.state.lastRoundWinner = winner;

        const roundsToWin = getArenaRules(this.state.mode).roundsToWin;
        const matchWinner = this.state.score.findIndex((s) => s >= roundsToWin);
        if (matchWinner !== -1) {
            this.finishMatch(matchWinner);
            return;
        }
        // a match of a single round ends on a draw too, replaying it would be another full round
        if (roundsToWin === 1 && winner === -1) {
            this.finishMatch(-1);
            return;
        }

        this.state.phase = "intermission";
        // each player gets its own 3 options, the others are not told
        const between = this.rules.augments?.triggers.find((t) => t.on === "intermission");
        if (between) this.offerAugments(this.playerIds, between.picks);
        this.syncAugments();
        this.broadcastLobby();
        const seconds = intermissionSeconds(this.rules, this.state.round);
        this.roundTimeout = window.setTimeout(() => {
            if (this.state.phase === "intermission") this.startRound();
        }, seconds * 1000);
    }

    /** the rules of the room, with its augments */
    private get rules() {
        return lobbyRules(this.state);
    }

    private get hasAugments() {
        return this.rules.augments !== undefined;
    }

    /**
     * Sends each player its own augments and options (`AugmentDraft.view`), one message per
     * player. Never part of the lobby state, which goes to everybody.
     */
    private syncAugments() {
        if (!this.hasAugments) return;
        for (const player of this.state.players) this.sendAugmentView(player.id);
    }

    /** the view of one player, to that player only (a bot has none: nobody is behind it) */
    private sendAugmentView(playerId: string) {
        const view = this.viewOf(playerId);
        if (playerId === this.youId) {
            this.setAugmentView(view);
            return;
        }
        const peer = this.peers.get(playerId);
        if (peer) this.sendCtl(peer, { t: "augments", view });
    }

    /**
     * What the player may know: its own view and, where the team sees it (`teamSees`, the story), what the
     * others of its team picked. Never the options of anybody else, and nobody of another team.
     */
    private viewOf(playerId: string): ArenaAugmentView {
        const view = this.draft.view(playerId);
        if (!this.rules.augments?.teamSees) return view;
        const team = this.state.players.find((p) => p.id === playerId)?.team;
        const mates: Record<string, string[]> = {};
        for (const p of this.state.players) {
            if (p.id !== playerId && p.team === team) mates[p.id] = this.draft.pickedBy(p.id);
        }
        return { ...view, mates };
    }

    private get playerIds() {
        return this.state.players.map((p) => p.id);
    }

    /** gives the choices of a trigger to these players. A bot is nobody's to ask: it takes one at random now */
    private offerAugments(ids: readonly string[], picks: number, seconds?: number) {
        this.draft.offer(ids, picks, seconds);
        for (const id of ids) {
            if (this.state.players.find((p) => p.id === id)?.bot) this.draft.autoPickPlayer(id);
        }
    }

    /**
     * What changed in the augments of these players in the middle of a round: each one gets its own view
     * and the game gets its list of picks, which gives the new ones on the spot.
     */
    private afterAugmentChange(ids: readonly string[]) {
        // where the team sees the picks of each other, a pick changes the view of everybody
        for (const id of this.rules.augments?.teamSees ? this.playerIds : ids) this.sendAugmentView(id);
        for (const id of ids) {
            if (this.state.phase === "playing") {
                this.postWorker({ t: "setAugments", round: this.state.round, id, augments: this.draft.pickedBy(id) });
            }
        }
    }

    /** a player takes one of its options, in the window before a round or in the middle of it */
    private takeAugment(playerId: string, augmentId: string) {
        const phase = this.state.phase;
        if (!this.hasAugments || (phase !== "intermission" && phase !== "playing")) return;
        if (!this.draft.pick(playerId, augmentId)) return;
        this.afterAugmentChange([playerId]);
        // the window before the first round closes as soon as everybody has chosen
        if (phase === "intermission" && this.state.round === 0 && !this.draft.anyPending(this.playerIds)) {
            clearTimeout(this.roundTimeout);
            this.startRound();
        }
    }

    /** the choices of the middle of a round whose time ran out are taken at random */
    private expireAugments() {
        if (this.state.phase !== "playing" || !this.hasAugments) return;
        const changed = this.draft.expire();
        if (changed.length > 0) this.afterAugmentChange(changed);
    }

    /** what the worker saw in the round, for the triggers of the augments */
    private onAugmentEvent(event: AugmentEvent, round: number) {
        if (round !== this.state.round || this.state.phase !== "playing" || !this.hasAugments) return;
        if (event.on === "overtime") {
            // nothing else is offered: the choices still open are decided
            this.afterAugmentChange(this.draft.autoPick());
            return;
        }
        const roster = this.state.players.map((p) => ({ id: p.id, team: p.team }));
        const offered = this.draft.event(event, roster);
        for (const id of offered) {
            if (this.state.players.find((p) => p.id === id)?.bot) this.draft.autoPickPlayer(id);
        }
        this.afterAugmentChange(offered);
    }

    /**
     * Opens the window to choose before the first round when the mode has one (`start` trigger). The round
     * starts when everybody chose or the time ends. Returns false when there is no window.
     */
    private openStartWindow() {
        const rules = this.rules;
        const start = rules.augments?.triggers.find((t) => t.on === "start");
        if (!start || !hasStartWindow(rules)) return false;
        this.offerAugments(this.playerIds, start.picks);
        if (!this.draft.anyPending(this.playerIds)) return false;

        this.state.phase = "intermission";
        this.state.round = 0;
        this.syncAugments();
        this.broadcastLobby();
        this.roundTimeout = window.setTimeout(() => {
            if (this.state.phase === "intermission" && this.state.round === 0) this.startRound();
        }, intermissionSeconds(rules, 0) * 1000);
        return true;
    }

    private leadingTeam(): ArenaTeam {
        const best = Math.max(...this.state.score);
        return Math.max(0, this.state.score.indexOf(best));
    }

    private finishMatch(winner: ArenaRoundResult) {
        this.state.phase = "finished";
        this.state.winner = winner;
        this.broadcastLobby();
    }

    //
    // Shared actions
    //

    setKit(kit: string) {
        const you = this.you;
        if (!you || !isArenaKit(kit)) return;
        this.setPlayerKit(you, kit);
        this.broadcastLobby();
    }

    /**
     * In the lobby the kit changes right away. During a match it's kept for the next round:
     * player.kit is what everyone sees, so the new pick stays hidden until the round starts.
     */
    private setPlayerKit(player: ArenaPlayerInfo, kit: string) {
        if (this.state.phase === "lobby") {
            player.kit = kit;
            this.nextKits.delete(player.id);
        } else {
            this.nextKits.set(player.id, kit);
            // a mode with respawn hands the new kit out when the player comes back
            if (this.state.phase === "playing") {
                this.postWorker({ t: "setKit", round: this.state.round, id: player.id, kit });
            }
        }
    }

    private applyNextKits() {
        for (const player of this.state.players) {
            const kit = this.nextKits.get(player.id);
            if (kit) player.kit = kit;
        }
        this.nextKits.clear();
    }

    setTeam(team: ArenaTeam) {
        this.movePlayer("host", team);
    }

    setReady(_ready: boolean) {
        // the host is always ready, it starts the match
    }

    pickAugment(id: string) {
        this.takeAugment(this.youId, id);
    }

    spectate() {
        // the host runs the match, it always plays
    }

    close(reason = "") {
        if (this.closed) return;
        this.closed = true;
        clearTimeout(this.roundTimeout);
        clearInterval(this.netTimer);
        clearInterval(this.augmentTimer);
        unregisterNetStats("host");
        for (const peer of this.peers.values()) {
            unregisterNetStats(peer.id);
            this.sendCtl(peer, { t: "kick", reason: "The host closed the room" });
            peer.pc.close();
        }
        this.peers.clear();
        this.signal.close();
        this.worker.terminate();
        for (const local of this.localConns.values()) local.remoteClose();
        this.localConns.clear();
        this.events.onClosed(reason);
    }
}

//
// Guest
//

export class ArenaGuestSession extends ArenaSession {
    readonly isHost = false;
    get signalKind() {
        return this.signal.kind;
    }
    private signal: SignalTransport;
    private pc: RTCPeerConnection;
    private ctl: RTCDataChannel | null = null;
    private connected = false;
    /** control messages asked for before the channel to the host opened */
    private ctlQueue = new ArenaCtlQueue<ArenaCtlMsg>();
    private ctlOpened = false;
    /** the last ready the guest asked for, until the host's lobby shows it */
    private askedReady: boolean | undefined;
    /** this guest's own view of its connection to the host */
    readonly net: NetSampler;
    private ice: IceTracker;
    private netTimer = 0;

    constructor(
        events: ArenaSessionEvents,
        room: string,
        private name: string,
        private kit: string,
        /** the secret of the invite link, what the host asked the signaling server to check */
        private secret?: string,
    ) {
        super(events);
        this.state.room = room.toUpperCase();

        this.pc = new RTCPeerConnection({ iceServers: getIceServers() });
        this.net = new NetSampler(this.pc);
        this.netTimer = window.setInterval(() => {
            this.net.sample().catch((err) => console.warn("Failed to read arena stats", err));
        }, NET_SAMPLE_MS);
        this.ice = new IceTracker(this.pc);
        registerNetStats("you", () => ({ ...this.net.summary(), ice: this.ice.summary(), signal: this.signal.kind }));
        this.pc.ondatachannel = (e) => {
            if (e.channel.label === "ctl") this.setupCtl(e.channel);
        };
        this.pc.onconnectionstatechange = () => {
            const state = this.pc.connectionState;
            if (state === "connected") {
                this.connected = true;
            } else if (state === "failed") {
                this.close(
                    `Could not connect to the host: ${this.ice.failureReason()}`,
                );
            } else if (state === "closed" || (state === "disconnected" && this.connected)) {
                // "disconnected" can recover, give it a moment
                setTimeout(() => {
                    if (this.pc.connectionState !== "connected") this.close("Lost connection to the host");
                }, 5000);
            }
        };

        events.onStatus("Connecting to room...");
        this.signal = createSignalTransport(
            () =>
                this.signal.send({
                    t: "join",
                    room: this.state.room,
                    auth: this.secret ? inviteAuth(this.secret) : undefined,
                }),
            this.state.room,
        );
        wirePeerSignaling(this.pc, this.signal, "host");
        this.signal.onMsg = (msg) => this.onSignalMsg(msg);
        this.signal.onClose = () => {
            if (!this.connected) this.close("Failed to connect to the signaling server");
        };
    }

    private onSignalMsg(msg: SignalMsg) {
        switch (msg.t) {
            case "room":
                this.youId = msg.peerId;
                this.events.onStatus("Connecting to host...");
                break;
            case "signal":
                if (msg.from === "host") handleSignalData(this.pc, this.signal, "host", msg.data);
                break;
            case "hostLeft":
                if (!this.connected) this.close("The host left the room");
                break;
            case "error":
                this.close(
                    msg.error === "room_not_found"
                        ? "Room not found (is the invite link complete?)"
                        : msg.error === "room_full"
                        ? "Room is full"
                        : msg.error === "invalid_secret"
                        ? "This invite is incomplete or wrong: ask the host for the whole link"
                        : `Error: ${msg.error}`,
                );
                break;
        }
    }

    private setupCtl(channel: RTCDataChannel) {
        this.ctl = channel;
        channel.onopen = () => {
            this.ctlOpened = true;
            this.sendCtl({ t: "hello", name: this.name, kit: this.kit, version: arenaVersion() });
            // the host adds this guest on hello, so what was asked for meanwhile goes after it
            for (const msg of this.ctlQueue.drain()) this.sendCtl(msg);
            this.events.onStatus("");
        };
        channel.onmessage = (e) => {
            try {
                this.onCtlMsg(JSON.parse(e.data));
            } catch (err) {
                console.error("Invalid arena ctl msg", err);
            }
        };
        channel.onclose = () => this.close("Lost connection to the host");
    }

    private onCtlMsg(msg: ArenaCtlMsg) {
        switch (msg.t) {
            case "lobby":
                this.state = msg.state;
                this.youId = msg.you;
                if (this.you?.ready === this.askedReady) this.askedReady = undefined;
                this.events.onLobby(this.state, this.youId);
                break;
            case "round": {
                const label = msg.channel;
                this.events.onStartRound(
                    () => new RtcConnection(this.pc.createDataChannel(label, { ordered: true })),
                    msg.joinToken,
                    msg.round,
                );
                break;
            }
            case "score":
                this.scoreboard = msg.score;
                this.events.onScore();
                break;
            case "augments":
                this.setAugmentView({
                    picked: Array.isArray(msg.view?.picked) ? msg.view.picked.map(String) : [],
                    ...(Array.isArray(msg.view?.offer) ? { offer: msg.view.offer.map(String) } : {}),
                    ...(typeof msg.view?.seconds === "number" ? { seconds: msg.view.seconds } : {}),
                    ...(typeof msg.view?.queued === "number" ? { queued: msg.view.queued } : {}),
                    ...(msg.view?.mates && typeof msg.view.mates === "object"
                        ? {
                            mates: Object.fromEntries(
                                Object.entries(msg.view.mates).map(([id, picks]) => [id, picks.map(String)]),
                            ),
                        }
                        : {}),
                });
                break;
            case "version": {
                const warning = versionWarning(arenaVersion(), msg.version, "The host");
                if (warning) this.events.onStatus(warning);
                break;
            }
            case "kick":
                this.close(msg.reason);
                break;
        }
    }

    private sendCtl(msg: ArenaCtlMsg) {
        if (this.ctl?.readyState === "open") {
            this.ctl.send(JSON.stringify(msg));
        } else if (!this.ctlOpened) {
            this.ctlQueue.push(msg);
        }
    }

    get wantsReady() {
        return this.askedReady ?? super.wantsReady;
    }

    get connecting() {
        return !this.ctlOpened;
    }

    setKit(kit: string) {
        this.kit = kit;
        this.sendCtl({ t: "setKit", kit });
    }

    setTeam(team: ArenaTeam) {
        this.askedReady = undefined; // the host resets ready on a team change
        this.sendCtl({ t: "setTeam", team });
    }

    setReady(ready: boolean) {
        this.askedReady = ready;
        this.sendCtl({ t: "ready", ready });
    }

    spectate() {
        this.sendCtl({ t: "spectate" });
    }

    pickAugment(id: string) {
        // the host answers with the new view, which is what the screen shows
        this.sendCtl({ t: "pickAugment", id });
    }

    close(reason = "") {
        if (this.closed) return;
        this.closed = true;
        clearInterval(this.netTimer);
        unregisterNetStats("you");
        this.signal.close();
        this.pc.close();
        this.events.onClosed(reason);
    }
}
