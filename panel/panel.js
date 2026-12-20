// Panel entry point: wires the transport, the store and the views.

import { createConnectionList } from './connections.js';
import { renderDetail } from './detail.js';
import { downloadText } from './dom.js';
import { createFrameList } from './frame-list.js';
import { exportToEvents } from './import.js';
import { readAddress } from './poker/review/gtopen-address.js';
import { createGtopenClient } from './poker/review/gtopen-client.js';
import { createHandReviewer } from './poker/review/review.js';
import { createPokerTracker } from './poker/tracker.js';
import { createPokerView } from './poker/view.js';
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
const viewButtons = { frames: byId('view-frames'), poker: byId('view-poker') };
const viewPanes = { frames: byId('frames-view'), poker: byId('poker-view') };

const store = createStore();
const pokerTracker = createPokerTracker();
const gtopenClient = createGtopenClient({ baseUrl: await readAddress() });
const pokerView = createPokerView(viewPanes.poker, pokerTracker, createHandReviewer(gtopenClient));
const transport = await createTransport();
const filters = { connectionKey: null, direction: 'all', text: '' };

let frameFilter = createFrameFilter(filters);
let visibleFrames = [];
let isRecording = false;
let sidebarQueued = false;
let pokerQueued = false;
let activeView = 'frames';
let importNote = '';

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

// The Poker view is offered once the traffic turns out to be a poker table.
function queuePoker() {
  if (pokerQueued) return;
  pokerQueued = true;
  requestAnimationFrame(() => {
    pokerQueued = false;
    if (pokerTracker.getHands().length > 0) byId('view-switch').hidden = false;
    if (activeView === 'poker') pokerView.render();
  });
}

function setView(view) {
  activeView = view;
  for (const [name, pane] of Object.entries(viewPanes)) {
    pane.hidden = name !== view;
    viewButtons[name].setAttribute('aria-pressed', String(name === view));
  }
  if (view === 'poker') pokerView.render();
}

function handleEvent(event) {
  const { frame, message, trimmed } = store.applyEvent(event);
  if (message && pokerTracker.apply(message, frame)) {
    // Not part of the queued redraw, which only runs while the Poker view is showing.
    pokerView.handsChanged();
    queuePoker();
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
  pokerTracker.clear();
  filters.connectionKey = null;
  importNote = '';
  frameList.clearSelection();
  renderDetail(detailPane, null);
  applyFilters();
  queuePoker();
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
viewButtons.poker.addEventListener('click', () => setView('poker'));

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
