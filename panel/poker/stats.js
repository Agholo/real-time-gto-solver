// Per-player totals for the session, built from finished hands. Everything here
// comes from actions made in the open at the table.

import { userKeyOf } from './tracker.js';

const PREFLOP = 1;
const FLOP_CARDS = 3;
const VOLUNTARY = new Set(['call', 'bet', 'raise']);
const AGGRESSIVE = new Set(['bet', 'raise']);
const DECISIONS = new Set(['fold', 'check', 'call', 'bet', 'raise']);
const SHOWDOWN_ACTIONS = new Set(['show', 'muck']);

/**
 * @typedef {object} PlayerStats
 * @property {string} userKey stable across a player leaving and rejoining
 * @property {string} playerId the id the player last used, for looking up their name
 * @property {number} hands finished hands the player was dealt into
 * @property {number} vpipHands hands where they chose to put chips in before the flop
 * @property {number} pfrHands hands where they raised before the flop
 * @property {number} sawFlopHands hands where they were still in when the flop came
 * @property {number} showdowns hands they took to showdown
 * @property {number} handsWon
 * @property {number} aggressiveActions bets and raises
 * @property {number} decisions folds, checks, calls, bets and raises
 * @property {number} net chips won or lost, from stacks before and after each hand
 */

/**
 * @param {object[]} hands hands from the poker tracker
 * @returns {PlayerStats[]}
 */
export function computePlayerStats(hands) {
  /** @type {Map<string, PlayerStats>} */
  const byUser = new Map();
  for (const hand of hands) {
    // for real time calc
    // if (!hand.finished) continue;
    for (const playerId of hand.playerIds) addHand(statsFor(byUser, playerId), hand, playerId);
  }
  return [...byUser.values()];
}

function statsFor(byUser, playerId) {
  const userKey = userKeyOf(playerId);
  let stats = byUser.get(userKey);
  if (!stats) {
    stats = {
      userKey,
      playerId,
      hands: 0,
      vpipHands: 0,
      pfrHands: 0,
      sawFlopHands: 0,
      showdowns: 0,
      handsWon: 0,
      aggressiveActions: 0,
      decisions: 0,
      net: 0,
    };
    byUser.set(userKey, stats);
  }
  stats.playerId = playerId;
  return stats;
}

function addHand(stats, hand, playerId) {
  const actionsIn = (street) => street.actions.filter((action) => action.playerId === playerId);
  const preflop = hand.streets.filter((street) => street.round === PREFLOP).flatMap(actionsIn);
  const all = hand.streets.flatMap(actionsIn);
  const isWinner = (winner) => winner.playerId === playerId;

  stats.hands += 1;
  stats.vpipHands += preflop.some((action) => VOLUNTARY.has(action.kind)) ? 1 : 0;
  stats.pfrHands += preflop.some((action) => AGGRESSIVE.has(action.kind)) ? 1 : 0;
  stats.sawFlopHands += sawFlop(hand, preflop) ? 1 : 0;
  stats.showdowns += reachedShowdown(hand, playerId, all) ? 1 : 0;
  stats.handsWon += hand.winners.some(isWinner) ? 1 : 0;
  stats.aggressiveActions += all.filter((action) => AGGRESSIVE.has(action.kind)).length;
  stats.decisions += all.filter((action) => DECISIONS.has(action.kind)).length;
  stats.net += netOf(hand, playerId);
}

function sawFlop(hand, preflopActions) {
  return hand.board.length >= FLOP_CARDS && !preflopActions.some((action) => action.kind === 'fold');
}

function reachedShowdown(hand, playerId, actions) {
  if (Object.hasOwn(hand.shown, playerId)) return true;
  if (actions.some((action) => SHOWDOWN_ACTIONS.has(action.kind))) return true;
  return hand.winners.some((winner) => winner.playerId === playerId && winner.handType !== null);
}

// A player who never had to act in a hand has no recorded stack and no change.
function netOf(hand, playerId) {
  const start = hand.startStacks[playerId];
  const end = hand.stacks[playerId];
  return start === undefined || end === undefined ? 0 : end - start;
}
