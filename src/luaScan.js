'use strict';
// Analisador leve de Lua: sem dependências, tolerante a erro.
// - strip(): mesmo tamanho do texto, com comentários em branco e conteúdo de string trocado por espaço
// - strings: lista de literais { value, start, end } (start = posição da aspa de abertura)
// - functions: blocos `function ... end` com nome, parâmetros, corpo e contexto de chamada

function longBracketLevel(text, i) {
  // text[i] === '[' ; devolve nível (número de '=') ou -1
  let j = i + 1, lvl = 0;
  while (text[j] === '=') { lvl++; j++; }
  return text[j] === '[' ? lvl : -1;
}

function findLongClose(text, from, lvl) {
  const close = ']' + '='.repeat(lvl) + ']';
  const k = text.indexOf(close, from);
  return k < 0 ? text.length : k + close.length;
}

function blank(chars, a, b) {
  for (let k = a; k < b; k++) if (chars[k] !== '\n' && chars[k] !== '\r') chars[k] = ' ';
}

function strip(text) {
  const chars = text.split('');
  const strings = [];
  const comments = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      let end;
      if (text[i + 2] === '[' && longBracketLevel(text, i + 2) >= 0) {
        const lvl = longBracketLevel(text, i + 2);
        end = findLongClose(text, i + 4 + lvl, lvl);
      } else {
        end = text.indexOf('\n', i);
        if (end < 0) end = n;
      }
      comments.push({ start: i, end, value: text.slice(i, end) });
      blank(chars, i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') {
        if (text[j] === '\\') j++;
        j++;
      }
      const end = Math.min(j + 1, n);
      strings.push({ start: i, end, value: text.slice(i + 1, j), quote: c });
      blank(chars, i + 1, j);
      i = end;
      continue;
    }
    if (c === '[' && longBracketLevel(text, i) >= 0) {
      const lvl = longBracketLevel(text, i);
      const end = findLongClose(text, i + 2 + lvl, lvl);
      strings.push({ start: i, end, value: text.slice(i + 2 + lvl, end - 2 - lvl), quote: '[' });
      blank(chars, i + 2 + lvl, end - 2 - lvl);
      i = end;
      continue;
    }
    i++;
  }
  return { code: chars.join(''), strings, comments };
}

const WORD = /[A-Za-z_][A-Za-z0-9_]*/g;

// Percorre as palavras-chave e monta os blocos de função.
function scanBlocks(code) {
  const stack = []; // { kind, start, fn? }
  const functions = [];
  let pendingLoop = 0; // while/for aguardando o "do"
  WORD.lastIndex = 0;
  let m;
  while ((m = WORD.exec(code))) {
    const w = m[0];
    const prev = code[m.index - 1];
    if (prev === '.' || prev === ':') continue; // campo, não palavra-chave (ex.: t.end)
    switch (w) {
      case 'function': {
        const fn = { start: m.index };
        stack.push({ kind: 'function', start: m.index, fn });
        break;
      }
      case 'if': stack.push({ kind: 'if', start: m.index }); break;
      case 'while': case 'for': pendingLoop++; stack.push({ kind: w, start: m.index }); break;
      case 'do':
        if (pendingLoop > 0) pendingLoop--; else stack.push({ kind: 'do', start: m.index });
        break;
      case 'repeat': stack.push({ kind: 'repeat', start: m.index }); break;
      case 'end': case 'until': {
        const top = stack.pop();
        if (top && top.kind === 'function') {
          top.fn.end = m.index + w.length;
          top.fn.depth = stack.filter((s) => s.kind === 'function').length;
          functions.push(top.fn);
        }
        break;
      }
      default: break;
    }
  }
  // funções não fechadas (arquivo sendo digitado) vão até o fim
  for (const s of stack) if (s.kind === 'function') { s.fn.end = code.length; s.fn.depth = 0; s.fn.open = true; functions.push(s.fn); }
  functions.sort((a, b) => a.start - b.start);
  return functions;
}

const HEADER = /^function\s*([A-Za-z_][\w]*(?:[.:][A-Za-z_][\w]*)*)?\s*\(([^)]*)\)/;

function parseParams(s) {
  return s.split(',').map((p) => p.trim()).filter(Boolean);
}

// Analisa um arquivo Lua inteiro.
function analyze(text) {
  const { code, strings, comments } = strip(text);
  const functions = scanBlocks(code);
  const stringAt = new Map();
  for (const s of strings) stringAt.set(s.start, s);
  for (const fn of functions) {
    const head = HEADER.exec(code.slice(fn.start, fn.start + 400));
    fn.name = head && head[1] ? head[1] : null;
    fn.params = head ? parseParams(head[2]) : [];
    fn.bodyStart = head ? fn.start + head[0].length : fn.start + 8;
    fn.bodyEnd = Math.max(fn.bodyStart, fn.end - 3);
    // "local function x"
    const before = code.slice(Math.max(0, fn.start - 12), fn.start);
    fn.isLocal = /\blocal\s+$/.test(before);
    if (fn.name) {
      const dot = fn.name.search(/[.:][^.:]*$/);
      if (dot > 0) { fn.table = fn.name.slice(0, dot); fn.member = fn.name.slice(dot + 1); fn.method = fn.name[dot] === ':'; }
    } else {
      // função anônima: atribuição  X.y = function  |  X = function  |  argumento de chamada f("nome", function
      const back = code.slice(Math.max(0, fn.start - 300), fn.start);
      let a = /([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)\s*=\s*$/.exec(back);
      if (a) {
        fn.assigned = a[1];
        const dot = a[1].lastIndexOf('.');
        if (dot > 0) { fn.table = a[1].slice(0, dot); fn.member = a[1].slice(dot + 1); }
      }
      // texto original (com strings) para pegar o nome do evento/export/RPC
      const backOrig = text.slice(Math.max(0, fn.start - 300), fn.start);
      const c = /([A-Za-z_][\w]*(?:[.:][A-Za-z_][\w]*)*)\s*\(\s*(["'])([^"'\n]*)\2\s*,\s*$/.exec(backOrig);
      if (c) { fn.callee = c[1]; fn.callArg = c[3]; }
    }
  }
  return { text, code, strings, comments, functions, stringAt };
}

// Função mais interna que contém o offset
function enclosingFunction(functions, offset) {
  let best = null;
  for (const f of functions) {
    if (f.start <= offset && offset < f.end) {
      if (!best || f.start >= best.start) best = f;
    } else if (f.start > offset) break;
  }
  return best;
}

// Comentário (-- linhas) imediatamente acima de um offset
function docAbove(text, offset) {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const lines = text.slice(0, lineStart).split(/\r?\n/);
  lines.pop();
  const out = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim();
    if (!l.startsWith('--')) break;
    out.unshift(l.replace(/^---?\s?(@\w+)?/, (m, tag) => (tag ? tag + ' ' : '')).trim());
    if (out.length > 12) break;
  }
  return out.join('\n');
}

// Posição (linha, coluna) a partir do offset, com cache de quebras de linha
function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return {
    pos(offset) {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
      }
      return { line: lo, character: offset - starts[lo] };
    },
    offset(line, character) { return (starts[line] || 0) + character; },
  };
}

module.exports = { strip, analyze, scanBlocks, enclosingFunction, docAbove, lineIndex, parseParams };
