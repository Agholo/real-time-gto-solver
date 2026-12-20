// Collapsible JSON view. Children render when a node is first opened, so a
// large payload costs only what the user actually expands.

import { el } from './dom.js';

const DEFAULT_OPEN_DEPTH = 2;
const MAX_CHILDREN = 500;

export function renderJsonTree(value, openDepth = DEFAULT_OPEN_DEPTH) {
  return el('div', { class: 'json-tree' }, [renderNode(null, value, openDepth)]);
}

function renderNode(key, value, openDepth) {
  const isContainer = value !== null && typeof value === 'object';
  return isContainer ? renderContainer(key, value, openDepth) : renderLeaf(key, value);
}

function renderLeaf(key, value) {
  const type = value === null ? 'null' : typeof value;
  return el('div', { class: 'json-leaf' }, [
    ...keyLabel(key),
    el('span', { class: `json-value json-${type}`, text: JSON.stringify(value) }),
  ]);
}

function renderContainer(key, value, openDepth) {
  const entries = Array.isArray(value) ? value.map((item, index) => [index, item]) : Object.entries(value);
  const summaryText = Array.isArray(value) ? `[ ${entries.length} ]` : `{ ${entries.length} }`;
  const details = el('details', { class: 'json-node' }, [
    el('summary', {}, [...keyLabel(key), el('span', { class: 'json-summary', text: summaryText })]),
  ]);

  const renderChildren = () => {
    if (details.dataset.rendered) return;
    details.dataset.rendered = 'true';
    const shown = entries.slice(0, MAX_CHILDREN);
    details.append(...shown.map(([childKey, child]) => renderNode(childKey, child, openDepth - 1)));
    if (entries.length > shown.length) {
      details.append(el('div', { class: 'json-more', text: `… ${entries.length - shown.length} more` }));
    }
  };

  details.addEventListener('toggle', renderChildren);
  if (openDepth > 0 && entries.length > 0) {
    details.open = true;
    renderChildren();
  }
  return details;
}

function keyLabel(key) {
  if (key === null) return [];
  return [el('span', { class: 'json-key', text: `${key}: ` })];
}
