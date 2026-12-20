// One checked decision in the shape the views show, before and after the flop alike.
// GTOpen describes both kinds of decision the same way, so one reader serves both.

import { bestAction, counted, mistakeKind, mixOf, STREET_NAME } from '../../vendor/gtopen/hand_check.js';

const MIN_SHARE_SHOWN = 0.005;

/**
 * @typedef {object} ReviewedDecision
 * @property {string} street "Preflop", "Flop", "Turn" or "River"
 * @property {string} position the player's seat name in the solved game, such as "BB"
 * @property {string} played label of the action the player took
 * @property {{ label: string, kind: string, share: number }[] | null} solverMix how the solve plays these
 *   cards here (`kind` is GTOpen's action kind, such as "fold" or "raise"), or null when the solve does not
 *   bring these cards to this point
 * @property {string | null} best the solve's best action for these cards, when it differs from `played`
 * @property {number | null} cost big blinds given up against the best action; null when no values are known
 * @property {boolean} isCounted false when the cost is noise or the action is part of the solve's own mix
 * @property {boolean} isRare the action is one the solve hardly ever takes here, so its cost is rough
 * @property {{ key: string, text: string } | null} mistake the kind of mistake, for adding the same ones up:
 *   `text` reads "folding before the flop where the solve calls". Null when the decision cost nothing.
 */

/**
 * @param {object} decision a decision as GTOpen's hand check returns it
 * @param {{ position: string, playedShare: number }} context `playedShare` is the share of the range from
 *   which an action counts as solved on this street
 * @returns {ReviewedDecision}
 */
export function summariseDecision(decision, { position, playedShare }) {
  const labelOf = (index) => decision.actions[index]?.label ?? null;
  const mix = mixOf(decision);
  const best = bestAction(decision, playedShare);
  return {
    street: STREET_NAME[decision.street],
    position,
    played: labelOf(decision.chosen),
    solverMix: mix && shares(mix, decision.actions),
    best: best >= 0 && best !== decision.chosen ? labelOf(best) : null,
    cost: Number.isFinite(decision.loss) ? decision.loss : null,
    isCounted: counted(decision) > 0,
    // Before the flop GTOpen marks such a play `rough`; after it, `aside` (it solved the line on its own).
    isRare: Boolean(decision.rough || decision.aside),
    mistake: mistakeKind(decision, playedShare),
  };
}

function shares(mix, actions) {
  return actions
    .map((action, index) => ({ label: action.label, kind: action.kind, share: mix[index] ?? 0 }))
    .filter(({ share }) => share >= MIN_SHARE_SHOWN);
}

/** Every decision checked in a hand, in the order it was played. */
export const decisionsOf = (review) => [...review.decisions, ...(review.postflop?.decisions ?? [])];

/** What the counted decisions cost in all, in big blinds. */
export function totalCost(decisions) {
  return decisions.reduce((total, decision) => total + (decision.isCounted ? decision.cost : 0), 0);
}
