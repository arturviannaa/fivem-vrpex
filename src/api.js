'use strict';
// Documentação embutida do vRPex padrão. A extensão também lê o core do workspace:
// as assinaturas reais vencem; estas descrições completam o hover.
// Formato: "nome(params) -> retorno :: descrição"

const SERVER = `
getUserId(source) -> user_id|nil :: user_id do jogador conectado (chave = 1º identifier).
getUserSource(user_id) -> source|nil :: source do jogador online.
getUsers() -> {[user_id]=source} :: Todos os jogadores online.
getUserIdByIdentifiers(ids) -> user_id :: Procura/cria o user pelos identifiers.
getPlayerEndpoint(source) -> ip :: IP do jogador.
isBanned(user_id) -> boolean :: Consulta ban no banco.
setBanned(user_id, banned) :: Bane/desbane.
isWhitelisted(user_id) -> boolean :: Consulta whitelist.
setWhitelisted(user_id, whitelisted) :: Define whitelist.
kick(source, reason) :: Expulsa (DropPlayer).
dropPlayer(source) :: Rotina de saída (salva e limpa caches).
getUserIdentity(user_id) -> identity :: Linha de vrp_user_identities (name, firstname, age, registration, phone).
getUserByRegistration(registration) -> user_id|nil :: Procura pelo RG.
getUserByPhone(phone) -> user_id|nil :: Procura pelo telefone.
setUserRegistration(user_id, registration) :: Troca o RG.
setUserPhone(user_id, phone) :: Troca o telefone.
generateRegistrationNumber() -> string :: Novo RG único.
generatePhoneNumber() -> string :: Novo telefone único.
generateStringNumber(format) -> string :: D = dígito, L = letra.
hasPermission(user_id, perm) -> boolean :: Permissão por grupo. Prefixos: "-perm" nega, "@grupo.aptidao.>n", "#item.>n", "!func".
hasPermissions(user_id, perms) -> boolean :: Todas as permissões da lista.
hasGroup(user_id, group) -> boolean :: Tem o grupo.
getUserGroups(user_id) -> {[group]=true} :: Grupos (cópia via Proxy).
getUserGroupByType(user_id, gtype) -> title :: Título do grupo do tipo (não a chave).
addUserGroup(user_id, group) :: Adiciona grupo (remove outros do mesmo gtype).
removeUserGroup(user_id, group) :: Remove grupo.
getUsersByPermission(perm) -> {user_id} :: user_ids online com a permissão.
getGroupTitle(group) -> string :: Título do grupo.
registerPermissionFunction(name, cb) :: Registra "!name" para hasPermission.
getMoney(user_id) -> number :: Carteira.
setMoney(user_id, value) :: Define carteira.
giveMoney(user_id, amount) :: Soma na carteira. ⚠ só em memória: jogador offline perde o valor.
tryPayment(user_id, amount) -> boolean :: Cobra da carteira se houver saldo.
getBankMoney(user_id) -> number :: Banco.
setBankMoney(user_id, value) :: Define banco.
giveBankMoney(user_id, amount) :: Soma no banco. ⚠ só em memória.
tryWithdraw(user_id, amount) -> boolean :: Banco → carteira.
tryDeposit(user_id, amount) -> boolean :: Carteira → banco.
tryFullPayment(user_id, amount) -> boolean :: Carteira e completa com o banco.
format(n) -> string :: Número com separador de milhar.
giveInventoryItem(user_id, idname, amount, notify) :: Dá item (não confere peso).
tryGetInventoryItem(user_id, idname, amount) -> boolean :: Tira item se houver.
getInventoryItemAmount(user_id, idname) -> number :: Quantidade do item.
getInventory(user_id) -> table :: Inventário (cópia via Proxy).
getInventoryWeight(user_id) -> number :: Peso atual.
getInventoryMaxWeight(user_id) -> number :: Peso máximo.
clearInventory(user_id) :: Esvazia o inventário.
getItemName(idname) -> string :: Nome do item.
getItemWeight(idname) -> number :: Peso do item.
getItemDefinition(idname) -> name, weight :: Definição do item.
itemNameList(item) -> string :: Nome amigável do item.
itemIndexList(item) -> string :: Índice/ícone do item.
itemTypeList(item) -> string :: Tipo do item.
itemBodyList(item) -> table :: Definição completa.
getUData(user_id, key) -> string :: Dado do usuário (vrp_user_data).
setUData(user_id, key, value) :: Grava dado do usuário (string/JSON).
getSData(key) -> string :: Dado do servidor (vrp_srv_data).
setSData(key, value) :: Grava dado do servidor.
getUserDataTable(user_id) -> table :: Datatable (cópia via Proxy).
getUserTmpTable(user_id) -> table :: Tabela temporária da sessão.
prepare(name, sql) :: Registra uma query nomeada (use @param).
query(name, params, mode) -> rows :: Executa query preparada (bloqueia). mode: nil | "execute" | "scalar".
execute(name, params) -> affectedRows :: Executa query preparada sem retorno de linhas.
request(source, text, seconds) -> boolean :: Pergunta Sim/Não (bloqueia até responder).
prompt(source, title, default) -> string :: Caixa de texto (bloqueia).
openMenu(source, menudef) :: Abre menu do vRP.
closeMenu(source) :: Fecha o menu.
setArea(source, name, x, y, z, radius, height, cb_enter, cb_leave) :: Área detectada no cliente com callbacks no servidor.
removeArea(source, name) :: Remove área.
getExp(user_id, group, aptitude) -> number :: XP de aptidão.
setExp(user_id, group, aptitude, amount) :: Define XP.
varyExp(user_id, group, aptitude, amount) :: Soma XP.
getHunger(user_id) -> number :: Fome.
getThirst(user_id) -> number :: Sede.
setHunger(user_id, value) :: Define fome.
setThirst(user_id, value) :: Define sede.
varyHunger(user_id, variation) :: Varia fome.
varyThirst(user_id, variation) :: Varia sede.
vehicleName(vname) -> string :: Nome do veículo (cfg/vehicles).
vehiclePrice(vname) -> number :: Preço do veículo.
vehicleType(vname) -> string :: Tipo do veículo.
vehicleGlobal() -> table :: Lista de veículos do cfg.
getUserBusiness(user_id) -> table :: Empresa do usuário.
`;

