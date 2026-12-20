import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFrameFilter, createStore } from '../panel/store.js';

const event = (method, params, sessionId = null) => ({ method, params, sessionId, at: 1000 });
const textFrame = (payloadData) => ({ opcode: 1, payloadData });

function openSocket(store, requestId, url = 'wss://example.test/feed') {
  store.applyEvent(event('Network.webSocketCreated', { requestId, url }));
  store.applyEvent(event('Network.webSocketHandshakeResponseReceived', { requestId, response: { status: 101, headers: {} } }));
}

test('tracks a connection from creation to close', () => {
  const store = createStore();
  store.applyEvent(event('Network.webSocketCreated', { requestId: 'r1', url: 'wss://example.test/feed' }));
  assert.equal(store.getConnection('page:r1').status, 'connecting');

  store.applyEvent(event('Network.webSocketHandshakeResponseReceived', { requestId: 'r1', response: { status: 101, headers: {} } }));
  assert.equal(store.getConnection('page:r1').status, 'open');

  store.applyEvent(event('Network.webSocketClosed', { requestId: 'r1' }));
  assert.equal(store.getConnection('page:r1').status, 'closed');
  assert.equal(store.getConnection('page:r1').url, 'wss://example.test/feed');
});

test('marks a rejected handshake as failed', () => {
  const store = createStore();
  store.applyEvent(event('Network.webSocketCreated', { requestId: 'r1', url: 'wss://example.test/feed' }));
  store.applyEvent(event('Network.webSocketHandshakeResponseReceived', { requestId: 'r1', response: { status: 403, headers: {} } }));
  assert.equal(store.getConnection('page:r1').status, 'failed');
});

test('records sent, received and error frames with counts and sizes', () => {
  const store = createStore();
  openSocket(store, 'r1');

  const sent = store.applyEvent(event('Network.webSocketFrameSent', { requestId: 'r1', response: textFrame('ping') })).frame;
  const received = store.applyEvent(
    event('Network.webSocketFrameReceived', { requestId: 'r1', response: { opcode: 2, payloadData: 'AAEC' } }),
  ).frame;
  const error = store.applyEvent(event('Network.webSocketFrameError', { requestId: 'r1', errorMessage: 'bad frame' })).frame;

  assert.deepEqual([sent.direction, sent.size, sent.isBinary], ['sent', 4, false]);
  assert.deepEqual([received.direction, received.size, received.isBinary], ['received', 3, true]);
  assert.deepEqual([error.direction, error.payload], ['error', 'bad frame']);
  assert.deepEqual(store.getFrames().map((frame) => frame.id), [1, 2, 3]);

  const connection = store.getConnection('page:r1');
  assert.deepEqual([connection.sent, connection.received], [1, 1]);
});

test('a frame on an unseen socket creates an open connection without a URL', () => {
  const store = createStore();
  store.applyEvent(event('Network.webSocketFrameReceived', { requestId: 'r9', response: textFrame('late') }));
  const connection = store.getConnection('page:r9');
  assert.deepEqual([connection.status, connection.url, connection.received], ['open', '', 1]);
});

test('the same request id in another debugger session is a separate connection', () => {
  const store = createStore();
  store.applyEvent(event('Network.webSocketFrameSent', { requestId: 'r1', response: textFrame('a') }));
  store.applyEvent(event('Network.webSocketFrameSent', { requestId: 'r1', response: textFrame('b') }, 'worker-session'));
  assert.deepEqual(store.getConnections().map((connection) => connection.key), ['page:r1', 'worker-session:r1']);
});

