// The Poker pane: the live table, the sessions saved from earlier ones, and the
// switch between them. A saved session opens as a table of its own, beside the live
// one, which goes on recording underneath.

import { el } from '../dom.js';
import { createHandReviewer } from './review/review.js';
import { buildSession, describeSession, restoreSession, sessionIdOf } from './sessions/session.js';
import { renderTrend } from './sessions/trend-view.js';
import { createPokerTracker } from './tracker.js';
import { createPokerView } from './view.js';

const LIVE = 'live';
const TREND = 'trend';
const SAVE_DELAY_MS = 1000;
const DELETE_CONFIRM_MS = 4000;

/**
 * @param {object} options
 * @param {HTMLElement} options.bar where the session switch goes
 * @param {HTMLElement} options.content where the tables go
 * @param {ReturnType<import('./review/gtopen-client.js').createGtopenClient>} options.client
 * @param {ReturnType<import('./sessions/session-store.js').createSessionStore>} options.sessionStore
 * @param {() => void} options.onAvailable called when the pane has something to show
 */
export function createPokerPane({ bar, content, client, sessionStore, onAvailable }) {
  const live = createTable();
  /** @type {import('./sessions/session.js').SavedSession[]} newest first */
  let sessions = [];
  // The saved session on screen, or null while it is the live table.
  let opened = null;
  let lastFinishedHand = null;
  // The page that puts every saved session side by side, shown in place of a table.
  const trendPane = el('div', { class: 'poker-table', hidden: '' });
  content.append(trendPane);
  let isShowingTrend = false;
  let isAwaitingDeleteConfirm = false;
  let note = '';

  function createTable() {
    const pane = el('div', { class: 'poker-table' });
    content.append(pane);
    const tracker = createPokerTracker();
    const reviewer = createHandReviewer(client);
    const table = { pane, tracker, reviewer, saveTimer: null };
    // A review that arrives later is part of the session too.
    table.view = createPokerView(pane, tracker, reviewer, {
      onReviewChange: () => scheduleSave(table),
      // Every saved session but the one this table is itself kept as.
      getOtherSessions: () => {
        const ownId = sessionIdOf(tracker.snapshot().hands);
        return sessions.filter(({ id }) => id !== ownId);
      },
    });
    return table;
  }

  function scheduleSave(table) {
    clearTimeout(table.saveTimer);
    table.saveTimer = setTimeout(() => save(table), SAVE_DELAY_MS);
  }

  // The session is built at once, so what is saved is the table as it is now, whatever happens to it next.
  async function save(table) {
    clearTimeout(table.saveTimer);
    table.saveTimer = null;
    const session = buildSession(table.tracker, table.reviewer);
    if (!session) return;
    try {
      await sessionStore.save(session);
      sessions = [session, ...sessions.filter(({ id }) => id !== session.id)].sort((a, b) => b.startedAt - a.startedAt);
      if (opened && opened.id === session.id) opened.session = session;
    } catch (error) {
      note = `Could not save the session: ${error.message}`;
    }
    renderBar();
    onAvailable();
  }

  function showTrend(isShown) {
    isShowingTrend = isShown;
    trendPane.hidden = !isShown;
    live.pane.hidden = isShown || Boolean(opened);
  }

  function open(id) {
    close();
    const session = sessions.find((saved) => saved.id === id);
    if (!session) return;
    const table = createTable();
    // A copy, so the list keeps the session as it was saved while this table is worked on.
    restoreSession(structuredClone(session), table.tracker, table.reviewer);
    opened = { id, session, table };
    live.pane.hidden = true;
    render();
  }

  function close() {
    if (!opened) return;
    if (opened.table.saveTimer) save(opened.table);
    opened.table.pane.remove();
    opened = null;
    live.pane.hidden = false;
    isAwaitingDeleteConfirm = false;
  }

  async function removeOpened() {
    if (!isAwaitingDeleteConfirm) {
      isAwaitingDeleteConfirm = true;
      renderBar();
      setTimeout(() => {
        isAwaitingDeleteConfirm = false;
        renderBar();
      }, DELETE_CONFIRM_MS);
      return;
    }
    const { id } = opened;
    clearTimeout(opened.table.saveTimer);
    opened.table.saveTimer = null;
    close();
    try {
      await sessionStore.remove(id);
      sessions = sessions.filter((saved) => saved.id !== id);
    } catch (error) {
      note = `Could not delete the session: ${error.message}`;
    }
    render();
  }

  function renderBar() {
    if (sessions.length === 0 && !note) {
      bar.replaceChildren();
      return;
    }
    const select = el('select', { 'aria-label': 'Session shown' }, [
      el('option', { value: LIVE, text: 'Live table' }),
      ...(sessions.length > 1 ? [el('option', { value: TREND, text: `All ${sessions.length} sessions over time` })] : []),
      ...sessions.map((session) => el('option', { value: session.id, text: describeSession(session) })),
    ]);
    select.value = isShowingTrend ? TREND : (opened?.id ?? LIVE);
    select.addEventListener('change', () => {
      const picked = select.value;
      close();
      showTrend(picked === TREND);
      if (picked !== LIVE && picked !== TREND) open(picked);
      render();
    });
    const deleteButton = el('button', {
      type: 'button',
      class: 'export-hands',
      text: isAwaitingDeleteConfirm ? 'Click again to delete' : 'Delete session',
      title: 'Remove this saved session from this computer',
    });
    deleteButton.addEventListener('click', removeOpened);
    bar.replaceChildren(
      el('label', { class: 'check' }, ['Session ', select]),
      ...(opened ? [deleteButton] : []),
      ...(note ? [el('span', { class: 'note', role: 'status', text: note })] : []),
    );
  }

  function render() {
    renderBar();
    if (isShowingTrend) trendPane.replaceChildren(...renderTrend(sessions));
    else (opened?.table ?? live).view.render();
  }

  sessionStore
    .list()
    .then((saved) => {
      sessions = saved;
      if (sessions.length > 0) onAvailable();
      renderBar();
    })
    .catch((error) => {
      note = `Saved sessions are not available: ${error.message}`;
    });

  return {
    /**
     * @param {object} message JSON content of a frame
     * @param {{ direction: string, at: number }} frame
     * @returns {boolean} whether anything the pane shows has changed
     */
    apply(message, frame) {
      if (!live.tracker.apply(message, frame)) return false;
      // Not part of a redraw, which only runs while the pane is showing.
      live.view.handsChanged();
      const newest = live.tracker.getHands().at(-1);
      if (newest?.finished && newest !== lastFinishedHand) {
        lastFinishedHand = newest;
        scheduleSave(live);
      }
      return true;
    },
    /** Starts a new live session; the one so far stays saved. */
    clear() {
      if (live.saveTimer) save(live);
      live.tracker.clear();
      lastFinishedHand = null;
    },
    hasContent: () => live.tracker.getHands().length > 0 || sessions.length > 0,
    render,
  };
}
