'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { applyOverrides, cleanChangelog, installDropped, installIndex, safeRel, status, sync } = require('./mrpack');
const mods = require('./mods');
const { openZip, readEntry } = require('./zip');
const zip = require('./fixtures/zip');

async function tempRoot() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-mrpack-'));
  await fsp.writeFile(path.join(root, 'keep.txt'), 'mine');
  return root;
}

test('overrides land in the game folder and client-overrides win', async () => {
  const root = await tempRoot();
  const pack = path.join(root, 'pack.mrpack');
  fs.writeFileSync(pack, zip([
    { name: 'overrides/options.txt', data: 'from-overrides' },
    { name: 'client-overrides/options.txt', data: 'from-client' },
  ]));
  const applied = await applyOverrides(pack, root);
  assert.deepEqual(applied, ['options.txt']);
  assert.equal(fs.readFileSync(path.join(root, 'options.txt'), 'utf8'), 'from-client');
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'mine');
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'mrpack-staging')), false);
  await fsp.rm(root, { recursive: true, force: true });
});

test('a later bad entry does not touch the game folder', async () => {
  const root = await tempRoot();
  const pack = path.join(root, 'pack.mrpack');
  fs.writeFileSync(pack, zip([
    { name: 'overrides/options.txt', data: 'from-overrides' },
    { name: 'overrides/config/bad.bin', data: 'nope', method: 9 },
  ]));
  await assert.rejects(() => applyOverrides(pack, root), /Не удалось прочитать файл сборки: config\/bad\.bin/);
  assert.equal(fs.existsSync(path.join(root, 'options.txt')), false);
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'mine');
  await fsp.rm(root, { recursive: true, force: true });
});

test('a jar that cannot be read is an error', async () => {
  const root = await tempRoot();
  const file = path.join(root, 'mods.zip');
  fs.writeFileSync(file, zip([{ name: 'Big.jar', data: 'nope', method: 9 }]));
  await assert.rejects(() => installDropped(root, file, '1.21'), /Не удалось прочитать файл сборки: Big\.jar/);
  assert.equal(fs.existsSync(path.join(root, 'mods')), false);
  await fsp.rm(root, { recursive: true, force: true });
});

test('a pack file at the instance root is installed', async () => {
  const root = await tempRoot();
  const pack = path.join(root, 'pack.mrpack');
  fs.writeFileSync(pack, zip([
    { name: 'overrides/command_history.txt', data: 'give @s apple\n' },
  ]));
  await applyOverrides(pack, root);
  assert.equal(fs.readFileSync(path.join(root, 'command_history.txt'), 'utf8'), 'give @s apple\n');
  await fsp.rm(root, { recursive: true, force: true });
});

test('a disabled pack mod is not downloaded again', async () => {
  const root = await tempRoot();
  const body = Buffer.from('mod-bytes');
  const sha1 = crypto.createHash('sha1').update(body).digest('hex');
  const index = {
    game: 'minecraft',
    files: [{
      path: 'mods/MidnightControls.jar',
      hashes: { sha1 },
      fileSize: body.length,
      downloads: ['https://cdn.modrinth.com/data/x/versions/y/MidnightControls.jar'],
      env: { client: 'required' },
    }],
  };
  const pack = path.join(root, 'pack.mrpack');
  fs.writeFileSync(pack, zip([{ name: 'modrinth.index.json', data: JSON.stringify(index) }]));
  const modsDir = path.join(root, 'mods');
  await fsp.mkdir(modsDir);
  await fsp.writeFile(path.join(modsDir, 'MidnightControls.jar.disabled'), body);
  const applied = await installIndex(root, pack);
  assert.equal(applied.missing.length, 0);
  assert.equal(fs.existsSync(path.join(modsDir, 'MidnightControls.jar')), false);
  assert.equal(fs.readFileSync(path.join(modsDir, 'MidnightControls.jar.disabled')).equals(body), true);
  await fsp.rm(root, { recursive: true, force: true });
});

