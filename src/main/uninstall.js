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

const GAME_SUBDIRS = [
  'mods', 'config', 'defaultconfigs', 'versions', 'libraries', 'assets',
  'runtime', 'launcher', 'logs', 'crash-reports', 'saves',
  'resourcepacks', 'shaderpacks', 'screenshots',
];
const GAME_FILES = [
  'options.txt', 'servers.dat', 'servers.dat_old', 'command_history.txt',
  'usercache.json', 'usernamecache.json',
];

function buildUninstallScript({ install, extraDirs = [], gameDir = '', pid = process.pid, vbs = '' }) {
  const targets = [];
  const addTarget = dir => {
    if (dir && !targets.some(t => t.toLowerCase() === dir.toLowerCase())) targets.push(dir);
  };
  addTarget(safeTarget(install, { mustBeOwned: true }));
  for (const dir of extraDirs) addTarget(safeTarget(dir));
  const cleanGame = safeTarget(gameDir);
  if (!targets.length && !cleanGame) return '';

  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'set /a N=0',
    ':wait',
    `tasklist /FI "PID eq ${pid}" 2>nul | find "${pid}" >nul`,
    'if errorlevel 1 goto wipe',
    'set /a N+=1',
    'if %N% GEQ 8 goto force',
    'ping -n 2 127.0.0.1 >nul',
    'goto wait',
    ':force',
    `taskkill /f /pid ${pid} >nul 2>&1`,
    ':wipe',
    'taskkill /f /im "Vanilla++.exe" >nul 2>&1',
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
  // Never rmdir /s /q an arbitrary user-picked gameDir — remove only known Minecraft/launcher entries,
  // then delete the parent directory only if it is now empty.
  if (cleanGame && !targets.some(t => t.toLowerCase() === cleanGame.toLowerCase())) {
    for (const sub of GAME_SUBDIRS) {
      const q = quote(path.join(cleanGame, sub));
      lines.push(`if exist ${q} rmdir /s /q ${q}`);
    }
    for (const file of GAME_FILES) {
      const q = quote(path.join(cleanGame, file));
      lines.push(`if exist ${q} del /f /q ${q}`);
    }
    lines.push(`rmdir ${quote(cleanGame)} >nul 2>&1`);
  }
  if (vbs) lines.push(`del /q ${quote(vbs)}`);
  lines.push('(goto) 2>nul & del "%~f0"');
  return lines.join('\r\n');
}

function scheduleWipe(extraDirs, gameDir = '') {
  const script = path.join(app.getPath('temp'), `vanilla-plus-uninstall-${process.pid}.cmd`);
  const vbs = script.replace(/\.cmd$/i, '.vbs');
  const content = buildUninstallScript({ install: installDir(), extraDirs, gameDir, pid: process.pid, vbs });
  if (!content) return;
  fs.writeFileSync(script, content, 'utf8');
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
  let wipeGame = '';
  if (wipe) {
    extra.push(app.getPath('userData'));
    if (gameDir) wipeGame = gameDir;
  }
  scheduleWipe(extra, wipeGame);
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

module.exports = { open, run, safeTarget, buildUninstallScript };
