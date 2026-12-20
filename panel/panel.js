// Panel entry point: wires the transport, the store and the views.

import { createConnectionList } from './connections.js';
import { renderDetail } from './detail.js';
import { downloadText } from './dom.js';
import { createFrameList } from './frame-list.js';
import { exportToEvents } from './import.js';
import { PROTOCOLS } from './protocols/index.js';
import { createFrameFilter, createStore } from './store.js';
import { createTransport } from './transport.js';

const FILTER_DEBOUNCE_MS = 150;
const STOP_REASON = {
  stopped_by_panel: 'Stopped',
  canceled_by_user: 'Stopped: the debugging banner was cancelled',
  target_closed: 'Stopped: the tab was closed',
  worker_disconnected: 'Stopped: lost the capture worker. Press Record to resume',
};
const EMPTY_MESSAGE = {
  noFrames:
    'No WebSocket frames yet. A socket that was already open only shows new frames; reload the page to capture it from the handshake.',
  noMatches: 'No frames match the current filters.',
};

const byId = (id) => document.getElementById(id);
const recordButton = byId('record');
const statusText = byId('status');
const filterInput = byId('filter');
const filterError = byId('filter-error');
const emptyText = byId('empty');
const detailPane = byId('detail');
const importInput = byId('import-file');
const viewButtons = { frames: byId('view-frames') };
const viewPanes = { frames: byId('frames-view') };

const store = createStore();
const transport = await createTransport();
const filters = { connectionKey: null, direction: 'all', text: '' };

let frameFilter = createFrameFilter(filters);
let visibleFrames = [];
let isRecording = false;
let sidebarQueued = false;
let protocolsQueued = false;
let activeView = 'frames';
let importNote = '';

// The views beside Frames, one per protocol (see protocols/index.js). Created after the state above:
// a view's callback can fire as soon as it has read what it kept from earlier.
const protocolViews = PROTOCOLS.map(({ id, label, create }) => {
  const pane = document.createElement('div');
  pane.id = `${id}-view`;
  pane.className = 'protocol-pane';
  pane.hidden = true;
  byId('frames-view').after(pane);
  const button = document.createElement('button');
  button.type = 'button';
  button.id = `view-${id}`;
  button.textContent = label;
  button.hidden = true;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => setView(id));
  byId('view-switch').append(button);
  viewButtons[id] = button;
  viewPanes[id] = pane;
  return { id, button, view: create(pane, { onAvailable: queueProtocols }) };
});

const frameList = createFrameList({
  scroller: byId('frames-scroller'),
  spacer: byId('frames-spacer'),
  rows: byId('frames-rows'),
  onSelect: (frame) => renderDetail(detailPane, frame, store.getConnection(frame.connectionKey)),
});

const connectionList = createConnectionList(byId('connections'), (connectionKey) => {
  filters.connectionKey = connectionKey;
  applyFilters();
});

function applyFilters() {
  frameFilter = createFrameFilter(filters);
  filterError.textContent = frameFilter.error ?? '';
  filterInput.setAttribute('aria-invalid', String(Boolean(frameFilter.error)));
  visibleFrames = store.getFrames().filter(frameFilter.matches);
  showFrames();
}

function showFrames() {
  frameList.update(visibleFrames);
  const hasFrames = store.getFrames().length > 0;
  emptyText.hidden = visibleFrames.length > 0;
  emptyText.textContent = hasFrames ? EMPTY_MESSAGE.noMatches : EMPTY_MESSAGE.noFrames;
  queueSidebar();
}

function queueSidebar() {
  if (sidebarQueued) return;
  sidebarQueued = true;
  requestAnimationFrame(() => {
    sidebarQueued = false;
    connectionList.update(store.getConnections(), filters.connectionKey, store.getFrames().length);
  });
}