test('an override cannot leave the game folder or replace launcher state', async () => {
  const root = await tempRoot();
  const pack = path.join(root, 'pack.mrpack');
  fs.writeFileSync(pack, zip([
    { name: 'overrides/../../outside.txt', data: 'no' },
    { name: 'overrides/launcher/pack.json', data: '{}' },
  ]));
  await assert.rejects(() => applyOverrides(pack, root), /Небезопасный путь/);
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'mine');
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'pack.json')), false);
  await fsp.rm(root, { recursive: true, force: true });
});

test('disable only incompatible unmanaged mods and preserve disabled copies', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'mods'), { recursive: true });
  const jar = (id, depends) => zip([{ name: 'fabric.mod.json', data: JSON.stringify({
    id, name: id, version: '1', ...(depends ? { depends: { minecraft: depends } } : {}),
  }) }]);
  const dir = path.join(root, 'mods');
  const stale = jar('stale', ['26.2']);
  const disabled = jar('stale', '>=26.2 <26.3');
  await fsp.writeFile(path.join(dir, 'stale.jar'), stale);
  await fsp.writeFile(path.join(dir, 'stale.jar.disabled'), disabled);
  await fsp.writeFile(path.join(dir, 'user-unknown.jar'), jar('unknown'));
  await fsp.writeFile(path.join(dir, 'unknown-range.jar'), jar('unknown-range', '<26.3 >=26.1-pre.1'));
  await fsp.writeFile(path.join(dir, 'not-a-mod.jar'), 'garbage');
  await fsp.writeFile(path.join(dir, 'kept.jar'), jar('kept', '>=26.3'));
  await fsp.writeFile(path.join(dir, 'indexed.jar'), jar('indexed', '~26.2'));
  await fsp.writeFile(path.join(dir, 'imported-copy.jar'), jar('override', '>=26.3'));
  const cache = path.join(root, 'launcher', 'mrpack');
  await fsp.mkdir(cache, { recursive: true });
  const newIndex = { game: 'minecraft', files: [{ path: 'mods/indexed.jar' }], dependencies: { minecraft: '26.3' } };
  const newPack = path.join(root, 'launcher', 'mrpack', 'newver.mrpack');
  await fsp.writeFile(newPack, zip([
    { name: 'modrinth.index.json', data: JSON.stringify(newIndex) },
    { name: 'overrides/mods/override.jar', data: jar('override', '~26.2') },
  ]));
  const applied = await installIndex(root, newPack, {});
  assert.deepEqual(applied.swept.sort(), ['imported-copy.jar', 'stale.jar']);
  assert.equal(fs.existsSync(path.join(dir, 'imported-copy.jar.disabled')), true);
  assert.deepEqual(await fsp.readFile(path.join(dir, 'stale.jar.disabled')), disabled);
  assert.deepEqual(await fsp.readFile(path.join(dir, 'stale (1).jar.disabled')), stale);
  assert.equal(fs.existsSync(path.join(dir, 'stale.jar')), false);
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'removed')), false);
  const listed = await mods.list(root, '26.3');
  assert.equal(listed.find(mod => mod.file === 'stale (1).jar')?.warn, 'не для 26.3');
  assert.equal(listed.find(mod => mod.file === 'unknown-range.jar')?.warn, null);
  for (const name of ['user-unknown.jar', 'unknown-range.jar', 'not-a-mod.jar', 'kept.jar', 'indexed.jar', 'override.jar']) {
    assert.equal(fs.existsSync(path.join(dir, name)), true, name);
  }
  await mods.setEnabled(root, 'stale (1).jar', true);
  assert.deepEqual(await fsp.readFile(path.join(dir, 'stale (1).jar')), stale);
});

