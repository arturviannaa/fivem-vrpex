'use strict';
// Índice do workspace, independente do VS Code (testável com node puro).
const fs = require('fs');
const path = require('path');
const { analyze, lineIndex, docAbove } = require('./luaScan');
const M = require('./manifest');
const API = require('./api');

const LUA_LIBS = new Set(['string', 'table', 'math', 'os', 'io', 'coroutine', 'debug', 'utf8', 'json', 'Citizen', 'exports',
  'msgpack', 'promise', 'GlobalState', 'LocalPlayer', 'Player', 'Entity', 'self', 'lib', 'bit', 'bit32', 'vector3', 'vector2', 'vector4']);
const WEB_EXT = /\.(js|mjs|ts|jsx|tsx|svelte|vue|html)$/i;

function key(p) { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; }
function opposite(side) { return side === 'client' ? 'server' : side === 'server' ? 'client' : null; }

class Index {
  constructor(opts = {}) {
    this.opts = { coreResource: 'vrp', exportWrappers: [], ignore: [], ...opts };
    this.resources = new Map(); // name -> resource
    this.resourceByDir = new Map(); // key(dir) -> resource
    this.files = new Map(); // key(path) -> info
    this.webFiles = new Map(); // key(path) -> { nuiFetches }
    this.version = 0;
    this._agg = null;
  }

