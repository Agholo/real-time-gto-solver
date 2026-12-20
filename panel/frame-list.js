// Windowed frame list: only the rows in view exist in the DOM, so tens of
// thousands of frames stay cheap to scroll.

import { el } from './dom.js';
import { formatGap, formatSize, formatTime, previewOf } from './decode.js';

const ROW_HEIGHT = 24;
const OVERSCAN_ROWS = 8;
const DIRECTION = {
  sent: { symbol: '↑', label: 'Sent' },
  received: { symbol: '↓', label: 'Received' },
  error: { symbol: '!', label: 'Error' },
};

/**
 * @param {{ scroller: HTMLElement, spacer: HTMLElement, rows: HTMLElement, onSelect: (frame: object) => void }} options
 */
export function createFrameList({ scroller, spacer, rows, onSelect }) {
  let frames = [];
  let selectedId = null;
  let renderQueued = false;
  let stickToBottom = true;

  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(render);
  }

  function render() {
    renderQueued = false;
    spacer.style.height = `${frames.length * ROW_HEIGHT}px`;
    if (stickToBottom) scroller.scrollTop = scroller.scrollHeight;

    const top = scroller.scrollTop;
    const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - OVERSCAN_ROWS);
    const last = Math.min(frames.length, Math.ceil((top + scroller.clientHeight) / ROW_HEIGHT) + OVERSCAN_ROWS);
    rows.style.transform = `translateY(${first * ROW_HEIGHT}px)`;
    rows.replaceChildren(...frames.slice(first, last).map(renderRow));
  }

  function renderRow(frame) {
    const direction = DIRECTION[frame.direction];
    const isSelected = frame.id === selectedId;
    return el(
      'div',
      {
        class: `row row-${frame.direction}`,
        role: 'option',
        id: rowId(frame.id),
        'aria-selected': String(isSelected),
        'data-id': frame.id,
      },
      [
        el('span', { class: 'cell cell-direction', text: direction.symbol, 'aria-label': direction.label }),
        el('span', { class: 'cell cell-time', text: formatTime(frame.at) }),
        el('span', { class: 'cell cell-gap', text: frame.sinceLast === null ? '' : `+${formatGap(frame.sinceLast)}` }),
        el('span', { class: 'cell cell-size', text: frame.direction === 'error' ? '' : formatSize(frame.size) }),
        el('span', { class: 'cell cell-preview', text: previewOf(frame) }),
      ],
    );
  }

  // Frame ids only ever increase, so the list is sorted by id.
  function indexOfId(id) {
    let low = 0;
    let high = frames.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (frames[middle].id === id) return middle;
      if (frames[middle].id < id) low = middle + 1;
      else high = middle - 1;
    }
    return -1;
  }

  function select(frame) {
    selectedId = frame.id;
    scroller.setAttribute('aria-activedescendant', rowId(frame.id));
    onSelect(frame);
    queueRender();
  }

  function scrollIntoView(index) {
    const rowTop = index * ROW_HEIGHT;
    const rowBottom = rowTop + ROW_HEIGHT;
    if (rowTop < scroller.scrollTop) scroller.scrollTop = rowTop;
    else if (rowBottom > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = rowBottom - scroller.clientHeight;
    }
  }

  function moveSelection(step) {
    if (frames.length === 0) return;
    const current = selectedId === null ? -1 : indexOfId(selectedId);
    const fallback = step > 0 ? 0 : frames.length - 1;
    const next = current === -1 ? fallback : Math.min(frames.length - 1, Math.max(0, current + step));
    stickToBottom = false;
    scrollIntoView(next);
    select(frames[next]);
  }

  scroller.addEventListener('scroll', () => {
    stickToBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - ROW_HEIGHT;
    queueRender();
  });

  rows.addEventListener('click', (event) => {
    const row = event.target.closest('[data-id]');
    if (!row) return;
    const index = indexOfId(Number(row.dataset.id));
    if (index !== -1) select(frames[index]);
  });

  scroller.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    moveSelection(event.key === 'ArrowDown' ? 1 : -1);
  });

  new ResizeObserver(queueRender).observe(scroller);

  return {
    /** @param {object[]} nextFrames frames to show, oldest first */
    update(nextFrames) {
      frames = nextFrames;
      queueRender();
    },
    clearSelection() {
      selectedId = null;
      scroller.removeAttribute('aria-activedescendant');
      queueRender();
    },
  };
}

function rowId(frameId) {
  return `frame-${frameId}`;
}
