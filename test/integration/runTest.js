const path = require('path');
const fs = require('fs');
const { runTests } = require('@vscode/test-electron');
(async () => {
  const ext = path.resolve(__dirname, '..', '..');
  const ws = path.resolve(__dirname, '..', 'fixture', 'resources');
  const exe = process.env.VSCODE_EXE;
  try {
    await runTests({
      vscodeExecutablePath: exe || undefined,
      extensionDevelopmentPath: ext,
      extensionTestsPath: path.join(__dirname, 'suite.js'),
      launchArgs: [ws, '--disable-extensions', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust'],
    });
  } catch (e) { console.error('falhou', e); process.exitCode = 1; }
  fs.rmSync(path.join(ws, '.vscode'), { recursive: true, force: true });
})();
