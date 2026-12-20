// Post-hand review: checks the player's decisions in finished hands against a
// local GTOpen. Before the flop it reads the game solved in the Preflop Lab; after
// the flop, when asked to, it has GTOpen solve that hand's flop (see postflop.js).
//
// Only hands that are over are ever reviewed. A hand in progress is skipped
// here on purpose: this is a study tool for after the hand, not advice during it.

import { className, gameNotes, walkPreflop } from '../../vendor/gtopen/hand_check.js';
import { readHand } from '../../vendor/gtopen/hand_history.js';
import { RARE_STEP } from '../../vendor/gtopen/preflop_reach.js';
import { toHandHistory } from '../hand-history.js';
import { decisionsOf, summariseDecision, totalCost } from './decision.js';
import { closestGame, createGameLibrary, effectiveStack } from './game-library.js';
import { FLOP_SESSION, flopPotOf, heldIfSmall, planFlopReview, readFlopResult, runFlopChecks } from './postflop.js';

const NO_GAME_STATUS = 400;

const MESSAGES = {
  noGame: 'No game is open in GTOpen’s Preflop Lab. Build and solve the game you play there first.',
  solving: 'GTOpen is still solving its preflop game. Review your hands when the solve has stopped.',
  unsolved: 'The game in GTOpen’s Preflop Lab is not solved yet. Solve it there first.',
};

/**
 * @typedef {import('./decision.js').ReviewedDecision} ReviewedDecision
 * @typedef {import('./postflop.js').FlopReview} FlopReview
 */

/**
 * `decisions` are the ones before the flop; `postflop` holds the later ones once GTOpen has solved the
 * hand's flop, and is null when the flop was not asked for or the player had no play on it. `cost` covers
 * every decision checked so far. `game` names the saved game the hand was checked in when stack depth was
 * matched, and is null when it was the game open in GTOpen.
 * @typedef {{ status: 'reviewed', handClass: string, decisions: ReviewedDecision[], stoppedBecause: string | null,
 *   notes: string[], postflop: FlopReview | null, game: { name: string, stack: number } | null, cost: number }
 *   | { status: 'skipped' | 'failed', reason: string }} HandReview
 */

/**
 * @param {ReturnType<import('./gtopen-client.js').createGtopenClient>} client
 */
