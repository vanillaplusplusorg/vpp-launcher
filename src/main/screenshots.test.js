'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fileURLToPath } = require('node:url');
const screenshots = require('./screenshots');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vpp-screenshots-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('lists PNG screenshots newest by Minecraft filename, with correctly escaped URLs', async t => {
  const root = await fixture(t);
  const dir = path.join(root, 'screenshots');
  assert.deepEqual(await screenshots.list(root), []);
  await fs.mkdir(dir);
  const older = '2026-12-07_22.23.15.png';
  const newer = '2026-12-08_12.00.02 #кадр.PNG';
  for (const name of [older, newer, 'notes.txt']) await fs.writeFile(path.join(dir, name), '');
  await fs.mkdir(path.join(dir, 'folder.png'));

  const items = await screenshots.list(root);
  assert.deepEqual(items.map(item => item.name), [newer, older]);
  assert.equal(fileURLToPath(items[0].url), path.join(dir, newer));
  assert.equal(screenshots.filePath(root, newer), path.join(dir, newer));
  await fs.unlink(path.join(dir, newer));
  assert.throws(() => screenshots.filePath(root, newer), /Скриншот недоступен/);
});

test('refuses traversal and linked screenshot directories', async t => {
  const root = await fixture(t);
  const dir = path.join(root, 'screenshots');
  const external = path.join(root, 'other');
  await fs.mkdir(external);
  await fs.writeFile(path.join(external, 'outside.png'), '');
  for (const name of ['../other/outside.png', '..\\other\\outside.png', 'outside:other.png']) {
    assert.throws(() => screenshots.filePath(root, name), /Некорректное имя/);
  }
  await fs.symlink(external, dir, 'junction');
  await assert.rejects(screenshots.list(root), /Папка скриншотов недоступна/);
  assert.throws(() => screenshots.filePath(root, 'outside.png'), /Папка скриншотов недоступна/);
});
