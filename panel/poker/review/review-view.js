// Draws GTOpen's post-hand review: the panel on top of the Poker view and the
// short section under each hand in the hand history.

import { el } from '../../dom.js';
import { renderCard } from '../card-view.js';
import { actionGroup, decisionsOf } from './decision.js';
import { summariseReviews } from './review.js';

const NO_REVIEWS_TEXT =
  'No hands reviewed yet. With GTOpen running and a solved game open in its Preflop Lab, tick “Review each hand when it ends” or press Review with GTOpen. Only hands that are over are checked.';
const VERDICT_TEXT = { fine: 'No cost counted', none: 'Not reviewed' };

const formatBb = (amount) => `${amount.toFixed(2)} bb`;
const formatShare = (share) => `${Math.round(share * 100)}%`;
const mixText = (mix) => mix.map(({ label, share }) => `${label} ${formatShare(share)}`).join(', ');
const MAX_LEAKS_SHOWN = 5;

/**
 * @typedef {import('./review.js').HandReview} HandReview
 * @typedef {import('./review.js').ReviewedDecision} ReviewedDecision
 */

/**
 * The review panel: its controls, the latest reviewed hand in full, the session's totals and its leaks.
 * @param {object} options
 * @param {object[]} options.hands
 * @param {(hand: object) => HandReview | undefined} options.reviewOf
 * @param {string} options.note
 * @param {string} options.tableNote whether the game solved in GTOpen fits the table; empty when unknown
 * @param {Node[]} options.controls
 * @param {import('./leaks.js').Leak[]} options.leaks costliest first
 * @param {string | null} options.pickedLeakKey the leak whose hands the hand history is showing
 * @param {(leak: import('./leaks.js').Leak) => void} options.onPickLeak
 */
export function renderReviewPanel({ hands, reviewOf, note, tableNote, controls, leaks, pickedLeakKey, onPickLeak }) {
  const latest = hands.findLast((hand) => reviewOf(hand));
  const results = latest
    ? [
        renderLatest(latest, reviewOf(latest)),
        renderTotals(summariseReviews(hands, reviewOf)),
        ...renderLeaks(leaks, pickedLeakKey, onPickLeak),
      ]
    : [el('p', { class: 'note', text: NO_REVIEWS_TEXT })];
  return el('section', { class: 'gto', 'aria-label': 'GTOpen review' }, [
    el('div', { class: 'hands-head' }, [
      el('h2', { class: 'poker-heading', text: 'GTOpen review' }),
      el('span', { class: 'hands-tools' }, controls),
    ]),
    ...(note ? [el('p', { class: 'note', role: 'status', text: note })] : []),
    ...(tableNote ? [el('p', { class: 'note', text: tableNote })] : []),
    ...results,
  ]);
}

/** @param {HandReview} review */
function renderLatest(hand, review) {
  const isReviewed = review.status === 'reviewed';
  const verdict = handVerdict(review);
  const verdictText = verdict === 'costly' ? `Cost ${formatBb(review.cost)}` : VERDICT_TEXT[verdict];
  const body = isReviewed
    ? [
        el('ul', { class: 'gto-decisions' }, decisionsOf(review).map((decision) => renderLatestDecision(decision, review.handClass))),
        ...notesOf(review).map((text) => el('p', { class: 'note', text })),
      ]
    : [el('p', { class: 'note', text: `Not reviewed: ${review.reason}.` })];

  return el('article', { class: 'gto-latest', 'data-verdict': verdict }, [
    el('header', { class: 'gto-latest-head' }, [
      el('h3', { class: 'gto-latest-title', text: `Latest reviewed hand · Hand ${hand.number}` }),
      el('span', { class: 'gto-cards' }, [
        ...hand.heroCards.map(renderCard),
        ...(isReviewed ? [el('span', { class: 'label', text: review.handClass })] : []),
      ]),
      el('span', { class: 'gto-verdict', text: verdictText }),
    ]),
    ...body,
  ]);
}

/** @returns {'costly' | 'fine' | 'none'} */
function handVerdict(review) {
  if (review.status !== 'reviewed') return 'none';
  return review.cost > 0 ? 'costly' : 'fine';
}

/** @param {ReviewedDecision} decision */
function renderLatestDecision(decision, handClass) {
  return el('li', { class: 'gto-decision' }, [
    el('p', { class: 'gto-line' }, [
      el('strong', { text: `${decision.street} · ${decision.position}` }),
      ' You played ',
      el('strong', { text: decision.played }),
      `. ${verdictOf(decision)}`,
    ]),
    decision.solverMix
      ? renderMix(decision, handClass)
      : el('p', { class: 'note', text: `GTOpen’s solve does not bring ${handClass} to this spot.` }),
  ]);
}

/**
 * How the solve plays these cards, as one bar split by action with a legend that repeats every share.
 * @param {ReviewedDecision} decision its `solverMix` must not be null
 * @param {string} handClass
 */
export function renderMix(decision, handClass) {
  const segments = decision.solverMix.map(({ label, kind, share }) => {
    const segment = el('span', { class: 'mix-segment', 'data-kind': actionGroup(kind), title: `${label} ${formatShare(share)}` });
    segment.style.flexGrow = String(share);
    return segment;
  });
  const legend = decision.solverMix.map(({ label, kind, share }) => {
    const isPlayed = label === decision.played;
    return el('li', { class: isPlayed ? 'mix-item mix-played' : 'mix-item' }, [
      el('span', { class: 'mix-swatch', 'data-kind': actionGroup(kind) }),
      `${label} ${formatShare(share)}${isPlayed ? ' · your play' : ''}`,
    ]);
  });
  return el('div', { class: 'mix' }, [
    el('span', { class: 'label', text: `GTOpen with ${handClass}` }),
    el('div', { class: 'mix-bar', role: 'img', 'aria-label': `GTOpen plays ${handClass} here: ${mixText(decision.solverMix)}` }, segments),
    el('ul', { class: 'mix-legend' }, legend),
  ]);
}

