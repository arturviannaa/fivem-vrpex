'use strict';
// Modelos de código gerado. `p` = perfil (ver profile() em extension.js).

const SEP = '-'.repeat(137);
const section = (title) => `${SEP}\n-- ${title}\n${SEP}`;

function fill(tpl, vars) { return tpl.replace(/\$\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)); }

// ---------------- cabeçalhos ----------------
function header(side, name, p) {
  if (p.bridgeMode) {
    if (side === 'server') {
      return `${section('CONEXÃO')}
-- ${name} (servidor). Não chame o vRP direto: use exports.${p.bridge}.
-- Todo evento/RPC do cliente é hostil: valide source, distância, permissão e cooldown aqui.
local Bridge = exports.${p.bridge}
`;
    }
    if (side === 'client') {
      return `${section('CONEXÃO')}
-- ${name} (cliente): só envia intenção ao servidor.
local function rpc(name, args) return exports.${p.rpcResource}:Call(name, args or {}) end
`;
    }
    return `-- ${name} (shared)\n`;
  }
  if (side === 'server') {
    return `${section('VRP')}
local Tunnel = module("${p.core}", "lib/Tunnel")
local Proxy = module("${p.core}", "lib/Proxy")
vRP = Proxy.getInterface("vRP")
vRPclient = Tunnel.getInterface("vRP")
${section('CONEXÃO')}
${p.table} = {}
Tunnel.bindInterface("${name}", ${p.table})
${p.clientVar} = Tunnel.getInterface("${name}")
`;
  }
  if (side === 'client') {
    return `${section('VRP')}
local Tunnel = module("${p.core}", "lib/Tunnel")
local Proxy = module("${p.core}", "lib/Proxy")
vRP = Proxy.getInterface("vRP")
vRPserver = Tunnel.getInterface("vRP")
${section('CONEXÃO')}
${p.table} = {}
Tunnel.bindInterface("${name}", ${p.table})
${p.serverVar} = Tunnel.getInterface("${name}")
`;
  }
  return `-- ${name} (shared): carregado no cliente e no servidor\n`;
}

// ---------------- funções geradas ----------------
function argList(params) { return params.length ? params.join(', ') : ''; }

function serverGuard(p, indent = '  ') {
  return `${indent}local source = source\n${indent}local user_id = ${p.getUserId}\n${indent}if not user_id then return end\n`;
}

function validateLines(params, indent = '  ') {
  if (!params.length) return '';
  return params.map((x) => `${indent}-- TODO: validar "${x}" (tipo, limites, se pertence ao jogador)`).join('\n') + '\n';
}

function tunnelFunction(target, table, name, params, p) {
  if (target === 'server') {
    return `${section(name.toUpperCase())}
-- Chamada pelo cliente via ${p.serverVar}.${name}(). Qualquer cliente pode chamar com qualquer argumento.
function ${table}.${name}(${argList(params)})
${serverGuard(p)}${validateLines(params)}
  return true
end
`;
  }
  return `${section(name.toUpperCase())}
-- Chamada pelo servidor via ${p.clientVar}.${name}(source${params.length ? ', ' + params.join(', ') : ''})
function ${table}.${name}(${argList(params)})

end
`;
}

function tunnelCall(target, name, params, p, withReturn = true) {
  const args = argList(params);
  if (target === 'server') return `${withReturn ? 'local result = ' : ''}${p.serverVar}.${withReturn ? '' : '_'}${name}(${args})`;
  return `${p.clientVar}.${withReturn ? '' : '_'}${name}(source${args ? ', ' + args : ''})`;
}

function proxyFunction(table, name, params) {
  return `
-- Disponível para outros resources: Proxy.getInterface("<este resource>").${name}(${argList(params)})
function ${table}.${name}(${argList(params)})

end
`;
}

function netHandler(target, event, params, p) {
  if (target === 'server') {
    return `
RegisterNetEvent("${event}", function(${argList(params)})
${serverGuard(p)}${validateLines(params)}
end)
`;
  }
  return `
RegisterNetEvent("${event}", function(${argList(params)})

end)
`;
}

function netTrigger(target, event, params) {
  const args = argList(params);
  if (target === 'server') return `TriggerServerEvent("${event}"${args ? ', ' + args : ''})`;
  return `TriggerClientEvent("${event}", source${args ? ', ' + args : ''})`;
}

function rpcHandler(name, p) {
  return `
exports.${p.rpcResource}:RegisterRPC("${name}", function(source, args)
  local user_id = ${p.getUserId}
  if not user_id then return { ok = false, error = "sem personagem" } end
  -- TODO: validar args (tipos, distância, permissão, cooldown) e registrar no log

  return { ok = true }
end, { max = 5, windowMs = 10000 })
`;
}

function rpcCall(name, p) { return `local res = exports.${p.rpcResource}:Call("${name}", { })\nif not res.ok then return end`; }

function nuiCallback(name) {
  return `
RegisterNUICallback("${name}", function(data, cb)

  cb({ ok = true })
end)
`;
}

function nuiFetchJs(name) {
  return `fetch(\`https://\${GetParentResourceName()}/${name}\`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  body: JSON.stringify({}),
}).then((r) => r.json()).then((res) => {
  console.log(res);
});`;
}

function exportDef(name, params) {
  return `
exports("${name}", function(${argList(params)})

end)
`;
}

