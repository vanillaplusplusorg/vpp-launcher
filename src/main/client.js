'use strict';

const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { fetchText } = require('./util');
const { FABRIC_MAVEN } = require('./minecraft');
const mods = require('./mods');

async function builtinFabricApi(root, config) {
  const { minecraft, fabricApi } = config;
  const version = typeof fabricApi === 'string'
    ? (fabricApi.endsWith(`+${minecraft}`) ? fabricApi : '')
    : fabricApi?.[minecraft];
  if (!version) return null;
  const installed = await mods.list(root, minecraft);
  if (installed.some(mod => mod.enabled && mod.id === 'fabric-api')) return null;
  return version;
}

function fabricApiPath(root, version) {
  return path.join(root, 'launcher', `fabric-api-${version}.jar`);
}

async function fabricApiTask(root, version, signal) {
  const rel = `net/fabricmc/fabric-api/fabric-api/${version}/fabric-api-${version}.jar`;
  const file = fabricApiPath(root, version);
  const checksumFile = file + '.sha1';
  let sha1 = null;
  try {
    const raw = (await fsp.readFile(checksumFile, 'utf8')).trim().toLowerCase();
    if (/^[0-9a-f]{40}$/.test(raw)) sha1 = raw;
  } catch { /* missing */ }
  if (!sha1) {
    const raw = (await fetchText(`${FABRIC_MAVEN}/${rel}.sha1`, { signal })).trim().toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(raw)) throw new Error('Некорректная контрольная сумма Fabric API');
    sha1 = raw;
    await fsp.mkdir(path.dirname(checksumFile), { recursive: true });
    const tmp = `${checksumFile}.${crypto.randomUUID()}.tmp`;
    try {
      await fsp.writeFile(tmp, sha1, 'utf8');
      await fsp.rename(tmp, checksumFile);
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }
  return { url: `${FABRIC_MAVEN}/${rel}`, sha1, file, deep: true };
}

module.exports = { builtinFabricApi, fabricApiPath, fabricApiTask };