const CLIENT = `
getPosition() -> x, y, z :: Posição do ped.
teleport(x, y, z) :: Teleporta o ped.
getNearestPlayer(radius) -> source|nil :: Jogador mais próximo.
getNearestPlayers(radius) -> {[source]=dist} :: Jogadores próximos.
activePlayers() -> {source} :: Jogadores ativos.
playAnim(upper, seq, looping) :: Toca animação: playAnim(true, {{"dict","anim"}}, true).
stopAnim(upper) :: Para animação.
playSound(dict, name) :: Toca som.
playScreenEffect(name, duration) :: Efeito de tela.
isInside() -> boolean :: Está em interior.
getCamDirection() -> x, y, z :: Direção da câmera.
getUserHeading() -> number :: Heading do ped.
getNearestVehicle(radius) -> vehicle :: Veículo mais próximo.
getNearestVehicles(radius) -> table :: Veículos próximos.
isInVehicle() -> boolean :: Está num veículo.
ejectVehicle() :: Sai do veículo.
getWeapons() -> table :: Armas do ped.
giveWeapons(weapons, clear) :: Dá armas.
replaceWeapons(weapons) -> table :: Substitui as armas.
setArmour(amount) :: Define colete.
getArmour() -> number :: Colete.
getCustomization() -> table :: Roupa atual.
setCustomization(custom) :: Aplica roupa.
getHealth() -> number :: Vida.
setHealth(health) :: Define vida.
isInComa() -> boolean :: Está em coma.
killGod() :: Revive.
toggleHandcuff() :: Alterna algema.
setHandcuffed(flag) :: Define algema.
isHandcuffed() -> boolean :: Está algemado.
toggleNoclip() :: Noclip.
addBlip(x, y, z, idtype, idcolor, text) -> blip :: Cria blip.
removeBlip(id) :: Remove blip.
setGPS(x, y) :: Marca GPS.
addMarker(x, y, z, sx, sy, sz, r, g, b, a, visible_distance) -> id :: Marker.
removeMarker(id) :: Remove marker.
setNamedMarker(name, x, y, z, sx, sy, sz, r, g, b, a, visible_distance) :: Marker nomeado.
removeNamedMarker(name) :: Remove marker nomeado.
setDiv(name, css, content) :: Div HTML na NUI do vRP.
setDivContent(name, content) :: Conteúdo da div.
removeDiv(name) :: Remove a div.
prompt(title, default) -> string :: Prompt no cliente.
request(id, text, time) :: Request no cliente.
`;

