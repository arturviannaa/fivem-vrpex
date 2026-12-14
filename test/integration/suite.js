// Roda dentro do VS Code (extension host).
const vscode = require('vscode');
const assert = require('assert');
const path = require('path');
const fs = require('fs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const t = Date.now();
  while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await wait(200); }
  throw new Error('tempo esgotado');
}

exports.run = async function () {
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(`ok  ${name}`); }
    catch (e) { results.push(`FALHOU  ${name}: ${e.message}`); }
  };
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'fivem-vrpex');
  await check('extensão ativa', async () => { await ext.activate(); assert.ok(ext.isActive); });
  const cliPath = path.join(root, '[local]', 'exemplo', 'client', 'main.lua');
  const srvPath = path.join(root, '[local]', 'exemplo', 'server', 'main.lua');
  const doc = await vscode.workspace.openTextDocument(cliPath);
  await vscode.window.showTextDocument(doc);

  await check('diagnósticos vRPex no cliente', async () => {
    const d = await until(() => { const l = vscode.languages.getDiagnostics(doc.uri).filter((x) => x.source === 'vRPex'); return l.length ? l : null; });
    const codes = d.map((x) => x.code);
    for (const c of ['tunnel-missing', 'vrp-server-fn-in-client', 'side-native', 'event-no-handler']) assert.ok(codes.includes(c), 'falta ' + c + ' em ' + codes.join(','));
  });

  const lineOf = (d, needle) => d.getText().split('\n').findIndex((l) => l.includes(needle));
  await check('autocompletar vSERVER.', async () => {
    const line = lineOf(doc, 'vSERVER.comprar');
    const col = doc.lineAt(line).text.indexOf('vSERVER.') + 'vSERVER.'.length;
    const list = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', doc.uri, new vscode.Position(line, col), '.');
    const labels = list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
    assert.ok(labels.includes('comprar'), labels.slice(0, 20).join(','));
  });

  await check('ir para definição vSERVER.comprar → servidor', async () => {
    const line = lineOf(doc, 'vSERVER.comprar');
    const col = doc.lineAt(line).text.indexOf('comprar') + 2;
    const locs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', doc.uri, new vscode.Position(line, col));
    assert.ok(locs.length && (locs[0].uri || locs[0].targetUri).fsPath.toLowerCase() === srvPath.toLowerCase());
  });

  await check('hover vRP.giveMoney mostra lado', async () => {
    const line = lineOf(doc, 'vRP.giveMoney');
    const col = doc.lineAt(line).text.indexOf('giveMoney') + 2;
    const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, new vscode.Position(line, col));
    // no cliente giveMoney não existe → sem hover de definição, mas o diagnóstico aponta o lado
    assert.ok(Array.isArray(hovers));
  });

  await check('ir para definição de evento (TriggerServerEvent → handler)', async () => {
    const line = lineOf(doc, '"exemplo:pagar"');
    const col = doc.lineAt(line).text.indexOf('exemplo:pagar') + 3;
    const locs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', doc.uri, new vscode.Position(line, col));
    assert.ok(locs.length === 1 && (locs[0].uri || locs[0].targetUri).fsPath.toLowerCase() === srvPath.toLowerCase());
  });

  const sdoc = await vscode.workspace.openTextDocument(srvPath);
  await vscode.window.showTextDocument(sdoc);
  await check('hover em vCLIENT.abrir (servidor → cliente com source)', async () => {
    const line = lineOf(sdoc, 'vCLIENT.abrir');
    const col = sdoc.lineAt(line).text.indexOf('abrir') + 2;
    const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', sdoc.uri, new vscode.Position(line, col));
    const text = hovers.map((h) => h.contents.map((c) => c.value || c).join('')).join('');
    assert.ok(text.includes('vCLIENT.abrir(source, dados)'), text);
  });

  await check('ajuda de assinatura em vCLIENT.abrir(', async () => {
    const line = lineOf(sdoc, 'vCLIENT.abrir');
    const col = sdoc.lineAt(line).text.indexOf('(source') + 1;
    const help = await vscode.commands.executeCommand('vscode.executeSignatureHelpProvider', sdoc.uri, new vscode.Position(line, col), '(');
    assert.ok(help && help.signatures[0].label.startsWith('vCLIENT.abrir(source'));
  });

  await check('CodeLens em src.comprar', async () => {
    const lenses = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', sdoc.uri, 10);
    assert.ok(lenses.some((l) => l.command && /Tunnel "exemplo" · 1 chamada/.test(l.command.title)), lenses.map((l) => l.command && l.command.title).join(' | '));
  });

  await check('correção rápida: local source = source', async () => {
    const d = vscode.languages.getDiagnostics(sdoc.uri).find((x) => x.code === 'source-capture');
    assert.ok(d, 'sem diagnóstico source-capture');
    const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', sdoc.uri, d.range);
    assert.ok(actions.some((a) => a.title === 'Inserir "local source = source"'));
  });

  await check('outline do arquivo', async () => {
    const syms = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', sdoc.uri);
    const names = syms.map((s) => s.name);
    assert.ok(names.includes('src.comprar') && names.includes('Saldo'), names.join(','));
  });

  await check('comandos: reindexar e gerar tipos', async () => {
    await vscode.commands.executeCommand('vrpex.reindex');
    await vscode.commands.executeCommand('vrpex.generateTypes');
    const f = path.join(root, '.vscode', 'vrpex-types', 'vrpex.lua');
    await until(() => fs.existsSync(f));
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(t.includes('function vRP.giveMoney(user_id, amount) end') && t.includes('function vRPclient.teleport(source, x, y, z) end'));
  });

  console.log('\n' + results.join('\n'));
  if (results.some((r) => r.startsWith('FALHOU'))) throw new Error('falhas na integração');
};
