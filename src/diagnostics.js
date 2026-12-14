'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { ctx, cfg, profileFor, rangeOf } = require('./ctx');
const { lintFile, DEFAULT_SEVERITY } = require('./lint');
const { addEntry } = require('./manifestEdit');
const T = require('./templates');

const SEV = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
  hint: vscode.DiagnosticSeverity.Hint,
};

let collection;
// os Diagnostic chegam copiados na CodeAction: guarda os dados por arquivo + posição + mensagem
const dataByUri = new Map();
const dkey = (d) => `${d.range.start.line}:${d.range.start.character}:${d.code && d.code.value !== undefined ? d.code.value : d.code}:${d.message}`;

function opts() {
  const c = cfg();
  const p = profileFor('');
  return {
    coreResource: c.get('coreResource', 'vrp'),
    prefix: c.get('profile.bridgeOnly.prefix', ''),
    bridges: c.get('profile.bridgeOnly.bridges', []),
    exempt: c.get('profile.bridgeOnly.exempt', []),
    rpcResource: c.get('profile.rpc.resource', 'rpc_core'),
    trustedParams: c.get('lint.trustedParams', []),
    getUserId: p.getUserId,
  };
}

function toDiagnostics(problems, uriKey) {
  const store = new Map();
  dataByUri.set(uriKey, store);
  const rules = { ...DEFAULT_SEVERITY, ...cfg().get('lint.rules', {}) };
  const out = [];
  for (const p of problems) {
    let sev = rules[p.rule];
    if (sev === 'off') continue;
    if (p.sevOverride && !cfg().get('lint.rules', {})[p.rule]) sev = p.sevOverride;
    const d = new vscode.Diagnostic(rangeOf(p.range), p.message, SEV[sev] ?? vscode.DiagnosticSeverity.Warning);
    d.source = 'vRPex';
    d.code = p.rule;
    if (p.data) store.set(dkey(d), p.data);
    out.push(d);
  }
  return out;
}

function lintText(file, text) {
  if (!ctx.index) return [];
  let info = ctx.index.get(file);
  const res = ctx.index.resourceForPath(file);
  if (!res) return [];
  const base = path.basename(file);
  if (base === 'fxmanifest.lua' || base === '__resource.lua') info = { side: 'manifest', resource: res.name, path: file, rel: base };
  if (!info) return [];
  try { return toDiagnostics(lintFile(ctx.index, info, text, opts()), vscode.Uri.file(file).toString()); } catch (e) { console.error('[vRPex] lint', e); return []; }
}

function lintDocument(doc) {
  if (!collection) return;
  if (doc.languageId !== 'lua' || !cfg().get('lint.enable', true)) { collection.delete(doc.uri); return; }
  collection.set(doc.uri, lintText(doc.uri.fsPath, doc.getText()));
}

async function lintWorkspace(progress) {
  if (!ctx.index || !collection) return 0;
  collection.clear();
  let n = 0;
  const all = [...ctx.index.files.values()].map((i) => i.path);
  for (const r of ctx.index.resources.values()) all.push(r.manifestPath);
  for (const file of all) {
    if (!file.endsWith('.lua')) continue;
    const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file);
    let text;
    try { text = open ? open.getText() : fs.readFileSync(file, 'utf8'); } catch { continue; }
    const diags = lintText(file, text);
    if (diags.length) { collection.set(vscode.Uri.file(file), diags); n += diags.length; }
    if (progress) progress.report({ message: path.basename(file) });
  }
  return n;
}

function relintOpen() {
  if (!cfg().get('lint.enable', true)) { if (collection) collection.clear(); return; }
  if (cfg().get('lint.scope', 'open') === 'workspace') { lintWorkspace(); return; }
  for (const doc of vscode.workspace.textDocuments) if (doc.languageId === 'lua') lintDocument(doc);
}

// ---------- correções rápidas ----------
function mainFileOf(resource, side) {
  const files = ctx.index.filesOf(resource, [side]).map((i) => i.path);
  if (!files.length) return null;
  const pref = files.find((f) => /(^|[\\/])(main|server|client)\.lua$/i.test(f));
  return pref || files[0];
}

async function appendToFile(file, text) {
  const uri = vscode.Uri.file(file);
  const doc = await vscode.workspace.openTextDocument(uri);
  const last = doc.lineAt(doc.lineCount - 1);
  const edit = new vscode.WorkspaceEdit();
  const prefix = last.text.trim() ? '\n' : '';
  edit.insert(uri, last.range.end, prefix + text);
  await vscode.workspace.applyEdit(edit);
  return { uri, line: doc.lineCount };
}

async function editManifest(resourceName, side, value, first) {
  const res = ctx.index.resources.get(resourceName);
  if (!res) return false;
  const uri = vscode.Uri.file(res.manifestPath);
  const doc = await vscode.workspace.openTextDocument(uri);
  const text = doc.getText();
  const next = addEntry(text, side, value, first);
  if (next === text) return true;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), next);
  await vscode.workspace.applyEdit(edit);
  await doc.save();
  ctx.index.update(res.manifestPath, next);
  ctx.emitter.fire();
  return true;
}

