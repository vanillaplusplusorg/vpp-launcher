'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const USER_AGENT = `VanillaPlusPlus/${require('../../package.json').version} (+https://github.com/vanillaplusplusorg/vpp-launcher)`;

async function exists(file) {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function readTail(file, maxBytes) {
  const handle = await fsp.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(Math.min(size, maxBytes));
    const { bytesRead } = await handle.read(buf, 0, buf.length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function writeJson(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

function sha1File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1');
    fs.createReadStream(file)
      .on('data', chunk => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    let timer;
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || Object.assign(new Error('Отменено'), { name: 'AbortError' }));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithRetry(url, options = {}, tries = 3) {
  let lastError;
  const { timeoutMs = 30000, ...fetchOpts } = options;
  for (let attempt = 0; attempt < tries; attempt++) {
    const timeout = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
    const signal = options.signal && timeout
      ? AbortSignal.any([options.signal, timeout])
      : (options.signal || timeout || undefined);
    try {
      const res = await fetch(url, {
        ...fetchOpts,
        signal,
        headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) },
      });
      if (!res.ok) {
        res.body?.cancel().catch(() => {});
        throw Object.assign(new Error(`HTTP ${res.status} - ${url}`), { status: res.status });
      }
      return res;
    } catch (e) {
      lastError = e;
      if (options.signal?.aborted) throw e;
      if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
      if (attempt === tries - 1) break;
      await abortableSleep(600 * (attempt + 1), options.signal);
    }
  }
  throw lastError;
}

async function fetchJson(url, options) {
  const res = await fetchWithRetry(url, options);
  return res.json();
}

async function modrinth(pathname, { signal } = {}) {
  const timeout = AbortSignal.timeout(10000);
  try {
    return await fetchJson(`https://api.modrinth.com/v2${pathname}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (e) {
    signal?.throwIfAborted();
    const text = e.status === 429 ? 'Modrinth просит подождать минуту'
      : e.status === 404 ? 'Modrinth не нашёл этот проект' : 'Modrinth не ответил';
    throw new Error(text, { cause: e });
  }
}

async function fetchText(url, options) {
  const res = await fetchWithRetry(url, options);
  return res.text();
}

// Fetches JSON and keeps a copy, so the loader still starts when the network is down
async function cachedJson(url, file, { sha1, signal, preferCache = false, timeoutMs, tries } = {}) {
  const expected = sha1 ? sha1.toLowerCase() : '';
  const hasCache = await exists(file);
  if (hasCache) {
    if (expected && await sha1File(file) === expected) {
      const parsed = await readJson(file);
      if (parsed !== null) return parsed;
    } else if (preferCache && !expected) {
      const parsed = await readJson(file);
      if (parsed !== null) return parsed;
    }
  }
  try {
    const fastFallback = hasCache && !expected;
    const res = await fetchWithRetry(
      url,
      { signal, timeoutMs: timeoutMs ?? (fastFallback ? 6000 : 30000) },
      tries ?? (fastFallback ? 1 : 3),
    );
    const buf = Buffer.from(await res.arrayBuffer());
    if (expected && crypto.createHash('sha1').update(buf).digest('hex') !== expected) {
      throw new Error(`Файл повреждён при загрузке: ${path.basename(file)}`);
    }
    const parsed = JSON.parse(buf.toString('utf8'));
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      await fsp.writeFile(tmp, buf);
      await fsp.rename(tmp, file);
    } catch (err) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
    return parsed;
  } catch (e) {
    if (signal?.aborted || expected) throw e;
    const cached = await readJson(file);
    if (cached !== null) return cached;
    throw e;
  }
}

// group:artifact:version[:classifier][@ext] -> group/artifact/version/artifact-version[-classifier].ext
function mavenPath(coordinate) {
  let [main, ext = 'jar'] = coordinate.split('@');
  const [group, artifact, version, classifier] = main.split(':');
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`;
  return [...group.split('.'), artifact, version, file].join('/');
}

function mavenKey(coordinate) {
  const [group, artifact, , classifier] = coordinate.split('@')[0].split(':');
  return `${group}:${artifact}${classifier ? ':' + classifier : ''}`;
}

function osName() {
  return process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
}

function archMatches(ruleArch, hostArch = process.arch) {
  const want = String(ruleArch || '').toLowerCase();
  if (!want) return true;
  if (want === 'x86' || want === 'ia32') return hostArch === 'ia32';
  if (want === 'x64' || want === 'x86_64' || want === 'amd64') return hostArch === 'x64';
  if (want === 'arm64' || want === 'aarch64') return hostArch === 'arm64';
  return want === hostArch;
}

// Mojang's library and argument rules: nothing allowed unless a rule says so, the last matching rule wins
function rulesAllow(rules, features = {}) {
  if (!rules || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    let matches = true;
    if (rule.os) {
      if (rule.os.name && rule.os.name !== osName()) matches = false;
      if (rule.os.arch && !archMatches(rule.os.arch)) matches = false;
      if (rule.os.version) {
        try {
          if (!new RegExp(rule.os.version).test(require('os').release())) matches = false;
        } catch { /* a version pattern we cannot read matches nothing */ matches = false; }
      }
    }
    if (rule.features) {
      for (const [key, value] of Object.entries(rule.features)) {
        if (!!features[key] !== value) matches = false;
      }
    }
    if (matches) allowed = rule.action === 'allow';
  }
  return allowed;
}

function formatBytes(bytes) {
  const mb = bytes / 1048576;
  if (mb >= 1024) return (mb / 1024).toFixed(1).replace('.', ',') + ' ГБ';
  if (mb >= 10) return Math.round(mb) + ' МБ';
  if (mb >= 1) return mb.toFixed(1).replace('.', ',') + ' МБ';
  return Math.max(1, Math.round(bytes / 1024)) + ' КБ';
}

function insideRoot(root, target, { allowRoot = false } = {}) {
  const base = path.resolve(root);
  const full = path.resolve(target);
  const rel = path.relative(base, full);
  if (rel === '') return allowRoot;
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function stripMarkdown(value, { max = 1400, bullets = false } = {}) {
  let out = String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[ \t]*>\s?/gm, '');
  if (bullets) out = out.replace(/^[ \t]*[-*]\s+/gm, '• ');
  return out
    .replace(/[*~`]/g, '')
    .replace(/(^|[^\w])_{1,2}([^_\n]+?)_{1,2}(?=[^\w]|$)/g, '$1$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

module.exports = {
  USER_AGENT, exists, readJson, readTail, writeJson, sha1File, abortableSleep, fetchWithRetry, fetchJson, fetchText, cachedJson, modrinth,
  mavenPath, mavenKey, osName, rulesAllow, formatBytes, insideRoot, stripMarkdown,
};
