'use strict';
// Leitura de fxmanifest.lua / __resource.lua sem executar Lua.
const { strip } = require('./luaScan');

const SIDE_KEYS = {
  client_script: 'client', client_scripts: 'client',
  server_script: 'server', server_scripts: 'server',
  shared_script: 'shared', shared_scripts: 'shared',
};
const LIST_KEYS = new Set([
  ...Object.keys(SIDE_KEYS), 'files', 'file', 'dependencies', 'dependency', 'data_file', 'ui_page', 'loadscreen',
  'provide', 'export', 'exports', 'server_export', 'server_exports', 'escrow_ignore', 'this_is_a_map', 'map', 'resource_type',
]);

// Directivas conhecidas (com documentação para hover/autocompletar)
const DIRECTIVES = {
  fx_version: "Versão do manifesto: 'cerulean' (atual), 'bodacious' ou 'adamant'. Obrigatório.",
  game: "Jogo alvo: 'gta5', 'rdr3' ou 'common'.",
  games: "Lista de jogos: { 'gta5', 'rdr3' }.",
  lua54: "'yes' liga o Lua 5.4 (inteiros, <const>, <close>, operadores bit a bit).",
  name: 'Nome legível do resource.',
  author: 'Autor do resource.',
  version: 'Versão do resource.',
  description: 'Descrição do resource.',
  repository: 'URL do repositório.',
  client_script: 'Um script do cliente. Use "@vrp/lib/utils.lua" antes dos scripts vRPex.',
  client_scripts: 'Scripts do cliente (aceita glob: "client/*.lua"). Use "@vrp/lib/utils.lua" primeiro.',
  server_script: 'Um script do servidor.',
  server_scripts: 'Scripts do servidor (aceita glob). Use "@vrp/lib/utils.lua" primeiro.',
  shared_script: 'Script carregado nos dois lados.',
  shared_scripts: 'Scripts carregados nos dois lados (config, utilitários).',
  ui_page: 'Página da NUI (ex.: "web/index.html" ou "nui://.../index.html"). Os arquivos também precisam estar em files {}.',
  files: 'Arquivos enviados ao cliente (NUI, JSON, stream de dados). Aceita glob.',
  file: 'Um arquivo enviado ao cliente.',
  dependency: 'Resource que precisa estar iniciado antes.',
  dependencies: "Resources que precisam estar iniciados antes. Ex.: { 'vrp', '/onesync' }.",
  data_file: "Registra um arquivo de dados do jogo. Ex.: data_file 'VEHICLE_METADATA_FILE' 'data/vehicles.meta'.",
  loadscreen: 'Página da tela de carregamento.',
  loadscreen_manual_shutdown: "'yes' = a loading screen fecha só com ShutdownLoadingScreenNui().",
  this_is_a_map: "'yes' marca o resource como mapa.",
  provide: 'Este resource substitui outro (ex.: provide "mysql-async").',
  export: 'Export de cliente (estilo antigo).',
  exports: 'Exports de cliente (estilo antigo).',
  server_export: 'Export de servidor (estilo antigo).',
  server_exports: 'Exports de servidor (estilo antigo).',
  ui_page_preload: "'yes' carrega a NUI antes.",
  node_version: "Versão do Node para scripts JS do servidor (ex.: '22').",
  escrow_ignore: 'Arquivos fora do escrow (Tebex).',
  use_experimental_fxv2_oal: "'yes' ativa o runtime OAL experimental.",
};

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$+.()|{}[]'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp('^' + re + '$', 'i');
}

