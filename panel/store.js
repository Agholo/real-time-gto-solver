// Holds captured connections and frames, built from DevTools Protocol events.

import { base64ToBytes, byteSize, findEmbeddedJson, isBinaryOpcode, parseText } from './decode.js';

const DEFAULT_MAX_FRAMES = 50_000;
const TRIM_FRACTION = 0.1;
const SWITCHING_PROTOCOLS = 101;
const UNKNOWN_URL = '';

/**
 * @param {{ maxFrames?: number }} [options]
 */
export function createStore({ maxFrames = DEFAULT_MAX_FRAMES } = {}) {
  /** @type {Map<string, object>} */
  const connections = new Map();
  let frames = [];
  let nextFrameId = 1;

  function connectionFor(key, at) {
    let connection = connections.get(key);
    if (!connection) {
      // No "created" event means the socket was already open when capture began.
      connection = { key, url: UNKNOWN_URL, status: 'open', openedAt: at, sent: 0, received: 0 };
      connections.set(key, connection);
    }
    return connection;
  }

  function addFrame(connection, direction, at, fields) {
    const frame = { id: nextFrameId, connectionKey: connection.key, direction, at, ...timingOf(connection, direction, at), ...fields };
    nextFrameId += 1;
    frames.push(frame);
    if (direction === 'sent') connection.sent += 1;
    if (direction === 'received') connection.received += 1;
    return frame;
  }

  // How long the socket had been quiet, and for the first frame received after one was sent, how long
  // that took: the nearest a socket has to a response time. Both are kept on the connection as it goes.
  function timingOf(connection, direction, at) {
    const sinceLast = connection.lastFrameAt === undefined ? null : at - connection.lastFrameAt;
    const isFirstReply = direction === 'received' && connection.awaitingReplySince !== undefined;
    const replyAfter = isFirstReply ? at - connection.awaitingReplySince : null;
    connection.lastFrameAt = at;
    if (direction === 'sent') connection.awaitingReplySince = at;
    if (isFirstReply) delete connection.awaitingReplySince;
    return { sinceLast, replyAfter };
  }

  function addDataFrame(connection, direction, at, response) {
    const isBinary = isBinaryOpcode(response.opcode);
    const payload = response.payloadData;
    const embedded = isBinary ? findEmbeddedJson(base64ToBytes(payload)) : null;
    const frame = addFrame(connection, direction, at, {
      opcode: response.opcode,
      isBinary,
      payload,
      size: byteSize(payload, isBinary),
      // A binary frame that wraps JSON keeps the readable part for search, preview and detail.
      ...(embedded && { text: embedded.text, textOffset: embedded.offset, label: labelOf(embedded.value) }),
    });
    return { frame, message: embedded ? embedded.value : textMessage(isBinary, payload) };
  }

  function trim() {
    if (frames.length <= maxFrames) return false;
    frames = frames.slice(Math.ceil(maxFrames * TRIM_FRACTION));
    return true;
  }

  /**
   * @param {{ method: string, params: object, sessionId: string | null, at: number }} event
   * @returns {{ frame: object | null, message: object | null, trimmed: boolean }}
   *   `message` is the frame's JSON content when it has one, for protocol-specific views.
   */
  function applyEvent({ method, params, sessionId, at }) {
    const key = `${sessionId ?? 'page'}:${params.requestId}`;
    const connection = connectionFor(key, at);
    let frame = null;
    let message = null;

    switch (method) {
      case 'Network.webSocketCreated':
        connection.url = params.url;
        connection.status = 'connecting';
        break;
      case 'Network.webSocketWillSendHandshakeRequest':
        connection.requestHeaders = params.request.headers;
        break;
      case 'Network.webSocketHandshakeResponseReceived':
        connection.httpStatus = params.response.status;
        connection.responseHeaders = params.response.headers;
        connection.status = params.response.status === SWITCHING_PROTOCOLS ? 'open' : 'failed';
        break;
      case 'Network.webSocketFrameSent':
        ({ frame, message } = addDataFrame(connection, 'sent', at, params.response));
        break;
      case 'Network.webSocketFrameReceived':
        ({ frame, message } = addDataFrame(connection, 'received', at, params.response));
        break;
      case 'Network.webSocketFrameError':
        frame = addFrame(connection, 'error', at, {
          opcode: null,
          isBinary: false,
          payload: params.errorMessage,
          size: 0,
        });
        break;
      case 'Network.webSocketClosed':
        connection.status = 'closed';
        connection.closedAt = at;
        break;
      default:
        break;
    }

    return { frame, message, trimmed: trim() };
  }

  function clear() {
    connections.clear();
    frames = [];
  }

  return {
    applyEvent,
    clear,
    getFrames: () => frames,
    getConnections: () => [...connections.values()],
    getConnection: (key) => connections.get(key),
    toJSON: () => ({
      exportedAt: new Date().toISOString(),
      connections: [...connections.values()].map(({ lastFrameAt, awaitingReplySince, ...connection }) => connection),
      // Derived fields are rebuilt from the payload and the times on import.
      frames: frames.map(({ text, textOffset, label, sinceLast, replyAfter, ...frame }) => frame),
    }),
  };
}

function labelOf(message) {
  return typeof message.name === 'string' ? message.name : undefined;
}

function textMessage(isBinary, payload) {
  if (isBinary) return null;
  const parsed = parseText(payload);
  const isObject = parsed.kind === 'json' && !Array.isArray(parsed.value);
  return isObject ? parsed.value : null;
}

/**
 * Builds the predicate behind the toolbar filters.
 * Text is a case-insensitive substring, or a regular expression when written /like this/.
 *
 * @param {{ connectionKey?: string | null, direction?: string, text?: string }} filters
 * @returns {{ matches: (frame: object) => boolean, error: string | null }}
 */
export function createFrameFilter({ connectionKey = null, direction = 'all', text = '' }) {
  const { matchesText, error } = createTextMatcher(text.trim());
  const matches = (frame) => {
    if (connectionKey && frame.connectionKey !== connectionKey) return false;
    if (direction !== 'all' && frame.direction !== direction) return false;
    return matchesText(frame.text ?? frame.payload);
  };
  return { matches, error };
}

function createTextMatcher(text) {
  if (!text) return { matchesText: () => true, error: null };

  const regexSource = /^\/(.+)\/([a-z]*)$/.exec(text);
  if (regexSource) {
    try {
      // Global and sticky flags make test() stateful across frames.
      const regex = new RegExp(regexSource[1], regexSource[2].replace(/[gy]/g, ''));
      return { matchesText: (payload) => regex.test(payload), error: null };
    } catch (error) {
      return { matchesText: () => false, error: error.message };
    }
  }

  const needle = text.toLowerCase();
  return { matchesText: (payload) => payload.toLowerCase().includes(needle), error: null };
}
