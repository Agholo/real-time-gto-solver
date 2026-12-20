// What each player at the table does, counted from the hands recorded: how often they
// enter a pot, raise, re-raise, give up to a raise, keep betting, reach a showdown, and
// how they size their bets. Everything here comes from actions made in the open.
//
// A stat is kept as `{ made, chances }`: how often the player did the thing out of how
// often they could have. A rate means little without the chances beside it.

import { seatOrder } from '../hand-history.js';
import { userKeyOf } from '../tracker.js';

const PREFLOP = 1;
const FLOP = 2;
const TURN = 3;
const RIVER = 4;
const FLOP_CARDS = 3;
const DECISIONS = new Set(['fold', 'check', 'call', 'bet', 'raise']);
const AGGRESSIVE = new Set(['bet', 'raise']);
const SHOWDOWN_ACTIONS = new Set(['show', 'muck']);
/** A bet of more than the pot, and one of a third of it or less. */
const OVERBET = 1;
const SMALL_BET = 0.34;
/** Losing this many big blinds in a hand may put a player on tilt for the hands that follow. */
const BIG_LOSS_BB = 20;
const TILT_HANDS = 5;
const MAX_SHOWDOWNS_KEPT = 12;

const STAT_NAMES = [
  'vpip', 'pfr', 'threeBet', 'foldToThreeBet', 'steal', 'foldToSteal',
  'cbet', 'foldToCbet', 'turnBarrel', 'riverBarrel', 'checkRaise', 'aggression', 'wtsd', 'wsd',
  'vpipEarly', 'vpipLate', 'vpipAfterBigLoss',
];

/**
 * @typedef {{ made: number, chances: number }} Stat
 * @typedef {object} PlayerProfile
 * @property {string} userKey stable across a player leaving and rejoining
 * @property {string} playerId the id the player last used, for looking up their name
 * @property {number} hands finished hands the player was dealt into
 * @property {number} net chips won or lost
 * @property {Record<string, Stat>} stats by the names in `STAT_NAMES`
 * @property {{ bets: number, shareOfPot: number, overbets: number, smallBets: number }} sizing bets made first
 *   in on a street after the flop; `shareOfPot` is the sum of their sizes as shares of the pot
 * @property {{ handNumber: number, cards: number[], line: string, hasWon: boolean }[]} showdowns hands where
 *   the player's cards were shown, newest first
 */

/** A stat's rate, or null when the player never had the chance. */
export const rateOf = (stat) => (stat.chances > 0 ? stat.made / stat.chances : null);

/**
 * @param {object[]} hands hands from the poker tracker
 * @returns {PlayerProfile[]} the player seen in most hands first
 */
export function computeProfiles(hands) {
  /** @type {Map<string, PlayerProfile>} */
  const byUser = new Map();
  const profileOf = (playerId) => {
    const userKey = userKeyOf(playerId);
    if (!byUser.has(userKey)) {
      byUser.set(userKey, {
        userKey,
        playerId,
        hands: 0,
        net: 0,
        stats: Object.fromEntries(STAT_NAMES.map((name) => [name, { made: 0, chances: 0 }])),
        sizing: { bets: 0, shareOfPot: 0, overbets: 0, smallBets: 0 },
        showdowns: [],
        // Hands left in which a recent big loss may still be felt.
        tiltHandsLeft: 0,
      });
    }
    const profile = byUser.get(userKey);
    profile.playerId = playerId;
    return profile;
  };

  for (const hand of hands) {
    if (!hand.finished) continue;
    const count = (playerId, name, hasMade) => {
      const stat = profileOf(playerId).stats[name];
      stat.chances += 1;
      if (hasMade) stat.made += 1;
    };
    for (const playerId of hand.playerIds) profileOf(playerId).hands += 1;
    countPreflop(hand, count);
    countPostflop(hand, count, profileOf);
    countShowdowns(hand, count, profileOf);
    countResults(hand, profileOf);
  }
  return [...byUser.values()].map(({ tiltHandsLeft, ...profile }) => profile).sort((a, b) => b.hands - a.hands);
}

