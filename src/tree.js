'use strict';
const vscode = require('vscode');
const path = require('path');
const { ctx, sideLabel, sideIcon } = require('./ctx');

const open = (file, loc) => ({ command: 'vrpex.openLocation', title: 'Abrir', arguments: [file, loc ? loc.line : 0] });

function item(label, opts = {}) {
  const t = new vscode.TreeItem(label, opts.children ? (opts.expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed) : vscode.TreeItemCollapsibleState.None);
  if (opts.icon) t.iconPath = new vscode.ThemeIcon(opts.icon, opts.color ? new vscode.ThemeColor(opts.color) : undefined);
  if (opts.description !== undefined) t.description = opts.description;
  if (opts.tooltip) t.tooltip = opts.tooltip;
  if (opts.file) { t.command = open(opts.file, opts.loc); t.resourceUri = opts.loc ? undefined : vscode.Uri.file(opts.file); }
  if (opts.context) t.contextValue = opts.context;
  t._children = opts.children;
  return t;
}

class ResourcesTree {
  constructor() {
    this._em = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._em.event;
    ctx.emitter.event(() => this._em.fire());
  }
  getTreeItem(t) { return t; }
  getChildren(t) {
    if (t) return typeof t._children === 'function' ? t._children() : t._children || [];
    if (!ctx.index) return [];
    // agrupa por pasta-categoria ([am], [Core]...)
    const groups = new Map();
    for (const r of ctx.index.resources.values()) {
      const cat = path.basename(path.dirname(r.dir));
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(r);
    }
    const sorted = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    if (sorted.length === 1) return sorted[0][1].sort((a, b) => a.name.localeCompare(b.name)).map((r) => this.resourceItem(r));
    return sorted.map(([cat, list]) => item(cat, { icon: 'folder', description: `${list.length}`, children: () => list.sort((a, b) => a.name.localeCompare(b.name)).map((r) => this.resourceItem(r)) }));
  }

  resourceItem(r) {
    const files = ctx.index.filesOf(r.name);
    const sides = new Set(files.map((f) => f.side));
    const desc = [sides.has('client') && 'C', sides.has('server') && 'S', sides.has('shared') && 'sh'].filter(Boolean).join('·') + (r.manifest.lua54 ? ' · 5.4' : '');
    const t = item(r.name, { icon: 'package', description: desc, tooltip: `${r.manifest.scalars.description || r.name}\n${r.dir}`, children: () => this.resourceChildren(r), context: 'vrpexResource' });
    t.resourceUri = vscode.Uri.file(r.dir);
    return t;
  }

  resourceChildren(r) {
    const out = [item(path.basename(r.manifestPath), { icon: 'file-code', file: r.manifestPath })];
    const files = ctx.index.filesOf(r.name);
    for (const side of ['client', 'server', 'shared', null]) {
      const list = files.filter((f) => f.side === side);
      if (!list.length) continue;
      out.push(item(side ? sideLabel(side) : 'fora do manifesto', { icon: sideIcon(side), description: `${list.length}`, children: () => list.sort((a, b) => a.rel.localeCompare(b.rel)).map((f) => item(f.rel, { icon: 'file', file: f.path, description: ctx.index.inManifest(f.path, r) ? '' : 'fora do fxmanifest' })) }));
    }
    // Tunnel/Proxy
    const ifaces = [];
    for (const f of files) {
      for (const b of [...f.tunnelBinds.map((x) => ({ ...x, kind: 'Tunnel' })), ...f.proxyAdds.map((x) => ({ ...x, kind: 'Proxy' }))]) {
        const fns = [];
        for (const g of ctx.index.filesOf(r.name, [f.side, 'shared'])) for (const fn of g.functions) if (fn.table === b.table) fns.push({ fn, file: g.path });
        ifaces.push(item(`${b.kind} "${b.iface}"`, { icon: b.kind === 'Tunnel' ? 'arrow-swap' : 'references', description: `${sideLabel(f.side)} · ${b.table} · ${fns.length}`, children: () => fns.map(({ fn, file }) => item(`${fn.name}(${fn.params.join(', ')})`, { icon: 'symbol-method', file, loc: fn.loc })) }));
      }
    }
    if (ifaces.length) out.push(item('Tunnel / Proxy', { icon: 'plug', description: `${ifaces.length}`, children: ifaces }));
    const hs = files.flatMap((f) => f.handlers.filter((h) => h.hasFn).map((h) => ({ ...h, file: f.path, side: f.side })));
    if (hs.length) out.push(item('Eventos', { icon: 'symbol-event', description: `${hs.length}`, children: () => hs.sort((a, b) => a.event.localeCompare(b.event)).map((h) => item(h.event, { icon: h.net ? 'radio-tower' : 'symbol-event', description: `${h.net ? 'rede' : 'local'} · ${sideLabel(h.side)}`, file: h.file, loc: h.loc })) }));
    const ex = files.flatMap((f) => f.exports.map((e) => ({ ...e, file: f.path, side: f.side })));
    if (ex.length) out.push(item('Exports', { icon: 'symbol-method', description: `${ex.length}`, children: () => ex.map((e) => item(`${e.name}(${e.params.join(', ')})`, { icon: 'symbol-function', description: sideLabel(e.side), file: e.file, loc: e.loc })) }));
    const rpc = files.flatMap((f) => f.rpcDefs.map((e) => ({ ...e, file: f.path })));
    if (rpc.length) out.push(item('RPC', { icon: 'shield', description: `${rpc.length}`, children: () => rpc.map((e) => item(e.name, { icon: 'symbol-interface', file: e.file, loc: e.loc })) }));
    const nui = files.flatMap((f) => f.nuiCallbacks.map((e) => ({ ...e, file: f.path })));
    if (nui.length) out.push(item('NUI', { icon: 'browser', description: `${nui.length}`, children: () => nui.map((e) => item(e.name, { icon: 'symbol-event', file: e.file, loc: e.loc })) }));
    const cmds = files.flatMap((f) => f.commands.map((e) => ({ ...e, file: f.path })));
    if (cmds.length) out.push(item('Comandos', { icon: 'terminal', description: `${cmds.length}`, children: () => cmds.map((e) => item('/' + e.name, { icon: 'symbol-key', file: e.file, loc: e.loc })) }));
    return out;
  }
}

