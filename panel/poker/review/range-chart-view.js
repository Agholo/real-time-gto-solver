// Draws the preflop chart: the 13 by 13 grid of starting hands for one spot.

import { el } from '../../dom.js';
import { actionGroup } from './decision.js';
import { HAND_GRID } from './range-chart.js';

const DID = { fold: 'folded', call: 'called', raise: 'raised' };
const formatShare = (share) => `${Math.round(share * 100)}%`;

/**
 * @param {object} options
 * @param {ReturnType<import('./range-chart.js').preflopSpots>} options.spots
 * @param {string} options.pickedSpotKey
 * @param {Map<string, import('./range-chart.js').ChartCell>} options.cells
 * @param {(spotKey: string) => void} options.onPickSpot
 * @returns {Node[]} nothing while no spot is known
 */
export function renderRangeChart({ spots, pickedSpotKey, cells, onPickSpot }) {
  if (spots.length === 0) return [];
  const select = el('select', { 'aria-label': 'Preflop spot' }, spots.map((spot) =>
    el('option', { value: spot.key, text: `${spot.position} · ${spot.choices} · ${spot.times === 1 ? 'once' : `${spot.times} times`}` }),
  ));
  select.value = pickedSpotKey;
  select.addEventListener('change', () => onPickSpot(select.value));

  const rows = HAND_GRID.map((row) => el('tr', {}, row.map((handClass) => renderCell(handClass, cells.get(handClass)))));
  return [
    el('details', { class: 'range-chart' }, [
      el('summary', { class: 'poker-heading', text: 'Your preflop play by starting hand' }),
      el('label', { class: 'check' }, ['Spot ', select]),
      el('table', { class: 'hand-grid' }, [el('tbody', {}, rows)]),
      el('p', { class: 'note', text: 'A coloured square is a hand you played in this spot: blue for a fold, green for a call, orange for a raise. The strip under it is how the solve plays that hand. A red frame marks a hand that cost you. Point at a square for the numbers.' }),
    ]),
  ];
}

/** @param {import('./range-chart.js').ChartCell | undefined} cell */
function renderCell(handClass, cell) {
  if (!cell) return el('td', { class: 'grid-cell' }, [handClass]);
  const strip = (cell.solverMix ?? []).map(({ kind, share }) => {
    const part = el('span', { class: 'mix-segment', 'data-kind': actionGroup(kind) });
    part.style.flexGrow = String(share);
    return part;
  });
  return el('td', { class: cell.mistakes > 0 ? 'grid-cell grid-cell-costly' : 'grid-cell', 'data-played': cell.mostPlayed, title: describeCell(handClass, cell) }, [
    handClass,
    el('span', { class: 'grid-strip' }, strip),
  ]);
}

function describeCell(handClass, cell) {
  const played = Object.entries(cell.played).filter(([, times]) => times > 0).map(([group, times]) => `${DID[group]} ${times === 1 ? 'once' : `${times} times`}`).join(', ');
  const solve = cell.solverMix ? `The solve: ${cell.solverMix.map(({ label, share }) => `${label} ${formatShare(share)}`).join(', ')}.` : 'The solve does not bring this hand here.';
  const cost = cell.mistakes > 0 ? ` Cost ${cell.cost.toFixed(2)} bb.` : '';
  return `${handClass}: you ${played}. ${solve}${cost}`;
}
