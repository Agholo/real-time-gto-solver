// Turns a file written by Export JSON back into the capture events the store
// understands, so a saved session can be reopened.

const PAGE_SESSION = 'page';

/**
 * @param {{ connections?: object[], frames?: object[] }} exported
 * @returns {Generator<{ method: string, params: object, sessionId: string | null, at: number }>}
 */
export function* exportToEvents({ connections = [], frames = [] }) {
  for (const connection of connections) {
    const target = targetOf(connection.key);
    const at = connection.openedAt;
    if (connection.url) yield event('Network.webSocketCreated', target, at, { url: connection.url });
    if (connection.httpStatus !== undefined) {
      const response = { status: connection.httpStatus, headers: connection.responseHeaders ?? {} };
      yield event('Network.webSocketHandshakeResponseReceived', target, at, { response });
    }
  }

  for (const frame of frames) {
    const target = targetOf(frame.connectionKey);
    if (frame.direction === 'error') {
      yield event('Network.webSocketFrameError', target, frame.at, { errorMessage: frame.payload });
      continue;
    }
    const method = frame.direction === 'sent' ? 'Network.webSocketFrameSent' : 'Network.webSocketFrameReceived';
    yield event(method, target, frame.at, { response: { opcode: frame.opcode, payloadData: frame.payload } });
  }

  for (const connection of connections) {
    if (connection.status !== 'closed') continue;
    yield event('Network.webSocketClosed', targetOf(connection.key), connection.closedAt ?? connection.openedAt, {});
  }
}

function event(method, { sessionId, requestId }, at, params) {
  return { method, params: { requestId, ...params }, sessionId, at };
}

// A connection key is "<debugger session or 'page'>:<request id>".
function targetOf(key) {
  const separator = key.indexOf(':');
  const session = key.slice(0, separator);
  return { sessionId: session === PAGE_SESSION ? null : session, requestId: key.slice(separator + 1) };
}
