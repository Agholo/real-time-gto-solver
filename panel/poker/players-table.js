// Sortable table of per-player session stats.

import { el } from '../dom.js';
import { formatChips, formatSignedChips } from './format.js';

const DEFAULT_SORT = { key: 'hands', isDescending: true };
const LEGEND =
  'Stack now: chips in front of the player at the table. ' +
  'VPIP: hands where the player chose to put chips in before the flop. PFR: hands raised before the flop. ' +
  'Aggression: share of their actions that were a bet or raise. Percentages from only a few hands say little.';

const share = (part, whole) => (whole > 0 ? part / whole : null);
const formatShare = (value) => (value === null ? '—' : `${Math.round(value * 100)}%`);

/**
 * `value` drives sorting, `text` is what the cell shows, `detail` is the hover text.
 * @type {{ key: string, label: string, isNumeric: boolean, value: (stats: object) => number | string | null,
 *   text?: (stats: object) => string, detail?: (stats: object) => string }[]}
 */
const COLUMNS = [
  { key: 'hands', label: 'Hands', isNumeric: true, value: (stats) => stats.hands },
  {
    key: 'vpip',
    label: 'VPIP',
    isNumeric: true,
    value: (stats) => share(stats.vpipHands, stats.hands),
    text: (stats) => formatShare(share(stats.vpipHands, stats.hands)),
    detail: (stats) => `${stats.vpipHands} of ${stats.hands} hands`,
  },
  {
    key: 'pfr',
    label: 'PFR',
    isNumeric: true,
    value: (stats) => share(stats.pfrHands, stats.hands),
    text: (stats) => formatShare(share(stats.pfrHands, stats.hands)),
    detail: (stats) => `${stats.pfrHands} of ${stats.hands} hands`,
  },
  {
    key: 'aggression',
    label: 'Aggression',
    isNumeric: true,
    value: (stats) => share(stats.aggressiveActions, stats.decisions),
    text: (stats) => formatShare(share(stats.aggressiveActions, stats.decisions)),
    detail: (stats) => `${stats.aggressiveActions} bets or raises in ${stats.decisions} actions`,
  },
  {
    key: 'sawFlop',
    label: 'Saw flop',
    isNumeric: true,
    value: (stats) => share(stats.sawFlopHands, stats.hands),
    text: (stats) => formatShare(share(stats.sawFlopHands, stats.hands)),
    detail: (stats) => `${stats.sawFlopHands} of ${stats.hands} hands`,
  },
  { key: 'showdowns', label: 'Showdowns', isNumeric: true, value: (stats) => stats.showdowns },
  { key: 'handsWon', label: 'Won', isNumeric: true, value: (stats) => stats.handsWon },
  {
    key: 'net',
    label: 'Net chips',
    isNumeric: true,
    value: (stats) => stats.net,
    text: (stats) => formatSignedChips(stats.net),
  },
];

/**
 * @param {object} options
 * @param {(playerId: string) => string} options.nameOf
 * @param {(playerId: string) => boolean} options.isHero
 * @param {(playerId: string) => number | null} options.stackOf chips in front of a seated player, null once they left
 * @param {() => void} options.onSortChange
 */
export function createPlayersTable({ nameOf, isHero, stackOf, onSortChange }) {
  let sort = DEFAULT_SORT;
  const nameColumn = { key: 'name', label: 'Player', isNumeric: false, value: (stats) => nameOf(stats.playerId) };
  const stackColumn = {
    key: 'stack',
    label: 'Stack now',
    isNumeric: true,
    value: (stats) => stackOf(stats.playerId),
    text: (stats) => (stackOf(stats.playerId) === null ? 'left' : formatChips(stackOf(stats.playerId))),
  };
  const columns = [nameColumn, stackColumn, ...COLUMNS];

  function sortBy(column) {
    // Numbers start high-to-low, names A-to-Z; a second click reverses.
    const isSameColumn = sort.key === column.key;
    sort = { key: column.key, isDescending: isSameColumn ? !sort.isDescending : column.isNumeric };
    onSortChange();
  }

  function sorted(rows) {
    const column = columns.find((candidate) => candidate.key === sort.key);
    const direction = sort.isDescending ? -1 : 1;
    return [...rows].sort((left, right) => {
      const leftValue = column.value(left);
      const rightValue = column.value(right);
      // A player with no value for the column (no actions yet) stays last in either direction.
      if (leftValue === null || rightValue === null) return (leftValue === null) - (rightValue === null);
      return direction * compare(leftValue, rightValue);
    });
  }

  function renderHeader(column) {
    const isSorted = sort.key === column.key;
    const button = el('button', { type: 'button', class: 'sort', text: column.label });
    button.addEventListener('click', () => sortBy(column));
    const ariaSort = isSorted ? (sort.isDescending ? 'descending' : 'ascending') : 'none';
    return el('th', { scope: 'col', class: column.isNumeric ? 'numeric' : '', 'aria-sort': ariaSort }, [button]);
  }

  function renderRow(stats) {
    const cells = columns.map((column) => {
      const text = column.text ? column.text(stats) : String(column.value(stats));
      const attributes = { class: column.isNumeric ? 'numeric' : '', text };
      if (column.detail) attributes.title = column.detail(stats);
      return column.key === 'name' ? el('th', { scope: 'row', text }) : el('td', attributes);
    });
    return el('tr', { class: isHero(stats.playerId) ? 'player-hero' : '' }, cells);
  }

  return {
    /** @param {import('./stats.js').PlayerStats[]} rows */
    render(rows) {
      return el('section', { class: 'players' }, [
        el('h2', { class: 'poker-heading', text: 'Players this session' }),
        el('div', { class: 'table-scroll' }, [
          el('table', { class: 'players-table' }, [
            el('thead', {}, [el('tr', {}, columns.map(renderHeader))]),
            el('tbody', {}, sorted(rows).map(renderRow)),
          ]),
        ]),
        el('p', { class: 'note', text: LEGEND }),
      ]);
    },
  };
}

function compare(left, right) {
  return typeof left === 'string' ? left.localeCompare(right) : left - right;
}
