'use strict';

const MAX_LOG_BYTES = 700 * 1024;

function formatEvent(attrs, body) {
  const level = (attrs.match(/\blevel="([^"]+)"/i) || [])[1] || 'INFO';
  const logger = (attrs.match(/\blogger="([^"]+)"/i) || [])[1] || '';
  const stamp = (attrs.match(/\btimestamp="(\d+)"/i) || [])[1];
  const time = stamp
    ? new Date(+stamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    : '';
  const head = time ? `[${time}] [${logger || 'main'}/${level}]` : `[${logger || 'main'}/${level}]`;
  const msg = body.match(/<log4j:Message><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Message>/);
  const thr = body.match(/<log4j:Throwable><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Throwable>/);
  const out = [];
  if (msg) for (const line of msg[1].split('\n')) out.push(`${head}: ${line}`);
  if (thr) for (const line of thr[1].split('\n')) out.push(line);
  return out;
}

function cleanFragment(chunk, lines) {
  if (!chunk) return;
  const looseRe = /<log4j:(?:Message|Throwable)><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:(?:Message|Throwable)>/g;
  const pushPlain = seg => {
    const cleaned = seg.replace(/<\/?log4j:[^>]*>/g, '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    if (cleaned) lines.push(...cleaned.split('\n'));
  };
  let cursor = 0;
  let m;
  while ((m = looseRe.exec(chunk))) {
    pushPlain(chunk.slice(cursor, m.index));
    lines.push(...m[1].split('\n'));
    cursor = m.index + m[0].length;
  }
  pushPlain(chunk.slice(cursor));
}

function flattenLog4j(text) {
  if (!text.includes('<log4j:')) return text;
  const lines = [];
  const eventRe = /<log4j:Event\b([^>]*)>([\s\S]*?)<\/log4j:Event>/g;
  let cursor = 0;
  let m;
  while ((m = eventRe.exec(text))) {
    cleanFragment(text.slice(cursor, m.index), lines);
    lines.push(...formatEvent(m[1] || '', m[2] || ''));
    cursor = m.index + m[0].length;
  }
  cleanFragment(text.slice(cursor), lines);
  return lines.join('\n');
}

function takeLogLines(state, id, text) {
  state.pending = (state.pending + text).slice(-MAX_LOG_BYTES);
  const buf = state.pending;
  if (id === 'output' && buf.includes('<log4j:')) {
    const end = buf.lastIndexOf('</log4j:Event>');
    if (end >= 0) {
      const cut = end + '</log4j:Event>'.length;
      state.pending = buf.slice(cut);
      const out = flattenLog4j(buf.slice(0, cut));
      return out ? out + '\n' : '';
    }
    const firstTag = buf.indexOf('<log4j:');
    if (firstTag > 0) {
      const nl = buf.lastIndexOf('\n', firstTag - 1);
      if (nl >= 0) {
        state.pending = buf.slice(nl + 1);
        return buf.slice(0, nl + 1);
      }
    }
    if (buf.length > 64 * 1024) {
      const nl = buf.lastIndexOf('\n');
      const chunk = nl >= 0 ? buf.slice(0, nl + 1) : buf;
      state.pending = nl >= 0 ? buf.slice(nl + 1) : '';
      const out = flattenLog4j(chunk);
      return out ? out + '\n' : '';
    }
    return '';
  }
  const nl = buf.lastIndexOf('\n');
  if (nl < 0) return '';
  state.pending = buf.slice(nl + 1);
  return buf.slice(0, nl + 1);
}

module.exports = { MAX_LOG_BYTES, flattenLog4j, takeLogLines };
