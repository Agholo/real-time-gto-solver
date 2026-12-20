// The trend page: every saved session in one table, with what the mistakes cost in each
// drawn as a bar, and the biggest leaks then and now.

import { el } from '../../dom.js';
import { leakTrend, sessionTrend } from './trend.js';

const DATE_FORMAT = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
const DIRECTION_TEXT = { better: 'Getting better', worse: 'Getting worse', same: 'No clear change' };

const formatBb = (amount) => `${amount.toFixed(2)} bb`;
const formatSignedBb = (amount) => `${amount > 0 ? '+' : ''}${amount.toFixed(1)} bb`;
const numeric = (text) => el('td', { class: 'numeric', text });

/**
 * @param {import('./session.js').SavedSession[]} sessions
 * @returns {Node[]}
 */
export function renderTrend(sessions) {
  const points = sessionTrend(sessions);
  const highest = Math.max(0, ...points.map((point) => point.costPer100 ?? 0));
  const rows = points.map((point) =>
    el('tr', {}, [
      el('th', { scope: 'row', text: new Date(point.startedAt).toLocaleString(undefined, DATE_FORMAT) }),
      numeric(String(point.handsPlayed)),
      numeric(point.netBb === null ? '—' : formatSignedBb(point.netBb)),
      numeric(String(point.reviewed)),
      numeric(point.costPer100 === null ? '—' : formatBb(point.costPer100)),
      el('td', { class: 'trend-bar-cell' }, point.costPer100 === null ? [] : [renderBar(point.costPer100, highest)]),
    ]),
  );
  const headings = ['Session', 'Hands', 'Result', 'Reviewed', 'Cost per 100 hands', ''];
  return [
    el('section', { class: 'players', 'aria-label': 'Sessions over time' }, [
      el('h2', { class: 'poker-heading', text: 'What your mistakes cost, session by session' }),
      el('table', { class: 'players-table trend-table' }, [
        el('thead', {}, [el('tr', {}, headings.map((text, index) => el('th', { scope: 'col', class: index === 0 ? '' : 'numeric', text })))]),
        el('tbody', {}, rows),
      ]),
      el('p', { class: 'note', text: 'Oldest first. Cost per 100 hands: big blinds given up against the solve in every 100 hands reviewed. A session with few reviewed hands says little.' }),
    ]),
    ...renderLeakTrend(leakTrend(sessions)),
  ];
}

// The bar's length is the cost against the costliest session's.
function renderBar(cost, highest) {
  const bar = el('span', { class: 'trend-bar', title: `${formatBb(cost)} per 100 hands` });
  bar.style.width = `${highest > 0 ? Math.max(2, (cost / highest) * 100) : 0}%`;
  return bar;
}

function renderLeakTrend(leaks) {
  if (leaks.length === 0) return [];
  const rows = leaks.map((leak) =>
    el('li', { class: 'leak-trend', 'data-direction': leak.direction }, [
      el('span', { class: 'leak-text' }, [el('strong', { text: leak.position }), `: ${leak.text}`]),
      el('span', { class: 'leak-count', text: `${formatBb(leak.before)} before, ${formatBb(leak.now)} in the newest session` }),
      el('span', { class: 'leak-cost', text: DIRECTION_TEXT[leak.direction] }),
    ]),
  );
  return [
    el('section', { 'aria-label': 'Leaks over time' }, [
      el('h2', { class: 'poker-heading', text: 'Your biggest leaks, then and now (per 100 hands)' }),
      el('ol', { class: 'leak-list' }, rows),
    ]),
  ];
}
