import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createGtopenClient, ReviewServerError } from '../panel/poker/review/gtopen-client.js';
import { closestGame, createGameLibrary, effectiveStack, KEPT_GAME } from '../panel/poker/review/game-library.js';
import { createHandReviewer, handAwaitingReview, summariseReviews } from '../panel/poker/review/review.js';
import { createPokerTracker } from '../panel/poker/tracker.js';

const HERO = '100_AAAA';
const ANNA = '200_BBBB';
const CLASSES = 169;

const received = (tracker, message) => tracker.apply(message, { direction: 'received', at: 1000 });
const move = (id, type, cash, extra = {}) => ({ name: 'game_move_finished', id, type, cash, ...extra });

/** Heads-up: Hero is the small blind and raises (to 2.5 bb unless told otherwise), Anna folds the big blind. */
function playHand(tracker, { finish = true, dealtIn = true, raiseTo = 2500 } = {}) {
  received(tracker, { client: { id: HERO, user: {} } });
  received(tracker, {
    name: 'game_started',
    match_id: `M-${tracker.getHands().length + 1}`,
    players: [HERO, ANNA],
    my_cards: dealtIn ? [51, 37] : undefined,
    cash: 100000,
    sb_value: 500,
  });
  received(tracker, move(HERO, 8, 99500, { add_coins: 500, total_coins: 500, blind: 1 }));
  received(tracker, move(ANNA, 8, 99000, { add_coins: 1000, total_coins: 1000, blind: 1 }));
  received(tracker, move(HERO, 8, 100000 - raiseTo, { add_coins: raiseTo - 500, total_coins: raiseTo }));
  if (!finish) return;
  received(tracker, move(ANNA, 1, 99000));
  received(tracker, { name: 'game_end', all_folded: 1, wins: [{ each_value: 3500, winners: [{ id: HERO, cash: 101000 }] }] });
}

/** Heads-up: Hero raises, Anna calls. On the flop Anna checks, Hero bets 1.65 bb and Anna folds. */
function playFlopHand(tracker, { raiseTo = 2500 } = {}) {
  const behind = 100000 - raiseTo;
  playHand(tracker, { finish: false, raiseTo });
  received(tracker, move(ANNA, 4, behind, { add_coins: raiseTo - 1000, total_coins: raiseTo }));
  received(tracker, { name: 'game_round_finished', round: 1, pot_info: [{ id: 0, cash: raiseTo * 2 }] });
  received(tracker, { name: 'game_round_started', round: 2, table_cards: [10, 20, 30] });
  received(tracker, move(ANNA, 2, behind));
  received(tracker, move(HERO, 8, behind - 1650, { add_coins: 1650, total_coins: 1650 }));
  received(tracker, move(ANNA, 1, behind));
  received(tracker, { name: 'game_end', all_folded: 1, wins: [{ each_value: raiseTo * 2 + 1650, winners: [{ id: HERO, cash: 100000 + raiseTo }] }] });
}

const perClass = (values) => values.flatMap((value) => new Array(CLASSES).fill(value));
const ACTIONS = [
  { label: 'Fold', kind: 'fold', to: 0, freq: 0.1 },
  { label: 'Limp 1', kind: 'call', to: 1, freq: 0.6 },
  { label: 'Raise 2.5', kind: 'raise', to: 2.5, freq: 0.3 },
];
const actionNode = (actor, position, strategy) => ({
  kind: 'action',
  actor,
  actor_pos: position,
  pot: 1.5,
  actions: ACTIONS,
  strategy: perClass(strategy),
  reach: new Array(CLASSES).fill(1),
  branch_probability: 1,
  strategy_note: null,
});
const SOLVED_GAME = { state: 'stopped', iteration: 400, config: { positions: ['SB', 'BB'], ante: 0, posts: [0.5, 1], stack: 100 } };
const NODES = {
  // The solve raises these cards 1% of the time, so the raise is outside its mix.
  '': actionNode(0, 'SB', [0.1, 0.89, 0.01]),
  2: actionNode(1, 'BB', [0.6, 0.3, 0.1]),
  '2,0': { kind: 'terminal', live: [true, false] },
  // Anna calls the raise: a flop with two players, which GTOpen can hand on to a flop solve.
  '2,1': { kind: 'flop', live: [true, true], exportable: true, reaches_all: [new Array(CLASSES).fill(1), new Array(CLASSES).fill(1)] },
};
const VALUES = { '': { evs: perClass([0, 0.3, 0.2]) } };
const FLOP_SETUP = { range_oop: 'AA,KK,AKs', range_ip: 'AKo,QQ,JJ', pot_bb: 5, eff_stack_bb: 97.5, rake_pct: 0, rake_cap: 0 };
/** GTOpen's answer for the flop of `playFlopHand`: the solve mostly checks these cards back. */
const FLOP_ANSWER = {
  ok: true,
  exploit_pct: 0.9,
  decisions: [
    {
      street: 0,
      actions: [{ label: 'Check', kind: 'check', amount: 0 }, { label: 'Bet 1.65', kind: 'bet', amount: 1.65 }],
      freqs: [0.4, 0.6],
      mine: [0.98, 0.02],
      held: 1,
      chosen: 1,
      evs: [3, 2.5],
      loss: 0.5,
      aside: false,
    },
  ],
  cut: null,
};

