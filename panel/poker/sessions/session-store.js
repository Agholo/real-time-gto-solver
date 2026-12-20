// Saved sessions, kept in the browser's IndexedDB for this extension. They stay on this
// computer and go nowhere else.

const DB_NAME = 'ws-inspector';
const STORE_NAME = 'poker-sessions';

const asPromise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * @param {IDBFactory} [idb]
 */
export function createSessionStore(idb = globalThis.indexedDB) {
  let opening = null;

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const request = idb.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opening;
  }

  async function run(mode, action) {
    const db = await open();
    return asPromise(action(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME)));
  }

  return {
    /** Every saved session, newest first. */
    list: async () => (await run('readonly', (store) => store.getAll())).sort((a, b) => b.startedAt - a.startedAt),
    /** @param {import('./session.js').SavedSession} session saved over an earlier copy with the same id */
    save: (session) => run('readwrite', (store) => store.put(session)),
    remove: (id) => run('readwrite', (store) => store.delete(id)),
  };
}
