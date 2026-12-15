import type { Game } from "../../../../../server/src/game/game.ts";
import type { Loot } from "../../../../../server/src/game/objects/loot.ts";
import type { Obstacle } from "../../../../../server/src/game/objects/obstacle.ts";
import type { Player } from "../../../../../server/src/game/objects/player.ts";
import { GameConfig } from "../../../../../shared/gameConfig.ts";
import { ObjectType } from "../../../../../shared/net/objectSerializeFns.ts";
import { collider } from "../../../../../shared/utils/collider.ts";
import { v2, type Vec2 } from "../../../../../shared/utils/v2.ts";

/**
 * What a bot knows about the world: only what a player could see, found the same way the game
 * does (the obstacles that stop a bullet stop the sight too).
 */

/** True when an obstacle that stops bullets is between `a` and `b` */
export function sightBlocked(game: Game, a: Vec2, b: Vec2): boolean {
    const objs = game.grid.intersectLineSegment(a, b);
    for (let i = 0; i < objs.length; i++) {
        const obj = objs[i];
        if (obj.__type !== ObjectType.Obstacle) continue;
        const obstacle = obj as Obstacle;
        // the same test as a bullet and the barrel of a gun (see `Bullet` and `WeaponManager`)
        if (obstacle.dead || !obstacle.collidable || obstacle.height < GameConfig.bullet.height) continue;
        if (obstacle.layer !== 0) continue;
        if (collider.intersectSegment(obstacle.collider, a, b)) return true;
    }
    return false;
}

/** Extra distance a downed enemy counts, so the bots pick the ones that still fight first */
const DOWNED_PENALTY = 15;

/**
 * The enemy a bot would look at: the closest one in `viewRange` with nothing in the way.
 * Downed enemies come after the ones standing.
 */
export function nearestVisibleEnemy(
    game: Game,
    self: Player,
    isEnemy: (other: Player) => boolean,
    viewRange: number,
): Player | undefined {
    const players = game.playerBarn.livingPlayers;
    const rangeSqr = viewRange * viewRange;

    let best: Player | undefined;
    let bestScore = Infinity;
    for (let i = 0; i < players.length; i++) {
        const other = players[i];
        if (other === self || other.dead || other.disconnected || !isEnemy(other)) continue;
        const distSqr = v2.lengthSqr(v2.sub(other.pos, self.pos));
        if (distSqr > rangeSqr) continue;

        const score = Math.sqrt(distSqr) + (other.downed ? DOWNED_PENALTY : 0);
        // the sight is the costly check, only made for an enemy that would be picked
        if (score >= bestScore || sightBlocked(game, self.pos, other.pos)) continue;
        best = other;
        bestScore = score;
    }
    return best;
}

/** The closest loot in `range` that `wanted` accepts, or undefined */
export function nearestLoot(
    game: Game,
    self: Player,
    range: number,
    wanted: (loot: Loot) => boolean,
): Loot | undefined {
    const loots = game.grid.intersectCollider(collider.createCircle(self.pos, range));
    let best: Loot | undefined;
    let bestDist = Infinity;
    for (let i = 0; i < loots.length; i++) {
        const obj = loots[i];
        if (obj.__type !== ObjectType.Loot) continue;
        const loot = obj as Loot;
        if (loot.destroyed || loot.layer !== 0 || (loot.ownerId !== 0 && loot.ownerId !== self.__id)) continue;
        const dist = v2.distance(loot.pos, self.pos);
        if (dist < bestDist && wanted(loot)) {
            best = loot;
            bestDist = dist;
        }
    }
    return best;
}
