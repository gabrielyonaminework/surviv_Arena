import { Game, type JoinTokenData } from "../../../../server/src/game/game.ts";
import type { Group } from "../../../../server/src/game/group.ts";
import type { Player } from "../../../../server/src/game/objects/player.ts";
import { GameConfig, TeamMode } from "../../../../shared/gameConfig.ts";
import { util } from "../../../../shared/utils/util.ts";
import { v2, type Vec2 } from "../../../../shared/utils/v2.ts";
import type { ArenaRoundView, ArenaRules } from "../arenaRules.ts";
import { ARENA_ROUND_COUNTDOWN, type ArenaRoundPlayer, type ArenaRoundResult, type ArenaTeam } from "../arenaTypes.ts";

/** Teams of 1 are every player for itself, and the map grows with the team size */
function teamModeOf(teamSize: number) {
    if (teamSize <= 1) return TeamMode.Solo;
    return teamSize === 2 ? TeamMode.Duo : TeamMode.Squad;
}

/** Max seconds to wait for every player to connect before starting anyway */
const JOIN_TIMEOUT = 15;

/** Random points tried to find where a player respawns */
const RESPAWN_TRIES = 200;

/**
 * A regular survev Game with arena rules:
 * - Only the players of the match can join (one join token per player)
 * - Each team spawns evenly spread around a small map
 * - The round starts when everyone joined, after a short countdown where players are frozen
 *
 * What changes from one mode to another (loadout, victory, gas, map, team layout) comes from
 * the `ArenaRules` the game is created with, see `arenaRules.ts`.
 */
export class ArenaGame extends Game {
    readonly arenaPlayers: ArenaRoundPlayer[];
    readonly round: number;

    readonly teamCount: number;
    /** one group per team on team modes */
    private _teamGroups: Array<Group | undefined> = [];
    private _slotByPlayer = new Map<Player, number>();
    private _spawnAngle = Math.random() * Math.PI * 2;

    private _joinTicker = 0;
    countdown = -1;
    private _roundOverSent = false;

    /** dead players waiting to come back, with the `startedTime` they come back at */
    private _respawnAt = new Map<Player, number>();

    /** spectator tokens waiting for a living player to follow */
    private _pendingSpectators = new Set<string>();
    /** called when a spectator token becomes usable, so the host can hand it out */
    onSpectatorReady: (token: string) => void = () => {};

    constructor(
        id: string,
        readonly rules: ArenaRules,
        round: number,
        players: ArenaRoundPlayer[],
        readonly onRoundOver: (winner: ArenaRoundResult) => void,
    ) {
        super(id, {
            mapName: rules.mapName,
            teamMode: teamModeOf(rules.teamSize),
        });
        this.arenaPlayers = players;
        this.round = round;
        this.teamCount = rules.teamCount;

        // we control when the round starts
        this.preventStart = true;

        if (this.isTeamMode) {
            for (let i = 0; i < this.teamCount; i++) {
                this._teamGroups.push(this.playerBarn.addGroup(false));
            }
        }

        for (let i = 0; i < players.length; i++) {
            const p = players[i];
            const group = this._teamGroups[p.team];
            this.joinTokens.set(p.joinToken, {
                type: "join",
                // tokens stay valid for the whole round so players can reconnect
                expiresAt: Date.now() + 60 * 60 * 1000,
                data: {
                    userId: null,
                    findGameIp: `arena-${p.id}`,
                    arenaSlot: i,
                    groupData: {
                        autoFill: false,
                        playerCount: 1,
                        groupHashToJoin: group?.hash ?? "",
                    },
                },
            });
        }
    }

    getArenaTeam(player: Player): ArenaTeam | undefined {
        const slot = this._slotByPlayer.get(player);
        if (slot === undefined) return undefined;
        return this.arenaPlayers[slot].team;
    }

    /**
     * Changes the kit a player gets the next time `rules.loadout` runs for it, which is the
     * respawn: the round start already handed out the kit it joined with.
     */
    setKit(id: string, kit: string) {
        const arenaPlayer = this.arenaPlayers.find((p) => p.id === id);
        if (arenaPlayer) arenaPlayer.kit = kit;
    }