export function createHandReviewer(client) {
  /** @type {WeakMap<object, HandReview>} */
  let reviews = new WeakMap();
  const library = createGameLibrary(client);
  // The game that was open in GTOpen at the last review, for telling whether it fits the table.
  let openGame = null;
  // Job ids are filed in one place in GTOpen, so each panel's ids start with their own stamp.
  const jobStamp = Date.now().toString(36);
  let jobCount = 0;
  let hasDroppedOldAnswers = false;

  const isAwaitingFlop = (hand) => reviews.get(hand)?.postflop?.status === 'queued';
  const isHeldFlop = (hand) => reviews.get(hand)?.postflop?.status === 'held';
  const flopPot = (hand) => flopPotOf(reviews.get(hand).postflop);

  async function loadGame() {
    let game;
    try {
      game = await client.game();
    } catch (error) {
      throw error.status === NO_GAME_STATUS ? new Error(MESSAGES.noGame) : error;
    }
    if (game.state === 'running') throw new Error(MESSAGES.solving);
    if (!(game.iteration > 0)) throw new Error(MESSAGES.unsolved);
    openGame = { seats: game.config.positions.length, stack: game.config.stack };
    return game;
  }

  // The questions asked of one game. Hands of one session share most of their early decision points.
  function askerFor(includeFlop, minFlopPot) {
    return {
      node: memoized(client.node),
      evs: memoized(client.actionEvs),
      flopSetup: includeFlop ? memoized(client.flopSetup) : null,
      minFlopPot,
      nextJobId: () => `${jobStamp}-${(jobCount += 1)}`,
    };
  }

  function memoized(call) {
    const answers = new Map();
    return (path) => {
      const key = path.join(',');
      if (!answers.has(key)) answers.set(key, call(path));
      return answers.get(key);
    };
  }

  // The answers of an earlier panel are of no use to this one, and would only pile up in GTOpen.
  async function dropOldAnswers() {
    if (hasDroppedOldAnswers) return;
    hasDroppedOldAnswers = true;
    // GTOpen reports an error when there was nothing to drop.
    await client.dropFlopChecks(FLOP_SESSION).catch(() => {});
  }

  return {
    /** @returns {HandReview | undefined} */
    get: (hand) => reviews.get(hand),
    /** @returns {{ seats: number, stack: number } | null} the game open in GTOpen when a review last read it */
    getOpenGame: () => openGame,
    clear() {
      reviews = new WeakMap();
    },
    /** The reviews of these hands in their order, as plain data to keep for later; null where there is none. */
    snapshot: (hands) => hands.map((hand) => asKept(reviews.get(hand))),
    /** Gives these hands the reviews that `snapshot` returned for them earlier. */
    restore(hands, kept) {
      hands.forEach((hand, index) => {
        if (kept[index]) reviews.set(hand, kept[index]);
      });
    },
    /**
     * Reviews every finished hand the player was dealt into that has no review yet.
     * @param {object[]} hands hands from the poker tracker
     * @param {(playerId: string) => boolean} isHero
     * @param {(done: number, total: number, hand: object) => void} [onProgress] called after each hand
     * @param {{ includeFlop?: boolean, minFlopPot?: number, matchDepth?: boolean }} [options] `includeFlop`:
     *   also queue each hand's play after the flop for `reviewFlops`; a flop whose pot is under `minFlopPot`
     *   big blinds is held back until `releaseHeldFlops`. `matchDepth`: check each hand in the solved game
     *   whose stack is closest to the hand's, among the open game and GTOpen's saved ones, opening it there.
     * @returns {Promise<number>} how many hands were reviewed in this call
     * @throws when GTOpen is unreachable or has no solved game open
     */
    async reviewAll(hands, isHero, onProgress = () => {}, { includeFlop = false, minFlopPot = 0, matchDepth = false } = {}) {
      // A hand the player only watched has no decision of theirs to check.
      const pending = hands.filter((hand) => hand.finished && hand.heroCards && !reviews.has(hand));
      if (pending.length === 0) return 0;

      const open = await loadGame();
      const games = matchDepth ? await library.read(open) : [];
      const readings = pending.map((hand) => ({ hand, ...readPlayedHand(hand, isHero) }));
      let done = 0;
      for (const { game, group } of groupedByGame(readings, games)) {
        // One game at a time: every hand of a group is asked about while its game is the open one.
        const config = game ? await library.use(game) : open.config;
        const io = askerFor(includeFlop, minFlopPot);
        for (const { hand, parsed, review } of group) {
          reviews.set(hand, review ?? (await checkHand(parsed, config, io, matchDepth ? game : null)));
          onProgress((done += 1), pending.length, hand);
        }
      }
      return pending.length;
    },
    /** Whether any reviewed hand still waits for GTOpen to solve its flop. */
    hasQueuedFlops: (hands) => hands.some(isAwaitingFlop),
    /** How many reviewed hands have a flop that was held back as too small a pot. */
    countHeldFlops: (hands) => hands.filter(isHeldFlop).length,
    /**
     * Puts the flops that were held back in the queue after all.
     * @returns {object[]} the hands this changed
     */
    releaseHeldFlops(hands) {
      const held = hands.filter(isHeldFlop);
      for (const hand of held) {
        const review = reviews.get(hand);
        reviews.set(hand, { ...review, postflop: { ...review.postflop, status: 'queued' } });
      }
      return held;
    },
    /**
     * Has GTOpen solve the flop of every hand that waits for it, and adds the decisions after the flop to
     * those reviews. GTOpen solves one flop at a time, so this can take long.
     * @param {object[]} hands hands from the poker tracker
     * @param {{ onProgress?: (done: number, total: number) => void, onReviewed?: (hand: object) => void,
     *   wait?: (ms: number) => Promise<void> }} [options]
     * @returns {Promise<number>} how many hands got an answer
     * @throws when GTOpen is unreachable or busy with another check; the hands then keep waiting
     */
    async reviewFlops(hands, { onProgress, onReviewed = () => {}, wait } = {}) {
      // GTOpen solves them in the order sent: the biggest pots, where a mistake costs most, come first.
      const queued = hands.filter(isAwaitingFlop).sort((a, b) => flopPot(b) - flopPot(a));
      if (queued.length === 0) return 0;

      await dropOldAnswers();
      const waiting = queued.map((hand) => ({ hand, flop: reviews.get(hand).postflop }));
      const results = await runFlopChecks(client, waiting.map(({ flop }) => flop.job), { onProgress, wait });
      let answered = 0;
      for (const { hand, flop } of waiting) {
        const result = results[flop.job.id];
        // A check that was stopped leaves the flops it did not reach without an answer, and `stopFlops`
        // has given up on those hands meanwhile.
        if (!result || !isAwaitingFlop(hand)) continue;
        reviews.set(hand, withCost({ ...reviews.get(hand), postflop: readFlopResult(result, flop.position) }));
        answered += 1;
        onReviewed(hand);
      }
      return answered;
    },
    /**
     * Stops the flop check running in GTOpen and gives up on the hands that waited for it, so they are not
     * sent again. Only for a check this panel started: GTOpen has one stop for whichever check is running.
     * @param {object[]} hands hands from the poker tracker
     * @returns {Promise<object[]>} the hands that were waiting
     */
    async stopFlops(hands) {
      const waiting = hands.filter(isAwaitingFlop);
      for (const hand of waiting) {
        reviews.set(hand, { ...reviews.get(hand), postflop: { status: 'skipped', reason: 'the flop solve was stopped' } });
      }
      await client.stopFlopCheck();
      return waiting;
    },
  };
}

