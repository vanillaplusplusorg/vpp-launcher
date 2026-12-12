'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { readInstallGameDir, detectInstallContext, resolveGameRoot } = require('./paths');

test('resolveGameRoot follows env > settings > install.json > portable > appData precedence', () => {
  const base = {
    appDataDir: path.join(os.tmpdir(), 'appdata'),
    gameDirName: '.vanilla-plus-plus',
    installDir: path.join(os.tmpdir(), 'launcher'),
    isPackaged: true,
    platform: 'win32',
    hasUninstaller: false,
    hasPortableMarker: false,
  };

  assert.equal(
    resolveGameRoot({ ...base, envGameDir: path.join(os.tmpdir(), 'env-game'), settingsGameDir: path.join(os.tmpdir(), 'set-game'), installGameDir: path.join(os.tmpdir(), 'inst-game') }),
    path.resolve(path.join(os.tmpdir(), 'env-game')),
  );
  assert.equal(
    resolveGameRoot({ ...base, settingsGameDir: path.join(os.tmpdir(), 'set-game'), installGameDir: path.join(os.tmpdir(), 'inst-game') }),
    path.resolve(path.join(os.tmpdir(), 'set-game')),
  );
  assert.equal(
    resolveGameRoot({ ...base, installGameDir: path.join(os.tmpdir(), 'inst-game') }),
    path.resolve(path.join(os.tmpdir(), 'inst-game')),
  );
  // Packaged Windows build without Uninstall.cmd is portable: store game inside launcher folder
  assert.equal(
    resolveGameRoot(base),
    path.join(base.installDir, '.vanilla-plus-plus'),
  );
  // Installed Windows build with Uninstall.cmd uses appData when no custom install.json exists
  assert.equal(
    resolveGameRoot({ ...base, hasUninstaller: true }),
    path.join(base.appDataDir, '.vanilla-plus-plus'),
  );
  // Unpackaged dev run uses appData unless portable marker is present
  assert.equal(
    resolveGameRoot({ ...base, isPackaged: false }),
    path.join(base.appDataDir, '.vanilla-plus-plus'),
  );
  assert.equal(
    resolveGameRoot({ ...base, isPackaged: false, hasPortableMarker: true }),
    path.join(base.installDir, '.vanilla-plus-plus'),
  );
  // Non-Windows packaged build uses appData unless explicit portable marker is present
  assert.equal(
    resolveGameRoot({ ...base, platform: 'linux' }),
    path.join(base.appDataDir, '.vanilla-plus-plus'),
  );
  assert.equal(
    resolveGameRoot({ ...base, platform: 'linux', hasPortableMarker: true }),
    path.join(base.installDir, '.vanilla-plus-plus'),
  );
});

test('detectInstallContext reads install.json and detects uninstaller and portable markers', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vpp-paths-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  assert.deepEqual(detectInstallContext(dir), {
    installGameDir: '',
    hasUninstaller: false,
    hasPortableMarker: false,
  });

  const customGame = path.join(dir, '..', 'custom-game');
  await fs.writeFile(path.join(dir, 'install.json'), JSON.stringify({ gameDir: customGame }), 'utf8');
  await fs.writeFile(path.join(dir, 'Uninstall.cmd'), '@echo off\r\n', 'utf8');
  await fs.writeFile(path.join(dir, 'portable.txt'), '', 'utf8');

  assert.deepEqual(detectInstallContext(dir), {
    installGameDir: path.resolve(customGame),
    hasUninstaller: true,
    hasPortableMarker: true,
  });

  // Corrupt or control-char install.json is ignored safely
  await fs.writeFile(path.join(dir, 'install.json'), JSON.stringify({ gameDir: 'C:\\bad\npath' }), 'utf8');
  assert.equal(readInstallGameDir(dir), '');
  await fs.writeFile(path.join(dir, 'install.json'), '{not-json', 'utf8');
  assert.equal(readInstallGameDir(dir), '');
});
