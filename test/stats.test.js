import assert from 'node:assert/strict';
import { test } from 'node:test';

import { computePlayerStats } from '../panel/poker/stats.js';
import { createPokerTracker } from '../panel/poker/tracker.js';

const HERO = '100_AAAA';
const ANNA = '200_BBBB';
const BORIS = '300_CCCC';

const received = (tracker, message) => tracker.apply(message, { direction: 'received', at: 1000 });
const move = (id, type, cash, extra = {}) => ({ name: 'game_move_finished', id, type, cash, ...extra });
const statsOf = (tracker, playerId) => computePlayerStats(tracker.getHands()).find((stats) => stats.playerId === playerId);

/**
 * Anna posts the small blind, Hero the big blind. Boris raises, Anna folds, Hero calls.
 * Flop: Hero checks, Boris bets, Hero calls. The hand goes to showdown and Boris wins.
 */
function playShowdownHand(tracker, ids = { hero: HERO, anna: ANNA, boris: BORIS }) {
  const { hero, anna, boris } = ids;
  received(tracker, { name: 'game_started', match_id: 'M', players: [anna, hero, boris], my_cards: [1, 2], cash: 100000, sb_value: 500 });
  received(tracker, move(anna, 8, 49500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(hero, 8, 99000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move(boris, 8, 77000, { add_coins: 3000, total_coins: 3000 }));
  received(tracker, move(anna, 1, 49500));
  received(tracker, move(hero, 4, 97000, { add_coins: 2000, total_coins: 3000 }));
  received(tracker, { name: 'game_round_finished', round: 1, pot_info: [{ id: 0, cash: 6500 }] });
  received(tracker, { name: 'game_round_started', round: 2, table_cards: [10, 20, 30] });
  received(tracker, move(hero, 2, 97000));
  received(tracker, move(boris, 8, 72000, { add_coins: 5000, total_coins: 5000 }));
  received(tracker, move(hero, 4, 92000, { add_coins: 5000, total_coins: 5000 }));
  received(tracker, { name: 'game_round_finished', round: 2, pot_info: [{ id: 0, cash: 16500 }] });
  received(tracker, { name: 'game_round_started', round: 5, table_cards: [40, 50] });
  received(tracker, { name: 'game_show_player_cards', id: boris, cards: [12, 25] });
  received(tracker, move(hero, 32, 92000));
  received(tracker, {
    name: 'game_end',
    wins: [{ each_value: 16500, winners: [{ id: boris, cash: 87500, hand: { type: 1, cards: [12, 25, 10, 20, 30] } }] }],
  });
}

test('counts hands, voluntary and raised pots, flops, showdowns and wins per player', () => {
  const tracker = createPokerTracker();
  playShowdownHand(tracker);

  const pick = ({ hands, vpipHands, pfrHands, sawFlopHands, showdowns, handsWon }) => [hands, vpipHands, pfrHands, sawFlopHands, showdowns, handsWon];
  assert.deepEqual(pick(statsOf(tracker, HERO)), [1, 1, 0, 1, 1, 0]);
  assert.deepEqual(pick(statsOf(tracker, BORIS)), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(pick(statsOf(tracker, ANNA)), [1, 0, 0, 0, 0, 0]);
});

test('posting a blind is not a voluntary bet or a decision', () => {
  const tracker = createPokerTracker();
  playShowdownHand(tracker);
  const anna = statsOf(tracker, ANNA);
  assert.deepEqual([anna.vpipHands, anna.aggressiveActions, anna.decisions], [0, 0, 1]);
});

test('aggression counts bets and raises against all decisions', () => {
  const tracker = createPokerTracker();
  playShowdownHand(tracker);
  const boris = statsOf(tracker, BORIS);
  const hero = statsOf(tracker, HERO);
  assert.deepEqual([boris.aggressiveActions, boris.decisions], [2, 2]);
  assert.deepEqual([hero.aggressiveActions, hero.decisions], [0, 3]);
});

test('net chips come from the stack before the first move and after the last', () => {
  const tracker = createPokerTracker();
  playShowdownHand(tracker);
  assert.equal(statsOf(tracker, HERO).net, -8000);
  assert.equal(statsOf(tracker, ANNA).net, -500);
  assert.equal(statsOf(tracker, BORIS).net, 7500);
});

test('totals add up across hands and skip a hand still in progress', () => {
  const tracker = createPokerTracker();
  playShowdownHand(tracker);
  playShowdownHand(tracker);
  received(tracker, { name: 'game_started', match_id: 'M3', players: [ANNA, HERO, BORIS], my_cards: [1, 2], cash: 92000 });
  received(tracker, move(ANNA, 8, 48500, { add_coins: 500, total_coins: 500, blind: 1 }));
  const hero = statsOf(tracker, HERO);
  assert.deepEqual([hero.hands, hero.vpipHands, hero.net], [2, 2, -16000]);
});

test('a player who rejoins under a new session id keeps one row', () => {
  const tracker = createPokerTracker();
  playShowdownHand(tracker);
  playShowdownHand(tracker, { hero: HERO, anna: '200_REJOINED', boris: BORIS });
  const rows = computePlayerStats(tracker.getHands());
  assert.equal(rows.length, 3);
  const anna = rows.find((stats) => stats.userKey === '200');
  assert.deepEqual([anna.hands, anna.playerId, anna.net], [2, '200_REJOINED', -1000]);
});

test('a player dealt in who never had to act has no chip change', () => {
  const tracker = createPokerTracker();
  received(tracker, { name: 'game_started', match_id: 'M', players: [ANNA, HERO, BORIS], my_cards: [1, 2], cash: 100000 });
  received(tracker, move(ANNA, 8, 49500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, { name: 'game_end', all_folded: 1, wins: [{ each_value: 500, winners: [{ id: ANNA, cash: 50000 }] }] });
  const boris = statsOf(tracker, BORIS);
  assert.deepEqual([boris.hands, boris.decisions, boris.net], [1, 0, 0]);
  assert.equal(statsOf(tracker, ANNA).net, 0);
});

test('no finished hands gives no rows', () => {
  assert.deepEqual(computePlayerStats([]), []);
});