// Funções do tvRP do SERVIDOR (o cliente chama via vRPserver.x) — todas são abertas a qualquer cliente
const SERVER_TUNNEL = `
updatePos(x, y, z) :: Salva a posição. ⚠ aberta a qualquer cliente.
updateArmor(armor) :: Salva colete. ⚠ aberta a qualquer cliente.
updateWeapons(weapons) :: Salva armas. ⚠ aberta a qualquer cliente: valide no servidor.
updateCustomization(custom) :: Salva roupa.
updateHealth(health, maxHealth) :: Salva vida.
`;

function parseList(block, side) {
  const out = {};
  for (const raw of block.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\w+)\(([^)]*)\)\s*(?:->\s*([^:]+?))?\s*(?:::\s*(.*))?$/.exec(line);
    if (!m) continue;
    out[m[1]] = { name: m[1], params: m[2].split(',').map((s) => s.trim()).filter(Boolean), returns: (m[3] || '').trim(), doc: (m[4] || '').trim(), side, builtin: true };
  }
  return out;
}

const VRP_SERVER = parseList(SERVER, 'server');
const VRP_CLIENT = parseList(CLIENT, 'client');
const VRP_SERVER_TUNNEL = parseList(SERVER_TUNNEL, 'server');

// Eventos padrão (FiveM + vRP)
const EVENTS = {
  'vRP:playerJoin': { side: 'server', params: ['user_id', 'source', 'name'], doc: 'Jogador entrou (antes de o cliente carregar).' },
  'vRP:playerSpawn': { side: 'server', params: ['user_id', 'source', 'first_spawn'], doc: 'Jogador nasceu; first_spawn = primeiro spawn da sessão.' },
  'vRP:playerLeave': { side: 'server', params: ['user_id', 'source'], doc: 'Jogador saiu (dinheiro/datatable salvos aqui).' },
  'vRP:playerRejoin': { side: 'server', params: ['user_id', 'source', 'name'], doc: 'Reconexão de sessão existente.' },
  'vRP:playerJoinGroup': { side: 'server', params: ['user_id', 'group', 'gtype'], doc: 'Entrou num grupo.' },
  'vRP:playerLeaveGroup': { side: 'server', params: ['user_id', 'group', 'gtype'], doc: 'Saiu de um grupo.' },
  'vRP:save': { side: 'server', params: [], doc: 'Salvamento periódico do vRP.' },
  'playerConnecting': { side: 'server', params: ['name', 'setKickReason', 'deferrals'], doc: 'Conexão (use deferrals).' },
  'playerDropped': { side: 'server', params: ['reason'], doc: 'Jogador saiu (source = quem saiu).' },
  'playerJoining': { side: 'server', params: ['oldId'], doc: 'Jogador recebeu o net id definitivo.' },
  'onResourceStart': { side: 'both', params: ['resourceName'], doc: 'Resource iniciou (compare com GetCurrentResourceName()).' },
  'onResourceStop': { side: 'both', params: ['resourceName'], doc: 'Resource parou: limpe entidades/blips.' },
  'onServerResourceStart': { side: 'server', params: ['resourceName'], doc: 'Resource iniciou (servidor).' },
  'onClientResourceStart': { side: 'client', params: ['resourceName'], doc: 'Resource iniciou (cliente).' },
  'onClientResourceStop': { side: 'client', params: ['resourceName'], doc: 'Resource parou (cliente).' },
  'gameEventTriggered': { side: 'client', params: ['name', 'args'], doc: 'Eventos do motor (CEventNetworkEntityDamage...).' },
  'entityCreated': { side: 'server', params: ['entity'], doc: 'Entidade criada (OneSync).' },
  'entityRemoved': { side: 'server', params: ['entity'], doc: 'Entidade removida (OneSync).' },
  'entityCreating': { side: 'server', params: ['entity'], doc: 'Antes de criar entidade: CancelEvent() bloqueia.' },
  'weaponDamageEvent': { side: 'server', params: ['sender', 'data'], doc: 'Dano de arma (anti-cheat).' },
  'explosionEvent': { side: 'server', params: ['sender', 'ev'], doc: 'Explosão (anti-cheat: CancelEvent()).' },
  'ptFxEvent': { side: 'server', params: ['sender', 'data'], doc: 'Partícula de rede.' },
  'chatMessage': { side: 'server', params: ['source', 'author', 'text'], doc: 'Mensagem do chat.' },
  'baseevents:onPlayerDied': { side: 'server', params: ['killerType', 'coords'], doc: 'Morte (baseevents).' },
  'baseevents:onPlayerKilled': { side: 'server', params: ['killerId', 'data'], doc: 'Morto por jogador (baseevents).' },
  'baseevents:enteredVehicle': { side: 'server', params: ['vehicle', 'seat', 'name', 'netId'], doc: 'Entrou no veículo (baseevents).' },
  'baseevents:leftVehicle': { side: 'server', params: ['vehicle', 'seat', 'name', 'netId'], doc: 'Saiu do veículo (baseevents).' },
  'Notify': { side: 'client', params: ['type', 'message', 'time'], doc: 'Notificação padrão das bases vRPex: TriggerClientEvent("Notify", source, "sucesso", "texto", 5000).' },
};

