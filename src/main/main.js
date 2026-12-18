'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, clipboard, nativeImage } = require('electron');
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');

const { Settings, publicAccount } = require('./settings');
const system = require('./system');
const mods = require('./mods');
const packs = require('./packs');
const catalog = require('./catalog');
const mrpack = require('./mrpack');
const launcherImport = require('./launcher-import');
const game = require('./game');
const client = require('./client');
const { ping, validAddress } = require('./ping');
const auth = require('./auth');
const updater = require('./updater');
const uninstall = require('./uninstall');
const analytics = require('./analytics');
const gpupref = require('./gpupref');
const { exists, insideRoot, readTail, readJson, writeJson } = require('./util');
const { detectInstallContext, resolveGameRoot } = require('./paths');
const { MAX_LOG_BYTES, flattenLog4j, takeLogLines, shareLog, diagnoseCrash } = require('./logs');
const cleanup = require('./cleanup');
const screenshots = require('./screenshots');

const APP_ROOT = path.join(__dirname, '..', '..');
const config = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'launcher.config.json'), 'utf8'));
const VERSION = require('../../package.json').version;

// VANILLA_DATA / VANILLA_GAME_DIR: keep a test run's settings and game files away from the real ones
if (process.env.VANILLA_DATA) app.setPath('userData', path.resolve(process.env.VANILLA_DATA));

const uninstalling = process.argv.includes('--uninstall');
if (!uninstalling) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (!win) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    });
  }
}

let win = null;
let settings = null;
let msAbort = null;
// Game state: idle, busy (preparing), running.
const session = { phase: 'idle', abort: null, child: null, pid: 0, watch: null, hideTimer: null, startedAt: 0, server: null, outputFile: null, stopping: false };
let launching = false;

function sessionFile(root = gameRoot()) {
  return path.join(root, 'launcher', 'session.json');
}

function stopSessionWatch() {
  clearInterval(session.watch);
  session.watch = null;
}

async function saveSession(root = gameRoot()) {
  if (!session.pid) return;
  await writeJson(sessionFile(root), {
    pid: session.pid,
    startedAt: session.startedAt,
    server: session.server || null,
    outputFile: session.outputFile || path.join(root, 'launcher', 'game-output.log'),
  }).catch(() => {});
}

async function clearSession(root = gameRoot()) {
  await fsp.rm(sessionFile(root), { force: true }).catch(() => {});
}

function watchAttached(pid) {
  stopSessionWatch();
  session.watch = setInterval(() => {
    if (session.pid !== pid || session.child) {
      stopSessionWatch();
      return;
    }
    if (!game.isPidAlive(pid)) {
      stopSessionWatch();
      onExit(null).catch(() => {});
    }
  }, 1500);
  session.watch.unref?.();
}

let attachTask = null;

async function attachRunningGame({ notify = false } = {}) {
  if (session.phase !== 'idle') return false;
  if (!attachTask) {
    attachTask = (async () => {
      const root = gameRoot();
      const saved = await readJson(sessionFile(root), null);
      const found = await game.findRunning(root, saved?.pid || 0);
      if (!found) {
        if (saved) await clearSession(root);
        return false;
      }
      if (session.phase !== 'idle') return false;
      const samePid = saved?.pid === found.pid;
      session.child = null;
      session.pid = found.pid;
      session.stopping = false;
      session.startedAt = (samePid && Number(saved.startedAt)) || Date.now();
      session.server = samePid ? (saved.server || null) : (settings.get().lastLaunch?.server || null);
      session.outputFile = (samePid && saved.outputFile) || path.join(root, 'launcher', 'game-output.log');
      session.phase = 'running';
      await saveSession(root);
      watchAttached(found.pid);
      log('attached running game pid', found.pid);
      return true;
    })().finally(() => { attachTask = null; });
  }
  const attached = await attachTask;
  if (attached && notify && session.phase === 'running') setPhase('running', { attached: true });
  return attached;
}

const INSTALL_DIR = path.dirname(process.execPath);
const INSTALL_CONTEXT = detectInstallContext(INSTALL_DIR);

