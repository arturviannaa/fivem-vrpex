# FiveM vRPex

[![CI](https://github.com/arturviannaa/fivem-vrpex/actions/workflows/ci.yml/badge.svg)](https://github.com/arturviannaa/fivem-vrpex/actions/workflows/ci.yml)
[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/automobilisrp.fivem-vrpex?label=Marketplace)](https://marketplace.visualstudio.com/items?itemName=automobilisrp.fivem-vrpex)
[![Open VSX](https://img.shields.io/open-vsx/v/automobilisrp/fivem-vrpex?label=Open%20VSX)](https://open-vsx.org/extension/automobilisrp/fivem-vrpex)

Kit para desenvolver resources **FiveM com vRPex** no VS Code. Funciona em qualquer base vRPex (creative, unity, forks próprios): a extensão **lê o core `vrp` do seu workspace** e tira as assinaturas reais de `vRP.*`, `vRPclient.*` e de todos os Tunnel/Proxy dos seus resources. Sem o core no workspace, usa a documentação embutida do vRPex padrão.

## O que faz

### Entende cliente ↔ servidor
- Descobre o **lado de cada arquivo** pelo `fxmanifest.lua` (inclusive globs `client/*.lua`) e, fora dele, pelo caminho (`client/`, `server-side/`, `sv_`...). O lado aparece na barra de status.
- Liga **Tunnel e Proxy**: `vSERVER.comprar(...)` no cliente aponta para `function src.comprar` no servidor; `vCLIENT.abrir(source, ...)` no servidor aponta para o cliente; `vRP.x` aponta para o core.
- **Ctrl+clique / F12** em: funções Tunnel/Proxy, eventos (`TriggerServerEvent("x")` → handler), `exports.res:Fn`, RPC, callbacks NUI (`fetch('https://res/cb')` no JS → `RegisterNUICallback`), `module("vrp", "lib/Tunnel")` e arquivos do fxmanifest.
- **Shift+F12** (referências) em todos eles.
- **Autocompletar** depois de `vRP.`, `vRPclient.`, `vSERVER.`, `vCLIENT.` (com `source` no começo quando o servidor chama o cliente), `exports.` / `exports.res:`, nomes de evento dentro de `TriggerServerEvent("`, RPC e callbacks NUI que o JS chama e ainda não existem.
- **Hover** e **ajuda de assinatura** com parâmetros, retorno, documentação (comentário `--` acima da função) e onde está definido.
- **CodeLens**: "⇄ Tunnel "loja" · 3 chamada(s) do cliente" acima de cada função; "📡 rede · disparado em 2 lugar(es)" acima de cada handler.
- **Outline** (Ctrl+Shift+O) e **busca no workspace** (Ctrl+T) com funções Tunnel, eventos, exports, RPC, NUI e comandos.

### Lint de segurança e de estrutura
Todo evento/Tunnel do cliente é hostil: executores Lua chamam qualquer função com qualquer argumento. O lint aponta:

| Regra | O que pega | Padrão |
|---|---|---|
| `side-native` | `PlayerPedId()` no servidor, `TriggerClientEvent`/`GetPlayerIdentifiers` no cliente... | erro |
| `vrp-server-fn-in-client` | `vRP.giveMoney` num arquivo de cliente (só existe no servidor) | erro |
| `tunnel-missing` / `proxy-missing` | `vSERVER.naoExiste()`: a função não existe do outro lado | aviso |
| `event-no-handler` | `TriggerServerEvent("x")` sem handler de servidor no workspace | info |
| `net-event-not-registered` | evento vindo da rede tratado só com `AddEventHandler` (não chega) | aviso |
| `source-capture` | handler de rede/Tunnel que usa `source` sem `local source = source` | aviso |
| `client-trust` | parâmetro `user_id`, `amount`, `valor`, `item`... chegando do cliente | aviso |
| `load-scope-call` | `vRP.x()` com retorno fora de thread: trava o start | aviso |
| `manifest-missing-file` | arquivo/glob do fxmanifest que não existe, falta `fx_version`/`game` | erro |
| `manifest-utils` | `module("vrp", ...)` sem `@vrp/lib/utils.lua` antes no manifesto | erro |
| `manifest-unlisted` | `.lua` do resource que não está no fxmanifest (não carrega) | dica |

Correções rápidas (Ctrl+.): inserir `local source = source`, trocar `AddEventHandler` por `RegisterNetEvent`, adicionar o utils/arquivo ao fxmanifest, **criar a função que falta do outro lado**, criar o handler do evento, desligar a regra.

Severidade de cada regra: `vrpex.lint.rules` (ex.: `{ "client-trust": "info", "manifest-unlisted": "off" }`). Verificar o workspace inteiro: **vRPex: Verificar o workspace inteiro**.

### Geradores
| Comando | Atalho | O que faz |
|---|---|---|
| Novo resource | — | Pasta + fxmanifest + cliente/servidor/config/NUI, em 3 organizações (`flat`, `folders`, `creative`) |
| Novo script | Ctrl+Alt+N | Cria o `.lua` com cabeçalho do lado certo e coloca no fxmanifest |
| Criar função Tunnel | Ctrl+Alt+T | Cria `function src.x()` validada no lado de destino e insere a chamada `vSERVER.x()` no cursor |
| Criar evento de rede | Ctrl+Alt+E | Handler `RegisterNetEvent` (com `local source = source` no servidor) + `TriggerServerEvent`/`TriggerClientEvent` |
| Criar callback NUI | Ctrl+Alt+U | `RegisterNUICallback` no cliente + `fetch` do JS na área de transferência |
| Criar função Proxy / export / comando | menu vRPex | Interface entre resources, `exports(...)`, `RegisterCommand` com permissão |
| Ir para o outro lado | Ctrl+Alt+O | Cliente ↔ servidor (mesmo nome de arquivo quando existe) |
| Abrir fxmanifest | Ctrl+Alt+M | |
| Reiniciar resource | Ctrl+Alt+R | Envia `vrpex.restart.command` ao terminal (ex.: `ensure {resource}` no console do FXServer, ou um ssh) |
| Procurar | Ctrl+Alt+F | Busca eventos, funções Tunnel/Proxy, exports, RPC e NUI |
| Gerar tipos para o Lua LS | — | Escreve `.vscode/vrpex-types/vrpex.lua` (`---@meta`) e configura a extensão **Lua (sumneko)**: tipos de `vRP`, `vRPclient`, `Tunnel`, `Proxy`, `module`, exports |

Botão direito no editor → **vRPex** e no explorador → **vRPex** têm os mesmos comandos.

### Snippets
- **Lua** (`vrp-`, `fx-`, `ox-`): cabeçalhos de servidor/cliente, `vrp-fn-server` (função Tunnel validada), `vrp-userid`, `vrp-perm`, `vrp-pay`, `vrp-giveitem` (confere peso), `vrp-request`, `vrp-prompt`, `vrp-prepare`/`vrp-query`, `vrp-udata`, `vrp-notify`, `vrp-nearest`, `vrp-spawn`/`vrp-leave`, `vrp-cooldown`, `vrp-distance`, `vrp-validate`, `fx-thread`, `fx-near` (marker + E), `fx-netevent-server`, `fx-nui-*`, `fx-keymapping`, `fx-blip`, `fx-statebag`, `fx-vehicle-server`, `ox-query`/`ox-insert`/`ox-transaction`...
- **fxmanifest**: `fxmanifest`, `fxmanifest-nui`, `fx-client-scripts`, `fx-utils`, `fx-files`, `fx-datafile`...
- **NUI (JS/TS/Svelte/Vue/HTML)**: `nui-fetch`, `nui-post`, `nui-listener`, `nui-escape`.

### Árvore lateral (ícone ⇄)
- **Resources**: por categoria (`[core]`, `[local]`...), cada resource com fxmanifest, arquivos por lado, Tunnel/Proxy e suas funções, eventos, exports, RPC, NUI e comandos.
- **Rede**: eventos cliente → servidor (superfície de ataque), servidor → cliente, **funções Tunnel abertas no servidor**, RPC e disparos sem handler.

## Perfil de projeto (opcional)
Para bases que proíbem chamar o vRP direto em resources novos e usam um RPC com rate limit:

```jsonc
// .vscode/settings.json
{
  "vrpex.profile.bridgeOnly.prefix": "meu_",        // resources meu_* não importam o vRP
  "vrpex.profile.bridgeOnly.bridges": ["meu_bridge"], // exceto a ponte
  "vrpex.profile.bridgeOnly.exempt": ["meu_antigo"], // scripts antigos adaptados que seguem no vRP
  "vrpex.profile.rpc.enable": true,                  // RegisterRPC/Call
  "vrpex.profile.rpc.resource": "meu_core",
  "vrpex.profile.getUserId": "exports.meu_bridge:GetUserId(source)",
  "vrpex.profile.hasPermission": "exports.meu_bridge:HasPerm(user_id, \"${perm}\")"
}
```
Liga as regras `bridge-only`, `tunnel-in-project` e `net-event-in-project`, o modelo "Projeto" no novo resource e o comando **Criar RPC**.

## Configurações principais
| Chave | Padrão |
|---|---|
| `vrpex.coreResource` | `vrp` |
| `vrpex.ignore` | `node_modules`, `oxmysql`, `dist`, `stream` |
| `vrpex.newResource.layout` | `folders` |
| `vrpex.newResource.fxVersion` / `lua54` | `cerulean` / `true` |
| `vrpex.tunnelTable` / `serverVar` / `clientVar` | `src` / `vSERVER` / `vCLIENT` |
| `vrpex.restart.command` | vazio (pergunta na 1ª vez) |
| `vrpex.lint.scope` | `open` (só arquivos abertos) |
| `vrpex.codeLens` | `true` |

## Instalar
- **VS Code:** procure **FiveM vRPex** na aba Extensões, ou `code --install-extension automobilisrp.fivem-vrpex`.
- **Cursor, VSCodium, Windsurf:** a extensão está no **Open VSX**, que esses editores usam: procure **FiveM vRPex** na aba Extensões.
- **À mão:** baixe o `.vsix` em [Releases](https://github.com/arturviannaa/fivem-vrpex/releases) e use *Extensões → ... → Instalar do VSIX*.

Dica: instale também a extensão **Lua** (sumneko) e rode **vRPex: Gerar tipos para o Lua Language Server**.

## Contribuir
Bugs e sugestões em [Issues](https://github.com/arturviannaa/fivem-vrpex/issues). Para mexer no código, veja o [CONTRIBUTING.md](CONTRIBUTING.md). Licença MIT.
