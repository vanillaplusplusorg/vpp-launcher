'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { openZip, readEntry } = require('./zip');
const { offlineUuid } = require('./system');
const makeZip = require('./fixtures/zip');

test('readEntry rejects stored entries where compressed size differs from uncompressed size', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-zip-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const buf = makeZip([{ name: 'a.txt', data: 'hello world', method: 0, uncompressed: 0 }]);
  const file = path.join(root, 'tampered.zip');
  await fsp.writeFile(file, buf);

  const z = await openZip(file);
  assert.equal(await readEntry(z, 'a.txt'), null);
});

test('offlineUuid matches Minecraft OfflinePlayer UUIDv3 format deterministically', () => {
  // Known standard Minecraft OfflinePlayer:Notch MD5 UUIDv3
  assert.equal(offlineUuid('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f');
  assert.equal(offlineUuid('pashtetOWO'), offlineUuid('pashtetOWO'));
  assert.notEqual(offlineUuid('pashtetOWO'), offlineUuid('pashtetowo'));
});
