'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const packs = require('./packs');

test('placing a pack already in its folder never deletes it and copy errors keep the old file', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-packs-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const dir = packs.contentDir(root, 'resourcepack');
  await fsp.mkdir(dir, { recursive: true });
  const existing = path.join(dir, 'MyPack.zip');
  await fsp.writeFile(existing, 'original-pack');

  await packs.place(root, 'resourcepack', existing, 'MyPack.zip', { enable: true });
  assert.equal(await fsp.readFile(existing, 'utf8'), 'original-pack');

  const next = path.join(root, 'MyPack.zip');
  await fsp.writeFile(next, 'updated-pack');
  t.mock.method(fsp, 'copyFile', async () => { throw new Error('disk full'); });
  await assert.rejects(() => packs.place(root, 'resourcepack', next, 'MyPack.zip'), /disk full/);
  assert.equal(await fsp.readFile(existing, 'utf8'), 'original-pack');
});
