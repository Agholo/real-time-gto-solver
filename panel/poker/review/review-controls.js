// The review's controls and the state behind them: the two tick boxes, the button,
// the status note, and when a review starts. Drawing the results is review-view.js.

import { el } from '../../dom.js';
import { handAwaitingReview, summariseReviews } from './review.js';

const AUTO_REVIEW_KEY = 'ws-inspector.auto-review';
const FLOP_REVIEW_KEY = 'ws-inspector.flop-review';
const MATCH_DEPTH_KEY = 'ws-inspector.match-depth';
const MIN_FLOP_POT_KEY = 'ws-inspector.min-flop-pot';

/**
 * @param {object} options
 * @param {ReturnType<import('../tracker.js').createPokerTracker>} options.tracker
 * @param {ReturnType<import('./review.js').createHandReviewer>} options.reviewer
 * @param {(hand?: object) => void} options.onChange called when something to draw has changed; with a hand
 *   when that hand's review did
 */
export function createReviewControls({ tracker, reviewer, onChange }) {
  let isReviewing = false;
  let isSolvingFlops = false;
  let reviewNote = '';
  let flopNote = '';
  let isAutoReview = readChoice(AUTO_REVIEW_KEY);
  let isFlopReview = readChoice(FLOP_REVIEW_KEY);
  let isMatchingDepth = readChoice(MATCH_DEPTH_KEY);
  let minFlopPot = readNumber(MIN_FLOP_POT_KEY);
  // The hand the latest automatic review was started for. A review that fails (GTOpen closed, say) is tried
  // again when the next hand ends, not on every table message.
  let autoReviewedHand = null;

  async function reviewHands() {
    if (isReviewing) return;
    isReviewing = true;
    reviewNote = 'Asking GTOpen…';
    onChange();
    try {
      const reviewedNow = await reviewer.reviewAll(
        tracker.getHands(),
        tracker.isHero,
        (done, total, hand) => {
          reviewNote = `Reviewed ${done} of ${total} hands…`;
          onChange(hand);
        },
        { includeFlop: isFlopReview, minFlopPot, matchDepth: isMatchingDepth },
      );
      reviewNote = describeOutcome(reviewedNow, summariseReviews(tracker.getHands(), reviewer.get).reviewed);
    } catch (error) {
      reviewNote = error.message;
    }
    isReviewing = false;
    onChange();
    // A hand that ended while this review ran is still waiting.
    reviewEndedHand();
    solveFlops();
  }

  // Runs beside the quick review, so a slow flop solve does not hold up the next hand's preflop result.
  async function solveFlops() {
    if (isSolvingFlops || !reviewer.hasQueuedFlops(tracker.getHands())) return;
    isSolvingFlops = true;
    flopNote = 'GTOpen is solving the flops…';
    onChange();
    let answered = 0;
    try {
      answered = await reviewer.reviewFlops(tracker.getHands(), {
        onProgress: (done, total) => {
          const note = `GTOpen is solving the flops: ${done} of ${total} done…`;
          if (note === flopNote) return;
          flopNote = note;
          onChange();
        },
        onReviewed: onChange,
      });
      flopNote = '';
    } catch (error) {
      flopNote = `After the flop: ${error.message}`;
    }
    isSolvingFlops = false;
    onChange();
    // Flops queued while this batch ran. A batch that answered nothing (it failed, or the check was stopped
    // in GTOpen) is not started again by itself: the next review tries those hands.
    if (answered > 0) solveFlops();
  }

  async function stopFlops() {
    flopNote = 'Stopping the flop solve…';
    onChange();
    try {
      const stoppedHands = await reviewer.stopFlops(tracker.getHands());
      stoppedHands.forEach(onChange);
    } catch (error) {
      flopNote = `Could not stop the flop solve: ${error.message}`;
      onChange();
    }
  }

  // Starts a review once per finished hand. A hand still being played is never the one picked.
  function reviewEndedHand() {
    if (!isAutoReview || isReviewing) return;
    const hand = handAwaitingReview(tracker.getHands(), reviewer.get);
    if (!hand || hand === autoReviewedHand) return;
    autoReviewedHand = hand;
    reviewHands();
  }

  function renderAutoToggle() {
    return renderToggle({
      isOn: isAutoReview,
      label: 'Review each hand when it ends',
      title: 'Check each hand you were dealt into against GTOpen as soon as the hand is over',
      onToggle: (isOn) => {
        isAutoReview = isOn;
        saveChoice(AUTO_REVIEW_KEY, isOn);
        autoReviewedHand = null;
        reviewEndedHand();
      },
    });
  }

  function renderFlopToggle() {
    return renderToggle({
      isOn: isFlopReview,
      label: 'Include flop, turn and river',
      title:
        'Also check your play after the flop in hands two players took there. GTOpen solves each such flop, which is slow, and keeps the answers in its saves folder. Applies to hands reviewed from now on.',
      onToggle: (isOn) => {
        isFlopReview = isOn;
        saveChoice(FLOP_REVIEW_KEY, isOn);
        // The pot limit shows only while this is on.
        onChange();
      },
    });
  }

  // Only while the flop is included: the limit under which a pot's flop is not solved by itself.
  function renderMinPot() {
    const input = el('input', { type: 'number', min: 0, step: 1, class: 'pot-limit', 'aria-label': 'Smallest pot to solve, in big blinds' });
    input.value = String(minFlopPot);
    input.addEventListener('change', () => {
      minFlopPot = Math.max(0, Number(input.value) || 0);
      saveText(MIN_FLOP_POT_KEY, String(minFlopPot));
    });
    return el(
      'label',
      { class: 'check', title: 'A flop is solved by itself only when its pot is at least this big. Smaller ones wait for “Solve the other flops”. 0 solves every flop.' },
      ['Pots from ', input, ' bb'],
    );
  }

  function renderHeldButton(heldCount) {
    const button = el('button', {
      type: 'button',
      class: 'export-hands',
      text: `Solve the other ${heldCount === 1 ? 'flop' : `${heldCount} flops`}`,
      title: 'Solve the flops that were left out because their pot was under your limit, biggest pot first',
    });
    button.addEventListener('click', () => {
      reviewer.releaseHeldFlops(tracker.getHands()).forEach(onChange);
      solveFlops();
    });
    return button;
  }

  function renderDepthToggle() {
    return renderToggle({
      isOn: isMatchingDepth,
      label: 'Match stack depth',
      title:
        'Check each hand in the solved game whose stack is closest to yours, among the game open in GTOpen and its saved preflop games. This opens saved games in GTOpen’s Preflop Lab; the game that was open is first saved there as “WS Inspector open game”. Applies to hands reviewed from now on.',
      onToggle: (isOn) => {
        isMatchingDepth = isOn;
        saveChoice(MATCH_DEPTH_KEY, isOn);
      },
    });
  }

  function renderButton() {
    const button = el('button', {
      type: 'button',
      class: 'export-hands',
      text: isReviewing ? 'Reviewing…' : 'Review with GTOpen',
      title: 'Check your play in finished hands against GTOpen on this computer',
    });
    button.disabled = isReviewing;
    button.addEventListener('click', reviewHands);
    return button;
  }

  function renderStopButton() {
    const button = el('button', {
      type: 'button',
      class: 'export-hands',
      text: 'Stop flop solve',
      title: 'Stop the flop GTOpen is solving for this panel. The hands that waited for it stay checked before the flop only.',
    });
    button.addEventListener('click', stopFlops);
    return button;
  }

  return {
    /** Fresh controls for one drawing of the panel. */
    render() {
      const heldCount = reviewer.countHeldFlops(tracker.getHands());
      return [
        renderAutoToggle(),
        renderFlopToggle(),
        ...(isFlopReview ? [renderMinPot()] : []),
        renderDepthToggle(),
        ...(heldCount > 0 ? [renderHeldButton(heldCount)] : []),
        ...(isSolvingFlops ? [renderStopButton()] : []),
        renderButton(),
      ];
    },
    /** What the review is doing or why it could not, for the panel's status line. */
    getNote: () => [reviewNote, flopNote].filter(Boolean).join(' '),
    /** Call when the tracker's hands have changed, whether or not the view is showing. */
    handsChanged: reviewEndedHand,
  };
}

function renderToggle({ isOn, label, title, onToggle }) {
  const input = el('input', { type: 'checkbox' });
  input.checked = isOn;
  input.addEventListener('change', () => onToggle(input.checked));
  return el('label', { class: 'check', title }, [input, ` ${label}`]);
}

// The review panel shows the totals, so the note only speaks up when a review added nothing.
function describeOutcome(reviewedNow, reviewedInAll) {
  if (reviewedInAll === 0) return 'No finished hands could be reviewed.';
  return reviewedNow === 0 ? 'Every finished hand was already reviewed.' : '';
}

// Storage can be blocked, in a private window for one; the choice then lasts until the panel closes.
function readChoice(key) {
  try {
    return localStorage.getItem(key) === 'on';
  } catch {
    return false;
  }
}

function saveChoice(key, isOn) {
  saveText(key, isOn ? 'on' : 'off');
}

function readNumber(key) {
  try {
    return Math.max(0, Number(localStorage.getItem(key)) || 0);
  } catch {
    return 0;
  }
}

function saveText(key, text) {
  try {
    localStorage.setItem(key, text);
  } catch {
    // Nothing to do: the choice still holds for this panel.
  }
}
