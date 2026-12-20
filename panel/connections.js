// Connection sidebar. Items are updated in place so a focused button keeps
// focus while frame counts tick.

import { el } from './dom.js';

const ALL_KEY = '';
const STATUS_LABEL = { connecting: 'Connecting', open: 'Open', closed: 'Closed', failed: 'Failed' };

/**
 * @param {HTMLElement} container
 * @param {(connectionKey: string | null) => void} onSelect
 */
export function createConnectionList(container, onSelect) {
  /** @type {Map<string, { button: HTMLElement, title: HTMLElement, meta: HTMLElement }>} */
  const items = new Map();

  function itemFor(key) {
    let item = items.get(key);
    if (item) return item;
    const title = el('span', { class: 'connection-title' });
    const meta = el('span', { class: 'connection-meta' });
    const button = el('button', { type: 'button', class: 'connection' }, [title, meta]);
    button.addEventListener('click', () => onSelect(key === ALL_KEY ? null : key));
    container.append(button);
    item = { button, title, meta };
    items.set(key, item);
    return item;
  }

  function setItem(key, { title, tooltip, meta, status, isSelected }) {
    const item = itemFor(key);
    item.title.textContent = title;
    item.meta.textContent = meta;
    item.button.title = tooltip;
    item.button.dataset.status = status;
    item.button.setAttribute('aria-pressed', String(isSelected));
  }

  return {
    /**
     * @param {object[]} connections
     * @param {string | null} selectedKey
     * @param {number} frameCount
     */
    update(connections, selectedKey, frameCount) {
      setItem(ALL_KEY, {
        title: 'All connections',
        tooltip: 'Show frames from every connection',
        meta: `${connections.length} sockets · ${frameCount} frames`,
        status: 'all',
        isSelected: selectedKey === null,
      });
      for (const connection of connections) {
        setItem(connection.key, {
          title: shortUrl(connection.url),
          tooltip: connection.url || 'This socket was already open when recording started',
          meta: `${STATUS_LABEL[connection.status]} · ↑${connection.sent} ↓${connection.received}`,
          status: connection.status,
          isSelected: selectedKey === connection.key,
        });
      }
      const liveKeys = new Set([ALL_KEY, ...connections.map((connection) => connection.key)]);
      for (const [key, item] of items) {
        if (liveKeys.has(key)) continue;
        item.button.remove();
        items.delete(key);
      }
    },
  };
}

function shortUrl(url) {
  if (!url) return 'Opened before recording';
  try {
    const { host, pathname } = new URL(url);
    return `${host}${pathname}`;
  } catch {
    return url;
  }
}
