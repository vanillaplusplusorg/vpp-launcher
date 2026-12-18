'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const mods = require('./mods');
const zip = require('./fixtures/zip');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vpp-mods-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'mods'));
  const jar = zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id: 'example', name: 'Example', version: '1' }) }]);
  const old = path.join(root, 'mods', 'old.jar');
  const source = path.join(root, 'new.jar');
  await fs.writeFile(old, jar);
  await fs.writeFile(source, jar);
  return { root, jar, old, source };
}

test('adding a mod already in mods never deletes its source', async t => {
  const { root, old, jar } = await fixture(t);
  await mods.add(root, '26.2', [old]);
  assert.deepEqual(await fs.readFile(old), jar);
});

test('copy failure preserves the working mod', async t => {
  const { root, old, jar, source } = await fixture(t);
  t.mock.method(fs, 'copyFile', async () => { throw new Error('disk full'); });
  await assert.rejects(mods.add(root, '26.2', [source]), /disk full/);
  assert.deepEqual(await fs.readFile(old), jar);
});

test('commit failure preserves the working mod', async t => {
  const { root, old, jar, source } = await fixture(t);
  t.mock.method(fs, 'rename', async () => { throw new Error('file busy'); });
  await assert.rejects(mods.add(root, '26.2', [source]), /file busy/);
  assert.deepEqual(await fs.readFile(old), jar);
});

test('two files for one mod in a batch leave only the last version', async t => {
  const { root, source, jar } = await fixture(t);
  const next = path.join(root, 'next.jar');
  await fs.writeFile(next, jar);
  await mods.add(root, '26.2', [source, next]);
  assert.deepEqual(await fs.readdir(path.join(root, 'mods')), ['next.jar']);
});

test('a rejected recycle operation keeps the mod available and ignores pack trash folders', async t => {
  const { root, old, jar } = await fixture(t);
  await mods.remove(root, path.basename(old));
  const trash = path.join(root, 'launcher', 'removed');
  await fs.mkdir(path.join(trash, 'shader'));
  const recycle = t.mock.fn(async () => { throw new Error('recycle bin unavailable'); });
  await mods.emptyTrash(root, recycle);
  assert.equal(recycle.mock.callCount(), 1);
  assert.deepEqual(await fs.readFile(path.join(trash, path.basename(old))), jar);
});

test('keepExisting preserves an installed mod version while default add replaces it', async t => {
  const { root } = await fixture(t);
  const older = zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id: 'sodium', name: 'Sodium', version: '0.9.5-beta.3' }) }]);
  const newer = zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id: 'sodium', name: 'Sodium', version: '0.9.5' }) }]);
  const olderSrc = path.join(root, 'sodium-0.9.5-beta.3.jar');
  const newerSrc = path.join(root, 'sodium-0.9.5.jar');
  await fs.writeFile(olderSrc, older);
  await fs.writeFile(newerSrc, newer);
  await mods.add(root, '26.3', [olderSrc]);
  const [kept] = await mods.add(root, '26.3', [newerSrc], { keepExisting: true });
  assert.equal(kept.kept, true);
  assert.equal(kept.file, 'sodium-0.9.5-beta.3.jar');
  assert.deepEqual(await fs.readFile(path.join(root, 'mods', 'sodium-0.9.5-beta.3.jar')), older);
  const [replaced] = await mods.add(root, '26.3', [newerSrc]);
  assert.equal(replaced.replaced, true);
  assert.deepEqual(await fs.readFile(path.join(root, 'mods', 'sodium-0.9.5.jar')), newer);
});

test('bracketed/Cyrillic mods delete cleanly, case-only renames keep the mod, and disabled+enabled twins are both replaced', async t => {
  const { root } = await fixture(t);
  const modDir = path.join(root, 'mods');
  await fs.rm(path.join(modDir, 'old.jar'));

  const ruJar = zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id: 'ru_mod', name: 'Мой Мод', version: '1.0' }) }]);
  const ruSrc = path.join(root, '[1.21] МойМод.jar');
  await fs.writeFile(ruSrc, ruJar);
  await mods.add(root, '26.3', [ruSrc]);
  const token = await mods.remove(root, '[1.21] МойМод.jar');
  assert.equal(token, '[1.21] МойМод.jar');
  await mods.restore(root, token);
  assert.ok((await fs.readdir(modDir)).includes('[1.21] МойМод.jar'));

  const sod1 = zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id: 'sodium', name: 'Sodium', version: '1' }) }]);
  const sod2 = zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id: 'sodium', name: 'Sodium', version: '2' }) }]);
  await fs.writeFile(path.join(modDir, 'Sodium.jar'), sod1);
  const lowerSrc = path.join(root, 'sodium.jar');
  await fs.writeFile(lowerSrc, sod2);
  await mods.add(root, '26.3', [lowerSrc]);
  const afterCase = await fs.readdir(modDir);
  const sodFile = afterCase.find(f => f.toLowerCase() === 'sodium.jar');
  assert.ok(sodFile, 'case-only replacement must not delete the new mod');
  assert.deepEqual(await fs.readFile(path.join(modDir, sodFile)), sod2);

  await fs.writeFile(path.join(modDir, 'a-sodium-old.jar.disabled'), sod1);
  const sod3Src = path.join(root, 'sodium-3.jar');
  await fs.writeFile(sod3Src, sod2);
  await mods.add(root, '26.3', [sod3Src]);
  const afterTwin = (await fs.readdir(modDir)).filter(f => /sodium/i.test(f));
  assert.deepEqual(afterTwin, ['sodium-3.jar']);
});
