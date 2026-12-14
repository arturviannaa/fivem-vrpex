'use strict';
// Gera definições ---@meta para o Lua Language Server (sumneko) a partir do índice.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { ctx, cfg } = require('./ctx');

const luaId = (s) => s.replace(/[^\w]/g, '_');
const docLines = (doc) => (doc ? doc.split('\n').map((l) => `---${l}`).join('\n') + '\n' : '');
const paramName = (p) => (p === '...' ? '...' : luaId(p));

function fnBlock(owner, name, params, doc, extraFirst) {
  const ps = [...(extraFirst ? [extraFirst] : []), ...params].map(paramName);
  let s = docLines(doc);
  for (const p of ps) if (p !== '...') s += `---@param ${p} any\n`;
  s += '---@return any\n';
  s += `function ${owner}.${name}(${ps.join(', ')}) end\n\n`;
  return s;
}

function build() {
  const idx = ctx.index;
  const core = cfg().get('coreResource', 'vrp');
  let out = `---@meta
-- Gerado pela extensão FiveM vRPex (${new Date().toISOString().slice(0, 10)}). Não edite: rode "vRPex: Gerar tipos" de novo.

---@type boolean
SERVER = false
---@type boolean
CLIENT = false

---Carrega um arquivo Lua de outro resource (cache por resource). module("caminho") usa o resource atual.
---@param rsc string
---@param path? string
---@return any
function module(rsc, path) end

---Promise simples do vRP: local r = async(); r(valor); r:wait()  |  async(fn) roda numa thread.
---@param func? function
---@return any
function async(func) end

---@param v any
---@return integer
function parseInt(v) end
---@param v any
---@return number
function parseDouble(v) end
---@param v any
---@return number
function parseFloat(v) end
---@param str string
---@param chars string
---@param allow_policy boolean
---@return string
function sanitizeString(str, chars, allow_policy) end
---@param str string
---@param sep string
---@return string[]
function splitString(str, sep) end
---@param list string[]
---@param sep string
---@return string
function joinStrings(list, sep) end

---@class vRPexTunnel
Tunnel = {}
---Expõe as funções de \`t\` para o OUTRO lado. No servidor: qualquer cliente pode chamá-las.
---@param name string
---@param t table
function Tunnel.bindInterface(name, t) end
---Interface do outro lado. f(...) espera retorno; _f(...) não espera. Servidor → cliente: f(source, ...).
---@param name string
---@param identifier? string
---@return table
function Tunnel.getInterface(name, identifier) end
---@param name string
---@param delay integer
function Tunnel.setDestDelay(name, delay) end

---@class vRPexProxy
Proxy = {}
---Expõe \`t\` para outros resources do MESMO lado.
---@param name string
---@param t table
function Proxy.addInterface(name, t) end
---Interface de outro resource do mesmo lado. Tabelas retornadas são CÓPIAS.
---@param name string
---@param identifier? string
---@return table
function Proxy.getInterface(name, identifier) end

`;
  // vRP (servidor + cliente juntos: o LS não sabe o lado do arquivo)
  out += '---@class vRP\nvRP = {}\n\n';
  const seen = new Set();
  for (const side of ['server', 'client']) {
    for (const [name, defs] of idx.interfaceFunctions('proxy', 'vRP', side)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const d = defs[0];
      out += fnBlock('vRP', name, d.params || [], `[${side === 'server' ? 'servidor' : 'cliente'}] ${d.doc || ''}${d.returns ? `\n→ ${d.returns}` : ''}`);
      out += `---Igual a vRP.${name}, sem esperar retorno\nfunction vRP._${name}(...) end\n\n`;
    }
  }
  out += '---@class vRPclient\nvRPclient = {}\n\n';
  for (const [name, defs] of idx.interfaceFunctions('tunnel', 'vRP', 'client')) {
    const d = defs[0];
    out += fnBlock('vRPclient', name, d.params || [], `[cliente, chamado do servidor] ${d.doc || ''}`, 'source');
    out += `function vRPclient._${name}(source, ...) end\n\n`;
  }
  out += '---@class vRPserver\nvRPserver = {}\n\n';
  for (const [name, defs] of idx.interfaceFunctions('tunnel', 'vRP', 'server')) {
    const d = defs[0];
    out += fnBlock('vRPserver', name, d.params || [], `[servidor, chamado do cliente] ${d.doc || ''}`);
  }
  // exports tipados: exports.res:Fn(...)
  const g = idx.agg();
  out += '---@class vRPexExports\n';
  for (const res of g.exports.keys()) out += `---@field ${luaId(res)} vRPexExports_${luaId(res)}\n`;
  out += 'exports = {}\n\n';
  for (const [res, m] of g.exports) {
    out += `---@class vRPexExports_${luaId(res)}\nlocal __exp_${luaId(res)} = {}\n`;
    for (const [name, e] of m) {
      out += docLines(`exports.${res}:${name} (${e.side || '?'})${e.doc ? '\n' + e.doc : ''}`);
      for (const p of e.params) if (p !== '...') out += `---@param ${paramName(p)} any\n`;
      out += `---@return any\nfunction __exp_${luaId(res)}:${name}(${e.params.map(paramName).join(', ')}) end\n\n`;
    }
  }
  return { text: out, core };
}

