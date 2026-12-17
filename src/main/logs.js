'use strict';

const os = require('os');
const { USER_AGENT } = require('./util');

const MAX_LOG_BYTES = 700 * 1024;
const CORE_MOD_IDS = new Set(['minecraft', 'java', 'fabricloader', 'fabric-loader', 'fabric', 'fabric-api', 'litka']);

function formatEvent(attrs, body) {
  const level = (attrs.match(/\blevel="([^"]+)"/i) || [])[1] || 'INFO';
  const logger = (attrs.match(/\blogger="([^"]+)"/i) || [])[1] || '';
  const stamp = (attrs.match(/\btimestamp="(\d+)"/i) || [])[1];
  const time = stamp
    ? new Date(+stamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    : '';
  const head = time ? `[${time}] [${logger || 'main'}/${level}]` : `[${logger || 'main'}/${level}]`;
  const msg = body.match(/<log4j:Message><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Message>/);
  const thr = body.match(/<log4j:Throwable><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Throwable>/);
  const out = [];
  if (msg) for (const line of msg[1].split('\n')) out.push(`${head}: ${line}`);
  if (thr) for (const line of thr[1].split('\n')) out.push(line);
  return out;
}

function cleanFragment(chunk, lines) {
  if (!chunk) return;
  const looseRe = /<log4j:(?:Message|Throwable)><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:(?:Message|Throwable)>/g;
  const pushPlain = seg => {
    const cleaned = seg.replace(/<\/?log4j:[^>]*>/g, '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    if (cleaned) lines.push(...cleaned.split('\n'));
  };
  let cursor = 0;
  let m;
  while ((m = looseRe.exec(chunk))) {
    pushPlain(chunk.slice(cursor, m.index));
    lines.push(...m[1].split('\n'));
    cursor = m.index + m[0].length;
  }
  pushPlain(chunk.slice(cursor));
}

function flattenLog4j(text) {
  if (!text.includes('<log4j:')) return text;
  const lines = [];
  const eventRe = /<log4j:Event\b([^>]*)>([\s\S]*?)<\/log4j:Event>/g;
  let cursor = 0;
  let m;
  while ((m = eventRe.exec(text))) {
    cleanFragment(text.slice(cursor, m.index), lines);
    lines.push(...formatEvent(m[1] || '', m[2] || ''));
    cursor = m.index + m[0].length;
  }
  cleanFragment(text.slice(cursor), lines);
  return lines.join('\n');
}

function takeLogLines(state, id, text) {
  state.pending = (state.pending + text).slice(-MAX_LOG_BYTES);
  const buf = state.pending;
  if (id === 'output' && buf.includes('<log4j:')) {
    const end = buf.lastIndexOf('</log4j:Event>');
    if (end >= 0) {
      const cut = end + '</log4j:Event>'.length;
      state.pending = buf.slice(cut);
      const out = flattenLog4j(buf.slice(0, cut));
      return out ? out + '\n' : '';
    }
    const firstTag = buf.indexOf('<log4j:');
    if (firstTag > 0) {
      const nl = buf.lastIndexOf('\n', firstTag - 1);
      if (nl >= 0) {
        state.pending = buf.slice(nl + 1);
        return buf.slice(0, nl + 1);
      }
    }
    if (buf.length > 64 * 1024) {
      const nl = buf.lastIndexOf('\n');
      const chunk = nl >= 0 ? buf.slice(0, nl + 1) : buf;
      state.pending = nl >= 0 ? buf.slice(nl + 1) : '';
      const out = flattenLog4j(chunk);
      return out ? out + '\n' : '';
    }
    return '';
  }
  const nl = buf.lastIndexOf('\n');
  if (nl < 0) return '';
  state.pending = buf.slice(nl + 1);
  return buf.slice(0, nl + 1);
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeLog(content, homeDir = os.homedir()) {
  let text = String(content || '');
  const home = String(homeDir || '').replace(/[\\/]+$/, '');
  if (home.length >= 3) {
    const flags = process.platform === 'win32' ? 'gi' : 'g';
    const variants = new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')]);
    for (const v of variants) {
      if (v) text = text.replace(new RegExp(escapeRegex(v), flags), '~');
    }
  }
  return text
    .replace(/(--accessToken[= \t]+)\S+/gi, '$1[REDACTED]')
    .replace(/(Bearer[ \t]+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]')
    .replace(/(Authorization:[ \t]*)\S+(?:[ \t]+\S+)?/gi, '$1[REDACTED]');
}

async function shareLog(content, fetchFn = fetch) {
  let text = sanitizeLog(content).trim();
  if (!text) throw new Error('Лог пуст — нечего отправлять');
  const buf = Buffer.from(text, 'utf8');
  if (buf.length > MAX_LOG_BYTES) {
    text = buf.subarray(buf.length - MAX_LOG_BYTES).toString('utf8').replace(/^\uFFFD+/, '');
    const nl = text.indexOf('\n');
    if (nl >= 0 && nl < text.length - 1) text = text.slice(nl + 1);
  }
  const res = await fetchFn('https://api.mclo.gs/1/log', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
    body: new URLSearchParams({ content: text }),
    signal: AbortSignal.timeout(15000),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok || !data?.success || typeof data.url !== 'string') {
    throw new Error(data?.error ? `mclo.gs: ${data.error}` : 'Не удалось загрузить лог на mclo.gs');
  }
  let parsed;
  try { parsed = new URL(data.url); } catch { throw new Error('mclo.gs вернул некорректную ссылку'); }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'mclo.gs') {
    throw new Error('mclo.gs вернул некорректную ссылку');
  }
  return { url: parsed.href };
}

function findInstalledMod(installedMods, modId) {
  const want = String(modId || '').toLowerCase();
  if (!want || CORE_MOD_IDS.has(want) || !Array.isArray(installedMods)) return null;
  const hit = installedMods.find(m => m && m.enabled && !m.builtin && String(m.id || '').toLowerCase() === want);
  return hit ? { id: hit.id, name: hit.name || hit.id, file: hit.file } : null;
}

function isCoreMod(id, installedMods) {
  const low = String(id || '').toLowerCase();
  if (!low || CORE_MOD_IDS.has(low)) return true;
  if (low.startsWith('fabric-') && !findInstalledMod(installedMods, low)) return true;
  return false;
}

function diagnoseSource(text, installedMods) {
  if (!text || !text.trim()) return null;

  if (/java\.lang\.OutOfMemoryError|OutOfMemoryError:|Could not reserve enough space/i.test(text)) {
    return { message: 'Java не хватило памяти — увеличьте её в настройках', culprit: null };
  }

  // Fabric dependency / version mismatch
  const reqRe = /Mod '([^\r\n]+?)' \(([\w-]+)\)[^\r\n]*?requires (?:(?:any )?version(?: ([^\r\n]+?))? of |any ([^\r\n]+?) version of )(?:mod )?(?:'([^\r\n]+?)' \(([\w-]+)\)|([\w-]+))/gi;
  let reqFallback = null;
  for (const req of text.matchAll(reqRe)) {
    const [, modName, modId, reqVerA, reqVerB, depNameA, depIdA, depIdB] = req;
    const depId = depIdA || depIdB || '';
    const depLabel = depNameA || depId;
    const culprit = findInstalledMod(installedMods, modId);
    const label = culprit?.name || modName || modId;
    const rawVer = (reqVerA || reqVerB || '').trim().replace(/\s+or later$/i, '+');
    const verText = rawVer && rawVer.length <= 24 && !/^between\b/i.test(rawVer) ? ` (${rawVer})` : '';
    const result = depId.toLowerCase() === 'minecraft'
      ? { message: `Мод «${label}» несовместим с этой версией Minecraft`, culprit }
      : { message: `Мод «${label}» требует ${depLabel}${verText}`, culprit };
    if (!isCoreMod(modId, installedMods)) return result;
    if (!reqFallback) reqFallback = result;
  }
  if (reqFallback) return reqFallback;

  // Fabric mod conflict
  const conflictRe = /Mod '([^\r\n]+?)' \(([\w-]+)\)[^\r\n]*?(?:conflicts with|is incompatible with) (?:(?:any )?version(?: [^\r\n]+?)? of |any [^\r\n]+? version of )?(?:mod )?(?:'([^\r\n]+?)' \(([\w-]+)\)|([\w-]+))/gi;
  for (const conflict of text.matchAll(conflictRe)) {
    const [, modName, modId, otherName, otherIdA, otherIdB] = conflict;
    const otherId = otherIdA || otherIdB || '';
    const culprit = findInstalledMod(installedMods, modId) || findInstalledMod(installedMods, otherId);
    const label = modName || modId;
    return { message: `Мод «${label}» конфликтует с ${otherName || otherId}`, culprit };
  }

  // Fabric entrypoint error
  const entryRe = /Could not execute entrypoint stage '[^'\r\n]+' due to errors, provided by '([\w-]+)'/gi;
  for (const entry of text.matchAll(entryRe)) {
    if (isCoreMod(entry[1], installedMods)) continue;
    const culprit = findInstalledMod(installedMods, entry[1]);
    return { message: `Ошибка запуска в моде «${culprit?.name || entry[1]}»`, culprit };
  }

  // Mixin apply / injection failure (match actual Mixin error lines only)
  const mixRe = /(?:Mixin apply for mod ([a-z0-9_-]{2,64}) failed|(?:MixinTransformerError|InvalidInjectionException|InvalidMixinException|MixinApplyError)[^\r\n]*?(?:from mod|for mod|in mod)\s+['"]?([a-z0-9_-]{2,64})['"]?)/gi;
  for (const mix of text.matchAll(mixRe)) {
    const id = mix[1] || mix[2] || '';
    if (!id || isCoreMod(id, installedMods)) continue;
    const culprit = findInstalledMod(installedMods, id);
    return { message: `Сбой Mixin в моде «${culprit?.name || id}»`, culprit };
  }

  // Crash report "Suspected Mods:" header (handles module names with "(v1)" before "(modid)")
  const suspected = text.match(/Suspected Mods:\s*([^\r\n]+)/i);
  if (suspected) {
    for (const part of suspected[1].split(',')) {
      const m = part.trim().match(/^(.*?)\s*\(([\w-]+)\)\s*$/);
      if (!m) continue;
      const name = m[1].trim();
      const id = m[2].trim();
      if (isCoreMod(id, installedMods)) continue;
      const culprit = findInstalledMod(installedMods, id);
      return { message: `Вероятная причина вылета — мод «${culprit?.name || name || id}»`, culprit };
    }
  }

  // OpenGL / native GPU driver crash
  if (/GLFW error 65542|driver does not appear to support OpenGL|EXCEPTION_ACCESS_VIOLATION[\s\S]{0,500}(?:atio6axx|nvoglv64|ig[0-9a-z]+icd(?:32|64)?|vulkan-1)\.dll/i.test(text)) {
    return { message: 'Сбой видеодрайвера или OpenGL — обновите драйвер видеокарты', culprit: null };
  }

  return null;
}

function diagnoseCrash({ tail = '', crashText = '', installedMods = [] } = {}) {
  return diagnoseSource(crashText, installedMods) || diagnoseSource(tail, installedMods);
}

module.exports = { MAX_LOG_BYTES, flattenLog4j, takeLogLines, sanitizeLog, shareLog, diagnoseCrash };
