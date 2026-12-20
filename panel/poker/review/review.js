// Post-hand review: checks the player's preflop decisions in finished hands
// against the game solved in a local GTOpen.
//
// Only hands that are over are ever reviewed. A hand in progress is skipped
// here on purpose: this is a study tool for after the hand, not advice during it.

import { bestAction, className, counted, gameNotes, mixOf, walkPreflop } from '../../vendor/gtopen/hand_check.js';
import { readHand } from '../../vendor/gtopen/hand_history.js';
import { RARE_STEP } from '../../vendor/gtopen/preflop_reach.js';
import { toHandHistory } from '../hand-history.js';

const NO_GAME_STATUS = 400;
const MIN_SHARE_SHOWN = 0.005;

const MESSAGES = {
  noGame: 'No game is open in GTOpen’s Preflop Lab. Build and solve the game you play there first.',
  solving: 'GTOpen is still solving its preflop game. Review your hands when the solve has stopped.',
  unsolved: 'The game in GTOpen’s Preflop Lab is not solved yet. Solve it there first.',
};

/**
 * @typedef {object} ReviewedDecision
 * @property {string} position the player's seat name in the solved game, such as "BB"
 * @property {string} played label of the action the player took
 * @property {{ label: string, kind: string, share: number }[] | null} solverMix how the solve plays these
 *   cards here (`kind` is GTOpen's action kind, such as "fold" or "raise"), or null when the solve does not
 *   bring these cards to this point
 * @property {string | null} best the solve's best action for these cards, when it differs from `played`
 * @property {number | null} cost big blinds given up against the best action; null when no values are known
 * @property {boolean} isCounted false when the cost is noise or the action is part of the solve's own mix
 * @property {boolean} isRare the action is one the solve takes under 1 time in 1,000
 */

/**
 * @typedef {{ status: 'reviewed', handClass: string, decisions: ReviewedDecision[], stoppedBecause: string | null,
 *   notes: string[], cost: number } | { status: 'skipped' | 'failed', reason: string }} HandReview
 */

/**
 * @param {ReturnType<import('./gtopen-client.js').createGtopenClient>} client
 */
export function createHandReviewer(client) {
  /** @type {WeakMap<object, HandReview>} */
  let reviews = new WeakMap();

  async function loadGame() {
    let game;
    try {
      game = await client.game();
    } catch (error) {
      throw error.status === NO_GAME_STATUS ? new Error(MESSAGES.noGame) : error;
    }
    if (game.state === 'running') throw new Error(MESSAGES.solving);
    if (!(game.iteration > 0)) throw new Error(MESSAGES.unsolved);
    return game.config;
  }

  // Hands of one session share most of their early decision points.
  function memoized(call) {
    const answers = new Map();
    return (path) => {
      const key = path.join(',');
      if (!answers.has(key)) answers.set(key, call(path));
      return answers.get(key);
    };
  }

  return {
    /** @returns {HandReview | undefined} */
    get: (hand) => reviews.get(hand),
    clear() {
      reviews = new WeakMap();
    },
    /**
     * Reviews every finished hand the player was dealt into that has no review yet.
     * @param {object[]} hands hands from the poker tracker
     * @param {(playerId: string) => boolean} isHero
     * @param {(done: number, total: number, hand: object) => void} [onProgress] called after each hand
     * @returns {Promise<number>} how many hands were reviewed in this call
     * @throws when GTOpen is unreachable or has no solved game open
     */
    async reviewAll(hands, isHero, onProgress = () => {}) {
      // A hand the player only watched has no decision of theirs to check.
      // next line is for non real time review
      // const pending = hands.filter((hand) => hand.finished && hand.heroCards && !reviews.has(hand));
      const pending = hands.filter((hand) => hand.heroCards && !reviews.has(hand));
      if (pending.length === 0) return 0;

      const config = await loadGame();
      const io = { node: memoized(client.node), evs: memoized(client.actionEvs) };
      for (const [index, hand] of pending.entries()) {
        reviews.set(hand, await reviewHand(hand, isHero, config, io));
        onProgress(index + 1, pending.length, hand);
      }
      return pending.length;
    },
  };
}

async function reviewHand(hand, isHero, config, io) {
  const { text, exported, skipped } = toHandHistory([hand], isHero);
  if (exported === 0) return { status: 'skipped', reason: skipped[0]?.reason ?? 'the hand is not finished' };

  try {
    const parsed = readHand(text.split('\n'));
    const walk = await walkPreflop(parsed, config, io);
    const decisions = walk.decisions.map(summariseDecision);
    return {
      status: 'reviewed',
      handClass: className(parsed.cards),
      decisions,
      stoppedBecause: walk.cut ? describeCut(walk.cut) : null,
      notes: gameNotes(parsed, config),
      cost: decisions.reduce((total, decision) => total + (decision.isCounted ? decision.cost : 0), 0),
    };
  } catch (error) {
    return { status: 'failed', reason: error.message };
  }
}

/** @returns {ReviewedDecision} */
function summariseDecision(decision) {
  const labelOf = (index) => decision.actions[index]?.label ?? null;
  const mix = mixOf(decision);
  const best = bestAction(decision, RARE_STEP);
  const hasCost = Number.isFinite(decision.loss);
  return {
    position: decision.pos,
    played: labelOf(decision.chosen),
    solverMix: mix && shares(mix, decision.actions),
    best: best >= 0 && best !== decision.chosen ? labelOf(best) : null,
    cost: hasCost ? decision.loss : null,
    isCounted: counted(decision) > 0,
    isRare: Boolean(decision.rough),
  };
}

function shares(mix, actions) {
  return actions
    .map((action, index) => ({ label: action.label, kind: action.kind, share: mix[index] ?? 0 }))
    .filter(({ share }) => share >= MIN_SHARE_SHOWN);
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
  // const latest = [hands.at(-1), hands.at(-2)].find((hand) => hand?.finished);
  const latest = [hands.at(-1), hands.at(-2)];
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
