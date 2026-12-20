// Practice: the player's own costliest decisions, put to them again as questions.
// Each is a spot from a hand that is over, with the review's answer already known.

import { replaySteps } from './replay.js';
import { decisionsOf } from './review/decision.js';

/** The solve takes an action with these cards at least this often for it to count as part of its play. */
const IN_THE_MIX = 0.05;

/**
 * @typedef {object} PracticeSpot
 * @property {object} hand
 * @property {string} handClass such as "AKo"
 * @property {import('./replay.js').ReplayStep} before the table as it was when the decision came up
 * @property {import('./review/decision.js').ReviewedDecision} decision
 * @property {string[]} choices the actions there were to choose from
 */

/**
 * The decisions that cost something, costliest first.
 * @param {object[]} hands hands from the poker tracker
 * @param {(playerId: string) => boolean} isHero
 * @param {(hand: object) => import('./review/review.js').HandReview | undefined} reviewOf
 * @returns {PracticeSpot[]}
 */
export function practiceSpots(hands, isHero, reviewOf) {
  const spots = [];
  for (const hand of hands) {
    const review = reviewOf(hand);
    if (review?.status !== 'reviewed') continue;
    const steps = replaySteps(hand, isHero, decisionsOf(review));
    steps.forEach((step, index) => {
      // A review saved before spots were named does not list the choices.
      if (!step.decision?.isCounted || !step.decision.spot || index === 0) return;
      spots.push({ hand, handClass: review.handClass, before: steps[index - 1], decision: step.decision, choices: step.decision.spot.split(' / ') });
    });
  }
  return spots.sort((a, b) => b.decision.cost - a.decision.cost);
}

/**
 * How an answer compares with the solve.
 * @param {import('./review/decision.js').ReviewedDecision} decision
 * @param {string} choice the label of the action picked
 * @returns {'best' | 'fine' | 'off'} `best`: the solve's best action for these cards; `fine`: one it also
 *   takes with them; `off`: one it hardly takes
 */
export function gradeAnswer(decision, choice) {
  if (choice === decision.best) return 'best';
  const share = decision.solverMix?.find(({ label }) => label === choice)?.share ?? 0;
  return share >= IN_THE_MIX ? 'fine' : 'off';
}