// A protocol's view is offered once it has something to show: the traffic turned out to be its protocol,
// or it kept something from earlier.
function queueProtocols() {
  if (protocolsQueued) return;
  protocolsQueued = true;
  requestAnimationFrame(() => {
    protocolsQueued = false;
    for (const { id, button, view } of protocolViews) {
      if (view.hasContent()) button.hidden = false;
      if (activeView === id) view.render();
    }
    if (protocolViews.some(({ button }) => !button.hidden)) byId('view-switch').hidden = false;
  });
}

function setView(view) {
  activeView = view;
  for (const [name, pane] of Object.entries(viewPanes)) {
    pane.hidden = name !== view;
    viewButtons[name].setAttribute('aria-pressed', String(name === view));
  }
  protocolViews.find(({ id }) => id === view)?.view.render();
}

function handleEvent(event) {
  const { frame, message, trimmed } = store.applyEvent(event);
  if (message) {
    // Every view sees every message; one that does not know it leaves it alone.
    const changed = protocolViews.filter(({ view }) => view.apply(message, frame));
    if (changed.length > 0) queueProtocols();
  }
  if (trimmed) {
    applyFilters();
    return;
  }
  if (frame && frameFilter.matches(frame)) visibleFrames.push(frame);
  showFrames();
}

function setRecording(nextIsRecording, status) {
  isRecording = nextIsRecording;
  recordButton.setAttribute('aria-pressed', String(isRecording));
  recordButton.textContent = isRecording ? 'Stop' : 'Record';
  statusText.textContent = status;
}

function clearLog() {
  store.clear();
  protocolViews.forEach(({ view }) => view.clear());
  filters.connectionKey = null;
  importNote = '';
  frameList.clearSelection();
  renderDetail(detailPane, null);
  applyFilters();
  queueProtocols();
}

function exportLog() {
  const filename = `websocket-frames-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  downloadText(filename, JSON.stringify(store.toJSON(), null, 2), 'application/json');
}

async function importLog(file) {
  let exported;
  try {
    exported = JSON.parse(await file.text());
    if (!Array.isArray(exported?.frames)) throw new TypeError('no frames');
  } catch {
    statusText.textContent = `Could not import ${file.name}: it is not a WS Inspector export`;
    return;
  }
  // Live frames would mix into the imported session.
  if (isRecording) transport.stop();
  clearLog();
  for (const event of exportToEvents(exported)) handleEvent(event);
  importNote = `Imported ${exported.frames.length} frames from ${file.name}`;
  statusText.textContent = importNote;
}

transport.onMessage((message) => {
  if (message.type === 'event') handleEvent(message);
  if (message.type === 'started') setRecording(true, 'Recording');
  if (message.type === 'stopped') {
    setRecording(false, importNote || (STOP_REASON[message.reason] ?? `Stopped: ${message.reason}`));
  }
  if (message.type === 'error') setRecording(false, `Could not start: ${message.message}`);
});

transport.onNavigated(() => {
  if (!byId('preserve').checked) clearLog();
});

transport.onTheme((theme) => {
  document.documentElement.style.colorScheme = theme;
});

recordButton.addEventListener('click', () => (isRecording ? transport.stop() : transport.start()));
byId('clear').addEventListener('click', clearLog);
byId('reload').addEventListener('click', () => transport.reloadPage());
byId('export').addEventListener('click', exportLog);
byId('import').addEventListener('click', () => importInput.click());
viewButtons.frames.addEventListener('click', () => setView('frames'));

importInput.addEventListener('change', async () => {
  const [file] = importInput.files;
  if (file) await importLog(file);
  // Lets the same file be chosen again.
  importInput.value = '';
});

byId('direction').addEventListener('change', (event) => {
  filters.direction = event.target.value;
  applyFilters();
});

let filterTimer = null;
filterInput.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    filters.text = filterInput.value;
    applyFilters();
  }, FILTER_DEBOUNCE_MS);
});

renderDetail(detailPane, null);
applyFilters();
transport.start();
