'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { ctx, cfg, location, rangeOf, sideLabel, rel } = require('./ctx');
const { DIRECTIVES } = require('./manifest');
const API = require('./api');

const EVENT_FNS = /(RegisterNetEvent|RegisterServerEvent|AddEventHandler|TriggerServerEvent|TriggerLatentServerEvent|TriggerClientEvent|TriggerLatentClientEvent|TriggerEvent)\s*\(\s*$/;
const RPC_FNS = /(?::\s*Call|RegisterRPC)\s*\(\s*$/;
const NUI_FNS = /RegisterNUICallback\s*\(\s*$/;

function info(doc) { return ctx.index && ctx.index.get(doc.uri.fsPath); }

// ---------- o que há na posição ----------
function symbolAt(doc, position) {
  const line = doc.lineAt(position.line).text;
  const ch = position.character;
  // string na posição?
  const strRe = /(["'])((?:\\.|(?!\1).)*)\1/g;
  let m;
  while ((m = strRe.exec(line))) {
    if (ch > m.index && ch <= m.index + m[0].length - 1) {
      const before = line.slice(0, m.index);
      const range = new vscode.Range(position.line, m.index + 1, position.line, m.index + 1 + m[2].length);
      if (EVENT_FNS.test(before)) return { type: 'event', name: m[2], range, callee: EVENT_FNS.exec(before)[1] };
      if (RPC_FNS.test(before)) return { type: 'rpc', name: m[2], range };
      if (NUI_FNS.test(before)) return { type: 'nui', name: m[2], range };
      if (/exports\s*\[\s*$/.test(before)) return { type: 'resource', name: m[2], range };
      if (/module\s*\(\s*$/.test(before)) return { type: 'resource', name: m[2], range };
      if (/module\s*\(\s*["'][\w-]+["']\s*,\s*$/.test(before)) {
        const r = /module\s*\(\s*["']([\w-]+)["']/.exec(before);
        return { type: 'module', resource: r[1], name: m[2], range };
      }
      if (isManifest(doc)) return { type: 'file', name: m[2], range };
      return { type: 'string', name: m[2], range };
    }
  }
  const wr = doc.getWordRangeAtPosition(position, /[A-Za-z_][\w-]*/);
  if (!wr) return null;
  const word = doc.getText(wr);
  const before = line.slice(0, wr.start.character);
  let e = /exports\s*\.\s*([A-Za-z_][\w-]*)\s*[:.]\s*$/.exec(before) || /exports\s*\[\s*["']([\w-]+)["']\s*\]\s*[:.]\s*$/.exec(before);
  if (e) return { type: 'export', resource: e[1], name: word, range: wr };
  if (/exports\s*\.\s*$/.test(before)) return { type: 'resource', name: word, range: wr };
  const mm = /([A-Za-z_]\w*)\s*\.\s*_?$/.exec(before);
  if (mm) return { type: 'member', var: mm[1], name: word.replace(/^_/, ''), range: wr };
  if (isManifest(doc) && DIRECTIVES[word]) return { type: 'directive', name: word, range: wr };
  return { type: 'word', name: word, range: wr };
}

function isManifest(doc) { const b = path.basename(doc.uri.fsPath); return b === 'fxmanifest.lua' || b === '__resource.lua'; }

// funções de uma variável de interface
function memberDefs(doc, v, name) {
  const i = info(doc);
  if (!i) return null;
  const r = ctx.index.resolveVar(i, v);
  if (!r) return null;
  let fns = ctx.index.interfaceFunctions(r.kind, r.iface, r.targetSide);
  let defs = fns.get(name);
  if (!defs && !r.targetSide) {
    // arquivo shared/sem lado: tenta os dois lados
    for (const s of ['server', 'client']) { const d = ctx.index.interfaceFunctions(r.kind, r.iface, s).get(name); if (d) { defs = d; break; } }
  }
  return { r, fns, defs: defs || [] };
}

function paramsForCall(r, params) {
  // servidor chamando o cliente via Tunnel: o 1º argumento é o source
  if (r.kind === 'tunnel' && r.targetSide === 'client') return ['source', ...params];
  return params;
}

function fnMarkdown(def, r, v) {
  const md = new vscode.MarkdownString();
  const params = paramsForCall(r || { kind: def.kind }, def.params || []);
  const callee = v ? `${v}.${def.name}` : def.name;
  md.appendCodeblock(`${callee}(${params.join(', ')})${def.returns ? ' -> ' + def.returns : ''}`, 'lua');
  const how = r ? `${r.kind === 'tunnel' ? 'Tunnel' : 'Proxy'} **"${r.iface}"** → ${sideLabel(r.targetSide || def.side)}` : '';
  if (how) md.appendMarkdown(how + '\n\n');
  if (def.doc) md.appendMarkdown(def.doc.replace(/\n/g, '  \n') + '\n\n');
  if (r && r.kind === 'tunnel' && r.targetSide === 'server') md.appendMarkdown('⚠️ *Função de servidor exposta pelo Tunnel: qualquer cliente pode chamar com qualquer argumento.*\n\n');
  if (def.file) md.appendMarkdown(`$(file) \`${rel(def.file)}:${def.loc.line + 1}\``);
  else if (def.builtin) md.appendMarkdown('$(book) documentação embutida do vRPex');
  md.supportThemeIcons = true;
  return md;
}

// ---------- completar ----------
class Completion {
  provideCompletionItems(doc, position) {
    if (!ctx.index) return;
    const line = doc.lineAt(position.line).text.slice(0, position.character);
    const items = [];

    // manifesto
    if (isManifest(doc)) {
      const inStr = /(["'])([^"']*)$/.exec(line);
      if (inStr) return this.manifestFiles(doc, inStr[2], position);
      if (/^\s*[a-z_]*$/.test(line)) {
        for (const [k, d] of Object.entries(DIRECTIVES)) {
          const it = new vscode.CompletionItem(k, vscode.CompletionItemKind.Keyword);
          it.documentation = new vscode.MarkdownString(d);
          if (/_scripts$|^files$|^dependencies$/.test(k)) it.insertText = new vscode.SnippetString(`${k} {\n\t"$1",\n}`);
          else if (['fx_version', 'game', 'lua54', 'name', 'author', 'version', 'description', 'ui_page', 'dependency', 'client_script', 'server_script', 'shared_script', 'file', 'loadscreen', 'provide'].includes(k)) {
            const def = { fx_version: 'cerulean', game: 'gta5', lua54: 'yes', version: '1.0.0' }[k];
            it.insertText = new vscode.SnippetString(`${k} "\${1:${def || ''}}"`);
          }
          items.push(it);
        }
        return items;
      }
    }

    // string de evento / rpc / nui
    const s = /(["'])([^"']*)$/.exec(line);
    if (s) {
      const before = line.slice(0, s.index);
      const range = new vscode.Range(position.line, s.index + 1, position.line, position.character);
      if (EVENT_FNS.test(before)) return this.events(doc, EVENT_FNS.exec(before)[1], range);
      if (RPC_FNS.test(before)) return this.rpcs(range);
      if (NUI_FNS.test(before)) return this.nuis(doc, range);
      if (/exports\s*\[\s*$/.test(before) || /module\s*\(\s*$/.test(before)) return this.resources(range, /exports/.test(before));
      return;
    }

    // exports.res:Fn
    let m = /exports\s*(?:\.\s*([A-Za-z_][\w-]*)|\[\s*["']([\w-]+)["']\s*\])\s*([:.])\s*(\w*)$/.exec(line);
    if (m) return this.exportNames(m[1] || m[2], m[4], position);
    if (/exports\s*\.\s*(\w*)$/.test(line)) return this.resources(null, true);

    // var.fn
    m = /(^|[^\w.:])([A-Za-z_]\w*)\s*\.\s*(_?)(\w*)$/.exec(line);
    if (m) {
      const i = info(doc);
      if (!i) return;
      const r = ctx.index.resolveVar(i, m[2]);
      if (!r) return;
      const sides = r.targetSide ? [r.targetSide] : ['server', 'client'];
      const seen = new Set();
      const typedLen = m[4].length;
      const range = new vscode.Range(position.line, position.character - typedLen, position.line, position.character);
      const rest = doc.lineAt(position.line).text.slice(position.character);
      const hasParen = /^\s*\(/.test(rest);
      for (const side of sides) {
        for (const [name, defs] of ctx.index.interfaceFunctions(r.kind, r.iface, side)) {
          if (seen.has(name)) continue;
          seen.add(name);
          const d = defs[0];
          const params = paramsForCall({ ...r, targetSide: side }, d.params || []);
          const it = new vscode.CompletionItem({ label: name, detail: `(${params.join(', ')})`, description: `${r.kind} ${r.iface} · ${sideLabel(side)}` }, vscode.CompletionItemKind.Function);
          it.range = range;
          it.documentation = fnMarkdown(d, { ...r, targetSide: side }, m[2]);
          if (!hasParen) it.insertText = new vscode.SnippetString(`${name}(${params.map((p, k) => `\${${k + 1}:${p.replace(/[$}\\]/g, '')}}`).join(', ')})`);
          it.sortText = (d.builtin ? '1' : '0') + name;
          items.push(it);
        }
      }
      return items;
    }
    return;
  }

  events(doc, callee, range) {
    const g = ctx.index.agg();
    const i = info(doc);
    const mySide = i && i.side;
    // lado onde o evento deve TER handler
    const want = /TriggerServerEvent|TriggerLatentServerEvent/.test(callee) ? 'server'
      : /TriggerClientEvent|TriggerLatentClientEvent/.test(callee) ? 'client'
        : /TriggerEvent/.test(callee) ? mySide : null;
    const items = [];
    const add = (name, detail, doc2, prio) => {
      const it = new vscode.CompletionItem({ label: name, description: detail }, vscode.CompletionItemKind.Event);
      it.range = range;
      if (doc2) it.documentation = new vscode.MarkdownString(doc2);
      it.sortText = prio + name;
      items.push(it);
    };
    for (const [name, e] of g.events) {
      const hs = want ? e.handlers.filter((h) => h.side === want || h.side === 'shared') : e.handlers;
      const ts = e.triggers;
      if (want && !hs.length) continue;
      if (!want && !hs.length && !ts.length) continue;
      const res = [...new Set([...hs, ...ts].map((x) => x.resource))].slice(0, 3).join(', ');
      const docs = hs.slice(0, 4).map((h) => `- ${sideLabel(h.side)}: \`${rel(h.file)}:${h.loc.line + 1}\`${h.fn ? ` (${h.fn.params.join(', ')})` : ''}`).join('\n');
      add(name, res, docs, hs.length ? '0' : '1');
    }
    for (const [name, e] of Object.entries(API.EVENTS)) {
      if (g.events.has(name)) continue;
      if (want && e.side !== want && e.side !== 'both') continue;
      add(name, 'padrão', `${e.doc}\n\n\`(${e.params.join(', ')})\``, '2');
    }
    return items;
  }

  rpcs(range) {
    const items = [];
    for (const [name, r] of ctx.index.agg().rpc) {
      if (!r.defs.length) continue;
      const it = new vscode.CompletionItem({ label: name, description: r.defs[0].resource }, vscode.CompletionItemKind.Interface);
      it.range = range;
      it.documentation = new vscode.MarkdownString(`\`${rel(r.defs[0].file)}:${r.defs[0].loc.line + 1}\``);
      items.push(it);
    }
    return items;
  }

  nuis(doc, range) {
    const i = info(doc);
    const m = i && ctx.index.agg().nui.get(i.resource);
    if (!m) return;
    const items = [];
    for (const [name, n] of m) {
      if (n.defs.length) continue; // só os que o JS chama e ainda não têm callback
      const it = new vscode.CompletionItem({ label: name, description: 'chamado pela NUI, sem callback' }, vscode.CompletionItemKind.Event);
      it.range = range;
      items.push(it);
    }
    return items;
  }

  resources(range, onlyWithExports) {
    const g = ctx.index.agg();
    const items = [];
    for (const [name] of ctx.index.resources) {
      if (onlyWithExports && !g.exports.has(name)) continue;
      const it = new vscode.CompletionItem({ label: name, description: onlyWithExports ? `${g.exports.get(name).size} exports` : 'resource' }, vscode.CompletionItemKind.Module);
      if (range) it.range = range;
      items.push(it);
    }
    return items;
  }

  exportNames(resource, typed, position) {
    const m = ctx.index.agg().exports.get(resource);
    if (!m) return;
    const items = [];
    const range = new vscode.Range(position.line, position.character - typed.length, position.line, position.character);
    for (const [name, e] of m) {
      const it = new vscode.CompletionItem({ label: name, detail: `(${e.params.join(', ')})`, description: sideLabel(e.side) }, vscode.CompletionItemKind.Method);
      it.range = range;
      it.insertText = new vscode.SnippetString(`${name}(${e.params.map((p, k) => `\${${k + 1}:${p}}`).join(', ')})`);
      const md = new vscode.MarkdownString();
      md.appendCodeblock(`exports.${resource}:${name}(${e.params.join(', ')})`, 'lua');
      if (e.doc) md.appendMarkdown(e.doc + '\n\n');
      md.appendMarkdown(`\`${rel(e.file)}:${e.loc.line + 1}\``);
      it.documentation = md;
      items.push(it);
    }
    return items;
  }

  manifestFiles(doc, typed, position) {
    const res = ctx.index.resourceForPath(doc.uri.fsPath);
    if (!res) return;
    const items = [];
    const range = new vscode.Range(position.line, position.character - typed.length, position.line, position.character);
    const files = [];
    const walk = (dir, depth) => {
      if (depth > 6) return;
      let ents = [];
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f, depth + 1);
        else files.push(path.relative(res.dir, f).replace(/\\/g, '/'));
      }
    };
    walk(res.dir, 0);
    for (const f of files) {
      if (/^(fxmanifest|__resource)\.lua$/.test(f)) continue;
      const it = new vscode.CompletionItem(f, vscode.CompletionItemKind.File);
      it.range = range;
      items.push(it);
    }
    const core = cfg().get('coreResource', 'vrp');
    for (const extra of [`@${core}/lib/utils.lua`, '@oxmysql/lib/MySQL.lua', '@ox_lib/init.lua']) {
      const it = new vscode.CompletionItem(extra, vscode.CompletionItemKind.Reference);
      it.range = range;
      it.sortText = '0';
      items.push(it);
    }
    return items;
  }
}

// ---------- hover ----------
class Hover {
  provideHover(doc, position) {
    if (!ctx.index) return;
    const s = symbolAt(doc, position);
    if (!s) return;
    if (s.type === 'member') {
      const md = memberDefs(doc, s.var, s.name);
      if (!md || !md.defs.length) return;
      return new vscode.Hover(fnMarkdown(md.defs[0], md.r, s.var), s.range);
    }
    if (s.type === 'event') {
      const e = ctx.index.agg().events.get(s.name);
      const md = new vscode.MarkdownString();
      md.supportThemeIcons = true;
      md.appendMarkdown(`**Evento** \`${s.name}\`\n\n`);
      const b = API.EVENTS[s.name];
      if (b) md.appendMarkdown(`${b.doc} \`(${b.params.join(', ')})\`\n\n`);
      if (e) {
        for (const h of e.handlers.slice(0, 8)) md.appendMarkdown(`$(${h.net ? 'radio-tower' : 'symbol-event'}) ${h.net ? 'rede' : 'local'} · ${sideLabel(h.side)} · \`${rel(h.file)}:${h.loc.line + 1}\`${h.fn ? ` (${h.fn.params.join(', ')})` : ''}  \n`);
        md.appendMarkdown(`\n${e.handlers.length} handler(s), ${e.triggers.length} disparo(s)`);
        if (e.handlers.some((h) => h.net && h.side === 'server')) md.appendMarkdown('\n\n⚠️ *Evento de rede no servidor: qualquer cliente pode disparar. Valide tudo.*');
      } else if (!b) md.appendMarkdown('_Nenhum handler encontrado no workspace._');
      return new vscode.Hover(md, s.range);
    }
    if (s.type === 'export') {
      const m = ctx.index.agg().exports.get(s.resource);
      const e = m && m.get(s.name);
      if (!e) return;
      const md = new vscode.MarkdownString();
      md.appendCodeblock(`exports.${s.resource}:${s.name}(${e.params.join(', ')})`, 'lua');
      if (e.doc) md.appendMarkdown(e.doc + '\n\n');
      md.appendMarkdown(`${sideLabel(e.side)} · \`${rel(e.file)}:${e.loc.line + 1}\``);
      return new vscode.Hover(md, s.range);
    }
    if (s.type === 'rpc') {
      const r = ctx.index.agg().rpc.get(s.name);
      if (!r) return new vscode.Hover(new vscode.MarkdownString(`RPC \`${s.name}\`: _sem RegisterRPC no workspace_`), s.range);
      const md = new vscode.MarkdownString(`**RPC** \`${s.name}\` (rate limit no servidor)\n\n`);
      for (const d of r.defs) md.appendMarkdown(`- definido em \`${rel(d.file)}:${d.loc.line + 1}\`\n`);
      md.appendMarkdown(`\n${r.calls.length} chamada(s)`);
      return new vscode.Hover(md, s.range);
    }
    if (s.type === 'directive') return new vscode.Hover(new vscode.MarkdownString(`**${s.name}** — ${DIRECTIVES[s.name]}`), s.range);
    if (s.type === 'resource') {
      const res = ctx.index.resources.get(s.name);
      if (!res) return;
      const m = res.manifest;
      return new vscode.Hover(new vscode.MarkdownString(`**Resource** \`${s.name}\`\n\n${m.scalars.description || ''}\n\nfx_version \`${m.fxVersion || '?'}\`${m.lua54 ? ' · lua54' : ''} · \`${rel(res.dir)}\``), s.range);
    }
    return;
  }
}

// ---------- definição ----------
class Definition {
  provideDefinition(doc, position) {
    if (!ctx.index) return;
    const s = symbolAt(doc, position);
    if (!s) return;
    switch (s.type) {
      case 'member': {
        const md = memberDefs(doc, s.var, s.name);
        if (!md) return;
        return md.defs.filter((d) => d.file).map((d) => location(d.file, d.loc));
      }
      case 'event': {
        const e = ctx.index.agg().events.get(s.name);
        if (!e) return;
        const isTrigger = /^Trigger/.test(s.callee);
        const list = isTrigger ? e.handlers : e.triggers.length ? e.triggers : e.handlers;
        return list.map((h) => location(h.file, h.loc, h.range));
      }
      case 'export': {
        const m = ctx.index.agg().exports.get(s.resource);
        const e = m && m.get(s.name);
        return e ? location(e.file, e.loc, e.range) : undefined;
      }
      case 'rpc': {
        const r = ctx.index.agg().rpc.get(s.name);
        return r ? r.defs.map((d) => location(d.file, d.loc, d.range)) : undefined;
      }
      case 'nui': {
        const i = info(doc);
        const n = i && ctx.index.agg().nui.get(i.resource);
        const x = n && n.get(s.name);
        return x ? x.fetches.map((f) => new vscode.Location(vscode.Uri.file(f.file), new vscode.Position(f.loc.line, f.loc.character))) : undefined;
      }
      case 'resource': {
        const res = ctx.index.resources.get(s.name);
        return res ? new vscode.Location(vscode.Uri.file(res.manifestPath), new vscode.Position(0, 0)) : undefined;
      }
      case 'module': {
        const res = ctx.index.resources.get(s.resource);
        if (!res) return;
        const f = path.join(res.dir, s.name.endsWith('.lua') ? s.name : s.name + '.lua');
        return fs.existsSync(f) ? new vscode.Location(vscode.Uri.file(f), new vscode.Position(0, 0)) : undefined;
      }
      case 'file': {
        const res = ctx.index.resourceForPath(doc.uri.fsPath);
        if (!res) return;
        let f;
        if (s.name.startsWith('@')) {
          const mm = /^@([^/]+)\/(.+)$/.exec(s.name);
          const other = mm && ctx.index.resources.get(mm[1]);
          f = other && path.join(other.dir, mm[2]);
        } else f = path.join(res.dir, s.name);
        return f && fs.existsSync(f) ? new vscode.Location(vscode.Uri.file(f), new vscode.Position(0, 0)) : undefined;
      }
      default: return;
    }
  }
}

// definição nos arquivos da NUI (fetch → RegisterNUICallback)
class WebDefinition {
  provideDefinition(doc, position) {
    if (!ctx.index) return;
    const line = doc.lineAt(position.line).text;
    const re = /https:\/\/(?:\$\{[^}]+\}|[\w-]+)\/([\w:.\-/]+)|(?:fetchNui|post|nuiCallback|callNui|nui)\s*\(\s*["'`]([\w:.\-/]+)/g;
    let m;
    while ((m = re.exec(line))) {
      if (position.character >= m.index && position.character <= m.index + m[0].length) {
        const name = m[1] || m[2];
        const res = ctx.index.resourceForPath(doc.uri.fsPath);
        const n = res && ctx.index.agg().nui.get(res.name);
        const x = n && n.get(name);
        if (x) return x.defs.map((d) => location(d.file, d.loc, d.range));
      }
    }
    return;
  }
}

// ---------- referências ----------
function referencesFor(doc, position) {
  const s = symbolAt(doc, position);
  if (!s) return [];
  const g = ctx.index.agg();
  if (s.type === 'event') {
    const e = g.events.get(s.name);
    return e ? [...e.handlers, ...e.triggers].map((h) => location(h.file, h.loc, h.range)) : [];
  }
  if (s.type === 'rpc') {
    const r = g.rpc.get(s.name);
    return r ? [...r.defs, ...r.calls].map((h) => location(h.file, h.loc, h.range)) : [];
  }
  if (s.type === 'export') {
    const out = [];
    for (const i of ctx.index.files.values()) for (const u of i.exportUses) if (u.resource === s.resource && u.name === s.name) out.push(location(i.path, u.loc, u.range));
    const m = g.exports.get(s.resource);
    const e = m && m.get(s.name);
    if (e) out.unshift(location(e.file, e.loc, e.range));
    return out;
  }
  if (s.type === 'member' || s.type === 'word') {
    // em var.fn ou na definição "function src.fn"
    const i = info(doc);
    if (!i) return [];
    let kind, iface, targetSide, name = s.name;
    if (s.type === 'member') {
      const r = ctx.index.resolveVar(i, s.var);
      if (r) { kind = r.kind; iface = r.iface; targetSide = r.targetSide; }
      else {
        const b = ctx.index.bindingOf(i, s.var);
        if (b) { kind = b.kind; iface = b.iface; targetSide = b.side; }
      }
    }
    if (!kind) return [];
    const uses = ctx.index.memberUses(kind, iface, name, targetSide).map((u) => location(u.file, u.loc, u.range));
    const defs = ctx.index.interfaceFunctions(kind, iface, targetSide).get(name) || [];
    return [...defs.filter((d) => d.file).map((d) => location(d.file, d.loc)), ...uses];
  }
  return [];
}

class References { provideReferences(doc, position) { return ctx.index ? referencesFor(doc, position) : []; } }

// ---------- assinatura ----------
class Signature {
  provideSignatureHelp(doc, position) {
    if (!ctx.index) return;
    const line = doc.lineAt(position.line).text.slice(0, position.character);
    // acha o "(" aberto
    let depth = 0, i = line.length - 1, commas = 0;
    for (; i >= 0; i--) {
      const c = line[i];
      if (c === ')' || c === '}' || c === ']') depth++;
      else if (c === '(' || c === '{' || c === '[') {
        if (depth > 0) depth--;
        else if (c === '(') break;
        else commas = 0; // dentro de uma tabela: as vírgulas eram dela
      }
      else if (c === ',' && depth === 0) commas++;
      else if (c === '"' || c === "'") { const j = line.lastIndexOf(c, i - 1); if (j >= 0) i = j; }
    }
    if (i < 0) return;
    const head = line.slice(0, i);
    let params, label, doc2;
    let m = /([A-Za-z_]\w*)\s*\.\s*_?([A-Za-z_]\w*)\s*$/.exec(head);
    let ex = /exports\s*(?:\.\s*([A-Za-z_][\w-]*)|\[\s*["']([\w-]+)["']\s*\])\s*[:.]\s*([A-Za-z_]\w*)\s*$/.exec(head);
    if (ex) {
      const map = ctx.index.agg().exports.get(ex[1] || ex[2]);
      const e = map && map.get(ex[3]);
      if (!e) return;
      params = e.params; label = `exports.${ex[1] || ex[2]}:${ex[3]}`; doc2 = e.doc;
    } else if (m) {
      const md = memberDefs(doc, m[1], m[2]);
      if (!md || !md.defs.length) return;
      params = paramsForCall(md.r, md.defs[0].params || []);
      label = `${m[1]}.${m[2]}`; doc2 = md.defs[0].doc;
    } else {
      m = /(TriggerServerEvent|TriggerClientEvent|TriggerEvent)\s*$/.exec(head);
      if (!m) return;
      const nm = /^\s*["']([^"']+)["']/.exec(line.slice(i + 1));
      if (!nm) return;
      const e = ctx.index.agg().events.get(nm[1]);
      const want = m[1] === 'TriggerServerEvent' ? 'server' : m[1] === 'TriggerClientEvent' ? 'client' : null;
      const h = e && e.handlers.find((x) => x.fn && (!want || x.side === want || x.side === 'shared'));
      const b = API.EVENTS[nm[1]];
      const p = h ? h.fn.params : b ? b.params : null;
      if (!p) return;
      params = m[1] === 'TriggerClientEvent' ? ['eventName', 'target', ...p] : ['eventName', ...p];
      label = m[1];
    }
    const sig = new vscode.SignatureInformation(`${label}(${params.join(', ')})`, doc2 ? new vscode.MarkdownString(doc2) : undefined);
    sig.parameters = params.map((p) => new vscode.ParameterInformation(p));
    const help = new vscode.SignatureHelp();
    help.signatures = [sig];
    help.activeSignature = 0;
    help.activeParameter = Math.min(commas, Math.max(0, params.length - 1));
    return help;
  }
}

// ---------- CodeLens ----------
class Lens {
  constructor() { this.onDidChangeCodeLenses = ctx.emitter.event; }
  provideCodeLenses(doc) {
    if (!ctx.index || !cfg().get('codeLens', true)) return [];
    const i = info(doc);
    if (!i) return [];
    const lenses = [];
    const g = ctx.index.agg();
    for (const f of i.functions) {
      const b = ctx.index.bindingOf(i, f.table);
      if (!b) continue;
      const uses = ctx.index.memberUses(b.kind, b.iface, f.name, b.side === 'shared' ? null : b.side);
      const from = b.kind === 'tunnel' ? (b.side === 'server' ? 'do cliente' : 'do servidor') : 'via Proxy';
      const r = new vscode.Range(f.loc.line, 0, f.loc.line, 0);
      lenses.push(new vscode.CodeLens(r, {
        title: `${b.kind === 'tunnel' ? '⇄ Tunnel' : '⇢ Proxy'} "${b.iface}" · ${uses.length} chamada(s) ${from}`,
        command: uses.length ? 'editor.action.showReferences' : '',
        arguments: uses.length ? [doc.uri, new vscode.Position(f.loc.line, 0), uses.map((u) => location(u.file, u.loc, u.range))] : undefined,
      }));
    }
    for (const h of i.handlers) {
      if (!h.hasFn) continue;
      const e = g.events.get(h.event);
      const ts = e ? e.triggers : [];
      const r = new vscode.Range(h.loc.line, 0, h.loc.line, 0);
      lenses.push(new vscode.CodeLens(r, {
        title: `${h.net ? '📡 rede' : '◇ local'} · disparado em ${ts.length} lugar(es)`,
        command: ts.length ? 'editor.action.showReferences' : '',
        arguments: ts.length ? [doc.uri, new vscode.Position(h.loc.line, 0), ts.map((t) => location(t.file, t.loc, t.range))] : undefined,
      }));
    }
    for (const d of i.rpcDefs) {
      const r = g.rpc.get(d.name);
      const calls = r ? r.calls : [];
      lenses.push(new vscode.CodeLens(new vscode.Range(d.loc.line, 0, d.loc.line, 0), {
        title: `RPC · ${calls.length} chamada(s)`,
        command: calls.length ? 'editor.action.showReferences' : '',
        arguments: calls.length ? [doc.uri, new vscode.Position(d.loc.line, 0), calls.map((c) => location(c.file, c.loc, c.range))] : undefined,
      }));
    }
    for (const c of i.nuiCallbacks) {
      const n = g.nui.get(i.resource);
      const x = n && n.get(c.name);
      const fetches = x ? x.fetches : [];
      lenses.push(new vscode.CodeLens(new vscode.Range(c.loc.line, 0, c.loc.line, 0), {
        title: `NUI · ${fetches.length} fetch(es) no JS`,
        command: fetches.length ? 'editor.action.showReferences' : '',
        arguments: fetches.length ? [doc.uri, new vscode.Position(c.loc.line, 0), fetches.map((f) => new vscode.Location(vscode.Uri.file(f.file), new vscode.Position(f.loc.line, f.loc.character)))] : undefined,
      }));
    }
    return lenses;
  }
}

// ---------- outline ----------
class Symbols {
  provideDocumentSymbols(doc) {
    const i = info(doc);
    if (!i) return [];
    const out = [];
    const mk = (name, detail, kind, loc, end) => {
      const r = new vscode.Range(loc.line, loc.character, (end || loc).line, (end || loc).character);
      return new vscode.DocumentSymbol(name, detail, kind, r, r);
    };
    for (const b of i.tunnelBinds) out.push(mk(`Tunnel "${b.iface}"`, b.table, vscode.SymbolKind.Interface, b.loc));
    for (const b of i.proxyAdds) out.push(mk(`Proxy "${b.iface}"`, b.table, vscode.SymbolKind.Interface, b.loc));
    for (const f of i.functions) out.push(mk(`${f.table}.${f.name}`, `(${f.params.join(', ')})`, vscode.SymbolKind.Method, f.loc, f.end));
    for (const h of i.handlers) if (h.hasFn) out.push(mk(h.event, h.net ? 'evento de rede' : 'evento', vscode.SymbolKind.Event, h.loc, h.fn ? h.fn.end : null));
    for (const r of i.rpcDefs) out.push(mk(r.name, 'RPC', vscode.SymbolKind.Function, r.loc, r.fn ? r.fn.end : null));
    for (const c of i.nuiCallbacks) out.push(mk(c.name, 'NUI', vscode.SymbolKind.Event, c.loc, c.fn ? c.fn.end : null));
    for (const c of i.commands) out.push(mk('/' + c.name, 'comando', vscode.SymbolKind.Key, c.loc));
    for (const e of i.exports) out.push(mk(e.name, 'export', vscode.SymbolKind.Function, e.loc));
    out.sort((a, b) => a.range.start.line - b.range.start.line);
    return out;
  }
}

// ---------- Ctrl+T ----------
class WorkspaceSymbols {
  provideWorkspaceSymbols(query) {
    if (!ctx.index) return [];
    const q = query.toLowerCase();
    const out = [];
    const ok = (n) => !q || n.toLowerCase().includes(q);
    const g = ctx.index.agg();
    for (const [name, e] of g.events) for (const h of e.handlers) if (ok(name)) out.push(new vscode.SymbolInformation(name, vscode.SymbolKind.Event, `${h.resource} · ${sideLabel(h.side)}`, location(h.file, h.loc, h.range)));
    for (const [, m] of g.exports) for (const [name, e] of m) if (ok(name)) out.push(new vscode.SymbolInformation(name, vscode.SymbolKind.Function, `exports.${e.resource}`, location(e.file, e.loc, e.range)));
    for (const [name, r] of g.rpc) for (const d of r.defs) if (ok(name)) out.push(new vscode.SymbolInformation(name, vscode.SymbolKind.Interface, `RPC · ${d.resource}`, location(d.file, d.loc, d.range)));
    for (const i of ctx.index.files.values()) for (const f of i.functions) if (ok(f.name) && ctx.index.bindingOf(i, f.table)) out.push(new vscode.SymbolInformation(`${f.table}.${f.name}`, vscode.SymbolKind.Method, `${i.resource} · ${sideLabel(i.side)}`, location(i.path, f.loc)));
    return out.slice(0, 500);
  }
}

function register(context) {
  const lua = { language: 'lua' };
  const web = ['javascript', 'typescript', 'javascriptreact', 'typescriptreact', 'svelte', 'vue', 'html'].map((language) => ({ language }));
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(lua, new Completion(), '.', ':', '"', "'", '_'),
    vscode.languages.registerHoverProvider(lua, new Hover()),
    vscode.languages.registerDefinitionProvider(lua, new Definition()),
    vscode.languages.registerDefinitionProvider(web, new WebDefinition()),
    vscode.languages.registerReferenceProvider(lua, new References()),
    vscode.languages.registerSignatureHelpProvider(lua, new Signature(), '(', ','),
    vscode.languages.registerCodeLensProvider(lua, new Lens()),
    vscode.languages.registerDocumentSymbolProvider(lua, new Symbols()),
    vscode.languages.registerWorkspaceSymbolProvider(new WorkspaceSymbols()),
  );
}

module.exports = { register, symbolAt, memberDefs, isManifest, rangeOf };
