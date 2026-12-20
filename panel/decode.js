// Pure helpers that turn a frame payload into something readable.

const BINARY_OPCODE = 2;
const PREVIEW_CHARS = 300;
const PREVIEW_BYTES = 24;
const HEX_BYTES_PER_LINE = 16;
// Engine.IO / Socket.IO put a packet-type number in front of the JSON: 42["event",{}]
const PREFIXED_JSON = /^(\d{1,4})([[{][\s\S]*)$/;

const EMBEDDED_JSON_SCAN_BYTES = 64;
const OPEN_BRACE = 0x7b;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });
const strictTextDecoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Finds a JSON object that follows a short binary header, the way many custom
 * protocols frame their messages (sequence numbers and ids, then JSON).
 *
 * @param {Uint8Array} bytes
 * @returns {{ offset: number, text: string, value: object } | null}
 */
export function findEmbeddedJson(bytes) {
  const scanEnd = Math.min(bytes.length, EMBEDDED_JSON_SCAN_BYTES);
  let offset = bytes.indexOf(OPEN_BRACE);
  while (offset !== -1 && offset < scanEnd) {
    try {
      const text = strictTextDecoder.decode(bytes.subarray(offset));
      return { offset, text, value: JSON.parse(text) };
    } catch {
      // A header byte that happens to be "{". Try the next one.
      offset = bytes.indexOf(OPEN_BRACE, offset + 1);
    }
  }
  return null;
}

export function isBinaryOpcode(opcode) {
  return opcode === BINARY_OPCODE;
}

/** Payload size on the wire in bytes. Binary payloads arrive base64-encoded. */
export function byteSize(payload, isBinary) {
  if (!isBinary) return textEncoder.encode(payload).length;
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToText(bytes) {
  return textDecoder.decode(bytes);
}

/**
 * @returns {{ kind: 'json', prefix: string, value: unknown } | { kind: 'text' }}
 */
export function parseText(payload) {
  const text = payload.trim();
  const prefixed = PREFIXED_JSON.exec(text);
  const prefix = prefixed ? prefixed[1] : '';
  const body = prefixed ? prefixed[2] : text;
  if (!isJsonStart(body[0])) return { kind: 'text' };
  try {
    return { kind: 'json', prefix, value: JSON.parse(body) };
  } catch {
    return { kind: 'text' };
  }
}

function isJsonStart(char) {
  return char === '{' || char === '[';
}

export function hexDump(bytes, limit = bytes.length) {
  const lines = [];
  const end = Math.min(bytes.length, limit);
  for (let offset = 0; offset < end; offset += HEX_BYTES_PER_LINE) {
    const chunk = bytes.subarray(offset, Math.min(offset + HEX_BYTES_PER_LINE, end));
    const hex = Array.from(chunk, toHex).join(' ').padEnd(HEX_BYTES_PER_LINE * 3 - 1);
    const ascii = Array.from(chunk, toPrintable).join('');
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex}  ${ascii}`);
  }
  return lines.join('\n');
}

function toHex(byte) {
  return byte.toString(16).padStart(2, '0');
}

function toPrintable(byte) {
  return byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.';
}

/** One-line summary for the frame list. */
export function previewOf(frame) {
  if (frame.direction === 'error') return frame.payload;
  if (frame.text !== undefined) {
    const text = frame.text.slice(0, PREVIEW_CHARS);
    return frame.label ? `${frame.label}  ${text}` : text;
  }
  if (!frame.isBinary) return frame.payload.slice(0, PREVIEW_CHARS).replace(/\s+/g, ' ');
  // Whole base64 quads only, so the slice still decodes.
  const head = base64ToBytes(frame.payload.slice(0, Math.ceil(PREVIEW_BYTES / 3) * 4));
  return `Binary  ${Array.from(head.subarray(0, PREVIEW_BYTES), toHex).join(' ')}`;
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;

/**
 * A length of time between two frames, short enough for a column: "85 ms", "2.4 s", "3 min".
 * @param {number | null} ms
 * @returns {string} empty for null, when there was no earlier frame to measure from
 */
export function formatGap(ms) {
  if (ms === null || ms === undefined) return '';
  if (Math.round(ms) < SECOND_MS) return `${Math.round(ms)} ms`;
  if (ms < MINUTE_MS) return `${(ms / SECOND_MS).toFixed(1)} s`;
  return `${Math.round(ms / MINUTE_MS)} min`;
}

export function formatTime(epochMs) {
  const date = new Date(epochMs);
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}