test('Minecraft dependency checks reject only known, incompatible ranges', () => {
  for (const range of ['26.2', '>=26.2 <26.3', '~26.2', '26.2.x', ['26.2', '<26.2']]) {
    assert.equal(mods.minecraftIncompatible(range, '26.3'), true, String(range));
  }
  for (const range of ['>=26.2', '~26.3', '^26.2', '26.x', '* <27', ['26.2', '26.3'],
    '<26.3 >=26.1-pre.1', ['26.2', 'unknown'], '>=26.x', [], undefined]) {
    assert.equal(mods.minecraftIncompatible(range, '26.3'), false, String(range));
  }
  assert.equal(mods.minecraftIncompatible('26.3', '26.3.1'), true);
  assert.equal(mods.minecraftIncompatible('>26.3', '26.3.1'), false);
  for (const mc of ['26w14a', '26.3-pre.1']) assert.equal(mods.minecraftIncompatible('>=26.4', mc), false);
});

test('the removal sweep knows the previous mrpack index and disabled twins', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const oldHash = crypto.createHash('sha1').update('off').digest('hex');
  // The old pack's index; old launchers never recorded entries without sha1 in pack.json.
  const oldIndex = {
    game: 'minecraft',
    files: [
      { path: 'mods/oldmod.jar', downloads: ['https://cdn.modrinth.com/old.jar'] },
      { path: 'mods/twin.jar', hashes: { sha1: oldHash }, downloads: ['https://cdn.modrinth.com/twin.jar'] },
      { path: 'mods/replaced.jar', hashes: { sha1: oldHash }, downloads: ['https://cdn.modrinth.com/replaced.jar'] },
    ],
    dependencies: { minecraft: '26.2' },
  };
  const cache = path.join(root, 'launcher', 'mrpack');
  await fsp.mkdir(cache, { recursive: true });
  await fsp.writeFile(path.join(cache, 'oldver.mrpack'), zip([{ name: 'modrinth.index.json', data: JSON.stringify(oldIndex) }]));
  await fsp.mkdir(path.join(root, 'mods'), { recursive: true });
  await fsp.writeFile(path.join(root, 'mods', 'oldmod.jar'), 'stale');
  await fsp.writeFile(path.join(root, 'mods', 'twin.jar.disabled'), 'off');
  await fsp.writeFile(path.join(root, 'mods', 'replaced.jar.disabled'), 'player replacement');
  const newIndex = { game: 'minecraft', files: [], dependencies: { minecraft: '26.3' } };
  const newPack = path.join(root, 'launcher', 'mrpack', 'newver.mrpack');
  await fsp.writeFile(newPack, zip([{ name: 'modrinth.index.json', data: JSON.stringify(newIndex) }]));
  const previous = { versionId: 'oldver', files: [{ path: 'mods/twin.jar', sha1: oldHash }] };
  await installIndex(root, newPack, { previous });
  assert.equal(fs.existsSync(path.join(root, 'mods', 'oldmod.jar')), false);
  assert.equal(fs.existsSync(path.join(root, 'mods', 'twin.jar.disabled')), false);
  assert.equal(await fsp.readFile(path.join(root, 'mods', 'replaced.jar.disabled'), 'utf8'), 'player replacement');
});

test('a zip header cannot ask for a directory bigger than the file', async () => {
  const root = await tempRoot();
  const pack = path.join(root, 'fake.zip');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(64 * 1048576, 12);
  fs.writeFileSync(pack, end);
  await assert.rejects(() => openZip(pack), /не zip-архив/);
  await fsp.rm(root, { recursive: true, force: true });
});

test('inflate stops at the size written in the archive', async () => {
  const root = await tempRoot();
  const pack = path.join(root, 'bomb.zip');
  fs.writeFileSync(pack, zip([
    { name: 'overrides/options.txt', data: 'hello', uncompressed: 1 },
  ]));
  await assert.rejects(async () => readEntry(await openZip(pack), 'overrides/options.txt', 1024));
  await fsp.rm(root, { recursive: true, force: true });
});

