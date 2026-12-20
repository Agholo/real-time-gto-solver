// Poker view: session totals, a net-result chart and a readable hand history.

import { formatTime } from '../decode.js';
import { downloadText, el } from '../dom.js';
import { renderCard } from './card-view.js';
import { handTypeName } from './cards.js';
import { renderNetChart } from './chart.js';
import { formatChips, formatSignedChips } from './format.js';
import { toHandHistory } from './hand-history.js';
import { createPlayersTable } from './players-table.js';
import { renderHandReview, renderReviewPanel } from './review/review-view.js';
import { handAwaitingReview, summariseReviews } from './review/review.js';
import { computePlayerStats } from './stats.js';

const MAX_HANDS_SHOWN = 200;
const STREET_NAME = { 1: 'Preflop', 2: 'Flop', 3: 'Turn', 4: 'River', 5: 'Showdown' };
const STATUS_LABEL = { watching: 'Watching', playing: 'In progress', unknown: 'Result unknown' };
const EMPTY_TEXT = 'No hands yet. A hand appears here once its first deal is captured.';
const AUTO_REVIEW_KEY = 'ws-inspector.auto-review';

/**
 * @param {HTMLElement} container
 * @param {ReturnType<import('./tracker.js').createPokerTracker>} tracker
 * @param {ReturnType<import('./review/review.js').createHandReviewer>} reviewer
 */