function gameRoot() {
  return resolveGameRoot({
    envGameDir: process.env.VANILLA_GAME_DIR,
    settingsGameDir: settings?.get().gameDir,
    ...INSTALL_CONTEXT,
    appDataDir: app.getPath('appData'),
    gameDirName: config.gameDirName || '.vanilla-plus',
    installDir: INSTALL_DIR,
    isPackaged: app.isPackaged,
    platform: process.platform,
  });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function setPhase(phase, extra = {}) {
  session.phase = phase;
  send('game:state', { phase, startedAt: session.startedAt, server: session.server, ...extra });
}

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map(a => (a instanceof Error ? a.stack : String(a))).join(' ')}\n`;
  fsp.mkdir(path.join(gameRoot(), 'launcher'), { recursive: true })
    .then(() => fsp.appendFile(path.join(gameRoot(), 'launcher', 'launcher.log'), line))
    .catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    width: 1120,
    height: 680,
    useContentSize: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: '#120a0e',
    title: 'Vanilla++',
    icon: path.join(APP_ROOT, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(APP_ROOT, 'src', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    if (!process.env.VANILLA_SHOT) {
      win.show();
      return;
    }
    // Keep the page rendering without displaying or focusing the screenshot window.
    win.setOpacity(0);
    win.showInactive();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { stopLogFollow(); win = null; });
  if (process.env.VANILLA_SHOT || process.env.VANILLA_DEBUG) {
    const debugLog = path.join(app.getPath('userData'), 'debug.log');
    const write = line => fs.appendFileSync(debugLog, `${line}\n`);
    win.webContents.on('console-message', e => write(`[page:${e.level}] ${e.message} (${e.sourceId}:${e.lineNumber})`));
    win.webContents.on('preload-error', (_e, file, error) => write(`[preload] ${file} ${error.stack || error}`));
  }
  if (process.env.VANILLA_SHOT) screenshotMode();
}

// Screenshot mode: VANILLA_SHOT=out.png [VANILLA_SHOT_JS=...].
function screenshotMode() {
  win.webContents.once('did-finish-load', async () => {
    try {
      const script = process.env.VANILLA_SHOT_JS;
      await new Promise(r => setTimeout(r, +(process.env.VANILLA_SHOT_WAIT || 2500)));
      if (script) {
        const result = await win.webContents.executeJavaScript(script);
        if (result !== undefined) fs.appendFileSync(path.join(app.getPath('userData'), 'debug.log'), `[shot-js] ${JSON.stringify(result)}\n`);
        await new Promise(r => setTimeout(r, +(process.env.VANILLA_SHOT_AFTER || 1500)));
      }
      const image = await win.webContents.capturePage();
      await fsp.writeFile(process.env.VANILLA_SHOT, image.toPNG());
    } catch (e) {
      console.error(e);
    }
    app.quit();
  });
}

// ------------------------------------------------------------------ what the page asks for

async function builtinMods() {
  const root = gameRoot();
  const active = mrpack.effectiveConfig(config, await mrpack.loadState(root));
  const version = await client.builtinFabricApi(root, active);
  if (!version) return [];
  const apiFile = client.fabricApiPath(root, version);
  const api = { id: 'fabric-api', name: 'Fabric API', version, size: 0 };
  if (await exists(apiFile)) api.size = (await fsp.stat(apiFile)).size;
  return [api];
}

function currentAccount(s) {
  return (s.accounts || []).find(a => a.id === s.current) || s.accounts?.[0] || null;
}

function rememberAccount(account) {
  const s = settings.get();
  const accounts = (s.accounts || []).slice();
  const i = accounts.findIndex(a => a.id === account.id);
  if (i >= 0) accounts[i] = account;
  else accounts.push(account);
  settings.update({ accounts, current: account.id });
  return account;
}

async function init() {
  const s = settings.get();
  let skinsChanged = false;
  const accounts = await Promise.all((s.accounts || []).map(async account => {
    if (account.type === 'microsoft' || account.type === 'ely') {
      const needsSkin = !account.skinUrl || /^http:\/\//i.test(account.skinUrl);
      if (needsSkin) {
        let timer;
        const next = await Promise.race([
          auth.withSkin(account),
          new Promise(resolve => {
            timer = setTimeout(() => resolve({
              ...account,
              skinUrl: account.skinUrl ? String(account.skinUrl).replace(/^http:\/\//i, 'https://') : account.skinUrl,
            }), 4000);
          }),
        ]).finally(() => clearTimeout(timer));
        if (next.skinUrl !== account.skinUrl) skinsChanged = true;
        return next;
      }
    }
    return account;
  }));
  if (skinsChanged) settings.update({ accounts });
  const view = settings.view();
  const root = gameRoot();
  setImmediate(() => attachRunningGame({ notify: true }).catch(() => {}));
  const packState = await mrpack.loadState(root);
  const packConfig = mrpack.effectiveConfig(config, packState);
  const project = mrpack.projectId(config);
  // Remote pack and launcher updates are fetched after the window is up.
  const pack = project ? {
    enabled: true,
    project,
    local: packState ? {
      versionId: packState.versionId,
      versionNumber: packState.versionNumber,
      changelog: packState.changelog || '',
    } : null,
    upToDate: false,
  } : { enabled: false };
  return {
    version: VERSION,
    config: packConfig,
    settings: view,
    gameRoot: root,
    pack,
    memory: await system.memory({ wait: false }),
    background: s.customBackground && await exists(s.customBackground.file)
      ? { url: pathToFileURL(s.customBackground.file).href, name: s.customBackground.name } : null,
    state: { phase: session.phase, startedAt: session.startedAt, server: session.server },
    update: null,
    analyticsAsk: !settings.get().consentAsked,
  };
}

async function launch(server) {
  if (launching || session.phase !== 'idle') return { ok: false };
  if (server != null && server !== '' && !validAddress(String(server))) {
    send('game:error', { text: 'Некорректный адрес сервера' });
    return { ok: false };
  }
  launching = true;
  try {
    if (await attachRunningGame({ notify: true })) return { ok: true };
    if (cleanupRunning) {
      send('game:error', { text: 'Дождитесь окончания очистки диска' });
      return { ok: false };
    }
    if (importRunning || activeInstalls > 0) {
      send('game:error', { text: 'Дождитесь окончания загрузки' });
      return { ok: false };
    }
    const s = settings.get();
    let account = currentAccount(s);
    if (!account) {
      send('game:error', { text: 'Добавьте аккаунт: офлайн, Ely.by или Microsoft' });
      return { ok: false };
    }
    const root = gameRoot();
    const abort = new AbortController();
    session.abort = abort;
    session.server = server || null;
    setPhase('busy');
    try {
      game.checkedJvmArgs(s.jvmArgs);
      if (account.type === 'ely' || account.type === 'microsoft') {
        send('game:progress', { stage: 'meta', text: 'Проверяем сессию аккаунта' });
        account = rememberAccount(await auth.freshen(account, { signal: abort.signal }));
      }

      let launchConfig = config;
      let packVersion = '';
      if (mrpack.projectId(config) && s.packAutoUpdate !== false) {
        const synced = await mrpack.sync(root, config, {
          signal: abort.signal,
          report: p => send('game:progress', p),
        });
        launchConfig = synced.config || config;
        packVersion = synced.versionNumber || '';
        send('pack:status', {
          enabled: true,
          project: mrpack.projectId(config),
          local: {
            versionId: synced.versionId,
            versionNumber: synced.versionNumber,
            changelog: synced.changelog || '',
          },
          remote: synced.offline ? null : {
            versionId: synced.versionId,
            versionNumber: synced.versionNumber,
            changelog: synced.changelog || '',
          },
          upToDate: !synced.offline,
          offline: synced.offline,
          updated: synced.updated,
          versionChanged: !!synced.versionChanged,
          swept: synced.swept,
          dependencies: synced.state?.dependencies || {},
          minecraft: launchConfig.minecraft,
          fabricLoader: launchConfig.fabricLoader,
        });
      } else {
        const packState = await mrpack.loadState(root);
        launchConfig = mrpack.effectiveConfig(config, packState);
        packVersion = packState?.versionNumber || '';
      }

      const prepared = await game.prepare({
        root, config: launchConfig, settings: s, account, signal: abort.signal,
        report: p => send('game:progress', p),
      });
      if (s.discreteGpu !== false) await gpupref.preferDiscrete(prepared.javaPath);
      const gpu = process.platform === 'linux' && s.discreteGpu !== false
        ? await analytics.gpuOf(settings, analytics.defaultGpuDetector())
        : '';
      abort.signal.throwIfAborted();
      send('game:progress', {
        stage: 'launch',
        text: server ? `Подключение к ${server}` : `Запуск Minecraft ${launchConfig.minecraft}`,
      });
      const outputFile = path.join(root, 'launcher', 'game-output.log');
      await fsp.mkdir(path.dirname(outputFile), { recursive: true });
      const out = fs.openSync(outputFile, 'w');
      const close = s.afterLaunch === 'close';
      let started;
      try {
        started = await game.start({
          root, prepared, settings: s, account: game.accountFor(account), server, detached: true, stdio: out, gpu,
        });
      } finally {
        fs.closeSync(out);
      }
      let exitReady = false;
      let earlyExit = null;
      let exitFired = false;
      const handleExit = code => {
        if (exitFired) return;
        if (!exitReady) {
          earlyExit = { code };
          return;
        }
        exitFired = true;
        onExit(code).catch(() => {});
      };
      started.child.once('exit', handleExit);

      session.child = started.child;
      session.pid = started.child.pid || 0;
      session.stopping = false;
      session.outputFile = outputFile;
      session.startedAt = Date.now();
      await saveSession(root);
      settings.update({ lastLaunch: { at: session.startedAt, server: server || null } });
      log('started', started.command.java, 'pid', started.child.pid);
      analytics.gameStarted({
        config, settings, minecraft: launchConfig.minecraft,
        pack: packVersion, ramGb: s.ram || 4,
      }).catch(() => {});
      setPhase('running', { downloaded: prepared.downloaded });
      exitReady = true;
      if (earlyExit !== null) {
        handleExit(earlyExit.code);
        return { ok: true };
      }
      if (started.child.exitCode !== null || started.child.signalCode !== null) {
        handleExit(started.child.exitCode);
        return { ok: true };
      }
      clearTimeout(session.hideTimer);
      if (close) {
        // Give the launch event time to send. A closed launcher can't report the game exit.
        session.hideTimer = setTimeout(() => app.quit(), 1500);
      } else if (s.afterLaunch === 'hide' && win) {
        session.hideTimer = setTimeout(() => { session.hideTimer = null; if (win && session.phase === 'running') win.minimize(); }, 1200);
      }
      return { ok: true };
    } catch (e) {
      session.abort = null;
      if (abort.signal.aborted) {
        setPhase('idle', { cancelled: true });
        return { ok: false, cancelled: true };
      }
      log('launch failed', e);
      setPhase('idle', { error: humanError(e) });
      return { ok: false };
    } finally {
      session.abort = null;
    }
  } finally {
    launching = false;
  }
}

function humanError(e) {
  const text = String(e?.message || e);
  if (e?.name === 'TimeoutError' || /timed? ?out/i.test(text)) {
    return 'Сервер не ответил вовремя — проверьте интернет';
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed|ECONNRESET|network/i.test(text)) {
    return 'Нет связи с серверами загрузки - проверьте интернет';
  }
  if (/ENOSPC/.test(text)) return 'На диске закончилось место';
  if (/EPERM|EACCES|EBUSY/.test(text)) return 'Файл занят другой программой или нет прав: ' + text.replace(/^.*?:\s*/, '');
  return text;
}

async function shutdownWatchdog(file) {
  if (!file) return false;
  const handle = await fsp.open(file, 'r').catch(() => null);
  if (!handle) return false;
  try {
    const buf = Buffer.alloc(2048);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.toString('utf8', 0, bytesRead).includes('Client shutdown from post-main');
  } finally {
    await handle.close();
  }
}

async function onExit(code) {
  const prevPid = session.pid;
  stopSessionWatch();
  clearTimeout(session.hideTimer);
  session.hideTimer = null;
  session.child = null;
  session.pid = 0;
  if (!session.stopping) {
    // A mod or in-game restart may spawn a replacement Java process right as the old one exits.
    await new Promise(r => setTimeout(r, 400));
    const replacement = await game.findRunning(gameRoot());
    if (replacement && replacement.pid !== prevPid) {
      if (session.stopping) {
        try { process.kill(replacement.pid); } catch { /* already gone */ }
      } else {
        session.pid = replacement.pid;
        session.phase = 'running';
        await saveSession();
        watchAttached(replacement.pid);
        log('reattached restarted game pid', replacement.pid);
        return;
      }
    }
  }
  await clearSession();
  const ranFor = Date.now() - session.startedAt;
  const extra = { exitCode: code, ranFor };
  // Exclude launcher-initiated stops from crash detection.
  if (code !== 0 && code !== null && !session.stopping) {
    const found = await exitCrash(session.startedAt);
    // A slow exit writes only a watchdog report. A real crash file still counts.
    if (!found.clean) {
      const root = gameRoot();
      extra.crash = found.file;
      let crashText = '';
      if (found.file) {
        try {
          const handle = await fsp.open(found.file, 'r');
          try {
            const { size } = await handle.stat();
            const headLen = Math.min(size, 24 * 1024);
            const headBuf = Buffer.alloc(headLen);
            const { bytesRead } = await handle.read(headBuf, 0, headLen, 0);
            crashText = headBuf.toString('utf8', 0, bytesRead);
            if (size > headLen) {
              const tailStart = Math.max(headLen, size - 24 * 1024);
              const tailBuf = Buffer.alloc(size - tailStart);
              const tailRead = await handle.read(tailBuf, 0, tailBuf.length, tailStart);
              crashText += '\n' + tailBuf.toString('utf8', 0, tailRead.bytesRead);
            }
          } finally {
            await handle.close();
          }
        } catch { /* ignore */ }
      }
      const flatOutput = session.outputFile
        ? await readTail(session.outputFile, 64 * 1024).then(buf => flattenLog4j(buf.toString('utf8'))).catch(() => '')
        : '';
      extra.tail = flatOutput.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean).slice(-14).join('\n');
      let latestTail = '';
      const latestFile = path.join(root, 'logs', 'latest.log');
      const latestStat = await fsp.stat(latestFile).catch(() => null);
      if (latestStat && latestStat.mtimeMs >= session.startedAt - 2000) {
        latestTail = await readTail(latestFile, 32 * 1024).then(buf => buf.toString('utf8')).catch(() => '');
      }
      const packState = await mrpack.loadState(root).catch(() => null);
      const activeMc = mrpack.effectiveConfig(config, packState).minecraft;
      const installedMods = await mods.list(root, activeMc).catch(() => []);
      const diag = diagnoseCrash({
        tail: [flatOutput, latestTail].filter(Boolean).join('\n'),
        crashText,
        installedMods,
      });
      extra.error = diag?.message || `Игра закрылась с ошибкой (код ${code})`;
      if (diag?.culprit) extra.culprit = diag.culprit;
    }
  }
  session.stopping = false;
  session.startedAt = 0;
  analytics.gameEnded({
    config, settings, durationS: ranFor / 1000,
    exitCode: Number.isInteger(code) ? code : null,
    crashed: !!extra.crash,
  }).catch(() => {});
  setPhase('idle', extra);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
  }
}

async function exitCrash(since) {
  const dir = path.join(gameRoot(), 'crash-reports');
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return { file: null, clean: false }; }
  const recent = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = await fsp.stat(file).catch(() => null);
    if (stat && stat.mtimeMs >= since - 2000) recent.push({ file, time: stat.mtimeMs });
  }
  recent.sort((a, b) => b.time - a.time);
  let file = null;
  let watchdogs = 0;
  for (const item of recent) {
    if (await shutdownWatchdog(item.file)) watchdogs += 1;
    else if (!file) file = item.file;
  }
  return { file, clean: !file && recent.length > 0 && watchdogs === recent.length };
}

function stopGame() {
  if (session.phase === 'running') session.stopping = true;
  if (session.child) {
    try {
      session.child.kill();
    } catch { /* already gone */ }
  } else if (session.pid) {
    try {
      process.kill(session.pid);
    } catch { /* already gone */ }
  }
}

async function openPath(which) {
  const root = gameRoot();
  const target = {
    root,
    mods: mods.modsDir(root),
    resourcepacks: packs.contentDir(root, 'resourcepack'),
    shaderpacks: packs.contentDir(root, 'shader'),
    logs: path.join(root, 'logs'),
    screenshots: path.join(root, 'screenshots'),
  }[which] || root;
  await fsp.mkdir(target, { recursive: true });
  return shell.openPath(target);
}

async function openGameFile(file) {
  const target = path.resolve(String(file || ''));
  const root = gameRoot();
  if (!insideRoot(root, target)) throw new Error('Путь вне папки игры');
  const [realRoot, realTarget] = await Promise.all([
    fsp.realpath(root).catch(() => path.resolve(root)),
    fsp.realpath(target).catch(() => null),
  ]);
  if (!realTarget || !insideRoot(realRoot, realTarget)) throw new Error('Путь вне папки игры');
  return shell.openPath(realTarget);
}

function logSources(root) {
  return [
    { id: 'game', name: 'Игра', file: path.join(root, 'logs', 'latest.log') },
    { id: 'output', name: 'Консоль Java', file: path.join(root, 'launcher', 'game-output.log') },
    { id: 'launcher', name: 'Лаунчер', file: path.join(root, 'launcher', 'launcher.log') },
  ];
}

function decodeLogText(buf) {
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

async function readLog(id = 'game') {
  const root = gameRoot();
  const sources = [];
  for (const source of logSources(root)) {
    let size = 0;
    let mtime = 0;
    try {
      const stat = await fsp.stat(source.file);
      size = stat.size;
      mtime = stat.mtimeMs;
    } catch { /* missing */ }
    sources.push({ id: source.id, name: source.name, exists: size > 0 || await exists(source.file), size, mtime });
  }
  const pick = logSources(root).find(s => s.id === id) || logSources(root)[0];
  const maxBytes = MAX_LOG_BYTES;
  let text = '';
  let truncated = false;
  let size = 0;
  try {
    const handle = await fsp.open(pick.file, 'r');
    try {
      const stat = await handle.stat();
      size = stat.size;
      const start = Math.max(0, size - maxBytes);
      truncated = start > 0;
      const buf = Buffer.alloc(size - start);
      const { bytesRead } = await handle.read(buf, 0, buf.length, start);
      text = decodeLogText(buf.subarray(0, bytesRead));
      if (truncated) {
        const cut = text.indexOf('\n');
        if (cut >= 0) text = text.slice(cut + 1);
      }
    } finally {
      await handle.close();
    }
  } catch {
    text = '';
  }
  if (pick.id === 'output') text = flattenLog4j(text);
  const lines = text ? text.split('\n') : [];
  const maxLines = 4000;
  const slice = lines.length > maxLines ? lines.slice(-maxLines) : lines;
  return {
    id: pick.id,
    sources,
    truncated: truncated || lines.length > maxLines,
    empty: !slice.length,
    text: slice.join('\n'),
    lineCount: slice.length,
    size,
  };
}

const logFollow = { id: '', file: '', offset: 0, pending: '', timer: null, poll: null, watcher: null, gen: 0, pumping: false, dirty: false };

function stopLogFollow() {
  logFollow.gen += 1;
  clearTimeout(logFollow.timer);
  clearInterval(logFollow.poll);
  logFollow.timer = null;
  logFollow.poll = null;
  try { logFollow.watcher?.close(); } catch { /* already closed */ }
  logFollow.watcher = null;
  logFollow.pending = '';
  logFollow.id = '';
  logFollow.file = '';
  logFollow.pumping = false;
  logFollow.dirty = false;
}

function scheduleLogPump() {
  clearTimeout(logFollow.timer);
  logFollow.timer = setTimeout(() => { pumpLog().catch(() => {}); }, 30);
}

// Windows fs.watch can stall for seconds while the game holds the file open or
// recreates it; poll as a fallback.
function startLogPoll() {
  clearInterval(logFollow.poll);
  logFollow.poll = setInterval(() => { pumpLog().catch(() => {}); }, 200);
}

function watchLogFile() {
  try { logFollow.watcher?.close(); } catch { /* already closed */ }
  logFollow.watcher = null;
  const file = logFollow.file;
  const base = path.basename(file);
  const dir = path.dirname(file);
  const watchDir = () => {
    try {
      const w = fs.watch(dir, (_event, name) => {
        if (name && name !== base) return;
        watchLogFile();
        pumpLog().catch(() => {});
      });
      w.on('error', () => {
        try { w.close(); } catch { /* ignore */ }
        if (logFollow.watcher === w) logFollow.watcher = null;
      });
      logFollow.watcher = w;
    } catch { /* logs folder is not there yet */ }
  };
  try {
    const w = fs.watch(file, () => { pumpLog().catch(() => {}); });
    w.on('error', () => {
      try { w.close(); } catch { /* ignore */ }
      if (logFollow.watcher === w) {
        logFollow.watcher = null;
        watchDir();
      }
    });
    logFollow.watcher = w;
  } catch {
    watchDir();
  }
}

async function pumpLog() {
  if (logFollow.pumping) {
    logFollow.dirty = true;
    return;
  }
  logFollow.pumping = true;
  try {
    do {
      logFollow.dirty = false;
      const gen = logFollow.gen;
      const { file, id } = logFollow;
      if (!file || !id) return;
      let stat;
      try { stat = await fsp.stat(file); } catch { return; }
      if (gen !== logFollow.gen) return;
      if (stat.size < logFollow.offset) {
        logFollow.offset = 0;
        logFollow.pending = '';
        const data = await readLog(id);
        if (gen !== logFollow.gen) return;
        logFollow.offset = data.size || 0;
        watchLogFile();
        send('logs:chunk', { id, reset: true, text: data.text || '' });
        continue;
      }
      if (stat.size === logFollow.offset) continue;
      const start = logFollow.offset;
      const len = Math.min(stat.size - start, 128 * 1024);
      const buf = Buffer.alloc(len);
      const handle = await fsp.open(file, 'r');
      let bytesRead = 0;
      try { ({ bytesRead } = await handle.read(buf, 0, len, start)); } finally { await handle.close(); }
      if (gen !== logFollow.gen) return;
      if (bytesRead <= 0) continue;
      logFollow.offset = start + bytesRead;
      const text = takeLogLines(logFollow, id, decodeLogText(buf.subarray(0, bytesRead)));
      if (text) send('logs:chunk', { id, text });
      if (logFollow.offset < stat.size) scheduleLogPump();
    } while (logFollow.dirty);
  } finally {
    logFollow.pumping = false;
  }
}

async function followLog(id) {
  stopLogFollow();
  const gen = logFollow.gen;
  const data = await readLog(id);
  if (gen !== logFollow.gen) return data;
  const pick = logSources(gameRoot()).find(s => s.id === data.id) || logSources(gameRoot())[0];
  logFollow.id = data.id;
  logFollow.file = pick.file;
  logFollow.offset = data.size || 0;
  watchLogFile();
  startLogPoll();
  return data;
}

async function pickFile(kind) {
  const filters = {
    java: process.platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : undefined,
    jar: [{ name: 'Моды и сборки', extensions: ['jar', 'mrpack', 'zip'] }],
    zip: [{ name: 'Архивы', extensions: ['zip'] }],
    image: [{ name: 'Картинки', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    skin: [{ name: 'Скин Minecraft', extensions: ['png'] }],
  }[kind];
  const result = await dialog.showOpenDialog(win, {
    properties: kind === 'jar' || kind === 'zip' ? ['openFile', 'multiSelections'] : ['openFile'],
    filters,
  });
  return result.canceled ? [] : result.filePaths;
}

async function setBackground(file) {
  const ext = path.extname(file).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) throw new Error('Нужна картинка PNG, JPG или WebP');
  const dir = path.join(app.getPath('userData'), 'backgrounds');
  await fsp.mkdir(dir, { recursive: true });
  const target = path.join(dir, `custom-${randomUUID()}${ext}`);
  await fsp.copyFile(file, target, fs.constants.COPYFILE_EXCL);
  const name = path.basename(file, path.extname(file));
  const previous = settings.get().customBackground?.file;
  settings.update({ customBackground: { file: target, name }, background: 'custom' });
  if (settings.flush() && typeof previous === 'string' && path.dirname(previous) === dir && path.basename(previous).startsWith('custom-')) {
    await fsp.rm(previous, { force: true }).catch(() => {});
  }
  return { url: pathToFileURL(target).href, name };
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      log(channel, e);
      return { ok: false, error: humanError(e) };
    }
  });
}

let installChain = Promise.resolve();
let activeInstalls = 0;
let cleanupRunning = false;
let importRunning = false;
let importSources = new Map();

function enqueueInstall(run) {
  if (cleanupRunning) return Promise.reject(new Error('Дождитесь окончания очистки диска'));
  activeInstalls += 1;
  const wrapped = async () => {
    try { return await run(); } finally { activeInstalls -= 1; }
  };
  const job = installChain.then(wrapped, wrapped);
  installChain = job.then(() => {}, () => {});
  return job;
}

function rememberImportSource(source) {
  const id = randomUUID();
  importSources.set(id, source);
  return { id, launcher: source.launcher, name: source.name };
}

async function importMinecraft(root) {
  const pack = await mrpack.loadState(root);
  return pack || !mrpack.projectId(config) ? mrpack.effectiveConfig(config, pack).minecraft : '';
}

async function installCatalog(source, kind, projectId, versionId) {
  const run = async () => {
    const root = gameRoot();
    const mc = mrpack.effectiveConfig(config, await mrpack.loadState(root)).minecraft;
    const names = await catalog.install({ root, mc, source, kind, projectId, versionId });
    let iris = false;
    const extra = names.slice(1);
    if (kind === 'shader') {
      const have = (await mods.list(root, mc)).find(mod => mod.id === 'iris');
      if (have && !have.enabled) await mods.setEnabled(root, have.file, true);
      if (!have) {
        extra.push(...await catalog.install({ root, mc, source: 'modrinth', kind: 'mod', projectId: 'iris' }));
        iris = true;
      }
    }
    return { name: names[0] || '', extra, iris };
  };
  return enqueueInstall(run);
}

function registerIpc() {
  handle('init', init);
  handle('settings:update', patch => {
    const allowed = { ...patch };
    // Accounts, consent and analytics-owned fields change only through their own handlers.
    for (const key of ['accounts', 'current', 'lastLaunch', 'analytics', 'consentAsked', 'clientId', 'gpu',
      'gameDir', 'javaPath', 'jvmArgs', 'customBackground', 'gpuAt']) delete allowed[key];
    if (Object.hasOwn(allowed, 'packAutoUpdate')) allowed.packAutoUpdate = !!allowed.packAutoUpdate;
    settings.update(allowed);
    return settings.view();
  });
  handle('system:memory', () => system.memory());
  async function liveConfig() {
    return mrpack.effectiveConfig(config, await mrpack.loadState(gameRoot()));
  }
  handle('mods:list', async () => mods.list(gameRoot(), (await liveConfig()).minecraft));
  handle('mods:builtin', builtinMods);
  handle('mods:add', async files => mods.add(gameRoot(), (await liveConfig()).minecraft, files));
  handle('mods:import', async file => {
    if (cleanupRunning) throw new Error('Дождитесь окончания очистки диска');
    if (session.phase !== 'idle') throw new Error('Закройте игру перед импортом сборки');
    return enqueueInstall(async () => mrpack.installDropped(
      gameRoot(),
      file,
      (await liveConfig()).minecraft,
      (text, extra) => send('mods:import', { text, ...extra }),
    ));
  });
  handle('mods:toggle', (file, on) => mods.setEnabled(gameRoot(), file, on));
  handle('mods:remove', file => mods.remove(gameRoot(), file));
  handle('mods:restore', token => mods.restore(gameRoot(), token));
  handle('import:discover', async () => {
    const sources = await launcherImport.discover(gameRoot());
    importSources = new Map();
    return sources.map(rememberImportSource);
  });
  handle('import:pick', async () => {
    const result = await dialog.showOpenDialog(win, { title: 'Папка игры другого лаунчера', properties: ['openDirectory'] });
    if (result.canceled) return null;
    const source = await launcherImport.manualSource(result.filePaths[0], gameRoot());
    if (!source) throw new Error('В этой папке нет файлов Minecraft для импорта');
    return rememberImportSource(source);
  });
  handle('import:preview', async id => {
    const source = importSources.get(id);
    if (!source) throw new Error('Источник не найден. Откройте импорт ещё раз');
    const items = await launcherImport.inspectSource(source, await importMinecraft(gameRoot()));
    source.items = new Map(items.map(item => [item.rel, item]));
    return items;
  });
  handle('import:copy', async (id, selected) => {
    if (session.phase !== 'idle' || importRunning) throw new Error('Импорт доступен, пока игра не запущена');
    const source = importSources.get(id);
    if (!source?.items || !Array.isArray(selected) || !selected.length || selected.some(rel => !source.items.has(rel))) {
      throw new Error('Выберите файлы из списка импорта');
    }
    const items = [...new Set(selected)].map(rel => source.items.get(rel)).filter(item => !item.blocked);
    const root = gameRoot();
    importRunning = true;
    try {
      return await enqueueInstall(async () => launcherImport.copySelected(root, source, items, await importMinecraft(root)));
    } finally {
      importRunning = false;
    }
  });
  handle('packs:list', kind => packs.list(gameRoot(), kind));
  handle('packs:add', (kind, files) => packs.add(gameRoot(), kind, files));
  handle('packs:toggle', (kind, file, on) => packs.setOn(gameRoot(), kind, file, on));
  handle('packs:remove', (kind, file) => packs.remove(gameRoot(), kind, file));
  handle('packs:restore', (kind, token) => packs.restore(gameRoot(), kind, token));
  handle('catalog:search', async (source, kind, query, offset, category) => catalog.search({
    root: gameRoot(), source, kind, query, offset, category, mc: (await liveConfig()).minecraft,
  }));
  handle('catalog:project', async (source, kind, projectId) => catalog.project({
    source, kind, projectId, mc: (await liveConfig()).minecraft,
  }));
  handle('catalog:install', (source, kind, projectId, versionId) => installCatalog(source, kind, projectId, versionId));
  handle('pack:status', () => mrpack.status(gameRoot(), config));
  handle('update:check', () => updater.check(config, !!settings.get().beta));
  handle('update:install', async () => {
    const result = await updater.install(config, !!settings.get().beta, p => send('update:progress', p));
    if (result.restart) setTimeout(() => app.quit(), 400);
    return result;
  });
  handle('game:launch', server => launch(server));
  handle('game:cancel', () => session.abort?.abort());
  handle('game:stop', stopGame);
  handle('open:path', which => openPath(which));
  handle('screenshots:list', () => screenshots.list(gameRoot()));
  handle('screenshots:copy', name => {
    const image = nativeImage.createFromPath(screenshots.filePath(gameRoot(), name));
    if (image.isEmpty()) throw new Error('Не удалось прочитать скриншот');
    clipboard.writeImage(image);
  });
  const dragIcon = nativeImage.createFromPath(path.join(APP_ROOT, 'build', 'icon.png')).resize({ width: 40 });
  handle('screenshots:drag', name => {
    if (win && !win.isDestroyed()) win.webContents.startDrag({ file: screenshots.filePath(gameRoot(), name), icon: dragIcon });
  });
  handle('logs:follow', id => followLog(id));
  handle('logs:stop', () => { stopLogFollow(); return true; });
  handle('logs:open', async id => {
    const pick = logSources(gameRoot()).find(s => s.id === id) || logSources(gameRoot())[0];
    if (await exists(pick.file)) return shell.openPath(pick.file);
    return 'Этого лога пока нет';
  });
  handle('logs:share', async id => {
    const data = await readLog(id);
    if (data.empty || !data.text.trim()) throw new Error('Лог пуст — нечего отправлять');
    const res = await shareLog(data.text);
    clipboard.writeText(res.url);
    return res;
  });
  handle('cleanup:scan', async () => {
    const root = gameRoot();
    const packState = await mrpack.loadState(root);
    return cleanup.scan(root, mrpack.effectiveConfig(config, packState), packState);
  });
  handle('cleanup:run', async () => {
    if (cleanupRunning) throw new Error('Очистка диска уже выполняется');
    cleanupRunning = true;
    try {
      if (session.phase === 'idle') await attachRunningGame({ notify: true });
      if (launching || session.phase !== 'idle' || importRunning || activeInstalls > 0) {
        throw new Error('Закройте игру и дождитесь окончания загрузок перед очисткой диска');
      }
      const root = gameRoot();
      const packState = await mrpack.loadState(root);
      return await cleanup.clean(root, mrpack.effectiveConfig(config, packState), packState, {
        trashItem: f => shell.trashItem(f),
      });
    } finally {
      cleanupRunning = false;
    }
  });
  handle('open:file', file => openGameFile(file));
  handle('pick', kind => pickFile(kind));
  handle('background:set', file => setBackground(file));
  handle('ping', address => ping(address));
  handle('accounts:offline', name => settings.addOffline(name));
  handle('accounts:use', id => settings.selectAccount(id));
  handle('accounts:remove', id => settings.removeAccount(id));
  handle('auth:ely', async (username, password) => publicAccount(rememberAccount(await auth.loginEly(username, password))));
  handle('auth:microsoft', async () => {
    msAbort?.abort();
    const localAbort = new AbortController();
    msAbort = localAbort;
    const account = await auth.loginMicrosoft({
      signal: localAbort.signal,
      onCode: info => {
        if (localAbort.signal.aborted) return;
        if (info.userCode) clipboard.writeText(String(info.userCode).trim());
        send('auth:device', info);
        if (info.verificationUri && /^https:\/\//i.test(String(info.verificationUri))) {
          shell.openExternal(info.verificationUri).catch(() => {});
        }
      },
    });
    if (localAbort.signal.aborted) throw new Error('Вход отменён');
    return publicAccount(rememberAccount(account));
  });
  handle('auth:microsoft-cancel', () => msAbort?.abort());
  handle('skin:image', async url => {
    const clean = auth.httpsUrl(url);
    if (!clean) throw new Error('Этот адрес скина нельзя загрузить');
    const res = await fetch(clean, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('Скин не скачался');
    const maxBytes = 1024 * 1024;
    const cl = Number(res.headers.get('content-length') || 0);
    if (cl > maxBytes) {
      res.body?.cancel().catch(() => {});
      throw new Error('Скин слишком большой');
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > maxBytes) {
        res.body?.cancel().catch(() => {});
        throw new Error('Скин слишком большой');
      }
      chunks.push(chunk);
    }
    return `data:image/png;base64,${Buffer.concat(chunks, total).toString('base64')}`;
  });
  handle('auth:skin', async file => {
    const account = currentAccount(settings.get());
    if (!account || (account.type !== 'microsoft' && account.type !== 'ely')) {
      throw new Error('Сменить скин можно у лицензии Microsoft и у Ely.by');
    }
    return publicAccount(rememberAccount(await auth.uploadSkin(account, file, {
      onRefresh: refreshed => { rememberAccount(refreshed); },
    })));
  });
  handle('analytics:answer', on => {
    settings.update({ consentAsked: true, analytics: !!on });
    return settings.view();
  });
  handle('java:args', text => {
    const value = String(text || '').trim().slice(0, 2000);
    game.checkedJvmArgs(value);
    settings.update({ jvmArgs: value });
    return settings.view();
  });
  handle('java:path', async file => {
    file = String(file || '').trim();
    if (!file) {
      settings.update({ javaPath: '' });
      return settings.view();
    }
    if (!await exists(file)) throw new Error(`Java не найдена: ${file}`);
    // A binary that cannot run as Java must never become the game's java.
    await new Promise((resolve, reject) => {
      const child = spawn(file, ['-version'], { windowsHide: true, timeout: 8000, stdio: 'ignore' });
      child.once('exit', code => code === 0 ? resolve() : reject(new Error('Это не рабочая Java')));
      child.once('error', () => reject(new Error('Это не рабочая Java')));
    });
    settings.update({ javaPath: file });
    return settings.view();
  });
  handle('gpu:toggle', async on => {
    settings.update({ discreteGpu: !!on });
    const s = settings.get();
    if (!on) await gpupref.clearOwned(path.join(gameRoot(), 'runtime'), s.javaPath);
    else if (s.javaMode === 'custom' && s.javaPath) await gpupref.preferDiscrete(s.javaPath);
    return settings.view();
  });
  handle('window:minimize', () => win?.minimize());
  handle('window:close', () => {
    session.abort?.abort();
    app.quit();
  });
}

app.whenReady().then(() => {
  system.readInstalled();
  settings = new Settings(path.join(app.getPath('userData'), 'settings.json'), config.defaults);
  if (uninstalling) {
    const root = path.join(__dirname, '..', '..');
    const info = {
      gameDir: gameRoot(),
      javaPath: settings.get().javaPath || '',
      sakura: pathToFileURL(path.join(root, 'src', 'setup', 'assets', 'backdrop.jpg')).href,
    };
    if (process.argv.includes('--silent')) {
      uninstall.run({ wipe: false, gameDir: info.gameDir, javaPath: info.javaPath }).catch(() => app.quit());
      return;
    }
    uninstall.open(info);
    return;
  }
  registerIpc();
  createWindow();
  mods.emptyTrash(gameRoot(), f => shell.trashItem(f)).catch(() => {});
  packs.emptyTrash(gameRoot(), f => shell.trashItem(f)).catch(() => {});
}).catch(e => {
  dialog.showErrorBox('Не удалось открыть Vanilla++', String(e.message || e));
  app.quit();
});

app.on('before-quit', () => {
  stopSessionWatch();
  stopLogFollow();
  clearTimeout(session.hideTimer);
  settings?.flush();
});

app.on('window-all-closed', () => app.quit());
