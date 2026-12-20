// Reading a player from their numbers: what kind of player they are overall, and the
// specific habits worth playing against. The types and the notes are rules of thumb,
// the same for anybody with those numbers, and they say how sure the sample lets them be.

import { rateOf } from './profile-stats.js';

/** Under this many hands a player has no type yet. */
export const MIN_HANDS_FOR_TYPE = 15;
/** From this many hands the type is more than an early read. */
export const HANDS_FOR_FIRM_TYPE = 50;

/**
 * @typedef {object} PlayerType
 * @property {string} key
 * @property {string} label
 * @property {string} advice how to play against the type, in a sentence or two
 */

/** @type {Record<string, PlayerType>} */
export const TYPES = {
  maniac: {
    key: 'maniac',
    label: 'Maniac',
    advice: 'Plays and raises far too many hands. Call down lighter, trap with your strong hands and let them do the betting. Do not try to bluff them off a hand.',
  },
  station: {
    key: 'station',
    label: 'Calling station',
    advice: 'Enters many pots and calls far more than raises. Never bluff. Bet your good hands for value, thinner and bigger than usual, and raise when they limp.',
  },
  nit: {
    key: 'nit',
    label: 'Rock',
    advice: 'Plays very few hands, so a range that enters the pot is strong. Steal their blinds often, and fold medium hands when they show aggression.',
  },
  weakTight: {
    key: 'weakTight',
    label: 'Weak-tight',
    advice: 'Plays tight and gives up to pressure. Re-raise their opens lightly, bet the flop often after raising, and bluff rivers.',
  },
  lag: {
    key: 'lag',
    label: 'Loose-aggressive',
    advice: 'Plays many hands and raises most of them. Tighten up, call down with decent made hands, and re-raise for value more than as a bluff.',
  },
  tag: {
    key: 'tag',
    label: 'Tight-aggressive',
    advice: 'Solid: plays a sensible range and raises it. Avoid marginal fights and pick your spots in position.',
  },
  loosePassive: {
    key: 'loosePassive',
    label: 'Loose-passive',
    advice: 'Plays too many hands and mostly calls. Bet for value often and keep bluffs rare; their raises mean strength.',
  },
  tightPassive: {
    key: 'tightPassive',
    label: 'Tight-passive',
    advice: 'Plays few hands and rarely raises. Take the small pots, and believe a bet or raise when it comes.',
  },
};

/**
 * @param {import('./profile-stats.js').PlayerProfile} profile
 * @returns {{ type: PlayerType | null, confidence: 'none' | 'early' | 'firm' }} no type before
 *   `MIN_HANDS_FOR_TYPE` hands; an early read until `HANDS_FOR_FIRM_TYPE`
 */
export function classify(profile) {
  if (profile.hands < MIN_HANDS_FOR_TYPE) return { type: null, confidence: 'none' };
  return { type: TYPES[typeKeyOf(profile)], confidence: profile.hands < HANDS_FOR_FIRM_TYPE ? 'early' : 'firm' };
}

// The broad picture first, loose or tight and passive or aggressive, which is what few hands can show.
function typeKeyOf({ stats }) {
  const vpip = rateOf(stats.vpip);
  const pfr = rateOf(stats.pfr);
  const gap = vpip - pfr;
  if (vpip >= 0.4 && pfr >= 0.28) return 'maniac';
  if (vpip >= 0.35 && gap >= 0.2) return 'station';
  if (vpip < 0.15) return 'nit';
  if (vpip < 0.25 && givesUpToPressure(stats)) return 'weakTight';
  if (vpip >= 0.27) return gap <= 0.1 && pfr >= 0.2 ? 'lag' : 'loosePassive';
  return gap <= 0.08 ? 'tag' : 'tightPassive';
}

const MIN_CHANCES_TO_FOLD = 8;

function givesUpToPressure(stats) {
  const folds = (stat, from) => stat.chances >= MIN_CHANCES_TO_FOLD && rateOf(stat) >= from;
  return folds(stats.foldToThreeBet, 0.65) || folds(stats.foldToCbet, 0.6);
}