export function createPokerView(container, tracker, reviewer) {
  // Finished hands never change, so their rows are built once.
  let rowCache = new WeakMap();
  let cachedIdentity = tracker.getIdentityVersion();
  let exportNote = '';
  let reviewNote = '';
  let isReviewing = false;
  let isAutoReview = readAutoReview();
  // The hand the latest automatic review was started for. A review that fails (GTOpen closed, say) is tried
  // again when the next hand ends, not on every table message.
  let autoReviewedHand = null;

  function nameOf(playerId) {
    if (tracker.isHero(playerId)) return 'You';
    return tracker.playerName(playerId) ?? `Player ${playerId.split('_')[0].slice(-4)}`;
  }

  const playersTable = createPlayersTable({
    nameOf,
    isHero: tracker.isHero,
    stackOf: tracker.stackOf,
    onSortChange: render,
  });

  function render() {
    if (tracker.getIdentityVersion() !== cachedIdentity) {
      rowCache = new WeakMap();
      cachedIdentity = tracker.getIdentityVersion();
    }
    const hands = tracker.getHands();
    if (hands.length === 0) {
      container.replaceChildren(el('p', { class: 'placeholder poker-empty', text: EMPTY_TEXT }));
      return;
    }
    const summary = tracker.getSummary();
    const playerStats = computePlayerStats(hands);
    container.replaceChildren(
      renderTiles(summary),
      renderReviewPanel({
        hands,
        reviewOf: reviewer.get,
        note: reviewNote,
        controls: [renderAutoReviewToggle(), renderReviewButton()],
      }),
      ...renderChartSection(summary.series),
      ...(playerStats.length > 0 ? [playersTable.render(playerStats)] : []),
      renderHandList(hands),
    );
  }

  function renderHandList(hands) {
    const shown = hands.slice(-MAX_HANDS_SHOWN).reverse();
    const rows = shown.map(rowFor);
    if (hands.length > shown.length) {
      rows.push(el('p', { class: 'note', text: `Showing the latest ${MAX_HANDS_SHOWN} of ${hands.length} hands.` }));
    }
    return el('section', { class: 'hands', 'aria-label': 'Hand history' }, [
      el('div', { class: 'hands-head' }, [
        el('h2', { class: 'poker-heading', text: 'Hand history' }),
        el('span', { class: 'hands-tools' }, [renderExportButton()]),
      ]),
      ...(exportNote ? [el('p', { class: 'note', role: 'status', text: exportNote })] : []),
      ...rows,
    ]);
  }

  function renderReviewButton() {
    const button = el('button', {
      type: 'button',
      class: 'export-hands',
      text: isReviewing ? 'Reviewing…' : 'Review with GTOpen',
      title: 'Check your preflop play in finished hands against the game solved in GTOpen on this computer',
    });
    button.disabled = isReviewing;
    button.addEventListener('click', reviewHands);
    return button;
  }

  async function reviewHands() {
    if (isReviewing) return;
    isReviewing = true;
    reviewNote = 'Asking GTOpen…';
    render();
    try {
      const reviewedNow = await reviewer.reviewAll(tracker.getHands(), tracker.isHero, (done, total, hand) => {
        rowCache.delete(hand);
        reviewNote = `Reviewed ${done} of ${total} hands…`;
        render();
      });
      reviewNote = describeOutcome(reviewedNow, summariseReviews(tracker.getHands(), reviewer.get).reviewed);
    } catch (error) {
      reviewNote = error.message;
    }
    isReviewing = false;
    render();
    // A hand that ended while this review ran is still waiting.
    reviewEndedHand();
  }

  function renderAutoReviewToggle() {
    const input = el('input', { type: 'checkbox' });
    input.checked = isAutoReview;
    input.addEventListener('change', () => {
      isAutoReview = input.checked;
      saveAutoReview(isAutoReview);
      autoReviewedHand = null;
      reviewEndedHand();
    });
    return el(
      'label',
      { class: 'check', title: 'Check each hand you were dealt into against GTOpen as soon as the hand is over' },
      [input, ' Review each hand when it ends'],
    );
  }

  // Starts a review once per finished hand. A hand still being played is never the one picked.
  function reviewEndedHand() {
    if (!isAutoReview || isReviewing) return;
    const hand = handAwaitingReview(tracker.getHands(), reviewer.get);
    if (!hand || hand === autoReviewedHand) return;
    autoReviewedHand = hand;
    reviewHands();
  }

  function renderExportButton() {
    const button = el('button', {
      type: 'button',
      class: 'export-hands',
      text: 'Export for review',
      title: 'Save your finished hands as PokerStars-style hand history text, which study tools such as GTOpen can open',
    });
    button.addEventListener('click', exportHands);
    return button;
  }

  function exportHands() {
    const { text, exported, skipped } = toHandHistory(tracker.getHands(), tracker.isHero);
    const left = skipped.map(({ reason, count }) => `${count} left out (${reason})`).join(', ');
    if (exported > 0) downloadText(`hand-history-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`, text);
    exportNote = [exported > 0 ? `Exported ${exported} finished hands` : 'No finished hands to export', left].filter(Boolean).join('; ');
    render();
  }

  function rowFor(hand) {
    // A hand still being played changes with every message, so only finished hands are kept.
    if (!hand.finished) return renderHand(hand);
    let row = rowCache.get(hand);
    if (!row) {
      row = renderHand(hand);
      rowCache.set(hand, row);
    }
    return row;
  }

  function renderHand(hand) {
    const result = tracker.resultOf(hand);
    const resultText = result.net === null ? STATUS_LABEL[result.status] : formatSignedChips(result.net);
    const blinds = hand.smallBlind === null ? '' : ` · Blinds ${formatChips(hand.smallBlind)} / ${formatChips(hand.smallBlind * 2)}`;

    return el('article', { class: 'hand', 'data-status': result.status }, [
      el('header', { class: 'hand-head' }, [
        el('h3', { class: 'hand-title', text: `Hand ${hand.number}` }),
        el('span', { class: 'hand-meta', text: `${formatTime(hand.startedAt)}${blinds} · ${hand.playerIds.length} players` }),
        el('span', { class: 'hand-result', text: resultText }),
      ]),
      renderTable(hand),
      renderStacks(hand),
      el('ol', { class: 'streets' }, hand.streets.filter(hasContent).map(renderStreet)),
      ...renderOutcome(hand),
      ...renderHandReview(reviewer.get(hand)),
    ]);
  }

  const isHeroFold = (action) => action.kind === 'fold' && tracker.isHero(action.playerId);

  function renderTable(hand) {
    const groups = [];
    if (hand.heroCards) groups.push(cardGroup('Your cards', hand.heroCards));
    groups.push(cardGroup('Board', hand.board));
    // After a fold the server still rates the cards against the board, which reads as a hand the player never held.
    const isStillIn = hand.heroCards && !hand.streets.some((street) => street.actions.some(isHeroFold));
    const madeHand = isStillIn ? handTypeName(hand.heroHandType) : null;
    if (madeHand) groups.push(el('span', { class: 'card-group' }, [el('span', { class: 'label', text: 'Your hand' }), madeHand]));
    return el('div', { class: 'hand-table' }, groups);
  }

  function renderStacks(hand) {
    const items = hand.playerIds.map((playerId) => {
      const stack = hand.startStacks[playerId];
      return el('li', { class: tracker.isHero(playerId) ? 'action action-hero' : 'action' }, [
        el('span', { class: 'action-player', text: nameOf(playerId) }),
        ` ${stack === undefined ? 'unknown' : formatChips(stack)}`,
      ]);
    });
    return el('div', { class: 'street' }, [
      el('span', { class: 'label street-name', text: 'Stacks' }),
      el('ul', { class: 'actions' }, items),
    ]);
  }

  function renderStreet(street) {
    const actions = street.actions.map((action) => {
      const isHero = tracker.isHero(action.playerId);
      return el('li', { class: isHero ? 'action action-hero' : 'action' }, [
        el('span', { class: 'action-player', text: nameOf(action.playerId) }),
        ` ${describeAction(action, isHero)}`,
      ]);
    });
    return el('li', { class: 'street' }, [
      el('span', { class: 'label street-name', text: STREET_NAME[street.round] ?? `Round ${street.round}` }),
      el('span', { class: 'street-cards' }, street.cards.map(renderCard)),
      el('ul', { class: 'actions' }, actions),
    ]);
  }

  function renderOutcome(hand) {
    if (!hand.finished) return [];
    const lines = hand.winners.map((winner) => {
      const handName = handTypeName(winner.handType);
      const reason = handName ? ` with ${handName.toLowerCase()}` : hand.allFolded ? ' after everyone else folded' : '';
      return el('p', { class: 'outcome' }, [
        el('strong', { text: nameOf(winner.playerId) }),
        ` won ${formatChips(winner.amount)}${reason}${winner.isSplit ? ' (split pot)' : ''}`,
        ...winner.handCards.map(renderCard),
      ]);
    });
    const shown = Object.entries(hand.shown).map(([playerId, cards]) =>
      el('p', { class: 'outcome outcome-shown' }, [`${nameOf(playerId)} showed `, ...cards.map(renderCard)]),
    );
    return [el('footer', { class: 'hand-foot' }, [...lines, ...shown])];
  }

  return {
    render,
    /** Call when the tracker's hands have changed, whether or not the view is showing. */
    handsChanged: reviewEndedHand,
  };
}

