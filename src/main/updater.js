'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { fetchWithRetry } = require('./util');
const { downloadFile } = require('./download');

const VERSION = require('../../package.json').version;

function repoOf(config) {
  const repo = String(config?.updates?.github || '').trim();
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '';
}

function piece(seg) {
  const s = String(seg || '0');
  const i = s.indexOf('-');
  return i < 0
    ? { n: parseInt(s, 10) || 0, pre: '' }
    : { n: parseInt(s.slice(0, i), 10) || 0, pre: s.slice(i + 1) };
}

function cmpPre(a, b) {
  const pa = a.split(/[.-]/);
  const pb = b.split(/[.-]/);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    if (i >= pa.length) return -1;
    if (i >= pb.length) return 1;
    const sa = pa[i], sb = pb[i];
    if (sa === sb) continue;
    const na = /^\d+$/.test(sa), nb = /^\d+$/.test(sb);
    if (na && nb) return Number(sa) - Number(sb);
    if (na !== nb) return na ? -1 : 1;
    return sa < sb ? -1 : 1;
  }
  return 0;
}

function cmp(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(piece);
  const pb = String(b).replace(/^v/, '').split('.').map(piece);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || { n: 0, pre: '' };
    const db = pb[i] || { n: 0, pre: '' };
    if (da.n !== db.n) return da.n - db.n;
    // 1.1.11-beta.1 is older than 1.1.11, so a beta build can move on to the stable one.
    if (da.pre !== db.pre) {
      if (!da.pre) return 1;
      if (!db.pre) return -1;
      return cmpPre(da.pre, db.pre);
    }
  }
  return 0;
}

function electronApp() {
  return require('electron').app;
}

function assetFor(assets, version, platform = process.platform, arch = process.arch, appImage = process.env.APPIMAGE) {
  const name = (suffix) => assets.find(a => a.name === `VanillaPlusPlus-${version}-${suffix}`);
  if (platform === 'win32') return name('portable.zip');
  if (platform === 'darwin') return name(arch === 'arm64' ? 'arm64.zip' : 'x64.zip');
  // electron-builder names AppImages x86_64/aarch64; older releases used x64/arm64
  if (appImage) {
    return arch === 'arm64'
      ? name('arm64.AppImage') || name('aarch64.AppImage')
      : name('x64.AppImage') || name('x86_64.AppImage');
  }
  if (arch === 'arm64') return name('arm64.tar.gz') || name('aarch64.pacman');
  return name('x64.tar.gz') || name('x64.pacman') || name('amd64.deb');
}

function releaseInfo(data) {
  const version = String(data?.tag_name || '').replace(/^v/, '');
  if (!version || cmp(version, VERSION) <= 0) return null;
  const asset = assetFor(data.assets || [], version);
  if (!asset?.browser_download_url) return null;
  if (!downloadHostOk(asset.browser_download_url)) return null;
  return {
    version,
    name: asset.name,
    url: asset.browser_download_url,
    size: asset.size || 0,
    sha256: digestOf(asset),
    notes: String(data.body || '').slice(0, 500),
    pre: !!data.prerelease,
  };
}

function downloadHostOk(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:' && (
      host === 'github.com'
      || host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

function digestOf(asset) {
  const m = /^sha256:([0-9a-f]{64})$/i.exec(String(asset?.digest || ''));
  return m ? m[1].toLowerCase() : '';
}

async function latest(config, beta) {
  const repo = repoOf(config);
  if (!repo || !electronApp().isPackaged) return null;
  const headers = { Accept: 'application/vnd.github+json' };
  if (!beta) {
    const res = await fetchWithRetry(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
    return releaseInfo(await res.json());
  }
  const res = await fetchWithRetry(`https://api.github.com/repos/${repo}/releases?per_page=20`, { headers });
  const list = await res.json();
  if (!Array.isArray(list)) return null;
  let best = null;
  for (const rel of list) {
    if (!rel || rel.draft) continue;
    const info = releaseInfo(rel);
    if (info && (!best || cmp(info.version, best.version) > 0)) best = info;
  }
  return best;
}

async function download(info, dir, onProgress) {
  const dest = path.join(dir, info.name);
  let done = 0;
  await downloadFile(info.url, dest, {
    sha256: info.sha256, size: info.size || undefined, attempts: 3,
    onBytes: n => {
      done += n;
      onProgress?.({ done, total: info.size || done });
    },
  });
  return dest;
}

function tarBin() {
  return process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
}

function extract(archive, dest) {
  return new Promise((resolve, reject) => {
    const child = spawn(tarBin(), ['-xf', archive, '-C', dest], { windowsHide: true, stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`Не удалось распаковать обновление (${code})`))));
  });
}

