'use strict';
// Regras do lint vRPex. Função pura: (index, info, text, opts) -> problemas.
const fs = require('fs');
const path = require('path');
const { strip, lineIndex } = require('./luaScan');
const M = require('./manifest');
const API = require('./api');

const DEFAULT_SEVERITY = {
  'side-native': 'error',
  'vrp-server-fn-in-client': 'error',
  'tunnel-missing': 'warning',
  'proxy-missing': 'warning',
  'event-no-handler': 'info',
  'net-event-not-registered': 'warning',
  'source-capture': 'warning',
  'client-trust': 'warning',
  'load-scope-call': 'warning',
  'manifest-missing-file': 'error',
  'manifest-utils': 'error',
  'manifest-unlisted': 'hint',
  'bridge-only': 'error',
  'tunnel-in-project': 'warning',
  'net-event-in-project': 'info',
};

const ID_PARAMS = new Set(['user_id', 'uid', 'userid', 'source', 'src', 'player', 'target', 'nuser_id']);

function lintManifest(index, res, text, opts) {
  const out = [];
  const li = lineIndex(text);
  const man = M.parseManifest(text);
  const range = (e) => ({ start: li.pos(e.start + 1), end: li.pos(e.end - 1) });
  const all = [];
  const walk = (dir, depth) => {
    if (depth > 8) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f, depth + 1); else all.push(path.relative(res.dir, f).replace(/\\/g, '/'));
    }
  };
  let walked = false;
  for (const e of man.entries) {
    if (!['client', 'server', 'shared'].includes(e.side) && !['files', 'file', 'ui_page', 'loadscreen'].includes(e.key)) continue;
    const v = M.normalize(e.value);
    if (!v || v.startsWith('@') || /^(nui|https?|cfx-nui-[\w-]+):/i.test(v)) {
      if (v.startsWith('@')) {
        const mm = /^@([^/]+)\/(.+)$/.exec(v);
        if (mm) {
          const other = index.resources.get(mm[1]);
          if (other && !/[*?]/.test(mm[2]) && !fs.existsSync(path.join(other.dir, mm[2]))) out.push({ rule: 'manifest-missing-file', message: `Arquivo "${mm[2]}" não existe em ${mm[1]}.`, range: range(e) });
        }
      }
      continue;
    }
    if (/[*?]/.test(v)) {
      if (!walked) { walk(res.dir, 0); walked = true; }
      const re = M.globToRegex(v);
      if (!all.some((f) => re.test(f))) out.push({ rule: 'manifest-missing-file', message: `O glob "${v}" não encontra nenhum arquivo.`, range: range(e), sevOverride: 'warning' });
    } else if (!fs.existsSync(path.join(res.dir, v))) {
      out.push({ rule: 'manifest-missing-file', message: `Arquivo "${v}" não existe neste resource.`, range: range(e) });
    }
  }
  const legacy = /__resource\.lua$/.test(res.manifestPath);
  if (!man.fxVersion && !legacy) out.push({ rule: 'manifest-missing-file', message: "Falta fx_version (ex.: fx_version 'cerulean').", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, sevOverride: 'warning' });
  if (!legacy && !man.game && !man.keys.has('games') && !man.keys.has('game')) out.push({ rule: 'manifest-missing-file', message: "Falta game 'gta5'.", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, sevOverride: 'warning' });
  return out;
}