const actionsOf = (hand, round) => hand.streets.find((street) => street.round === round)?.actions ?? [];

function countPreflop(hand, count) {
  const seats = seatOrder(hand);
  const [smallBlindId, bigBlindId] = seats;
  // With five or more players, the seats after the blinds split into early ones and late ones.
  const afterBlinds = seats.slice(2);
  const lateFrom = Math.ceil(afterBlinds.length / 2);
  const isLate = (playerId) => afterBlinds.indexOf(playerId) >= lateFrom;
  // A raise from the cutoff, the button or the small blind when nobody has entered the pot is a steal.
  const stealSeats = seats.length >= 4 ? [...seats.slice(-2), smallBlindId] : seats.length === 3 ? [seats[2], smallBlindId] : [];

  let raises = 0;
  let hasAnyoneEntered = false;
  let opener = null;
  let stealer = null;
  const hasDecided = new Set();
  const hasEntered = new Set();
  const hasRaised = new Set();

  for (const action of actionsOf(hand, PREFLOP)) {
    if (!DECISIONS.has(action.kind)) continue;
    const { playerId, kind } = action;
    const isRaise = kind === 'raise';
    const isFirstDecision = !hasDecided.has(playerId);

    if (isFirstDecision && raises === 1 && playerId !== opener) count(playerId, 'threeBet', isRaise);
    if (isFirstDecision && raises === 0 && !hasAnyoneEntered && stealSeats.includes(playerId)) {
      count(playerId, 'steal', isRaise);
      if (isRaise) stealer = playerId;
    }
    const isBlind = playerId === smallBlindId || playerId === bigBlindId;
    if (isFirstDecision && isBlind && stealer && stealer !== playerId && raises === 1) count(playerId, 'foldToSteal', kind === 'fold');
    if (playerId === opener && raises === 2) count(playerId, 'foldToThreeBet', kind === 'fold');

    if (isRaise) {
      raises += 1;
      opener ??= playerId;
      hasRaised.add(playerId);
    }
    if (isRaise || kind === 'call') {
      hasAnyoneEntered = true;
      hasEntered.add(playerId);
    }
    hasDecided.add(playerId);
  }

  for (const playerId of hand.playerIds) {
    count(playerId, 'vpip', hasEntered.has(playerId));
    count(playerId, 'pfr', hasRaised.has(playerId));
    if (afterBlinds.length >= 3 && afterBlinds.includes(playerId)) count(playerId, isLate(playerId) ? 'vpipLate' : 'vpipEarly', hasEntered.has(playerId));
  }
}

function countPostflop(hand, count, profileOf) {
  if (hand.board.length < FLOP_CARDS) return;
  const preflop = actionsOf(hand, PREFLOP);
  const aggressor = preflop.findLast((action) => action.kind === 'raise')?.playerId ?? null;
  let pot = preflop.reduce((total, action) => total + action.amount, 0);
  // Whether the preflop aggressor has bet every street so far, which makes the next bet a barrel.
  let isBarrelling = aggressor !== null;
  const barrelStat = { [FLOP]: 'cbet', [TURN]: 'turnBarrel', [RIVER]: 'riverBarrel' };

  for (const round of [FLOP, TURN, RIVER]) {
    let hasBet = false;
    let barrelBy = null;
    let hasAggressorActed = false;
    const hasChecked = new Set();
    const hasFacedBarrel = new Set();

    for (const action of actionsOf(hand, round)) {
      if (!DECISIONS.has(action.kind)) continue;
      const { playerId, kind } = action;

      if (playerId === aggressor && isBarrelling && !hasAggressorActed && !hasBet) {
        count(playerId, barrelStat[round], kind === 'bet');
        if (kind === 'bet') barrelBy = playerId;
      }
      if (playerId === aggressor) hasAggressorActed = true;
      // The answer to a continuation bet on the flop, before anybody has raised it.
      if (round === FLOP && barrelBy && playerId !== barrelBy && !hasFacedBarrel.has(playerId) && hasBet) {
        hasFacedBarrel.add(playerId);
        count(playerId, 'foldToCbet', kind === 'fold');
      }
      if (hasChecked.has(playerId) && hasBet) count(playerId, 'checkRaise', kind === 'raise');
      if (kind !== 'check') count(playerId, 'aggression', AGGRESSIVE.has(kind));
      if (kind === 'bet') countBetSize(profileOf(playerId).sizing, action.amount / pot);

      if (kind === 'check') hasChecked.add(playerId);
      if (AGGRESSIVE.has(kind)) hasBet = true;
      pot += action.amount;
    }
    isBarrelling = barrelBy !== null;
  }
}

