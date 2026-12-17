'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const cleanup = require('./cleanup');
const mods = require('./mods');
const packs = require('./packs');

async function put(file, body) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, body);
}

test('scan and clean remove only obsolete caches and preserve active versions, runtime, saves, and live logs', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-cleanup-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  const activeConfig = { minecraft: '26.3', fabricLoader: '0.20.1' };
  const packState = { versionId: 'ver-cur' };

  // Active files that must NEVER be touched
  await put(path.join(root, 'versions', 'version_manifest_v2.json'), '{}');
  await put(path.join(root, 'versions', '26.3', '26.3.json'), JSON.stringify({ javaVersion: { component: 'java-runtime-epsilon' } }));
  await put(path.join(root, 'versions', 'fabric-loader-0.20.1-26.3', 'fabric.json'), '{}');
  await put(path.join(root, 'runtime', 'all.json'), '{}');
  await put(path.join(root, 'runtime', 'java-runtime-epsilon.windows-x64.json'), '{}');
  await put(path.join(root, 'runtime', 'java-runtime-epsilon', 'bin', 'javaw.exe'), 'active-java');
  await put(path.join(root, 'launcher', 'mrpack', 'ver-cur.mrpack'), 'current-pack');
  await put(path.join(root, 'logs', 'latest.log'), 'live-log');
  await put(path.join(root, 'saves', 'world', 'level.dat'), 'world-data');
  await put(path.join(root, 'mods', 'sodium.jar'), 'mod-data');

  // Reclaimable junk across all 4 buckets
  await put(path.join(root, 'versions', '26.1', '26.1.jar'), 'x'.repeat(200));
  await put(path.join(root, 'versions', 'fabric-loader-0.19.0-26.1', 'f.json'), 'x'.repeat(50));
  await put(path.join(root, 'runtime', 'java-runtime-delta', 'bin', 'java.exe'), 'y'.repeat(300));
  await put(path.join(root, 'runtime', 'java-runtime-delta.windows-x64.json'), 'y'.repeat(20));
  await put(path.join(root, 'launcher', 'mrpack', 'ver-old.mrpack'), 'z'.repeat(120));
  await put(path.join(root, 'launcher', 'mrpack-staging', 'leftover.txt'), 's'.repeat(40));
  await put(path.join(root, 'logs', '2026-01-01-1.log.gz'), 'l'.repeat(80));
  await put(path.join(root, 'crash-reports', 'crash-2026.txt'), 'c'.repeat(90));
  await put(path.join(root, 'launcher', 'removed', 'old-mod.jar'), 'r'.repeat(110));

  const before = await cleanup.scan(root, activeConfig, packState, { minTrashAgeMs: 0 });
  assert.equal(before.totalBytes, 200 + 50 + 300 + 20 + 120 + 40 + 80 + 90 + 110);
  assert.equal(before.items.find(i => i.id === 'oldVersions').bytes, 570);
  assert.equal(before.items.find(i => i.id === 'mrpackCache').bytes, 160);
  assert.equal(before.items.find(i => i.id === 'logs').bytes, 170);
  assert.equal(before.items.find(i => i.id === 'trash').bytes, 110);

  const res = await cleanup.clean(root, activeConfig, packState, { minTrashAgeMs: 0 });
  assert.equal(res.freedBytes, before.totalBytes);
  assert.equal(res.scan.totalBytes, 0);

  // Obsolete entries are gone
  assert.equal(fs.existsSync(path.join(root, 'versions', '26.1')), false);
  assert.equal(fs.existsSync(path.join(root, 'runtime', 'java-runtime-delta')), false);
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'mrpack', 'ver-old.mrpack')), false);
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'mrpack-staging')), false);
  assert.equal(fs.existsSync(path.join(root, 'logs', '2026-01-01-1.log.gz')), false);
  assert.equal(fs.existsSync(path.join(root, 'crash-reports', 'crash-2026.txt')), false);
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'removed', 'old-mod.jar')), false);

  // Active & user files remain intact
  assert.equal(fs.existsSync(path.join(root, 'versions', 'version_manifest_v2.json')), true);
  assert.equal(fs.existsSync(path.join(root, 'versions', '26.3', '26.3.json')), true);
  assert.equal(fs.existsSync(path.join(root, 'versions', 'fabric-loader-0.20.1-26.3', 'fabric.json')), true);
  assert.equal(fs.existsSync(path.join(root, 'runtime', 'all.json')), true);
  assert.equal(fs.existsSync(path.join(root, 'runtime', 'java-runtime-epsilon.windows-x64.json')), true);
  assert.equal(fs.existsSync(path.join(root, 'runtime', 'java-runtime-epsilon', 'bin', 'javaw.exe')), true);
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'mrpack', 'ver-cur.mrpack')), true);
  assert.equal(fs.existsSync(path.join(root, 'logs', 'latest.log')), true);
  assert.equal(fs.existsSync(path.join(root, 'saves', 'world', 'level.dat')), true);
  assert.equal(fs.existsSync(path.join(root, 'mods', 'sodium.jar')), true);
});

