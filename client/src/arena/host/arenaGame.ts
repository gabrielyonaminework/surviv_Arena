import { Game, type JoinTokenData } from "../../../../server/src/game/game.ts";
import type { Group } from "../../../../server/src/game/group.ts";
import type { DamageParams } from "../../../../server/src/game/objects/gameObject.ts";
import type { Player } from "../../../../server/src/game/objects/player.ts";
import type { MapDefKey } from "../../../../shared/defs/mapDefs.ts";
import { GameObjectDefs } from "../../../../shared/defs/register.ts";
import { GameConfig, TeamMode } from "../../../../shared/gameConfig.ts";
import { util } from "../../../../shared/utils/util.ts";
import { v2, type Vec2 } from "../../../../shared/utils/v2.ts";
import { botProfileOf } from "../arenaBots.ts";
import { ArenaMaps, freeSpotNear } from "../arenaMaps.ts";
import type { ArenaOvertime, ArenaRoundView, ArenaRules } from "../arenaRules.ts";
import { ARENA_ROUND_COUNTDOWN, type ArenaRoundPlayer, type ArenaRoundResult, type ArenaTeam } from "../arenaTypes.ts";
import { grantNewAugments, updateAugments } from "../augmentEffects.ts";
import type { AugmentEvent } from "../augments.ts";
import { BotManager } from "./bots/botManager.ts";

/** Teams of 1 are every player for itself, and the map grows with the team size */
function teamModeOf(teamSize: number) {
    if (teamSize <= 1) return TeamMode.Solo;
    return teamSize === 2 ? TeamMode.Duo : TeamMode.Squad;
}

/** Max seconds to wait for every player to connect before starting anyway */
const JOIN_TIMEOUT = 15;

/** Random points tried to find where a player respawns */
const RESPAWN_TRIES = 200;

/** A spawn point of the map is taken when a living player stands closer than this */
const SPAWN_CROWD = 4;