  // ---------- varredura ----------
  async build(roots) {
    this.resources.clear(); this.resourceByDir.clear(); this.files.clear(); this.webFiles.clear();
    const ignore = (this.opts.ignore || []).map((g) => M.globToRegex(g.replace(/^\*\*\//, '**/')));
    const isIgnored = (p) => { const n = p.replace(/\\/g, '/'); return ignore.some((r) => r.test(n) || r.test(n + '/')); };
    const found = [];
    const walk = async (dir, resource, depth) => {
      if (depth > 14 || isIgnored(dir)) return;
      let ents;
      try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
      const names = new Set(ents.map((e) => e.name));
      let res = resource;
      const mf = names.has('fxmanifest.lua') ? 'fxmanifest.lua' : names.has('__resource.lua') ? '__resource.lua' : null;
      if (mf) {
        res = { name: path.basename(dir), dir, manifestPath: path.join(dir, mf), manifest: null, files: [], parent: resource };
        found.push(res);
      }
      for (const e of ents) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (!e.name.startsWith('.')) await walk(full, res, depth + 1); }
        else if (res && !isIgnored(full) && (e.name.endsWith('.lua') || WEB_EXT.test(e.name))) res.files.push(full);
      }
    };
    for (const r of roots) await walk(r, null, 0);
    for (const res of found) {
      this.resources.set(res.name, res);
      this.resourceByDir.set(key(res.dir), res);
      try { res.manifest = M.parseManifest(await fs.promises.readFile(res.manifestPath, 'utf8')); } catch { res.manifest = M.parseManifest(''); }
    }
    const tasks = [];
    for (const res of found) {
      for (const f of res.files) {
        tasks.push(fs.promises.readFile(f, 'utf8').then((t) => this._indexText(f, t, res)).catch(() => {}));
      }
    }
    await Promise.all(tasks);
    this._changed();
  }

  _changed() { this.version++; this._agg = null; }

  resourceForPath(p) {
    let dir = path.dirname(path.resolve(p));
    for (let i = 0; i < 20; i++) {
      const r = this.resourceByDir.get(key(dir));
      if (r) return r;
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    return null;
  }

  sideOf(p, res) {
    res = res || this.resourceForPath(p);
    if (!res) return null;
    const rel = path.relative(res.dir, p).replace(/\\/g, '/');
    if (/^(fx|__)?manifest\.lua$|^__resource\.lua$|^fxmanifest\.lua$/.test(rel)) return 'manifest';
    return M.sideFromManifest(res.manifest, rel) || M.sideFromPath(rel);
  }

  inManifest(p, res) {
    res = res || this.resourceForPath(p);
    if (!res) return false;
    const rel = path.relative(res.dir, p).replace(/\\/g, '/');
    return !!M.sideFromManifest(res.manifest, rel) || res.manifest.entries.some((e) => {
      if (e.side) return false;
      const v = M.normalize(e.value);
      return v === rel || (/[*?]/.test(v) && M.globToRegex(v).test(rel));
    });
  }

  // atualiza um arquivo (salvo ou aberto sem salvar)
  update(p, text) {
    const base = path.basename(p);
    const res = this.resourceForPath(p);
    if (base === 'fxmanifest.lua' || base === '__resource.lua') {
      if (res && key(res.manifestPath) === key(p)) {
        res.manifest = M.parseManifest(text);
        for (const [k, info] of this.files) if (info.resource === res.name) info.side = this.sideOf(info.path, res);
        this._changed();
        return;
      }
      return; // resource novo: precisa reindexar
    }
    if (!res) return;
    if (!res.files.some((f) => key(f) === key(p))) res.files.push(p);
    this._indexText(p, text, res);
    this._changed();
  }

  remove(p) { this.files.delete(key(p)); this.webFiles.delete(key(p)); this._changed(); }

  get(p) { return this.files.get(key(p)); }

  // ---------- análise de um arquivo ----------
  _indexText(p, text, res) {
    if (WEB_EXT.test(p)) {
      const li = lineIndex(text);
      const fetches = [];
      const re = /https:\/\/(?:\$\{[^}]+\}|[\w-]+)\/([\w:.\-/]+)/g;
      let m;
      while ((m = re.exec(text))) fetches.push({ name: m[1], loc: li.pos(m.index + m[0].length - m[1].length), len: m[1].length });
      const re2 = /(?:fetchNui|post|nuiCallback|callNui|nui)\s*\(\s*(["'`])([\w:.\-/]+)\1/g;
      while ((m = re2.exec(text))) fetches.push({ name: m[2], loc: li.pos(m.index + m[0].length - m[2].length - 1), len: m[2].length });
      this.webFiles.set(key(p), { path: p, resource: res.name, nuiFetches: fetches });
      return;
    }
    const info = this.analyzeText(p, text, res);
    this.files.set(key(p), info);
    return info;
  }

  analyzeText(p, text, res) {
    res = res || this.resourceForPath(p);
    const a = analyze(text);
    const li = lineIndex(text);
    const { code, stringAt } = a;
    const side = res ? this.sideOf(p, res) : null;
    const info = {
      path: p, resource: res ? res.name : null, side, rel: res ? path.relative(res.dir, p).replace(/\\/g, '/') : path.basename(p),
      tunnelBinds: [], tunnelGets: [], proxyAdds: [], proxyGets: [], functions: [], handlers: [], triggers: [], exports: [],
      exportUses: [], rpcDefs: [], rpcCalls: [], nuiCallbacks: [], commands: [], members: [], modules: [], globals: [], analysis: null,
    };
    const resName = res ? res.name : '';
    const loc = (off) => li.pos(off);
    const range = (s, e) => ({ start: li.pos(s), end: li.pos(e) });

    // argumento de interface: "nome" | GetCurrentResourceName()
    const ifaceArg = (from) => {
      const rest = code.slice(from, from + 80);
      const m = /^\s*(["'])/.exec(rest);
      if (m) {
        const s = stringAt.get(from + m[0].length - 1);
        if (s) return { value: s.value, end: s.end, start: s.start };
      }
      const g = /^\s*GetCurrentResourceName\s*\(\s*\)/.exec(rest);
      if (g) return { value: resName, end: from + g[0].length, start: from + g[0].length - g[0].trimStart().length, dynamic: true };
      return null;
    };
    const each = (re, fn) => { re.lastIndex = 0; let m; while ((m = re.exec(code))) fn(m); };
    const strArg = (m) => {
      const q = m.index + m[0].length - 1;
      return stringAt.get(q);
    };

    each(/\bTunnel\s*\.\s*bindInterface\s*\(/g, (m) => {
      const arg = ifaceArg(m.index + m[0].length);
      if (!arg) return;
      const t = /^\s*,\s*([A-Za-z_]\w*)/.exec(code.slice(arg.end, arg.end + 60));
      if (t) info.tunnelBinds.push({ iface: arg.value, table: t[1], loc: loc(m.index), range: range(arg.start, arg.end) });
    });
    each(/\bProxy\s*\.\s*addInterface\s*\(/g, (m) => {
      const arg = ifaceArg(m.index + m[0].length);
      if (!arg) return;
      const t = /^\s*,\s*([A-Za-z_]\w*)/.exec(code.slice(arg.end, arg.end + 60));
      if (t) info.proxyAdds.push({ iface: arg.value, table: t[1], loc: loc(m.index), range: range(arg.start, arg.end) });
    });
    each(/\b([A-Za-z_]\w*)\s*=\s*(Tunnel|Proxy)\s*\.\s*getInterface\s*\(/g, (m) => {
      const arg = ifaceArg(m.index + m[0].length);
      if (!arg) return;
      const rec = { var: m[1], iface: arg.value, loc: loc(m.index) };
      (m[2] === 'Tunnel' ? info.tunnelGets : info.proxyGets).push(rec);
    });
    each(/\bmodule\s*\(\s*(["'])/g, (m) => {
      const s = strArg(m);
      if (!s) return;
      const p2 = /^\s*,\s*(["'])/.exec(code.slice(s.end, s.end + 20));
      const s2 = p2 ? stringAt.get(s.end + p2[0].length - 1) : null;
      // module("caminho") = arquivo do próprio resource
      info.modules.push(s2 ? { resource: s.value, path: s2.value, loc: loc(m.index), range: range(m.index, s.end) }
        : { resource: resName, path: s.value, local: true, loc: loc(m.index), range: range(m.index, s.end) });
    });
    // nomes definidos neste arquivo (function X / local function X / X = function)
    each(/(?:^|[^\w.:])(?:local\s+)?function\s+([A-Za-z_]\w*)\s*\(|(?:^|[^\w.:])(?:local\s+)?([A-Za-z_]\w*)\s*=\s*function\b/g, (m) => info.globals.push(m[1] || m[2]));

    // wrappers de exports detectados: local function ex(name, fn) ... exports(name, fn)
    const wrappers = new Set(this.opts.exportWrappers || []);
    each(/\blocal\s+function\s+([A-Za-z_]\w*)\s*\(\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*\)[^\n]{0,160}?\bexports\s*\(\s*\2\s*,\s*\3\s*\)/g, (m) => wrappers.add(m[1]));

    // funções membro de tabela (src.x, vRP.x, tvRP.x)
    for (const f of a.functions) {
      if (f.table && f.member) {
        info.functions.push({ table: f.table, name: f.member, params: f.params, method: !!f.method, doc: docAbove(text, f.start),
          loc: loc(f.start), end: loc(f.end), bodyLoc: loc(f.bodyStart), sourceCapture: /^\s*local\s+[A-Za-z_]\w*\s*=\s*source\b/.test(code.slice(f.bodyStart, f.bodyEnd)),
          usesSource: /\bsource\b/.test(code.slice(f.bodyStart, f.bodyEnd)) });
      }
    }
    const fnByCall = (after) => a.functions.find((f) => !f.name && f.start >= after && f.start - after < 40);

    each(/\b(RegisterNetEvent|RegisterServerEvent|AddEventHandler|RegisterNUICallback|RegisterCommand|RegisterRPC|exports|TriggerServerEvent|TriggerLatentServerEvent|TriggerClientEvent|TriggerLatentClientEvent|TriggerEvent|Call)\s*\(\s*(["'])/g, (m) => {
      const s = strArg(m);
      if (!s) return;
      const prev = code.slice(Math.max(0, m.index - 2), m.index);
      const name = s.value;
      const r = range(s.start + 1, s.end - 1);
      const after = code.slice(s.end, s.end + 40);
      const hasFn = /^\s*,\s*function\b/.test(after);
      const fn = hasFn ? fnByCall(s.end) : null;
      const fnInfo = fn ? { params: fn.params, bodyLoc: loc(fn.bodyStart), end: loc(fn.end), sourceCapture: /^\s*local\s+[A-Za-z_]\w*\s*=\s*source\b/.test(code.slice(fn.bodyStart, fn.bodyEnd)), usesSource: /\bsource\b/.test(code.slice(fn.bodyStart, fn.bodyEnd)) } : null;
      switch (m[1]) {
        case 'RegisterNetEvent': case 'RegisterServerEvent':
          info.handlers.push({ event: name, net: true, hasFn, fn: fnInfo, loc: loc(m.index), range: r, via: m[1] }); break;
        case 'AddEventHandler':
          info.handlers.push({ event: name, net: false, hasFn: true, fn: fnInfo, loc: loc(m.index), range: r, via: m[1] }); break;
        case 'RegisterNUICallback': info.nuiCallbacks.push({ name, loc: loc(m.index), range: r, fn: fnInfo }); break;
        case 'RegisterCommand': info.commands.push({ name, loc: loc(m.index), range: r }); break;
        case 'RegisterRPC': info.rpcDefs.push({ name, loc: loc(m.index), range: r, fn: fnInfo }); break;
        case 'Call': if (/:\s*$/.test(code.slice(Math.max(0, m.index - 4), m.index))) info.rpcCalls.push({ name, loc: loc(m.index), range: r }); break;
        case 'exports':
          if (prev.endsWith('.') || prev.endsWith(':')) break;
          info.exports.push({ name, params: fn ? fn.params : [], doc: docAbove(text, m.index), loc: loc(m.index), range: r }); break;
        case 'TriggerServerEvent': case 'TriggerLatentServerEvent':
          info.triggers.push({ event: name, target: 'server', loc: loc(m.index), range: r, via: m[1] }); break;
        case 'TriggerClientEvent': case 'TriggerLatentClientEvent':
          info.triggers.push({ event: name, target: 'client', loc: loc(m.index), range: r, via: m[1] }); break;
        case 'TriggerEvent':
          info.triggers.push({ event: name, target: 'local', loc: loc(m.index), range: r, via: m[1] }); break;
        default: break;
      }
    });
    for (const w of wrappers) {
      each(new RegExp('(^|[^\\w.:])' + w + '\\s*\\(\\s*(["\'])', 'g'), (m) => {
        const s = strArg(m);
        if (!s) return;
        const fn = fnByCall(s.end);
        info.exports.push({ name: s.value, params: fn ? fn.params : [], doc: docAbove(text, m.index + m[1].length), loc: loc(m.index + m[1].length), range: range(s.start + 1, s.end - 1) });
      });
    }
    // uso de exports: exports.res:Fn / exports['res']:Fn / exports.res.Fn
    each(/\bexports\s*(?:\.\s*([A-Za-z_][\w-]*)|\[\s*(["'])\s*\])\s*([:.])\s*([A-Za-z_]\w*)/g, (m) => {
      let resource = m[1];
      if (!resource) {
        const q = code.indexOf(m[2], m.index);
        const s = stringAt.get(q);
        resource = s ? s.value : null;
      }
      if (!resource) return;
      const nameOff = m.index + m[0].length - m[4].length;
      info.exportUses.push({ resource, name: m[4], loc: loc(nameOff), range: range(nameOff, nameOff + m[4].length) });
    });
    // acessos membro var.fn(  (candidatos a Tunnel/Proxy)
    each(/(^|[^\w.:])([A-Za-z_]\w*)\s*\.\s*(_?)([A-Za-z_]\w*)\s*(\(|=(?!=))?/g, (m) => {
      const v = m[2];
      if (LUA_LIBS.has(v) || m[5] === '=') return;
      const off = m.index + m[1].length;
      if (/\bfunction\s*$/.test(code.slice(Math.max(0, off - 12), off))) return; // definição, não chamada
      const memberOff = code.indexOf(m[3] + m[4], off + v.length) + m[3].length;
      const fnEnc = enclosing(a.functions, off);
      info.members.push({ var: v, name: m[4], underscore: m[3] === '_', call: m[5] === '(', loc: loc(off),
        range: range(memberOff, memberOff + m[4].length), topLevel: !fnEnc });
    });
    info.analysis = { functionsCount: a.functions.length };
    return info;
  }

  // ---------- agregados ----------
  agg() {
    if (this._agg) return this._agg;
    const g = { tunnel: new Map(), proxy: new Map(), events: new Map(), exports: new Map(), rpc: new Map(), nui: new Map() };
    const ev = (n) => { if (!g.events.has(n)) g.events.set(n, { handlers: [], triggers: [] }); return g.events.get(n); };
    const rpc = (n) => { if (!g.rpc.has(n)) g.rpc.set(n, { defs: [], calls: [] }); return g.rpc.get(n); };
    const nui = (r) => { if (!g.nui.has(r)) g.nui.set(r, new Map()); return g.nui.get(r); };
    const nuiN = (r, n) => { const m = nui(r); if (!m.has(n)) m.set(n, { defs: [], fetches: [] }); return m.get(n); };
    for (const info of this.files.values()) {
      for (const b of info.tunnelBinds) push(g.tunnel, b.iface, { ...b, resource: info.resource, side: info.side, file: info.path });
      for (const b of info.proxyAdds) push(g.proxy, b.iface, { ...b, resource: info.resource, side: info.side, file: info.path });
      for (const h of info.handlers) ev(h.event).handlers.push({ ...h, side: info.side, resource: info.resource, file: info.path });
      for (const t of info.triggers) ev(t.event).triggers.push({ ...t, side: info.side, resource: info.resource, file: info.path });
      for (const e of info.exports) {
        if (!g.exports.has(info.resource)) g.exports.set(info.resource, new Map());
        const m = g.exports.get(info.resource);
        if (!m.has(e.name)) m.set(e.name, { ...e, side: info.side, resource: info.resource, file: info.path });
      }
      for (const r of info.rpcDefs) rpc(r.name).defs.push({ ...r, side: info.side, resource: info.resource, file: info.path });
      for (const r of info.rpcCalls) rpc(r.name).calls.push({ ...r, side: info.side, resource: info.resource, file: info.path });
      for (const c of info.nuiCallbacks) nuiN(info.resource, c.name).defs.push({ ...c, resource: info.resource, file: info.path });
    }
    for (const w of this.webFiles.values()) for (const f of w.nuiFetches) nuiN(w.resource, f.name).fetches.push({ ...f, resource: w.resource, file: w.path });
    this._agg = g;
    return g;
  }

  filesOf(resource, sides) {
    const out = [];
    for (const info of this.files.values()) if (info.resource === resource && (!sides || sides.includes(info.side))) out.push(info);
    return out;
  }

  // arquivo carregado por module("res", "caminho") em algum lugar?
  isModuleLoaded(resource, rel) {
    const want = rel.replace(/\.lua$/, '');
    for (const info of this.files.values()) for (const m of info.modules) if (m.resource === resource && m.path && m.path.replace(/\.lua$/, '') === want) return true;
    return false;
  }

  // funções expostas por uma interface (Tunnel/Proxy) num lado
  interfaceFunctions(kind, iface, side) {
    const g = this.agg();
    const binds = (kind === 'tunnel' ? g.tunnel : g.proxy).get(iface) || [];
    const out = new Map();
    for (const b of binds) {
      if (side && b.side !== side && b.side !== 'shared') continue;
      for (const info of this.filesOf(b.resource, [b.side, 'shared'])) {
        for (const f of info.functions) {
          if (f.table !== b.table) continue;
          push(out, f.name, { ...f, file: info.path, resource: info.resource, side: info.side, iface, kind });
        }
      }
    }
    // documentação embutida do vRP padrão
    if (iface === 'vRP') {
      const builtin = kind === 'proxy' ? (side === 'client' ? API.VRP_CLIENT : API.VRP_SERVER) : (side === 'client' ? API.VRP_CLIENT : API.VRP_SERVER_TUNNEL);
      for (const [name, b] of Object.entries(builtin)) {
        if (out.has(name)) { for (const d of out.get(name)) { if (!d.doc) d.doc = b.doc; d.returns = b.returns; } }
        else if (!binds.length || !binds.some((x) => !side || x.side === side)) out.set(name, [{ ...b, kind, iface }]);
      }
    }
    return out;
  }

  hasBinds(kind, iface, side) {
    const binds = (kind === 'tunnel' ? this.agg().tunnel : this.agg().proxy).get(iface) || [];
    return binds.some((b) => !side || b.side === side || b.side === 'shared');
  }

  // o que uma variável representa no arquivo (Tunnel/Proxy)
  resolveVar(info, v) {
    const look = (i) => {
      const t = i.tunnelGets.find((x) => x.var === v);
      if (t) return { kind: 'tunnel', iface: t.iface, decl: { file: i.path, loc: t.loc } };
      const p = i.proxyGets.find((x) => x.var === v);
      if (p) return { kind: 'proxy', iface: p.iface, decl: { file: i.path, loc: p.loc } };
      return null;
    };
    let r = look(info);
    if (!r && info.resource) {
      for (const other of this.filesOf(info.resource, [info.side, 'shared'])) { if ((r = look(other))) break; }
    }
    if (!r) {
      if (v === 'vRP') r = { kind: 'proxy', iface: 'vRP', implicit: true };
      else if (v === 'vRPclient' && info.side !== 'client') r = { kind: 'tunnel', iface: 'vRP', implicit: true };
      else if (v === 'vRPserver' && info.side !== 'server') r = { kind: 'tunnel', iface: 'vRP', implicit: true };
      else if (v === 'vRPserver' || v === 'vRPclient') r = { kind: 'tunnel', iface: 'vRP', implicit: true };
    }
    if (!r) return null;
    const side = info.side === 'client' || info.side === 'server' ? info.side : (v === 'vRPclient' ? 'server' : v === 'vRPserver' ? 'client' : null);
    r.targetSide = r.kind === 'tunnel' ? opposite(side) : side;
    r.fromSide = side;
    return r;
  }

  // todas as chamadas de uma função de interface
  memberUses(kind, iface, name, targetSide) {
    const out = [];
    for (const info of this.files.values()) {
      for (const mb of info.members) {
        if (mb.name !== name) continue;
        const r = this.resolveVar(info, mb.var);
        if (!r || r.kind !== kind || r.iface !== iface) continue;
        if (targetSide && r.targetSide && r.targetSide !== targetSide) continue;
        out.push({ ...mb, file: info.path, side: info.side, resource: info.resource });
      }
    }
    return out;
  }

  // a função f (tabela.membro) definida num arquivo está ligada a qual interface?
  bindingOf(info, table) {
    const g = this.agg();
    for (const [kindMap, kind] of [[g.tunnel, 'tunnel'], [g.proxy, 'proxy']]) {
      for (const [iface, binds] of kindMap) {
        for (const b of binds) if (b.resource === info.resource && b.table === table && (b.side === info.side || b.side === 'shared' || info.side === 'shared')) return { kind, iface, side: b.side };
      }
    }
    return null;
  }
}

function enclosing(functions, off) {
  for (const f of functions) if (f.start <= off && off < f.end) return f;
  return null;
}
function push(map, k, v) { if (!map.has(k)) map.set(k, []); map.get(k).push(v); }

module.exports = { Index, key, opposite, LUA_LIBS };