class NetworkTree {
  constructor() {
    this._em = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._em.event;
    ctx.emitter.event(() => this._em.fire());
  }
  getTreeItem(t) { return t; }
  getChildren(t) {
    if (t) return typeof t._children === 'function' ? t._children() : t._children || [];
    if (!ctx.index) return [];
    const g = ctx.index.agg();
    const net = [...g.events.entries()].filter(([, e]) => e.handlers.some((h) => h.net) || e.triggers.some((x) => x.target !== 'local'));
    const toServer = net.filter(([, e]) => e.handlers.some((h) => h.net && h.side === 'server'));
    const toClient = net.filter(([, e]) => e.handlers.some((h) => h.net && h.side === 'client'));
    const orphan = net.filter(([, e]) => !e.handlers.length);
    const evItem = ([name, e]) => item(name, {
      icon: 'radio-tower', description: `${e.handlers.length}h · ${e.triggers.length}d`,
      children: () => [
        ...e.handlers.map((h) => item(`handler · ${sideLabel(h.side)}`, { icon: 'symbol-event', description: `${h.resource} :${h.loc.line + 1}`, file: h.file, loc: h.loc })),
        ...e.triggers.map((x) => item(`${x.via} · ${sideLabel(x.side)}`, { icon: 'debug-start', description: `${x.resource} :${x.loc.line + 1}`, file: x.file, loc: x.loc })),
      ],
    });
    const tunnelServer = [];
    for (const [iface, binds] of g.tunnel) {
      for (const b of binds) {
        if (b.side !== 'server') continue;
        const fns = ctx.index.interfaceFunctions('tunnel', iface, 'server');
        tunnelServer.push(item(`"${iface}"`, { icon: 'arrow-swap', description: `${b.resource} · ${fns.size} função(ões)`, children: () => [...fns.entries()].filter(([, d]) => d[0].file).map(([n, d]) => item(`${n}(${(d[0].params || []).join(', ')})`, { icon: 'warning', color: 'list.warningForeground', file: d[0].file, loc: d[0].loc })) }));
      }
    }
    const rpcs = [...g.rpc.entries()].filter(([, r]) => r.defs.length);
    return [
      item('Cliente → servidor (eventos de rede)', { icon: 'server', description: `${toServer.length}`, tooltip: 'Qualquer cliente pode disparar estes eventos: valide tudo no servidor.', children: () => toServer.sort().map(evItem) }),
      item('Servidor → cliente (eventos de rede)', { icon: 'device-desktop', description: `${toClient.length}`, children: () => toClient.sort().map(evItem) }),
      item('Funções Tunnel abertas no servidor', { icon: 'shield', description: `${tunnelServer.length}`, tooltip: 'Funções que qualquer cliente pode chamar via Tunnel.', children: tunnelServer }),
      item('RPC', { icon: 'symbol-interface', description: `${rpcs.length}`, children: () => rpcs.sort((a, b) => a[0].localeCompare(b[0])).map(([name, r]) => item(name, { icon: 'symbol-interface', description: `${r.defs[0].resource} · ${r.calls.length} chamada(s)`, file: r.defs[0].file, loc: r.defs[0].loc })) }),
      item('Disparos sem handler no workspace', { icon: 'question', description: `${orphan.length}`, children: () => orphan.sort().map(evItem) }),
    ];
  }
}

function register(context) {
  context.subscriptions.push(
    vscode.window.createTreeView('vrpexResources', { treeDataProvider: new ResourcesTree(), showCollapseAll: true }),
    vscode.window.createTreeView('vrpexNetwork', { treeDataProvider: new NetworkTree(), showCollapseAll: true }),
  );
}

module.exports = { register };
