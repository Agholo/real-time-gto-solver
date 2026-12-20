// The Poker view as a protocol view: World Poker Club tables (see panel/poker/).

import { el } from '../dom.js';
import { createPokerPane } from '../poker/poker-pane.js';
import { readAddress } from '../poker/review/gtopen-address.js';
import { createGtopenClient } from '../poker/review/gtopen-client.js';
import { createSessionStore } from '../poker/sessions/session-store.js';

export const poker = {
  id: 'poker',
  label: 'Poker',
  create(pane, { onAvailable }) {
    const bar = el('div', { class: 'sessions' });
    const content = el('div');
    pane.append(bar, content);
    // The address is read once; until then the client uses GTOpen's default on this computer.
    const client = createGtopenClient();
    readAddress().then(client.setBaseUrl);
    return createPokerPane({ bar, content, client, sessionStore: createSessionStore(), onAvailable });
  },
};
