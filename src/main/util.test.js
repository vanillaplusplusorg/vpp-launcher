'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { readTail, cachedJson, rulesAllow, insideRoot, stripMarkdown } = require('./util');

test('log tail reads only the bounded final bytes, including empty files', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vpp-log-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'output.log');
  await fs.writeFile(file, Buffer.concat([Buffer.alloc(2 * 1024 * 1024, 65), Buffer.from('last-line')]));
  assert.equal((await readTail(file, 9)).toString(), 'last-line');
  assert.equal((await readTail(file, 1024)).length, 1024);
  await fs.writeFile(file, '');
  assert.equal((await readTail(file, 1024)).length, 0);
});

test('cachedJson preserves working cache on bad HTML, enforces sha1 and respects abort', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vpp-cache-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'manifest.json');
  await fs.writeFile(file, '{"ok":true}');
  let response = () => new Response('<html>portal</html>');
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    opts?.signal?.throwIfAborted();
    return response();
  });
  // Captive portal HTML must not overwrite the existing valid offline cache.
  assert.deepEqual(await cachedJson('https://example.invalid/m.json', file), { ok: true });
  assert.equal(await fs.readFile(file, 'utf8'), '{"ok":true}');

  // Wrong sha1 must reject instead of returning an unverified cached file.
  const goodBody = '{"v":2}';
  const goodSha1 = crypto.createHash('sha1').update(goodBody).digest('hex');
  response = () => new Response('{"v":999}');
  await assert.rejects(() => cachedJson('https://example.invalid/m.json', file, { sha1: goodSha1 }), /повреждён/);

  // Aborted request must reject rather than silently returning stale cache.
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(() => cachedJson('https://example.invalid/m.json', file, { signal: ac.signal }), { name: 'AbortError' });
});

test('rulesAllow checks non-x86 architectures accurately', () => {
  const other = process.arch === 'arm64' ? 'x86_64' : 'arm64';
  assert.equal(rulesAllow([{ action: 'allow', os: { arch: other } }]), false);
  assert.equal(rulesAllow([{ action: 'allow', os: { arch: process.arch } }]), true);
});

test('insideRoot handles sibling prefixes, ..foo names, root flag, and stripMarkdown preserves identifiers', () => {
  const base = path.join(os.tmpdir(), 'vpp-root');
  assert.equal(insideRoot(base, path.join(base, 'logs', 'a.log')), true);
  assert.equal(insideRoot(base, path.join(base, '..foo')), true);
  assert.equal(insideRoot(base, base), false);
  assert.equal(insideRoot(base, base, { allowRoot: true }), true);
  assert.equal(insideRoot(base, `${base}2`), false);
  assert.equal(insideRoot(base, path.join(base, '..', 'outside')), false);

  assert.equal(stripMarkdown('Use `fabric_api` >= 0.9 -> 1.0<br><b>ok</b>'), 'Use fabric_api >= 0.9 -> 1.0\n ok');
  assert.equal(stripMarkdown('[![Discord](https://img.svg)](https://discord.gg/abc) Hello'), 'Hello');
});