// The hand as GTOpen's reader sees it, or the review of a hand that cannot be read.
function readPlayedHand(hand, isHero) {
  const { text, exported, skipped } = toHandHistory([hand], isHero);
  if (exported === 0) return { review: { status: 'skipped', reason: skipped[0]?.reason ?? 'the hand is not finished' } };
  try {
    return { parsed: readHand(text.split('\n')) };
  } catch (error) {
    return { review: { status: 'failed', reason: error.message } };
  }
}

// The hands in the order they came, bundled by the game each is checked in, so a game is opened once.
// With no games to choose from, every hand is checked in the open one.
function groupedByGame(readings, games) {
  const groups = new Map();
  for (const reading of readings) {
    // The open game, the first of the list, takes a hand none of the games has a seat for.
    const game = reading.parsed && games.length > 0 ? (closestGame(games, effectiveStack(reading.parsed), reading.parsed.n) ?? games[0]) : null;
    const key = game?.name ?? '';
    if (!groups.has(key)) groups.set(key, { game, group: [] });
    groups.get(key).group.push(reading);
  }
  return [...groups.values()];
}

async function checkHand(parsed, config, io, game) {
  try {
    const walk = await walkPreflop(parsed, config, io);
    return withCost({
      status: 'reviewed',
      handClass: className(parsed.cards),
      decisions: walk.decisions.map((decision) => summariseDecision(decision, { position: decision.pos, playedShare: RARE_STEP })),
      stoppedBecause: walk.cut ? describeCut(walk.cut) : null,
      notes: gameNotes(atStackInPlay(parsed), config),
      postflop: io.flopSetup
        ? heldIfSmall(await planFlopReview(parsed, walk, config, io.flopSetup, io.nextJobId()), io.minFlopPot)
        : null,
      game: game ? { name: game.name, stack: config.stack } : null,
    });
  } catch (error) {
    return { status: 'failed', reason: error.message };
  }
}

// GTOpen's note on stack depth compares the player's own stack with the game's. A stack nobody at the table
// can call plays like the largest stack that can, so the note is asked about that one.
function atStackInPlay(parsed) {
  const stack = effectiveStack(parsed);
  return { ...parsed, seats: parsed.seats.map((seat, index) => (index === parsed.hero ? { ...seat, stack } : seat)) };
}

// A review as it is kept: a flop still waiting for its solve will not be solved once the session is put away.
function asKept(review) {
  if (!review) return null;
  const isWaiting = review.postflop?.status === 'queued' || review.postflop?.status === 'held';
  return isWaiting ? { ...review, postflop: { status: 'skipped', reason: 'its flop was not solved in that session' } } : review;
}

// The cost of a review is that of every decision checked so far, on any street.
function withCost(review) {
  return { ...review, cost: totalCost(decisionsOf(review)) };
}

// Why the walk down the solved game stopped before the hand's preflop play did.
function describeCut(cut) {
  if (cut.action === undefined) return cut.pos ? `${cut.pos}: ${cut.why}` : cut.why;
  const whose = cut.who === 'you' ? 'Your' : `${cut.pos}’s`;
  return `${whose} ${cut.action} is a play this game takes less than 1 time in 1,000, so the solve has no answer to it`;
}

/**
 * The hand an automatic review should start for: the latest finished hand, when the player was dealt into
 * it and it has no review yet. Only the newest hand can still be running, so the latest finished one is the
 * last hand or the one before it.
 * @param {object[]} hands
 * @param {(hand: object) => HandReview | undefined} reviewOf
 * @returns {object | null}
 */
export function handAwaitingReview(hands, reviewOf) {
  const latest = [hands.at(-1), hands.at(-2)].find((hand) => hand?.finished);
  const isAwaiting = Boolean(latest?.heroCards) && !reviewOf(latest);
  return isAwaiting ? latest : null;
}

/**
 * Totals for the hands reviewed so far.
 * @param {object[]} hands
 * @param {(hand: object) => HandReview | undefined} reviewOf
 * @returns {{ reviewed: number, cost: number, costliest: { hand: object, cost: number } | null }}
 */
export function summariseReviews(hands, reviewOf) {
  const summary = { reviewed: 0, cost: 0, costliest: null };
  for (const hand of hands) {
    const review = reviewOf(hand);
    if (review?.status !== 'reviewed') continue;
    summary.reviewed += 1;
    summary.cost += review.cost;
    if (review.cost > (summary.costliest?.cost ?? 0)) summary.costliest = { hand, cost: review.cost };
  }
  return summary;
}
