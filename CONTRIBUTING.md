# Contribuindo

Obrigado por ajudar! A extensão não tem dependências em tempo de execução: é JavaScript puro (CommonJS), sem build.

## Rodar
```bash
npm install
npm test                    # unitários (node puro)
npm run test:integration    # abre um VS Code de teste no workspace test/fixture/resources
```
Para depurar: abra a pasta no VS Code e aperte **F5** ("Run Extension") com `test/fixture/resources` (ou a sua base) como workspace.

## Onde fica cada coisa
| Arquivo | Papel |
|---|---|
| `src/luaScan.js` | Analisador leve de Lua (strings, comentários, blocos e funções) |
| `src/manifest.js` / `manifestEdit.js` | Ler e editar fxmanifest preservando o estilo |
| `src/indexer.js` | Índice do workspace (resources, lados, Tunnel/Proxy, eventos, exports, RPC, NUI) — sem VS Code, testável |
| `src/lint.js` | Regras do lint — função pura |
| `src/api.js` | Documentação embutida do vRPex padrão e listas de natives por lado |
| `src/providers.js` | Autocompletar, hover, definição, referências, assinatura, CodeLens, símbolos |
| `src/diagnostics.js` | Diagnósticos e correções rápidas |
| `src/commands.js` / `templates.js` | Geradores e modelos de código |
| `src/tree.js` / `types.js` | Árvores laterais e tipos para o Lua LS |
| `snippets/*.json` | Snippets |

## Regras
- Tudo que for específico de uma base fica atrás de configuração (`vrpex.profile.*`), desligado por padrão.
- Nova regra de lint: entra em `DEFAULT_SEVERITY` (`src/lint.js`), na descrição de `vrpex.lint.rules` (`package.json`), na tabela do README e ganha um caso em `test/fixture` + `test/run.js`.
- Sem falso positivo em código comum de bases vRPex: na dúvida, não acuse (ou use `info`).
- Textos para o usuário em português.

## Lançar uma versão (mantenedores)
1. Suba a `version` no `package.json` e mova "Não lançado" do CHANGELOG para `## X.Y.Z — data`.
2. `git tag vX.Y.Z && git push origin main vX.Y.Z`.
3. O workflow **Release** testa, publica no Marketplace (Trusted Publishing do publisher `viannadev`, sem token) e no Open VSX (secret `OVSX_PAT`) e cria a Release com o `.vsix`.