function fakeClient({ game = SOLVED_GAME, gameError = null, flopAnswer = FLOP_ANSWER, startError = null, saved = {} } = {}) {
  const calls = [];
  let flopJobs = [];
  // Saved preflop games by name, newest first, as GTOpen lists them.
  const savedGames = new Map(Object.entries(saved));
  let openGame = game;
  return {
    calls,
    savedGames: async () => [...savedGames.keys()],
    saveOpenGame: async (name) => {
      calls.push(`save ${name}`);
      savedGames.set(name, openGame);
    },
    openSavedGame: async (name) => {
      calls.push(`open ${name}`);
      openGame = savedGames.get(name);
      return openGame;
    },
    flopJobs: () => flopJobs,
    stopFlopCheck: async () => {
      calls.push('stop');
      // A stopped check answers for none of the flops it had not reached.
      flopJobs = [];
    },
    flopSetup: async (path) => {
      calls.push(`setup ${path.join(',')}`);
      return FLOP_SETUP;
    },
    dropFlopChecks: async (name) => {
      calls.push(`drop ${name}`);
    },
    startFlopCheck: async (name, jobs, limits) => {
      calls.push(`start ${name} to ${limits.target}% in ${limits.max_iterations} rounds`);
      if (startError) throw startError;
      flopJobs = jobs;
    },
    flopCheckStatus: async () => ({ running: false, name: 'WS Inspector review', done: flopJobs.length, total: flopJobs.length, error: '' }),
    flopCheckResults: async () => ({ results: Object.fromEntries(flopJobs.map((job) => [job.id, flopAnswer])) }),
    game: async () => {
      if (gameError) throw gameError;
      return openGame;
    },
    node: async (path) => {
      calls.push(`node ${path.join(',')}`);
      return NODES[path.join(',')];
    },
    actionEvs: async (path) => {
      calls.push(`evs ${path.join(',')}`);
      return VALUES[path.join(',')] ?? null;
    },
  };
}

async function reviewed(client, tracker) {
  const reviewer = createHandReviewer(client);
  const count = await reviewer.reviewAll(tracker.getHands(), tracker.isHero);
  return { reviewer, count };
}

test('reviews the player’s preflop decision in a finished hand', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  const { reviewer, count } = await reviewed(fakeClient(), tracker);
  const review = reviewer.get(tracker.getHands()[0]);

  assert.equal(count, 1);
  assert.equal(review.status, 'reviewed');
  assert.equal(review.handClass, 'AKo');
  assert.equal(review.stoppedBecause, null);
  assert.equal(review.decisions.length, 1);
  const [decision] = review.decisions;
  assert.deepEqual(
    { ...decision, cost: Math.round(decision.cost * 100) / 100 },
    {
      street: 'Preflop',
      position: 'SB',
      played: 'Raise 2.5',
      playedKind: 'raise',
      spot: 'Fold / Limp 1 / Raise 2.5',
      solverMix: [
        { label: 'Fold', kind: 'fold', share: 0.1 },
        { label: 'Limp 1', kind: 'call', share: 0.89 },
        { label: 'Raise 2.5', kind: 'raise', share: 0.01 },
      ],
      best: 'Limp 1',
      cost: 0.1,
      isCounted: true,
      isRare: false,
      mistake: { key: 'pre:raise:call', text: 'raising before the flop where the solve calls' },
    },
  );
  assert.equal(Math.round(review.cost * 100) / 100, 0.1);
});

test('a hand in progress is never sent for review', async () => {
  const tracker = createPokerTracker();
  playHand(tracker, { finish: false });
  const client = fakeClient();
  const { reviewer, count } = await reviewed(client, tracker);
  assert.equal(count, 0);
  assert.deepEqual(client.calls, []);
  assert.equal(reviewer.get(tracker.getHands()[0]), undefined);
});

test('a hand the player only watched is left out', async () => {
  const tracker = createPokerTracker();
  playHand(tracker, { dealtIn: false });
  const client = fakeClient();
  const { reviewer, count } = await reviewed(client, tracker);
  assert.equal(count, 0);
  assert.equal(reviewer.get(tracker.getHands()[0]), undefined);
  assert.deepEqual(client.calls, []);
});

test('a hand that cannot be written as hand history is skipped with the reason', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  const notMe = () => false;
  const reviewer = createHandReviewer(fakeClient());
  await reviewer.reviewAll(tracker.getHands(), notMe);
  assert.deepEqual(reviewer.get(tracker.getHands()[0]), { status: 'skipped', reason: 'your seat could not be identified' });
});

test('a reviewed hand is not asked about again, and shared decision points are asked once', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  playHand(tracker);
  const client = fakeClient();
  const reviewer = createHandReviewer(client);
  assert.equal(await reviewer.reviewAll(tracker.getHands(), tracker.isHero), 2);
  assert.deepEqual(client.calls, ['node ', 'evs ', 'node 2', 'node 2,0']);
  assert.equal(await reviewer.reviewAll(tracker.getHands(), tracker.isHero), 0);
  assert.equal(client.calls.length, 4);
});

