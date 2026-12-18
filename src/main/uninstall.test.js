'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

function loadUninstall() {
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return { app: {}, BrowserWindow: function () {}, ipcMain: {} };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  const resolved = require.resolve('./uninstall');
  delete require.cache[resolved];
  try {
    return require('./uninstall');
  } finally {
    Module._load = originalLoad;
  }
}

test('safeTarget validates install and game paths strictly', () => {
  const { safeTarget } = loadUninstall();
  assert.equal(safeTarget(''), '');
  assert.equal(safeTarget('C:\\bad\npath'), '');
  assert.equal(safeTarget('C:\\bad\0path'), '');
  assert.equal(safeTarget(path.parse(process.cwd()).root), '');
  assert.equal(safeTarget(path.join(process.cwd(), 'not-ours'), { mustBeOwned: true }), '');
  for (const name of ['Vanilla++', 'VanillaPlus', 'vanilla-plus']) {
    const dir = path.join(process.cwd(), name);
    assert.equal(safeTarget(dir, { mustBeOwned: true }), path.resolve(dir));
  }
  const game = path.join(process.cwd(), 'MyGame');
  assert.equal(safeTarget(game), path.resolve(game));
});

test('buildUninstallScript kills running launcher under :wipe and never recursively wipes arbitrary gameDir', () => {
  const { buildUninstallScript } = loadUninstall();
  const install = path.join(process.cwd(), 'Vanilla++');
  const gameDir = path.join(process.cwd(), 'Games');
  const script = buildUninstallScript({
    install,
    extraDirs: [path.join(process.cwd(), 'AppData')],
    gameDir,
    pid: 12345,
    vbs: path.join(process.cwd(), 'u.vbs'),
  });
  const wipeIdx = script.indexOf(':wipe');
  const killIdx = script.indexOf('taskkill /f /im "Vanilla++.exe"');
  assert.ok(wipeIdx > 0 && killIdx > wipeIdx, 'taskkill must run inside :wipe so open launcher instances are closed');
  assert.ok(!script.includes(`rmdir /s /q "${path.resolve(gameDir)}"`), 'must not recursively wipe arbitrary gameDir');
  assert.ok(script.includes(`rmdir /s /q "${path.join(path.resolve(gameDir), 'mods')}"`));
  assert.ok(script.includes(`rmdir "${path.resolve(gameDir)}" >nul 2>&1`));
});
