'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { cmp, downloadHostOk, digestOf, assetFor, shQuote, batQuote, spawnHiddenCmd, canWrite } = require('./updater');

test('a beta is older than the stable release with the same numbers', () => {
  assert.ok(cmp('1.1.11-beta.1', '1.1.11') < 0);
  assert.ok(cmp('1.1.11-beta.1', '1.1.10') > 0);
  assert.ok(cmp('1.1.11-beta.2', '1.1.11-beta.1') > 0);
  assert.ok(cmp('1.2.5-beta-2', '1.2.5-beta-1') > 0);
  assert.ok(cmp('1.2.5-beta-10', '1.2.5-beta-2') > 0);
  assert.ok(cmp('1.2.5-beta.10', '1.2.5-beta.2') > 0);
  assert.equal(cmp('1.1.10', '1.1.10'), 0);
  assert.ok(cmp('1.1.10', '1.1.9') > 0);
});

test('canWrite probes actual file creation instead of Windows W_OK', async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-canwrite-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  assert.equal(await canWrite(dir), true);
  assert.equal(await canWrite(path.join(dir, 'missing')), false);
  assert.deepEqual(await fsp.readdir(dir), []);
});

test('release assets use the same architecture names as the build configuration', () => {
  const version = '1.1.9';
  const names = ['portable.zip', 'arm64.zip', 'x64.zip', 'arm64.AppImage', 'x64.AppImage', 'arm64.tar.gz', 'x64.tar.gz'];
  const assets = names.map(suffix => ({ name: `VanillaPlusPlus-${version}-${suffix}` }));
  for (const [platform, arch, appImage, suffix] of [
    ['win32', 'x64', '', 'portable.zip'],
    ['darwin', 'arm64', '', 'arm64.zip'],
    ['darwin', 'x64', '', 'x64.zip'],
    ['linux', 'x64', '/app.AppImage', 'x64.AppImage'],
    ['linux', 'arm64', '/app.AppImage', 'arm64.AppImage'],
    ['linux', 'x64', '', 'x64.tar.gz'],
    ['linux', 'arm64', '', 'arm64.tar.gz'],
  ]) {
    assert.equal(assetFor(assets, version, platform, arch, appImage).name, `VanillaPlusPlus-${version}-${suffix}`);
  }
  const built = ['x86_64.AppImage', 'aarch64.AppImage'].map(suffix => ({ name: `VanillaPlusPlus-${version}-${suffix}` }));
  assert.equal(assetFor(built, version, 'linux', 'x64', '/app.AppImage').name, `VanillaPlusPlus-${version}-x86_64.AppImage`);
  assert.equal(assetFor(built, version, 'linux', 'arm64', '/app.AppImage').name, `VanillaPlusPlus-${version}-aarch64.AppImage`);
});

test('update files must come from GitHub over https with a sha256 digest', () => {
  assert.equal(downloadHostOk('https://github.com/o/r/releases/download/v1/a.zip'), true);
  assert.equal(downloadHostOk('https://evil.example/a.zip'), false);
  assert.equal(downloadHostOk('http://github.com/o/r/a.zip'), false);
  assert.equal(digestOf({ digest: 'sha256:' + 'a'.repeat(64) }), 'a'.repeat(64));
  assert.equal(digestOf({ digest: 'md5:aa' }), '');
});

test('shell and batch quoting neutralize metacharacters and newlines', () => {
  assert.equal(shQuote("/tmp/a'b$(id)"), "'/tmp/a'\\''b$(id)'");
  assert.equal(batQuote('C:\\Users\\Иван\\100%\r\n"evil'), 'C:\\Users\\Иван\\100%%evil');
});

test('spawnHiddenCmd validates .cmd path and quotes metacharacters for VBScript/cmd', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-cmd & (1)-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  assert.throws(() => spawnHiddenCmd(path.join(root, 'not-cmd.txt'), () => {}), /Некорректный путь/);
  assert.throws(() => spawnHiddenCmd(path.join(root, 'bad"quote.cmd'), () => {}), /Некорректный путь/);
  assert.throws(() => spawnHiddenCmd(path.join(root, 'bad\ncmd.cmd'), () => {}), /Некорректный путь/);

  const script = path.join(root, 'run.cmd');
  const launched = [];
  const vbs = spawnHiddenCmd(script, (cmd, args) => launched.push({ cmd, args }));
  assert.equal(vbs, path.join(root, 'run.vbs'));
  assert.equal(launched.length, 1);
  assert.match(launched[0].cmd, /wscript\.exe$/i);
  assert.deepEqual(launched[0].args, ['//B', '//Nologo', vbs]);
  const content = fs.readFileSync(vbs, 'utf16le').replace(/^\uFEFF/, '');
  assert.equal(content.trim(), `CreateObject("Wscript.Shell").Run "cmd.exe /d /s /c """"${script}""""", 0, False`);
});