test('reports progress after each hand', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  playHand(tracker);
  const seen = [];
  await createHandReviewer(fakeClient()).reviewAll(tracker.getHands(), tracker.isHero, (done, total, hand) => seen.push([done, total, hand.number]));
  assert.deepEqual(seen, [[1, 2, 1], [2, 2, 2]]);
});

test('says why it cannot review when GTOpen has no usable game', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  const review = (client) => createHandReviewer(client).reviewAll(tracker.getHands(), tracker.isHero);

  await assert.rejects(review(fakeClient({ gameError: new ReviewServerError('no preflop game built yet', 400) })), /No game is open/);
  await assert.rejects(review(fakeClient({ game: { ...SOLVED_GAME, state: 'running' } })), /still solving/);
  await assert.rejects(review(fakeClient({ game: { ...SOLVED_GAME, iteration: 0 } })), /not solved yet/);
  await assert.rejects(review(fakeClient({ gameError: new ReviewServerError('GTOpen is not reachable at http://127.0.0.1:3737', 0) })), /not reachable/);
});

test('a hand that does not fit the solved game says where the check stopped', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  const oneSeat = { ...SOLVED_GAME, config: { ...SOLVED_GAME.config, positions: [] } };
  const { reviewer } = await reviewed(fakeClient({ game: oneSeat }), tracker);
  const review = reviewer.get(tracker.getHands()[0]);
  assert.deepEqual([review.status, review.decisions.length, review.stoppedBecause], ['reviewed', 0, 'no game is open in the Preflop Lab']);
});

test('summariseReviews totals the cost and names the costliest hand', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  playHand(tracker, { dealtIn: false });
  const { reviewer } = await reviewed(fakeClient(), tracker);
  const summary = summariseReviews(tracker.getHands(), reviewer.get);
  assert.equal(summary.reviewed, 1);
  assert.equal(Math.round(summary.cost * 100) / 100, 0.1);
  assert.equal(summary.costliest.hand, tracker.getHands()[0]);
  assert.deepEqual(summariseReviews([], reviewer.get), { reviewed: 0, cost: 0, costliest: null });
});

test('handAwaitingReview picks a hand only once it has ended, and not again after its review', async () => {
  const tracker = createPokerTracker();
  const reviewer = createHandReviewer(fakeClient());
  const awaiting = () => handAwaitingReview(tracker.getHands(), reviewer.get);

  assert.equal(awaiting(), null);
  playHand(tracker, { finish: false });
  assert.equal(awaiting(), null);
  received(tracker, move(ANNA, 1, 99000));
  assert.equal(awaiting(), null);
  received(tracker, { name: 'game_end', all_folded: 1, wins: [{ each_value: 3500, winners: [{ id: HERO, cash: 101000 }] }] });
  assert.equal(awaiting(), tracker.getHands()[0]);

  await reviewer.reviewAll(tracker.getHands(), tracker.isHero);
  assert.equal(awaiting(), null);
});

test('handAwaitingReview still picks the hand that ended when the next one has begun', () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  playHand(tracker, { finish: false });
  const [ended, running] = tracker.getHands();
  assert.equal(running.finished, false);
  assert.equal(handAwaitingReview(tracker.getHands(), () => undefined), ended);
});

test('handAwaitingReview leaves out a hand the player only watched', () => {
  const tracker = createPokerTracker();
  playHand(tracker, { dealtIn: false });
  assert.equal(handAwaitingReview(tracker.getHands(), () => undefined), null);
});

const noWait = async () => {};

test('with the flop included, a hand that saw one waits for GTOpen and then gets its later decisions', async () => {
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  const [hand] = tracker.getHands();
  const client = fakeClient();
  const reviewer = createHandReviewer(client);

  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });
  assert.equal(reviewer.get(hand).postflop.status, 'queued');
  assert.equal(reviewer.hasQueuedFlops(tracker.getHands()), true);
  assert.equal(reviewer.get(hand).decisions.length, 1);

  const reviewedHands = [];
  const answered = await reviewer.reviewFlops(tracker.getHands(), { wait: noWait, onReviewed: (reviewedHand) => reviewedHands.push(reviewedHand) });
  const review = reviewer.get(hand);
  assert.equal(answered, 1);
  assert.deepEqual(reviewedHands, [hand]);
  assert.equal(reviewer.hasQueuedFlops(tracker.getHands()), false);
  assert.deepEqual(review.postflop, {
    status: 'reviewed',
    decisions: [
      {
        street: 'Flop',
        position: 'SB',
        played: 'Bet 1.65',
        playedKind: 'bet',
        spot: 'Check / Bet 1.65',
        solverMix: [
          { label: 'Check', kind: 'check', share: 0.98 },
          { label: 'Bet 1.65', kind: 'bet', share: 0.02 },
        ],
        best: 'Check',
        cost: 0.5,
        isCounted: true,
        isRare: false,
        mistake: { key: '0:bet:check', text: 'betting on the flop where the solve checks' },
      },
    ],
    stoppedBecause: null,
    accuracy: 0.9,
  });
  // The hand's cost now counts the flop too: 0.1 bb before it and 0.5 bb on it.
  assert.equal(Math.round(review.cost * 100) / 100, 0.6);
});