test('drops the oldest frames past the cap and reports the trim', () => {
  const store = createStore({ maxFrames: 10 });
  const results = [];
  for (let i = 0; i < 11; i += 1) {
    results.push(store.applyEvent(event('Network.webSocketFrameSent', { requestId: 'r1', response: textFrame(String(i)) })));
  }
  assert.equal(results.slice(0, 10).some((result) => result.trimmed), false);
  assert.equal(results[10].trimmed, true);
  assert.deepEqual(store.getFrames().map((frame) => frame.payload), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
  assert.equal(store.getConnection('page:r1').sent, 11);
});

test('clear removes connections and frames', () => {
  const store = createStore();
  openSocket(store, 'r1');
  store.applyEvent(event('Network.webSocketFrameSent', { requestId: 'r1', response: textFrame('a') }));
  store.clear();
  assert.deepEqual([store.getFrames().length, store.getConnections().length], [0, 0]);
});

const wrappedJson = (json) => Buffer.concat([Buffer.from([0, 7, 0, 1]), Buffer.from(json)]).toString('base64');

test('a binary frame that wraps JSON keeps its text, label and message', () => {
  const store = createStore();
  const response = { opcode: 2, payloadData: wrappedJson('{"name":"game_end","pot":5}') };
  const { frame, message } = store.applyEvent(event('Network.webSocketFrameReceived', { requestId: 'r1', response }));
  assert.deepEqual([frame.text, frame.textOffset, frame.label], ['{"name":"game_end","pot":5}', 4, 'game_end']);
  assert.deepEqual(message, { name: 'game_end', pot: 5 });
  assert.equal(createFrameFilter({ text: 'game_end' }).matches(frame), true);
});

test('applyEvent hands back the JSON object of a text frame, and nothing for other frames', () => {
  const store = createStore();
  const messageOf = (response) => store.applyEvent(event('Network.webSocketFrameReceived', { requestId: 'r1', response })).message;
  assert.deepEqual(messageOf(textFrame('{"a":1}')), { a: 1 });
  assert.equal(messageOf(textFrame('[1,2]')), null);
  assert.equal(messageOf(textFrame('hello')), null);
  assert.equal(messageOf({ opcode: 2, payloadData: 'AAEC' }), null);
  assert.equal(store.applyEvent(event('Network.webSocketClosed', { requestId: 'r1' })).message, null);
});

test('the export leaves out fields that are rebuilt from the payload', () => {
  const store = createStore();
  const response = { opcode: 2, payloadData: wrappedJson('{"name":"x"}') };
  store.applyEvent(event('Network.webSocketFrameReceived', { requestId: 'r1', response }));
  assert.deepEqual(Object.keys(store.toJSON().frames[0]).sort(), ['at', 'connectionKey', 'direction', 'id', 'isBinary', 'opcode', 'payload', 'size']);
});

const frames = [
  { connectionKey: 'page:r1', direction: 'sent', payload: '{"type":"Subscribe"}' },
  { connectionKey: 'page:r1', direction: 'received', payload: '{"type":"ticker","seq":12}' },
  { connectionKey: 'page:r2', direction: 'received', payload: 'hello' },
];
const payloadsMatching = (filters) => frames.filter(createFrameFilter(filters).matches).map((frame) => frame.payload);

test('filters by connection and direction', () => {
  assert.equal(payloadsMatching({}).length, 3);
  assert.deepEqual(payloadsMatching({ connectionKey: 'page:r2' }), ['hello']);
  assert.deepEqual(payloadsMatching({ direction: 'sent' }), ['{"type":"Subscribe"}']);
});

test('text filter is a case-insensitive substring', () => {
  assert.deepEqual(payloadsMatching({ text: ' subscribe ' }), ['{"type":"Subscribe"}']);
  assert.deepEqual(payloadsMatching({ text: 'nothing' }), []);
});

test('text filter written between slashes is a regular expression', () => {
  assert.deepEqual(payloadsMatching({ text: '/"seq":\\d+/' }), ['{"type":"ticker","seq":12}']);
  assert.deepEqual(payloadsMatching({ text: '/HELLO/i' }), ['hello']);
});

test('a global regex flag does not make matching skip frames', () => {
  const { matches } = createFrameFilter({ text: '/l/g' });
  const frame = { connectionKey: 'page:r2', direction: 'received', payload: 'hello' };
  assert.deepEqual([matches(frame), matches(frame), matches(frame)], [true, true, true]);
});

test('an invalid regex matches nothing and reports the error', () => {
  const filter = createFrameFilter({ text: '/(/' });
  assert.equal(frames.some(filter.matches), false);
  assert.match(filter.error, /Invalid regular expression/);
});

test('times each frame against the one before it, and the first reply against the frame sent', () => {
  const store = createStore();
  openSocket(store, 'r1');
  openSocket(store, 'r2');
  const at = (time, method, requestId) =>
    store.applyEvent({ method: `Network.webSocketFrame${method}`, params: { requestId, response: textFrame('x') }, sessionId: null, at: time }).frame;

  const first = at(1000, 'Sent', 'r1');
  const reply = at(1085, 'Received', 'r1');
  const push = at(1300, 'Received', 'r1');
  // Another socket keeps its own clock.
  const other = at(1200, 'Received', 'r2');
  const again = at(5000, 'Sent', 'r1');
  const lateReply = at(5400, 'Received', 'r1');

  assert.deepEqual([first.sinceLast, first.replyAfter], [null, null]);
  assert.deepEqual([reply.sinceLast, reply.replyAfter], [85, 85]);
  // A second frame received with nothing sent in between answers no message.
  assert.deepEqual([push.sinceLast, push.replyAfter], [215, null]);
  assert.deepEqual([other.sinceLast, other.replyAfter], [null, null]);
  assert.deepEqual([again.sinceLast, lateReply.replyAfter], [3700, 400]);

  // Timings are worked out again on import, so they are left out of an export.
  const exported = store.toJSON();
  assert.equal(Object.hasOwn(exported.frames[0], 'sinceLast'), false);
  assert.equal(Object.hasOwn(exported.connections[0], 'lastFrameAt'), false);
});

test('the message-kinds view names a message by its naming field or its Socket.IO event, and counts by kind', async () => {
  const { createMessageCounter, kindOf } = await import('../panel/protocols/message-types.js');
  assert.equal(kindOf({ name: 'game_started' }), 'game_started');
  assert.equal(kindOf({ type: 'ticker', name: '' }), 'ticker');
  assert.equal(kindOf(['message', { id: 1 }]), 'message');
  for (const unnamed of [{ id: 1 }, { type: 7 }, [1, 2], [], 'text', 42, null]) assert.equal(kindOf(unnamed), null);

  const counter = createMessageCounter();
  assert.equal(counter.add({ type: 'ticker' }, { direction: 'received', at: 1000, size: 40 }), true);
  assert.equal(counter.add({ type: 'ticker' }, { direction: 'received', at: 2000, size: 60 }), true);
  assert.equal(counter.add({ op: 'subscribe' }, { direction: 'sent', at: 1500, size: 10 }), true);
  assert.equal(counter.add({ id: 1 }, { direction: 'received', at: 3000, size: 5 }), false);
  assert.equal(counter.add({ type: 'ticker' }, { direction: 'error', at: 3000 }), false);
  assert.deepEqual(counter.rows(), [
    { kind: 'ticker', sent: 0, received: 2, bytes: 100, lastAt: 2000 },
    { kind: 'subscribe', sent: 1, received: 0, bytes: 10, lastAt: 1500 },
  ]);
  counter.clear();
  assert.deepEqual(counter.rows(), []);
});
