'use strict';

const os = require('os');
const fsp = require('fs/promises');
const path = require('path');
const { spawn, execFile } = require('child_process');
const mc = require('./minecraft');
const java = require('./java');
const client = require('./client');
const { Downloader } = require('./download');
const { offlineUuid } = require('./system');
const { exists, insideRoot } = require('./util');

const { ensureAuthlib } = require('./auth');

const LAUNCHER_NAME = 'vanilla-plus';

// Everything the game needs on disk, checked and fetched: Minecraft, its assets, Fabric, Java and Fabric API.
// Reports { stage, text, done, total } as it goes. An Ely.by account also needs authlib-injector.
async function prepare({ root, config, settings, account, signal, report }) {
  const stage = (stage, text, extra = {}) => report({ stage, text, ...extra });

  stage('meta', `Получаем Minecraft ${config.minecraft}`);
  const version = await mc.vanillaVersion(root, config.minecraft, signal);
  stage('meta', 'Получаем Fabric');
  const profile = await mc.fabricProfile(root, config.minecraft, config.fabricLoader, signal);

  const vanilla = mc.vanillaTasks(root, version);
  const fabric = mc.fabricTasks(root, profile);
  stage('meta', 'Получаем список ассетов');
  const assets = await mc.assetTasks(root, version, signal);

  let runtime = null;
  if (settings.javaMode === 'custom') {
    await java.checkCustomJava(settings.javaPath);
  } else {
    stage('meta', `Получаем Java ${version.javaVersion?.majorVersion || ''}`.trim());
    runtime = await java.runtimeTasks(root, version.javaVersion, signal);
  }

  const apiVersion = await client.builtinFabricApi(root, config);
  const fabricApi = apiVersion ? await client.fabricApiTask(root, apiVersion, signal) : null;
  let authlib = null;
  if (account?.type === 'ely') {
    stage('meta', 'Получаем authlib-injector');
    authlib = await ensureAuthlib(root, signal);
  }

  const all = [...vanilla, ...fabric, ...assets, ...(runtime ? runtime.tasks : [])];
  if (fabricApi) all.push(fabricApi);
  const downloader = new Downloader({
    concurrency: 10, signal, seeds: seedDirs(root),
    onProgress: p => stage('download', 'Загрузка', { done: p.done, total: p.total, files: p.files, count: p.count }),
  });
  const missing = await downloader.check(all, (n, total) => {
    if (n % 200 === 0 || n === total) stage('check', 'Проверка файлов', { done: n, total });
  });
  if (missing.length) await downloader.run(missing);
  if (runtime) {
    await java.createLinks(runtime.home, runtime.links);
    await java.markExecutable(runtime.executables);
  }
  if (fabricApi) await removeStale(path.dirname(fabricApi.file), [path.basename(fabricApi.file), path.basename(fabricApi.file) + '.sha1']);

  return {
    version, profile, vanilla, fabric, runtime, fabricApi, authlib,
    javaPath: runtime ? runtime.java : settings.javaPath,
    downloaded: missing.length,
  };
}

// Other launchers' folders on this machine, whose assets and libraries are the very same files
function seedDirs(root) {
  const home = os.homedir();
  const roots = [];
  if (process.platform === 'win32' && process.env.APPDATA) roots.push(process.env.APPDATA);
  else if (process.platform === 'darwin') roots.push(path.join(home, 'Library', 'Application Support'));
  else roots.push(path.join(home, '.local', 'share'), home);
  const names = ['.minecraft', 'PrismLauncher', 'PolyMC', 'MultiMC', '.tlauncher'];
  const bases = roots.flatMap(dir => names.map(n => path.join(dir, n)));
  const own = path.resolve(root);
  const list = env => (process.env[env] || '').split(path.delimiter).filter(Boolean);
  const assets = [...bases.map(b => path.join(b, 'assets')), ...list('VANILLA_SEED_ASSETS')];
  const libraries = [...bases.map(b => path.join(b, 'libraries')), ...list('VANILLA_SEED_LIBRARIES')];
  const notOwn = d => !insideRoot(own, d, { allowRoot: true });
  return { assets: assets.filter(notOwn), libraries: libraries.filter(notOwn) };
}

async function removeStale(dir, keep) {
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (/^fabric-api-.*\.jar(\.sha1)?$/.test(n) && !keep.includes(n)) await fsp.rm(path.join(dir, n), { force: true });
  }
}

