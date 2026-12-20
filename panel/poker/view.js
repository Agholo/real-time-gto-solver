// Poker view: session totals, a net-result chart and a readable hand history.

import { formatTime } from '../decode.js';
import { downloadText, el } from '../dom.js';
import { renderCard } from './card-view.js';
import { handTypeName } from './cards.js';
import { renderNetChart } from './chart.js';
import { formatChips, formatSignedChips } from './format.js';
import { toHandHistory } from './hand-history.js';
import { createPlayersTable } from './players-table.js';
import { createPractice } from './practice-view.js';
import { practiceSpots } from './practice.js';
import { gatherSessions } from './profile/all-sessions.js';
import { renderPlayers } from './profile/players-view.js';
import { computeProfiles } from './profile/profile-stats.js';
import { renderReplay } from './replay-view.js';
import { replaySteps, STREET_OF_ROUND } from './replay.js';
import { decisionsOf } from './review/decision.js';
import { findLeaks } from './review/leaks.js';
import { renderRangeChart } from './review/range-chart-view.js';
import { chartFor, preflopSpots } from './review/range-chart.js';
import { describeFit, tableProfile } from './review/table-fit.js';
import { createReviewControls } from './review/review-controls.js';
import { describeDecision, renderHandReview, renderReviewPanel } from './review/review-view.js';
import { computePlayerStats } from './stats.js';
import { userKeyOf } from './tracker.js';

const MAX_HANDS_SHOWN = 200;
const STATUS_LABEL = { watching: 'Watching', playing: 'In progress', unknown: 'Result unknown' };
const EMPTY_TEXT = 'No hands yet. A hand appears here once its first deal is captured.';
const TABS = [['table', 'Table'], ['players', 'Players'], ['gtopen', 'GTOpen']];

/**
 * @param {HTMLElement} container
 * @param {ReturnType<import('./tracker.js').createPokerTracker>} tracker
 * @param {ReturnType<import('./review/review.js').createHandReviewer>} reviewer
 * @param {{ onReviewChange?: () => void, getOtherSessions?: () => object[] }} [options] `onReviewChange`: a
 *   hand's review was added or changed. `getOtherSessions`: the saved sessions other than this one, for
 *   the players' numbers over all of them.
 */