/** The map the match asked for when the mode accepts it, else the first map of the mode */
function pickMap(rules: ArenaRules, map: MapDefKey | undefined) {
    return map && rules.maps.includes(map) ? map : rules.maps[0];
}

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
    /** the spawn points of the map in world positions, empty on a generated map (see `ArenaMapInfo.spawns`) */
    private _mapSpawns: Array<{ team?: number; pos: Vec2 }>;

    private _joinTicker = 0;
    countdown = -1;
    protected _roundOverSent = false;

    /** dead players waiting to come back, with the `startedTime` they come back at */
    private _respawnAt = new Map<Player, number>();

    /** levels reached by each player on the modes with `rules.levels`, missing: level 0 */
    private _levels = new Map<Player, number>();

    /** true while the game updates its objects (the deaths of the tick are being counted) */
    private _updating = false;
    /** teams that still fight in the overtime, undefined while it has not started */
    private _overtimeTeams?: ArenaTeam[];
    /** players out of the overtime: dead for good, without game over message, watching the others */
    private _watchers = new Set<Player>();

    /** the players without a client (see `ArenaRoundPlayer.bot`), they are in the game as soon as it is created */
    readonly bots: BotManager;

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
        /** the map the host picked in the lobby, the first of `rules.maps` when missing or not accepted */
        map?: MapDefKey,
    ) {
        super(id, {
            mapName: pickMap(rules, map),
            teamMode: teamModeOf(rules.teamSize),
        });
        this._mapSpawns = (ArenaMaps[this.mapName]?.spawns ?? []).map((s) => ({
            team: s.team,
            pos: v2.add(this.map.center, s.pos),
        }));
        this.arenaPlayers = players;
        this.round = round;
        this.teamCount = rules.teamCount;

        // we control when the round starts
        this.preventStart = true;

        this.bots = new BotManager(this, (self, other) => this.getArenaTeam(self) !== this.getArenaTeam(other));

        if (this.isTeamMode) {
            for (let i = 0; i < this.teamCount; i++) {
                this._teamGroups.push(this.playerBarn.addGroup(false));
            }
        }

        for (let i = 0; i < players.length; i++) {
            const p = players[i];
            const group = this._teamGroups[p.team];
            const data: JoinTokenData = {
                userId: null,
                findGameIp: `arena-${p.id}`,
                arenaSlot: i,
                groupData: {
                    autoFill: false,
                    playerCount: 1,
                    groupHashToJoin: group?.hash ?? "",
                },
            };
            if (p.bot) {
                // no connection to wait for: the bot is in the game now
                this.bots.add(p.name ?? p.id, data, botProfileOf(p.bot));
                continue;
            }
            this.joinTokens.set(p.joinToken, {
                type: "join",
                // tokens stay valid for the whole round so players can reconnect
                expiresAt: Date.now() + 60 * 60 * 1000,
                data,
            });
        }
    }

    getArenaTeam(player: Player): ArenaTeam | undefined {
        const slot = this._slotByPlayer.get(player);
        if (slot === undefined) return undefined;
        return this.arenaPlayers[slot].team;
    }

    /** Level of a player (see `ArenaLevels`), always 0 on the modes without levels */
    levelOf(player: Player) {
        return this._levels.get(player) ?? 0;
    }

    /** Only the players of the match can be followed, not the zombies of the story */
    override canSpectate(player: Player) {
        return this._slotByPlayer.has(player);
    }

    override allowsLoot() {
        return !this.rules.noLoot;
    }

    /**
     * A kill raises the level of the killer and hands it the next weapon at once, even
     * loaded in the middle of a fight; dying to a melee weapon lowers the level of the victim.
     * The levels do not change in the overtime, it is decided by surviving.
     */
    override onPlayerKilled(player: Player, killer: Player | undefined, params: DamageParams) {
        this._reportKill(player, killer);

        const levels = this.rules.levels;
        if (!levels || this.over || this._overtimeTeams) return;
        if (!killer || !this._slotByPlayer.has(killer) || !this._slotByPlayer.has(player)) return;

        const last = levels.weapons.length;
        const level = Math.min(this.levelOf(killer) + 1, last);
        this._levels.set(killer, level);
        // a killer that died in the same moment gets the weapon when it comes back
        if (!killer.dead && level < last) levels.giveWeapon(killer, level);

        const def = GameObjectDefs.typeToDefSafe(params.gameSourceType ?? "");
        if (def?.type === "melee" && params.damageType === GameConfig.DamageType.Player) {
            this._levels.set(player, Math.max(0, this.levelOf(player) - levels.meleeDeathPenalty));
        }
    }

    /** called for what the augment triggers count (a kill, the overtime), only in a match with augments */
    onAugmentEvent: (event: AugmentEvent) => void = () => {};

    /** the id of the player in the match (`ArenaRoundPlayer.id`), undefined for someone out of it (a zombie) */
    arenaIdOf(player: Player): string | undefined {
        const slot = this._slotByPlayer.get(player);
        return slot === undefined ? undefined : this.arenaPlayers[slot].id;
    }

    /** a kill against another team is a kill for the killer and a death for the victim; none in the overtime */
    private _reportKill(victim: Player, killer: Player | undefined) {
        if (!this.rules.augments || this.over || this._overtimeTeams) return;
        const victimId = this.arenaIdOf(victim);
        if (victimId === undefined) return;
        this.onAugmentEvent({ on: "kill", killer: killer ? this.arenaIdOf(killer) : undefined, victim: victimId });
    }

    /**
     * The augments of a player changed in the middle of the round: its list is kept for the next
     * respawn and, if it is alive, the new ones are given to it now. The ones it already had are not
     * applied again (see `grantNewAugments`).
     */
    setAugments(id: string, augments: string[]) {
        const slot = this.arenaPlayers.findIndex((p) => p.id === id);
        if (slot === -1) return;
        this.arenaPlayers[slot].augments = [...augments];
        const player = [...this._slotByPlayer].find(([, s]) => s === slot)?.[0];
        if (player && !player.dead) grantNewAugments(player, augments);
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
        this.rules.loadout(player, arenaPlayer, this.levelOf(player));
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
        const target = this.playerBarn.livingPlayers.find((p) => {
            return !p.dead && !p.disconnected && this._slotByPlayer.has(p);
        });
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

    protected _getTeamSpawnCenter(team: ArenaTeam): Vec2 {
        const center = this.map.center;
        const dist = (this.map.width - 2 * (this.map.shoreInset + this.map.grassInset)) * 0.36;
        // teams spread evenly around the center (opposite sides with 2 teams)
        const angle = this._spawnAngle + (team * Math.PI * 2) / this.teamCount;
        return v2.add(center, v2.mul(v2.create(Math.cos(angle), Math.sin(angle)), dist));
    }

    protected _findTeamSpawn(player: Player, team: ArenaTeam): Vec2 {
        const spawnCenter = this._getTeamSpawnCenter(team);
        return this.map.getRandomSpawnPos(
            () => v2.add(spawnCenter, util.randomPointInCircle(6)),
            // the player stands where it joined, and that must not make its own team spawn look crowded
            player.group,
            player.team,
            player,
        );
    }

    /** Indexes of the map spawn points, the ones of `team` first, then the ones of any team, then the rest */
    private _spawnTiers(team: ArenaTeam) {
        const tiers: number[][] = [[], [], []];
        this._mapSpawns.forEach((s, i) => tiers[s.team === team ? 0 : s.team === undefined ? 1 : 2].push(i));
        return tiers;
    }

    /**
     * The spawn point among `indexes` that is free (see `freeSpotNear`), nobody stands on it and
     * is the farthest from the living players of other teams, with that distance.
     * `self` is a player that comes back, it does not count as an enemy or as a crowd.
     */
    private _farthestSpawn(indexes: number[], team: ArenaTeam, self?: Player) {
        const others = this.playerBarn.livingPlayers.filter((p) => p !== self && !p.dead);
        const enemies = others.filter((p) => {
            const other = this.getArenaTeam(p);
            return other !== undefined && other !== team;
        });

        let best: { spot: Vec2; dist: number } | undefined;
        // shuffled, so the points that tie (at the start of a round) are not always the same
        const order = [...indexes];
        util.shuffleArray(order);
        for (const i of order) {
            const spot = freeSpotNear(this._mapSpawns[i].pos, (pos) => this.map.canPlayerSpawn(pos));
            if (!spot || others.some((p) => v2.distance(p.pos, spot) < SPAWN_CROWD)) continue;

            let dist = Infinity;
            for (const enemy of enemies) dist = Math.min(dist, v2.distance(enemy.pos, spot));
            if (!best || dist > best.dist) best = { spot, dist };
        }
        return best;
    }

    /** Where a player starts the round on a map with spawn points: its team's first, then the others */
    private _findMapStart(team: ArenaTeam): Vec2 | undefined {
        for (const tier of this._spawnTiers(team)) {
            const best = this._farthestSpawn(tier, team);
            if (best) return best.spot;
        }
        return undefined;
    }

    protected _moveToTeamSpawn(player: Player, team: ArenaTeam) {
        const pos = this._findMapStart(team) ?? this._findTeamSpawn(player, team);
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
        if (this.over || !this._slotByPlayer.has(player) || player.disconnected) return false;

        // overtime: nobody comes back, the dead watch the others instead of getting the end screen
        if (this._overtimeTeams) {
            this._watchers.add(player);
            return true;
        }

        if (respawn.type === "none") return false;
        this._respawnAt.set(player, this.startedTime + respawn.delay);
        return true;
    }

    /** True once the time ran out with a tie at the top and the overtime started */
    get overtime() {
        return this._overtimeTeams !== undefined;
    }

    /**
     * Overtime (see `ArenaOvertime`): the gas starts closing, the tied teams get everyone back
     * with full health and the loadout, and everybody else leaves the round to watch it.
     */
    private _startOvertime(teams: ArenaTeam[], overtime: ArenaOvertime) {
        this._overtimeTeams = teams;
        // the choices still open are decided for the players, the overtime offers nothing else
        if (this.rules.augments) this.onAugmentEvent({ on: "overtime" });
        const fights = (player: Player) => teams.includes(this.getArenaTeam(player) as ArenaTeam);

        // before anybody comes back, so they come back inside the first safe zone
        this.gas.startWith(overtime.gasStages);

        const players = this.playerBarn.players.filter((p) => {
            return this._slotByPlayer.has(p) && !p.disconnected;
        });

        // the ones that stay first: every death asks `victory`, which must see them all alive
        for (const player of players.filter(fights)) {
            const arenaPlayer = this.arenaPlayers[this._slotByPlayer.get(player)!];
            if (player.dead) {
                // their last respawn
                this._respawnAt.delete(player);
                player.respawn(this._getRespawnPos(player, arenaPlayer.team));
            } else if (player.downed) {
                // same as being revived
                player.downed = false;
                player.downedBy = undefined;
                player.downedDamageTicker = 0;
                player.wearingPan = false;
            }
            player.health = GameConfig.player.health;
            this.rules.loadout(player, arenaPlayer, this.levelOf(player));
            player.setDirty();
            player.setGroupStatuses();
        }

        for (const player of players.filter((p) => !fights(p))) {
            // the dead that wait for a respawn are out too
            this._respawnAt.delete(player);
            if (player.dead) this._watchers.add(player);
            else player.kill({ damageType: GameConfig.DamageType.Gas, dir: v2.create(0, 1) });
        }
    }

    /** The ones out of the overtime follow a player still fighting, the game switches the target when it dies */
    private _updateWatchers() {
        for (const player of this._watchers) {
            const client = player.client;
            if (client.spectating || player.disconnected || this.bots.has(player)) continue;
            const target = client.getNewPlayerToSpectate() as Player | undefined;
            if (target) client.spectating = target;
        }
    }

    /**
     * A point where a player can stand (no obstacle, water or gas) as far as possible from
     * the living players of other teams: the first of the random points at least
     * `minSpawnRad` away from all of them, else the farthest tried.
     */
    private _getRespawnPos(player: Player, team: ArenaTeam): Vec2 {
        if (this._mapSpawns.length > 0) {
            // the points of the team and the shared ones, or all of them when an enemy is too close
            const [own, shared, others] = this._spawnTiers(team);
            let best = this._farthestSpawn([...own, ...shared], team, player);
            if (!best || best.dist < GameConfig.player.minSpawnRad) {
                const any = this._farthestSpawn([...own, ...shared, ...others], team, player);
                if (any && (!best || any.dist > best.dist)) best = any;
            }
            if (best) return best.spot;
        }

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
            this.rules.loadout(player, arenaPlayer, this.levelOf(player));
            if (this.rules.spawnProtection > 0) player.protect(this.rules.spawnProtection);
        }
    }

    protected _freezePlayers() {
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

        const ranBefore = this.timeRunning;
        this._updating = true;
        try {
            super.update(dt);
        } finally {
            this._updating = false;
        }
        updateAugments(this);
        // the bots decide after the tick, with the seconds it took (they stay still until the round starts)
        if (this.started && !this.stopped) this.bots.update(this.timeRunning - ranBefore);
        this._updateRespawns();
        this._updateWatchers();

        // the time limit ends the round without anyone dying, so the victory rule is asked here.
        // The overtime is decided here too, once per tick (see `checkGameOver`)
        const limit = this.rules.timeLimit;
        const timeIsUp = limit !== undefined && this.startedTime >= limit;
        if (this.started && (timeIsUp || this.overtime)) this.checkGameOver();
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

        let levels: number[] | undefined;
        if (this.rules.levels) {
            // the best level of each team
            levels = new Array<number>(this.teamCount).fill(0);
            for (const [player, level] of this._levels) {
                const team = this.getArenaTeam(player);
                if (team !== undefined) levels[team] = Math.max(levels[team], level);
            }
        }

        return {
            aliveTeams: [...aliveTeams],
            kills,
            levels,
            elapsed: this.startedTime,
            overtime: this._overtimeTeams,
        };
    }

    // called by the game when a player dies or leaves, and by update() once `timeLimit` is over
    override checkGameOver() {
        if (this.over || !this.started) return;
        // overtime: the deaths of a tick are all counted before deciding, so the ones that die
        // in the same tick (the gas) end it in a draw instead of the last one in the list winning
        if (this._updating && this._overtimeTeams) return;

        let winner = this.rules.victory(this.roundView());
        if (typeof winner === "object") {
            // a rule without overtime, or asking for it twice, cannot break the tie: a draw
            if (!this.rules.overtime || this._overtimeTeams) {
                winner = -1;
            } else {
                this._startOvertime(winner.overtime, this.rules.overtime);
                // the overtime may already have a winner (the tied teams left, died together)
                if (this.over) return;
                winner = this.rules.victory(this.roundView());
            }
        }
        if (typeof winner === "object" || winner === undefined) return;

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
