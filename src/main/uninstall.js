'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { batQuote, spawnHiddenCmd } = require('./updater');
const gpupref = require('./gpupref');

const VERSION = require('../../package.json').version;
const UNINSTALL_REG = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VanillaPlus';
const APP_NAME = 'Vanilla++';

let win = null;

function installDir() {
  return path.dirname(process.execPath);
}

function safeTarget(dir, { mustBeOwned = false } = {}) {
  const raw = String(dir || '');
  if (!raw || /[\r\n\0]/.test(raw)) return '';
  const resolved = path.resolve(raw);
  if (path.parse(resolved).root === resolved) return '';
  if (mustBeOwned && !['vanilla++', 'vanillaplus', 'vanilla-plus'].includes(path.basename(resolved).toLowerCase())) {
    return '';
  }
  return resolved;
}

function quote(p) {
  return `"${batQuote(p)}"`;
}

async function removeLinks() {
  const menu = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', APP_NAME);
  await fsp.rm(menu, { recursive: true, force: true }).catch(() => {});
  await fsp.rm(path.join(path.dirname(menu), `${APP_NAME}.lnk`), { force: true }).catch(() => {});
  await fsp.rm(path.join(app.getPath('desktop'), `${APP_NAME}.lnk`), { force: true }).catch(() => {});
}

function scheduleWipe(extraDirs) {
  const install = safeTarget(installDir(), { mustBeOwned: true });
  const targets = install ? [install] : [];
  for (const dir of extraDirs) {
    const clean = safeTarget(dir);
    if (clean && !targets.some(t => t.toLowerCase() === clean.toLowerCase())) targets.push(clean);
  }
  if (!targets.length) return;
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'set /a N=0',
    ':wait',
    `tasklist /FI "PID eq ${process.pid}" 2>nul | find "${process.pid}" >nul`,
    'if errorlevel 1 goto wipe',
    'set /a N+=1',
    'if %N% GEQ 8 goto force',
    'ping -n 2 127.0.0.1 >nul',
    'goto wait',
    ':force',
    `taskkill /f /pid ${process.pid} >nul 2>&1`,
    'taskkill /f /im "Vanilla++.exe" >nul 2>&1',
    ':wipe',
    'ping -n 2 127.0.0.1 >nul',
  ];
  for (const dir of targets) {
    const tag = lines.length;
    const q = quote(dir);
    lines.push(
      'set /a N=0',
      `:rm${tag}`,
      `rmdir /s /q ${q}`,
      `if not exist ${q} goto next${tag}`,
      'set /a N+=1',
      `if %N% GEQ 15 goto next${tag}`,
      'ping -n 2 127.0.0.1 >nul',
      `goto rm${tag}`,
      `:next${tag}`,
    );
  }
  const script = path.join(app.getPath('temp'), `vanilla-plus-uninstall-${process.pid}.cmd`);
  const vbs = script.replace(/\.cmd$/i, '.vbs');
  lines.push(`del /q ${quote(vbs)}`, '(goto) 2>nul & del "%~f0"');
  fs.writeFileSync(script, lines.join('\r\n'), 'utf8');
  spawnHiddenCmd(script);
}

async function deleteRegistry() {
  await new Promise(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 3000);
    try {
      const child = spawn('reg', ['delete', UNINSTALL_REG, '/f'], { windowsHide: true, stdio: 'ignore' });
      child.once('exit', done);
      child.once('error', done);
    } catch {
      done();
    }
  });
}

async function run({ wipe, gameDir, javaPath }) {
  await removeLinks();
  if (gameDir) await gpupref.clearOwned(path.join(gameDir, 'runtime'), javaPath || '').catch(() => {});
  await deleteRegistry();
  const extra = [];
  if (wipe) {
    extra.push(app.getPath('userData'));
    if (gameDir) extra.push(gameDir);
  }
  scheduleWipe(extra);
  setTimeout(() => app.quit(), 250);
  return true;
}

function open(info) {
  win = new BrowserWindow({
    width: 920,
    height: 560,
    useContentSize: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: '#120a0e',
    title: `${APP_NAME} — удаление`,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'setup', 'uninstall-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, '..', 'setup', 'uninstall.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });

  const handle = (channel, fn) => ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  handle('uninstall:info', () => ({
    version: VERSION,
    installDir: installDir(),
    gameDir: info.gameDir || '',
    sakura: info.sakura,
  }));
  handle('uninstall:run', opts => run({ wipe: !!opts?.wipe, gameDir: info.gameDir, javaPath: info.javaPath }));
  handle('uninstall:close', () => app.quit());
  handle('uninstall:minimize', () => win?.minimize());
}

module.exports = { open, run, safeTarget };