class Actions {
  provideCodeActions(doc, range, context) {
    const actions = [];
    for (const d of context.diagnostics) {
      if (d.source !== 'vRPex') continue;
      const store = dataByUri.get(doc.uri.toString());
      const data = store && store.get(dkey(d));
      const mk = (title, command, args) => {
        const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
        a.diagnostics = [d];
        a.command = { command, title, arguments: args };
        return a;
      };
      switch (data && data.fix) {
        case 'addUtils':
          actions.push(mk(`Adicionar "@${cfg().get('coreResource', 'vrp')}/lib/utils.lua" ao fxmanifest`, 'vrpex._fixAddUtils', [data]));
          break;
        case 'addToManifest':
          actions.push(mk(`Adicionar "${data.rel}" ao fxmanifest`, 'vrpex._fixAddToManifest', [data]));
          break;
        case 'createInterfaceFn':
          actions.push(mk(`Criar ${data.name}() no ${data.targetSide === 'server' ? 'servidor' : 'cliente'} (${data.kind === 'tunnel' ? 'Tunnel' : 'Proxy'} "${data.iface}")`, 'vrpex._fixCreateFn', [data]));
          break;
        case 'createHandler':
          actions.push(mk(`Criar handler de "${data.event}" no ${data.target === 'server' ? 'servidor' : 'cliente'}`, 'vrpex._fixCreateHandler', [data]));
          break;
        case 'captureSource': {
          const a = new vscode.CodeAction('Inserir "local source = source"', vscode.CodeActionKind.QuickFix);
          a.diagnostics = [d];
          a.isPreferred = true;
          const line = doc.lineAt(data.line);
          const indent = (/^\s*/.exec(line.text)[0] || '') + '  ';
          a.edit = new vscode.WorkspaceEdit();
          a.edit.insert(doc.uri, new vscode.Position(data.line, data.character), `\n${indent}local source = source`);
          actions.push(a);
          break;
        }
        case 'toRegisterNetEvent': {
          const a = new vscode.CodeAction('Trocar AddEventHandler por RegisterNetEvent', vscode.CodeActionKind.QuickFix);
          a.diagnostics = [d];
          a.isPreferred = true;
          const t = doc.lineAt(data.line).text;
          const col = t.indexOf('AddEventHandler');
          if (col >= 0) {
            a.edit = new vscode.WorkspaceEdit();
            a.edit.replace(doc.uri, new vscode.Range(data.line, col, data.line, col + 'AddEventHandler'.length), 'RegisterNetEvent');
            actions.push(a);
          }
          break;
        }
        default: break;
      }
      // desligar a regra
      const off = new vscode.CodeAction(`Desligar a regra vRPex "${d.code}"`, vscode.CodeActionKind.QuickFix);
      off.diagnostics = [d];
      off.command = { command: 'vrpex._disableRule', title: 'off', arguments: [d.code] };
      actions.push(off);
    }
    return actions;
  }
}

function register(context) {
  collection = vscode.languages.createDiagnosticCollection('vrpex');
  context.subscriptions.push(
    collection,
    vscode.languages.registerCodeActionsProvider({ language: 'lua' }, new Actions(), { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.commands.registerCommand('vrpex._fixAddUtils', async (data) => {
      await editManifest(data.resource, data.side, `@${cfg().get('coreResource', 'vrp')}/lib/utils.lua`, true);
      relintOpen();
    }),
    vscode.commands.registerCommand('vrpex._fixAddToManifest', async (data) => {
      let side = data.side;
      if (side !== 'client' && side !== 'server' && side !== 'shared') {
        const pick = await vscode.window.showQuickPick([{ label: 'client', description: 'client_scripts' }, { label: 'server', description: 'server_scripts' }, { label: 'shared', description: 'shared_scripts' }], { placeHolder: `Em qual lista colocar ${data.rel}?` });
        if (!pick) return;
        side = pick.label;
      }
      await editManifest(data.resource, side, data.rel, false);
      relintOpen();
    }),
    vscode.commands.registerCommand('vrpex._fixCreateFn', async (data) => {
      const g = ctx.index.agg();
      const binds = ((data.kind === 'tunnel' ? g.tunnel : g.proxy).get(data.iface) || []).filter((b) => b.side === data.targetSide || b.side === 'shared');
      const b = binds[0];
      if (!b) { vscode.window.showWarningMessage(`Não achei onde a interface "${data.iface}" é ligada no ${data.targetSide}.`); return; }
      const p = profileFor(b.resource);
      const text = data.kind === 'tunnel' ? T.tunnelFunction(data.targetSide, b.table, data.name, [], p) : T.proxyFunction(b.table, data.name, []);
      const r = await appendToFile(b.file, text);
      const ed = await vscode.window.showTextDocument(r.uri, { preview: false });
      const line = Math.min(ed.document.lineCount - 1, r.line + 3);
      ed.selection = new vscode.Selection(line, 0, line, 0);
      ed.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenter);
    }),
    vscode.commands.registerCommand('vrpex._fixCreateHandler', async (data) => {
      const file = mainFileOf(data.resource, data.target);
      if (!file) { vscode.window.showWarningMessage(`${data.resource} não tem arquivo de ${data.target === 'server' ? 'servidor' : 'cliente'} (crie com "vRPex: Novo script").`); return; }
      const r = await appendToFile(file, T.netHandler(data.target, data.event, [], profileFor(data.resource)));
      const ed = await vscode.window.showTextDocument(r.uri, { preview: false });
      ed.revealRange(new vscode.Range(r.line, 0, r.line + 4, 0), vscode.TextEditorRevealType.InCenter);
    }),
    vscode.commands.registerCommand('vrpex._disableRule', async (rule) => {
      const c = cfg();
      const rules = { ...c.get('lint.rules', {}) };
      rules[rule] = 'off';
      await c.update('lint.rules', rules, vscode.ConfigurationTarget.Workspace);
      relintOpen();
    }),
  );
}

module.exports = { register, lintDocument, lintWorkspace, relintOpen, editManifest, appendToFile, mainFileOf, get collection() { return collection; } };
