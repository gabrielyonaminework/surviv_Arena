import { expect, test } from "vitest";
import type { Client } from "../../server/src/game/client.ts";
import { NoOpSocket } from "../../server/src/game/socket.ts";
import { GameConfig, TeamMode } from "../../shared/gameConfig.ts";
import { JoinMsg } from "../../shared/net/joinMsg.ts";
import { v2 } from "../../shared/utils/v2.ts";
import { createGame } from "./gameTestHelpers.ts";

test.each([TeamMode.Solo, TeamMode.Duo, TeamMode.Trio])("arena with %i per side", size => {
    const game = createGame(size, "arena");
    expect([game.map.width, game.map.height]).toEqual([176, 176]);

    for (let side = 0; side < 2; side++) {
        const tokens = Array.from({ length: size }, (_, i) => ({
            joinToken: `${side}-${i}`,
            userId: null,
            ip: "",
        }));
        game.addJoinTokens(tokens, true, side);
        expect(game.getArenaFreeSeats()[side]).toBe(0);
        for (const token of tokens) {
            const entry = game.joinTokens.get(token.joinToken);
            if (entry?.type !== "join") throw new Error("Expected a player reservation");
            game.joinTokens.delete(token.joinToken);
            const msg = new JoinMsg();
            msg.name = token.joinToken;
            game.clientBarn.addClientWithPlayer(new NoOpSocket<Client>(), entry.data, msg);
            expect(game.getArenaFreeSeats()[side]).toBe(0);
            expect(game.modeManager.isGameStarted()).toBe(game.aliveCount === size * 2);
        }
    }

    const players = game.playerBarn.livingPlayers.slice();
    expect(new Set(players.map(player => player.teamId)).size).toBe(2);
    const hit = { amount: 999, dir: v2.create(1, 0), damageType: GameConfig.DamageType.Player, source: players[0] };
    players[size].damage(hit);
    expect(players[size].health).toBe(100);
    game.update(0.01);
    expect(game.started).toBe(true);
    expect(game.canJoin).toBe(false);
    for (const opponent of players.slice(size)) opponent.kill(hit);
    expect(game.over).toBe(true);
    expect(game.winningTeamId).toBe(players[0].teamId);
});
