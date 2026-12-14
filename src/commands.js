'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { ctx, cfg, profileFor, sideLabel, rel, activeInfo, log } = require('./ctx');
const T = require('./templates');
const D = require('./diagnostics');
const { addEntry } = require('./manifestEdit');

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const opposite = (s) => (s === 'client' ? 'server' : 'client');

async function ask(prompt, value, validate) {
  return vscode.window.showInputBox({ prompt, value, validateInput: validate, ignoreFocusOut: true });
}
const parseParams = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);
const validIdent = (v) => (IDENT.test(v) ? null : 'Use letras, números e _ (sem começar com número).');
const validParams = (v) => (parseParams(v).every((p) => IDENT.test(p) || p === '...') ? null : 'Parâmetros separados por vírgula: a, b, c');

async function refresh() {
  const { buildIndex } = require('./state');
  await buildIndex();
}

async function writeFile(file, content) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, content, 'utf8');
}

async function openAt(file, line) {
  const ed = await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
  if (line != null) {
    const l = Math.max(0, Math.min(ed.document.lineCount - 1, line));
    ed.selection = new vscode.Selection(l, 0, l, 0);
    ed.revealRange(new vscode.Range(l, 0, l, 0), vscode.TextEditorRevealType.InCenter);
  }
  return ed;
}

function resourceFromUri(uri) {
  if (uri && uri.fsPath) return ctx.index.resourceForPath(path.join(uri.fsPath, fs.existsSync(uri.fsPath) && fs.statSync(uri.fsPath).isDirectory() ? 'x' : ''));
  const a = activeInfo();
  return a.res || null;
}

async function pickResource(uri) {
  let res = resourceFromUri(uri);
  if (res) return res;
  const items = [...ctx.index.resources.values()].map((r) => ({ label: r.name, description: rel(r.dir), res: r }));
  const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Qual resource?', matchOnDescription: true });
  return pick && pick.res;
}

async function pickSide(def, placeHolder, withShared = true) {
  const items = [
    { label: '$(device-desktop) cliente', side: 'client' },
    { label: '$(server) servidor', side: 'server' },
  ];
  if (withShared) items.push({ label: '$(symbol-namespace) shared', side: 'shared' });
  items.sort((a, b) => (a.side === def ? -1 : b.side === def ? 1 : 0));
  const p = await vscode.window.showQuickPick(items, { placeHolder });
  return p && p.side;
}

// arquivo de um lado com Tunnel.bindInterface (ou o principal)
function tunnelHost(res, side) {
  for (const i of ctx.index.filesOf(res.name, [side])) {
    const b = i.tunnelBinds.find((x) => x.iface === res.name) || i.tunnelBinds[0];
    if (b) return { file: i.path, table: b.table, iface: b.iface };
  }
  return null;
}

function callerVar(res, side, iface) {
  // variável do lado `side` que aponta para Tunnel(iface)
  for (const i of ctx.index.filesOf(res.name, [side, 'shared'])) {
    const g = i.tunnelGets.find((x) => x.iface === iface);
    if (g) return g.var;
  }
  return null;
}

async function ensureSideFile(res, side) {
  const main = D.mainFileOf(res.name, side);
  if (main) return main;
  const layout = T.LAYOUTS[cfg().get('newResource.layout', 'folders')];
  const relPath = layout[side];
  const file = path.join(res.dir, relPath);
  if (!fs.existsSync(file)) await writeFile(file, T.header(side, res.name, profileFor(res.name)) + '\n');
  if (side !== 'shared') await D.editManifest(res.name, side, `@${cfg().get('coreResource', 'vrp')}/lib/utils.lua`, true);
  await D.editManifest(res.name, side, relPath, false);
  await refresh();
  return file;
}

