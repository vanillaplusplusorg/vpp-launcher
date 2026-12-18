'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { targetDir, gameTargetDir, checkGameDirSafe, writeInstallConfig, readInstallGameDir, installTrustedZip } = require('./install');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vpp-setup-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const target = path.join(root, 'Vanilla++');
  await fs.mkdir(target);
  await fs.writeFile(path.join(target, 'Vanilla++.exe'), 'old-app');
  await fs.writeFile(path.join(target, 'user.txt'), 'user-data');
  return { root, target };
}

async function unpack(_zip, staged) {
  await fs.writeFile(path.join(staged, 'Vanilla++.exe'), 'new-app');
}

test('failed extraction never touches a working installation', async t => {
  const { target } = await fixture(t);
  await assert.rejects(installTrustedZip(target, target, 'dummy.zip', async () => {
    throw new Error('bad archive');
  }), /bad archive/);
  assert.equal(await fs.readFile(path.join(target, 'Vanilla++.exe'), 'utf8'), 'old-app');
  assert.equal(await fs.readFile(path.join(target, 'user.txt'), 'utf8'), 'user-data');
});

test('new and existing installations work, preserving user files and a previous tree', async t => {
  const { root, target } = await fixture(t);
  assert.equal(await installTrustedZip(target, target, 'dummy.zip', unpack), target);
  assert.equal(await fs.readFile(path.join(target, 'Vanilla++.exe'), 'utf8'), 'new-app');
  assert.equal(await fs.readFile(path.join(target, 'user.txt'), 'utf8'), 'user-data');
  const previous = (await fs.readdir(root)).find(name => name.startsWith('Vanilla++.previous-'));
  assert.equal(await fs.readFile(path.join(root, previous, 'Vanilla++.exe'), 'utf8'), 'old-app');
  const fresh = path.join(root, 'fresh', 'Vanilla++');
  await installTrustedZip(fresh, fresh, 'dummy.zip', unpack);
  assert.equal(await fs.readFile(path.join(fresh, 'Vanilla++.exe'), 'utf8'), 'new-app');
});

test('failure to commit restores the old tree', async t => {
  const { target } = await fixture(t);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (from.startsWith(target + '.install-')) throw new Error('rename denied');
    return rename(from, to);
  });
  await assert.rejects(installTrustedZip(target, target, 'dummy.zip', unpack), /rename denied/);
  assert.equal(await fs.readFile(path.join(target, 'Vanilla++.exe'), 'utf8'), 'old-app');
  assert.equal(await fs.readFile(path.join(target, 'user.txt'), 'utf8'), 'user-data');
});

test('foreign directories are rejected without touching their files', async t => {
  const { target } = await fixture(t);
  await fs.unlink(path.join(target, 'Vanilla++.exe'));
  await assert.rejects(installTrustedZip(target, target, 'dummy.zip', unpack), /Папка не пуста/);
  assert.equal(await fs.readFile(path.join(target, 'user.txt'), 'utf8'), 'user-data');
  assert.throws(() => targetDir(path.parse(target).root, target), /не корень диска/);
});

test('gameTargetDir validates custom game folder and rejects unsafe targets', async t => {
  const { root, target } = await fixture(t);
  const fallback = path.join(root, '.vanilla-plus-plus');
  const custom = path.join(root, 'Games', 'VPP');

  assert.equal(gameTargetDir('', fallback, target), path.resolve(fallback));
  assert.equal(gameTargetDir(custom, fallback, target), path.resolve(custom));
  assert.throws(() => gameTargetDir(path.parse(target).root, fallback, target), /не корень диска/);
  assert.throws(() => gameTargetDir('C:\\bad\npath', fallback, target), /Некорректный путь/);
  assert.throws(() => gameTargetDir(target, fallback, target), /внутри папки установки/);
  assert.throws(() => gameTargetDir(path.join(target, 'game'), fallback, target), /внутри папки установки/);
  assert.throws(() => gameTargetDir(root, fallback, target), /внутри папки установки/);

  const foreign = path.join(root, 'Documents');
  await fs.mkdir(foreign);
  await fs.writeFile(path.join(foreign, 'taxes.pdf'), 'important');
  await assert.rejects(() => checkGameDirSafe(foreign), /сторонние файлы/);

  const mcDir = path.join(root, 'ExistingMC');
  await fs.mkdir(path.join(mcDir, 'mods'), { recursive: true });
  await checkGameDirSafe(mcDir);
});

test('install.json persists chosen gameDir and survives reinstall', async t => {
  const { root, target } = await fixture(t);
  const custom = path.join(root, 'MyGame');
  await writeInstallConfig(target, custom);
  assert.equal(readInstallGameDir(target), path.resolve(custom));

  await installTrustedZip(target, target, 'dummy.zip', unpack);
  assert.equal(readInstallGameDir(target), path.resolve(custom));
});

test('installTrustedZip handles missing exe, active lock, and control chars in targetDir', async t => {
  const { root, target } = await fixture(t);
  await assert.rejects(
    installTrustedZip(target, target, 'dummy.zip', async () => {}),
    /не найден Vanilla\+\+\.exe/,
  );

  const lock = target + '.install-lock';
  await fs.mkdir(lock);
  await assert.rejects(installTrustedZip(target, target, 'dummy.zip', unpack), /Установка уже идёт/);
  await fs.rmdir(lock);

  assert.throws(() => targetDir(path.join(root, 'bad\nname'), target), /Некорректный путь/);
});