function command(name, perm, p) {
  const permCheck = perm
    ? `  if not ${fill(p.hasPermission, { perm })} then return end\n`
    : '';
  return `
RegisterCommand("${name}", function(source, args, rawCommand)
  local user_id = ${p.getUserId}
  if not user_id then return end
${permCheck}
end)
`;
}

// ---------------- resource novo ----------------
const LAYOUTS = {
  flat: { client: 'client.lua', server: 'server.lua', shared: 'config.lua' },
  folders: { client: 'client/main.lua', server: 'server/main.lua', shared: 'shared/config.lua' },
  creative: { client: 'client-side/client.lua', server: 'server-side/server.lua', shared: 'config.lua' },
};

function manifest(o) {
  const q = (s) => `"${s}"`;
  const L = [];
  L.push(`fx_version "${o.fxVersion}"`);
  L.push('game "gta5"');
  if (o.lua54) L.push('lua54 "yes"');
  L.push('');
  L.push(`name ${q(o.name)}`);
  if (o.author) L.push(`author ${q(o.author)}`);
  L.push(`description ${q(o.description || o.name)}`);
  L.push('version "1.0.0"');
  if (o.dependencies.length) { L.push(''); L.push(`dependencies { ${o.dependencies.map(q).join(', ')} }`); }
  if (o.nui) { L.push(''); L.push('ui_page "web/index.html"'); }
  const block = (key, items) => { if (!items.length) return; L.push(''); L.push(`${key} {`); for (const i of items) L.push(`  ${q(i)},`); L.push('}'); };
  block('shared_scripts', o.shared);
  block('client_scripts', o.client);
  block('server_scripts', o.server);
  if (o.nui) block('files', ['web/index.html', 'web/style.css', 'web/script.js']);
  return L.join('\n') + '\n';
}

function clientMain(name, p, o) {
  let s = header('client', name, p);
  if (o.nui) {
    s += `${section('NUI')}
local aberto = false

local function abrir()
  aberto = true
  SetNuiFocus(true, true)
  SendNUIMessage({ action = "open" })
end

local function fechar()
  aberto = false
  SetNuiFocus(false, false)
  SendNUIMessage({ action = "close" })
end

RegisterNUICallback("close", function(_, cb)
  fechar()
  cb({ ok = true })
end)

RegisterCommand("${name}", function()
  if not aberto then abrir() end
end)

AddEventHandler("onResourceStop", function(res)
  if res == GetCurrentResourceName() and aberto then SetNuiFocus(false, false) end
end)
`;
  }
  s += `${section('THREAD')}
CreateThread(function()
  while true do
    local idle = 1000

    Wait(idle)
  end
end)
`;
  return s;
}

function serverMain(name, p) {
  let s = header('server', name, p);
  if (p.bridgeMode) {
    s += `${section('RPC')}
exports.${p.rpcResource}:RegisterRPC("${name}:exemplo", function(source, args)
  local user_id = Bridge:GetUserId(source)
  if not user_id then return { ok = false } end
  return { ok = true }
end, { max = 5, windowMs = 10000 })
`;
  } else {
    s += `${section('FUNÇÕES (chamadas pelo cliente via ' + p.serverVar + ')')}
-- Tunnel = evento de rede aberto: qualquer cliente chama com qualquer argumento. Valide tudo.
function ${p.table}.exemplo()
${serverGuard(p)}
  return true
end
`;
  }
  s += `${section('EVENTOS')}
AddEventHandler("vRP:playerSpawn", function(user_id, source, first_spawn)

end)

AddEventHandler("vRP:playerLeave", function(user_id, source)

end)
`;
  return s;
}

function sharedConfig() {
  return `Config = {}

Config.Debug = false
`;
}

function nuiFiles(name) {
  return {
    'web/index.html': `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${name}</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <main id="app" class="hidden">
    <header>
      <h1>${name}</h1>
      <button id="fechar" type="button">Fechar</button>
    </header>
  </main>
  <script src="script.js"></script>
</body>
</html>
`,
    'web/style.css': `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: system-ui, sans-serif; background: transparent; color: #fff; user-select: none; }
.hidden { display: none !important; }
#app { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); min-width: 420px; padding: 24px; border-radius: 12px; background: rgba(15, 15, 20, .92); }
header { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
button { padding: 8px 14px; border: 0; border-radius: 8px; background: #2d6cdf; color: #fff; cursor: pointer; }
`,
    'web/script.js': `const resource = typeof GetParentResourceName === 'function' ? GetParentResourceName() : '${name}';
const app = document.getElementById('app');

function post(name, data = {}) {
  return fetch(\`https://\${resource}/\${name}\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(data),
  }).then((r) => r.json()).catch(() => ({}));
}

window.addEventListener('message', ({ data }) => {
  switch (data.action) {
    case 'open': app.classList.remove('hidden'); break;
    case 'close': app.classList.add('hidden'); break;
  }
});

document.getElementById('fechar').addEventListener('click', () => post('close'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') post('close'); });
`,
  };
}

module.exports = {
  SEP, section, fill, header, tunnelFunction, tunnelCall, proxyFunction, netHandler, netTrigger, rpcHandler, rpcCall,
  nuiCallback, nuiFetchJs, exportDef, command, LAYOUTS, manifest, clientMain, serverMain, sharedConfig, nuiFiles, serverGuard,
};
