import assert from 'node:assert/strict';
import { test } from 'node:test';

import { base64ToBytes, byteSize, findEmbeddedJson, formatGap, formatSize, hexDump, parseText, previewOf } from '../panel/decode.js';

test('byteSize counts UTF-8 bytes for text frames', () => {
  assert.equal(byteSize('abc', false), 3);
  assert.equal(byteSize('héllo', false), 6);
  assert.equal(byteSize('', false), 0);
});

test('byteSize counts decoded bytes for base64 binary frames', () => {
  for (const length of [0, 1, 2, 3, 4, 31]) {
    const base64 = Buffer.alloc(length, 7).toString('base64');
    assert.equal(byteSize(base64, true), length);
  }
});

test('parseText reads plain JSON objects and arrays', () => {
  assert.deepEqual(parseText(' {"a":1} '), { kind: 'json', prefix: '', value: { a: 1 } });
  assert.deepEqual(parseText('[1,2]'), { kind: 'json', prefix: '', value: [1, 2] });
});

test('parseText splits a Socket.IO packet prefix from its JSON', () => {
  assert.deepEqual(parseText('42["message",{"id":7}]'), {
    kind: 'json',
    prefix: '42',
    value: ['message', { id: 7 }],
  });
});

test('parseText leaves non-JSON and bare scalars as text', () => {
  for (const payload of ['', '2', 'hello', '{broken', '42[broken', '"quoted"']) {
    assert.deepEqual(parseText(payload), { kind: 'text' });
  }
});

test('hexDump prints offset, hex and printable columns and honours the limit', () => {
  const bytes = base64ToBytes(Buffer.from('ABCDEFGHIJKLMNOPQR\x00').toString('base64'));
  const lines = hexDump(bytes).split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0], '00000000  41 42 43 44 45 46 47 48 49 4a 4b 4c 4d 4e 4f 50  ABCDEFGHIJKLMNOP');
  assert.equal(lines[1].trimEnd(), '00000010  51 52 00                                         QR.');
  assert.equal(hexDump(bytes, 16).split('\n').length, 1);
});

test('previewOf summarises text, binary and error frames on one line', () => {
  assert.equal(previewOf({ direction: 'received', isBinary: false, payload: 'a\n  b' }), 'a b');
  assert.equal(previewOf({ direction: 'error', isBinary: false, payload: 'Invalid frame header' }), 'Invalid frame header');
  const binary = Buffer.from([0xca, 0xfe, 0x01]).toString('base64');
  assert.equal(previewOf({ direction: 'sent', isBinary: true, payload: binary }), 'Binary  ca fe 01');
});

test('previewOf decodes only the head of a large binary frame', () => {
  const binary = Buffer.alloc(1000, 0xab).toString('base64');
  const preview = previewOf({ direction: 'received', isBinary: true, payload: binary });
  assert.equal(preview, `Binary  ${Array(24).fill('ab').join(' ')}`);
});

test('formatSize picks a readable unit', () => {
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(2048), '2.0 kB');
  assert.equal(formatSize(3 * 1024 * 1024), '3.0 MB');
});

const withHeader = (headerBytes, json) => new Uint8Array([...headerBytes, ...Buffer.from(json)]);

test('findEmbeddedJson reads JSON that follows a binary header', () => {
  const found = findEmbeddedJson(withHeader([0, 1, 0, 2, 0xff, 0x10], '{"name":"ping","n":1}'));
  assert.deepEqual(found, { offset: 6, text: '{"name":"ping","n":1}', value: { name: 'ping', n: 1 } });
});

test('findEmbeddedJson skips a header byte that looks like an opening brace', () => {
  const found = findEmbeddedJson(withHeader([0x7b, 0, 9], '{"ok":true}'));
  assert.deepEqual([found.offset, found.value], [3, { ok: true }]);
});

test('findEmbeddedJson keeps multi-byte text intact', () => {
  assert.equal(findEmbeddedJson(withHeader([0, 0], '{"user":"Марианна"}')).value.user, 'Марианна');
});

test('findEmbeddedJson returns null for binary without JSON or with JSON too deep in', () => {
  assert.equal(findEmbeddedJson(new Uint8Array([0, 1, 2, 3])), null);
  assert.equal(findEmbeddedJson(withHeader([0, 0], '{"cut":')), null);
  assert.equal(findEmbeddedJson(withHeader(new Array(64).fill(0), '{"late":1}')), null);
});

test('previewOf shows the JSON of a wrapped binary frame, led by its message name', () => {
  const frame = { direction: 'received', isBinary: true, payload: 'AAA=', text: '{"name":"game_end","pot":5}', label: 'game_end' };
  assert.equal(previewOf(frame), 'game_end  {"name":"game_end","pot":5}');
  assert.equal(previewOf({ ...frame, label: undefined }), '{"name":"game_end","pot":5}');
});

test('formatGap keeps a length of time short enough for a column', () => {
  assert.deepEqual([null, 0, 85, 999.6, 1000, 2400, 59900, 180000].map(formatGap), ['', '0 ms', '85 ms', '1.0 s', '1.0 s', '2.4 s', '59.9 s', '3 min']);
});