function checkedJvmArgs(text) {
  text = String(text || '');
  if ((text.match(/"/g)?.length || 0) % 2 !== 0 || text.includes('\0')) {
    throw new Error('Проверьте кавычки и символы в аргументах Java');
  }
  const args = (text.match(/(?:[^\s"]+|"[^"]*")+/g) || []).map(arg => arg.replace(/"/g, ''));
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (/^--(?:add-opens|add-exports|add-reads|add-modules|limit-modules|enable-native-access)$/.test(arg)) {
      if (!args[i + 1] || /^[-@]/.test(args[i + 1])) {
        throw new Error('Недопустимый аргумент Java. Уберите файлы аргументов и параметры запуска стороннего кода.');
      }
      i++;
      continue;
    }
    if (!arg.startsWith('-')
      || /^-(?:javaagent|agentlib|agentpath|xbootclasspath|bootclasspath|xrun|xpatch|xx:(?:onerror|onoutofmemoryerror|flags)(?:=|$))/i.test(arg)
      || /^-D(?:fabric\.(?:addMods|gameJarPath)|java\.(?:system\.class\.loader|library\.path)|org\.lwjgl\.librarypath|jna\.(?:boot\.)?library\.path|javax\.net\.ssl\.trustStore)(?:=|$)/i.test(arg)
      || /^(?:-jar|-cp|-classpath|-p|-m|--)(?:=|$)/.test(arg)
      || /^--(?:class-path|module-path|upgrade-module-path|patch-module|module)(?:=|$)/.test(arg)) {
      throw new Error('Недопустимый аргумент Java. Уберите файлы аргументов и параметры запуска стороннего кода.');
    }
  }
  return args;
}

function buildCommand({ root, prepared, settings, account, server }) {
  const { version, profile, vanilla, fabric } = prepared;
  const gameDir = root;
  const nativesDir = path.join(root, 'versions', version.id, 'natives');
  const cp = mc.classpath(root, version, vanilla, fabric);
  const features = {
    has_custom_resolution: !settings.fullscreen,
    is_quick_play_multiplayer: !!server,
  };
  const vars = {
    auth_player_name: account.name,
    version_name: profile.id || version.id,
    game_directory: gameDir,
    assets_root: path.join(root, 'assets'),
    assets_index_name: version.assetIndex.id,
    auth_uuid: account.uuid.replace(/-/g, ''),
    auth_access_token: account.token || '0',
    clientid: '',
    auth_xuid: account.xuid || '',
    version_type: 'release',
    user_type: account.userType || 'legacy',
    resolution_width: settings.width || 1280,
    resolution_height: settings.height || 720,
    quickPlayMultiplayer: server || '',
    natives_directory: nativesDir,
    launcher_name: LAUNCHER_NAME,
    launcher_version: require('../../package.json').version,
    classpath: cp.join(path.delimiter),
    classpath_separator: path.delimiter,
    library_directory: path.join(root, 'libraries'),
  };

  const ramMb = Math.round((settings.ram || 4) * 1024);
  const extraMods = [prepared.fabricApi?.file].filter(Boolean);
  const jvm = [
    `-Xmx${ramMb}M`,
    `-Xms${Math.min(ramMb, 1024)}M`,
    ...checkedJvmArgs(settings.jvmArgs),
  ];
  if (account.ely && prepared.authlib) jvm.unshift(`-javaagent:${prepared.authlib}=https://authserver.ely.by`);
  if (extraMods.length) jvm.push(`-Dfabric.addMods=${extraMods.join(path.delimiter)}`);
  const logging = version.logging?.client;
  if (logging?.argument && logging.file) {
    jvm.push(logging.argument.replace('${path}', path.join(root, 'assets', 'log_configs', logging.file.id)));
  }
  jvm.push(...mc.expandArguments(version.arguments?.jvm, features, vars));
  jvm.push(...mc.expandArguments(profile.arguments?.jvm, features, vars));

  const game = [
    ...mc.expandArguments(version.arguments?.game, features, vars),
    ...mc.expandArguments(profile.arguments?.game, features, vars),
  ];
  if (settings.fullscreen) game.push('--fullscreen');

  return { java: prepared.javaPath, args: [...jvm, profile.mainClass || version.mainClass, ...game], cwd: gameDir, nativesDir };
}

async function start({ root, prepared, settings, account, server, detached, stdio, gpu }) {
  const command = buildCommand({ root, prepared, settings, account, server });
  await fsp.mkdir(command.nativesDir, { recursive: true });
  for (const sub of ['java', 'jna', 'lwjgl', 'netty']) await fsp.mkdir(path.join(command.nativesDir, sub), { recursive: true });
  if (!await exists(command.java)) throw new Error(`Java не найдена: ${command.java}`);
  const env = { ...process.env };
  // Hybrid laptops on Linux need the PRIME offload variables to reach the NVIDIA card.
  if (process.platform === 'linux' && settings.discreteGpu !== false && /nvidia/i.test(gpu || '')) {
    env.__NV_PRIME_RENDER_OFFLOAD = '1';
    env.__GLX_VENDOR_LIBRARY_NAME = 'nvidia';
  }
  const child = spawn(command.java, command.args, {
    cwd: command.cwd,
    detached: !!detached,
    windowsHide: false,
    env,
    stdio: stdio != null ? ['ignore', stdio, stdio] : detached ? 'ignore' : ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  if (detached) child.unref();
  return { child, command };
}

function accountFor(account) {
  if (!account || typeof account === 'string') {
    const name = account || 'Player';
    return { name, uuid: offlineUuid(name), token: '0', userType: 'legacy', xuid: '', ely: false };
  }
  if (account.type === 'microsoft' && account.accessToken) {
    return { name: account.name, uuid: account.uuid, token: account.accessToken, userType: 'msa', xuid: account.xuid || '', ely: false };
  }
  if (account.type === 'ely' && account.accessToken) {
    return { name: account.name, uuid: account.uuid, token: account.accessToken, userType: 'mojang', xuid: '', ely: true };
  }
  const name = account.name;
  return { name, uuid: account.uuid || offlineUuid(name), token: '0', userType: 'legacy', xuid: '', ely: false };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function matchGameProcess(entries, root, preferredPid = 0, platform = process.platform) {
  if (!root || !Array.isArray(entries)) return null;
  const ci = platform === 'win32' || platform === 'darwin';
  const norm = s => {
    const slash = String(s || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return ci ? slash.toLowerCase() : slash;
  };
  const target = norm((platform === 'win32' ? path.win32 : path.posix).resolve(root));
  if (!target) return null;
  const leftBoundary = ch => !ch || /[\s"'=;:]/.test(ch);
  const rightBoundary = ch => !ch || /[\s"'/;:]/.test(ch);
  const hasTarget = cmd => {
    for (let from = 0; ; ) {
      const idx = cmd.indexOf(target, from);
      if (idx < 0) return false;
      if (leftBoundary(cmd[idx - 1]) && rightBoundary(cmd[idx + target.length])) return true;
      from = idx + 1;
    }
  };
  const matches = [];
  for (const entry of entries) {
    const pid = Number(entry?.pid);
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
    const cmd = norm(entry?.cmd);
    if (!/\bjavaw?(?:\.exe)?\b/.test(cmd)) continue;
    if (!hasTarget(cmd)) continue;
    if (!/(?:--gamedir|net\.fabricmc|minecraft|\/versions\/|\/libraries\/)/.test(cmd)) continue;
    matches.push({ pid, cmd: String(entry.cmd || '') });
  }
  if (!matches.length) return null;
  if (preferredPid) {
    const exact = matches.find(m => m.pid === preferredPid);
    if (exact) return exact;
  }
  return matches[matches.length - 1];
}

function listJavaProcesses() {
  return new Promise(resolve => {
    if (process.platform === 'win32') {
      const script = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process -Filter \"Name='javaw.exe' OR Name='java.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }";
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 6000 }, (err, stdout) => {
        if (err) return resolve([]);
        const entries = [];
        for (const line of String(stdout || '').split(/\r?\n/)) {
          const tab = line.indexOf('\t');
          if (tab <= 0) continue;
          entries.push({ pid: Number(line.slice(0, tab).trim()), cmd: line.slice(tab + 1) });
        }
        resolve(entries);
      });
      return;
    }
    execFile('ps', ['-eo', 'pid=,args='], { timeout: 5000 }, (err, stdout) => {
      if (err) return resolve([]);
      const entries = [];
      for (const line of String(stdout || '').split(/\r?\n/)) {
        const m = /^\s*(\d+)\s+(.+)$/.exec(line);
        if (m) entries.push({ pid: Number(m[1]), cmd: m[2] });
      }
      resolve(entries);
    });
  });
}

async function findRunning(root, preferredPid = 0) {
  return matchGameProcess(await listJavaProcesses(), root, preferredPid);
}

module.exports = { prepare, start, buildCommand, accountFor, checkedJvmArgs, isPidAlive, matchGameProcess, findRunning };
