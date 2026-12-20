// Line chart of the player's running net result, one point per hand played.

import { el } from '../dom.js';
import { formatChips, formatSignedChips } from './format.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const WIDTH = 640;
const HEIGHT = 180;
const PLOT = { left: 56, right: WIDTH - 76, top: 16, bottom: HEIGHT - 28 };
const MARKER_RADIUS = 4;
const HIT_RADIUS = 12;
const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function svg(tag, attributes = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/**
 * @param {{ handNumber: number, delta: number, total: number }[]} series
 * @returns {HTMLElement}
 */
export function renderNetChart(series) {
  // The line starts from zero, before the first hand.
  const points = [{ handNumber: null, delta: 0, total: 0 }, ...series];
  const totals = points.map((point) => point.total);
  const low = Math.min(...totals);
  const high = Math.max(...totals);
  const span = high - low || 1;

  const xOf = (index) => PLOT.left + ((PLOT.right - PLOT.left) * index) / (points.length - 1);
  const yOf = (total) => PLOT.bottom - ((PLOT.bottom - PLOT.top) * (total - low)) / span;

  const tooltip = el('div', { class: 'chart-tooltip', role: 'status' });
  tooltip.hidden = true;
  const showTooltip = (point, index) => {
    tooltip.textContent = `Hand ${point.handNumber}: ${formatSignedChips(point.delta)} · Total ${formatSignedChips(point.total)}`;
    tooltip.style.left = `${(xOf(index) / WIDTH) * 100}%`;
    tooltip.style.top = `${(yOf(point.total) / HEIGHT) * 100}%`;
    tooltip.hidden = false;
  };
  const hideTooltip = () => {
    tooltip.hidden = true;
  };

  const gridValues = [...new Set([high, 0, low])];
  const grid = gridValues.flatMap((value) => [
    svg('line', { class: value === 0 ? 'chart-zero' : 'chart-grid', x1: PLOT.left, x2: PLOT.right, y1: yOf(value), y2: yOf(value) }),
    svg('text', { class: 'chart-axis', x: PLOT.left - 8, y: yOf(value) + 4, 'text-anchor': 'end' }, [compactNumber.format(value)]),
  ]);

  const line = svg('polyline', {
    class: 'chart-line',
    points: points.map((point, index) => `${xOf(index)},${yOf(point.total)}`).join(' '),
  });

  const markers = series.flatMap((point, seriesIndex) => {
    const index = seriesIndex + 1;
    const hit = svg('circle', {
      class: 'chart-hit',
      cx: xOf(index),
      cy: yOf(point.total),
      r: HIT_RADIUS,
      tabindex: 0,
      role: 'img',
      'aria-label': `Hand ${point.handNumber}: ${formatSignedChips(point.delta)}, total ${formatSignedChips(point.total)}`,
    });
    hit.addEventListener('pointerenter', () => showTooltip(point, index));
    hit.addEventListener('pointerleave', hideTooltip);
    hit.addEventListener('focus', () => showTooltip(point, index));
    hit.addEventListener('blur', hideTooltip);
    return [svg('circle', { class: 'chart-marker', cx: xOf(index), cy: yOf(point.total), r: MARKER_RADIUS }), hit];
  });

  const last = points.at(-1);
  const endLabel = svg('text', { class: 'chart-end', x: xOf(points.length - 1) + 10, y: yOf(last.total) + 4 }, [
    formatSignedChips(last.total),
  ]);
  const xLabels = [
    svg('text', { class: 'chart-axis', x: xOf(0), y: HEIGHT - 8, 'text-anchor': 'middle' }, ['Start']),
    svg('text', { class: 'chart-axis', x: xOf(points.length - 1), y: HEIGHT - 8, 'text-anchor': 'middle' }, [
      `Hand ${last.handNumber}`,
    ]),
  ];

  const chart = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'group', 'aria-label': chartSummary(series) }, [
    ...grid,
    line,
    ...markers,
    endLabel,
    ...xLabels,
  ]);
  return el('div', { class: 'chart' }, [chart, tooltip]);
}

function chartSummary(series) {
  const last = series.at(-1);
  return `Net chips after each of ${series.length} hands. Final total ${formatChips(last.total)}.`;
}