test('cleanup leaves runtime untouched when active version json is missing and skips symlinks', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-cleanup-safe-'));
  const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-cleanup-out-'));
  t.after(async () => {
    await fsp.rm(root, { recursive: true, force: true });
    await fsp.rm(outside, { recursive: true, force: true });
  });

  await put(path.join(root, 'runtime', 'java-runtime-epsilon', 'bin', 'java.exe'), 'keep-me');
  await put(path.join(outside, 'secret.txt'), 'do-not-delete');

  let linked = false;
  try {
    await fsp.mkdir(path.join(root, 'crash-reports'), { recursive: true });
    await fsp.symlink(outside, path.join(root, 'crash-reports', 'link-out'), 'junction');
    linked = true;
  } catch { /* symlink/junction unavailable */ }

  const scan = await cleanup.scan(root, { minecraft: '26.3', fabricLoader: '0.20.1' }, null);
  assert.equal(scan.totalBytes, 0);
  await cleanup.clean(root, { minecraft: '26.3', fabricLoader: '0.20.1' }, null);
  assert.equal(fs.existsSync(path.join(root, 'runtime', 'java-runtime-epsilon', 'bin', 'java.exe')), true);
  if (linked) {
    assert.equal(fs.existsSync(path.join(outside, 'secret.txt')), true);
  }
});

test('cleanup skips symlinked parent directories, protects fresh Undo trash and corrupt pack.json', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-cleanup-parent-'));
  const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-cleanup-ext-'));
  t.after(async () => {
    await fsp.rm(root, { recursive: true, force: true });
    await fsp.rm(outside, { recursive: true, force: true });
  });

  // Corrupt pack.json must prevent wiping cached mrpacks; empty fabricLoader keeps fabric-loader-*-<mc>
  await put(path.join(root, 'launcher', 'pack.json'), '{broken');
  await put(path.join(root, 'launcher', 'mrpack', 'ver1.mrpack'), 'keep-pack');
  await put(path.join(root, 'versions', 'fabric-loader-0.20.1-26.3', 'f.json'), 'keep-fabric');

  // Fresh trash in Undo window is skipped; older trash uses trashItem callback
  const freshFile = path.join(root, 'launcher', 'removed', 'fresh.jar');
  const oldPack = path.join(root, 'launcher', 'removed', 'resourcepack', 'old.zip');
  await put(freshFile, 'fresh-bytes');
  await put(oldPack, 'old-pack-bytes');
  const past = new Date(Date.now() - 60_000);
  await fsp.utimes(oldPack, past, past);

  // Symlinked parent directory `crash-reports` pointing outside root must NEVER be traversed
  await put(path.join(outside, 'precious.txt'), 'keep-outside');
  let parentLinked = false;
  try {
    await fsp.symlink(outside, path.join(root, 'crash-reports'), 'junction');
    parentLinked = true;
  } catch { /* symlink/junction unavailable */ }

  const trashed = [];
  const res = await cleanup.clean(root, { minecraft: '26.3', fabricLoader: '' }, null, {
    trashItem: async p => {
      trashed.push(p);
      await fsp.rm(p, { force: true });
    },
  });

  assert.deepEqual(trashed, [oldPack]);
  assert.equal(res.freedBytes, 'old-pack-bytes'.length);
  assert.equal(fs.existsSync(freshFile), true);
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'mrpack', 'ver1.mrpack')), true);
  assert.equal(fs.existsSync(path.join(root, 'versions', 'fabric-loader-0.20.1-26.3', 'f.json')), true);
  if (parentLinked) {
    assert.equal(fs.existsSync(path.join(outside, 'precious.txt')), true);
  }
});

test('mods.remove and packs.remove refresh mtime so cleanup preserves recently deleted old files for Undo', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-cleanup-undo-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  const oldMod = path.join(root, 'mods', 'aged.jar');
  const oldPack = path.join(root, 'resourcepacks', 'aged.zip');
  await put(oldMod, 'mod-bytes');
  await put(oldPack, 'pack-bytes');
  const hourAgo = new Date(Date.now() - 3600_000);
  await fsp.utimes(oldMod, hourAgo, hourAgo);
  await fsp.utimes(oldPack, hourAgo, hourAgo);

  const modToken = await mods.remove(root, 'aged.jar');
  const packToken = await packs.remove(root, 'resourcepack', 'aged.zip');

  const res = await cleanup.clean(root, { minecraft: '26.3', fabricLoader: '0.20.1' }, null);
  assert.equal(res.freedBytes, 0);

  // Undo still succeeds after cleanup runs inside the Undo window
  await mods.restore(root, modToken);
  await packs.restore(root, 'resourcepack', packToken);
  assert.equal(fs.existsSync(oldMod), true);
  assert.equal(fs.existsSync(oldPack), true);
});
