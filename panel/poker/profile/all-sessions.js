// A player's numbers over every saved session, not only the one on screen: the hands
// of all of them in the order played, and the names and the player's own identity that
// the other sessions know.

import { userKeyOf } from '../tracker.js';

/**
 * @param {object[]} hands the hands of the session on screen
 * @param {import('../sessions/session.js').SavedSession[]} others every other saved session
 * @returns {{ hands: object[], sessions: number, nameOf: (playerId: string) => string | null,
 *   isHero: (playerId: string) => boolean }} `nameOf` and `isHero` answer from the other sessions, for a
 *   player the session on screen has not met
 */
export function gatherSessions(hands, others) {
  const names = new Map();
  const heroKeys = new Set();
  for (const { table } of others) {
    for (const [playerId, name] of table.players) {
      if (name) names.set(userKeyOf(playerId), name);
    }
    if (table.heroPrefix) heroKeys.add(table.heroPrefix);
  }
  return {
    // Oldest first, so what follows a big loss is counted in the order it happened.
    hands: [...others.flatMap(({ table }) => table.hands), ...hands].sort((a, b) => a.startedAt - b.startedAt),
    sessions: others.length + (hands.length > 0 ? 1 : 0),
    nameOf: (playerId) => names.get(userKeyOf(playerId)) ?? null,
    isHero: (playerId) => heroKeys.has(userKeyOf(playerId)),
  };
}
