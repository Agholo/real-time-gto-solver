// The session's leaks: the same kind of mistake made from the same seat, added up.
// One costly hand is bad luck or a bad day; the same mistake six times is a habit.

import { decisionsOf } from './decision.js';

/**
 * @typedef {object} Leak
 * @property {string} key
 * @property {string} position the seat it is made from, such as "BB"
 * @property {string} text the mistake in words: "folding before the flop where the solve calls"
 * @property {number} times how many decisions
 * @property {number} cost what they cost together, in big blinds
 * @property {object[]} hands the hands it happened in, in the order played
 */

/**
 * @param {object[]} hands hands from the poker tracker
 * @param {(hand: object) => import('./review.js').HandReview | undefined} reviewOf
 * @returns {Leak[]} costliest first
 */
export function findLeaks(hands, reviewOf) {
  /** @type {Map<string, Leak>} */
  const leaks = new Map();
  for (const hand of hands) {
    const review = reviewOf(hand);
    if (review?.status !== 'reviewed') continue;
    for (const decision of decisionsOf(review)) {
      // A review saved before mistakes were named has none to group by.
      if (!decision.isCounted || !decision.mistake) continue;
      const key = `${decision.position}|${decision.mistake.key}`;
      const leak = leaks.get(key) ?? { key, position: decision.position, text: decision.mistake.text, times: 0, cost: 0, hands: [] };
      leak.times += 1;
      leak.cost += decision.cost;
      if (leak.hands.at(-1) !== hand) leak.hands.push(hand);
      leaks.set(key, leak);
    }
  }
  return [...leaks.values()].sort((a, b) => b.cost - a.cost);
}