test('protected paths cannot hide behind dot segments or Windows aliases', () => {
  for (const rel of ['../../outside', 'launcher/pack.json', '././launcher/pack.json',
    'config/../../runtime/java', 'launcher./pack.json', 'launcher /pack.json', 'NUL', 'config/CON.txt',
    'config\\..\\launcher\\pack.json', 'C:\\outside', '/outside', '', '.', './']) {
    assert.throws(() => safeRel(rel), /Небезопасный путь/, rel);
  }
  assert.equal(safeRel('././config/test.json'), 'config/test.json');
  assert.equal(safeRel('command_history.txt'), 'command_history.txt');
});

test('a valid ZIP finishes adding its jars before staging is removed', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const jar = zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id: 'example', name: 'Example', version: '1' }) }]);
  const archive = path.join(root, 'mods.zip');
  await fsp.writeFile(archive, zip([{ name: 'mods/example.jar', data: jar }]));
  const result = await installDropped(root, archive, '26.2');
  assert.equal(result.results[0].error, undefined);
  assert.deepEqual(await fsp.readFile(path.join(root, 'mods', 'example.jar')), jar);
  assert.equal(fs.existsSync(path.join(root, 'launcher', 'import-staging')), false);
});

test('CurseForge imports mirror metadata and file downloads while checking sha1', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const body = Buffer.from('dummy-mod-file');
  const sha1 = crypto.createHash('sha1').update(body).digest('hex');
  const archive = path.join(root, 'curse.zip');
  await fsp.writeFile(archive, zip([{ name: 'manifest.json', data: JSON.stringify({
    manifestType: 'minecraftModpack', name: 'Example', files: [{ projectID: 12345, fileID: 1234567 }],
  }) }]));
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    if (url === 'https://mod.mcimirror.top/curseforge/v1/mods/12345/files/1234567') {
      return Response.json({ data: { id: 1234567, fileName: 'example.jar', fileLength: body.length,
        downloadUrl: 'https://edge.forgecdn.net/files/1234/567/example.jar',
        hashes: [{ algo: 1, value: sha1 }] } });
    }
    assert.equal(url, 'https://mod.mcimirror.top/files/1234/567/example.jar');
    return new Response(body);
  });
  assert.equal((await installDropped(root, archive, '26.2')).downloaded, 1);
  assert.deepEqual(await fsp.readFile(path.join(root, 'mods', 'example.jar')), body);
  assert.equal(urls.length, 2);
});

test('unchanged packs preserve player configuration; a new pack applies its defaults', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const config = { minecraft: 'old', pack: { modrinthProject: 'example' } };
  const pack = zip([
    { name: 'modrinth.index.json', data: JSON.stringify({ game: 'minecraft', files: [], dependencies: { minecraft: '26.2' } }) },
    { name: 'overrides/options.txt', data: 'pack-defaults' },
    { name: 'overrides/config/player.json', data: '{}' },
    { name: 'overrides/resourcepacks/old.zip', data: 'obsolete-pack' },
  ]);
  const replacement = zip([
    { name: 'modrinth.index.json', data: JSON.stringify({ game: 'minecraft', files: [], dependencies: { minecraft: '26.3' } }) },
    { name: 'overrides/options.txt', data: 'new-pack-defaults' },
  ]);
  const cache = path.join(root, 'launcher', 'mrpack');
  await fsp.mkdir(cache, { recursive: true });
  await fsp.writeFile(path.join(cache, 'v1.mrpack'), pack);
  let id = 'v1';
  t.mock.method(globalThis, 'fetch', async () => {
    const body = id === 'v1' ? pack : replacement;
    return Response.json([{
      id, version_number: id, files: [{ filename: 'pack.mrpack', url: 'https://cdn.modrinth.com/example.mrpack',
        size: body.length, hashes: { sha1: crypto.createHash('sha1').update(body).digest('hex') } }],
    }]);
  });
  assert.equal((await sync(root, config)).config.minecraft, '26.2');
  await fsp.writeFile(path.join(root, 'options.txt'), 'player-choice');
  await fsp.writeFile(path.join(root, 'config', 'player.json'), '{"custom":true}');
  await sync(root, config);
  assert.equal(await fsp.readFile(path.join(root, 'options.txt'), 'utf8'), 'player-choice');
  id = 'v2';
  await fsp.writeFile(path.join(cache, 'v2.mrpack'), replacement);
  await sync(root, config);
  assert.equal(await fsp.readFile(path.join(root, 'options.txt'), 'utf8'), 'new-pack-defaults');
  assert.equal(await fsp.readFile(path.join(root, 'config', 'player.json'), 'utf8'), '{"custom":true}');
  assert.equal(fs.existsSync(path.join(root, 'resourcepacks', 'old.zip')), false);
});