export function createPokerView(container, tracker, reviewer, { onReviewChange = () => {}, getOtherSessions = () => [] } = {}) {
  // Finished hands never change, so their rows are built once.
  let rowCache = new WeakMap();
  let cachedIdentity = tracker.getIdentityVersion();
  let exportNote = '';
  let activeTab = 'table';
  // Whether the Players tab counts this session alone or every saved one with it.
  let isAllSessions = false;
  // Whether the Players tab lists only the players at the table now, or everybody met.
  let isTableOnly = true;
  // The folding sections opened in the Players tab, which a redraw must leave open.
  const openPlayerSections = new Set();
  // The leak whose hands the hand history is narrowed to, or null for every hand.
  let pickedLeakKey = null;
  // The preflop spot the chart of starting hands is drawn for; the one met most often until one is picked.
  let pickedSpotKey = null;
  // The hand being walked through step by step, and the step shown; null while none is.
  let replay = null;
  // The chart folds away; a redraw must leave it as the player left it.
  let isRangeChartOpen = false;

  function keepOpen(details) {
    details.open = isRangeChartOpen;
    details.addEventListener('toggle', () => {
      isRangeChartOpen = details.open;
    });
    return details;
  }
  const reviewControls = createReviewControls({
    tracker,
    reviewer,
    onChange: (hand) => {
      if (hand) {
        rowCache.delete(hand);
        onReviewChange();
      }
      render();
    },
  });

  function nameOf(playerId) {
    if (tracker.isHero(playerId)) return 'You';
    return tracker.playerName(playerId) ?? `Player ${playerId.split('_')[0].slice(-4)}`;
  }

  const practice = createPractice({
    getSpots: () => practiceSpots(tracker.getHands(), tracker.isHero, reviewer.get),
    words: { nameOf, isHero: tracker.isHero, describeAction },
    onChange: render,
  });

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
    const leaks = findLeaks(hands, reviewer.get);
    const pickedLeak = leaks.find((leak) => leak.key === pickedLeakKey) ?? null;
    const tabContent = {
      table: () => renderTableTab(hands, pickedLeak),
      players: () => renderPlayersTab(hands),
      gtopen: () => renderGtopenTab(hands, leaks, pickedLeak),
    };
    container.replaceChildren(renderTabs(), ...renderNameHint(hands), ...tabContent[activeTab]());
  }

  // The table itself: the session's totals and chart, the players' basic numbers, and every hand.
  function renderTableTab(hands, pickedLeak) {
    const summary = tracker.getSummary();
    const playerStats = computePlayerStats(hands);
    return [
      renderTiles(summary),
      ...renderChartSection(summary.series),
      ...(playerStats.length > 0 ? [playersTable.render(playerStats)] : []),
      renderHandList(pickedLeak?.hands ?? hands, pickedLeak),
    ];
  }

  // Everything that comes from GTOpen: the review and its controls, the leaks, the preflop chart, practice.
  function renderGtopenTab(hands, leaks, pickedLeak) {
    const spots = preflopSpots(hands, reviewer.get);
    const table = tableProfile(hands, tracker.isHero);
    const spotKey = spots.some((spot) => spot.key === pickedSpotKey) ? pickedSpotKey : (spots[0]?.key ?? null);
    return [
      renderReviewPanel({
        hands,
        reviewOf: reviewer.get,
        note: reviewControls.getNote(),
        tableNote: table ? describeFit(table, reviewer.getOpenGame()) : '',
        controls: reviewControls.render(),
        leaks,
        pickedLeakKey: pickedLeak?.key ?? null,
        // The hands of a leak are in the hand history, which is on the Table tab.
        onPickLeak: (leak) => {
          pickedLeakKey = leak.key;
          activeTab = 'table';
          render();
          container.querySelector('.hands')?.scrollIntoView({ block: 'start' });
        },
      }),
      ...renderRangeChart({
        spots,
        pickedSpotKey: spotKey,
        cells: spotKey ? chartFor(hands, reviewer.get, spotKey) : new Map(),
        onPickSpot: (key) => {
          pickedSpotKey = key;
          isRangeChartOpen = true;
          render();
        },
      }).map(keepOpen),
      ...practice.render(),
    ];
  }

  // Two choices on top of the tab: who is listed, and over which hands their numbers are counted.
  function renderPlayersTab(hands) {
    const others = getOtherSessions();
    const all = isAllSessions && others.length > 0 ? gatherSessions(hands, others) : null;
    const profiles = computeProfiles(all ? all.hands : hands);
    const listed = isTableOnly ? profiles.filter(({ playerId }) => tracker.isSeated(playerId)) : profiles;
    const switches = el('div', { class: 'player-switches' }, [
      renderSwitch('Players listed', [[true, 'On this table'], [false, 'All players']], isTableOnly, (isOn) => {
        isTableOnly = isOn;
      }),
      // Offered once there is another saved session to count with this one.
      ...(others.length > 0
        ? [
            renderSwitch('Hands counted', [[false, 'This session'], [true, `All ${others.length + 1} sessions`]], isAllSessions, (isOn) => {
              isAllSessions = isOn;
            }),
          ]
        : []),
    ]);
    if (isTableOnly && listed.length === 0) {
      return [switches, el('p', { class: 'placeholder poker-empty', text: 'Nobody at the table has finished a hand in these hands yet. All players lists everybody met.' })];
    }
    return [
      switches,
      ...(all ? [el('p', { class: 'note', text: `Counted over ${all.sessions} sessions and ${all.hands.length} hands.` })] : []),
      ...renderPlayers({
        profiles: listed,
        // A player this session has not met is known by the name an earlier one saw.
        nameOf: all ? (playerId) => (tracker.isHero(playerId) || all.isHero(playerId) ? 'You' : (tracker.playerName(playerId) ?? all.nameOf(playerId) ?? nameOf(playerId))) : nameOf,
        isHero: all ? (playerId) => tracker.isHero(playerId) || all.isHero(playerId) : tracker.isHero,
        openSections: openPlayerSections,
      }),
    ];
  }

  // A row of buttons of which one is on; picking another sets it and draws the tab again.
  function renderSwitch(label, choices, chosen, onPick) {
    const buttons = choices.map(([value, text]) => {
      const button = el('button', { type: 'button', text, 'aria-pressed': String(value === chosen) });
      button.addEventListener('click', () => {
        onPick(value);
        render();
      });
      return button;
    });
    return el('div', { class: 'tabs', role: 'group', 'aria-label': label }, buttons);
  }

  // The table names its players when they sit down. Anybody seated before recording began stays a number
  // until the game sends that again, which a reload of the page makes it do.
  function renderNameHint(hands) {
    const unnamed = new Set();
    for (const hand of hands) {
      for (const playerId of hand.playerIds) {
        if (!tracker.isHero(playerId) && tracker.playerName(playerId) === null) unnamed.add(userKeyOf(playerId));
      }
    }
    if (unnamed.size === 0) return [];
    const who = unnamed.size === 1 ? 'One player has' : `${unnamed.size} players have`;
    return [el('p', { class: 'note', text: `${who} no name yet, only a number: they sat down before recording began. Press Reload page in the toolbar and the table names everyone again; the hands recorded so far keep their numbers and get the names too.` })];
  }

  function renderTabs() {
    const buttons = TABS.map(([tab, label]) => {
      const button = el('button', { type: 'button', text: label, 'aria-pressed': String(tab === activeTab) });
      button.addEventListener('click', () => {
        activeTab = tab;
        render();
      });
      return button;
    });
    return el('div', { class: 'tabs', role: 'group', 'aria-label': 'Part of the Poker view' }, buttons);
  }

  function renderHandList(hands, pickedLeak) {
    const shown = hands.slice(-MAX_HANDS_SHOWN).reverse();
    const rows = shown.map(rowFor);
    if (hands.length > shown.length) {
      rows.push(el('p', { class: 'note', text: `Showing the latest ${MAX_HANDS_SHOWN} of ${hands.length} hands.` }));
    }
    const leakNote = pickedLeak ? [renderLeakNote(pickedLeak)] : [];
    return el('section', { class: 'hands', 'aria-label': 'Hand history' }, [
      el('div', { class: 'hands-head' }, [
        el('h2', { class: 'poker-heading', text: 'Hand history' }),
        el('span', { class: 'hands-tools' }, [renderExportButton()]),
      ]),
      ...(exportNote ? [el('p', { class: 'note', role: 'status', text: exportNote })] : []),
      ...leakNote,
      ...rows,
    ]);
  }

  function renderLeakNote(leak) {
    const showAll = el('button', { type: 'button', class: 'export-hands', text: 'Show all hands' });
    showAll.addEventListener('click', () => {
      pickedLeakKey = null;
      render();
    });
    return el('p', { class: 'note leak-note' }, [`Only the hands of one leak. ${leak.position}: ${leak.text}. `, showAll]);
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

  // Opens the replay of a hand, moves it to another step, or closes it (no hand).
  function showReplay(hand, index = 0) {
    for (const changed of [replay?.hand, hand]) if (changed) rowCache.delete(changed);
    replay = hand ? { hand, index } : null;
    render();
    // The redraw made a new element; the arrow keys go to the one that has the focus.
    container.querySelector('.replay')?.focus({ preventScroll: true });
  }

  function renderReplayOf(hand) {
    const review = reviewer.get(hand);
    const isReviewed = review?.status === 'reviewed';
    return renderReplay({
      hand,
      steps: replaySteps(hand, tracker.isHero, isReviewed ? decisionsOf(review) : []),
      index: replay.index,
      nameOf,
      isHero: tracker.isHero,
      describeAction,
      describeDecision: (decision) => describeDecision(decision, review.handClass),
      onStep: (index) => showReplay(hand, index),
      onClose: () => showReplay(null),
    });
  }

  function renderReplayButton(hand) {
    const button = el('button', { type: 'button', class: 'export-hands', text: 'Replay', title: 'Walk through this hand one action at a time' });
    button.addEventListener('click', () => showReplay(hand));
    return button;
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
        ...(hand.finished && replay?.hand !== hand ? [renderReplayButton(hand)] : []),
      ]),
      ...(replay?.hand === hand ? [renderReplayOf(hand)] : renderHandBody(hand)),
    ]);
  }

  function renderHandBody(hand) {
    return [
      renderTable(hand),
      renderStacks(hand),
      el('ol', { class: 'streets' }, hand.streets.filter(hasContent).map(renderStreet)),
      ...renderOutcome(hand),
      ...renderHandReview(reviewer.get(hand)),
    ];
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
      el('span', { class: 'label street-name', text: STREET_OF_ROUND[street.round] ?? `Round ${street.round}` }),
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
    handsChanged: reviewControls.handsChanged,
  };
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