function renderTotals({ reviewed, cost, costliest }) {
  const totals = [
    ['Hands reviewed', String(reviewed)],
    ['Total cost', formatBb(cost)],
    ['Costliest hand', costliest ? `Hand ${costliest.hand.number} · ${formatBb(costliest.cost)}` : 'None'],
  ];
  return el('dl', { class: 'gto-totals' }, totals.map(([label, value]) =>
    el('div', { class: 'gto-total' }, [el('dt', { class: 'label', text: label }), el('dd', { text: value })]),
  ));
}

// The same mistake from the same seat, added up. Picking one narrows the hand history to its hands.
function renderLeaks(leaks, pickedLeakKey, onPickLeak) {
  if (leaks.length === 0) return [];
  const rows = leaks.slice(0, MAX_LEAKS_SHOWN).map((leak) => {
    const button = el('button', { type: 'button', class: 'leak', 'aria-pressed': String(leak.key === pickedLeakKey) }, [
      el('span', { class: 'leak-text' }, [el('strong', { text: leak.position }), `: ${leak.text}`]),
      el('span', { class: 'leak-count', text: leak.times === 1 ? 'once' : `${leak.times} times` }),
      el('span', { class: 'leak-cost', text: formatBb(leak.cost) }),
    ]);
    button.addEventListener('click', () => onPickLeak(leak));
    return el('li', {}, [button]);
  });
  return [
    el('section', { class: 'leaks', 'aria-label': 'Leaks' }, [
      el('h3', { class: 'poker-heading', text: 'Leaks: the same mistake, added up' }),
      el('ol', { class: 'leak-list' }, rows),
      ...(leaks.length > MAX_LEAKS_SHOWN ? [el('p', { class: 'note', text: `The ${MAX_LEAKS_SHOWN} costliest of ${leaks.length}.` })] : []),
    ]),
  ];
}

/**
 * The review of one hand as a short section for the hand history.
 * @param {HandReview | undefined} review
 */
export function renderHandReview(review) {
  if (!review) return [];
  if (review.status !== 'reviewed') {
    return [el('section', { class: 'review' }, [el('p', { class: 'note', text: `Not reviewed: ${review.reason}.` })])];
  }
  return [
    el('section', { class: 'review' }, [
      el('h4', { class: 'review-title' }, [
        `Review · ${review.handClass}`,
        el('span', { class: 'review-cost', text: `Cost ${formatBb(review.cost)}` }),
      ]),
      el('ul', { class: 'review-decisions' }, decisionsOf(review).map((decision) => renderDecision(decision, review.handClass))),
      ...notesOf(review).map((text) => el('p', { class: 'note', text })),
    ]),
  ];
}

function notesOf(review) {
  return [
    ...(review.stoppedBecause ? [`Not checked further: ${review.stoppedBecause}.`] : []),
    ...flopNotesOf(review.postflop),
    ...(review.game ? [`Checked in the saved game “${review.game.name}”, solved at ${Math.round(review.game.stack)} bb.`] : []),
    ...review.notes.map((note) => `Note: ${note}.`),
  ];
}

/** @param {import('./postflop.js').FlopReview | null} postflop */
function flopNotesOf(postflop) {
  if (!postflop) return [];
  if (postflop.status === 'queued') return ['After the flop: waiting for GTOpen to solve this flop.'];
  if (postflop.status === 'held') {
    return [`After the flop: not solved, the pot of ${formatBb(postflop.job.spot.starting_pot)} is under your limit.`];
  }
  if (postflop.status === 'reviewed') {
    return [
      ...(postflop.stoppedBecause ? [`Not checked further: ${postflop.stoppedBecause}.`] : []),
      // A quick solve is rough, so say how rough: costs smaller than this mean little.
      ...(postflop.accuracy === null ? [] : [`After the flop: solved to within ${postflop.accuracy.toFixed(1)}% of the pot.`]),
    ];
  }
  return [`After the flop not checked: ${postflop.reason}.`];
}

/** @param {ReviewedDecision} decision */
function renderDecision(decision, handClass) {
  return el('li', { class: decision.isCounted ? 'decision decision-costly' : 'decision' }, [
    el('strong', { text: `${decision.street} · ${decision.position}` }),
    ` ${describeDecision(decision, handClass)}`,
  ]);
}

/**
 * The review of one decision in a sentence or two: what was played, how the solve plays the hand, the cost.
 * @param {ReviewedDecision} decision
 * @param {string} handClass
 */
export function describeDecision(decision, handClass) {
  const mix = decision.solverMix
    ? `GTOpen plays ${handClass} here: ${mixText(decision.solverMix)}.`
    : `GTOpen’s solve does not bring ${handClass} to this spot.`;
  return `You played ${decision.played}. ${mix} ${verdictOf(decision)}`;
}

function verdictOf(decision) {
  const rare = rareNote(decision);
  if (decision.cost === null) return `No values available for this spot.${rare}`;
  if (!decision.isCounted) return `No cost counted.${rare}`;
  return `Cost ${formatBb(decision.cost)}${decision.best ? `; best was ${decision.best}` : ''}.${rare}`;
}

// GTOpen's line for a play the solve hardly makes differs before and after the flop.
function rareNote(decision) {
  if (!decision.isRare) return '';
  if (decision.street === 'Preflop') return ' The solve takes this play less than 1 time in 1,000.';
  return ' The solve takes this play less than 1 time in 20, so the cost is rough.';
}
