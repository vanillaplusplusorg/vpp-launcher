'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAddress, validAddress, flatten, iconOf, readVarint, statusOf } = require('./ping');

test('a server favicon must be a data image without markup', () => {
  assert.equal(iconOf({ favicon: 'data:image/png;base64,abc' }), 'data:image/png;base64,abc');
  assert.equal(iconOf({ favicon: 'https://evil/x.png' }), null);
  assert.equal(iconOf({ favicon: 'data:image/png;base64,a" onerror=x' }), null);
  assert.equal(iconOf({ favicon: '<img>' }), null);
  assert.equal(iconOf({ favicon: 'data:image/' + 'a'.repeat(200001) }), null);
});

test('truncated, oversized and malformed status fields are rejected', () => {
  assert.equal(readVarint(Buffer.from([0x80]), 0), null);
  assert.throws(() => readVarint(Buffer.from([255, 255, 255, 255, 255, 0]), 0));
  for (const body of [Buffer.alloc(0), Buffer.from([8, 123]), Buffer.from([4, 110, 117, 108, 108])]) {
    assert.throws(() => statusOf(body, 0));
  }
  const json = Buffer.from('{"players":{"online":1}}');
  assert.equal(statusOf(Buffer.concat([Buffer.from([json.length]), json]), 0).players.online, 1);
});

test('parseAddress handles IPv6, port zero and rejects malformed addresses', () => {
  assert.deepEqual(parseAddress('mc.vanillaplus.plus'), { host: 'mc.vanillaplus.plus', port: null });
  assert.deepEqual(parseAddress('mc.vanillaplus.plus:25566'), { host: 'mc.vanillaplus.plus', port: 25566 });
  assert.deepEqual(parseAddress('example.com:0'), { host: 'example.com', port: 0 });
  assert.deepEqual(parseAddress('::1'), { host: '::1', port: null });
  assert.deepEqual(parseAddress('[::1]:25565'), { host: '::1', port: 25565 });
  assert.throws(() => parseAddress(''));
  assert.throws(() => parseAddress('example.com:abc'));
  assert.equal(flatten({ text: 'hi ', extra: 'world' }), 'hi world');

  let deep = { text: 'leaf' };
  for (let i = 0; i < 6000; i++) deep = { extra: [deep] };
  assert.equal(flatten(deep), '');
  assert.equal(flatten({ text: { toString: null, valueOf: null } }), '');

  assert.equal(validAddress('mc.vanillaplus.plus'), true);
  assert.equal(validAddress('[::1]:25565'), true);
  assert.equal(validAddress('example.com:0'), false);
  assert.equal(validAddress('example.com:99999'), false);
  assert.equal(validAddress('---'), false);
});
