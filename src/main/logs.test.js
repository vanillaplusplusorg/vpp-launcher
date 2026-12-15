'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_LOG_BYTES, flattenLog4j, takeLogLines } = require('./logs');

test('partial log lines and unfinished XML remain bounded', () => {
  for (const id of ['game', 'output']) {
    const state = { pending: '' };
    for (let i = 0; i < 20; i++) takeLogLines(state, id, '<log4j:Event>' + 'x'.repeat(128 * 1024));
    assert.ok(state.pending.length <= MAX_LOG_BYTES);
  }
});

test('complete text lines and XML messages are emitted without losing the remainder', () => {
  const state = { pending: '' };
  assert.equal(takeLogLines(state, 'game', 'one\npar'), 'one\n');
  assert.equal(state.pending, 'par');
  assert.equal(takeLogLines(state, 'game', 'tial\n'), 'partial\n');
  const xml = { pending: '' };
  assert.equal(takeLogLines(xml, 'output', '<log4j:Event level="INFO"><log4j:Message><![CDATA[hello'), '');
  assert.equal(takeLogLines(xml, 'output', ']]></log4j:Message></log4j:Event>tail'), '[main/INFO]: hello\n');
  assert.equal(xml.pending, 'tail');
});

test('flattenLog4j preserves Throwable stack traces and handles truncated heads linearly', () => {
  const withStack = '<log4j:Event logger="net.mc" level="ERROR"><log4j:Message><![CDATA[Boom]]></log4j:Message><log4j:Throwable><![CDATA[java.lang.NPE\n\tat Foo.bar(Foo.java:1)]]></log4j:Throwable></log4j:Event>';
  assert.equal(flattenLog4j(withStack), '[net.mc/ERROR]: Boom\njava.lang.NPE\n\tat Foo.bar(Foo.java:1)');
  const truncated = '<log4j:Message><![CDATA[partial]]></log4j:Message></log4j:Event>';
  assert.equal(flattenLog4j(truncated), 'partial');
  const mixed = `${truncated}<log4j:Event logger="a" level="INFO"><log4j:Message><![CDATA[next]]></log4j:Message></log4j:Event>`;
  assert.equal(flattenLog4j(mixed), 'partial\n[a/INFO]: next');
  const start = Date.now();
  flattenLog4j('<log4j:Event level="INFO"><log4j:Message><![CDATA[hi]]></log4j:Message>' + 'a'.repeat(100000));
  assert.ok(Date.now() - start < 200);
});

test('takeLogLines flushes plain lines before open XML tags and avoids freezing on >64KB unclosed XML', () => {
  const s = { pending: '' };
  assert.equal(takeLogLines(s, 'output', 'boot line\n<log4j:Event level="INFO">'), 'boot line\n');
  assert.equal(s.pending, '<log4j:Event level="INFO">');

  const unclosed = { pending: '' };
  const big = '<log4j:Event level="INFO">' + 'x'.repeat(70 * 1024) + '\n';
  const out = takeLogLines(unclosed, 'output', big);
  assert.ok(out.length > 0);
  assert.equal(unclosed.pending, '');
});
