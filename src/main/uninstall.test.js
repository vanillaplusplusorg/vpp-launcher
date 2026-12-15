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