test('offline launch uses only an installed pack with no interrupted update', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const config = { minecraft: '26.2', pack: { modrinthProject: 'example' } };
  const launcher = path.join(root, 'launcher');
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(sync(root, config), /Modrinth/);
  await fsp.mkdir(launcher);
  const local = { project: 'example', versionId: 'v1', files: [], dependencies: { minecraft: '26.3' } };
  const stateFile = path.join(launcher, 'pack.json');
  await fsp.writeFile(stateFile, JSON.stringify(local));
  const result = await sync(root, config);
  assert.equal(result.offline, true);
  assert.equal(result.config.minecraft, '26.3');
  assert.deepEqual(JSON.parse(await fsp.readFile(stateFile, 'utf8')), local);
  const cache = path.join(launcher, 'mrpack');
  await fsp.mkdir(cache);
  const invalidPack = zip([{ name: 'modrinth.index.json', data: JSON.stringify({ files: [] }) },
    { name: 'overrides/options.txt', data: 'bad entry', method: 9 }]);
  await fsp.writeFile(path.join(cache, 'v2.mrpack'), invalidPack);
  fetch.mock.mockImplementation(async () => Response.json([{
    id: 'v2', files: [{ filename: 'pack.mrpack', url: 'https://cdn.modrinth.com/pack.mrpack' }],
  }]));
  await assert.rejects(sync(root, config), /Не удалось прочитать файл сборки/);
  assert.equal(await fsp.readFile(path.join(launcher, 'pack.pending'), 'utf8'), 'v2');
  fetch.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  await assert.rejects(sync(root, config), /Modrinth/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(sync(root, config, { signal: controller.signal }), { name: 'AbortError' });
});

test('sync reuses verified file hashes and rechecks same-sized replacements', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const config = { pack: { modrinthProject: 'example' } };
  const checksum = body => crypto.createHash('sha1').update(body).digest('hex');
  const jar = Buffer.from('mod file');
  const url = 'https://cdn.modrinth.com/example.jar';
  const pack = zip([{ name: 'modrinth.index.json', data: JSON.stringify({
    files: [{ path: 'mods/example.jar', downloads: [url], hashes: { sha1: checksum(jar) }, fileSize: jar.length }],
  }) }]);
  const cache = path.join(root, 'launcher', 'mrpack');
  const dir = path.join(root, 'mods');
  const file = path.join(dir, 'example.jar');
  await fsp.mkdir(cache, { recursive: true });
  await fsp.mkdir(dir);
  await fsp.writeFile(path.join(cache, 'v1.mrpack'), pack);
  await fsp.writeFile(file, jar);
  t.mock.method(globalThis, 'fetch', async request => request === url ? new Response(jar) : Response.json([{
    id: 'v1', files: [{ filename: 'pack.mrpack', url: 'https://cdn.modrinth.com/pack.mrpack', hashes: { sha1: checksum(pack) } }],
  }]));
  const read = t.mock.method(fs, 'createReadStream');
  await sync(root, config);
  assert.equal(read.mock.callCount(), 2);
  await sync(root, config);
  assert.equal(read.mock.callCount(), 2);
  await fsp.writeFile(`${file}.new`, Buffer.from('bad file'));
  await fsp.rename(`${file}.new`, file);
  assert.equal((await sync(root, config)).downloaded, 1);
  assert.equal(read.mock.callCount(), 3);
  assert.deepEqual(await fsp.readFile(file), jar);
});

