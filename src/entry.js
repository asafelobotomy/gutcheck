// App entry. `--cli <command...>` and `--mcp [--allow-actions [--allow-danger]]` run GutCheck headless (no window,
// no tray, no single-instance lock), so the AppImage doubles as the command line and MCP server.
// The MCP server stays open as long as its agent does and needs nothing of Electron's, so it swaps
// this process for the same binary running as plain Node (`process.execve`: same pid, stdin and
// stdout): one process instead of Chromium's five. Where that isn't possible it runs in Electron.
const path = require('node:path');
const diag = require('./diag'); // before anything that could fail

function becomeNode(args) {
  if (typeof process.execve !== 'function') return;
  try { process.execve(process.execPath, [process.execPath, path.join(__dirname, 'cli.js'), ...args], { ...process.env, ELECTRON_RUN_AS_NODE: '1' }); } catch {}
}

const argv = process.argv;
const at = argv.findIndex((a) => a === '--cli' || a === '--mcp');
if (at === -1) {
  require('./main');
} else {
  const args = argv[at] === '--mcp' ? ['mcp', ...argv.slice(at + 1)] : argv.slice(at + 1);
  if (argv[at] === '--mcp') becomeNode(args);
  const { app } = require('electron');
  app.disableHardwareAcceleration();
  // Headless: an error must never open Electron's error dialog. A closed pipe (`| head`) ends quietly.
  for (const st of [process.stdout, process.stderr]) st.on('error', (e) => app.exit(e && e.code === 'EPIPE' ? 0 : 1));
  process.on('uncaughtException', (e) => { try { process.stderr.write(`gutcheck: ${e && e.stack}\n`); } catch {} app.exit(1); });
  require('./cli').main(args).then((code) => app.exit(code), (e) => { diag.recordCrash(e); process.stderr.write(`gutcheck: ${e && e.stack}\n`); app.exit(1); });
}