/**
 * One habit and what to do about it. `minChances` is the least the stat needs before the note is offered at
 * all; `firmChances` is where it stops being a thin sample.
 * @type {{ stat: string, name: string, minChances: number, firmChances: number, applies: (rate: number) => boolean,
 *   note: string }[]}
 */
const HABITS = [
  { stat: 'threeBet', name: '3-bet', minChances: 10, firmChances: 40, applies: (rate) => rate < 0.04, note: 'Almost never re-raises before the flop, so a re-raise is a big hand: fold most of your range to it. When they only call, their strongest hands are mostly ruled out.' },
  { stat: 'threeBet', name: '3-bet', minChances: 10, firmChances: 40, applies: (rate) => rate >= 0.1, note: 'Re-raises light before the flop. Call more in position, and raise back as a bluff now and then.' },
  { stat: 'foldToThreeBet', name: 'Fold to 3-bet', minChances: 6, firmChances: 25, applies: (rate) => rate >= 0.65, note: 'Gives up their opens to a re-raise. Re-raise them lightly, most of all in position.' },
  { stat: 'foldToThreeBet', name: 'Fold to 3-bet', minChances: 6, firmChances: 25, applies: (rate) => rate <= 0.35, note: 'Does not fold an open to a re-raise. Re-raise them only with hands you want called.' },
  { stat: 'steal', name: 'Steal', minChances: 8, firmChances: 30, applies: (rate) => rate >= 0.45, note: 'Opens wide from late position. Re-raise from the blinds more often.' },
  { stat: 'foldToSteal', name: 'Fold to steal', minChances: 8, firmChances: 30, applies: (rate) => rate >= 0.75, note: 'Gives up the blinds too easily. Raise a wide range when they are in the blinds.' },
  { stat: 'cbet', name: 'C-bet', minChances: 8, firmChances: 30, applies: (rate) => rate >= 0.75, note: 'Bets almost every flop after raising, often with nothing. Call in position and take the pot later, and check-raise more.' },
  { stat: 'cbet', name: 'C-bet', minChances: 8, firmChances: 30, applies: (rate) => rate <= 0.4, note: 'Bets the flop after raising only with a real hand. Fold more marginal hands to that bet.' },
  { stat: 'foldToCbet', name: 'Fold to c-bet', minChances: 8, firmChances: 30, applies: (rate) => rate >= 0.6, note: 'Folds the flop a lot. Bet the flop after raising on almost any board, dry ones first.' },
  { stat: 'foldToCbet', name: 'Fold to c-bet', minChances: 8, firmChances: 30, applies: (rate) => rate <= 0.3, note: 'Hardly ever folds the flop. Stop bluffing the flop and bet only for value, but bigger.' },
  { stat: 'turnBarrel', name: 'Turn barrel', minChances: 6, firmChances: 25, applies: (rate) => rate <= 0.35, note: 'Bets the flop but gives up on the turn. Call the flop lighter.' },
  { stat: 'riverBarrel', name: 'River barrel', minChances: 5, firmChances: 20, applies: (rate) => rate >= 0.6, note: 'Keeps betting through the river. Call down more with hands that beat a bluff.' },
  { stat: 'aggression', name: 'Aggression', minChances: 15, firmChances: 60, applies: (rate) => rate <= 0.25, note: 'Rarely bets or raises after the flop, so when they do it is a strong hand: fold to it, and bet for value when they check.' },
  { stat: 'aggression', name: 'Aggression', minChances: 15, firmChances: 60, applies: (rate) => rate >= 0.6, note: 'Bets and raises very often after the flop, which has to include bluffs. Call down more and slow-play your strongest hands.' },
  { stat: 'checkRaise', name: 'Check-raise', minChances: 10, firmChances: 40, applies: (rate) => rate <= 0.03, note: 'Almost never check-raises, so one is a very strong hand: fold one pair to it.' },
  { stat: 'checkRaise', name: 'Check-raise', minChances: 10, firmChances: 40, applies: (rate) => rate >= 0.15, note: 'Check-raises often. Be careful betting weak hands into them, and call their check-raises lighter.' },
  { stat: 'wtsd', name: 'Went to showdown', minChances: 12, firmChances: 60, applies: (rate) => rate >= 0.3, note: 'Goes to showdown a lot. Do not bluff; bet everything good for value, at large sizes.' },
  { stat: 'wtsd', name: 'Went to showdown', minChances: 12, firmChances: 60, applies: (rate) => rate <= 0.18, note: 'Folds before showdown too much. Bluff more, the river most of all.' },
  { stat: 'vpipAfterBigLoss', name: 'After a big loss', minChances: 10, firmChances: 30, applies: (rate, profile) => rate >= rateOf(profile.stats.vpip) + 0.15, note: 'Plays more hands in the few hands after losing a big pot. Tighten up and bet for value while it lasts.' },
];