async function findApp(dir, depth = 0) {
  if (depth > 3) return '';
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return ''; }
  const hit = names.find(n => n.endsWith('.app'));
  if (hit) return path.join(dir, hit);
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      if ((await fsp.stat(full)).isDirectory()) {
        const found = await findApp(full, depth + 1);
        if (found) return found;
      }
    } catch { /* skip */ }
  }
  return '';
}

function spawnLater(command, args) {
  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: os.tmpdir(),
  });
  child.unref();
}

// cmd.exe is a console program. Detached from the launcher it opens its own window,
// and windowsHide does not stop that. wscript is a windowed program and starts cmd hidden.
function spawnHiddenCmd(script, runSpawner = spawnLater) {
  const clean = String(script || '');
  if (!/\.cmd$/i.test(clean) || /[\r\n\0"]/.test(clean)) {
    throw new Error('Некорректный путь к скрипту обновления');
  }
  const vbs = clean.replace(/\.cmd$/i, '.vbs');
  const run = `cmd.exe /d /s /c """"${clean}""""`;
  fs.writeFileSync(vbs, `\uFEFFCreateObject("Wscript.Shell").Run "${run}", 0, False\r\n`, 'utf16le');
  const host = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
  runSpawner(host, ['//B', '//Nologo', vbs]);
  return vbs;
}

async function sweep(dir) {
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return; }
  await Promise.all(names.map(async name => {
    await fsp.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
  }));
}

async function freshDir(parent, name) {
  const dir = path.join(parent, name);
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  try {
    await fsp.mkdir(dir);
    return dir;
  } catch {
    const alt = path.join(parent, `${name}-${Date.now()}`);
    await fsp.mkdir(alt, { recursive: true });
    return alt;
  }
}