// Storage can be blocked, in a private window for one; the choice then lasts until the panel closes.
function readAutoReview() {
  try {
    return localStorage.getItem(AUTO_REVIEW_KEY) === 'on';
  } catch {
    return false;
  }
}

function saveAutoReview(isOn) {
  try {
    localStorage.setItem(AUTO_REVIEW_KEY, isOn ? 'on' : 'off');
  } catch {
    // Nothing to do: the choice still holds for this panel.
  }
}

// The review panel shows the totals, so the note only speaks up when a review added nothing.
function describeOutcome(reviewedNow, reviewedInAll) {
  if (reviewedInAll === 0) return 'No finished hands could be reviewed.';
  return reviewedNow === 0 ? 'Every finished hand was already reviewed.' : '';
}

function hasContent(street) {
  return street.actions.length > 0 || street.cards.length > 0;
}

function renderTiles(summary) {
  const tiles = [
    ['Net result', summary.handsPlayed > 0 ? formatSignedChips(summary.net) : '—', 'chips, hands you were dealt into'],
    ['Hands played', String(summary.handsPlayed), `${summary.handsSeen} seen at the table`],
    ['Hands won', String(summary.handsWon), winRate(summary)],
    ['Biggest pot', formatChips(summary.biggestPot), 'chips, any player'],
  ];
  return el('section', { class: 'tiles', 'aria-label': 'Session summary' }, tiles.map(([label, value, hint]) =>
    el('div', { class: 'tile' }, [
      el('span', { class: 'tile-label', text: label }),
      el('span', { class: 'tile-value', text: value }),
      el('span', { class: 'tile-hint', text: hint }),
    ]),
  ));
}

function winRate({ handsPlayed, handsWon }) {
  return handsPlayed > 0 ? `${Math.round((handsWon / handsPlayed) * 100)}% of hands played` : 'no finished hands yet';
}

function renderChartSection(series) {
  if (series.length === 0) return [];
  return [
    el('section', { class: 'chart-section' }, [
      el('h2', { class: 'poker-heading', text: 'Net chips after each hand' }),
      renderNetChart(series),
    ]),
  ];
}

function cardGroup(label, cards) {
  const content = cards.length > 0 ? cards.map(renderCard) : [el('span', { class: 'placeholder', text: 'none dealt' })];
  return el('span', { class: 'card-group' }, [el('span', { class: 'label', text: label }), ...content]);
}

// [third person, second person] so the player's own line reads "You fold".
const VERBS = {
  blind: ['posts', 'post'],
  fold: ['folds', 'fold'],
  check: ['checks', 'check'],
  call: ['calls', 'call'],
  bet: ['bets', 'bet'],
  raise: ['raises to', 'raise to'],
  show: ['shows', 'show'],
  muck: ['mucks', 'muck'],
  other: ['acts', 'act'],
};
const AMOUNT_OF = {
  blind: (action) => action.amount,
  call: (action) => action.amount,
  bet: (action) => action.amount,
  raise: (action) => action.total,
};

function describeAction(action, isHero) {
  const verb = (VERBS[action.kind] ?? VERBS.other)[isHero ? 1 : 0];
  const amount = AMOUNT_OF[action.kind] ? ` ${formatChips(AMOUNT_OF[action.kind](action))}` : '';
  return `${verb}${amount}${action.isAllIn ? ' (all-in)' : ''}${action.isAuto ? ' (auto)' : ''}`;
}