    override onPlayerJoined(player: Player, joinData: JoinTokenData) {
        const slot = joinData.arenaSlot;
        if (slot === undefined) return;
        const arenaPlayer = this.arenaPlayers[slot];
        this._slotByPlayer.set(player, slot);

        this._moveToTeamSpawn(player, arenaPlayer.team);
        this.rules.loadout(player, arenaPlayer);
        this._registerPendingSpectators();
    }

    /**
     * Lets someone watch the round. A spectate token must point to a living player, so the
     * token is only registered (and onSpectatorReady called) once a player is in the game.
     * The game then moves the spectator to another player when the one it follows dies.
     */
    addSpectator(token: string) {
        this._pendingSpectators.add(token);
        this._registerPendingSpectators();
    }

    private _registerPendingSpectators() {
        if (this._pendingSpectators.size === 0 || this.over) return;
        const target = this.playerBarn.livingPlayers.find((p) => !p.dead && !p.disconnected);
        if (!target) return;
        for (const token of this._pendingSpectators) {
            this.addSpectateToken(token, {
                playerId: target.__id,
                specAnon: false,
                noSpecCooldown: true,
            });
            this.onSpectatorReady(token);
        }
        this._pendingSpectators.clear();
    }

    private _getTeamSpawnCenter(team: ArenaTeam): Vec2 {
        const center = this.map.center;
        const dist = (this.map.width - 2 * (this.map.shoreInset + this.map.grassInset)) * 0.36;
        // teams spread evenly around the center (opposite sides with 2 teams)
        const angle = this._spawnAngle + (team * Math.PI * 2) / this.teamCount;
        return v2.add(center, v2.mul(v2.create(Math.cos(angle), Math.sin(angle)), dist));
    }

    private _findTeamSpawn(player: Player, team: ArenaTeam): Vec2 {
        const spawnCenter = this._getTeamSpawnCenter(team);
        return this.map.getRandomSpawnPos(
            () => v2.add(spawnCenter, util.randomPointInCircle(6)),
            player.group,
            player.team,
        );
    }

    private _moveToTeamSpawn(player: Player, team: ArenaTeam) {
        const pos = this._findTeamSpawn(player, team);
        v2.set(player.pos, pos);
        player.layer = 0;
        this.grid.updateObject(player);
        player.setDirty();
    }

    /**
     * Called once when a player of the match dies. With a respawn rule the player is
     * scheduled to come back and gets no game over message, so its client keeps playing.
     * Leavers and deaths after the round ended stay dead.
     */
    override willRespawn(player: Player) {
        const respawn = this.rules.respawn;
        if (respawn.type === "none" || this.over) return false;
        if (!this._slotByPlayer.has(player) || player.disconnected) return false;

        this._respawnAt.set(player, this.startedTime + respawn.delay);
        return true;
    }

    /**
     * A point where a player can stand (no obstacle, water or gas) as far as possible from
     * the living players of other teams: the first of the random points at least
     * `minSpawnRad` away from all of them, else the farthest tried.
     */
    private _getRespawnPos(player: Player, team: ArenaTeam): Vec2 {
        const map = this.map;
        const inset = map.shoreInset + map.grassInset;
        const enemies = this.playerBarn.livingPlayers.filter((p) => this.getArenaTeam(p) !== team);

        let best: Vec2 | undefined;
        let bestDist = -1;
        for (let i = 0; i < RESPAWN_TRIES; i++) {
            const pos = v2.create(
                util.random(inset, map.width - inset),
                util.random(inset, map.height - inset),
            );
            if (!map.canPlayerSpawn(pos)) continue;
            if (this.gas.isInGas(pos) || this.gas.isOutSideSafeZone(pos)) continue;

            let dist = Infinity;
            for (const enemy of enemies) dist = Math.min(dist, v2.distance(enemy.pos, pos));
            if (dist > bestDist) {
                best = pos;
                bestDist = dist;
            }
            if (dist >= GameConfig.player.minSpawnRad) break;
        }

        // shortcut: nothing free in the tries (gas too small, map full), the team spawn
        // always has a position, even if it is not the best one
        return best ?? this._findTeamSpawn(player, team);
    }

