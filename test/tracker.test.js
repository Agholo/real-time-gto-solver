import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeCard, handTypeName } from '../panel/poker/cards.js';
import { createPokerTracker } from '../panel/poker/tracker.js';

const HERO = '100_AAAA';
const ANNA = '200_BBBB';
const BORIS = '300_CCCC';

const received = (tracker, message, at = 1000) => tracker.apply(message, { direction: 'received', at });
const sent = (tracker, message) => tracker.apply(message, { direction: 'sent', at: 1000 });

function seatPlayers(tracker) {
  received(tracker, {
    name: 'room_table_entered',
    table: { clients: [{ id: ANNA, user: { name: 'Anna' } }, { id: BORIS, user: { name: 'Boris' } }] },
  });
}

function startHand(tracker, overrides = {}) {
  received(tracker, {
    name: 'game_started',
    match_id: 'M1',
    players: [ANNA, HERO, BORIS],
    my_cards: [31, 11],
    my_hand: { type: 0 },
    cash: 100000,
    sb_value: 500,
    ...overrides,
  });
}

const move = (id, type, cash, extra = {}) => ({ name: 'game_move_finished', id, type, cash, ...extra });

/** Hero posts the big blind, bets the flop, and folds to a river bet. */
function playLosingHand(tracker) {
  startHand(tracker);
  received(tracker, move(ANNA, 8, 49500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(HERO, 8, 99000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move(BORIS, 4, 79000, { add_coins: 1000, total_coins: 1000 }));
  received(tracker, move(ANNA, 4, 49000, { add_coins: 500, total_coins: 1000 }));
  received(tracker, { name: 'game_start_move', id: HERO, T: 777 });
  sent(tracker, { T: 777, type: 2, raise_value: null });
  received(tracker, move(HERO, 2, 99000, { total_coins: 1000 }));
  received(tracker, { name: 'game_round_finished', round: 1, pots: [3000], pot_info: [{ id: 0, cash: 3000 }] });
  received(tracker, { name: 'game_round_started', round: 2, table_cards: [43, 5, 33], my_hand: { type: 1 } });
  received(tracker, move(ANNA, 2, 49000));
  received(tracker, move(HERO, 8, 98000, { add_coins: 1000, total_coins: 1000 }));
  received(tracker, move(BORIS, 8, 76000, { add_coins: 3000, total_coins: 3000 }));
  received(tracker, move(ANNA, 1, 49000));
  received(tracker, move(HERO, 1, 98000, { reason: 3 }));
  received(tracker, {
    name: 'game_round_finished',
    round: 2,
    pots: [7000],
    pot_info: [{ id: 0, cash: 5000 }],
    return_pot: { id: BORIS, value: 2000, cash: 78000 },
  });
  received(tracker, {
    name: 'game_end',
    all_folded: 1,
    cards_info: { [HERO]: { power: 1 }, [ANNA]: { power: 2 } },
    wins: [{ each_value: 5000, winners: [{ id: BORIS, cash: 82700 }] }],
  });
}

test('rebuilds a hand: streets, board, actions and pot', () => {
  const tracker = createPokerTracker();
  seatPlayers(tracker);
  playLosingHand(tracker);

  const [hand] = tracker.getHands();
  assert.equal(hand.finished, true);
  assert.deepEqual(hand.heroCards, [31, 11]);
  assert.deepEqual(hand.board, [43, 5, 33]);
  assert.equal(hand.pot, 5000);
  assert.equal(hand.heroHandType, 1);
  assert.deepEqual(hand.streets.map((street) => street.round), [1, 2]);
  assert.deepEqual(hand.streets[0].actions.map((action) => action.kind), ['blind', 'blind', 'call', 'call', 'check']);
  assert.deepEqual(hand.streets[1].actions.map((action) => action.kind), ['check', 'bet', 'raise', 'fold', 'fold']);
  assert.equal(hand.streets[1].actions[2].total, 3000);
  assert.equal(hand.streets[1].actions[4].isAuto, true);
});

test('records winners and stacks, including a returned uncalled bet', () => {
  const tracker = createPokerTracker();
  playLosingHand(tracker);
  const [hand] = tracker.getHands();
  assert.deepEqual(hand.winners, [{ playerId: BORIS, amount: 5000, isSplit: false, handType: null, handCards: [] }]);
  assert.equal(hand.allFolded, true);
  assert.equal(hand.stacks[BORIS], 82700);
});

test('does not keep the hand ratings the server sends for folded players', () => {
  const tracker = createPokerTracker();
  playLosingHand(tracker);
  assert.equal(JSON.stringify(tracker.getHands()).includes('power'), false);
});

test('identifies the player from the move they send and reports their result', () => {
  const tracker = createPokerTracker();
  seatPlayers(tracker);
  playLosingHand(tracker);
  assert.equal(tracker.isHero(HERO), true);
  assert.equal(tracker.isHero(ANNA), false);
  assert.deepEqual(tracker.resultOf(tracker.getHands()[0]), { status: 'lost', net: -2000 });
  assert.equal(tracker.playerName(ANNA), 'Anna');
});

test('identifies the player from the login reply, across table sessions', () => {
  const tracker = createPokerTracker();
  received(tracker, { client: { id: '100_LOBBY', user: { name: 'Me' } } });
  assert.equal(tracker.isHero(HERO), true);
});

test('a sent message that answers no known turn identifies nobody', () => {
  const tracker = createPokerTracker();
  received(tracker, { name: 'game_start_move', id: ANNA, T: 5 });
  assert.equal(sent(tracker, { T: 6, type: 2 }), false);
  assert.equal(sent(tracker, { type: 2, max_cash: 0 }), false);
  assert.equal(tracker.isHero(ANNA), false);
});

test('a won hand counts the stack after the pot is paid', () => {
  const tracker = createPokerTracker();
  received(tracker, { client: { id: HERO, user: {} } });
  startHand(tracker);
  received(tracker, move(HERO, 8, 99000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, { name: 'game_round_finished', round: 1, pots: [1500], pot_info: [{ id: 0, cash: 1500 }] });
  received(tracker, { name: 'game_show_player_cards', id: ANNA, cards: [47, 14] });
  received(tracker, {
    name: 'game_end',
    wins: [{ each_value: 1500, winners: [{ id: HERO, cash: 100400, hand: { type: 5, cards: [1, 2, 3, 4, 6] } }] }],
  });
  const [hand] = tracker.getHands();
  assert.deepEqual(tracker.resultOf(hand), { status: 'won', net: 400 });
  assert.deepEqual(hand.shown, { [ANNA]: [47, 14] });
  assert.equal(hand.winners[0].handType, 5);
});

test('a split pot pays each winner the same share and counts as a win for both', () => {
  const tracker = createPokerTracker();
  received(tracker, { client: { id: HERO, user: {} } });
  startHand(tracker);
  received(tracker, move(ANNA, 8, 0, { add_coins: 50000, total_coins: 50000 }));
  received(tracker, move(HERO, 4, 50000, { add_coins: 50000, total_coins: 50000 }));
  received(tracker, move(BORIS, 1, 80000));
  received(tracker, { name: 'game_round_finished', round: 1, pot_info: [{ id: 0, cash: 100000 }] });
  received(tracker, {
    name: 'game_end',
    wins: [
      {
        each_value: 50000,
        pots: [{ id: 0, cash: 100000 }],
        winners: [
          { id: ANNA, cash: 49900, hand: { type: 6, cards: [36, 23, 10, 44, 31] } },
          { id: HERO, cash: 99900, hand: { type: 6, cards: [49, 36, 10, 44, 31] } },
        ],
      },
    ],
  });
  const [hand] = tracker.getHands();
  assert.deepEqual(hand.winners.map((winner) => [winner.playerId, winner.amount, winner.isSplit, winner.handType]), [
    [ANNA, 50000, true, 6],
    [HERO, 50000, true, 6],
  ]);
  assert.deepEqual(tracker.resultOf(hand), { status: 'won', net: -100 });
  assert.equal(hand.streets[0].actions[0].isAllIn, true);
});

test('a player choosing to show their cards at showdown is recorded as a show', () => {
  const tracker = createPokerTracker();
  startHand(tracker);
  received(tracker, { name: 'game_round_started', round: 5 });
  received(tracker, move(ANNA, 16, 5400));
  assert.deepEqual(tracker.getHands()[0].streets.at(-1).actions.map((action) => action.kind), ['show']);
});

test('results by situation: watching, in progress, folded before paying, unknown player', () => {
  const tracker = createPokerTracker();
  startHand(tracker, { my_cards: undefined, cash: undefined });
  assert.equal(tracker.resultOf(tracker.getHands()[0]).status, 'watching');

  startHand(tracker, { match_id: 'M2' });
  assert.equal(tracker.resultOf(tracker.getHands()[1]).status, 'playing');
  received(tracker, { name: 'game_end', wins: [{ each_value: 1500, winners: [{ id: ANNA, cash: 51000 }] }] });
  assert.equal(tracker.resultOf(tracker.getHands()[1]).status, 'unknown');

  received(tracker, { client: { id: HERO, user: {} } });
  assert.deepEqual(tracker.resultOf(tracker.getHands()[1]), { status: 'even', net: 0 });
});

test('a hand that comes with an empty card list is one the player only watches', () => {
  const tracker = createPokerTracker();
  startHand(tracker, { my_cards: [] });
  const [hand] = tracker.getHands();
  assert.equal(hand.heroCards, null);
  assert.equal(tracker.resultOf(hand).status, 'watching');
});

test('events for a hand already running when capture began add no hand but still update stacks', () => {
  const tracker = createPokerTracker();
  received(tracker, move(ANNA, 2, 49000));
  received(tracker, { name: 'game_end', wins: [{ each_value: 3000, winners: [{ id: BORIS, cash: 83000 }] }] });
  assert.equal(tracker.getHands().length, 0);
  assert.deepEqual([tracker.stackOf(ANNA), tracker.stackOf(BORIS), tracker.stackOf(HERO)], [49000, 83000, null]);
});

test('a new hand starts with the stacks carried over from the table', () => {
  const tracker = createPokerTracker();
  received(tracker, { client: { id: HERO, user: {} } });
  received(tracker, {
    name: 'room_table_entered',
    table: { clients: [{ id: ANNA, cash: 50000, user: { name: 'Anna' } }, { id: BORIS, cash: 80000, user: { name: 'Boris' } }] },
  });
  received(tracker, { name: 'game_cash_set', client: BORIS, value: 120000 });
  startHand(tracker);
  assert.deepEqual(tracker.getHands()[0].startStacks, { [ANNA]: 50000, [HERO]: 100000, [BORIS]: 120000 });
});

test('a first move corrects a starting stack that was carried over wrongly', () => {
  const tracker = createPokerTracker();
  received(tracker, { name: 'table_user_entered', client: { id: ANNA, cash: 50000, user: { name: 'Anna' } } });
  startHand(tracker);
  received(tracker, move(ANNA, 8, 59500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(ANNA, 4, 59000, { add_coins: 500, total_coins: 1000 }));
  assert.equal(tracker.getHands()[0].startStacks[ANNA], 60000);
});

test('the current stack follows moves, returned bets, wins and rebuys, and is dropped when a player leaves', () => {
  const tracker = createPokerTracker();
  startHand(tracker);
  received(tracker, { name: 'game_start_move', id: ANNA, cash: 50000, T: 1 });
  assert.equal(tracker.stackOf(ANNA), 50000);
  received(tracker, move(ANNA, 8, 40000, { add_coins: 10000, total_coins: 10000 }));
  assert.equal(tracker.stackOf(ANNA), 40000);
  received(tracker, { name: 'game_round_finished', round: 1, pot_info: [{ id: 0, cash: 1500 }], return_pot: { id: ANNA, value: 9000, cash: 49000 } });
  assert.equal(tracker.stackOf(ANNA), 49000);
  received(tracker, { name: 'game_end', wins: [{ each_value: 1500, winners: [{ id: ANNA, cash: 50400 }] }] });
  assert.equal(tracker.stackOf(ANNA), 50400);
  received(tracker, { name: 'game_cash_set', client: ANNA, value: 100000 });
  assert.equal(tracker.stackOf(ANNA), 100000);
  assert.equal(received(tracker, { name: 'table_user_left', client: ANNA, type: 1 }), true);
  assert.equal(tracker.stackOf(ANNA), null);
});

test('message names that collide with object properties are not treated as events', () => {
  const tracker = createPokerTracker();
  assert.equal(received(tracker, { name: 'constructor' }), false);
  assert.equal(received(tracker, { name: 'toString' }), false);
});

test('a board dealt out after an all-in is completed from the final table cards', () => {
  const tracker = createPokerTracker();
  startHand(tracker);
  received(tracker, { name: 'game_round_started', round: 2, table_cards: [1, 2, 3] });
  received(tracker, { name: 'game_muck_round_finished', table_cards: [1, 2, 3, 4, 5] });
  assert.deepEqual(tracker.getHands()[0].board, [1, 2, 3, 4, 5]);
});

test('a repeated muck is recorded once', () => {
  const tracker = createPokerTracker();
  startHand(tracker);
  received(tracker, move(ANNA, 32, 49000));
  received(tracker, move(ANNA, 32, 49000, { reason: 2 }));
  assert.equal(tracker.getHands()[0].streets[0].actions.length, 1);
});

test('summary totals the hands the player was dealt into', () => {
  const tracker = createPokerTracker();
  playLosingHand(tracker);
  playLosingHand(tracker);
  startHand(tracker, { match_id: 'M3', my_cards: undefined });
  const summary = tracker.getSummary();
  assert.deepEqual(
    [summary.handsSeen, summary.handsPlayed, summary.handsWon, summary.net, summary.biggestPot],
    [3, 2, 0, -4000, 5000],
  );
  assert.deepEqual(summary.series, [
    { handNumber: 1, delta: -2000, total: -2000 },
    { handNumber: 2, delta: -2000, total: -4000 },
  ]);
});

test('clear drops the hands but keeps who the player is', () => {
  const tracker = createPokerTracker();
  playLosingHand(tracker);
  tracker.clear();
  assert.equal(tracker.getHands().length, 0);
  assert.equal(tracker.isHero(HERO), true);
});

test('cards read as rank = index % 13 and suit = index / 13', () => {
  assert.equal(describeCard(0).label, '2♠');
  assert.equal(describeCard(12).label, 'A♠');
  assert.equal(describeCard(21).label, '10♣');
  assert.equal(describeCard(26).label, '2♦');
  assert.deepEqual(describeCard(51), { label: 'A♥', name: 'Ace of hearts', isRed: true });
  assert.equal(describeCard(52).label, '?');
  assert.equal(describeCard(-1).label, '?');
});

test('hand types name the standard ranking', () => {
  assert.equal(handTypeName(0), 'High card');
  assert.equal(handTypeName(5), 'Flush');
  assert.equal(handTypeName(null), null);
  assert.equal(handTypeName(42), null);
});

test('a name is kept by player, so it shows on hands played under an earlier sitting’s id', () => {
  const tracker = createPokerTracker();
  // Recording begins with Anna already seated: the table never introduces her.
  startHand(tracker, { players: ['200_FIRST', HERO] });
  assert.equal(tracker.playerName('200_FIRST'), null);
  // She leaves and sits down again, which the table announces with her name and a new id.
  received(tracker, { name: 'table_user_entered', client: { id: '200_SECOND', user: { name: 'Anna' } } });
  assert.equal(tracker.playerName('200_SECOND'), 'Anna');
  assert.equal(tracker.playerName('200_FIRST'), 'Anna');
});

test('somebody writing in the chat is named, and only a new name counts as a change', () => {
  const tracker = createPokerTracker();
  const chat = (id, name) => received(tracker, { name: 'chat_message', msg: { user: { id, name } } });
  assert.equal(chat(300, 'Boris'), true);
  assert.equal(tracker.playerName(BORIS), 'Boris');
  // The same name again tells nothing new, so nothing is redrawn for it.
  assert.equal(chat(300, 'Boris'), false);
  assert.equal(chat(undefined, 'Nobody'), false);
  assert.equal(chat(400, ''), false);

  // The chat lines the table sends on sitting down name their writers too.
  received(tracker, { name: 'room_table_entered', table: { clients: [] }, chat_messages: [{ user: { id: 200, name: 'Anna' } }] });
  assert.equal(tracker.playerName(ANNA), 'Anna');
});

test('a session saved with names by player id comes back with them', () => {
  const tracker = createPokerTracker();
  tracker.restore({ hands: [], players: [['200_OLD', 'Anna'], ['300', 'Boris'], ['400_X', null]], heroPrefix: '100' });
  assert.deepEqual([tracker.playerName(ANNA), tracker.playerName(BORIS), tracker.playerName('400_Y'), tracker.isHero(HERO)], ['Anna', 'Boris', null, true]);
});

test('follows who is at the table: listed, dealt in or seen acting, less those who left', () => {
  const tracker = createPokerTracker();
  seatPlayers(tracker);
  assert.deepEqual([ANNA, BORIS, HERO].map(tracker.isSeated), [true, true, false]);
  // The deal seats everybody in it, the player too, and under whichever id they sit with now.
  startHand(tracker);
  assert.equal(tracker.isSeated(HERO), true);
  assert.equal(tracker.isSeated('200_ANOTHER_SITTING'), true);

  received(tracker, { name: 'table_user_left', client: BORIS });
  assert.deepEqual([ANNA, BORIS].map(tracker.isSeated), [true, false]);
  // Somebody seen acting is at the table, even when the table never listed them.
  received(tracker, { name: 'game_start_move', id: '400_DDDD', cash: 5000, T: 1 });
  assert.equal(tracker.isSeated('400_DDDD'), true);

  // Sitting down at another table replaces the list.
  received(tracker, { name: 'room_table_entered', table: { clients: [{ id: BORIS, user: { name: 'Boris' } }] } });
  assert.deepEqual([ANNA, BORIS, '400_DDDD'].map(tracker.isSeated), [false, true, false]);
});

test('a saved session counts the players of its last hand as at the table', () => {
  const tracker = createPokerTracker();
  tracker.restore({ hands: [{ playerIds: [ANNA, HERO] }, { playerIds: [HERO, BORIS] }], players: [], heroPrefix: '100' });
  assert.deepEqual([ANNA, BORIS, HERO].map(tracker.isSeated), [false, true, true]);
});