test('the flop job tells GTOpen the board, the two ranges, the pot and the hand’s own steps', async () => {
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  const client = fakeClient();
  const reviewer = createHandReviewer(client);
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });
  await reviewer.reviewFlops(tracker.getHands(), { wait: noWait });

  const [job] = client.flopJobs();
  assert.deepEqual(Object.keys(job).sort(), ['combo', 'hero', 'id', 'spot', 'steps']);
  assert.equal(job.spot.board, 'Qs9c6d');
  assert.equal(job.spot.starting_pot, 5);
  assert.equal(job.spot.effective_stack, 97.5);
  assert.deepEqual(job.spot.positions, ['BB', 'SB']);
  assert.equal(job.hero, 1);
  assert.deepEqual(job.steps, [
    { kind: 'action', who: 0, action: 'check' },
    { kind: 'action', who: 1, action: 'bet', to: 1.65 },
  ]);
  assert.deepEqual(client.calls.filter((call) => /^(setup|drop|start)/.test(call)), [
    'setup 2,1',
    'drop WS Inspector review',
    'start WS Inspector review to 1% in 100 rounds',
  ]);
});

test('without the flop included, nothing after the flop is asked', async () => {
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  const client = fakeClient();
  const { reviewer } = await reviewed(client, tracker);
  assert.equal(reviewer.get(tracker.getHands()[0]).postflop, null);
  assert.equal(reviewer.hasQueuedFlops(tracker.getHands()), false);
  assert.equal(await reviewer.reviewFlops(tracker.getHands(), { wait: noWait }), 0);
  assert.deepEqual(client.calls.filter((call) => /^(setup|drop|start)/.test(call)), []);
});

test('a hand that ended before the flop has nothing to wait for', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  const reviewer = createHandReviewer(fakeClient());
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });
  assert.equal(reviewer.get(tracker.getHands()[0]).postflop, null);
});

test('a flop GTOpen cannot solve says why, and one it stops short on says where', async () => {
  const flopReviewOf = async (flopAnswer) => {
    const tracker = createPokerTracker();
    playFlopHand(tracker);
    const reviewer = createHandReviewer(fakeClient({ flopAnswer }));
    await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });
    await reviewer.reviewFlops(tracker.getHands(), { wait: noWait });
    return reviewer.get(tracker.getHands()[0]).postflop;
  };

  assert.deepEqual(await flopReviewOf({ ok: false, error: 'the tree needs more memory than this PC has' }), {
    status: 'failed',
    reason: 'the tree needs more memory than this PC has',
  });
  const cutShort = await flopReviewOf({ ...FLOP_ANSWER, decisions: [], cut: { street: 0, who: 'other', action: 'Bet 4', freq: 0.02 } });
  assert.equal(cutShort.stoppedBecause, 'the other player’s bet 4 on the flop is one the solve makes 2% of the time, so nothing after it is solved');
});

test('when GTOpen will not start the flop check, the hands keep waiting', async () => {
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  const reviewer = createHandReviewer(fakeClient({ startError: new ReviewServerError('Hands are being checked already.', 409) }));
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });
  await assert.rejects(reviewer.reviewFlops(tracker.getHands(), { wait: noWait }), /being checked already/);
  assert.equal(reviewer.hasQueuedFlops(tracker.getHands()), true);
});

test('stopping gives up on the hands that waited, and a check that ends with no answer changes nothing', async () => {
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  const [hand] = tracker.getHands();
  const client = fakeClient();
  const reviewer = createHandReviewer(client);
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });

  // The stop arrives while GTOpen is still solving: the first status poll happens after it.
  const stopDuringWait = async () => {
    assert.deepEqual(await reviewer.stopFlops(tracker.getHands()), [hand]);
  };
  assert.equal(await reviewer.reviewFlops(tracker.getHands(), { wait: stopDuringWait }), 0);
  assert.equal(client.calls.at(-1), 'stop');
  assert.deepEqual(reviewer.get(hand).postflop, { status: 'skipped', reason: 'the flop solve was stopped' });
  assert.equal(reviewer.hasQueuedFlops(tracker.getHands()), false);
  // The preflop part of the review stays.
  assert.equal(reviewer.get(hand).decisions.length, 1);
});

test('a flop whose pot is under the limit is held back until it is asked for', async () => {
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  const [hand] = tracker.getHands();
  const client = fakeClient();
  const reviewer = createHandReviewer(client);
  // The pot at the flop is 5 bb.
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true, minFlopPot: 6 });

  assert.equal(reviewer.get(hand).postflop.status, 'held');
  assert.equal(reviewer.countHeldFlops(tracker.getHands()), 1);
  assert.equal(reviewer.hasQueuedFlops(tracker.getHands()), false);
  assert.equal(await reviewer.reviewFlops(tracker.getHands(), { wait: noWait }), 0);

  assert.deepEqual(reviewer.releaseHeldFlops(tracker.getHands()), [hand]);
  assert.equal(reviewer.countHeldFlops(tracker.getHands()), 0);
  assert.equal(await reviewer.reviewFlops(tracker.getHands(), { wait: noWait }), 1);
  assert.equal(reviewer.get(hand).postflop.status, 'reviewed');
});

