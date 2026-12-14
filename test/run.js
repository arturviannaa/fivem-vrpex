'use strict';
// Testes das partes puras (sem VS Code): node test/run.js
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { strip, analyze } = require('../src/luaScan');
const M = require('../src/manifest');
const { addEntry } = require('../src/manifestEdit');
const { Index } = require('../src/indexer');
const { lintFile } = require('../src/lint');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const FIX = path.join(__dirname, 'fixture', 'resources');
const EX = path.join(FIX, '[local]', 'exemplo');

test('strip apaga comentários e strings mantendo posições', () => {
  const src = 'local a = "x -- y" -- comentário\n--[[ bloco\nend ]] local b = [[ end ]]';
  const r = strip(src);
  assert.strictEqual(r.code.length, src.length);
  assert.ok(!r.code.includes('comentário'));
  assert.ok(!/\bend\b/.test(r.code), 'end dentro de comentário/string não pode sobrar');
  assert.deepStrictEqual(r.strings.map((s) => s.value), ['x -- y', ' end ']);
});

test('analyze acha funções, membros e handlers anônimos', () => {
  const a = analyze('function src.a(x, y)\n  if x then return end\nend\nRegisterNetEvent("ev", function(p)\n  for i=1,2 do end\nend)\nlocal t = { f = function() end }');
  const named = a.functions.find((f) => f.name === 'src.a');
  assert.ok(named);
  assert.deepStrictEqual(named.params, ['x', 'y']);
  assert.strictEqual(named.table, 'src');
  const ev = a.functions.find((f) => f.callee === 'RegisterNetEvent');
  assert.strictEqual(ev.callArg, 'ev');
  assert.deepStrictEqual(ev.params, ['p']);
});

test('manifesto: listas, escalares e lado dos arquivos (glob)', () => {
  const m = M.parseManifest("fx_version 'cerulean'\nlua54 'yes'\nclient_scripts { '@vrp/lib/utils.lua', 'client/*.lua' }\nserver_script 'server.lua'\nshared_scripts {\n 'config.lua',\n}");
  assert.strictEqual(m.fxVersion, 'cerulean');
  assert.ok(m.lua54);
  assert.strictEqual(M.sideFromManifest(m, 'client/a.lua'), 'client');
  assert.strictEqual(M.sideFromManifest(m, 'server.lua'), 'server');
  assert.strictEqual(M.sideFromManifest(m, 'config.lua'), 'shared');
  assert.strictEqual(M.sideFromManifest(m, 'outro.lua'), null);
  assert.strictEqual(M.sideFromPath('server-side/x.lua'), 'server');
  assert.strictEqual(M.sideFromPath('client/x.lua'), 'client');
});

test('utils: shared_scripts antes não acusa ordem errada', () => {
  const m = M.parseManifest("shared_scripts { 'config.lua' }\nserver_scripts { '@vrp/lib/utils.lua', 'server/a.lua' }");
  const u = M.utilsInfo(m, 'server', 'vrp', false, 'server/a.lua');
  assert.ok(u.present && u.first);
  const m2 = M.parseManifest("server_scripts { 'server/a.lua', '@vrp/lib/utils.lua' }");
  assert.ok(!M.utilsInfo(m2, 'server', 'vrp', false, 'server/a.lua').first);
});

test('addEntry preserva estilo e comentários', () => {
  const t = "client_scripts {\n  'a.lua' -- x\n}\n";
  assert.strictEqual(addEntry(t, 'client', 'b.lua'), "client_scripts {\n  'a.lua', -- x\n  'b.lua',\n}\n");
  assert.strictEqual(addEntry(t, 'client', '@vrp/lib/utils.lua', true), "client_scripts {\n  '@vrp/lib/utils.lua',\n  'a.lua' -- x\n}\n");
  assert.ok(addEntry('fx_version "cerulean"\n', 'server', 's.lua').includes('server_scripts {\n  "s.lua",\n}'));
  assert.strictEqual(addEntry(t, 'client', 'a.lua'), t, 'não duplica');
});

async function fixtureIndex() {
  const idx = new Index({});
  await idx.build([FIX]);
  return idx;
}

