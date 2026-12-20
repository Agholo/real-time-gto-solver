// What the player did with each starting hand in one preflop spot, beside what the
// solve does with it. A spot is a seat and the choices it had there: the big blind
// facing an open is one spot, the big blind facing a 3-bet another.

import { actionGroup } from './decision.js';

const RANKS = 'AKQJT98765432';
const PREFLOP = 'Preflop';

/**
 * The 169 starting hands as a 13 by 13 grid: pairs on the diagonal, suited hands above it, offsuit below.
 * @type {string[][]}
 */
export const HAND_GRID = [...RANKS].map((rowRank, row) =>
  [...RANKS].map((columnRank, column) => {
    if (row === column) return rowRank + columnRank;
    return row < column ? `${rowRank}${columnRank}s` : `${columnRank}${rowRank}o`;
  }),
);

// Every preflop decision that names its spot, with the hand it was made with.
function* preflopDecisions(hands, reviewOf) {
  for (const hand of hands) {
    const review = reviewOf(hand);
    if (review?.status !== 'reviewed') continue;
    for (const decision of review.decisions) {
      // A review saved before spots were named has none to chart by.
      if (decision.street === PREFLOP && decision.spot) yield { decision, handClass: review.handClass };
    }
  }
}

const spotKeyOf = (decision) => `${decision.position}|${decision.spot}`;

/**
 * The preflop spots the player was in, the one met most often first.
 * @param {object[]} hands hands from the poker tracker
 * @param {(hand: object) => import('./review.js').HandReview | undefined} reviewOf
 * @returns {{ key: string, position: string, choices: string, times: number }[]}
 */
export function preflopSpots(hands, reviewOf) {
  const spots = new Map();
  for (const { decision } of preflopDecisions(hands, reviewOf)) {
    const key = spotKeyOf(decision);
    const spot = spots.get(key) ?? { key, position: decision.position, choices: decision.spot, times: 0 };
    spot.times += 1;
    spots.set(key, spot);
  }
  return [...spots.values()].sort((a, b) => b.times - a.times);
}

/**
 * @typedef {object} ChartCell
 * @property {number} times how often the player was in the spot with this hand
 * @property {Record<'fold' | 'call' | 'raise', number>} played how often they took each kind of action
 * @property {'fold' | 'call' | 'raise'} mostPlayed
 * @property {{ label: string, kind: string, share: number }[] | null} solverMix how the solve plays the hand there
 * @property {number} mistakes how many of those decisions were counted as mistakes
 * @property {number} cost what they cost together, in big blinds
 */

/**
 * @param {object[]} hands
 * @param {(hand: object) => import('./review.js').HandReview | undefined} reviewOf
 * @param {string} spotKey a key from `preflopSpots`
 * @returns {Map<string, ChartCell>} by starting hand, such as "AKo"
 */
export function chartFor(hands, reviewOf, spotKey) {
  /** @type {Map<string, ChartCell>} */
  const cells = new Map();
  for (const { decision, handClass } of preflopDecisions(hands, reviewOf)) {
    if (spotKeyOf(decision) !== spotKey) continue;
    const cell = cells.get(handClass) ?? { times: 0, played: { fold: 0, call: 0, raise: 0 }, mostPlayed: 'fold', solverMix: null, mistakes: 0, cost: 0 };
    cell.times += 1;
    cell.played[actionGroup(decision.playedKind)] += 1;
    cell.mostPlayed = Object.keys(cell.played).reduce((most, group) => (cell.played[group] > cell.played[most] ? group : most));
    cell.solverMix = decision.solverMix ?? cell.solverMix;
    if (decision.isCounted) {
      cell.mistakes += 1;
      cell.cost += decision.cost;
    }
    cells.set(handClass, cell);
  }
  return cells;
}