test('a flop at the limit is queued, and the biggest pot is sent to GTOpen first', async () => {
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  playFlopHand(tracker, { raiseTo: 4000 });
  const client = fakeClient();
  const reviewer = createHandReviewer(client);
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true, minFlopPot: 5 });
  await reviewer.reviewFlops(tracker.getHands(), { wait: noWait });
  assert.deepEqual(client.flopJobs().map((job) => job.spot.starting_pot), [8, 5]);
});

const gameAt = (stack, positions = ['SB', 'BB']) => ({ state: 'stopped', iteration: 400, config: { ...SOLVED_GAME.config, positions, stack } });
const seatsOf = (...stacks) => ({ hero: 0, seats: stacks.map((stack) => ({ stack })) });

test('the stack in play is the player’s own, or the largest other one when that is smaller', () => {
  assert.equal(effectiveStack(seatsOf(300, 100, 80)), 100);
  assert.equal(effectiveStack(seatsOf(60, 100, 250)), 60);
  assert.equal(effectiveStack(seatsOf(120, 120)), 120);
});

test('closestGame goes by the ratio of the stacks and leaves out games with too few seats', () => {
  const games = [100, 200, 300].map((stack) => ({ name: `${stack} bb`, ...gameAt(stack) }));
  const nameFor = (stack, players = 2) => closestGame(games, stack, players)?.name ?? null;
  assert.equal(nameFor(95), '100 bb');
  // 150 is a ratio of 1.5 from 100 and 1.33 from 200.
  assert.equal(nameFor(150), '200 bb');
  assert.equal(nameFor(900), '300 bb');
  assert.equal(nameFor(100, 3), null);
  const sixSeats = { name: 'six seats', ...gameAt(40, ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB']) };
  assert.equal(closestGame([...games, sixSeats], 100, 3).name, 'six seats');
});

test('the library keeps the open game before it opens a saved one, and opens each saved game once', async () => {
  const client = fakeClient({ saved: { Deep: gameAt(300), Unsolved: { ...gameAt(50), iteration: 0 } } });
  const library = createGameLibrary(client);

  const games = await library.read(await client.game());
  assert.deepEqual(games.map((game) => [game.name, game.config.stack]), [[KEPT_GAME, 100], ['Deep', 300]]);
  assert.deepEqual(client.calls, [`save ${KEPT_GAME}`, 'open Deep', 'open Unsolved']);

  // The last saved game read is the one open now, so going back to the first means opening it.
  await library.use(games[0]);
  await library.use(games[0]);
  assert.deepEqual(client.calls.slice(3), [`open ${KEPT_GAME}`]);

  // Nothing changed in GTOpen since: a second read saves and opens nothing.
  await library.read(await client.game());
  assert.equal(client.calls.length, 4);
});

test('with stack depth matched, a hand is checked in the closest solved game and says which', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  const [hand] = tracker.getHands();
  // Both players sit with 100 bb, and the game open in GTOpen is solved at 300 bb.
  const client = fakeClient({ game: gameAt(300), saved: { 'NL 100': gameAt(100) } });
  const reviewer = createHandReviewer(client);
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { matchDepth: true });

  const review = reviewer.get(hand);
  assert.deepEqual(review.game, { name: 'NL 100', stack: 100 });
  assert.deepEqual(review.notes, []);
  assert.deepEqual(client.calls.filter((call) => /^(save|open)/.test(call)), [`save ${KEPT_GAME}`, 'open NL 100']);
});

test('without stack depth matched, the open game is used, nothing is saved or opened, and the gap is noted', async () => {
  const tracker = createPokerTracker();
  playHand(tracker);
  const client = fakeClient({ game: gameAt(300), saved: { 'NL 100': gameAt(100) } });
  const { reviewer } = await reviewed(client, tracker);
  const review = reviewer.get(tracker.getHands()[0]);
  assert.equal(review.game, null);
  assert.deepEqual(review.notes, ['you had 100 bb, the game is solved at 300 bb']);
  assert.deepEqual(client.calls.filter((call) => /^(save|open)/.test(call)), []);
});

const jsonResponse = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => String(body) });

