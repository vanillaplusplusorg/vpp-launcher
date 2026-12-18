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

test('Cyrillic and bracketed packs stay distinct and deleting an inactive shader preserves the active one', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-packs-ru-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  const s1 = path.join(root, 'Текстуры.zip');
  const s2 = path.join(root, 'Звуки.zip');
  const s3 = path.join(root, '[1.21] Пак.zip');
  await fsp.writeFile(s1, 'a');
  await fsp.writeFile(s2, 'b');
  await fsp.writeFile(s3, 'c');

  const added = await packs.add(root, 'resourcepack', [s1, s2, s3]);
  assert.deepEqual(added.map(r => r.file), ['Текстуры.zip', 'Звуки.zip', '[1.21] Пак.zip']);
  await packs.setOn(root, 'resourcepack', '[1.21] Пак.zip', false);
  const removedToken = await packs.remove(root, 'resourcepack', '[1.21] Пак.zip');
  assert.equal(removedToken, '[1.21] Пак.zip');
  await packs.restore(root, 'resourcepack', removedToken);
  const listedPacks = await packs.list(root, 'resourcepack');
  assert.equal(listedPacks.find(p => p.file === '[1.21] Пак.zip')?.enabled, false);

  const sh1 = path.join(root, 'Complementary.zip');
  const sh2 = path.join(root, '[1.21] BSL.zip');
  await fsp.writeFile(sh1, 'sh1');
  await fsp.writeFile(sh2, 'sh2');
  await packs.place(root, 'shader', sh1, 'Complementary.zip', { enable: true });
  await packs.place(root, 'shader', sh2, '[1.21] BSL.zip', { enable: false });

  await packs.remove(root, 'shader', '[1.21] BSL.zip');
  let shaders = await packs.list(root, 'shader');
  assert.equal(shaders.find(s => s.file === 'Complementary.zip')?.enabled, true);

  await packs.restore(root, 'shader', '[1.21] BSL.zip');
  shaders = await packs.list(root, 'shader');
  assert.equal(shaders.find(s => s.file === 'Complementary.zip')?.enabled, true);
  assert.equal(shaders.find(s => s.file === '[1.21] BSL.zip')?.enabled, false);
});
