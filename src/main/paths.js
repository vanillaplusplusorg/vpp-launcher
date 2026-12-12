'use strict';

const fs = require('fs');
const path = require('path');

function readInstallGameDir(installDir) {
  if (!installDir) return '';
  try {
    const raw = fs.readFileSync(path.join(installDir, 'install.json'), 'utf8');
    const data = JSON.parse(raw);
    const dir = typeof data?.gameDir === 'string' ? data.gameDir.trim() : '';
    if (!dir || /[\r\n\0]/.test(dir)) return '';
    return path.resolve(dir);
  } catch {
    return '';
  }
}

function detectInstallContext(installDir) {
  if (!installDir) {
    return { installGameDir: '', hasUninstaller: false, hasPortableMarker: false };
  }
  const hasUninstaller = fs.existsSync(path.join(installDir, 'Uninstall.cmd'))
    || fs.existsSync(path.join(installDir, 'Uninstall Vanilla++.cmd'));
  const hasPortableMarker = fs.existsSync(path.join(installDir, '.portable'))
    || fs.existsSync(path.join(installDir, 'portable.txt'));
  return {
    installGameDir: readInstallGameDir(installDir),
    hasUninstaller,
    hasPortableMarker,
  };
}

function resolveGameRoot({
  envGameDir = '',
  settingsGameDir = '',
  installGameDir = '',
  appDataDir,
  gameDirName = '.vanilla-plus',
  installDir = '',
  isPackaged = false,
  platform = process.platform,
  hasUninstaller = false,
  hasPortableMarker = false,
}) {
  const env = String(envGameDir || '').trim();
  if (env) return path.resolve(env);

  const saved = String(settingsGameDir || '').trim();
  if (saved) return path.resolve(saved);

  const installed = String(installGameDir || '').trim();
  if (installed) return path.resolve(installed);

  const folder = gameDirName || '.vanilla-plus';
  const portable = !!hasPortableMarker || (!!isPackaged && platform === 'win32' && !hasUninstaller);
  if (portable && installDir) return path.join(installDir, folder);

  return path.join(appDataDir, folder);
}

module.exports = { readInstallGameDir, detectInstallContext, resolveGameRoot };