test('índice: resources, lados, Tunnel/Proxy e funções do core', async () => {
  const idx = await fixtureIndex();
  assert.deepStrictEqual([...idx.resources.keys()].sort(), ['exemplo', 'vrp']);
  const cli = idx.get(path.join(EX, 'client', 'main.lua'));
  assert.strictEqual(cli.side, 'client');
  const r = idx.resolveVar(cli, 'vSERVER');
  assert.deepStrictEqual([r.kind, r.iface, r.targetSide], ['tunnel', 'exemplo', 'server']);
  const fns = idx.interfaceFunctions('tunnel', 'exemplo', 'server');
  assert.deepStrictEqual(fns.get('comprar')[0].params, ['item', 'amount']);
  const vrpSrv = idx.interfaceFunctions('proxy', 'vRP', 'server');
  assert.ok(vrpSrv.has('giveMoney') && vrpSrv.has('getUserId'));
  assert.strictEqual(vrpSrv.get('getUserId')[0].doc, 'user_id do jogador');
  const vrpCli = idx.interfaceFunctions('proxy', 'vRP', 'client');
  assert.ok(vrpCli.has('teleport') && !vrpCli.has('giveMoney'));
  const uses = idx.memberUses('tunnel', 'exemplo', 'comprar', 'server');
  assert.strictEqual(uses.length, 1);
  const g = idx.agg();
  assert.ok(g.exports.get('exemplo').has('Saldo'));
  const nui = g.nui.get('exemplo');
  assert.strictEqual(nui.get('comprar').defs.length, 1);
  assert.strictEqual(nui.get('comprar').fetches.length, 1);
  assert.strictEqual(nui.get('fechar').defs.length, 0);
});

test('lint: achados esperados no resource de exemplo', async () => {
  const idx = await fixtureIndex();
  const opts = { coreResource: 'vrp', trustedParams: ['user_id', 'amount', 'valor', 'item'] };
  const run = (rel) => {
    const f = path.join(EX, rel);
    const info = rel === 'fxmanifest.lua' ? { side: 'manifest', resource: 'exemplo', path: f, rel } : idx.get(f);
    return lintFile(idx, info, fs.readFileSync(f, 'utf8'), opts);
  };
  const rules = (list) => list.map((p) => p.rule);
  const cli = run('client/main.lua');
  assert.ok(rules(cli).includes('tunnel-missing'), 'vSERVER.naoExiste');
  assert.ok(cli.some((p) => p.rule === 'vrp-server-fn-in-client' && p.message.includes('giveMoney')));
  assert.ok(cli.some((p) => p.rule === 'side-native' && p.message.includes('GetPlayerIdentifiers')));
  assert.ok(cli.some((p) => p.rule === 'event-no-handler' && p.message.includes('exemplo:semHandler')));
  assert.ok(!cli.some((p) => p.rule === 'event-no-handler' && p.message.includes('exemplo:pagar')));
  const srv = run('server/main.lua');
  assert.ok(srv.some((p) => p.rule === 'manifest-utils'), 'server sem @vrp/lib/utils.lua');
  assert.ok(srv.some((p) => p.rule === 'load-scope-call' && p.message.includes('getUserId')));
  assert.ok(srv.some((p) => p.rule === 'source-capture' && p.message.includes('src.comprar')));
  assert.ok(srv.some((p) => p.rule === 'client-trust' && p.message.includes('"amount"')));
  assert.ok(srv.some((p) => p.rule === 'net-event-not-registered'));
  assert.ok(srv.some((p) => p.rule === 'side-native' && p.message.includes('PlayerPedId')));
  assert.ok(!srv.some((p) => p.rule === 'tunnel-missing'), 'vCLIENT.abrir existe');
  const solto = idx.get(path.join(EX, 'server', 'solto.lua'));
  assert.ok(rules(lintFile(idx, solto, 'print(1)', opts)).includes('manifest-unlisted'));
  const man = run('fxmanifest.lua');
  assert.ok(man.some((p) => p.rule === 'manifest-missing-file' && p.message.includes('nao_existe.lua')));
  assert.strictEqual(man.filter((p) => p.rule === 'manifest-missing-file').length, 1);
  // o core não acusa a si mesmo
  const core = idx.get(path.join(FIX, '[core]', 'vrp', 'base.lua'));
  const coreProblems = lintFile(idx, core, fs.readFileSync(core.path, 'utf8'), opts).filter((p) => p.rule !== 'manifest-unlisted');
  assert.deepStrictEqual(coreProblems.map((p) => p.message), []);
});