function batQuote(p) {
  return String(p).replace(/[\r\n\0"]/g, '').replace(/%/g, '%%');
}

function shQuote(p) {
  return `'${String(p).replace(/'/g, "'\\''")}'`;
}

async function canWrite(dir) {
  const probe = path.join(dir, `.vpp-write-${crypto.randomUUID()}.tmp`);
  try {
    const handle = await fsp.open(probe, 'wx');
    await handle.close();
    await fsp.unlink(probe).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

async function writeUnixScript(lines) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-upd-'));
  const script = path.join(dir, 'update.sh');
  const body = [...lines, `rm -rf ${shQuote(dir)}`].join('\n');
  await fsp.writeFile(script, body, { encoding: 'utf8', flag: 'wx', mode: 0o700 });
  return script;
}

async function scheduleReplace(file, info) {
  const cache = path.dirname(file);
  const work = await freshDir(cache, 'unpack');
  const unixWait = `i=0; while kill -0 ${process.pid} 2>/dev/null && [ $i -lt 40 ]; do sleep 0.5; i=$((i+1)); done; sleep 1`;

  if (process.platform === 'win32') {
    const install = path.dirname(process.execPath);
    if (!await canWrite(install)) return { restart: false, file };
    await extract(file, work);
    const inner = path.join(work, 'Vanilla++');
    const source = fs.existsSync(path.join(inner, 'Vanilla++.exe')) ? inner : work;
    const script = path.join(os.tmpdir(), `vanilla-plus-update-${process.pid}.cmd`);
    const vbs = script.replace(/\.cmd$/i, '.vbs');
    const exe = path.join(install, 'Vanilla++.exe');
    await fsp.writeFile(script, [
      '@echo off',
      'chcp 65001 >nul',
      'set /a N=0',
      ':wait',
      `tasklist /FI "PID eq ${process.pid}" 2>nul | find "${process.pid}" >nul`,
      'if errorlevel 1 goto copy',
      'set /a N+=1',
      'if %N% GEQ 40 goto copy',
      'ping -n 2 127.0.0.1 >nul',
      'goto wait',
      ':copy',
      'ping -n 3 127.0.0.1 >nul',
      `robocopy "${batQuote(source)}" "${batQuote(install)}" /E /R:5 /W:2 /NFL /NDL /NJH /NJS /nc /ns /np`,
      'if errorlevel 8 (',
      `  start "" "${batQuote(exe)}"`,
      '  goto done',
      ')',
      `start "" "${batQuote(exe)}"`,
      ':cleanup',
      'set /a N=0',
      ':wipe',
      `rmdir /s /q "${batQuote(cache)}"`,
      `if not exist "${batQuote(cache)}" goto done`,
      'set /a N+=1',
      'if %N% GEQ 10 goto done',
      'ping -n 2 127.0.0.1 >nul',
      'goto wipe',
      ':done',
      `del /q "${batQuote(vbs)}"`,
      '(goto) 2>nul & del "%~f0"',
    ].join('\r\n'), 'utf8');
    spawnHiddenCmd(script);
    return { restart: true };
  }

  if (process.platform === 'darwin') {
    const current = path.resolve(process.execPath, '..', '..', '..');
    if (!current.endsWith('.app')) throw new Error('Не нашёл приложение в обновлении');
    if (!await canWrite(path.dirname(current))) return { restart: false, file };
    await extract(file, work);
    const next = await findApp(work);
    if (!next) throw new Error('Не нашёл приложение в обновлении');
    const backup = `${current}.previous-${process.pid}`;
    const script = await writeUnixScript([
      '#!/bin/sh',
      unixWait,
      `mv ${shQuote(current)} ${shQuote(backup)} || exit 1`,
      `if mv ${shQuote(next)} ${shQuote(current)}; then`,
      `  rm -rf ${shQuote(backup)}`,
      'else',
      `  mv ${shQuote(backup)} ${shQuote(current)}`,
      '  exit 1',
      'fi',
      `open ${shQuote(current)}`,
      `rm -rf ${shQuote(cache)}`,
    ]);
    spawnLater('/bin/sh', ['-c', `nohup /bin/sh ${shQuote(script)} >/dev/null 2>&1 &`]);
    return { restart: true };
  }

  if (process.env.APPIMAGE && info.name.endsWith('.AppImage')) {
    const target = process.env.APPIMAGE;
    if (!await canWrite(path.dirname(target))) return { restart: false, file };
    const stage = `${target}.next-${process.pid}`;
    const script = await writeUnixScript([
      '#!/bin/sh',
      unixWait,
      `if cp -f ${shQuote(file)} ${shQuote(stage)} && chmod +x ${shQuote(stage)} && mv -f ${shQuote(stage)} ${shQuote(target)}; then`,
      `  ${shQuote(target)} >/dev/null 2>&1 &`,
      `  rm -rf ${shQuote(cache)}`,
      'else',
      `  rm -f ${shQuote(stage)}`,
      'fi',
    ]);
    spawnLater('/bin/sh', ['-c', `nohup /bin/sh ${shQuote(script)} >/dev/null 2>&1 &`]);
    return { restart: true };
  }

  const install = path.dirname(process.execPath);
  if (info.name.endsWith('.tar.gz') && await canWrite(install)) {
    await extract(file, work);
    const names = await fsp.readdir(work);
    const only = names.length === 1 ? path.join(work, names[0]) : work;
    const source = (await fsp.stat(only)).isDirectory() ? only : work;
    const exe = process.execPath;
    const script = await writeUnixScript([
      '#!/bin/sh',
      unixWait,
      `cp -a ${shQuote(source)}/. ${shQuote(install)}/ || exit 1`,
      `chmod +x ${shQuote(exe)}`,
      `${shQuote(exe)} >/dev/null 2>&1 &`,
      `rm -rf ${shQuote(cache)}`,
    ]);
    spawnLater('/bin/sh', ['-c', `nohup /bin/sh ${shQuote(script)} >/dev/null 2>&1 &`]);
    return { restart: true };
  }

  return { restart: false, file };
}

let pending = null;
let pendingBeta = null;
let installing = false;

async function check(config, beta) {
  try {
    pending = await latest(config, beta);
    pendingBeta = !!beta;
    return pending;
  } catch (e) {
    pending = null;
    pendingBeta = null;
    throw e;
  }
}

async function install(config, beta, onProgress) {
  if (installing) throw new Error('Обновление уже устанавливается');
  installing = true;
  try {
    const info = pending && pendingBeta === !!beta ? pending : await latest(config, beta);
    if (!info) throw new Error('Обновление не найдено');
    if (!info.sha256) throw new Error('У обновления нет контрольной суммы');
    const dir = path.join(electronApp().getPath('userData'), 'updates');
    await fsp.mkdir(dir, { recursive: true });
    await sweep(dir);
    onProgress?.({ stage: 'download', done: 0, total: info.size || 1, version: info.version });
    const file = await download(info, dir, p => onProgress?.({ stage: 'download', ...p, version: info.version }));
    onProgress?.({ stage: 'apply', version: info.version });
    const result = await scheduleReplace(file, info);
    return { ...result, version: info.version, file };
  } finally {
    installing = false;
  }
}

module.exports = { check, install, cmp, downloadHostOk, digestOf, assetFor, batQuote, shQuote, spawnHiddenCmd, canWrite };
