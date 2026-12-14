'use strict';
// Edição de fxmanifest preservando o estilo (aspas, indentação, vírgulas).
const { strip } = require('./luaScan');

const KEY = { client: 'client_scripts', server: 'server_scripts', shared: 'shared_scripts', files: 'files' };

function detectQuote(text) {
  const d = (text.match(/"[^"\n]*\.(lua|html|js|css|json)"/g) || []).length;
  const s = (text.match(/'[^'\n]*\.(lua|html|js|css|json)'/g) || []).length;
  return s > d ? "'" : '"';
}

// Devolve o novo texto do manifesto com `value` incluído na lista do lado.
// first = true coloca no começo da lista (usado para @vrp/lib/utils.lua).
function addEntry(text, side, value, first = false) {
  const key = KEY[side] || side;
  const single = key.replace(/s$/, '');
  const q = detectQuote(text);
  const { code, strings } = strip(text);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const re = new RegExp('(^|[\\s;])' + key + '\\s*\\(?\\s*\\{', 'm');
  const m = re.exec(code);
  if (m) {
    const open = m.index + m[0].length; // depois do {
    const close = code.indexOf('}', open);
    const inside = strings.filter((s) => s.start > open && s.start < close);
    if (inside.some((s) => s.value === value)) return text;
    const indentMatch = /\n([ \t]+)["'\[]/.exec(text.slice(open, close));
    const indent = indentMatch ? indentMatch[1] : '  ';
    const multiline = text.slice(open, close).includes('\n');
    if (!inside.length) {
      return text.slice(0, open) + eol + indent + q + value + q + ',' + eol + text.slice(close);
    }
    if (first) {
      const at = inside[0].start;
      return multiline
        ? text.slice(0, at) + q + value + q + ',' + eol + indent + text.slice(at)
        : text.slice(0, at) + q + value + q + ', ' + text.slice(at);
    }
    const last = inside[inside.length - 1];
    const after = code.slice(last.end, close);
    const comma = /^\s*,/.exec(after);
    if (multiline) {
      // insere no fim da linha da última entrada (preserva comentário no fim da linha)
      let lineEnd = text.indexOf('\n', last.end);
      if (lineEnd < 0 || lineEnd > close) lineEnd = close;
      if (text[lineEnd - 1] === '\r') lineEnd--;
      const sameLineCode = code.slice(last.end, lineEnd);
      const commaOnLine = /^\s*,/.test(sameLineCode);
      let out = text;
      let at = lineEnd;
      if (!commaOnLine) { out = out.slice(0, last.end) + ',' + out.slice(last.end); at++; }
      if (lineEnd === close) { // entrada na mesma linha do }
        return out.slice(0, at) + eol + indent + q + value + q + ',' + eol + out.slice(at);
      }
      return out.slice(0, at) + eol + indent + q + value + q + ',' + out.slice(at);
    }
    return text.slice(0, last.end) + ', ' + q + value + q + text.slice(last.end);
  }
  // forma de linha única: client_script 'x'  → acrescenta outra linha igual logo abaixo
  const sm = new RegExp('(^|\\n)([ \\t]*)' + single + '\\s+["\']', 'g');
  let lastSingle = null, mm;
  while ((mm = sm.exec(code))) lastSingle = mm;
  if (lastSingle) {
    const lineEnd = text.indexOf('\n', lastSingle.index + lastSingle[0].length);
    const at = lineEnd < 0 ? text.length : lineEnd;
    const line = eol + lastSingle[2] + single + ' ' + q + value + q;
    if (first) {
      const lineStart = lastSingle.index + lastSingle[1].length;
      return text.slice(0, lineStart) + lastSingle[2] + single + ' ' + q + value + q + eol + text.slice(lineStart);
    }
    return text.slice(0, at) + line + text.slice(at);
  }
  // sem lista: cria uma nova no fim
  const sep = text.endsWith('\n') ? '' : eol;
  return text + sep + eol + key + ' {' + eol + '  ' + q + value + q + ',' + eol + '}' + eol;
}

// Remove uma entrada (qualquer lista)
function hasEntry(text, value) {
  return strip(text).strings.some((s) => s.value === value);
}

module.exports = { addEntry, hasEntry, detectQuote };