test('lint: perfil de projeto (ponte obrigatória)', async () => {
  const idx = await fixtureIndex();
  const f = path.join(EX, 'server', 'main.lua');
  const opts = { coreResource: 'vrp', prefix: 'exem', bridges: ['ponte'], rpcResource: 'core_rpc', trustedParams: [] };
  const list = lintFile(idx, idx.get(f), fs.readFileSync(f, 'utf8'), opts);
  assert.strictEqual(list.filter((p) => p.rule === 'bridge-only').length, 1, 'um aviso por arquivo');
  assert.ok(list.some((p) => p.rule === 'tunnel-in-project'));
});

test('resource gerado pelos modelos passa limpo no lint', async () => {
  const T = require('../src/templates');
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vrpex-'));
  try {
    fs.cpSync(path.join(FIX, '[core]'), path.join(tmp, '[core]'), { recursive: true });
    const dir = path.join(tmp, '[novo]', 'meu_script');
    const p = { core: 'vrp', table: 'src', serverVar: 'vSERVER', clientVar: 'vCLIENT', getUserId: 'vRP.getUserId(source)', hasPermission: 'vRP.hasPermission(user_id, "${perm}")', bridgeMode: false };
    const L = T.LAYOUTS.folders;
    const files = {
      'fxmanifest.lua': T.manifest({ name: 'meu_script', fxVersion: 'cerulean', lua54: true, author: '', description: '', dependencies: ['vrp'], nui: true, shared: [L.shared], client: ['@vrp/lib/utils.lua', L.client], server: ['@vrp/lib/utils.lua', L.server] }),
      [L.shared]: T.sharedConfig(),
      [L.client]: T.clientMain('meu_script', p, { nui: true }) + T.nuiCallback('comprar') + '\nCreateThread(function()\n  ' + T.tunnelCall('server', 'pagar', ['valor'], p) + '\nend)\n',
      [L.server]: T.serverMain('meu_script', p) + T.tunnelFunction('server', 'src', 'pagar', ['valor'], p) + T.netHandler('server', 'meu_script:x', [], p) + T.command('teste', 'admin.permissao', p) + T.exportDef('Info', ['a']),
      ...T.nuiFiles('meu_script'),
    };
    for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
    const idx = new Index({});
    await idx.build([tmp]);
    const opts = { coreResource: 'vrp', trustedParams: ['user_id', 'amount'] };
    const problems = [];
    for (const f of [L.client, L.server, L.shared]) {
      const full = path.join(dir, f);
      for (const pr of lintFile(idx, idx.get(full), fs.readFileSync(full, 'utf8'), opts)) problems.push(`${f}: [${pr.rule}] ${pr.message}`);
    }
    for (const pr of lintFile(idx, { side: 'manifest', resource: 'meu_script', path: path.join(dir, 'fxmanifest.lua'), rel: 'fxmanifest.lua' }, files['fxmanifest.lua'], opts)) problems.push(`manifest: [${pr.rule}] ${pr.message}`);
    // "valor" vem do cliente e o modelo deixa o TODO de validar: é o único aviso esperado
    assert.deepStrictEqual(problems.filter((x) => !x.includes('client-trust')), []);
    const nui = idx.agg().nui.get('meu_script');
    assert.ok(nui.get('close').defs.length === 1 && nui.get('close').fetches.length >= 1, 'NUI close ligada ao JS');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

(async () => {
  let fail = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); }
    catch (e) { fail++; console.log(`  FALHOU  ${t.name}\n        ${e.message}`); }
  }
  console.log(`\n${tests.length - fail}/${tests.length} passaram`);
  process.exit(fail ? 1 : 0);
})();
