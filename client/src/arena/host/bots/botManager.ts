import { Client } from "../../../../../server/src/game/client.ts";
import type { Game, JoinTokenData } from "../../../../../server/src/game/game.ts";
import type { Player } from "../../../../../server/src/game/objects/player.ts";
import { ClientSocket } from "../../../../../server/src/game/socket.ts";
import { GameConfig } from "../../../../../shared/gameConfig.ts";
import * as net from "../../../../../shared/net/net.ts";
import { util } from "../../../../../shared/utils/util.ts";
import type { BotProfile } from "../../arenaBots.ts";
import { BOT_THINK_INTERVAL, BotBrain } from "./botBrain.ts";
import { NavGrid } from "./botNav.ts";

/** The socket of a bot: nothing is ever sent to it, and it counts as closed so the game skips it when it sends updates */
class BotSocket extends ClientSocket<Client> {
    ip() {
        return "";
    }
    closed() {
        return true;
    }
    send() {}
    close() {}
}

/**
 * The `Client` of a bot. A `Player` needs one, and this is the whole price of a player without a
 * connection: it never builds or keeps a message, so a bot costs no network time.
 */
export class BotClient extends Client {
    constructor(game: Game) {
        super(game, new BotSocket(), null, "");
    }

    override sendMsg() {}
}

export interface Bot {
    readonly player: Player;
    readonly brain: BotBrain;
    readonly profile: BotProfile;
    readonly client: BotClient;
    /** a sleeping bot does not think and stands still: it costs nothing, `wake` brings it back */
    asleep: boolean;
    /** seconds to the next decision */
    thinkIn: number;
    /** seconds since the last decision */
    sinceThink: number;
    wasDead: boolean;
}

/**
 * Creates the bots of a game and runs their decisions.
 *
 * This is the API for whoever controls the bots (the arena lobby today, the PvE and campaign
 * modes later): `add`, `remove`, `sleep` / `wake` and `count` by kind. The shared `Player` is
 * not touched: a bot is a `Player` with a `BotClient` that gets its inputs from a `BotBrain`.
 *
 * The decisions are spread over the ticks: every bot thinks once each `BOT_THINK_INTERVAL`
 * seconds, at its own moment, so a tick runs a few of them and not all. Between two decisions the
 * game moves the bot with the last input, as it does for a human.
 */
export class BotManager {
    readonly bots: Bot[] = [];
    /** built on the first bot, from the obstacles of the map */
    private navGrid?: NavGrid;

    /** time spent in `update`, to measure what the bots cost (see `resetStats`) */
    updates = 0;
    updateMs = 0;
    thinks = 0;

    constructor(
        readonly game: Game,
        /** true when `other` is an enemy of `self` */
        readonly isEnemy: (self: Player, other: Player) => boolean,
        readonly rand: () => number = Math.random,
        readonly thinkInterval = BOT_THINK_INTERVAL,
    ) {}

    get nav(): NavGrid {
        return this.navGrid ??= new NavGrid(this.game);
    }

    /**
     * Puts a new player in the game with no connection. `joinData` says where it plays (team,
     * group) like the join token of a human does. The bot is awake unless `asleep` is true.
     */
    add(name: string, joinData: JoinTokenData, profile: BotProfile, asleep = false): Bot {
        const game = this.game;
        const client = new BotClient(game);
        game.clientBarn.clients.push(client);

        const joinMsg = new net.JoinMsg();
        joinMsg.protocol = GameConfig.protocolVersion;
        joinMsg.name = name;
        const player = game.playerBarn.addPlayer(client, joinMsg, joinData);
        client.player = player;

        const brain = new BotBrain(player, {
            game,
            nav: this.nav,
            isEnemy: this.isEnemy,
            rand: this.rand,
        }, profile);
        const bot: Bot = {
            player,
            brain,
            profile,
            client,
            asleep,
            // each bot starts at another moment of the interval
            thinkIn: this.rand() * this.thinkInterval,
            sinceThink: 0,
            wasDead: false,
        };
        this.bots.push(bot);
        return bot;
    }

    has(player: Player) {
        return this.bots.some((b) => b.player === player);
    }

    /** Takes the bot out of the game, as if it had left */
    remove(bot: Bot) {
        const idx = this.bots.indexOf(bot);
        if (idx === -1) return;
        this.bots.splice(idx, 1);

        // the player leaves the game for good (a person that leaves stays as a disconnected player)
        bot.client.disconnected = true;
        util.removeFrom(this.game.clientBarn.clients, bot.client);
        this.game.playerBarn.removePlayer(bot.player);
    }

    sleep(bot: Bot) {
        bot.asleep = true;
        bot.brain.reset();
        this.stop(bot.player);
    }

    wake(bot: Bot) {
        bot.asleep = false;
    }

    /** Bots alive (and not removed), all of them or of one kind */
    count(kind?: string) {
        let count = 0;
        for (const bot of this.bots) {
            if (!bot.player.dead && (kind === undefined || bot.profile.kind === kind)) count++;
        }
        return count;
    }

    resetStats() {
        this.updates = 0;
        this.updateMs = 0;
        this.thinks = 0;
    }

    /** Runs the decisions that are due. Call it once per game tick with the seconds of the tick */
    update(dt: number) {
        const start = performance.now();
        for (let i = 0; i < this.bots.length; i++) {
            const bot = this.bots[i];
            if (bot.asleep) continue;

            if (bot.player.dead) {
                // it comes back (respawn) with nothing of what it was doing
                if (!bot.wasDead) bot.brain.reset();
                bot.wasDead = true;
                continue;
            }
            bot.wasDead = false;

            bot.sinceThink += dt;
            bot.thinkIn -= dt;
            if (bot.thinkIn > 0) continue;
            bot.thinkIn += this.thinkInterval;
            // a long tick does not make a burst of decisions
            if (bot.thinkIn < 0) bot.thinkIn = 0;

            bot.player.handleInput(bot.brain.think(bot.sinceThink));
            bot.sinceThink = 0;
            this.thinks++;
        }
        this.updates++;
        this.updateMs += performance.now() - start;
    }

    /** Stops the bot: no movement, no shooting */
    private stop(player: Player) {
        player.handleInput(new net.InputMsg());
    }
}
