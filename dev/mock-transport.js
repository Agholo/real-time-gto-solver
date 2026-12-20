// Development-only transport: replays sample WebSocket traffic in the same
// message shapes the capture worker sends. Used when panel/panel.html is
// opened outside the extension.

const TICK_MS = 400;
const FEED = 'feed-1';
const CHAT = 'chat-2';

const SAMPLE_FRAMES = [
  { requestId: FEED, sent: true, opcode: 1, payload: () => JSON.stringify({ op: 'subscribe', channels: ['ticker', 'trades'] }) },
  { requestId: FEED, opcode: 1, payload: (n) => JSON.stringify({ type: 'ticker', seq: n, price: 100 + (n % 17) / 4, bids: [[99.5, 2], [99.25, 7]], meta: { source: 'mock', nested: { depth: 3 } } }) },
  { requestId: CHAT, opcode: 1, payload: (n) => `42["message",{"id":${n},"user":"ada","text":"hello #${n}"}]` },
  { requestId: CHAT, sent: true, opcode: 1, payload: () => '2' },
  { requestId: CHAT, opcode: 1, payload: () => '3' },
  { requestId: FEED, opcode: 2, payload: (n) => btoa(String.fromCharCode(0, 1, 2, n % 256, 0xca, 0xfe, 0xba, 0xbe) + 'binary sample payload') },
  { requestId: FEED, opcode: 1, payload: (n) => `plain text frame ${n}` },
];

export function createMockTransport() {
  let listener = () => {};
  let timer = null;
  let tick = 0;

  const emit = (method, params) => listener({ type: 'event', method, params, sessionId: null, at: Date.now() });

  function openSocket(requestId, url) {
    emit('Network.webSocketCreated', { requestId, url });
    emit('Network.webSocketHandshakeResponseReceived', { requestId, response: { status: 101, headers: {} } });
  }

  function emitNextFrame() {
    const sample = SAMPLE_FRAMES[tick % SAMPLE_FRAMES.length];
    tick += 1;
    const method = sample.sent ? 'Network.webSocketFrameSent' : 'Network.webSocketFrameReceived';
    emit(method, { requestId: sample.requestId, response: { opcode: sample.opcode, payloadData: sample.payload(tick) } });
    if (tick === 20) emit('Network.webSocketFrameError', { requestId: CHAT, errorMessage: 'Invalid frame header' });
    if (tick === 24) emit('Network.webSocketClosed', { requestId: CHAT });
  }

  return {
    start() {
      listener({ type: 'started' });
      if (tick === 0) {
        openSocket(FEED, 'wss://stream.example.test/v2/feed?token=demo');
        openSocket(CHAT, 'wss://chat.example.test/socket.io/?EIO=4&transport=websocket');
      }
      timer ??= setInterval(emitNextFrame, TICK_MS);
    },
    stop() {
      clearInterval(timer);
      timer = null;
      listener({ type: 'stopped', reason: 'stopped_by_panel' });
    },
    reloadPage() {
      location.reload();
    },
    onMessage(nextListener) {
      listener = nextListener;
    },
    onNavigated() {},
    onTheme() {},
  };
}