// garante a ligação Tunnel no lado `side` e devolve { file, table, iface }
async function ensureTunnelHost(res, side) {
  let h = tunnelHost(res, side);
  if (h) return h;
  const file = await ensureSideFile(res, side);
  const p = profileFor(res.name);
  const doc = await vscode.workspace.openTextDocument(file);
  const text = doc.getText();
  const lines = text.split(/\r?\n/);
  let at = 0;
  for (let k = 0; k < lines.length; k++) if (/getInterface|module\s*\(/.test(lines[k])) at = k + 1;
  const varName = side === 'server' ? p.clientVar : p.serverVar;
  const block = `${p.table} = {}\nTunnel.bindInterface("${res.name}", ${p.table})\n${varName} = Tunnel.getInterface("${res.name}")\n`;
  const needsHeader = !/module\s*\(\s*["']/.test(text);
  const edit = new vscode.WorkspaceEdit();
  edit.insert(doc.uri, new vscode.Position(needsHeader ? 0 : at, 0), needsHeader ? T.header(side, res.name, { ...p, bridgeMode: false }) + '\n' : block);
  await vscode.workspace.applyEdit(edit);
  await doc.save();
  ctx.index.update(file, doc.getText());
  return tunnelHost(res, side) || { file, table: p.table, iface: res.name };
}

async function ensureCallerVar(res, side, iface) {
  const v = callerVar(res, side, iface);
  if (v) return v;
  const p = profileFor(res.name);
  const name = side === 'client' ? p.serverVar : p.clientVar;
  const a = activeInfo();
  const file = a.file && a.res && a.res.name === res.name && a.side === side ? a.file : await ensureSideFile(res, side);
  const doc = await vscode.workspace.openTextDocument(file);
  const lines = doc.getText().split(/\r?\n/);
  let at = 0;
  for (let k = 0; k < lines.length; k++) if (/getInterface|module\s*\(/.test(lines[k])) at = k + 1;
  const edit = new vscode.WorkspaceEdit();
  const needsTunnel = !/\bTunnel\s*=/.test(doc.getText());
  const core = cfg().get('coreResource', 'vrp');
  edit.insert(doc.uri, new vscode.Position(at, 0), `${needsTunnel ? `local Tunnel = module("${core}", "lib/Tunnel")\n` : ''}${name} = Tunnel.getInterface("${iface}")\n`);
  await vscode.workspace.applyEdit(edit);
  ctx.index.update(file, doc.getText());
  return name;
}

async function insertAtCursor(text) {
  const ed = vscode.window.activeTextEditor;
  if (!ed) return false;
  const line = ed.document.lineAt(ed.selection.active.line);
  const indent = /^\s*/.exec(line.text)[0];
  const body = text.split('\n').join('\n' + indent);
  await ed.edit((b) => {
    if (line.text.trim()) b.insert(ed.selection.active, body);
    else b.replace(line.range, indent + body);
  });
  return true;
}

// ================= comandos =================

async function newResource(uri) {
  let baseDir = uri && uri.fsPath;
  if (baseDir && fs.existsSync(baseDir) && !fs.statSync(baseDir).isDirectory()) baseDir = path.dirname(baseDir);
  if (!baseDir) {
    const roots = vscode.workspace.workspaceFolders || [];
    const cats = new Map();
    for (const r of ctx.index.resources.values()) cats.set(path.dirname(r.dir), true);
    const items = [...cats.keys()].map((d) => ({ label: rel(d) || d, dir: d }));
    items.unshift({ label: '$(folder-opened) Escolher pasta...', dir: null });
    const pick = items.length > 1 ? await vscode.window.showQuickPick(items, { placeHolder: 'Onde criar o resource?' }) : items[0];
    if (!pick) return;
    if (!pick.dir) {
      const sel = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, defaultUri: roots[0] && roots[0].uri, openLabel: 'Criar aqui' });
      if (!sel) return;
      baseDir = sel[0].fsPath;
    } else baseDir = pick.dir;
  }
  const name = await ask('Nome do resource (vira o nome da pasta)', '', (v) => (/^[a-z0-9_\-]+$/i.test(v) ? (fs.existsSync(path.join(baseDir, v)) ? 'Já existe uma pasta com esse nome.' : null) : 'Use letras, números, _ e -'));
  if (!name) return;
  const p0 = profileFor(name);
  const kinds = [
    { label: '$(plug) vRPex clássico', description: 'Tunnel + Proxy, cliente e servidor', kind: 'classic' },
    { label: '$(file-code) Standalone', description: 'sem vRP', kind: 'standalone' },
  ];
  if (p0.prefix && p0.rpc) kinds.unshift({ label: `$(shield) Projeto (${p0.prefix}*)`, description: `sem vRP direto: exports.${p0.bridge} + RPC ${p0.rpcResource}`, kind: 'project' });
  const kind = await vscode.window.showQuickPick(kinds, { placeHolder: 'Modelo' });
  if (!kind) return;
  const feats = await vscode.window.showQuickPick([
    { label: 'Cliente', picked: true, id: 'client' },
    { label: 'Servidor', picked: true, id: 'server' },
    { label: 'Config compartilhada', picked: true, id: 'shared' },
    { label: 'NUI (HTML/CSS/JS)', picked: false, id: 'nui' },
  ], { canPickMany: true, placeHolder: 'O que o resource terá?' });
  if (!feats) return;
  const has = new Set(feats.map((f) => f.id));
  const layoutPick = await vscode.window.showQuickPick(Object.entries(T.LAYOUTS).map(([k, v]) => ({ label: k, description: `${v.client} · ${v.server} · ${v.shared}`, k })).sort((x, y) => (x.k === cfg().get('newResource.layout', 'folders') ? -1 : y.k === cfg().get('newResource.layout', 'folders') ? 1 : 0)), { placeHolder: 'Organização dos arquivos' });
  if (!layoutPick) return;
  const layout = T.LAYOUTS[layoutPick.k];
  const c = cfg();
  const core = c.get('coreResource', 'vrp');
  const p = { ...p0, bridgeMode: kind.kind === 'project' };
  const usesVrp = kind.kind === 'classic';
  const deps = [];
  if (kind.kind === 'classic') deps.push(core);
  if (kind.kind === 'project') { deps.push(p.rpcResource); if (p.bridge) deps.push(p.bridge); }
  const dir = path.join(baseDir, name);
  const files = {};
  const m = { name, fxVersion: c.get('newResource.fxVersion', 'cerulean'), lua54: c.get('newResource.lua54', true), author: c.get('newResource.author', ''), description: '', dependencies: deps, nui: has.has('nui'), shared: [], client: [], server: [] };
  if (has.has('shared')) { m.shared.push(layout.shared); files[layout.shared] = T.sharedConfig(); }
  if (has.has('client') || has.has('nui')) {
    if (usesVrp) m.client.push(`@${core}/lib/utils.lua`);
    m.client.push(layout.client);
    files[layout.client] = kind.kind === 'standalone' ? standaloneClient(name, has.has('nui')) : T.clientMain(name, p, { nui: has.has('nui') });
  }
  if (has.has('server')) {
    if (usesVrp) m.server.push(`@${core}/lib/utils.lua`);
    m.server.push(layout.server);
    files[layout.server] = kind.kind === 'standalone' ? `-- ${name} (servidor)\n` : T.serverMain(name, p);
  }
  if (has.has('nui')) Object.assign(files, T.nuiFiles(name));
  files['fxmanifest.lua'] = T.manifest(m);
  for (const [f, content] of Object.entries(files)) await writeFile(path.join(dir, f), content);
  await refresh();
  const first = files[layout.server] ? path.join(dir, layout.server) : path.join(dir, 'fxmanifest.lua');
  await openAt(first, 0);
  const restart = cfg().get('restart.command', '');
  vscode.window.showInformationMessage(`Resource "${name}" criado em ${rel(dir)}. Lembre de dar "ensure ${name}" no server.cfg.`, ...(restart ? ['Iniciar agora'] : [])).then((b) => { if (b) restartResource(vscode.Uri.file(dir)); });
}

function standaloneClient(name, nui) {
  const p = { table: 'src', serverVar: 'vSERVER', clientVar: 'vCLIENT', core: 'vrp', bridgeMode: false };
  return nui ? T.clientMain(name, p, { nui: true }).replace(/^[\s\S]*?(?=-{20,}\n-- NUI)/, `-- ${name} (cliente)\n`) : `-- ${name} (cliente)\n\nCreateThread(function()\n  while true do\n    Wait(1000)\n  end\nend)\n`;
}

async function newScript(uri) {
  const res = await pickResource(uri);
  if (!res) { vscode.window.showWarningMessage('Nenhum resource (fxmanifest.lua) encontrado para esta pasta.'); return; }
  const a = activeInfo();
  const side = await pickSide(a.side === 'server' ? 'server' : 'client', `Novo script em ${res.name}`);
  if (!side) return;
  let folder = '';
  if (uri && uri.fsPath && fs.existsSync(uri.fsPath) && fs.statSync(uri.fsPath).isDirectory()) folder = path.relative(res.dir, uri.fsPath).replace(/\\/g, '/');
  if (!folder) folder = path.dirname(T.LAYOUTS[cfg().get('newResource.layout', 'folders')][side]).replace(/^\.$/, '');
  const relPath = await ask('Caminho do arquivo (relativo ao resource)', `${folder ? folder + '/' : ''}${side === 'shared' ? 'config' : 'novo'}.lua`, (v) => (/\.lua$/.test(v) ? (fs.existsSync(path.join(res.dir, v)) ? 'Arquivo já existe.' : null) : 'Termine com .lua'));
  if (!relPath) return;
  const file = path.join(res.dir, relPath);
  const p = profileFor(res.name);
  // só põe o cabeçalho completo se o lado ainda não liga o vRP
  const sideHasHeader = ctx.index.filesOf(res.name, [side]).some((i) => i.modules.length || i.tunnelBinds.length);
  const content = side === 'shared' ? T.header('shared', res.name, p) : sideHasHeader ? `-- ${res.name} (${sideLabel(side)})\n\n` : T.header(side, res.name, p) + '\n';
  await writeFile(file, content);
  if (side !== 'shared' && !p.bridgeMode) await D.editManifest(res.name, side, `@${cfg().get('coreResource', 'vrp')}/lib/utils.lua`, true);
  await D.editManifest(res.name, side, relPath.replace(/\\/g, '/'), false);
  await refresh();
  await openAt(file, content.split('\n').length);
}

async function addToManifest(uri, uris) {
  const list = (uris && uris.length ? uris : [uri || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri)]).filter(Boolean);
  if (!list.length) return;
  for (const u of list) {
    const res = ctx.index.resourceForPath(u.fsPath);
    if (!res) { vscode.window.showWarningMessage(`${path.basename(u.fsPath)} não está dentro de um resource.`); continue; }
    const r = path.relative(res.dir, u.fsPath).replace(/\\/g, '/');
    const guess = require('./manifest').sideFromPath(r);
    const side = await pickSide(guess || 'client', `Adicionar ${r} em qual lista do fxmanifest?`);
    if (!side) return;
    await D.editManifest(res.name, side, r, false);
    if (side !== 'shared') {
      const text = fs.readFileSync(u.fsPath, 'utf8');
      if (/module\s*\(\s*["']/.test(text)) await D.editManifest(res.name, side, `@${cfg().get('coreResource', 'vrp')}/lib/utils.lua`, true);
    }
    ctx.index.update(u.fsPath, fs.readFileSync(u.fsPath, 'utf8'));
  }
  ctx.emitter.fire();
  D.relintOpen();
  vscode.window.setStatusBarMessage('$(check) fxmanifest atualizado', 3000);
}

async function openManifest(uri) {
  const res = await pickResource(uri);
  if (res) await openAt(res.manifestPath);
}

async function insertHeader() {
  const a = activeInfo();
  if (!a.ed || !a.res) return;
  let side = a.side;
  if (side !== 'client' && side !== 'server') side = await pickSide('client', 'Cabeçalho de qual lado?', false);
  if (!side) return;
  const p = profileFor(a.res.name);
  await a.ed.edit((b) => b.insert(new vscode.Position(0, 0), T.header(side, a.res.name, p) + '\n'));
  if (!p.bridgeMode) await D.editManifest(a.res.name, side, `@${cfg().get('coreResource', 'vrp')}/lib/utils.lua`, true);
}

async function goToOtherSide() {
  const a = activeInfo();
  if (!a.res) return;
  const target = a.side === 'client' ? 'server' : a.side === 'server' ? 'client' : 'client';
  const files = ctx.index.filesOf(a.res.name, [target]).map((i) => i.path);
  if (!files.length) {
    const b = await vscode.window.showInformationMessage(`${a.res.name} não tem script de ${sideLabel(target)}.`, 'Criar');
    if (b) await newScript(vscode.Uri.file(a.res.dir));
    return;
  }
  // mesmo nome de arquivo do outro lado (client/ferimentos.lua ↔ server/ferimentos.lua)
  const base = path.basename(a.file);
  const same = files.find((f) => path.basename(f) === base);
  if (same || files.length === 1) return openAt(same || files[0]);
  const pick = await vscode.window.showQuickPick(files.map((f) => ({ label: path.basename(f), description: path.relative(a.res.dir, f), f })), { placeHolder: `Scripts de ${sideLabel(target)} de ${a.res.name}` });
  if (pick) await openAt(pick.f);
}

async function direction(side, labelToServer, labelToClient) {
  const items = [
    { label: `$(arrow-right) ${labelToServer}`, target: 'server' },
    { label: `$(arrow-left) ${labelToClient}`, target: 'client' },
  ];
  if (side === 'server') items.reverse();
  const p = await vscode.window.showQuickPick(items, { placeHolder: 'Direção' });
  return p && p.target;
}

async function createTunnelFunction() {
  const a = activeInfo();
  const res = a.res || (await pickResource());
  if (!res) return;
  const p = profileFor(res.name);
  if (p.bridgeMode) {
    const b = await vscode.window.showWarningMessage(`Em ${res.name} o padrão do projeto é RPC (Tunnel no servidor é evento aberto). Criar RPC?`, 'Criar RPC', 'Criar Tunnel mesmo assim');
    if (b === 'Criar RPC') return createRpc();
    if (!b) return;
  }
  const target = await direction(a.side, 'Cliente chama o servidor (define no servidor)', 'Servidor chama o cliente (define no cliente)');
  if (!target) return;
  const name = await ask(`Nome da função (${target === 'server' ? 'no servidor' : 'no cliente'})`, '', validIdent);
  if (!name) return;
  const params = parseParams(await ask('Parâmetros (opcional): a, b, c', '', validParams));
  const caller = opposite(target);
  const host = await ensureTunnelHost(res, target);
  const hostInfo = ctx.index.get(host.file);
  if (hostInfo && hostInfo.functions.some((f) => f.table === host.table && f.name === name)) {
    vscode.window.showWarningMessage(`${host.table}.${name} já existe em ${rel(host.file)}.`);
    return openAt(host.file, hostInfo.functions.find((f) => f.name === name).loc.line);
  }
  const callVar = await ensureCallerVar(res, caller, host.iface);
  const fnText = T.tunnelFunction(target, host.table, name, params, p);
  const r = await D.appendToFile(host.file, fnText);
  await vscode.workspace.openTextDocument(host.file).then((d) => d.save());
  const call = T.tunnelCall(target, name, params, { ...p, serverVar: target === 'server' ? callVar : p.serverVar, clientVar: target === 'client' ? callVar : p.clientVar });
  let inserted = false;
  if (a.ed && a.res && a.res.name === res.name && a.side === caller) inserted = await insertAtCursor(call);
  else await vscode.env.clipboard.writeText(call);
  await refresh();
  const msg = inserted ? `${host.table}.${name} criada em ${rel(host.file)}; chamada inserida aqui.` : `${host.table}.${name} criada em ${rel(host.file)}. Chamada copiada: ${call}`;
  vscode.window.showInformationMessage(msg, 'Abrir função').then((b) => { if (b) openAt(host.file, r.line + 3); });
}

async function createProxyFunction() {
  const a = activeInfo();
  const res = a.res || (await pickResource());
  if (!res) return;
  const side = a.side === 'client' ? 'client' : 'server';
  let host = null;
  for (const i of ctx.index.filesOf(res.name, [side])) if (i.proxyAdds.length) { host = { file: i.path, table: i.proxyAdds[0].table, iface: i.proxyAdds[0].iface }; break; }
  if (!host) {
    const file = await ensureSideFile(res, side);
    const doc = await vscode.workspace.openTextDocument(file);
    const lines = doc.getText().split(/\r?\n/);
    let at = 0;
    for (let k = 0; k < lines.length; k++) if (/getInterface|module\s*\(/.test(lines[k])) at = k + 1;
    const core = cfg().get('coreResource', 'vrp');
    const needsProxy = !/\bProxy\s*=/.test(doc.getText());
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(at, 0), `${needsProxy ? `local Proxy = module("${core}", "lib/Proxy")\n` : ''}API = {}\nProxy.addInterface("${res.name}", API)\n`);
    await vscode.workspace.applyEdit(edit);
    await doc.save();
    host = { file, table: 'API', iface: res.name };
  }
  const name = await ask(`Nome da função (Proxy "${host.iface}")`, '', validIdent);
  if (!name) return;
  const params = parseParams(await ask('Parâmetros (opcional): a, b, c', '', validParams));
  const r = await D.appendToFile(host.file, T.proxyFunction(host.table, name, params));
  await vscode.workspace.openTextDocument(host.file).then((d) => d.save());
  const usage = `local ${host.iface.replace(/\W/g, '_')} = Proxy.getInterface("${host.iface}")\n${host.iface.replace(/\W/g, '_')}.${name}(${params.join(', ')})`;
  await vscode.env.clipboard.writeText(usage);
  await refresh();
  vscode.window.showInformationMessage(`${host.table}.${name} criada (Proxy "${host.iface}"). Uso copiado para a área de transferência.`, 'Abrir').then((b) => { if (b) openAt(host.file, r.line + 2); });
}

async function createNetEvent() {
  const a = activeInfo();
  const res = a.res || (await pickResource());
  if (!res) return;
  const target = await direction(a.side, 'Cliente → servidor (TriggerServerEvent)', 'Servidor → cliente (TriggerClientEvent)');
  if (!target) return;
  const ev = await ask('Nome do evento', `${res.name}:`, (v) => (/^[\w:.\-/]+$/.test(v) && !v.endsWith(':') ? null : 'Ex.: meu_resource:abrirMenu'));
  if (!ev) return;
  const params = parseParams(await ask('Parâmetros (opcional): a, b', '', validParams));
  const p = profileFor(res.name);
  const file = await ensureSideFile(res, target);
  const r = await D.appendToFile(file, T.netHandler(target, ev, params, p));
  await vscode.workspace.openTextDocument(file).then((d) => d.save());
  const trig = T.netTrigger(target, ev, params);
  let inserted = false;
  if (a.ed && a.res && a.res.name === res.name && a.side === opposite(target)) inserted = await insertAtCursor(trig);
  else await vscode.env.clipboard.writeText(trig);
  await refresh();
  vscode.window.showInformationMessage(`Handler de "${ev}" criado em ${rel(file)}.${inserted ? ' Disparo inserido aqui.' : ' Disparo copiado.'}`, 'Abrir handler').then((b) => { if (b) openAt(file, r.line + 1); });
}

async function createRpc() {
  const a = activeInfo();
  const res = a.res || (await pickResource());
  if (!res) return;
  const p = profileFor(res.name);
  if (!cfg().get('profile.rpc.enable', false)) {
    const b = await vscode.window.showInformationMessage('O RPC é um recurso de perfil (RegisterRPC/Call com rate limit). Ligar para este workspace?', 'Ligar', 'Cancelar');
    if (b !== 'Ligar') return;
    await cfg().update('profile.rpc.enable', true, vscode.ConfigurationTarget.Workspace);
  }
  const name = await ask('Nome do RPC', `${res.name}:`, (v) => (/^[\w:.\-]+$/.test(v) && !v.endsWith(':') ? null : 'Ex.: garagem:retirar'));
  if (!name) return;
  const file = await ensureSideFile(res, 'server');
  const r = await D.appendToFile(file, T.rpcHandler(name, p));
  await vscode.workspace.openTextDocument(file).then((d) => d.save());
  const call = T.rpcCall(name, p);
  let inserted = false;
  if (a.ed && a.res && a.res.name === res.name && a.side === 'client') inserted = await insertAtCursor(call);
  else await vscode.env.clipboard.writeText(call);
  await refresh();
  vscode.window.showInformationMessage(`RPC "${name}" criado em ${rel(file)}.${inserted ? ' Chamada inserida aqui.' : ' Chamada copiada.'}`, 'Abrir').then((b) => { if (b) openAt(file, r.line + 2); });
}

async function createNuiCallback() {
  const a = activeInfo();
  const res = a.res || (await pickResource());
  if (!res) return;
  const name = await ask('Nome do callback NUI', '', (v) => (/^[\w:.\-]+$/.test(v) ? null : 'Ex.: comprar'));
  if (!name) return;
  let file = a.side === 'client' && a.res && a.res.name === res.name ? a.file : null;
  if (!file) file = await ensureSideFile(res, 'client');
  if (file === a.file) await insertAtCursor(T.nuiCallback(name).trim());
  else { await D.appendToFile(file, T.nuiCallback(name)); await vscode.workspace.openTextDocument(file).then((d) => d.save()); }
  await vscode.env.clipboard.writeText(T.nuiFetchJs(name));
  await refresh();
  vscode.window.showInformationMessage(`RegisterNUICallback("${name}") criado. O fetch do JS foi copiado para a área de transferência.`);
}

async function createExport() {
  const a = activeInfo();
  if (!a.ed || !a.res) { vscode.window.showWarningMessage('Abra um arquivo do resource.'); return; }
  const name = await ask('Nome do export', '', validIdent);
  if (!name) return;
  const params = parseParams(await ask('Parâmetros (opcional)', '', validParams));
  await insertAtCursor(T.exportDef(name, params).trim());
  const usage = `exports.${a.res.name}:${name}(${params.join(', ')})`;
  await vscode.env.clipboard.writeText(usage);
  vscode.window.setStatusBarMessage(`$(clippy) ${usage} copiado`, 5000);
}

async function createCommand() {
  const a = activeInfo();
  if (!a.ed || !a.res) return;
  const name = await ask('Nome do comando (sem /)', '', (v) => (/^[\w\-]+$/.test(v) ? null : 'Letras, números, _ e -'));
  if (!name) return;
  const perm = await ask('Permissão exigida (vazio = qualquer um)', '');
  if (perm === undefined) return;
  if (a.side === 'client') {
    await insertAtCursor(`RegisterCommand("${name}", function(source, args, rawCommand)\n\nend)`);
  } else {
    await insertAtCursor(T.command(name, perm, profileFor(a.res.name)).trim());
  }
}

let terminal;
async function restartResource(uri) {
  const res = await pickResource(uri);
  if (!res) return;
  let cmd = cfg().get('restart.command', '');
  if (!cmd) {
    const pick = await vscode.window.showQuickPick([
      { label: 'ensure {resource}', description: 'digitar no console do FXServer aberto num terminal' },
      { label: 'restart {resource}', description: 'console do FXServer (cuidado com dependentes)' },
      { label: 'Outro...', description: 'ex.: ssh minha-vps "..."' },
    ], { placeHolder: 'Como reiniciar um resource? (fica salvo nas configurações do workspace)' });
    if (!pick) return;
    cmd = pick.label === 'Outro...' ? await ask('Comando ({resource} = nome do resource)', 'ensure {resource}') : pick.label;
    if (!cmd) return;
    await cfg().update('restart.command', cmd, vscode.ConfigurationTarget.Workspace);
  }
  if (cfg().get('restart.saveBefore', true)) await vscode.workspace.saveAll(false);
  const text = cmd.split('{resource}').join(res.name);
  const tname = cfg().get('restart.terminalName', 'vRPex');
  terminal = vscode.window.terminals.find((t) => t.name === tname) || (terminal && terminal.exitStatus === undefined ? terminal : null);
  if (!terminal) terminal = vscode.window.createTerminal(tname);
  terminal.show(true);
  terminal.sendText(text, true);
  log(`reiniciar: ${text}`);
  vscode.window.setStatusBarMessage(`$(debug-restart) ${text}`, 4000);
}

async function quickSearch() {
  if (!ctx.index) return;
  const g = ctx.index.agg();
  const items = [];
  const sep = (label) => items.push({ label, kind: vscode.QuickPickItemKind.Separator });
  sep('Eventos');
  for (const [name, e] of g.events) {
    const h = e.handlers[0] || e.triggers[0];
    if (!h) continue;
    items.push({ label: `$(${e.handlers.some((x) => x.net) ? 'radio-tower' : 'symbol-event'}) ${name}`, description: [...new Set(e.handlers.map((x) => sideLabel(x.side)))].join('+') || 'só disparos', detail: `${e.handlers.length} handler · ${e.triggers.length} disparo · ${h.resource}`, target: h });
  }
  sep('Funções Tunnel / Proxy');
  for (const i of ctx.index.files.values()) {
    for (const f of i.functions) {
      const b = ctx.index.bindingOf(i, f.table);
      if (!b) continue;
      items.push({ label: `$(${b.kind === 'tunnel' ? 'arrow-swap' : 'references'}) ${f.table}.${f.name}`, description: `${b.kind} "${b.iface}" · ${sideLabel(i.side)}`, detail: `(${f.params.join(', ')}) · ${rel(i.path)}`, target: { file: i.path, loc: f.loc } });
    }
  }
  sep('Exports');
  for (const [res, m] of g.exports) for (const [name, e] of m) items.push({ label: `$(symbol-method) exports.${res}:${name}`, description: sideLabel(e.side), detail: `(${e.params.join(', ')})`, target: e });
  sep('RPC');
  for (const [name, r] of g.rpc) if (r.defs[0]) items.push({ label: `$(shield) ${name}`, description: r.defs[0].resource, detail: `${r.calls.length} chamada(s)`, target: r.defs[0] });
  sep('NUI');
  for (const [res, m] of g.nui) for (const [name, n] of m) if (n.defs[0]) items.push({ label: `$(browser) ${name}`, description: res, target: n.defs[0] });
  const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Procurar evento, função Tunnel/Proxy, export, RPC ou callback NUI', matchOnDescription: true, matchOnDetail: true });
  if (pick && pick.target) await openAt(pick.target.file, pick.target.loc.line);
}

async function showSideInfo() {
  const a = activeInfo();
  if (!a.res) { vscode.window.showInformationMessage('Este arquivo não está dentro de um resource (fxmanifest.lua).'); return; }
  const inMan = ctx.index.inManifest(a.file, a.res);
  vscode.window.showInformationMessage(`${a.res.name} · ${sideLabel(a.side)}${inMan ? '' : ' · fora do fxmanifest'} · fx_version ${a.res.manifest.fxVersion || '?'}${a.res.manifest.lua54 ? ' · lua54' : ''}`);
}

function register(context) {
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, async (...args) => {
    try { if (!ctx.index) await refresh(); return await fn(...args); } catch (e) { log(`${id}: ${e.stack || e}`); vscode.window.showErrorMessage(`vRPex: ${e.message || e}`); }
  }));
  reg('vrpex.newResource', newResource);
  reg('vrpex.newScript', newScript);
  reg('vrpex.addToManifest', addToManifest);
  reg('vrpex.openManifest', openManifest);
  reg('vrpex.insertHeader', insertHeader);
  reg('vrpex.goToOtherSide', goToOtherSide);
  reg('vrpex.createTunnelFunction', createTunnelFunction);
  reg('vrpex.createProxyFunction', createProxyFunction);
  reg('vrpex.createNetEvent', createNetEvent);
  reg('vrpex.createRpc', createRpc);
  reg('vrpex.createNuiCallback', createNuiCallback);
  reg('vrpex.createExport', createExport);
  reg('vrpex.createCommand', createCommand);
  reg('vrpex.restartResource', restartResource);
  reg('vrpex.quickSearch', quickSearch);
  reg('vrpex.showSideInfo', showSideInfo);
  reg('vrpex.openLocation', (file, line) => openAt(file, line));
  reg('vrpex.reindex', async () => { await refresh(); D.relintOpen(); vscode.window.setStatusBarMessage(`$(check) vRPex: ${ctx.index.resources.size} resources indexados`, 3000); });
  reg('vrpex.lintWorkspace', async () => {
    const n = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'vRPex: verificando resources' }, (pr) => D.lintWorkspace(pr));
    vscode.commands.executeCommand('workbench.actions.view.problems');
    vscode.window.setStatusBarMessage(`$(checklist) vRPex: ${n} aviso(s)`, 5000);
  });
}

module.exports = { register, refresh, restartResource, newResource, openAt };
