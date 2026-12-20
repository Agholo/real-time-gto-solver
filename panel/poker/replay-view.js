// Draws one step of a hand being replayed, with the buttons to walk through it.

import { el } from '../dom.js';
import { renderCard } from './card-view.js';
import { formatChips } from './format.js';

/**
 * @param {object} options
 * @param {object} options.hand
 * @param {import('./replay.js').ReplayStep[]} options.steps
 * @param {number} options.index the step shown
 * @param {(playerId: string) => string} options.nameOf
 * @param {(playerId: string) => boolean} options.isHero
 * @param {(action: object, isHero: boolean) => string} options.describeAction
 * @param {(decision: object) => string} options.describeDecision the review of a decision, in a sentence
 * @param {(index: number) => void} options.onStep
 * @param {() => void} options.onClose
 */
export function renderReplay({ hand, steps, index, nameOf, isHero, describeAction, describeDecision, onStep, onClose }) {
  const step = steps[index];
  const lastIndex = steps.length - 1;
  const go = (nextIndex) => onStep(Math.max(0, Math.min(lastIndex, nextIndex)));

  const button = (text, title, isDisabled, onClick) => {
    const control = el('button', { type: 'button', class: 'export-hands', text, title });
    control.disabled = isDisabled;
    control.addEventListener('click', onClick);
    return control;
  };
  const nextMistake = steps.findIndex((later, laterIndex) => laterIndex > index && later.decision?.isCounted);

  const replay = el('section', { class: 'replay', tabindex: 0, 'aria-label': `Replay of hand ${hand.number}. Left and right arrow keys step through it.` }, [
    el('div', { class: 'replay-bar' }, [
      el('strong', { text: `${step.street} · step ${index + 1} of ${steps.length}` }),
      el('span', { class: 'hands-tools' }, [
        button('◀ Back', 'One step back (left arrow key)', index === 0, () => go(index - 1)),
        button('Next ▶', 'One step on (right arrow key)', index === lastIndex, () => go(index + 1)),
        button('Next mistake', 'Jump to your next decision that cost something', nextMistake < 0, () => go(nextMistake)),
        button('Close', 'Back to the hand as a list', false, onClose),
      ]),
    ]),
    ...renderStepTable(hand, step, { nameOf, isHero, describeAction }),
    ...renderVerdict(step, describeDecision),
    ...(step.isEnd ? [el('p', { class: 'note', text: 'The hand ends here. Close the replay to see who won.' })] : []),
  ]);
  replay.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    go(index + (event.key === 'ArrowRight' ? 1 : -1));
  });
  return replay;
}

/**
 * The table at one step: the player's cards, the board, the pot, and every seat with its stack and action.
 * @param {object} hand
 * @param {import('./replay.js').ReplayStep} step
 * @param {{ nameOf: Function, isHero: Function, describeAction: Function }} words
 * @returns {Node[]}
 */
export function renderStepTable(hand, step, words) {
  return [
    el('div', { class: 'hand-table' }, [
      cardGroup('Your cards', hand.heroCards ?? []),
      cardGroup('Board', step.board),
      el('span', { class: 'card-group' }, [el('span', { class: 'label', text: 'Pot' }), formatChips(step.pot)]),
    ]),
    el('ul', { class: 'replay-seats' }, step.players.map((player) => renderSeat(player, step, words))),
  ];
}

function renderSeat(player, step, { nameOf, isHero, describeAction }) {
  const isActing = step.action?.playerId === player.playerId;
  const isPlayer = isHero(player.playerId);
  const classes = ['replay-seat', isPlayer ? 'replay-seat-hero' : '', player.hasFolded ? 'replay-seat-folded' : '', isActing ? 'replay-seat-acting' : ''];
  return el('li', { class: classes.filter(Boolean).join(' ') }, [
    el('span', { class: 'action-player', text: nameOf(player.playerId) }),
    el('span', { class: 'replay-stack', text: player.stack === null ? 'stack unknown' : formatChips(player.stack) }),
    el('span', { class: 'replay-bet', text: player.bet > 0 ? `in for ${formatChips(player.bet)}` : '' }),
    el('span', { class: 'replay-action', text: isActing ? describeAction(step.action, isPlayer) : player.hasFolded ? 'folded' : '' }),
  ]);
}

// What the review says about the player's own action at this step.
function renderVerdict(step, describeDecision) {
  if (!step.decision) return [];
  const verdict = step.decision.isCounted ? 'costly' : 'fine';
  return [el('p', { class: 'replay-verdict', 'data-verdict': verdict, text: describeDecision(step.decision) })];
}

function cardGroup(label, cards) {
  const content = cards.length > 0 ? cards.map(renderCard) : [el('span', { class: 'placeholder', text: 'none dealt' })];
  return el('span', { class: 'card-group' }, [el('span', { class: 'label', text: label }), ...content]);
}
