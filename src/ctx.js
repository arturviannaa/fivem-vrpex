'use strict';
// Estado compartilhado da extensão + utilidades VS Code.
const vscode = require('vscode');
const path = require('path');
const { Index } = require('./indexer');

const ctx = {
  index: null,
  ready: false,
  emitter: new vscode.EventEmitter(), // dispara quando o índice muda
  output: null,
};

function cfg() { return vscode.workspace.getConfiguration('vrpex'); }

function newIndex() {
  const c = cfg();
  ctx.index = new Index({
    coreResource: c.get('coreResource', 'vrp'),
    exportWrappers: c.get('exportWrappers', []),
    ignore: c.get('ignore', []),
  });
  return ctx.index;
}

// Perfil usado pelos geradores
function profile() {
  const c = cfg();
  const prefix = c.get('profile.bridgeOnly.prefix', '');
  const bridges = c.get('profile.bridgeOnly.bridges', []);
  const rpc = c.get('profile.rpc.enable', false);
  return {
    core: c.get('coreResource', 'vrp'),
    table: c.get('tunnelTable', 'src'),
    serverVar: c.get('serverVar', 'vSERVER'),
    clientVar: c.get('clientVar', 'vCLIENT'),
    prefix,
    bridge: bridges[0] || 'vrp_bridge',
    bridges,
    rpc,
    rpcResource: c.get('profile.rpc.resource', 'rpc_core'),
    getUserId: c.get('profile.getUserId', 'vRP.getUserId(source)'),
    hasPermission: c.get('profile.hasPermission', 'vRP.hasPermission(user_id, "${perm}")'),
    notify: c.get('profile.notify', 'TriggerClientEvent("Notify", source, "${kind}", "${text}", 5000)'),
    bridgeMode: false,
  };
}

// O resource segue o perfil de projeto (ponte + RPC)?
function profileFor(resourceName) {
  const p = profile();
  const exempt = cfg().get('profile.bridgeOnly.exempt', []);
  p.bridgeMode = !!(p.prefix && resourceName && resourceName.startsWith(p.prefix) && !p.bridges.includes(resourceName) && !exempt.includes(resourceName) && p.rpc);
  return p;
}

function pos(l) { return new vscode.Position(l.line, l.character); }
function rangeOf(r) { return new vscode.Range(pos(r.start), pos(r.end)); }
function location(file, loc, range) {
  return new vscode.Location(vscode.Uri.file(file), range ? rangeOf(range) : pos(loc));
}

function sideLabel(side) {
  return { client: 'cliente', server: 'servidor', shared: 'shared', manifest: 'manifesto' }[side] || 'sem lado';
}
function sideIcon(side) {
  return { client: 'device-desktop', server: 'server', shared: 'symbol-namespace', manifest: 'file-code' }[side] || 'question';
}

function rel(file) { return vscode.workspace.asRelativePath(file, false); }

function log(msg) { if (ctx.output) ctx.output.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`); }

function activeInfo() {
  const ed = vscode.window.activeTextEditor;
  if (!ed || !ctx.index) return {};
  const file = ed.document.uri.fsPath;
  const res = ctx.index.resourceForPath(file);
  const side = res ? ctx.index.sideOf(file, res) : null;
  return { ed, file, res, side, info: ctx.index.get(file) };
}

module.exports = { ctx, cfg, newIndex, profile, profileFor, pos, rangeOf, location, sideLabel, sideIcon, rel, log, activeInfo, path };