function lintFile(index, info, text, opts = {}) {
  const out = [];
  if (!info) return out;
  const res = info.resource ? index.resources.get(info.resource) : null;
  if (info.side === 'manifest') return res ? lintManifest(index, res, text, opts) : out;
  const side = info.side;
  const core = opts.coreResource || 'vrp';
  const isCore = info.resource === core;
  const { code } = strip(text);
  const li = lineIndex(text);
  const at = (loc, len = 0) => ({ start: loc, end: { line: loc.line, character: loc.character + len } });
  const fullLine = (loc) => ({ start: { line: loc.line, character: 0 }, end: { line: loc.line, character: 999 } });
  const prefixProject = opts.prefix && info.resource && info.resource.startsWith(opts.prefix) && !(opts.bridges || []).includes(info.resource) && !(opts.exempt || []).includes(info.resource);

  // ---- natives do lado errado ----
  if (side === 'client' || side === 'server') {
    const defined = new Set();
    for (const f of index.filesOf(info.resource)) for (const d of f.globals || []) defined.add(d);
    const list = (side === 'client' ? API.SERVER_ONLY : API.CLIENT_ONLY).filter((n) => !defined.has(n));
    const re = new RegExp('(^|[^\\w.:])(' + list.join('|') + ')\\s*\\(', 'g');
    let m;
    while ((m = re.exec(code))) {
      const off = m.index + m[1].length;
      if (/\bfunction\s*$/.test(code.slice(Math.max(0, off - 12), off))) continue;
      out.push({ rule: 'side-native', message: `${m[2]} só existe no ${side === 'client' ? 'servidor' : 'cliente'}; este arquivo roda no ${side === 'client' ? 'cliente' : 'servidor'}.`, range: at(li.pos(off), m[2].length) });
    }
  }

  // ---- utils do vRP no manifesto ----
  if (res && (side === 'client' || side === 'server')) {
    const usesVrp = info.modules.find((x) => x.resource === core && !x.local);
    if (usesVrp) {
      const u = M.utilsInfo(res.manifest, side, core, isCore, info.rel);
      if (!u.present) {
        out.push({ rule: 'manifest-utils', message: `module("${core}", ...) precisa de "@${core}/lib/utils.lua" nos ${side === 'client' ? 'client' : 'server'}_scripts do fxmanifest (antes deste arquivo).`, range: usesVrp.range, data: { fix: 'addUtils', side, resource: res.name } });
      } else if (!u.first) {
        out.push({ rule: 'manifest-utils', message: `"@${core}/lib/utils.lua" precisa vir antes de "${info.rel}" no fxmanifest.`, range: usesVrp.range, sevOverride: 'warning' });
      }
    }
  }

  // ---- arquivo fora do manifesto ----
  if (res && !index.inManifest(info.path, res) && !index.isModuleLoaded(res.name, info.rel) && !/(^|\/)(lib|libs|locales?|types?|meta)\//i.test(info.rel)) {
    out.push({ rule: 'manifest-unlisted', message: `Este arquivo não está no fxmanifest de ${res.name}: não é carregado.`, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, data: { fix: 'addToManifest', resource: res.name, rel: info.rel, side } });
  }

  // tabelas locais (no próprio core, "vRP" é a tabela, não um Proxy)
  const localTables = new Set();
  for (const f of index.filesOf(info.resource)) { for (const b of f.tunnelBinds) localTables.add(b.table); for (const b of f.proxyAdds) localTables.add(b.table); }

  // ---- chamadas Tunnel/Proxy ----
  const checked = new Map();
  let bridgeReported = false;
  for (const mb of info.members) {
    if (localTables.has(mb.var) && !info.tunnelGets.some((t) => t.var === mb.var) && !info.proxyGets.some((t) => t.var === mb.var)) continue;
    const r = index.resolveVar(info, mb.var);
    if (!r) continue;
    if (prefixProject && !bridgeReported && !info.modules.some((x) => x.resource === core) && r.iface === 'vRP' && (mb.var === 'vRP' || mb.var === 'vRPclient' || mb.var === 'vRPserver')) {
      bridgeReported = true;
      out.push({ rule: 'bridge-only', message: `Este resource não deve chamar o vRP direto (${mb.var}.${mb.name}). Use exports.${(opts.bridges || [])[0] || 'bridge'}.`, range: mb.range });
    }
    if (mb.call && mb.topLevel && !mb.underscore) {
      out.push({ rule: 'load-scope-call', message: `${mb.var}.${mb.name}() no carregamento do arquivo espera resposta e trava o start. Chame dentro de CreateThread/handler ou use ${mb.var}._${mb.name}() (sem retorno).`, range: mb.range });
    }
    if (!r.targetSide) continue;
    const k = `${r.kind}|${r.iface}|${r.targetSide}`;
    if (!checked.has(k)) checked.set(k, { fns: index.interfaceFunctions(r.kind, r.iface, r.targetSide), has: index.hasBinds(r.kind, r.iface, r.targetSide) });
    const { fns, has } = checked.get(k);
    if (fns.has(mb.name)) continue;
    if (!has && !(r.iface === 'vRP' && fns.size)) continue; // interface não indexada: não dá para afirmar
    if (r.iface === 'vRP' && !index.resources.has(core)) continue; // sem o core no workspace, forks variam
    const otherSide = r.targetSide === 'client' ? 'server' : 'client';
    const other = index.interfaceFunctions(r.kind, r.iface, otherSide).get(mb.name);
    if (other && other.length && r.kind === 'proxy') {
      out.push({ rule: 'vrp-server-fn-in-client', message: `${mb.var}.${mb.name} só existe no ${otherSide === 'server' ? 'servidor' : 'cliente'}; aqui é ${side === 'client' ? 'cliente' : 'servidor'}.${otherSide === 'server' ? ' Peça ao servidor (Tunnel/evento) e valide lá.' : ''}`, range: mb.range });
      continue;
    }
    if (!mb.call) continue;
    out.push({ rule: r.kind === 'tunnel' ? 'tunnel-missing' : 'proxy-missing',
      message: `${mb.var}.${mb.name} não existe na interface ${r.kind === 'tunnel' ? 'Tunnel' : 'Proxy'} "${r.iface}" do ${r.targetSide === 'server' ? 'servidor' : 'cliente'}.`,
      range: mb.range, data: { fix: 'createInterfaceFn', kind: r.kind, iface: r.iface, targetSide: r.targetSide, name: mb.name, resource: info.resource } });
  }

  // ---- eventos ----
  const g = index.agg();
  for (const t of info.triggers) {
    if (t.target === 'local') continue;
    if (API.EVENTS[t.event] || /^__cfx|^txAdmin|^txsv|^chat:|^baseevents:/.test(t.event)) continue;
    const e = g.events.get(t.event);
    const hasHandler = e && e.handlers.some((h) => h.side === t.target || h.side === 'shared' || !h.side);
    if (!hasHandler) {
      out.push({ rule: 'event-no-handler', message: `Nenhum handler de ${t.target === 'server' ? 'servidor' : 'cliente'} para "${t.event}" no workspace.`, range: t.range, data: { fix: 'createHandler', event: t.event, target: t.target, resource: info.resource } });
    }
  }
  for (const h of info.handlers) {
    if (h.net || !h.hasFn) continue;
    if (side !== 'server' && side !== 'client') continue;
    const e = g.events.get(h.event);
    if (!e) continue;
    const fromOther = e.triggers.some((t) => t.target === side);
    const registered = e.handlers.some((x) => x.net && (x.side === side || x.side === 'shared'));
    if (fromOther && !registered) {
      out.push({ rule: 'net-event-not-registered', message: `"${h.event}" é disparado pelo ${side === 'server' ? 'cliente' : 'servidor'}, mas aqui só tem AddEventHandler: sem RegisterNetEvent o evento não chega.`, range: h.range, data: { fix: 'toRegisterNetEvent', line: h.loc.line } });
    }
  }

  // ---- segurança no servidor: handlers de rede e funções Tunnel ----
  if (side === 'server') {
    const trusted = new Set((opts.trustedParams || []).map((x) => x.toLowerCase()));
    const checkParams = (params, range, what) => {
      for (const p of params) {
        const low = p.toLowerCase();
        if (!trusted.has(low)) continue;
        if (ID_PARAMS.has(low)) out.push({ rule: 'client-trust', message: `"${p}" chega do cliente em ${what}: não confie. Pegue o jogador com ${opts.getUserId || 'vRP.getUserId(source)'}; um alvo precisa de checagem de distância/permissão.`, range });
        else out.push({ rule: 'client-trust', message: `"${p}" chega do cliente em ${what}: revalide no servidor (tipo, limites, se pertence ao jogador). Valor/item/dinheiro nunca vem do cliente.`, range });
      }
    };
    for (const h of info.handlers) {
      if (!h.net || !h.fn) continue;
      checkParams(h.fn.params, h.range, `"${h.event}"`);
      if (h.fn.usesSource && !h.fn.sourceCapture) out.push({ rule: 'source-capture', message: 'Capture "local source = source" na 1ª linha: depois de um Wait/chamada Proxy o global source muda.', range: h.range, data: { fix: 'captureSource', line: h.fn.bodyLoc.line, character: h.fn.bodyLoc.character } });
      if (prefixProject) out.push({ rule: 'net-event-in-project', message: `Evento de rede no servidor: prefira o RPC com rate limit (exports.${opts.rpcResource || 'rpc_core'}:RegisterRPC).`, range: h.range });
    }
    const boundTables = new Map();
    for (const f of index.filesOf(info.resource, ['server', 'shared'])) for (const b of f.tunnelBinds) boundTables.set(b.table, b.iface);
    for (const f of info.functions) {
      if (!boundTables.has(f.table)) continue;
      const r = at(f.loc, 8);
      checkParams(f.params, fullLine(f.loc), `${f.table}.${f.name} (Tunnel)`);
      if (f.usesSource && !f.sourceCapture) out.push({ rule: 'source-capture', message: `Capture "local source = source" na 1ª linha de ${f.table}.${f.name}: depois de um Wait/chamada Proxy o global source muda.`, range: r, data: { fix: 'captureSource', line: f.bodyLoc.line, character: f.bodyLoc.character } });
    }
    if (prefixProject) for (const b of info.tunnelBinds) out.push({ rule: 'tunnel-in-project', message: `Tunnel.bindInterface no servidor expõe todas as funções de ${b.table} a qualquer cliente. Neste projeto use o RPC (exports.${opts.rpcResource || 'rpc_core'}:RegisterRPC).`, range: b.range });
  }

  // ---- ponte obrigatória ----
  if (prefixProject) {
    const mo = info.modules.find((x) => x.resource === core && !x.local);
    if (mo) out.push({ rule: 'bridge-only', message: `Este resource não deve importar o ${core}. Use exports.${(opts.bridges || [])[0] || 'bridge'}.`, range: mo.range });
  }
  return out;
}

module.exports = { lintFile, lintManifest, DEFAULT_SEVERITY };