// Natives exclusivas de um lado (para o lint side-native)
const CLIENT_ONLY = [
  'PlayerPedId', 'PlayerId', 'TriggerServerEvent', 'TriggerLatentServerEvent', 'SendNUIMessage', 'SendNuiMessage', 'SetNuiFocus',
  'SetNuiFocusKeepInput', 'RegisterNUICallback', 'RegisterNuiCallbackType', 'DrawMarker', 'DrawRect', 'DrawSprite', 'DrawLine',
  'IsControlJustPressed', 'IsControlJustReleased', 'IsControlPressed', 'IsDisabledControlJustPressed', 'DisableControlAction',
  'EnableControlAction', 'AddTextEntry', 'BeginTextCommandDisplayText', 'EndTextCommandDisplayText', 'SetTextFont', 'SetTextScale',
  'GetGameplayCamCoord', 'GetGameplayCamRot', 'RequestModel', 'HasModelLoaded', 'RequestAnimDict', 'HasAnimDictLoaded',
  'SetModelAsNoLongerNeeded', 'GetClosestVehicle', 'IsPedInAnyVehicle', 'RegisterKeyMapping', 'SetNewWaypoint', 'AddBlipForCoord',
  'AddBlipForEntity', 'SetBlipSprite', 'SetBlipColour', 'GetActivePlayers', 'GetPlayerServerId', 'GetPlayerFromServerId',
  'NetworkIsPlayerActive', 'World3dToScreen2d', 'GetScreenCoordFromWorldCoord', 'ShutdownLoadingScreenNui', 'SetEntityAsNoLongerNeeded',
];
const SERVER_ONLY = [
  'TriggerClientEvent', 'TriggerLatentClientEvent', 'GetPlayerIdentifiers', 'GetPlayerIdentifier', 'GetNumPlayerIdentifiers',
  'GetPlayerIdentifierByType', 'DropPlayer', 'GetPlayerEndpoint', 'GetPlayerPing', 'RegisterServerEvent', 'PerformHttpRequest',
  'GetPlayers', 'SaveResourceFile', 'SetConvar', 'SetConvarReplicated', 'GetPlayerTokens', 'GetNumPlayerTokens', 'GetPlayerGuid',
  'StopResource', 'StartResource', 'SetPlayerRoutingBucket', 'GetPlayerRoutingBucket', 'SetEntityRoutingBucket',
  'SetRoutingBucketPopulationEnabled', 'IsPlayerAceAllowed', 'CreateVehicleServerSetter',
  'GetPlayerLastMsg', 'TempBanPlayer',
];

// Funções que BLOQUEIAM a coroutine quando chamadas fora de thread
const BLOCKING_HINT = 'Chamadas Proxy/Tunnel com retorno usam Citizen.Await: no escopo de carregamento do arquivo elas travam o start. Chame dentro de CreateThread/handler, ou use o prefixo _ (sem retorno).';

module.exports = { VRP_SERVER, VRP_CLIENT, VRP_SERVER_TUNNEL, EVENTS, CLIENT_ONLY, SERVER_ONLY, BLOCKING_HINT };