function normalize(p) { return p.replace(/\\/g, '/').replace(/^\.\//, ''); }

// Devolve { fxVersion, game, lua54, entries: [{ key, side, value, start, end }], keys:Set }
function parseManifest(text) {
  const { code, strings } = strip(text);
  const entries = [];
  const scalars = {};
  const re = /(^|[\s;])([a-z_][a-z0-9_]*)\s*(\(?\s*)(\{|["'\[])/gim;
  let m;
  const stringByStart = new Map(strings.map((s) => [s.start, s]));
  const keys = new Set();
  while ((m = re.exec(code))) {
    const key = m[2];
    keys.add(key);
    const valStart = m.index + m[0].length - 1;
    if (code[valStart] === '{') {
      const close = code.indexOf('}', valStart);
      const end = close < 0 ? code.length : close;
      for (const s of strings) {
        if (s.start > valStart && s.start < end) entries.push({ key, side: SIDE_KEYS[key] || null, value: s.value, start: s.start, end: s.end });
      }
      re.lastIndex = end;
    } else {
      const s = stringByStart.get(valStart);
      if (!s) continue;
      if (LIST_KEYS.has(key) || SIDE_KEYS[key]) entries.push({ key, side: SIDE_KEYS[key] || null, value: s.value, start: s.start, end: s.end });
      else scalars[key] = s.value;
      re.lastIndex = s.end;
    }
  }
  return {
    fxVersion: scalars.fx_version || null,
    game: scalars.game || null,
    lua54: (scalars.lua54 || '').toLowerCase() === 'yes',
    scalars,
    entries,
    keys,
  };
}

// Lado de um arquivo (caminho relativo ao resource) segundo o manifesto
function sideFromManifest(manifest, rel) {
  rel = normalize(rel);
  const sides = new Set();
  for (const e of manifest.entries) {
    if (!e.side || e.value.startsWith('@')) continue;
    const v = normalize(e.value);
    if (v === rel || (/[*?]/.test(v) && globToRegex(v).test(rel))) sides.add(e.side);
  }
  if (sides.has('shared') || (sides.has('client') && sides.has('server'))) return 'shared';
  if (sides.has('client')) return 'client';
  if (sides.has('server')) return 'server';
  return null;
}

// Heurística quando o arquivo não está no manifesto
function sideFromPath(rel) {
  const p = '/' + normalize(rel).toLowerCase();
  if (/\/(client|client-side|cliente|cl)\/|\/(cl_|client_|c_)[^/]*$|[_-](cl|client)\.lua$|\/client\.lua$/.test(p)) return 'client';
  if (/\/(server|server-side|servidor|sv)\/|\/(sv_|server_|s_)[^/]*$|[_-](sv|server)\.lua$|\/server\.lua$/.test(p)) return 'server';
  if (/\/(shared|config|cfg|lang|locales?)\/|\/(config|shared|sh_)[^/]*\.lua$/.test(p)) return 'shared';
  return null;
}

// Os scripts de um lado incluem o utils do vRP antes dos demais?
// present = incluído no lado (ou shared); first = carregado antes do arquivo `rel`
// (shared_scripts carregam antes de client/server_scripts)
function utilsInfo(manifest, side, coreResource, isCore, rel) {
  const wanted = isCore ? ['lib/utils.lua', `@${coreResource}/lib/utils.lua`] : [`@${coreResource}/lib/utils.lua`];
  const isUtils = (e) => wanted.includes(normalize(e.value));
  const shared = manifest.entries.filter((e) => e.side === 'shared');
  const own = manifest.entries.filter((e) => e.side === side);
  const matches = (e) => { const v = normalize(e.value); return v === rel || (/[*?]/.test(v) && globToRegex(v).test(rel)); };
  const sharedIdx = shared.findIndex(isUtils);
  const ownIdx = own.findIndex(isUtils);
  const sharedFile = rel ? shared.findIndex(matches) : -1;
  const ownFile = rel ? own.findIndex(matches) : -1;
  const present = sharedIdx >= 0 || ownIdx >= 0;
  let first = true;
  if (sharedFile >= 0) first = sharedIdx >= 0 && sharedIdx < sharedFile;
  else if (ownFile >= 0) first = sharedIdx >= 0 || (ownIdx >= 0 && ownIdx < ownFile);
  return { present, first, entry: own[ownIdx] || shared[sharedIdx] };
}

module.exports = { parseManifest, sideFromManifest, sideFromPath, globToRegex, normalize, utilsInfo, DIRECTIVES, SIDE_KEYS };
