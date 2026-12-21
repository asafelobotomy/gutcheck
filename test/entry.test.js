// entry.js: the app, the command line and the MCP server from one binary. The MCP server swaps the
// process for plain Node when it can; everything else stays in Electron.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const path = require('node:path');

const ENTRY = path.join(__dirname, '..', 'src', 'entry.js');

// Runs entry.js with stand-ins for Electron, the app and the CLI; returns what each was asked.
function start(argv, execve) {
  const seen = { execve: [], cli: [], main: 0, exit: [] };
  const app = { disableHardwareAcceleration() {}, exit: (c) => seen.exit.push(c) };
  const load = Module._load;
  const saved = { argv: process.argv, execve: process.execve, uncaught: process.listeners('uncaughtException'), out: process.stdout.listeners('error'), err: process.stderr.listeners('error') };
  Module._load = function (id, parent, ...rest) {
    if (parent && parent.filename === ENTRY) {
      if (id === 'electron') return { app };
      if (id === './main') { seen.main += 1; return {}; }
      if (id === './cli') return { main: async (args) => { seen.cli.push(args); return 0; } };
    }
    return load.call(this, id, parent, ...rest);
  };
  process.argv = ['/opt/gutcheck/gutcheck', ...argv];
  process.execve = execve && ((...a) => { seen.execve.push(a); return execve(...a); });
  delete require.cache[ENTRY];
  try { require(ENTRY); } finally {
    Module._load = load;
    process.argv = saved.argv;
    process.execve = saved.execve;
    for (const [st, ev, keep] of [[process, 'uncaughtException', saved.uncaught], [process.stdout, 'error', saved.out], [process.stderr, 'error', saved.err]]) {
      for (const l of st.listeners(ev)) if (!keep.includes(l)) st.removeListener(ev, l);
    }
  }
  return seen;
}

test('--mcp becomes plain Node with the same arguments', () => {
  const seen = start(['--mcp', '--allow-actions'], () => {});
  assert.strictEqual(seen.execve.length, 1);
  const [file, args, env] = seen.execve[0];
  assert.strictEqual(file, process.execPath);
  assert.deepStrictEqual(args, [process.execPath, path.join(path.dirname(ENTRY), 'cli.js'), 'mcp', '--allow-actions']);
  assert.strictEqual(env.ELECTRON_RUN_AS_NODE, '1');
  assert.strictEqual(env.PATH, process.env.PATH);
});

test('--mcp runs in Electron when the process cannot be swapped', () => {
  for (const execve of [undefined, () => { throw new Error('not here'); }]) {
    const seen = start(['--mcp'], execve);
    assert.deepStrictEqual(seen.cli, [['mcp']]);
  }
});

test('--cli and the window stay in Electron', () => {
  const cli = start(['--ozone-platform=headless', '--cli', 'status', '--json'], () => {});
  assert.deepStrictEqual([cli.execve.length, cli.cli], [0, [['status', '--json']]]);
  const win = start([], () => {});
  assert.deepStrictEqual([win.execve.length, win.main], [0, 1]);
});

test('programs the CLI starts do not run as Node', () => {
  process.env.ELECTRON_RUN_AS_NODE = '1';
  delete require.cache[require.resolve('../src/cli')];
  require('../src/cli');
  assert.strictEqual(process.env.ELECTRON_RUN_AS_NODE, undefined);
});