const MIN_SIZED_BETS = 8;
const MIN_POSITION_HANDS = 15;

/**
 * The player's habits worth playing against, each with its number and how thin the sample is.
 * @param {import('./profile-stats.js').PlayerProfile} profile
 * @returns {{ name: string, value: string, note: string, isThin: boolean }[]}
 */
export function habitsOf(profile) {
  const habits = [];
  for (const { stat, name, minChances, firmChances, applies, note } of HABITS) {
    const counted = profile.stats[stat];
    if (counted.chances < minChances || !applies(rateOf(counted), profile)) continue;
    habits.push({ name, value: `${percent(rateOf(counted))} (${counted.made} of ${counted.chances})`, note, isThin: counted.chances < firmChances });
  }
  return [...habits, ...showdownHabits(profile), ...sizingHabits(profile), ...positionHabits(profile)];
}

const percent = (rate) => `${Math.round(rate * 100)}%`;

// Reaching showdown often and losing there is the mark of calling too much.
function showdownHabits({ stats }) {
  const { wtsd, wsd } = stats;
  if (wtsd.chances < 12 || wsd.chances < 6) return [];
  const value = `${percent(rateOf(wsd))} won of ${wsd.chances} showdowns`;
  if (rateOf(wtsd) >= 0.3 && rateOf(wsd) <= 0.45) {
    return [{ name: 'Showdowns', value, note: 'Calls down with weak hands and loses. Your best target for value bets.', isThin: wsd.chances < 30 }];
  }
  if (rateOf(wtsd) <= 0.2 && rateOf(wsd) >= 0.6) {
    return [{ name: 'Showdowns', value, note: 'Only reaches showdown with a strong hand. Fold when they keep putting money in.', isThin: wsd.chances < 30 }];
  }
  return [];
}

function sizingHabits({ sizing }) {
  if (sizing.bets < MIN_SIZED_BETS) return [];
  const isThin = sizing.bets < 30;
  const of = (count) => `${count} of ${sizing.bets} bets`;
  const habits = [];
  if (sizing.overbets / sizing.bets >= 0.15) {
    habits.push({ name: 'Bet sizes', value: `${of(sizing.overbets)} over the pot`, note: 'Bets more than the pot fairly often. From a weak player that is usually a very strong hand; watch what they show down with.', isThin });
  }
  if (sizing.smallBets / sizing.bets >= 0.5) {
    habits.push({ name: 'Bet sizes', value: `${of(sizing.smallBets)} a third of the pot or less`, note: 'Makes many small bets, often a medium hand looking for a cheap showdown. Raise them.', isThin });
  }
  return habits;
}

function positionHabits({ stats }) {
  const { vpipEarly, vpipLate } = stats;
  if (vpipEarly.chances < MIN_POSITION_HANDS || vpipLate.chances < MIN_POSITION_HANDS) return [];
  if (rateOf(vpipLate) - rateOf(vpipEarly) > 0.05 || rateOf(vpipEarly) < 0.2) return [];
  return [{
    name: 'Position',
    value: `${percent(rateOf(vpipEarly))} of hands from early seats, ${percent(rateOf(vpipLate))} from late ones`,
    note: 'Plays as many hands from early seats as from late ones, so their early ranges are weak.',
    isThin: vpipEarly.chances < 40,
  }];
}
