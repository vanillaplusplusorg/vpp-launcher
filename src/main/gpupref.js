'use strict';

const { execFile } = require('child_process');

// Windows keeps per-app GPU choices (the same ones from Settings > Display > Graphics)
// under HKCU, so a user-level write is enough. One value per Java path; nothing else is touched.
const KEY = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences';
const PREFERENCE = 'GpuPreference=2;';

function addArgs(exe) {
  return ['add', KEY, '/v', exe, '/t', 'REG_SZ', '/d', PREFERENCE, '/f'];
}

function deleteArgs(exe) {
  return ['delete', KEY, '/v', exe, '/f'];
}

function queryArgs() {
  return ['query', KEY];
}

// reg query prints one line per value: "<path>    REG_SZ    GpuPreference=2;".
// Only values written by this format belong to us.
function ourPaths(output) {
  const out = [];
  for (const line of String(output).split(/\r?\n/)) {
    const m = /^(.+?)\s+REG_SZ\s+GpuPreference=2;$/i.exec(line.trim());
    if (m) out.push(m[1].trim());
  }
  return out;
}

function queryWinRegistry() {
  return new Promise(resolve => {
    const script = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $p = Get-ItemProperty -Path 'Registry::${KEY}' -ErrorAction SilentlyContinue; if ($p) { $p.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' -and $_.Value -eq '${PREFERENCE}' } | ForEach-Object { $_.Name } }`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 6000 }, (err, stdout) => {
      if (err) return run(queryArgs()).then(out => resolve(ourPaths(out)));
      resolve(String(stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean));
    });
  });
}

function run(args) {
  return new Promise(resolve => {
    execFile('reg', args, { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      resolve(err ? '' : String(stdout || ''));
    });
  });
}

async function preferDiscrete(exe) {
  if (process.platform !== 'win32' || !exe) return;
  await run(addArgs(exe));
}

// Values for the bundled runtime and for the player's custom Java path; other
// programs' preferences are left completely alone. Registry value names are
// always Windows paths, so the separator is a literal backslash.
function normWinPath(p) {
  return String(p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

function ownedPaths(paths, rootPrefix, customJava) {
  const root = normWinPath(rootPrefix);
  const custom = normWinPath(customJava);
  return (paths || []).filter(p => {
    const norm = normWinPath(p);
    return (custom && norm === custom) || (root && norm.startsWith(root + '\\'));
  });
}

async function clearOwned(rootPrefix, customJava) {
  if (process.platform !== 'win32') return;
  const paths = ownedPaths(await queryWinRegistry(), rootPrefix, customJava);
  for (const p of paths) await run(deleteArgs(p));
}

module.exports = { addArgs, deleteArgs, queryArgs, ourPaths, ownedPaths, preferDiscrete, clearOwned };
