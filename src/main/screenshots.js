'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');

const isScreenshot = name => typeof name === 'string' && /^[^\\/:\x00-\x1f]+\.png$/i.test(name);

function directory(root) {
  const dir = path.join(root, 'screenshots');
  const entry = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!entry) return null;
  if (!entry.isDirectory()) throw new Error('Папка скриншотов недоступна');
  return dir;
}

async function list(root) {
  const dir = directory(root);
  if (!dir) return [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  return entries.filter(entry => entry.isFile() && isScreenshot(entry.name))
    .map(({ name }) => ({ name, url: pathToFileURL(path.join(dir, name)).href }))
    .sort((a, b) => b.name.localeCompare(a.name, 'ru', { numeric: true }));
}

function filePath(root, name) {
  if (!isScreenshot(name)) throw new Error('Некорректное имя скриншота');
  const dir = directory(root);
  const file = dir && path.join(dir, name);
  if (!file || !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Скриншот недоступен. Обновите список.');
  }
  return file;
}

module.exports = { list, filePath };
