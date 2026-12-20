import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classify, habitsOf, TYPES } from '../panel/poker/profile/player-type.js';
import { computeProfiles, rateOf } from '../panel/poker/profile/profile-stats.js';
import { createPokerTracker } from '../panel/poker/tracker.js';

const HERO = '100_AAAA';
const ANNA = '200_BBBB';
const BORIS = '300_CCCC';
const FOLD = 1;
const CHECK = 2;
const CALL = 4;
const RAISE = 8;
const MUCK = 32;

const received = (tracker, message) => tracker.apply(message, { direction: 'received', at: 1000 });
const move = (id, type, extra = {}) => ({ name: 'game_move_finished', id, type, cash: 50000, ...extra });
const bet = (id, add, total = add) => move(id, RAISE, { add_coins: add, total_coins: total });
const call = (id, add, total = add) => move(id, CALL, { add_coins: add, total_coins: total });

/** Three players: Anna posts the small blind, the player the big blind, Boris is on the button. */
function deal(tracker) {
  received(tracker, { client: { id: HERO, user: {} } });
  received(tracker, { name: 'game_started', match_id: `M-${tracker.getHands().length + 1}`, players: [ANNA, HERO, BORIS], my_cards: [1, 2], cash: 100000, sb_value: 500 });
  received(tracker, move(ANNA, RAISE, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(HERO, RAISE, { add_coins: 1000, total_coins: 1000, blind: 1 }));
}

const end = (tracker, winner, extra = {}) => received(tracker, { name: 'game_end', wins: [{ each_value: 1000, winners: [{ id: winner, cash: 51000, ...extra }] }] });

/** Boris raises the button, Anna folds, the player calls; Boris bets the flop and the player folds. */
function playStealAndCbet(tracker) {
  deal(tracker);
  received(tracker, bet(BORIS, 3000));
  received(tracker, move(ANNA, FOLD));
  received(tracker, call(HERO, 2000, 3000));
  received(tracker, { name: 'game_round_started', round: 2, table_cards: [10, 20, 30] });
  received(tracker, move(HERO, CHECK));
  received(tracker, bet(BORIS, 2000));
  received(tracker, move(HERO, FOLD));
  end(tracker, BORIS);
}

/** Boris raises, Anna re-raises from the small blind, and both others fold. */
function playThreeBet(tracker) {
  deal(tracker);
  received(tracker, bet(BORIS, 3000));
  received(tracker, bet(ANNA, 9500, 10000));
  received(tracker, move(HERO, FOLD));
  received(tracker, move(BORIS, FOLD));
  end(tracker, ANNA);
}

/** Boris limps, the player checks; checked to the river, where Boris bets, is called, and shows the winner; the player mucks. */
function playShowdown(tracker) {
  deal(tracker);
  received(tracker, call(BORIS, 1000));
  received(tracker, move(ANNA, FOLD));
  received(tracker, move(HERO, CHECK));
  for (const [round, cards] of [[2, [10, 20, 30]], [3, [40]]]) {
    received(tracker, { name: 'game_round_started', round, table_cards: cards });
    received(tracker, move(HERO, CHECK));
    received(tracker, move(BORIS, CHECK));
  }
  received(tracker, { name: 'game_round_started', round: 4, table_cards: [50] });
  received(tracker, move(HERO, CHECK));
  received(tracker, bet(BORIS, 5000));
  received(tracker, call(HERO, 5000));
  received(tracker, { name: 'game_show_player_cards', id: BORIS, cards: [12, 25] });
  // The loser throws the hand away, which the table sends as a move of its own.
  received(tracker, move(HERO, MUCK));
  end(tracker, BORIS, { hand: { type: 1, cards: [12, 25] } });
}

const statsOf = (tracker, playerId) => computeProfiles(tracker.getHands()).find((profile) => profile.playerId === playerId).stats;
const pair = ({ made, chances }) => [made, chances];

test('counts steals, re-raises and the folds to them, each out of the chances there were', () => {
  const tracker = createPokerTracker();
  playStealAndCbet(tracker);
  playThreeBet(tracker);
  const [boris, anna, hero] = [BORIS, ANNA, HERO].map((id) => statsOf(tracker, id));

  assert.deepEqual([pair(boris.vpip), pair(boris.pfr), pair(boris.steal)], [[2, 2], [2, 2], [2, 2]]);
  // Boris opened twice and met one re-raise, which he folded to.
  assert.deepEqual(pair(boris.foldToThreeBet), [1, 1]);
  // Anna faced a steal twice in the small blind: folded once, re-raised once.
  assert.deepEqual([pair(anna.foldToSteal), pair(anna.threeBet), pair(anna.vpip)], [[1, 2], [1, 2], [1, 2]]);
  // The player called once and folded once; the fold came after the re-raise, which is no steal any more.
  assert.deepEqual([pair(hero.foldToSteal), pair(hero.threeBet), pair(hero.vpip), pair(hero.pfr)], [[0, 1], [0, 1], [1, 2], [0, 2]]);
});

test('counts the bet on the flop after raising, and the fold to it', () => {
  const tracker = createPokerTracker();
  playStealAndCbet(tracker);
  const [boris, hero] = [BORIS, HERO].map((id) => statsOf(tracker, id));
  assert.deepEqual([pair(boris.cbet), pair(hero.foldToCbet), pair(hero.cbet)], [[1, 1], [1, 1], [0, 0]]);
  // After the flop Boris bet once; the player's check is no decision for aggression, the fold is.
  assert.deepEqual([pair(boris.aggression), pair(hero.aggression)], [[1, 1], [0, 1]]);
  assert.deepEqual([pair(hero.wtsd), pair(boris.wtsd)], [[0, 1], [0, 1]]);
  assert.equal(rateOf(hero.cbet), null);
});

test('counts showdowns, keeps the hands shown and sizes bets against the pot', () => {
  const tracker = createPokerTracker();
  playShowdown(tracker);
  const profiles = computeProfiles(tracker.getHands());
  const boris = profiles.find((profile) => profile.playerId === BORIS);
  const hero = profiles.find((profile) => profile.playerId === HERO);

  assert.deepEqual([pair(boris.stats.wtsd), pair(boris.stats.wsd), pair(hero.stats.wtsd), pair(hero.stats.wsd)], [[1, 1], [1, 1], [1, 1], [0, 1]]);
  assert.deepEqual(boris.showdowns, [{ handNumber: 1, cards: [12, 25], line: 'preflop call, flop check, turn check, river bet', hasWon: true }]);
  // 5,000 into a pot of 2,500 is twice the pot: an overbet.
  assert.deepEqual(boris.sizing, { bets: 1, shareOfPot: 2, overbets: 1, smallBets: 0 });
  // Nobody raised before the flop, so nobody had a continuation bet to make.
  assert.deepEqual(pair(boris.stats.cbet), [0, 0]);
});

test('a hand still being played is not counted', () => {
  const tracker = createPokerTracker();
  playStealAndCbet(tracker);
  deal(tracker);
  received(tracker, bet(BORIS, 3000));
  assert.deepEqual(computeProfiles(tracker.getHands()).map((profile) => profile.hands), [1, 1, 1]);
});

const stat = (made, chances) => ({ made, chances });
const EMPTY = Object.fromEntries(
  ['vpip', 'pfr', 'threeBet', 'foldToThreeBet', 'steal', 'foldToSteal', 'cbet', 'foldToCbet', 'turnBarrel', 'riverBarrel', 'checkRaise', 'aggression', 'wtsd', 'wsd', 'vpipEarly', 'vpipLate', 'vpipAfterBigLoss'].map((name) => [name, stat(0, 0)]),
);
/** A profile over 100 hands with the given VPIP and PFR in percent, and any other stats. */
const profileOf = (vpip, pfr, extra = {}, hands = 100) => ({
  hands,
  stats: { ...EMPTY, vpip: stat(vpip, 100), pfr: stat(pfr, 100), ...extra },
  sizing: { bets: 0, shareOfPot: 0, overbets: 0, smallBets: 0 },
  showdowns: [],
});

test('a type comes from how loose and how aggressive a player is', () => {
  const typeOf = (...args) => classify(profileOf(...args)).type;
  assert.equal(typeOf(45, 35), TYPES.maniac);
  assert.equal(typeOf(40, 8), TYPES.station);
  assert.equal(typeOf(12, 9), TYPES.nit);
  assert.equal(typeOf(22, 19), TYPES.tag);
  assert.equal(typeOf(32, 25), TYPES.lag);
  assert.equal(typeOf(30, 14), TYPES.loosePassive);
  assert.equal(typeOf(20, 6), TYPES.tightPassive);
  // The same tight numbers, but giving up to re-raises, read as weak-tight.
  assert.equal(typeOf(20, 16, { foldToThreeBet: stat(8, 10) }), TYPES.weakTight);
  assert.equal(typeOf(20, 16, { foldToThreeBet: stat(3, 4) }), TYPES.tag);
});

test('a type waits for enough hands and says how firm it is', () => {
  assert.deepEqual(classify(profileOf(40, 8, {}, 14)), { type: null, confidence: 'none' });
  assert.deepEqual(classify(profileOf(40, 8, {}, 15)), { type: TYPES.station, confidence: 'early' });
  assert.deepEqual(classify(profileOf(40, 8, {}, 50)), { type: TYPES.station, confidence: 'firm' });
});

test('habits are offered only with enough chances behind them, and say when the sample is thin', () => {
  assert.deepEqual(habitsOf(profileOf(22, 19)), []);
  // Seven of nine is a clear rate on too few chances to be called firm.
  const [thin] = habitsOf(profileOf(22, 19, { foldToCbet: stat(7, 9) }));
  assert.deepEqual([thin.name, thin.value, thin.isThin], ['Fold to c-bet', '78% (7 of 9)', true]);
  assert.match(thin.note, /^Folds the flop a lot/);
  assert.deepEqual(habitsOf(profileOf(22, 19, { foldToCbet: stat(5, 7) })), []);
  assert.equal(habitsOf(profileOf(22, 19, { foldToCbet: stat(28, 40) }))[0].isThin, false);

  const names = (extra, sizing) => habitsOf({ ...profileOf(22, 19, extra), ...(sizing ? { sizing } : {}) }).map((habit) => habit.name);
  assert.deepEqual(names({ wtsd: stat(10, 20), wsd: stat(3, 10) }), ['Went to showdown', 'Showdowns']);
  assert.deepEqual(names({}, { bets: 10, shareOfPot: 4, overbets: 2, smallBets: 6 }), ['Bet sizes', 'Bet sizes']);
  assert.deepEqual(names({ vpipEarly: stat(8, 20), vpipLate: stat(8, 20) }), ['Position']);
  // Playing more hands after a big loss than usual.
  assert.deepEqual(names({ vpipAfterBigLoss: stat(6, 10) }), ['After a big loss']);
  assert.deepEqual(names({ vpipAfterBigLoss: stat(3, 10) }), []);
});

test('gathering sessions puts every hand in the order played and remembers names and the player from the others', async () => {
  const { gatherSessions } = await import('../panel/poker/profile/all-sessions.js');
  const earlier = createPokerTracker();
  received(earlier, { name: 'room_table_entered', table: { clients: [{ id: BORIS, user: { name: 'Boris' } }] } });
  playStealAndCbet(earlier);
  playThreeBet(earlier);
  const saved = { table: earlier.snapshot() };
  saved.table.hands.forEach((hand, index) => {
    hand.startedAt = 100 + index;
  });

  const current = createPokerTracker();
  playShowdown(current);
  const all = gatherSessions(current.getHands(), [saved]);

  assert.deepEqual([all.sessions, all.hands.map((hand) => hand.startedAt)], [2, [100, 101, 1000]]);
  assert.equal(all.nameOf('300_OTHER_SESSION_ID'), 'Boris');
  assert.equal(all.nameOf(ANNA), null);
  assert.deepEqual([all.isHero(HERO), all.isHero(BORIS)], [true, false]);

  // Boris, met in both, is one player over all three hands.
  const boris = computeProfiles(all.hands).find((profile) => profile.userKey === '300');
  assert.deepEqual([boris.hands, pair(boris.stats.pfr), pair(boris.stats.wtsd)], [3, [2, 3], [1, 2]]);
  // With no other session, it is this session alone.
  assert.equal(gatherSessions(current.getHands(), []).sessions, 1);
});

test('a player who comes back under a new id stays one player, under the id they use now', () => {
  const tracker = createPokerTracker();
  playStealAndCbet(tracker);
  // Boris leaves and sits down again: same user, new id.
  received(tracker, { client: { id: HERO, user: {} } });
  received(tracker, { name: 'game_started', match_id: 'M-2', players: [ANNA, HERO, '300_REJOINED'], my_cards: [1, 2], cash: 100000, sb_value: 500 });
  received(tracker, move(ANNA, RAISE, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(HERO, RAISE, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move('300_REJOINED', FOLD));
  received(tracker, move(ANNA, FOLD));
  end(tracker, HERO);

  const profiles = computeProfiles(tracker.getHands());
  assert.equal(profiles.length, 3);
  const boris = profiles.find((profile) => profile.userKey === '300');
  assert.deepEqual([boris.playerId, boris.hands, pair(boris.stats.vpip)], ['300_REJOINED', 2, [1, 2]]);
  assert.deepEqual(computeProfiles([]), []);
});
