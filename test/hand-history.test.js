import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cardCode } from '../panel/poker/cards.js';
import { toHandHistory } from '../panel/poker/hand-history.js';
import { createPokerTracker } from '../panel/poker/tracker.js';

const HERO = '100_AAAA';
const ANNA = '200_BBBB';
const BORIS = '300_CCCC';
const AT = new Date(2026, 11, 20, 19, 8, 56).getTime();

const received = (tracker, message) => tracker.apply(message, { direction: 'received', at: AT });
const move = (id, type, cash, extra = {}) => ({ name: 'game_move_finished', id, type, cash, ...extra });
const exportOf = (tracker) => toHandHistory(tracker.getHands(), tracker.isHero);

function newTable() {
  const tracker = createPokerTracker();
  received(tracker, { client: { id: HERO, user: {} } });
  return tracker;
}

function deal(tracker, extra = {}) {
  received(tracker, {
    name: 'game_started',
    match_id: 'M-1',
    players: [BORIS, HERO, ANNA],
    my_cards: [51, 37],
    cash: 100000,
    sb_value: 500,
    ...extra,
  });
}

/** Anna small blind, Hero big blind, Boris on the button. Boris raises, Anna folds, Hero calls, and it goes to showdown. */
function playShowdownHand(tracker) {
  deal(tracker);
  received(tracker, move(ANNA, 8, 49500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(HERO, 8, 99000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move(BORIS, 8, 77000, { add_coins: 3000, total_coins: 3000 }));
  received(tracker, move(ANNA, 1, 49500));
  received(tracker, move(HERO, 4, 97000, { add_coins: 2000, total_coins: 3000 }));
  received(tracker, { name: 'game_round_finished', round: 1, pot_info: [{ id: 0, cash: 6500 }] });
  received(tracker, { name: 'game_round_started', round: 2, table_cards: [10, 20, 30] });
  received(tracker, move(HERO, 2, 97000));
  received(tracker, move(BORIS, 8, 72000, { add_coins: 5000, total_coins: 5000 }));
  received(tracker, move(HERO, 4, 92000, { add_coins: 5000, total_coins: 5000 }));
  received(tracker, { name: 'game_round_finished', round: 2, pot_info: [{ id: 0, cash: 16500 }] });
  received(tracker, { name: 'game_round_started', round: 3, table_cards: [40] });
  received(tracker, move(HERO, 2, 92000));
  received(tracker, move(BORIS, 2, 72000));
  received(tracker, { name: 'game_round_started', round: 4, table_cards: [50] });
  received(tracker, move(HERO, 2, 92000));
  received(tracker, move(BORIS, 2, 72000));
  received(tracker, { name: 'game_round_started', round: 5 });
  received(tracker, { name: 'game_show_player_cards', id: BORIS, cards: [12, 25] });
  received(tracker, move(HERO, 32, 92000));
  received(tracker, {
    name: 'game_end',
    wins: [{ each_value: 16500, winners: [{ id: BORIS, cash: 88500, hand: { type: 1, cards: [12, 25, 10, 20, 30] } }] }],
  });
}

test('cards are written as a rank character and a suit letter', () => {
  assert.deepEqual([0, 8, 12, 21, 38, 51].map(cardCode), ['2c', 'Tc', 'Ac', 'Td', 'Ah', 'As']);
  assert.equal(cardCode(52), '??');
});

test('writes a finished hand as PokerStars-style text', () => {
  const tracker = newTable();
  playShowdownHand(tracker);
  const { text, exported, skipped } = exportOf(tracker);
  assert.deepEqual([exported, skipped], [1, []]);
  assert.deepEqual(text.split('\n'), [
    "PokerStars Hand #M-1:  Hold'em No Limit (500/1000) - 2026/12/20 19:08:56",
    "Table 'Hand 1' 3-max Seat #3 is the button",
    'Seat 1: Player1 (50000 in chips)',
    'Seat 2: Hero (100000 in chips)',
    'Seat 3: Player3 (80000 in chips)',
    'Player1: posts small blind 500',
    'Hero: posts big blind 1000',
    '*** HOLE CARDS ***',
    'Dealt to Hero [As Kh]',
    'Player3: raises 3000 to 3000',
    'Player1: folds',
    'Hero: calls 2000',
    '*** FLOP *** [Qc 9d 6h]',
    'Hero: checks',
    'Player3: bets 5000',
    'Hero: calls 5000',
    '*** TURN *** [Qc 9d 6h] [3s]',
    'Hero: checks',
    'Player3: checks',
    '*** RIVER *** [Qc 9d 6h 3s] [Ks]',
    'Hero: checks',
    'Player3: checks',
    '*** SHOW DOWN ***',
    'Player3: shows [Ac Ad] (Pair)',
    'Player3 collected 16500 from pot',
    '*** SUMMARY ***',
  ]);
});

test('seats follow the order of play, not the order the server lists players', () => {
  const tracker = newTable();
  playShowdownHand(tracker);
  const seats = exportOf(tracker).text.split('\n').filter((line) => line.startsWith('Seat '));
  assert.deepEqual(seats.map((line) => line.split(' (')[0]), ['Seat 1: Player1', 'Seat 2: Hero', 'Seat 3: Player3']);
});

test('nobody else is named in the file', () => {
  const tracker = newTable();
  received(tracker, { name: 'table_user_entered', client: { id: ANNA, cash: 50000, user: { name: 'Anna Secret' } } });
  playShowdownHand(tracker);
  assert.equal(exportOf(tracker).text.includes('Anna'), false);
});

test('heads-up the small blind is the button', () => {
  const tracker = newTable();
  deal(tracker, { players: [HERO, ANNA] });
  received(tracker, move(HERO, 8, 99500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(ANNA, 8, 49000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move(HERO, 1, 99500));
  received(tracker, { name: 'game_end', all_folded: 1, wins: [{ each_value: 1500, winners: [{ id: ANNA, cash: 50500 }] }] });
  const lines = exportOf(tracker).text.split('\n');
  assert.equal(lines[1], "Table 'Hand 1' 2-max Seat #1 is the button");
  assert.deepEqual(lines.slice(2, 4), ['Seat 1: Hero (100000 in chips)', 'Seat 2: Player2 (50000 in chips)']);
  assert.equal(lines.includes('*** SHOW DOWN ***'), false);
  assert.equal(lines.at(-2), 'Player2 collected 1500 from pot');
});

test('cards dealt after an all-in get their street markers without actions', () => {
  const tracker = newTable();
  deal(tracker, { players: [HERO, ANNA] });
  received(tracker, move(HERO, 8, 99500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(ANNA, 8, 49000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move(HERO, 8, 50000, { add_coins: 49500, total_coins: 50000 }));
  received(tracker, move(ANNA, 4, 0, { add_coins: 49000, total_coins: 50000 }));
  received(tracker, { name: 'game_round_finished', round: 1, pot_info: [{ id: 0, cash: 100000 }] });
  received(tracker, { name: 'game_round_started', round: 5, table_cards: [10, 20, 30, 40, 50] });
  received(tracker, { name: 'game_end', wins: [{ each_value: 100000, winners: [{ id: HERO, cash: 150000 }] }] });
  const lines = exportOf(tracker).text.split('\n');
  const dealAt = lines.indexOf('*** HOLE CARDS ***');
  assert.deepEqual(lines.slice(dealAt + 2, dealAt + 7), [
    'Hero: raises 49500 to 50000',
    'Player2: calls 49000 and is all-in',
    '*** FLOP *** [Qc 9d 6h]',
    '*** TURN *** [Qc 9d 6h] [3s]',
    '*** RIVER *** [Qc 9d 6h 3s] [Ks]',
  ]);
});

test('an extra blind from a joining player is written as a second big blind', () => {
  const tracker = newTable();
  deal(tracker);
  received(tracker, move(ANNA, 8, 49500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(HERO, 8, 99000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move(BORIS, 4, 79000, { add_coins: 1000, total_coins: 1000, force_blind: 1 }));
  received(tracker, move(BORIS, 2, 79000));
  received(tracker, move(ANNA, 1, 49500));
  received(tracker, move(HERO, 2, 99000));
  received(tracker, { name: 'game_end', wins: [{ each_value: 2500, winners: [{ id: HERO, cash: 101500 }] }] });
  const lines = exportOf(tracker).text.split('\n');
  assert.deepEqual(lines.filter((line) => line.includes(': posts ')), [
    'Player1: posts small blind 500',
    'Hero: posts big blind 1000',
    'Player3: posts big blind 1000',
  ]);
  assert.deepEqual(lines.filter((line) => line.startsWith('Seat ')).map((line) => line.split(':')[1].split(' (')[0].trim()), ['Player1', 'Hero', 'Player3']);
});

test('leaves out unfinished hands silently and counts the other hands it cannot write', () => {
  const tracker = createPokerTracker();
  playShowdownHand(tracker);
  deal(tracker, { match_id: 'M-2', my_cards: undefined, cash: undefined });
  received(tracker, { name: 'game_end', wins: [] });
  deal(tracker, { match_id: 'M-3' });
  const { exported, skipped, text } = exportOf(tracker);
  assert.equal(exported, 0);
  assert.equal(text, '');
  assert.deepEqual(skipped, [
    { reason: 'your seat could not be identified', count: 1 },
    { reason: 'you were not dealt in', count: 1 },
  ]);
});

test('several hands are separated by blank lines', () => {
  const tracker = newTable();
  playShowdownHand(tracker);
  playShowdownHand(tracker);
  const { text, exported } = exportOf(tracker);
  assert.equal(exported, 2);
  assert.equal(text.split('\n\n\n').length, 2);
});
