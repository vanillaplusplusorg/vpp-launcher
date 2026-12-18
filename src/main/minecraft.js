'use strict';

const path = require('path');
const { cachedJson, rulesAllow, mavenPath, mavenKey, insideRoot } = require('./util');

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const RESOURCES_URL = 'https://resources.download.minecraft.net';
const FABRIC_META = 'https://meta.fabricmc.net/v2';
const FABRIC_MAVEN = 'https://maven.fabricmc.net';

async function vanillaVersion(root, id, signal) {
  const manifest = await cachedJson(MANIFEST_URL, path.join(root, 'versions', 'version_manifest_v2.json'), { signal });
  const entry = manifest.versions.find(v => v.id === id);
  if (!entry) throw new Error(`Mojang не знает версию ${id}`);
  return cachedJson(entry.url, path.join(root, 'versions', id, `${id}.json`), { sha1: entry.sha1, signal });
}

async function fabricProfile(root, mc, loader, signal) {
  const id = `fabric-loader-${loader}-${mc}`;
  const url = `${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(loader)}/profile/json`;
  return cachedJson(url, path.join(root, 'versions', id, `${id}.json`), { signal, preferCache: true });
}

// The game's own files: the client jar, the libraries this machine needs and the log setup
function vanillaTasks(root, version) {
  const tasks = [];
  const client = version.downloads.client;
  tasks.push({
    url: client.url, sha1: client.sha1, size: client.size, deep: true,
    file: path.join(root, 'versions', version.id, `${version.id}.jar`),
  });
  const libsRoot = path.join(root, 'libraries');
  for (const lib of version.libraries) {
    if (!rulesAllow(lib.rules)) continue;
    const artifact = lib.downloads?.artifact;
    if (!artifact || typeof artifact.path !== 'string') continue;
    const libFile = path.join(libsRoot, ...artifact.path.split('/'));
    if (!insideRoot(libsRoot, libFile)) continue;
    tasks.push({
      url: artifact.url, sha1: artifact.sha1, size: artifact.size, deep: true,
      file: libFile, key: mavenKey(lib.name), library: true,
      seed: { kind: 'libraries', rel: artifact.path },
    });
  }
  const logging = version.logging?.client?.file;
  if (logging && typeof logging.id === 'string') {
    const logDir = path.join(root, 'assets', 'log_configs');
    const logFile = path.join(logDir, logging.id);
    if (insideRoot(logDir, logFile)) {
      tasks.push({
        url: logging.url, sha1: logging.sha1, size: logging.size,
        file: logFile,
      });
    }
  }
  return tasks;
}

async function assetTasks(root, version, signal) {
  const ref = version.assetIndex;
  const index = await cachedJson(ref.url, path.join(root, 'assets', 'indexes', `${ref.id}.json`), { sha1: ref.sha1, signal });
  const seen = new Set();
  const tasks = [];
  for (const object of Object.values(index.objects)) {
    if (seen.has(object.hash)) continue;
    seen.add(object.hash);
    const sub = object.hash.slice(0, 2);
    tasks.push({
      url: `${RESOURCES_URL}/${sub}/${object.hash}`, sha1: object.hash, size: object.size,
      file: path.join(root, 'assets', 'objects', sub, object.hash),
      seed: { kind: 'assets', rel: `objects/${sub}/${object.hash}` },
    });
  }
  return tasks;
}

function fabricTasks(root, profile) {
  const libsRoot = path.join(root, 'libraries');
  const out = [];
  for (const lib of profile.libraries) {
    const rel = mavenPath(lib.name);
    const file = path.join(libsRoot, ...rel.split('/'));
    if (!insideRoot(libsRoot, file)) continue;
    const base = (lib.url || `${FABRIC_MAVEN}/`).replace(/\/?$/, '/');
    out.push({
      url: base + rel, sha1: lib.sha1, size: lib.size, deep: !!lib.sha1,
      file, key: mavenKey(lib.name), library: true,
      seed: { kind: 'libraries', rel },
    });
  }
  return out;
}

// The vanilla libraries, with whatever Fabric brings of its own in place of the same artifact
function classpath(root, version, vanilla, fabric) {
  const fabricKeys = new Set(fabric.map(t => t.key));
  const entries = [];
  for (const t of fabric) entries.push(t.file);
  for (const t of vanilla) {
    if (t.library && !fabricKeys.has(t.key)) entries.push(t.file);
  }
  entries.push(path.join(root, 'versions', version.id, `${version.id}.jar`));
  return [...new Set(entries)];
}

function expandArguments(list, features, vars) {
  const out = [];
  for (const arg of list || []) {
    if (typeof arg === 'string') {
      out.push(arg);
    } else if (rulesAllow(arg.rules, features)) {
      out.push(...(Array.isArray(arg.value) ? arg.value : [arg.value]));
    }
  }
  return out.map(a => a.replace(/\$\{([a-zA-Z_]+)\}/g, (m, key) => (key in vars ? String(vars[key]) : m)));
}

module.exports = {
  vanillaVersion, fabricProfile, vanillaTasks, assetTasks, fabricTasks, classpath, expandArguments, FABRIC_MAVEN,
};