test('sync preserves user-downgraded pack mods across syncs and updates until Minecraft changes', async t => {
  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const config = { pack: { modrinthProject: 'example' } };
  const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');
  const makeJar = (id, version, mc = '26.3') => zip([{
    name: 'fabric.mod.json',
    data: JSON.stringify({ id, name: id, version, depends: { minecraft: mc } }),
  }]);

  const sodV1 = makeJar('sodium', '0.9.5', '26.3');
  const sodDown = makeJar('sodium', '0.9.5-beta.3', '26.3');
  const sodV2 = makeJar('sodium', '0.9.6', '26.3');
  const sodMc264 = makeJar('sodium', '0.10.0', '26.4');
  const otherV1 = makeJar('other', '1.0', '26.3');
  const otherV2 = makeJar('other', '2.0', '26.3');
  const extraOverrideV1 = makeJar('custom', '1.0', '26.3');
  const extraOverrideDown = makeJar('custom', '0.9', '26.3');
  const extraOverrideV2 = makeJar('custom', '2.0', '26.3');

  const sodUrl1 = 'https://cdn.modrinth.com/data/AANobbMI/versions/v1/sodium-0.9.5.jar';
  const sodUrl2 = 'https://cdn.modrinth.com/data/AANobbMI/versions/v2/sodium-0.9.6.jar';
  const sodUrl3 = 'https://github.com/example/releases/download/v3/sodium-0.10.0.jar';
  const otherUrl1 = 'https://cdn.modrinth.com/data/OTHERMOD/versions/v1/other-1.0.jar';
  const otherUrl2 = 'https://github.com/example/releases/download/v2/other-2.0.jar';

  const makePack = (mc, files, overrides = []) => zip([
    { name: 'modrinth.index.json', data: JSON.stringify({ game: 'minecraft', files, dependencies: { minecraft: mc } }) },
    ...overrides,
  ]);
  const packV1 = makePack('26.3', [
    { path: 'mods/sodium-0.9.5.jar', downloads: [sodUrl1], hashes: { sha1: sha1(sodV1) }, fileSize: sodV1.length },
    { path: 'mods/other-1.0.jar', downloads: [otherUrl1], hashes: { sha1: sha1(otherV1) }, fileSize: otherV1.length },
  ], [{ name: 'overrides/mods/custom-1.0.jar', data: extraOverrideV1 }]);
  const packV2 = makePack('26.3', [
    { path: 'mods/sodium-0.9.6.jar', downloads: [sodUrl2], hashes: { sha1: sha1(sodV2) }, fileSize: sodV2.length },
    { path: 'mods/other-2.0.jar', downloads: [otherUrl2], hashes: { sha1: sha1(otherV2) }, fileSize: otherV2.length },
  ], [{ name: 'overrides/mods/custom-2.0.jar', data: extraOverrideV2 }]);
  const packV3 = makePack('26.4', [
    { path: 'mods/sodium-0.10.0.jar', downloads: [sodUrl3], hashes: { sha1: sha1(sodMc264) }, fileSize: sodMc264.length },
  ]);

  const packs = { v1: packV1, v2: packV2, v3: packV3 };
  const payloads = {
    [sodUrl1]: sodV1,
    [sodUrl2]: sodV2,
    [sodUrl3]: sodMc264,
    [otherUrl1]: otherV1,
    [otherUrl2]: otherV2,
  };
  let active = 'v1';
  const fetched = [];
  t.mock.method(globalThis, 'fetch', async url => {
    fetched.push(url);
    if (payloads[url]) return new Response(payloads[url]);
    if (url.endsWith('.mrpack')) return new Response(packs[active]);
    const body = packs[active];
    return Response.json([{
      id: active, version_number: active,
      files: [{ filename: `${active}.mrpack`, url: `https://cdn.modrinth.com/${active}.mrpack`,
        size: body.length, hashes: { sha1: sha1(body) } }],
    }]);
  });

  // Initial pack install (v1).
  await sync(root, config);
  // Leave an old disabled duplicate of `other` (untouched by user) to verify normal updates still proceed.
  await fsp.writeFile(path.join(root, 'mods', 'other-old.jar.disabled'), makeJar('other', '0.5', '26.3'));

  // User downgrades Sodium and custom override mod.
  const downSrc = path.join(root, 'sodium-0.9.5-beta.3.jar');
  const customDownSrc = path.join(root, 'custom-0.9.jar');
  await fsp.writeFile(downSrc, sodDown);
  await fsp.writeFile(customDownSrc, extraOverrideDown);
  await mods.add(root, '26.3', [downSrc, customDownSrc]);

  // Same pack version sync must not re-download Sodium or duplicate it.
  fetched.length = 0;
  const resSame = await sync(root, config);
  assert.equal(resSame.downloaded, 0);
  assert.equal(fetched.includes(sodUrl1), false);
  let listed = await mods.list(root, '26.3');
  assert.deepEqual(listed.filter(m => m.id === 'sodium').map(m => m.version), ['0.9.5-beta.3']);
  assert.deepEqual(listed.filter(m => m.id === 'custom').map(m => m.version), ['0.9']);

  // Pack update v1 -> v2 on same MC 26.3 preserves downgraded Sodium & custom, while updating untouched `other`.
  active = 'v2';
  fetched.length = 0;
  const resV2 = await sync(root, config);
  assert.equal(fetched.includes(sodUrl2), false);
  assert.equal(resV2.swept.includes('sodium-0.9.5-beta.3.jar'), false);
  listed = await mods.list(root, '26.3');
  assert.deepEqual(listed.filter(m => m.id === 'sodium').map(m => ({ v: m.version, on: m.enabled })), [{ v: '0.9.5-beta.3', on: true }]);
  assert.deepEqual(listed.filter(m => m.id === 'custom').map(m => ({ v: m.version, on: m.enabled })), [{ v: '0.9', on: true }]);
  assert.equal(listed.find(m => m.id === 'other' && m.enabled)?.version, '2.0');

  // Legacy pack.json without modId/projectId still preserves downgraded Sodium via staging and records modId.
  const statePath = path.join(root, 'launcher', 'pack.json');
  const legacyState = JSON.parse(await fsp.readFile(statePath, 'utf8'));
  legacyState.files = legacyState.files.map(({ path: p, sha1: s }) => ({ path: p, sha1: s }));
  await fsp.writeFile(statePath, JSON.stringify(legacyState));
  const resLegacy = await sync(root, config);
  assert.equal(resLegacy.downloaded, 0);
  listed = await mods.list(root, '26.3');
  assert.deepEqual(listed.filter(m => m.id === 'sodium').map(m => m.version), ['0.9.5-beta.3']);
  const upgradedState = JSON.parse(await fsp.readFile(statePath, 'utf8'));
  assert.equal(upgradedState.files.find(f => f.path === 'mods/sodium-0.9.6.jar')?.modId, 'sodium');

  // Pack update to MC 26.4 installs compatible Sodium and cleanly disables the incompatible 26.3 downgrade.
  active = 'v3';
  const resV3 = await sync(root, config);
  assert.equal(resV3.downloaded, 1);
  assert.equal(resV3.swept.includes('sodium-0.9.5-beta.3.jar'), true);
  listed = await mods.list(root, '26.4');
  assert.equal(listed.find(m => m.id === 'sodium' && m.enabled)?.version, '0.10.0');
  assert.equal(listed.find(m => m.id === 'sodium' && !m.enabled)?.version, '0.9.5-beta.3');
});

