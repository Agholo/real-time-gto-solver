// The Players tab: one card per player with their type, how to play against it, the
// habits their numbers show, and every number with its sample behind it.

import { el } from '../../dom.js';
import { renderCard } from '../card-view.js';
import { formatChips, formatSignedChips } from '../format.js';
import { classify, habitsOf, HANDS_FOR_FIRM_TYPE, MIN_HANDS_FOR_TYPE } from './player-type.js';
import { rateOf } from './profile-stats.js';

const STAT_LABELS = [
  ['vpip', 'VPIP', 'Hands where they chose to put chips in before the flop'],
  ['pfr', 'PFR', 'Hands they raised before the flop'],
  ['threeBet', '3-bet', 'Re-raised when facing one raise before the flop'],
  ['foldToThreeBet', 'Fold to 3-bet', 'Folded their open to a re-raise'],
  ['steal', 'Steal', 'Raised from the cutoff, button or small blind when nobody had entered'],
  ['foldToSteal', 'Fold to steal', 'Folded a blind to such a raise'],
  ['cbet', 'C-bet', 'Bet the flop after being the last to raise before it'],
  ['foldToCbet', 'Fold to c-bet', 'Folded the flop to that bet'],
  ['turnBarrel', 'Turn barrel', 'Bet the turn after betting the flop'],
  ['riverBarrel', 'River barrel', 'Bet the river after betting flop and turn'],
  ['checkRaise', 'Check-raise', 'Raised after checking, when someone then bet'],
  ['aggression', 'Aggression', 'Bets and raises out of every bet, raise, call and fold after the flop'],
  ['wtsd', 'Went to showdown', 'Reached showdown out of the flops they saw'],
  ['wsd', 'Won at showdown', 'Won out of the showdowns they reached'],
];

const percent = (rate) => (rate === null ? '—' : `${Math.round(rate * 100)}%`);

/**
 * @param {object} options
 * @param {import('./profile-stats.js').PlayerProfile[]} options.profiles
 * @param {(playerId: string) => string} options.nameOf
 * @param {(playerId: string) => boolean} options.isHero
 * @param {(playerId: string) => number | null} options.stackOf chips in front of a seated player, null for one
 *   who is not at the table
 * @param {Set<string>} options.openSections the folding sections the player has opened, by key. The tab is
 *   drawn again with every table message, and a section must stay as it was left; this set is updated as
 *   sections are opened and closed.
 * @returns {Node[]}
 */
export function renderPlayers({ profiles, nameOf, isHero, stackOf, openSections }) {
  if (profiles.length === 0) return [el('p', { class: 'placeholder poker-empty', text: 'No finished hands yet. Players appear here after the first one.' })];
  // The others first, the player seen in most hands on top; the player's own numbers last.
  const ordered = [...profiles.filter(({ playerId }) => !isHero(playerId)), ...profiles.filter(({ playerId }) => isHero(playerId))];
  return [
    el('p', { class: 'note', text: `A type needs ${MIN_HANDS_FOR_TYPE} hands and is an early read until ${HANDS_FOR_FIRM_TYPE}. The notes are rules of thumb for anybody with those numbers; the fewer the hands, the less they mean.` }),
    ...ordered.map((profile) =>
      renderPlayer(profile, { name: nameOf(profile.playerId), isPlayer: isHero(profile.playerId), stack: stackOf(profile.playerId) }, openSections),
    ),
  ];
}

// A folding section that opens as the player left it and tells the set when that changes.
function renderSection(key, openSections, summary, content) {
  const details = el('details', { class: 'player-numbers' }, [el('summary', { text: summary }), ...content]);
  details.open = openSections.has(key);
  details.addEventListener('toggle', () => {
    if (details.open) openSections.add(key);
    else openSections.delete(key);
  });
  return details;
}

function renderPlayer(profile, { name, isPlayer, stack }, openSections) {
  const { type, confidence } = classify(profile);
  const hands = `${profile.hands} ${profile.hands === 1 ? 'hand' : 'hands'}`;
  const typeText = { none: `No type yet · ${hands}`, early: `${type?.label} · early read, ${hands}`, firm: `${type?.label} · ${hands}` }[confidence];
  return el('article', { class: 'hand player-card', 'data-confidence': confidence }, [
    el('header', { class: 'hand-head' }, [
      el('h3', { class: 'hand-title', text: name }),
      el('span', { class: 'player-type', text: typeText }),
      el('span', { class: 'hand-meta', text: stack === null ? '' : `Stack ${formatChips(stack)}` }),
      el('span', { class: 'hand-result', title: 'Chips won or lost over the hands counted', text: formatSignedChips(profile.net) }),
    ]),
    ...renderAdvice(profile, type, isPlayer),
    renderNumbers(profile, openSections),
    ...renderShowdowns(profile, openSections),
  ]);
}

function renderAdvice(profile, type, isPlayer) {
  if (isPlayer) return [el('p', { class: 'note', text: 'Your own numbers: this is how you look to the table.' })];
  const habits = habitsOf(profile);
  return [
    ...(type ? [el('p', { class: 'player-advice' }, [el('strong', { text: 'How to play against them: ' }), type.advice])] : []),
    ...(habits.length > 0
      ? [
          el('ul', { class: 'review-decisions' }, habits.map((habit) =>
            el('li', { class: 'decision' }, [
              el('strong', { text: `${habit.name} ${habit.value}` }),
              ` ${habit.note}${habit.isThin ? ' (Thin sample.)' : ''}`,
            ]),
          )),
        ]
      : []),
  ];
}

function renderNumbers({ userKey, stats, sizing }, openSections) {
  const rows = STAT_LABELS.map(([key, label, title]) =>
    el('tr', { title }, [
      el('th', { scope: 'row', text: label }),
      el('td', { class: 'numeric', text: percent(rateOf(stats[key])) }),
      el('td', { class: 'numeric', text: `${stats[key].made} of ${stats[key].chances}` }),
    ]),
  );
  rows.push(
    el('tr', { title: 'The size of their bets after the flop, as a share of the pot' }, [
      el('th', { scope: 'row', text: 'Average bet' }),
      el('td', { class: 'numeric', text: sizing.bets > 0 ? `${Math.round((sizing.shareOfPot / sizing.bets) * 100)}% of pot` : '—' }),
      el('td', { class: 'numeric', text: `${sizing.bets} ${sizing.bets === 1 ? 'bet' : 'bets'}` }),
    ]),
  );
  return renderSection(`${userKey}|numbers`, openSections, 'All numbers', [
    el('table', { class: 'players-table trend-table' }, [
      el('thead', {}, [el('tr', {}, ['Stat', 'How often', 'Sample'].map((text, index) => el('th', { scope: 'col', class: index === 0 ? '' : 'numeric', text })))]),
      el('tbody', {}, rows),
    ]),
  ]);
}

function renderShowdowns({ userKey, showdowns }, openSections) {
  if (showdowns.length === 0) return [];
  return [
    renderSection(`${userKey}|showdowns`, openSections, `Hands they showed (${showdowns.length})`, [
      el('ul', { class: 'review-decisions' }, showdowns.map((shown) =>
        el('li', { class: 'decision' }, [
          `Hand ${shown.handNumber} `,
          ...shown.cards.map(renderCard),
          ` ${shown.line}. ${shown.hasWon ? 'Won.' : 'Lost.'}`,
        ]),
      )),
    ]),
  ];
}
