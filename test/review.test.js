import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createGtopenClient, ReviewServerError } from '../panel/poker/review/gtopen-client.js';
import { createHandReviewer, handAwaitingReview, summariseReviews } from '../panel/poker/review/review.js';
import { createPokerTracker } from '../panel/poker/tracker.js';

const HERO = '100_AAAA';
const ANNA = '200_BBBB';
const CLASSES = 169;

const received = (tracker, message) => tracker.apply(message, { direction: 'received', at: 1000 });
const move = (id, type, cash, extra = {}) => ({ name: 'game_move_finished', id, type, cash, ...extra });

/** Heads-up: Hero is the small blind and raises to 2.5 bb, Anna folds the big blind. */
function playHand(tracker, { finish = true, dealtIn = true } = {}) {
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
  received(tracker, move(HERO, 8, 97500, { add_coins: 2000, total_coins: 2500 }));
  if (!finish) return;
  received(tracker, move(ANNA, 1, 99000));
  received(tracker, { name: 'game_end', all_folded: 1, wins: [{ each_value: 3500, winners: [{ id: HERO, cash: 101000 }] }] });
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
};
const VALUES = { '': { evs: perClass([0, 0.3, 0.2]) } };

function fakeClient({ game = SOLVED_GAME, gameError = null } = {}) {
  const calls = [];
  return {
    calls,
    game: async () => {
      if (gameError) throw gameError;
      return game;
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
      position: 'SB',
      played: 'Raise 2.5',
      solverMix: [
        { label: 'Fold', kind: 'fold', share: 0.1 },
        { label: 'Limp 1', kind: 'call', share: 0.89 },
        { label: 'Raise 2.5', kind: 'raise', share: 0.01 },
      ],
      best: 'Limp 1',
      cost: 0.1,
      isCounted: true,
      isRare: false,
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
  assert.deepEqual(requests, [
    ['GET', 'http://127.0.0.1:3737/api/preflop/session', null],
    ['POST', 'http://127.0.0.1:3737/api/preflop/node', '{"path":[2,0]}'],
    ['POST', 'http://127.0.0.1:3737/api/preflop/action-evs', '{"path":[]}'],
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
