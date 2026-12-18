'use strict';

const fsp = require('fs/promises');
const { constants } = require('fs');
const path = require('path');
const { readModInfo } = require('./zip');
const { validEntryName } = require('./packs');

const cache = new Map();
const isBuiltin = id => ['litka', 'fabric-api', 'fabric'].includes(id);

function modsDir(root) {
  return path.join(root, 'mods');
}

function trashDir(root) {
  return path.join(root, 'launcher', 'removed');
}

function describe(info, fallbackName) {
  const authors = (info.authors || []).map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean);
  return {
    id: info.id || fallbackName,
    name: info.name || info.id || fallbackName,
    version: info.version || '-',
    description: typeof info.description === 'string' ? info.description.trim() : '',
    authors,
    minecraft: info.depends?.minecraft,
  };
}

function versionParts(version) {
  const parts = version.split('.').map(Number);
  while (parts.length < 3) parts.push(0);
  return parts;
}

function matchesClause(parts, clause) {
  if (clause === '*') return true;
  const m = /^(>=|<=|>|<|=|\^|~)?(\d+(?:\.\d+){0,2})(\.[xX*])?$/.exec(clause);
  if (!m) return null;
  const [, op = '=', version, wildcard] = m;
  const target = versionParts(version);
  if (target.some(n => n > 2147483647)) return null;
  const [major, minor, patch] = parts.map((n, i) => n - target[i]);
  const cmp = major || minor || patch;
  if (wildcard) {
    if (op !== '=' || version.split('.').length === 3) return null;
    return major === 0 && (!version.includes('.') || minor === 0);
  }
  switch (op) {
    case '>=': return cmp >= 0;
    case '<=': return cmp <= 0;
    case '>': return cmp > 0;
    case '<': return cmp < 0;
    case '^': return major === 0 && cmp >= 0;
    case '~': return major === 0 && minor === 0 && cmp >= 0;
    default: return cmp === 0;
  }
}

function minecraftIncompatible(declaration, mc) {
  // Only act on stable releases and predicates we can evaluate completely.
  if (typeof mc !== 'string' || !/^\d+\.\d+(?:\.\d+)?$/.test(mc)) return false;
  const parts = versionParts(mc);
  if (parts.some(n => n > 2147483647)) return false;
  const items = Array.isArray(declaration) ? declaration : [declaration];
  return items.length > 0 && items.every(item => {
    if (typeof item !== 'string') return false;
    const matches = item.trim().split(/ +/).map(clause => matchesClause(parts, clause));
    return !matches.includes(null) && matches.includes(false);
  });
}

async function inspect(file, mc) {
  const stat = await fsp.stat(file);
  const key = `${file}|${stat.size}|${stat.mtimeMs}`;
  const name = path.basename(file);
  const enabled = /\.jar$/i.test(name);
  const base = name.replace(/\.disabled$/i, '');
  if (!cache.has(key)) {
    let entry;
    try {
      const mod = await readModInfo(file);
      entry = mod ? { ...describe(mod.info, base), icon: mod.icon, fabric: true } : { ...describe({}, base), fabric: false };
    } catch {
      entry = { ...describe({}, base), fabric: false, broken: true };
    }
    cache.set(key, entry);
  }
  const entry = cache.get(key);
  return {
    ...entry, file: base, enabled, size: stat.size,
    warn: !entry.fabric ? (entry.broken ? 'повреждён' : 'не Fabric')
      : minecraftIncompatible(entry.minecraft, mc) ? `не для ${mc}` : null,
  };
}

