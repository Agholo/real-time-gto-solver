// A played session as it is kept between openings of DevTools: the finished hands,
// who the players were, and what the review said. Plain data only, so it can be stored.

import { summariseReviews } from '../review/review.js';

/**
 * @typedef {object} SavedSession
 * @property {string} id the same for the same hands, so saving again replaces the earlier copy
 * @property {number} startedAt when the first hand began
 * @property {number} savedAt
 * @property {{ hands: number, handsPlayed: number, net: number, bigBlind: number | null, reviewed: number, cost: number }} summary
 * @property {{ hands: object[], players: [string, string | null][], heroPrefix: string | null }} table
 * @property {(object | null)[]} reviews one per hand of `table.hands`, null where a hand has none
 */

/**
 * The id a session of these hands is saved under: the same hands always give the same one.
 * @param {object[]} hands finished hands, oldest first
 * @returns {string | null} null while there is none
 */
export function sessionIdOf(hands) {
  const [first] = hands;
  return first ? `${first.startedAt}-${first.id ?? first.number}` : null;
}

/**
 * @param {ReturnType<import('../tracker.js').createPokerTracker>} tracker
 * @param {ReturnType<import('../review/review.js').createHandReviewer>} reviewer
 * @param {number} [now]
 * @returns {SavedSession | null} null while no hand has finished
 */
export function buildSession(tracker, reviewer, now = Date.now()) {
  const table = tracker.snapshot();
  const [first] = table.hands;
  if (!first) return null;
  const { handsPlayed, net } = tracker.getSummary();
  const { reviewed, cost } = summariseReviews(table.hands, reviewer.get);
  const smallBlind = table.hands.at(-1).smallBlind;
  return {
    id: sessionIdOf(table.hands),
    startedAt: first.startedAt,
    savedAt: now,
    summary: { hands: table.hands.length, handsPlayed, net, bigBlind: smallBlind === null ? null : smallBlind * 2, reviewed, cost },
    table,
    reviews: reviewer.snapshot(table.hands),
  };
}

/**
 * Puts a saved session back into a tracker and a reviewer of its own.
 * @param {SavedSession} session
 * @param {ReturnType<import('../tracker.js').createPokerTracker>} tracker
 * @param {ReturnType<import('../review/review.js').createHandReviewer>} reviewer
 */
export function restoreSession(session, tracker, reviewer) {
  tracker.restore(session.table);
  reviewer.restore(tracker.getHands(), session.reviews);
}

const DATE_FORMAT = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };

/** One line for the list of sessions: "20 Dec, 21:15 · 43 hands · +12,300". */
export function describeSession({ startedAt, summary }) {
  const when = new Date(startedAt).toLocaleString(undefined, DATE_FORMAT);
  const net = `${summary.net > 0 ? '+' : ''}${summary.net.toLocaleString('en-US')}`;
  return `${when} · ${summary.handsPlayed} ${summary.handsPlayed === 1 ? 'hand' : 'hands'} · ${net}`;
}