test('safeRel allows filenames with double dots and installIndex falls back across mirror URLs', async t => {
  assert.equal(safeRel('mods/mod..v2.jar'), 'mods/mod..v2.jar');
  assert.equal(safeRel('resourcepacks/pack...zip'), 'resourcepacks/pack...zip');
  assert.throws(() => safeRel('mods/../evil.jar'), /Небезопасный путь/);

  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const jar = Buffer.from('mirror-ok');
  const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
  const pack = path.join(root, 'mirrors.mrpack');
  fs.writeFileSync(pack, zip([{
    name: 'modrinth.index.json',
    data: JSON.stringify({
      game: 'minecraft',
      files: [{
        path: 'mods/mirror.jar',
        hashes: { sha1 },
        fileSize: jar.length,
        downloads: ['https://cdn.modrinth.com/broken.jar', 'https://github.com/org/repo/releases/download/v1/ok.jar'],
      }],
    }),
  }]));
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('broken.jar')) return new Response(null, { status: 404 });
    return new Response(jar);
  });
  const res = await installIndex(root, pack);
  assert.equal(res.missing.length, 1);
  assert.deepEqual(await fsp.readFile(path.join(root, 'mods', 'mirror.jar')), jar);
});

test('status and sync expose cleaned changelog and mark versionChanged on pack upgrades', async t => {
  assert.equal(
    cleanChangelog('## Что нового\r\n- **fabric_api** 0.9 -> 0.10 (<26.4 & >=26.3) [site](https://example.com)\r\n* _Исправлены_ баги\r\n\r\n\r\n> Цитата\r\n![img](x)'),
    'Что нового\n• fabric_api 0.9 -> 0.10 (<26.4 & >=26.3) site\n• Исправлены баги\n\nЦитата',
  );

  const root = await tempRoot();
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const config = { minecraft: '26.3', pack: { modrinthProject: 'example' } };
  const makePack = () => zip([{ name: 'modrinth.index.json', data: JSON.stringify({ game: 'minecraft', files: [], dependencies: { minecraft: '26.3' } }) }]);
  const pack1 = makePack();
  const pack2 = makePack();
  const cache = path.join(root, 'launcher', 'mrpack');
  await fsp.mkdir(cache, { recursive: true });
  await fsp.writeFile(path.join(cache, 'ver1.mrpack'), pack1);

  let active = {
    id: 'ver1',
    version_number: '1.0',
    changelog: '### Релиз 1.0\n- Первый запуск',
    date_published: '2026-12-01T10:00:00Z',
    body: pack1,
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json([{
    id: active.id,
    version_number: active.version_number,
    changelog: active.changelog,
    date_published: active.date_published,
    files: [{
      filename: 'pack.mrpack',
      url: 'https://cdn.modrinth.com/pack.mrpack',
      size: active.body.length,
      hashes: { sha1: crypto.createHash('sha1').update(active.body).digest('hex') },
    }],
  }]));

  const st1 = await status(root, config);
  assert.equal(st1.remote.changelog, 'Релиз 1.0\n• Первый запуск');
  assert.equal(st1.local, null);

  const s1 = await sync(root, config);
  assert.equal(s1.versionChanged, false);
  assert.equal(s1.changelog, 'Релиз 1.0\n• Первый запуск');

  active = {
    id: 'ver2',
    version_number: '1.1',
    changelog: '## Обновление 1.1\n- Новые моды',
    date_published: '2026-12-10T10:00:00Z',
    body: pack2,
  };
  const st2 = await status(root, config);
  assert.equal(st2.upToDate, false);
  assert.equal(st2.local.changelog, 'Релиз 1.0\n• Первый запуск');
  assert.equal(st2.remote.changelog, 'Обновление 1.1\n• Новые моды');

  await fsp.writeFile(path.join(cache, 'ver2.mrpack'), pack2);
  const s2 = await sync(root, config);
  assert.equal(s2.versionChanged, true);
  assert.equal(s2.changelog, 'Обновление 1.1\n• Новые моды');
});
