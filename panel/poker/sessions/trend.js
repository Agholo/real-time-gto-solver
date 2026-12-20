// What the saved sessions say put side by side: what the mistakes cost in each, and
// whether the biggest leaks are getting better.

import { findLeaks } from '../review/leaks.js';

const PER_HANDS = 100;
const MAX_LEAKS = 3;
// A leak has to move by more than this, as a ratio, to count as better or worse.
const CLEAR_CHANGE = 1.25;

const per100 = (cost, hands) => (hands > 0 ? (cost / hands) * PER_HANDS : null);

/**
 * One point per saved session, oldest first.
 * @param {import('./session.js').SavedSession[]} sessions
 * @returns {{ id: string, startedAt: number, handsPlayed: number, reviewed: number, netBb: number | null,
 *   costPer100: number | null }[]} `costPer100`: big blinds given up per 100 reviewed hands, null when none
 *   was reviewed
 */
export function sessionTrend(sessions) {
  return [...sessions]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map(({ id, startedAt, summary }) => ({
      id,
      startedAt,
      handsPlayed: summary.handsPlayed,
      reviewed: summary.reviewed,
      netBb: summary.bigBlind ? summary.net / summary.bigBlind : null,
      costPer100: per100(summary.cost, summary.reviewed),
    }));
}

// A session's leaks, from the reviews kept with its hands.
function leaksOf(session) {
  const reviewOf = new Map(session.table.hands.map((hand, index) => [hand, session.reviews[index] ?? undefined]));
  return findLeaks(session.table.hands, (hand) => reviewOf.get(hand));
}

/**
 * The costliest leaks over every session, each as its cost per 100 reviewed hands in the newest session
 * against all the earlier ones together.
 * @param {import('./session.js').SavedSession[]} sessions
 * @returns {{ key: string, position: string, text: string, before: number, now: number,
 *   direction: 'better' | 'worse' | 'same' }[]} empty with fewer than two reviewed sessions
 */
export function leakTrend(sessions) {
  const reviewed = [...sessions].filter(({ summary }) => summary.reviewed > 0).sort((a, b) => a.startedAt - b.startedAt);
  if (reviewed.length < 2) return [];
  const newest = reviewed.at(-1);
  const handsBefore = reviewed.slice(0, -1).reduce((total, { summary }) => total + summary.reviewed, 0);

  /** @type {Map<string, { key: string, position: string, text: string, before: number, now: number }>} */
  const totals = new Map();
  for (const session of reviewed) {
    for (const leak of leaksOf(session)) {
      const total = totals.get(leak.key) ?? { key: leak.key, position: leak.position, text: leak.text, before: 0, now: 0 };
      total[session === newest ? 'now' : 'before'] += leak.cost;
      totals.set(leak.key, total);
    }
  }
  return [...totals.values()]
    .sort((a, b) => b.before + b.now - (a.before + a.now))
    .slice(0, MAX_LEAKS)
    .map((total) => {
      const before = per100(total.before, handsBefore);
      const now = per100(total.now, newest.summary.reviewed);
      return { ...total, before, now, direction: directionOf(before, now) };
    });
}

function directionOf(before, now) {
  if (now * CLEAR_CHANGE < before) return 'better';
  if (now > before * CLEAR_CHANGE) return 'worse';
  return 'same';
}