async function list(root, mc) {
  const dir = modsDir(root);
  await fsp.mkdir(dir, { recursive: true });
  const names = (await fsp.readdir(dir)).filter(n => /\.jar(\.disabled)?$/i.test(n));
  const mods = (await Promise.all(names.map(async n => {
    try { return await inspect(path.join(dir, n), mc); } catch { return null; }
  }))).filter(Boolean);
  return mods.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

async function add(root, mc, files, { keepExisting = false } = {}) {
  const dir = modsDir(root);
  await fsp.mkdir(dir, { recursive: true });
  const existing = await list(root, mc);
  const caseFold = process.platform === 'win32' || process.platform === 'darwin';
  const sameFilename = (a, b) => (caseFold ? a.toLowerCase() === b.toLowerCase() : a === b);
  const results = [];
  for (const source of files) {
    const name = path.basename(source);
    if (!/\.jar$/i.test(name)) {
      results.push({ file: name, error: 'не мод: нужен файл .jar' });
      continue;
    }
    let mod;
    try {
      mod = await readModInfo(source);
    } catch {
      mod = null;
    }
    if (!mod) {
      results.push({ file: name, error: 'это не мод Fabric' });
      continue;
    }
    const info = describe(mod.info, name);
    if (isBuiltin(info.id)) {
      results.push({ file: name, error: `«${info.name}» уже встроен в лоадер`, builtin: true });
      continue;
    }
    const matches = existing.filter(m => m.id === info.id);
    const same = matches.find(m => m.enabled) || matches[0] || null;
    if (keepExisting && same) {
      results.push({ file: same.file, name: same.name, id: info.id, kept: true });
      continue;
    }
    const target = path.join(dir, name);
    if (sameFilename(path.resolve(source), path.resolve(target))) {
      results.push({ file: name, name: info.name, id: info.id, replaced: false });
      continue;
    }
    const staging = await fsp.mkdtemp(path.join(dir, '.incoming-'));
    const staged = path.join(staging, name);
    try {
      await fsp.copyFile(source, staged);
      // Rename replaces the destination only once the new file is complete.
      await fsp.rename(staged, target);
      for (const prev of matches) {
        const oldName = prev.file + (prev.enabled ? '' : '.disabled');
        if (!sameFilename(oldName, name)) {
          await fsp.rm(path.join(dir, oldName), { force: true });
        }
      }
      for (let i = existing.length - 1; i >= 0; i--) {
        if (existing[i].id === info.id) existing.splice(i, 1);
      }
      existing.push({ ...info, file: name, enabled: true });
    } finally {
      await fsp.rm(staging, { recursive: true, force: true });
    }
    results.push({ file: name, name: info.name, id: info.id, replaced: matches.length > 0 });
  }
  return results;
}

async function setEnabled(root, file, on) {
  const name = validEntryName(file);
  if (!/\.jar$/i.test(name)) {
    throw new Error('Некорректное имя файла');
  }
  const dir = modsDir(root);
  const from = path.join(dir, on ? name + '.disabled' : name);
  const to = path.join(dir, on ? name : name + '.disabled');
  await moveMod(from, to);
}

async function moveMod(from, to) {
  try {
    await fsp.link(from, to);
  } catch (e) {
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK'].includes(e.code)) throw e;
    await fsp.copyFile(from, to, constants.COPYFILE_EXCL);
  }
  try {
    await fsp.unlink(from);
  } catch (e) {
    if (e.code === 'ENOENT') return;
    await fsp.unlink(to).catch(() => {});
    throw e;
  }
}

// Stage removed mods for Undo; emptyTrash handles disposal.
async function remove(root, file) {
  const base = validEntryName(file);
  if (!/\.jar$/i.test(base)) throw new Error('Некорректное имя файла');
  const dir = modsDir(root);
  const trash = trashDir(root);
  await fsp.mkdir(trash, { recursive: true });
  for (const name of [base, base + '.disabled']) {
    try {
      const dest = path.join(trash, name);
      await fsp.rename(path.join(dir, name), dest);
      const now = new Date();
      await fsp.utimes(dest, now, now).catch(() => {});
      return name;
    } catch { /* try the other name */ }
  }
  throw new Error('файл не найден');
}

async function restore(root, token) {
  const name = validEntryName(token);
  if (!/\.jar(?:\.disabled)?$/i.test(name)) throw new Error('Некорректное имя файла');
  await fsp.rename(path.join(trashDir(root), name), path.join(modsDir(root), name));
}

async function emptyTrash(root, moveToRecycleBin) {
  const trash = trashDir(root);
  let names = [];
  try {
    names = await fsp.readdir(trash, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of names) {
    if (!entry.isFile() || !/\.jar(?:\.disabled)?$/i.test(entry.name)) continue;
    try { await moveToRecycleBin(path.join(trash, entry.name)); } catch { /* keep the mod for recovery */ }
  }
}

module.exports = { list, add, setEnabled, moveMod, remove, restore, emptyTrash, modsDir, inspect, isBuiltin, minecraftIncompatible };
