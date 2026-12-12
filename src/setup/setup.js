(() => {
  'use strict';

  const api = window.setup;
  const $ = s => document.querySelector(s);

  let installedExe = '';
  let busy = false;

  async function boot() {
    const info = await api.info();
    $('#titleVer').textContent = `Vanilla++ ${info.version}`;
    $('#dir').value = info.defaultDir;
    $('#gameDir').value = info.defaultGameDir || '';
    if (info.sakura) $('#pano').src = info.sakura;
    api.onProgress(({ progress, text }) => {
      $('#progress').hidden = false;
      $('#fill').style.width = `${Math.round((progress || 0) * 100)}%`;
      if (text) $('#progText').textContent = text;
    });
  }

  $('#min').onclick = () => api.minimize();
  $('#close').onclick = () => { if (!busy) api.close(); };
  $('#cancel').onclick = () => {
    if (!busy) api.close();
  };

  $('#browse').onclick = async () => {
    const dir = await api.pick('install', $('#dir').value.trim());
    if (dir) $('#dir').value = dir;
  };

  $('#browseGame').onclick = async () => {
    const dir = await api.pick('game', $('#gameDir').value.trim());
    if (dir) $('#gameDir').value = dir;
  };

  $('#install').onclick = async () => {
    if (installedExe) {
      $('#install').disabled = true;
      $('#err').textContent = '';
      try {
        await api.launch();
      } catch (e) {
        $('#err').textContent = e.message;
        $('#install').disabled = false;
      }
      return;
    }
    if (busy) return;
    const dir = $('#dir').value.trim();
    if (!dir) {
      $('#err').textContent = 'Укажите папку установки';
      return;
    }
    const gameDir = $('#gameDir').value.trim();
    if (!gameDir) {
      $('#err').textContent = 'Укажите папку файлов игры';
      return;
    }
    busy = true;
    $('#err').textContent = '';
    $('#install').disabled = true;
    $('#browse').disabled = true;
    $('#dir').disabled = true;
    $('#browseGame').disabled = true;
    $('#gameDir').disabled = true;
    $('#cancel').disabled = true;
    $('#progress').hidden = false;
    $('#installLabel').textContent = 'Устанавливаем…';
    try {
      const result = await api.install({
        dir,
        gameDir,
        desktop: $('#desktop').checked,
        startMenu: $('#startMenu').checked,
      });
      installedExe = result.exe;
      busy = false;
      $('#fill').style.width = '100%';
      $('#progText').textContent = 'Установка завершена';
      $('#installLabel').textContent = 'Запустить';
      $('#install').disabled = false;
      const icon = $('#install use');
      if (icon) icon.setAttribute('href', '#i-check');
      $('#cancel').textContent = 'Закрыть';
      $('#cancel').disabled = false;
    } catch (e) {
      busy = false;
      $('#err').textContent = e.message;
      $('#install').disabled = false;
      $('#browse').disabled = false;
      $('#dir').disabled = false;
      $('#browseGame').disabled = false;
      $('#gameDir').disabled = false;
      $('#cancel').disabled = false;
      $('#installLabel').textContent = 'Установить';
      $('#progText').textContent = 'Не получилось';
    }
  };

  boot().catch(e => { $('#err').textContent = e.message; });
})();
