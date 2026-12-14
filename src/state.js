'use strict';
const vscode = require('vscode');
const { ctx, newIndex, log } = require('./ctx');

let building = null;

async function buildIndex() {
  if (building) return building;
  building = (async () => {
    const t = Date.now();
    const idx = newIndex();
    const roots = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
    await idx.build(roots);
    // documentos abertos sem salvar valem mais que o disco
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.languageId === 'lua' && doc.isDirty) idx.update(doc.uri.fsPath, doc.getText());
    }
    ctx.ready = true;
    log(`índice: ${idx.resources.size} resources, ${idx.files.size} arquivos Lua, ${idx.webFiles.size} da NUI em ${Date.now() - t} ms`);
    vscode.commands.executeCommand('setContext', 'vrpex.hasResources', idx.resources.size > 0);
    ctx.emitter.fire();
    return idx;
  })();
  try { return await building; } finally { building = null; }
}

module.exports = { buildIndex };
