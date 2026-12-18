'use strict';

const net = require('net');
const dns = require('dns').promises;

function varint(value) {
  const bytes = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function readVarint(buf, offset) {
  let value = 0, shift = 0, pos = offset;
  while (pos < offset + 5) {
    if (pos >= buf.length) return null;
    const b = buf[pos++];
    if (shift === 28 && (b & 0xf0)) throw new Error('битый ответ');
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value: value >>> 0, size: pos - offset };
    shift += 7;
  }
  throw new Error('битый ответ');
}

function statusOf(body, offset) {
  const length = readVarint(body, offset);
  if (!length || offset + length.size + length.value !== body.length) throw new Error('битый ответ');
  const status = JSON.parse(body.toString('utf8', offset + length.size));
  if (!status || typeof status !== 'object' || Array.isArray(status)) throw new Error('битый ответ');
  return status;
}

function packet(id, ...parts) {
  const body = Buffer.concat([varint(id), ...parts]);
  return Buffer.concat([varint(body.length), body]);
}

function mcString(s) {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([varint(b.length), b]);
}

function parseAddress(address) {
  const text = String(address || '').trim();
  if (!text) throw new Error('Некорректный адрес сервера');
  if (text.startsWith('[')) {
    const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
    if (!m) throw new Error('Некорректный адрес сервера');
    return { host: m[1], port: m[2] != null ? +m[2] : null };
  }
  const firstColon = text.indexOf(':');
  const lastColon = text.lastIndexOf(':');
  if (firstColon !== lastColon) return { host: text, port: null };
  if (lastColon >= 0) {
    const host = text.slice(0, lastColon);
    const portText = text.slice(lastColon + 1);
    if (!host || !/^\d+$/.test(portText)) throw new Error('Некорректный адрес сервера');
    return { host, port: +portText };
  }
  return { host: text, port: null };
}

async function resolve(address, timeout = 5000) {
  const { host, port } = parseAddress(address);
  if (port !== null) return { host, port };
  try {
    let timer;
    const [srv] = await Promise.race([
      dns.resolveSrv(`_minecraft._tcp.${host}`),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeout); }),
    ]).finally(() => clearTimeout(timer));
    if (srv) return { host: srv.name, port: srv.port, shownHost: host };
  } catch { /* no SRV record: the plain address */ }
  return { host, port: 25565 };
}

function validAddress(address) {
  if (typeof address !== 'string') return false;
  const text = address.trim();
  if (!text || text.length > 255 || /[\s\0-\x1f]/.test(text) || text.startsWith('-')) return false;
  try {
    const { host, port } = parseAddress(text);
    if (!host || host.startsWith('-') || !/^[A-Za-z0-9.:-]+$/.test(host)) return false;
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) return false;
    return true;
  } catch {
    return false;
  }
}

function flatten(component, depth = 0) {
  if (component == null || depth > 32) return '';
  if (typeof component === 'string') return component;
  if (Array.isArray(component)) return component.map(c => flatten(c, depth + 1)).join('');
  if (typeof component !== 'object') return '';
  const extra = Array.isArray(component.extra)
    ? component.extra.map(c => flatten(c, depth + 1)).join('')
    : flatten(component.extra, depth + 1);
  return (typeof component.text === 'string' ? component.text : '') + extra;
}

function statusResult(status, latency) {
  return {
    latency,
    online: status.players?.online ?? null,
    max: status.players?.max ?? null,
    motd: flatten(status.description).replace(/§./g, '').trim(),
    version: status.version?.name || '',
    icon: iconOf(status),
  };
}

// Server list ping: what the multiplayer screen shows, players and latency
async function ping(address, timeout = 5000) {
  const started = Date.now();
  const target = await resolve(address, timeout);
  if (!Number.isInteger(target.port) || target.port < 1 || target.port > 65535) throw new Error('Некорректный порт');
  const left = Math.max(100, timeout - (Date.now() - started));
  return new Promise((resolvePing, reject) => {
    const socket = net.createConnection({ host: target.host, port: target.port });
    let buffer = Buffer.alloc(0), status = null, sentAt = 0, done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err); else resolvePing(value);
    };
    const timer = setTimeout(() => finish(new Error('нет ответа')), left);
    socket.on('error', e => finish(e));
    socket.on('connect', () => {
      const port = Buffer.alloc(2);
      port.writeUInt16BE(target.port);
      socket.write(packet(0x00, varint(-1), mcString(target.shownHost || target.host), port, varint(1)));
      socket.write(packet(0x00));
    });
    socket.on('data', chunk => {
      if (done) return;
      if (buffer.length + chunk.length > 1024 * 1024) return finish(new Error('битый ответ'));
      buffer = Buffer.concat([buffer, chunk]);
      try {
        while (true) {
          const len = readVarint(buffer, 0);
          if (!len) return;
          if (len.value < 1 || len.value > 1024 * 1024) return finish(new Error('битый ответ'));
          if (buffer.length < len.size + len.value) return;
          const body = buffer.subarray(len.size, len.size + len.value);
          buffer = buffer.subarray(len.size + len.value);
          const id = readVarint(body, 0);
          if (!id) return finish(new Error('битый ответ'));
          if (!status && id.value === 0x00) {
            status = statusOf(body, id.size);
            const payload = Buffer.alloc(8);
            payload.writeBigInt64BE(BigInt(Date.now()));
            sentAt = Date.now();
            socket.write(packet(0x01, payload));
          } else if (status && id.value === 0x01) {
            finish(null, statusResult(status, Date.now() - sentAt));
            return;
          }
        }
      } catch (e) {
        finish(e instanceof Error ? e : new Error('битый ответ'));
      }
    });
    socket.on('close', () => {
      try {
        if (status) finish(null, statusResult(status, null));
        else finish(new Error('соединение закрыто'));
      } catch (e) {
        finish(e instanceof Error ? e : new Error('битый ответ'));
      }
    });
  });
}

function iconOf(status) {
  const icon = status?.favicon;
  if (typeof icon !== 'string' || icon.length > 200000) return null;
  if (!icon.startsWith('data:image/') || /[\0-\x1f"<>]/.test(icon)) return null;
  return icon;
}

module.exports = { ping, parseAddress, validAddress, flatten, iconOf, readVarint, statusOf };