    private _updateRespawns() {
        if (this._respawnAt.size === 0 || this.stopped) return;

        if (this.over) {
            // the round ended while they waited: they get the end of round message
            // that the death spared them
            for (const player of this._respawnAt.keys()) player.addGameOverMsg();
            this._respawnAt.clear();
            return;
        }

        for (const [player, at] of this._respawnAt) {
            if (player.disconnected) {
                this._respawnAt.delete(player);
                continue;
            }
            if (this.startedTime < at) continue;

            this._respawnAt.delete(player);
            const arenaPlayer = this.arenaPlayers[this._slotByPlayer.get(player)!];
            player.respawn(this._getRespawnPos(player, arenaPlayer.team));
            this.rules.loadout(player, arenaPlayer);
            if (this.rules.spawnProtection > 0) player.protect(this.rules.spawnProtection);
        }
    }

    private _freezePlayers() {
        for (const player of this.playerBarn.players) {
            player.moveLeft = false;
            player.moveRight = false;
            player.moveUp = false;
            player.moveDown = false;
            player.touchMoveActive = false;
            player.shootStart = false;
            player.shootHold = false;
        }
    }

    override update(dt?: number) {
        if (this.stopped) return;

        if (!this.started) {
            const step = dt ?? 1 / 100;
            const joined = this._slotByPlayer.size;
            const everyone = joined >= this.arenaPlayers.length;
            this._joinTicker += step;

            if (this.countdown < 0 && joined > 0 && (everyone || this._joinTicker > JOIN_TIMEOUT)) {
                this.countdown = ARENA_ROUND_COUNTDOWN;
            }

            if (this.countdown >= 0) {
                this.countdown -= step;
                if (this.countdown <= 0) {
                    this.started = true;
                    if (this.rules.gas) this.gas.advanceGasStage();
                    // the protection runs from the first moment they can move
                    this._protectAll();
                }
            }

            this._freezePlayers();
        }

        super.update(dt);
        this._updateRespawns();

        // the time limit ends the round without anyone dying, so the victory rule is asked here
        const limit = this.rules.timeLimit;
        if (limit !== undefined && this.started && this.startedTime >= limit) this.checkGameOver();
    }

    private _protectAll() {
        const seconds = this.rules.spawnProtection;
        if (seconds <= 0) return;
        for (const player of this.playerBarn.livingPlayers) player.protect(seconds);
    }

    /** What the victory rule sees of the round right now */
    roundView(): ArenaRoundView {
        const aliveTeams = new Set<ArenaTeam>();
        for (const player of this.playerBarn.livingPlayers) {
            if (player.dead) continue;
            const team = this.getArenaTeam(player);
            if (team !== undefined) aliveTeams.add(team);
        }

        const kills = new Array<number>(this.teamCount).fill(0);
        for (const player of this.playerBarn.players) {
            const team = this.getArenaTeam(player);
            if (team !== undefined) kills[team] += player.kills;
        }

        return { aliveTeams: [...aliveTeams], kills, elapsed: this.startedTime };
    }

    // called by the game when a player dies or leaves, and by update() once `timeLimit` is over
    override checkGameOver() {
        if (this.over || !this.started) return;

        const winner = this.rules.victory(this.roundView());
        if (winner === undefined) return;

        this.over = true;

        // with respawn the winners may be dead and waiting, so every player is looked at,
        // the living ones first
        const winnerPlayer = this.playerBarn.livingPlayers.find((p) => {
            return !p.dead && this.getArenaTeam(p) === winner;
        }) ?? this.playerBarn.players.find((p) => this.getArenaTeam(p) === winner);
        this.winningTeamId = winnerPlayer?.teamId ?? 0;

        // send win emoji after 1 second
        this.playerBarn.sendWinEmoteTicker = 1;
        // give some time to see the result before the round game closes
        this.stopTicker = 3;

        this.updateData();

        if (!this._roundOverSent) {
            this._roundOverSent = true;
            this.onRoundOver(winner);
        }
    }
}