test('the client calls GTOpen’s preflop endpoints on the local address', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push([options.method, url, options.body ?? null]);
    return jsonResponse({ config: { positions: ['SB', 'BB'] } });
  };
  const client = createGtopenClient({ fetchImpl });
  await client.game();
  await client.node([2, 0]);
  await client.actionEvs([]);
  await client.flopSetup([2, 1]);
  await client.startFlopCheck('Session', [{ id: 'a' }], { target: 1, max_iterations: 150 });
  await client.flopCheckStatus();
  await client.flopCheckResults('Session');
  await client.dropFlopChecks('Session');
  await client.stopFlopCheck();
  await client.savedGames();
  await client.saveOpenGame('Kept');
  await client.openSavedGame('Kept');
  assert.deepEqual(requests, [
    ['GET', 'http://127.0.0.1:3737/api/preflop/session', null],
    ['POST', 'http://127.0.0.1:3737/api/preflop/node', '{"path":[2,0]}'],
    ['POST', 'http://127.0.0.1:3737/api/preflop/action-evs', '{"path":[]}'],
    ['POST', 'http://127.0.0.1:3737/api/preflop/export', '{"path":[2,1]}'],
    ['POST', 'http://127.0.0.1:3737/api/hands/run', '{"name":"Session","jobs":[{"id":"a"}],"target":1,"max_iterations":150}'],
    ['GET', 'http://127.0.0.1:3737/api/hands/status', null],
    ['POST', 'http://127.0.0.1:3737/api/hands/get', '{"name":"Session","results_only":true}'],
    ['POST', 'http://127.0.0.1:3737/api/hands/delete', '{"name":"Session"}'],
    ['POST', 'http://127.0.0.1:3737/api/hands/stop', null],
    ['GET', 'http://127.0.0.1:3737/api/preflop/saves', null],
    ['POST', 'http://127.0.0.1:3737/api/preflop/save', '{"name":"Kept"}'],
    ['POST', 'http://127.0.0.1:3737/api/preflop/load', '{"name":"Kept"}'],
  ]);
});

test('the client turns failures into errors with a status and a short reason', async () => {
  const failing = (fetchImpl) => createGtopenClient({ fetchImpl }).game();
  const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });

  await assert.rejects(failing(async () => { throw new TypeError('fetch failed'); }), { status: 0, message: 'GTOpen is not reachable at http://127.0.0.1:3737' });
  await assert.rejects(failing(async () => { throw timeout; }), { status: 0, message: 'GTOpen did not answer in time at http://127.0.0.1:3737' });
  await assert.rejects(failing(async () => jsonResponse('no preflop game built yet\nmore', 400)), { status: 400, message: 'no preflop game built yet' });
  await assert.rejects(failing(async () => jsonResponse('', 500)), { status: 500, message: 'GTOpen answered with status 500' });
});

test('a GTOpen address is reduced to an http host and port, and anything else is refused', async () => {
  const { normaliseAddress, permissionFor } = await import('../panel/poker/review/gtopen-address.js');
  assert.equal(normaliseAddress('192.168.1.20'), 'http://192.168.1.20:3737');
  assert.equal(normaliseAddress(' http://gaming-pc:4000/ '), 'http://gaming-pc:4000');
  assert.equal(normaliseAddress('HTTP://Gaming-PC'), 'http://gaming-pc:3737');
  assert.equal(normaliseAddress('127.0.0.1:3737'), 'http://127.0.0.1:3737');
  for (const refused of ['', '   ', 'https://gaming-pc', 'ftp://gaming-pc', 'javascript:alert(1)', 'http://user:pass@gaming-pc', 'http://gaming-pc/api', 'http://gaming-pc/?x=1', 'http://gaming-pc/#x', 'http://']) {
    assert.equal(normaliseAddress(refused), null, refused);
  }
  assert.equal(permissionFor('http://192.168.1.20:3737'), 'http://192.168.1.20/*');
});

test('the client calls the address it is given', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return jsonResponse({ config: { positions: [] } });
  };
  await createGtopenClient({ baseUrl: 'http://192.168.1.20:3737', fetchImpl }).game();
  assert.deepEqual(urls, ['http://192.168.1.20:3737/api/preflop/session']);
});

test('a session is kept as plain data and comes back with its hands, players and reviews', async () => {
  const { buildSession, describeSession, restoreSession } = await import('../panel/poker/sessions/session.js');
  const tracker = createPokerTracker();
  const reviewer = createHandReviewer(fakeClient());
  assert.equal(buildSession(tracker, reviewer), null);

  playHand(tracker);
  playFlopHand(tracker);
  playHand(tracker, { finish: false });
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });

  const session = buildSession(tracker, reviewer, 5000);
  // What is stored has to survive being copied as plain data.
  const stored = structuredClone(session);
  assert.equal(stored.id, '1000-M-1');
  assert.deepEqual(stored.summary, { hands: 2, handsPlayed: 2, net: 3500, bigBlind: 1000, reviewed: 2, cost: stored.summary.cost });
  // The hand still being played is left out, and a flop that was waiting is no longer waiting.
  assert.equal(stored.table.hands.length, 2);
  assert.deepEqual(stored.reviews[1].postflop, { status: 'skipped', reason: 'its flop was not solved in that session' });
  assert.match(describeSession(stored), / · 2 hands · \+3,500$/);

  const laterTracker = createPokerTracker();
  const laterReviewer = createHandReviewer(fakeClient());
  restoreSession(stored, laterTracker, laterReviewer);
  const [first, second] = laterTracker.getHands();
  assert.equal(laterTracker.isHero(HERO), true);
  assert.deepEqual(laterTracker.resultOf(first), { status: 'won', net: 1000 });
  assert.equal(laterReviewer.get(first).handClass, 'AKo');
  assert.equal(laterReviewer.get(second).postflop.status, 'skipped');
  // Saving the same hands again gives the same id, so it replaces the earlier copy.
  assert.equal(buildSession(laterTracker, laterReviewer).id, stored.id);
});

