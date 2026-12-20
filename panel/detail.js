// Detail pane for the selected frame.

import { copyText, el } from './dom.js';
import { base64ToBytes, bytesToText, formatGap, formatSize, formatTime, hexDump, parseText } from './decode.js';
import { renderJsonTree } from './json-tree.js';

const HEX_BYTE_LIMIT = 64 * 1024;
const TEXT_CHAR_LIMIT = 500_000;
const DIRECTION_LABEL = { sent: 'Sent', received: 'Received', error: 'Error' };

/**
 * @param {HTMLElement} container
 * @param {object | null} frame
 * @param {object | undefined} connection
 */
export function renderDetail(container, frame, connection) {
  if (!frame) {
    container.replaceChildren(el('p', { class: 'placeholder', text: 'Select a frame to see its payload.' }));
    return;
  }
  container.replaceChildren(renderMeta(frame, connection), ...renderBody(frame));
}

function renderMeta(frame, connection) {
  const copyButton = el('button', { type: 'button', class: 'copy', text: copyLabel(frame) });
  copyButton.addEventListener('click', () => copyText(frame.text ?? frame.payload));

  const facts = [
    ['Direction', DIRECTION_LABEL[frame.direction]],
    ['Time', formatTime(frame.at)],
    ...(frame.sinceLast === null ? [] : [['Since the frame before', formatGap(frame.sinceLast)]]),
    ...(frame.replyAfter === null ? [] : [['First reply after a sent frame', formatGap(frame.replyAfter)]]),
    ['Type', frameType(frame)],
    ['Size', frame.direction === 'error' ? '—' : formatSize(frame.size)],
    ['Connection', connection?.url || 'Opened before recording started'],
  ];
  const list = el('dl', { class: 'meta' }, facts.flatMap(([term, value]) => [
    el('dt', { text: term }),
    el('dd', { text: value }),
  ]));
  return el('div', { class: 'detail-head' }, [list, copyButton]);
}

function copyLabel(frame) {
  if (frame.text !== undefined) return 'Copy JSON';
  return frame.isBinary ? 'Copy base64' : 'Copy payload';
}

function frameType(frame) {
  if (frame.direction === 'error') return 'Error';
  if (frame.text !== undefined) return 'Binary with JSON';
  return frame.isBinary ? 'Binary' : 'Text';
}

function renderBody(frame) {
  if (frame.text !== undefined) return renderWrappedJson(frame);
  if (frame.isBinary) return renderBinary(frame.payload);
  if (frame.direction === 'error') return [el('pre', { class: 'payload', text: frame.payload })];
  return renderTextPayload(frame.payload);
}

function renderTextPayload(payload) {
  const parsed = parseText(payload);
  if (parsed.kind !== 'json') return renderRaw(payload);

  const nodes = [];
  if (parsed.prefix) nodes.push(el('p', { class: 'note', text: `Packet prefix: ${parsed.prefix}` }));
  nodes.push(renderJsonTree(parsed.value));
  nodes.push(el('details', { class: 'section' }, [el('summary', { text: 'Raw' }), ...renderRaw(payload)]));
  return nodes;
}

function renderRaw(payload) {
  const nodes = [el('pre', { class: 'payload', text: payload.slice(0, TEXT_CHAR_LIMIT) })];
  if (payload.length > TEXT_CHAR_LIMIT) {
    nodes.push(truncationNote(`first ${TEXT_CHAR_LIMIT.toLocaleString()} characters`));
  }
  return nodes;
}

function renderWrappedJson(frame) {
  const header = base64ToBytes(frame.payload).subarray(0, frame.textOffset);
  return [
    ...renderTextPayload(frame.text),
    el('details', { class: 'section' }, [
      el('summary', { text: `Binary header (${formatSize(header.length)})` }),
      el('pre', { class: 'payload hex', text: hexDump(header) }),
    ]),
  ];
}

function renderBinary(payload) {
  const bytes = base64ToBytes(payload);
  const nodes = [el('pre', { class: 'payload hex', text: hexDump(bytes, HEX_BYTE_LIMIT) })];
  if (bytes.length > HEX_BYTE_LIMIT) nodes.push(truncationNote(`first ${formatSize(HEX_BYTE_LIMIT)}`));
  nodes.push(
    el('details', { class: 'section' }, [
      el('summary', { text: 'Decoded as UTF-8' }),
      el('pre', { class: 'payload', text: bytesToText(bytes.subarray(0, HEX_BYTE_LIMIT)) }),
    ]),
  );
  return nodes;
}

function truncationNote(shown) {
  return el('p', { class: 'note', text: `Showing the ${shown}. Copy gives the full payload.` });
}
