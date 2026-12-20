import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exportToEvents } from '../panel/import.js';
import { createStore } from '../panel/store.js';

const event = (method, params, sessionId = null) => ({ method, params, sessionId, at: 1000 });

function recordedStore() {
  const store = createStore();
  store.applyEvent(event('Network.webSocketCreated', { requestId: 'r1', url: 'wss://example.test/feed' }));
  store.applyEvent(event('Network.webSocketHandshakeResponseReceived', { requestId: 'r1', response: { status: 101, headers: {} } }));
  store.applyEvent(event('Network.webSocketFrameSent', { requestId: 'r1', response: { opcode: 1, payloadData: '{"op":"sub"}' } }));
  store.applyEvent(event('Network.webSocketFrameReceived', { requestId: 'r1.2', response: { opcode: 2, payloadData: 'AAEC' } }, 'worker'));
  store.applyEvent(event('Network.webSocketFrameError', { requestId: 'r1', errorMessage: 'bad frame' }));
  store.applyEvent(event('Network.webSocketClosed', { requestId: 'r1' }));
  return store;
}

const snapshot = (store) => JSON.parse(JSON.stringify({ connections: store.getConnections(), frames: store.getFrames() }));

test('an exported session imports back to the same connections and frames', () => {
  const original = recordedStore();
  const exported = JSON.parse(JSON.stringify(original.toJSON()));

  const restored = createStore();
  for (const restoredEvent of exportToEvents(exported)) restored.applyEvent(restoredEvent);

  assert.deepEqual(snapshot(restored), snapshot(original));
});

test('a socket captured without its handshake stays without a URL', () => {
  const events = [...exportToEvents({
    connections: [{ key: 'page:r9', url: '', status: 'open', openedAt: 5 }],
    frames: [{ connectionKey: 'page:r9', direction: 'received', at: 6, opcode: 1, payload: 'late' }],
  })];
  assert.deepEqual(events.map((restoredEvent) => restoredEvent.method), ['Network.webSocketFrameReceived']);
  assert.deepEqual(events[0], {
    method: 'Network.webSocketFrameReceived',
    params: { requestId: 'r9', response: { opcode: 1, payloadData: 'late' } },
    sessionId: null,
    at: 6,
  });
});

test('an export with no connections or frames yields nothing', () => {
  assert.deepEqual([...exportToEvents({})], []);
});