async function generateTypes() {
  if (!ctx.index) return;
  const ws = (vscode.workspace.workspaceFolders || [])[0];
  if (!ws) return;
  const dir = path.join(ws.uri.fsPath, '.vscode', 'vrpex-types');
  await fs.promises.mkdir(dir, { recursive: true });
  const { text } = build();
  await fs.promises.writeFile(path.join(dir, 'vrpex.lua'), text, 'utf8');
  await fs.promises.writeFile(path.join(dir, '.gitignore'), '*\n', 'utf8');
  const lua = vscode.workspace.getConfiguration('Lua');
  const lib = lua.get('workspace.library') || [];
  const entry = '.vscode/vrpex-types';
  const asArray = Array.isArray(lib) ? lib : Object.keys(lib);
  if (!asArray.includes(entry)) {
    await lua.update('workspace.library', Array.isArray(lib) ? [...lib, entry] : { ...lib, [entry]: true }, vscode.ConfigurationTarget.Workspace);
  }
  const globals = new Set(lua.get('diagnostics.globals') || []);
  for (const gName of ['vRP', 'vRPclient', 'vRPserver', 'src', 'vSERVER', 'vCLIENT', cfg().get('tunnelTable', 'src'), cfg().get('serverVar', 'vSERVER'), cfg().get('clientVar', 'vCLIENT'), 'Config', 'SERVER', 'CLIENT', 'module', 'async']) globals.add(gName);
  await lua.update('diagnostics.globals', [...globals], vscode.ConfigurationTarget.Workspace);
  if (!lua.inspect('runtime.version').workspaceValue) await lua.update('runtime.version', 'Lua 5.4', vscode.ConfigurationTarget.Workspace);
  if (!lua.inspect('runtime.nonstandardSymbol').workspaceValue) await lua.update('runtime.nonstandardSymbol', ['+=', '-=', '*=', '/=', '`'], vscode.ConfigurationTarget.Workspace);
  const hasLs = !!vscode.extensions.getExtension('sumneko.lua');
  vscode.window.showInformationMessage(`Tipos vRPex gerados em .vscode/vrpex-types (${ctx.index.resources.size} resources).${hasLs ? '' : ' Instale a extensão "Lua" (sumneko.lua) para usá-los.'}`, ...(hasLs ? [] : ['Instalar Lua LS'])).then((b) => {
    if (b) vscode.commands.executeCommand('workbench.extensions.search', 'sumneko.lua');
  });
}

module.exports = { generateTypes, build };
