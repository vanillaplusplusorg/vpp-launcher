'use strict';

const fsp = require('fs/promises');
const path = require('path');
const { exists, insideRoot, readJson } = require('./util');

const UNDO_WINDOW_MS = 15_000;
const normName = name => (process.platform === 'win32' ? String(name || '').toLowerCase() : String(name || ''));

// Measure size without following symlinks outside the game directory.
async function pathSize(target) {
  let st;
  try { st = await fsp.lstat(target); } catch { return 0; }
  if (st.isSymbolicLink()) return 0;
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  let total = 0;
  let entries;
  try { entries = await fsp.readdir(target, { withFileTypes: true }); } catch { return 0; }
  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    const full = path.join(target, ent.name);
    if (ent.isDirectory()) total += await pathSize(full);
    else if (ent.isFile()) {
      try { total += (await fsp.lstat(full)).size; } catch { /* skip */ }
    }
  }
  return total;
}

// Verify every directory segment under root is a real directory (not a symlink/junction).
async function isSafeDir(root, parts) {
  let cur = path.resolve(root);
  for (const part of parts) {
    cur = path.join(cur, part);
    const st = await fsp.lstat(cur).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return false;
  }
  return true;
}

async function listSafeDir(root, ...parts) {
  if (!(await isSafeDir(root, parts))) return [];
  const dir = path.join(root, ...parts);
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

async function collectTargets(root, activeConfig, packState, { minTrashAgeMs = UNDO_WINDOW_MS } = {}) {
  const mc = String(activeConfig?.minecraft || '');
  const loader = String(activeConfig?.fabricLoader || '');
  const keepVersions = new Set([normName('version_manifest_v2.json')]);
  if (mc) keepVersions.add(normName(mc));
  if (mc && loader) keepVersions.add(normName(`fabric-loader-${loader}-${mc}`));

  let keepRuntime = null;
  if (mc && await isSafeDir(root, ['versions', mc])) {
    const versionJson = await readJson(path.join(root, 'versions', mc, `${mc}.json`), null);
    if (versionJson) {
      keepRuntime = versionJson.javaVersion?.component || 'java-runtime-epsilon';
    }
  }

  const buckets = {
    oldVersions: { id: 'oldVersions', label: 'Старые версии', paths: [] },
    mrpackCache: { id: 'mrpackCache', label: 'Кэш сборок', paths: [] },
    logs: { id: 'logs', label: 'Архивы логов', paths: [] },
    trash: { id: 'trash', label: 'Корзина', paths: [] },
  };

  // 1. Old Minecraft versions & unused bundled Java runtimes
  if (mc) {
    const mcSuffix = normName(`-${mc}`);
    const fabricPrefix = normName('fabric-loader-');
    for (const ent of await listSafeDir(root, 'versions')) {
      if (ent.isSymbolicLink()) continue;
      const key = normName(ent.name);
      if (keepVersions.has(key)) continue;
      if (!loader && key.startsWith(fabricPrefix) && key.endsWith(mcSuffix)) continue;
      buckets.oldVersions.paths.push(path.join(root, 'versions', ent.name));
    }
  }
  if (keepRuntime) {
    const keepKey = normName(keepRuntime);
    const allKey = normName('all.json');
    for (const ent of await listSafeDir(root, 'runtime')) {
      if (ent.isSymbolicLink()) continue;
      const key = normName(ent.name);
      if (key === allKey || key === keepKey || key.startsWith(`${keepKey}.`)) continue;
      buckets.oldVersions.paths.push(path.join(root, 'runtime', ent.name));
    }
  }

  // 2. Old cached mrpacks and leftover staging directories
  const packStateBroken = !packState?.versionId && await exists(path.join(root, 'launcher', 'pack.json'));
  if (!packStateBroken) {
    const keepPackKey = packState?.versionId ? normName(`${packState.versionId}.mrpack`) : '';
    for (const ent of await listSafeDir(root, 'launcher', 'mrpack')) {
      if (ent.isSymbolicLink()) continue;
      if (keepPackKey && normName(ent.name) === keepPackKey) continue;
      if (/\.mrpack$/i.test(ent.name)) {
        buckets.mrpackCache.paths.push(path.join(root, 'launcher', 'mrpack', ent.name));
      }
    }
  }
  if (await isSafeDir(root, ['launcher'])) {
    for (const tempName of ['mrpack-staging', 'import-staging', 'curse-staging', 'incoming']) {
      const p = path.join(root, 'launcher', tempName);
      const st = await fsp.lstat(p).catch(() => null);
      if (st && !st.isSymbolicLink()) buckets.mrpackCache.paths.push(p);
    }
  }

  // 3. Old compressed logs (*.log.gz) and crash-reports (never touches live latest.log)
  for (const ent of await listSafeDir(root, 'logs')) {
    if (ent.isFile() && !ent.isSymbolicLink() && /\.log\.gz$/i.test(ent.name)) {
      buckets.logs.paths.push(path.join(root, 'logs', ent.name));
    }
  }
  for (const ent of await listSafeDir(root, 'crash-reports')) {
    if (!ent.isSymbolicLink()) {
      buckets.logs.paths.push(path.join(root, 'crash-reports', ent.name));
    }
  }

  // 4. Staged trash from removed mods/packs/shaders (preserve items in active Undo window)
  const cutoff = minTrashAgeMs > 0 ? Date.now() - minTrashAgeMs : Infinity;
  const addTrash = async target => {
    const st = await fsp.lstat(target).catch(() => null);
    if (!st || st.isSymbolicLink()) return;
    if (minTrashAgeMs > 0 && st.mtimeMs > cutoff) return;
    buckets.trash.paths.push(target);
  };
  for (const ent of await listSafeDir(root, 'launcher', 'removed')) {
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory() && (ent.name === 'resourcepack' || ent.name === 'shader')) {
      for (const child of await listSafeDir(root, 'launcher', 'removed', ent.name)) {
        if (!child.isSymbolicLink()) {
          await addTrash(path.join(root, 'launcher', 'removed', ent.name, child.name));
        }
      }
      continue;
    }
    await addTrash(path.join(root, 'launcher', 'removed', ent.name));
  }

  return Object.values(buckets);
}

async function scan(root, activeConfig, packState, options = {}) {
  const buckets = await collectTargets(root, activeConfig, packState, options);
  let totalBytes = 0;
  const items = [];
  for (const bucket of buckets) {
    let bytes = 0;
    for (const p of bucket.paths) bytes += await pathSize(p);
    totalBytes += bytes;
    items.push({ id: bucket.id, label: bucket.label, bytes });
  }
  return { totalBytes, items };
}

async function clean(root, activeConfig, packState, options = {}) {
  const { trashItem = null } = options;
  const buckets = await collectTargets(root, activeConfig, packState, options);
  let freedBytes = 0;
  for (const bucket of buckets) {
    for (const p of bucket.paths) {
      if (!insideRoot(root, p)) continue;
      const before = await pathSize(p);
      try {
        if (bucket.id === 'trash' && typeof trashItem === 'function') {
          await trashItem(p).catch(() => fsp.rm(p, { recursive: true, force: true }));
        } else {
          await fsp.rm(p, { recursive: true, force: true });
        }
      } catch { /* skip locked files */ }
      const after = await pathSize(p);
      freedBytes += Math.max(0, before - after);
    }
  }
  const after = await scan(root, activeConfig, packState, options);
  return { freedBytes, scan: after };
}

module.exports = { scan, clean };
