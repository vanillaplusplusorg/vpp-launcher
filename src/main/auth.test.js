'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { authlibUrl, uploadSkin } = require('./auth');

test('authlib-injector is only fetched from known https hosts', () => {
  assert.equal(authlibUrl('https://authlib-injector.yushi.moe/artifact/1.jar'), true);
  assert.equal(authlibUrl('https://evil.example/1.jar'), false);
  assert.equal(authlibUrl('http://authlib-injector.yushi.moe/1.jar'), false);
});

test('uploadSkin rejects oversized files before reading and persists refreshed tokens on upload failure', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpp-auth-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  const big = path.join(root, 'big.png');
  await fsp.writeFile(big, Buffer.alloc(600 * 1024, 1));
  const account = {
    id: 'ely:123',
    type: 'ely',
    name: 'Tester',
    uuid: '11111111-2222-3333-4444-555555555555',
    accessToken: 'old-token',
    clientToken: 'client-1',
    expiresAt: Date.now() - 60000,
    skinUrl: 'https://skinsystem.ely.by/skins/Tester.png',
  };
  await assert.rejects(() => uploadSkin(account, big, { inspect: () => 'classic' }), /слишком большой/);

  const valid = path.join(root, 'skin.png');
  await fsp.writeFile(valid, Buffer.from('png'));
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/auth/refresh')) {
      return Response.json({
        accessToken: 'new-token',
        clientToken: 'client-1',
        selectedProfile: { id: '11111111222233334444555555555555', name: 'Tester' },
      });
    }
    if (url === 'https://skinsystem.ely.by/api/skins') {
      return Response.json({ errorMessage: 'rate limited' }, { status: 429 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  const refreshed = [];
  await assert.rejects(
    () => uploadSkin(account, valid, { inspect: () => 'classic', onRefresh: acc => refreshed.push(acc) }),
    /подождать минуту/,
  );
  assert.equal(refreshed.length, 1);
  assert.equal(refreshed[0].accessToken, 'new-token');
});
