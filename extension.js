'use strict';
// FiveM vRPex — ponto de entrada.
const vscode = require('vscode');
const path = require('path');
const { ctx, cfg, sideLabel, sideIcon, log } = require('./src/ctx');
const { buildIndex } = require('./src/state');
const providers = require('./src/providers');
const diagnostics = require('./src/diagnostics');
const commands = require('./src/commands');
const tree = require('./src/tree');
const types = require('./src/types');

let status;
const timers = new Map();

function debounce(key, ms, fn) {
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => { timers.delete(key); fn(); }, ms));
}

function updateStatus() {
  const ed = vscode.window.activeTextEditor;
  if (!status) return;
  if (!ed || !ctx.index || ed.document.languageId !== 'lua') { status.hide(); vscode.commands.executeCommand('setContext', 'vrpex.isResourceFile', false); return; }
  const file = ed.document.uri.fsPath;
  const res = ctx.index.resourceForPath(file);
  if (!res) { status.hide(); vscode.commands.executeCommand('setContext', 'vrpex.isResourceFile', false); return; }
  const side = ctx.index.sideOf(file, res);
  const inMan = side === 'manifest' || ctx.index.inManifest(file, res);
  status.text = `$(${sideIcon(side)}) ${sideLabel(side)} · ${res.name}${inMan ? '' : ' $(warning)'}`;
  status.tooltip = `vRPex: ${res.name} (${sideLabel(side)})${inMan ? '' : '\nArquivo fora do fxmanifest: não é carregado'}\nClique: ir para o outro lado (Ctrl+Alt+O)`;
  status.show();
  vscode.commands.executeCommand('setContext', 'vrpex.isResourceFile', true);
}

async function activate(context) {
  ctx.output = vscode.window.createOutputChannel('vRPex');
  context.subscriptions.push(ctx.output);
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'vrpex.goToOtherSide';
  context.subscriptions.push(status);

  providers.register(context);
  diagnostics.register(context);
  commands.register(context);
  tree.register(context);
  context.subscriptions.push(vscode.commands.registerCommand('vrpex.generateTypes', async () => {
    try { if (!ctx.index) await buildIndex(); await types.generateTypes(); } catch (e) { vscode.window.showErrorMessage(`vRPex: ${e.message}`); }
  }));

  // documento aberto/alterado: reindexa o arquivo (sem salvar) e relinta
  const onDoc = (doc) => {
    if (!ctx.index || doc.uri.scheme !== 'file') return;
    if (doc.languageId !== 'lua' && !/\.(js|ts|jsx|tsx|svelte|vue|html)$/i.test(doc.uri.fsPath)) return;
    debounce(doc.uri.toString(), 350, () => {
      ctx.index.update(doc.uri.fsPath, doc.getText());
      if (doc.languageId === 'lua') diagnostics.lintDocument(doc);
      debounce('__emit', 600, () => { ctx.emitter.fire(); updateStatus(); });
    });
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => onDoc(e.document)),
    vscode.workspace.onDidOpenTextDocument((d) => { if (ctx.index && d.languageId === 'lua') diagnostics.lintDocument(d); }),
    vscode.workspace.onDidCloseTextDocument((d) => {
      if (diagnostics.collection && cfg().get('lint.scope', 'open') === 'open') diagnostics.collection.delete(d.uri);
    }),
    vscode.window.onDidChangeActiveTextEditor(updateStatus),
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (!e.affectsConfiguration('vrpex')) return;
      if (e.affectsConfiguration('vrpex.ignore') || e.affectsConfiguration('vrpex.coreResource') || e.affectsConfiguration('vrpex.exportWrappers')) await buildIndex();
      diagnostics.relintOpen();
      ctx.emitter.fire();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => buildIndex().then(() => diagnostics.relintOpen())),
  );

  // arquivos criados/apagados/renomeados fora do editor
  const watcher = vscode.workspace.createFileSystemWatcher('**/*.{lua,js,ts,svelte,vue,html}');
  const rebuildSoon = () => debounce('__rebuild', 1500, () => buildIndex().then(() => { diagnostics.relintOpen(); updateStatus(); }));
  watcher.onDidCreate((u) => {
    const b = path.basename(u.fsPath);
    if (b === 'fxmanifest.lua' || b === '__resource.lua') return rebuildSoon();
    if (ctx.index && ctx.index.resourceForPath(u.fsPath)) {
      require('fs').promises.readFile(u.fsPath, 'utf8').then((t) => { ctx.index.update(u.fsPath, t); debounce('__emit', 600, () => ctx.emitter.fire()); }).catch(() => {});
    }
  });
  watcher.onDidDelete((u) => {
    const b = path.basename(u.fsPath);
    if (b === 'fxmanifest.lua' || b === '__resource.lua') return rebuildSoon();
    if (ctx.index) { ctx.index.remove(u.fsPath); debounce('__emit', 600, () => ctx.emitter.fire()); }
  });
  watcher.onDidChange((u) => {
    const open = vscode.workspace.textDocuments.some((d) => d.uri.fsPath === u.fsPath);
    if (open || !ctx.index) return; // documentos abertos já são atualizados pelo editor
    require('fs').promises.readFile(u.fsPath, 'utf8').then((t) => { ctx.index.update(u.fsPath, t); debounce('__emit', 600, () => ctx.emitter.fire()); }).catch(() => {});
  });
  context.subscriptions.push(watcher);

  await buildIndex();
  diagnostics.relintOpen();
  updateStatus();
  log('FiveM vRPex ativo');
}

function deactivate() { for (const t of timers.values()) clearTimeout(t); }

module.exports = { activate, deactivate };
