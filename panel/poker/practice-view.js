// The practice section: one of the player's costly spots at a time, as a question.

import { el } from '../dom.js';
import { gradeAnswer } from './practice.js';
import { renderStepTable } from './replay-view.js';
import { renderMix } from './review/review-view.js';

const GRADE_TEXT = {
  best: 'That is the solve’s best play with this hand.',
  fine: 'The solve plays that too with this hand, though another play is its best.',
  off: 'The solve hardly ever plays that with this hand.',
};

/**
 * @param {object} options
 * @param {() => import('./practice.js').PracticeSpot[]} options.getSpots costliest first
 * @param {{ nameOf: Function, isHero: Function, describeAction: Function }} options.words
 * @param {() => void} options.onChange called when the section has to be drawn again
 */
export function createPractice({ getSpots, words, onChange }) {
  // The round being played: the spots it asks, in order, and how it is going. Null while none is.
  let round = null;

  function start() {
    round = { spots: getSpots(), index: 0, answer: null, right: 0 };
    onChange();
  }

  function answer(choice) {
    const grade = gradeAnswer(round.spots[round.index].decision, choice);
    round.answer = { choice, grade };
    if (grade !== 'off') round.right += 1;
    onChange();
  }

  function next() {
    round.index += 1;
    round.answer = null;
    onChange();
  }

  function stop() {
    round = null;
    onChange();
  }

  const button = (text, onClick, title = '') => {
    const control = el('button', { type: 'button', class: 'export-hands', text, title });
    control.addEventListener('click', onClick);
    return control;
  };

  function renderStart(count) {
    return el('section', { class: 'practice', 'aria-label': 'Practice' }, [
      el('div', { class: 'hands-head' }, [
        el('h2', { class: 'poker-heading', text: 'Practice' }),
        button(`Practise ${count === 1 ? 'your costly spot' : `your ${count} costly spots`}`, start, 'Your own decisions that cost something, asked again, costliest first'),
      ]),
    ]);
  }

  function renderEnd() {
    const asked = round.spots.length;
    return el('section', { class: 'practice', 'aria-label': 'Practice' }, [
      el('h2', { class: 'poker-heading', text: 'Practice' }),
      el('p', { class: 'practice-result', text: `Done: ${round.right} of ${asked} in line with the solve.` }),
      el('span', { class: 'hands-tools' }, [button('Again', start), button('Close', stop)]),
    ]);
  }

  function renderQuestion() {
    const { hand, handClass, before, decision, choices } = round.spots[round.index];
    const given = round.answer;
    const choiceButtons = choices.map((choice) => {
      const control = button(choice, () => answer(choice));
      control.disabled = Boolean(given);
      if (given?.choice === choice) control.setAttribute('aria-pressed', 'true');
      return control;
    });
    return el('section', { class: 'practice', 'aria-label': 'Practice' }, [
      el('div', { class: 'hands-head' }, [
        el('h2', { class: 'poker-heading', text: `Practice · spot ${round.index + 1} of ${round.spots.length} · hand ${hand.number}, ${decision.street.toLowerCase()}` }),
        button('Close', stop),
      ]),
      el('article', { class: 'gto-latest', 'data-verdict': given ? (given.grade === 'off' ? 'costly' : 'fine') : 'none' }, [
        ...renderStepTable(hand, before, words),
        el('p', { class: 'gto-line', text: `You are ${decision.position} with ${handClass}. What do you do?` }),
        el('div', { class: 'hands-tools practice-choices' }, choiceButtons),
        ...(given ? renderAnswer(decision, handClass, given) : []),
      ]),
    ]);
  }

  function renderAnswer(decision, handClass, given) {
    const isLast = round.index === round.spots.length - 1;
    return [
      el('p', { class: 'practice-result', role: 'status', text: GRADE_TEXT[given.grade] }),
      ...(decision.solverMix ? [renderMix(decision, handClass)] : []),
      el('p', { class: 'note', text: `At the table you played ${decision.played}, which cost ${decision.cost.toFixed(2)} bb${decision.best ? `; the best play was ${decision.best}` : ''}.` }),
      el('span', { class: 'hands-tools' }, [isLast ? button('See the result', next) : button('Next spot', next)]),
    ];
  }

  return {
    /** @returns {Node[]} nothing while there is no costly spot to practise */
    render() {
      if (!round) {
        const count = getSpots().length;
        return count > 0 ? [renderStart(count)] : [];
      }
      return [round.index >= round.spots.length ? renderEnd() : renderQuestion()];
    },
  };
}
