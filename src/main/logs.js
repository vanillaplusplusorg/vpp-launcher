'use strict';

const MAX_LOG_BYTES = 700 * 1024;

function flattenLog4j(text) {
  if (!text.includes('<log4j:')) return text;
  const lines = [];
  const eventRe = /<log4j:Event\b([^>]*)>([\s\S]*?)<\/log4j:Event>/g;
  let m;
  let matched = false;
  while ((m = eventRe.exec(text))) {
    matched = true;
    const attrs = m[1] || '';
    const body = m[2] || '';
    const level = (attrs.match(/\blevel="([^"]+)"/i) || [])[1] || 'INFO';
    const logger = (attrs.match(/\blogger="([^"]+)"/i) || [])[1] || '';
    const stamp = (attrs.match(/\btimestamp="(\d+)"/i) || [])[1];
    const time = stamp
      ? new Date(+stamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      : '';
    const head = time ? `[${time}] [${logger || 'main'}/${level}]` : `[${logger || 'main'}/${level}]`;
    const msg = body.match(/<log4j:Message><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Message>/);
    const thr = body.match(/<log4j:Throwable><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Throwable>/);
    if (msg) for (const line of msg[1].split('\n')) lines.push(`${head}: ${line}`);
    if (thr) for (const line of thr[1].split('\n')) lines.push(line);
  }
  let rest = text.replace(eventRe, '');
  if (!matched) {
    const loose = /<log4j:(?:Message|Throwable)><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:(?:Message|Throwable)>/g;
    while ((m = loose.exec(rest))) lines.push(...m[1].split('\n'));
    rest = rest.replace(loose, '').replace(/<\/?log4j:[^>]*>/g, '');
  }
  rest = rest.trim();
  if (rest) lines.push(...rest.split('\n'));
  return lines.join('\n');
}

function takeLogLines(state, id, text) {
  state.pending = (state.pending + text).slice(-MAX_LOG_BYTES);
  const buf = state.pending;
  if (id === 'output' && buf.includes('<log4j:')) {
    const end = buf.lastIndexOf('</log4j:Event>');
    if (end < 0) return '';
    const cut = end + '</log4j:Event>'.length;
    state.pending = buf.slice(cut);
    const out = flattenLog4j(buf.slice(0, cut));
    return out ? out + '\n' : '';
  }
  const nl = buf.lastIndexOf('\n');
  if (nl < 0) return '';
  state.pending = buf.slice(nl + 1);
  return buf.slice(0, nl + 1);
}

module.exports = { MAX_LOG_BYTES, flattenLog4j, takeLogLines };