function countBetSize(sizing, shareOfPot) {
  if (!Number.isFinite(shareOfPot)) return;
  sizing.bets += 1;
  sizing.shareOfPot += shareOfPot;
  if (shareOfPot > OVERBET) sizing.overbets += 1;
  if (shareOfPot <= SMALL_BET) sizing.smallBets += 1;
}

function countShowdowns(hand, count, profileOf) {
  if (hand.board.length < FLOP_CARDS) return;
  const preflop = actionsOf(hand, PREFLOP);
  for (const playerId of hand.playerIds) {
    if (preflop.some((action) => action.playerId === playerId && action.kind === 'fold')) continue;
    const all = hand.streets.flatMap((street) => street.actions.filter((action) => action.playerId === playerId));
    const hasWon = hand.winners.some((winner) => winner.playerId === playerId);
    const isAtShowdown =
      Object.hasOwn(hand.shown, playerId) ||
      all.some((action) => SHOWDOWN_ACTIONS.has(action.kind)) ||
      hand.winners.some((winner) => winner.playerId === playerId && winner.handType !== null);
    count(playerId, 'wtsd', isAtShowdown);
    if (!isAtShowdown) continue;
    count(playerId, 'wsd', hasWon);
    const cards = hand.shown[playerId];
    if (!cards) continue;
    const { showdowns } = profileOf(playerId);
    showdowns.unshift({ handNumber: hand.number, cards, line: lineOf(hand, playerId), hasWon });
    showdowns.length = Math.min(showdowns.length, MAX_SHOWDOWNS_KEPT);
  }
}

const STREET_WORD = { [PREFLOP]: 'preflop', [FLOP]: 'flop', [TURN]: 'turn', [RIVER]: 'river' };

// How the player played the hand, a few words a street: "preflop call, flop check call, turn bet".
function lineOf(hand, playerId) {
  return hand.streets
    .map(({ round, actions }) => {
      const kinds = actions.filter((action) => action.playerId === playerId && DECISIONS.has(action.kind)).map((action) => action.kind);
      return kinds.length > 0 && STREET_WORD[round] ? `${STREET_WORD[round]} ${kinds.join(' ')}` : null;
    })
    .filter(Boolean)
    .join(', ');
}

// The result, and whether the hands after a big loss are played looser than usual.
function countResults(hand, profileOf) {
  const bigBlind = hand.smallBlind ? hand.smallBlind * 2 : null;
  const preflop = actionsOf(hand, PREFLOP);
  for (const playerId of hand.playerIds) {
    const profile = profileOf(playerId);
    const start = hand.startStacks[playerId];
    const end = hand.stacks[playerId];
    const net = start === undefined || end === undefined ? 0 : end - start;
    profile.net += net;

    if (profile.tiltHandsLeft > 0) {
      profile.tiltHandsLeft -= 1;
      const hasEntered = preflop.some((action) => action.playerId === playerId && (action.kind === 'call' || action.kind === 'raise'));
      profile.stats.vpipAfterBigLoss.chances += 1;
      if (hasEntered) profile.stats.vpipAfterBigLoss.made += 1;
    }
    if (bigBlind && net <= -BIG_LOSS_BB * bigBlind) profile.tiltHandsLeft = TILT_HANDS;
  }
}
