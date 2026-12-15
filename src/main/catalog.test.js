'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { modFilter, project, resolve, install, search, downloadUrlOk } = require('./catalog');
const mods = require('./mods');
const zip = require('./fixtures/zip');

test('mod categories map to both catalogs', () => {
  assert.equal(modFilter('mod', ''), null);
  assert.equal(modFilter('resourcepack', 'magic'), null);
  assert.deepEqual(modFilter('mod', 'magic'), { modrinth: 'magic', curse: 419 });
  assert.deepEqual(modFilter('mod', 'optimization'), { modrinth: 'optimization', curse: 6814 });
  assert.throws(() => modFilter('mod', 'nope'), /Неизвестная категория/);
});

test('CurseForge project details and selected files use the same mirror', async t => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    assert.ok(url.startsWith('https://mod.mcimirror.top/curseforge/v1/'));
    if (url.endsWith('/mods/12345')) return Response.json({ data: { id: 12345, name: 'Example' } });
    const file = { id: 1234567, fileName: 'example.jar', releaseType: 1,
      downloadUrl: 'https://edge.forgecdn.net/files/1234/567/example.jar',
      hashes: [{ algo: 1, value: 'a'.repeat(40) }], dependencies: [] };
    return Response.json({ data: url.includes('/files?') ? [file] : file });
  });
  const details = await project({ source: 'curseforge', kind: 'mod', projectId: '12345', mc: '26.2' });
  assert.equal(details.versions[0].id, '1234567');
  const file = await resolve('curseforge', 'mod', '12345', '26.2', '1234567');
  assert.equal(file.url, 'https://mod.mcimirror.top/files/1234/567/example.jar');
  assert.equal(file.sha1, 'a'.repeat(40));
  assert.equal(urls.length, 3);
});

test('installing a mod never overwrites an already-installed dependency version', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-catalog-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const makeJar = (id, name, version) => zip([{ name: 'fabric.mod.json', data: JSON.stringify({ id, name, version }) }]);
  const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');

  const sodiumOld = makeJar('sodium', 'Sodium', '0.9.5-beta.3');
  const sodiumNew = makeJar('sodium', 'Sodium', '0.9.5');
  const extraOld = makeJar('sodium-extra', 'Sodium Extra', '0.9.0-beta.2');
  const missingLib = makeJar('helper', 'Helper', '1.0.0');

  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    if (url.endsWith('/version/sod-old')) {
      return Response.json({
        id: 'sod-old', project_id: 'AANobbMI', version_type: 'beta',
        files: [{ primary: true, filename: 'sodium-0.9.5-beta.3.jar', url: 'https://cdn.modrinth.com/sodium-old.jar',
          size: sodiumOld.length, hashes: { sha1: sha1(sodiumOld) } }],
        dependencies: [],
      });
    }
    if (url.includes('/project/AANobbMI/version')) {
      return Response.json([{
        id: 'sod-new', project_id: 'AANobbMI', version_type: 'release',
        files: [{ primary: true, filename: 'sodium-0.9.5.jar', url: 'https://cdn.modrinth.com/sodium-new.jar',
          size: sodiumNew.length, hashes: { sha1: sha1(sodiumNew) } }],
        dependencies: [],
      }]);
    }
    if (url.endsWith('/version/extra-old')) {
      return Response.json({
        id: 'extra-old', project_id: 'PtjYWJkn', version_type: 'beta',
        files: [{ primary: true, filename: 'sodium-extra-0.9.0-beta.2.jar', url: 'https://cdn.modrinth.com/extra-old.jar',
          size: extraOld.length, hashes: { sha1: sha1(extraOld) } }],
        dependencies: [
          { dependency_type: 'required', project_id: 'AANobbMI' },
          { dependency_type: 'required', project_id: 'HelperLib' },
        ],
      });
    }
    if (url.includes('/project/HelperLib/version')) {
      return Response.json([{
        id: 'helper-1', project_id: 'HelperLib', version_type: 'release',
        files: [{ primary: true, filename: 'helper-1.0.0.jar', url: 'https://cdn.modrinth.com/helper.jar',
          size: missingLib.length, hashes: { sha1: sha1(missingLib) } }],
        dependencies: [],
      }]);
    }
    if (url === 'https://cdn.modrinth.com/sodium-old.jar') return new Response(sodiumOld);
    if (url === 'https://cdn.modrinth.com/sodium-new.jar') return new Response(sodiumNew);
    if (url === 'https://cdn.modrinth.com/extra-old.jar') return new Response(extraOld);
    if (url === 'https://cdn.modrinth.com/helper.jar') return new Response(missingLib);
    throw new Error(`Unexpected URL: ${url}`);
  });

  // Case 1: downgraded via catalog, then dependent mod installed -> Sodium is not re-fetched or overwritten.
  await install({ root, mc: '26.3', source: 'modrinth', kind: 'mod', projectId: 'AANobbMI', versionId: 'sod-old' });
  const installedNames = await install({ root, mc: '26.3', source: 'modrinth', kind: 'mod', projectId: 'PtjYWJkn', versionId: 'extra-old' });
  assert.deepEqual(installedNames, ['Sodium Extra', 'Helper']);
  assert.equal(urls.includes('https://cdn.modrinth.com/sodium-new.jar'), false);
  let list = await mods.list(root, '26.3');
  assert.equal(list.find(m => m.id === 'sodium')?.version, '0.9.5-beta.3');
  assert.equal(list.find(m => m.id === 'sodium-extra')?.version, '0.9.0-beta.2');
  assert.equal(list.find(m => m.id === 'helper')?.version, '1.0.0');

  // Case 2: Sodium installed outside catalog (no catalog.json) -> still preserved by Fabric mod id.
  await fsp.rm(path.join(root, 'launcher', 'catalog.json'), { force: true });
  const second = await install({ root, mc: '26.3', source: 'modrinth', kind: 'mod', projectId: 'PtjYWJkn', versionId: 'extra-old' });
  assert.deepEqual(second, ['Sodium Extra']);
  list = await mods.list(root, '26.3');
  assert.equal(list.find(m => m.id === 'sodium')?.version, '0.9.5-beta.3');
});

