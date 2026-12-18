'use strict';

const fsp = require('fs/promises');
const path = require('path');
const { cachedJson, exists, insideRoot } = require('./util');

const RUNTIMES_URL = 'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';

function platform() {
  if (process.platform === 'win32') return process.arch === 'arm64' ? 'windows-arm64' : process.arch === 'ia32' ? 'windows-x86' : 'windows-x64';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  if (process.arch === 'arm64') return 'linux-arm64';
  if (process.arch === 'ia32') return 'linux-i386';
  return 'linux';
}

function runtimeHome(root, component) {
  return path.join(root, 'runtime', component, platform(), component);
}

function javaExecutable(home) {
  if (process.platform === 'win32') return path.join(home, 'bin', 'javaw.exe');
  if (process.platform === 'darwin') return path.join(home, 'jre.bundle', 'Contents', 'Home', 'bin', 'java');
  return path.join(home, 'bin', 'java');
}

// The same Java the official launcher gives the game: Mojang's own build, file by file
async function runtimeTasks(root, javaVersion, signal) {
  const component = javaVersion?.component || 'java-runtime-epsilon';
  const index = await cachedJson(RUNTIMES_URL, path.join(root, 'runtime', 'all.json'), { signal, preferCache: true });
  const entry = index[platform()]?.[component]?.[0];
  if (!entry) {
    throw new Error(platform() === 'linux-arm64'
      ? `Mojang не выпускает встроенную Java «${component}» для linux-arm64 — выберите системную Java в Настройках`
      : `Mojang не выпускает Java «${component}» для ${platform()}`);
  }
  const manifest = await cachedJson(entry.manifest.url, path.join(root, 'runtime', `${component}.${platform()}.json`),
    { sha1: entry.manifest.sha1, signal });
  const home = runtimeHome(root, component);
  const tasks = [];
  const executables = [];
  const links = [];
  for (const [rel, file] of Object.entries(manifest.files)) {
    const target = path.join(home, ...rel.split('/'));
    if (!insideRoot(home, target)) continue;
    if (file.type === 'link' && typeof file.target === 'string' && file.target) {
      links.push({ file: target, target: file.target });
      continue;
    }
    if (file.type !== 'file') continue;
    const raw = file.downloads?.raw;
    if (!raw) continue;
    tasks.push({ url: raw.url, sha1: raw.sha1, size: raw.size, file: target });
    if (file.executable) executables.push(target);
  }
  return { component, version: entry.version?.name, home, java: javaExecutable(home), tasks, executables, links };
}

async function createLinks(home, links) {
  if (process.platform === 'win32' || !links?.length) return;
  const base = path.resolve(home);
  for (const { file, target } of links) {
    const resolved = path.resolve(path.dirname(file), target);
    if (resolved !== base && !resolved.startsWith(base + path.sep)) continue;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.rm(file, { force: true }).catch(() => {});
    await fsp.symlink(target, file).catch(() => {});
  }
}

async function markExecutable(files) {
  if (process.platform === 'win32') return;
  await Promise.all(files.map(f => fsp.chmod(f, 0o755).catch(() => {})));
}

async function checkCustomJava(file) {
  if (!file) throw new Error('Не указан путь к Java');
  if (!await exists(file)) throw new Error(`Java не найдена: ${file}`);
  return file;
}

module.exports = { runtimeTasks, createLinks, markExecutable, checkCustomJava, platform };
