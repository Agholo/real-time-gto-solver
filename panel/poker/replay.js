// A finished hand as a list of steps to walk through: the table after each card dealt
// and each action, with the review's verdict where the action was the player's own.

export const STREET_OF_ROUND = { 1: 'Preflop', 2: 'Flop', 3: 'Turn', 4: 'River', 5: 'Showdown' };
const DECISIONS = new Set(['fold', 'check', 'call', 'bet', 'raise']);

/**
 * @typedef {object} ReplayStep
 * @property {string} street
 * @property {number[]} board the board cards dealt so far
 * @property {number} pot every chip put in so far
 * @property {{ playerId: string, stack: number | null, bet: number, hasFolded: boolean }[]} players `bet`: what
 *   the player has put in on this street
 * @property {object | null} action the action this step shows, null for a step that only deals cards
 * @property {import('./review/decision.js').ReviewedDecision | null} decision the review of that action
 * @property {boolean} isEnd the last step, where the hand is over
 */

/**
 * @param {object} hand a finished hand from the poker tracker
 * @param {(playerId: string) => boolean} isHero
 * @param {import('./review/decision.js').ReviewedDecision[]} [decisions] the review's decisions for the hand,
 *   in the order played
 * @returns {ReplayStep[]}
 */
export function replaySteps(hand, isHero, decisions = []) {
  const stacks = { ...hand.startStacks };
  const folded = new Set();
  const board = [];
  let bets = {};
  let pot = 0;
  let nextDecision = 0;
  const steps = [];

  const addStep = (street, action, decision) => {
    steps.push({
      street,
      board: [...board],
      pot,
      players: hand.playerIds.map((playerId) => ({
        playerId,
        stack: stacks[playerId] ?? null,
        bet: bets[playerId] ?? 0,
        hasFolded: folded.has(playerId),
      })),
      action,
      decision,
      isEnd: false,
    });
  };

  // The review lists the player's decisions in order; one belongs to an action when the street agrees.
  const reviewOf = (action, street) => {
    if (!isHero(action.playerId) || !DECISIONS.has(action.kind) || decisions[nextDecision]?.street !== street) return null;
    nextDecision += 1;
    return decisions[nextDecision - 1];
  };

  for (const { round, cards, actions } of hand.streets) {
    const street = STREET_OF_ROUND[round] ?? `Round ${round}`;
    bets = {};
    board.push(...cards);
    // The deal, and each new street, is a step of its own, before anybody acts.
    if (cards.length > 0 || steps.length === 0) addStep(street, null, null);
    for (const action of actions) {
      if (stacks[action.playerId] !== undefined) stacks[action.playerId] -= action.amount;
      bets[action.playerId] = (bets[action.playerId] ?? 0) + action.amount;
      pot += action.amount;
      if (action.kind === 'fold') folded.add(action.playerId);
      addStep(street, action, reviewOf(action, street));
    }
  }
  if (steps.length > 0) steps.at(-1).isEnd = true;
  return steps;
}