test('leaks add up the same mistake from the same seat, costliest first, with the hands it happened in', async () => {
  const { findLeaks } = await import('../panel/poker/review/leaks.js');
  const tracker = createPokerTracker();
  playHand(tracker);
  playFlopHand(tracker);
  playHand(tracker, { dealtIn: false });
  const reviewer = createHandReviewer(fakeClient());
  assert.deepEqual(findLeaks(tracker.getHands(), reviewer.get), []);

  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });
  await reviewer.reviewFlops(tracker.getHands(), { wait: noWait });
  const [first, second] = tracker.getHands();
  const leaks = findLeaks(tracker.getHands(), reviewer.get).map((leak) => ({ ...leak, cost: Math.round(leak.cost * 100) / 100 }));
  assert.deepEqual(leaks, [
    { key: 'SB|0:bet:check', position: 'SB', text: 'betting on the flop where the solve checks', times: 1, cost: 0.5, hands: [second] },
    { key: 'SB|pre:raise:call', position: 'SB', text: 'raising before the flop where the solve calls', times: 2, cost: 0.2, hands: [first, second] },
  ]);
});

test('the trend puts sessions oldest first and says whether a leak is getting better', async () => {
  const { leakTrend, sessionTrend } = await import('../panel/poker/sessions/trend.js');
  const leakReview = (cost) => ({ status: 'reviewed', decisions: [{ position: 'BB', isCounted: true, cost, mistake: { key: 'pre:fold:call', text: 'folding before the flop where the solve calls' } }], postflop: null });
  const cleanReview = { status: 'reviewed', decisions: [], postflop: null };
  const session = (startedAt, reviews, net = 0) => ({
    id: String(startedAt),
    startedAt,
    summary: { hands: reviews.length, handsPlayed: reviews.length, net, bigBlind: 1000, reviewed: reviews.length, cost: reviews.reduce((total, review) => total + (review.decisions[0]?.cost ?? 0), 0) },
    table: { hands: reviews.map((_, index) => ({ number: index + 1 })) },
    reviews,
  });
  // Newest first, as the store lists them.
  const sessions = [
    session(3000, [leakReview(0.2), cleanReview, cleanReview, cleanReview]),
    session(2000, [leakReview(1), leakReview(1)], -2500),
    session(1000, [leakReview(1), cleanReview], 4000),
  ];

  assert.deepEqual(sessionTrend(sessions).map(({ startedAt, netBb, costPer100 }) => [startedAt, netBb, costPer100]), [
    [1000, 4, 50],
    [2000, -2.5, 100],
    [3000, 0, 5],
  ]);
  // 3 bb over the 4 earlier hands is 75 per 100; 0.2 bb over the newest 4 is 5.
  assert.deepEqual(leakTrend(sessions), [
    { key: 'BB|pre:fold:call', position: 'BB', text: 'folding before the flop where the solve calls', before: 75, now: 5, direction: 'better' },
  ]);
  assert.deepEqual(leakTrend(sessions.slice(2)), []);
});

test('the preflop chart counts what was played with each starting hand in a spot', async () => {
  const { chartFor, HAND_GRID, preflopSpots } = await import('../panel/poker/review/range-chart.js');
  assert.deepEqual([HAND_GRID[0][0], HAND_GRID[0][1], HAND_GRID[1][0], HAND_GRID[12][12]], ['AA', 'AKs', 'AKo', '22']);
  assert.equal(new Set(HAND_GRID.flat()).size, 169);

  const tracker = createPokerTracker();
  playHand(tracker);
  playHand(tracker);
  const reviewer = createHandReviewer(fakeClient());
  assert.deepEqual(preflopSpots(tracker.getHands(), reviewer.get), []);
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero);

  const spots = preflopSpots(tracker.getHands(), reviewer.get);
  assert.deepEqual(spots, [{ key: 'SB|Fold / Limp 1 / Raise 2.5', position: 'SB', choices: 'Fold / Limp 1 / Raise 2.5', times: 2 }]);
  const cells = chartFor(tracker.getHands(), reviewer.get, spots[0].key);
  assert.deepEqual([...cells.keys()], ['AKo']);
  const cell = cells.get('AKo');
  assert.deepEqual([cell.times, cell.played, cell.mostPlayed, cell.mistakes, Math.round(cell.cost * 100) / 100], [2, { fold: 0, call: 0, raise: 2 }, 'raise', 2, 0.2]);
  assert.equal(cell.solverMix.length, 3);
  assert.equal(chartFor(tracker.getHands(), reviewer.get, 'BB|nothing').size, 0);
});

