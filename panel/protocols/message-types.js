// A view for any JSON protocol: the kinds of message seen, how many of each way, how
// much they weigh and when each was last seen. A quick map of an unknown protocol.

import { formatSize, formatTime } from '../decode.js';
import { el } from '../dom.js';

const NAME_FIELDS = ['name', 'type', 'event', 'op', 'action', 'method'];

/**
 * The kind of a message: the value of its naming field, or for Socket.IO its event name.
 * @param {unknown} message parsed JSON of a frame
 * @returns {string | null} null when the message does not name itself
 */
export function kindOf(message) {
  if (Array.isArray(message)) return typeof message[0] === 'string' ? message[0] : null;
  if (message === null || typeof message !== 'object') return null;
  const field = NAME_FIELDS.find((name) => typeof message[name] === 'string' && message[name] !== '');
  return field ? message[field] : null;
}

/** Counts messages by kind. DOM-free, so it can be tested on its own. */
export function createMessageCounter() {
  /** @type {Map<string, { kind: string, sent: number, received: number, bytes: number, lastAt: number }>} */
  let kinds = new Map();
  return {
    /** @returns {boolean} whether the message was counted */
    add(message, { direction, at, size = 0 }) {
      const kind = kindOf(message);
      if (kind === null || (direction !== 'sent' && direction !== 'received')) return false;
      const row = kinds.get(kind) ?? { kind, sent: 0, received: 0, bytes: 0, lastAt: at };
      row[direction] += 1;
      row.bytes += size;
      row.lastAt = at;
      kinds.set(kind, row);
      return true;
    },
    /** Most frequent first. */
    rows: () => [...kinds.values()].sort((a, b) => b.sent + b.received - (a.sent + a.received)),
    clear() {
      kinds = new Map();
    },
  };
}

const numeric = (text) => el('td', { class: 'numeric', text });

export const messageTypes = {
  id: 'message-types',
  label: 'Messages',
  create(pane) {
    const counter = createMessageCounter();
    return {
      apply: (message, frame) => counter.add(message, frame),
      hasContent: () => counter.rows().length > 0,
      clear: () => counter.clear(),
      render() {
        const rows = counter.rows().map((row) =>
          el('tr', {}, [
            el('th', { scope: 'row', text: row.kind }),
            numeric(String(row.sent)),
            numeric(String(row.received)),
            numeric(formatSize(row.bytes)),
            numeric(formatTime(row.lastAt)),
          ]),
        );
        const headings = ['Message', 'Sent', 'Received', 'Size in all', 'Last seen'];
        pane.replaceChildren(
          el('section', { class: 'players poker-table', 'aria-label': 'Message kinds' }, [
            el('h2', { class: 'poker-heading', text: 'Kinds of message, most frequent first' }),
            el('table', { class: 'players-table trend-table' }, [
              el('thead', {}, [el('tr', {}, headings.map((text, index) => el('th', { scope: 'col', class: index === 0 ? '' : 'numeric', text })))]),
              el('tbody', {}, rows),
            ]),
            el('p', { class: 'note', text: 'A message is named by its name, type, event, op, action or method field, or for Socket.IO by its event. Frames that name none are not listed.' }),
          ]),
        );
      },
    };
  },
};