test('catalog validates download hosts, guards null CurseForge files, and reads installed map in search', async t => {
  assert.equal(downloadUrlOk('https://cdn.modrinth.com/data/x/y/a.jar'), true);
  assert.equal(downloadUrlOk('https://mod.mcimirror.top/files/1/2/a.jar'), true);
  assert.equal(downloadUrlOk('https://mediafilez.forgecdn.net/files/1/2/a.jar'), true);
  assert.equal(downloadUrlOk('http://cdn.modrinth.com/a.jar'), false);
  assert.equal(downloadUrlOk('https://user@cdn.modrinth.com/a.jar'), false);
  assert.equal(downloadUrlOk('https://cdn.modrinth.com:8443/a.jar'), false);
  assert.equal(downloadUrlOk('https://evil.example/a.jar'), false);

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-catalog-search-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.mkdir(path.join(root, 'mods'), { recursive: true });
  await fsp.mkdir(path.join(root, 'launcher'), { recursive: true });
  await fsp.writeFile(path.join(root, 'mods', 'sodium.jar'), 'jar');
  await fsp.writeFile(path.join(root, 'launcher', 'catalog.json'), JSON.stringify({ 'modrinth:AANobbMI': 'sodium.jar' }));

  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/mods/12345/files/999')) return Response.json({ data: null });
    return Response.json({
      total_hits: 2,
      hits: [
        { project_id: 'AANobbMI', title: 'Sodium', author: 'jellysquid3', description: 'Fast', downloads: 100 },
        { project_id: 'OtherMod', title: 'Other', author: 'dev', description: 'Other', downloads: 10 },
      ],
    });
  });

  await assert.rejects(() => resolve('curseforge', 'mod', '12345', '26.3', '999'), /нет подходящего файла/);
  const res = await search({ root, source: 'modrinth', kind: 'mod', query: 'sod', mc: '26.3', offset: 0 });
  assert.deepEqual(res.hits.map(h => [h.id, h.installed]), [['AANobbMI', true], ['OtherMod', false]]);
});