test('a replay walks a hand step by step and puts the review on the player’s own actions', async () => {
  const { replaySteps } = await import('../panel/poker/replay.js');
  const tracker = createPokerTracker();
  playFlopHand(tracker);
  const [hand] = tracker.getHands();
  const decisions = [{ street: 'Preflop', isCounted: false }, { street: 'Flop', isCounted: true }];
  const steps = replaySteps(hand, tracker.isHero, decisions);

  assert.deepEqual(steps.map((step) => `${step.street} ${step.action ? `${step.action.kind} ${step.action.amount}` : 'deal'} pot ${step.pot}`), [
    'Preflop deal pot 0',
    'Preflop blind 500 pot 500',
    'Preflop blind 1000 pot 1500',
    'Preflop raise 2000 pot 3500',
    'Preflop call 1500 pot 5000',
    'Flop deal pot 5000',
    'Flop check 0 pot 5000',
    'Flop bet 1650 pot 6650',
    'Flop fold 0 pot 6650',
  ]);
  // The blind is no decision; the raise and the flop bet are, each with its own review.
  assert.deepEqual(steps.map((step) => step.decision?.street ?? null), [null, null, null, 'Preflop', null, null, null, 'Flop', null]);
  assert.deepEqual(steps.at(-1).players, [
    { playerId: HERO, stack: 95850, bet: 1650, hasFolded: false },
    { playerId: ANNA, stack: 97500, bet: 0, hasFolded: true },
  ]);
  assert.deepEqual([steps[5].board, steps[0].board, steps.at(-1).isEnd, steps[0].isEnd], [[10, 20, 30], [], true, false]);
  // Without a review the steps are the same, with no verdicts.
  assert.equal(replaySteps(hand, tracker.isHero).every((step) => step.decision === null), true);
});

test('practice asks the costly decisions again, costliest first, and grades an answer against the solve', async () => {
  const { gradeAnswer, practiceSpots } = await import('../panel/poker/practice.js');
  const tracker = createPokerTracker();
  playHand(tracker);
  playFlopHand(tracker);
  const reviewer = createHandReviewer(fakeClient());
  assert.deepEqual(practiceSpots(tracker.getHands(), tracker.isHero, reviewer.get), []);
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero, undefined, { includeFlop: true });
  await reviewer.reviewFlops(tracker.getHands(), { wait: noWait });

  const spots = practiceSpots(tracker.getHands(), tracker.isHero, reviewer.get);
  assert.deepEqual(spots.map((spot) => [spot.hand.number, spot.decision.street, spot.choices]), [
    [2, 'Flop', ['Check', 'Bet 1.65']],
    [1, 'Preflop', ['Fold', 'Limp 1', 'Raise 2.5']],
    [2, 'Preflop', ['Fold', 'Limp 1', 'Raise 2.5']],
  ]);
  // The table is shown as it was before the player acted: Anna has checked the flop.
  assert.deepEqual([spots[0].before.street, spots[0].before.action.kind, spots[0].before.pot], ['Flop', 'check', 5000]);
  assert.equal(spots[0].handClass, 'AKo');

  const preflop = spots[1].decision;
  assert.equal(gradeAnswer(preflop, 'Limp 1'), 'best');
  assert.equal(gradeAnswer(preflop, 'Fold'), 'fine');
  assert.equal(gradeAnswer(preflop, 'Raise 2.5'), 'off');
  assert.equal(gradeAnswer(preflop, 'Something else'), 'off');
});

test('the table profile and whether GTOpen’s game fits it', async () => {
  const { describeFit, tableProfile } = await import('../panel/poker/review/table-fit.js');
  const tracker = createPokerTracker();
  assert.equal(tableProfile(tracker.getHands(), tracker.isHero), null);
  playHand(tracker);
  playHand(tracker);
  playHand(tracker, { finish: false });
  // Two players with 100,000 chips each at blinds of 500 and 1,000.
  const table = tableProfile(tracker.getHands(), tracker.isHero);
  assert.deepEqual(table, { players: 2, stack: 100 });

  assert.equal(describeFit(table, null), 'Your table: 2 players, about 100 bb in play. In GTOpen’s Preflop Lab, solve a 2-seat game at about 100 bb to review against.');
  assert.match(describeFit(table, { seats: 2, stack: 100 }), /GTOpen’s game: 2 seats at 100 bb\. It fits\.$/);
  assert.match(describeFit(table, { seats: 6, stack: 120 }), /It fits in depth; a 2-seat game would fit the table better\.$/);
  assert.match(describeFit(table, { seats: 2, stack: 300 }), /The depth is far off: solve a 2-seat game at about 100 bb, or save one and tick Match stack depth\.$/);
  assert.match(describeFit({ players: 6, stack: 312 }, { seats: 2, stack: 300 }), /It has too few seats: solve a 6-seat game at about 310 bb\.$/);

  // After a review the reviewer knows which game was open.
  const reviewer = createHandReviewer(fakeClient());
  assert.equal(reviewer.getOpenGame(), null);
  await reviewer.reviewAll(tracker.getHands(), tracker.isHero);
  assert.deepEqual(reviewer.getOpenGame(), { seats: 2, stack: 100 });
});
