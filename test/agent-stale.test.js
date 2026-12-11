// Stale MCP registrations: an agent's config still runs an older unpacked GutCheck (mcp-app/<version>/)
// than the one installed. The app's AI agents settings, `gutcheck agents` and `gutcheck setup` offer
// the update; `gutcheck agents update` plans it and runs it with --yes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { version } = require('../package.json');
const { createAgentConnect, staleRegistrations } = require('../src/agent-connect');
const { registeredVersion, isOutdated, recordAppVersion } = require('../src/app-version');
const { staleOffer, agentsUpdate } = require('../src/cli-agents');
const { main } = require('../src/cli');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-stale-'));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

function machine(from = '0.1.0') {
  const home = tmp();
  const data = path.join(home, 'data');
  const old = path.join(data, 'mcp-app', from, 'squashfs-root', 'gutcheck');
  put(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { gutcheck: { type: 'stdio', command: old, args: ['--mcp', '--allow-actions'] } } }));
  fs.mkdirSync(data, { recursive: true });
  recordAppVersion(data, version);
  return { home, data, env: { HOME: home, PATH: '' } };
}

test('registeredVersion and isOutdated: the version an unpacked copy runs, compared with the installed one', () => {
  assert.equal(registeredVersion('/h/.config/GutCheck/mcp-app/0.28.1/squashfs-root/gutcheck'), '0.28.1');
  assert.equal(registeredVersion('/apps/GutCheck.AppImage'), null);
  assert.equal(registeredVersion('/x/mcp-app/latest/gutcheck'), null);
  assert.equal(isOutdated('0.28.1', '0.35.1'), true);
  assert.equal(isOutdated('0.35.1', '0.35.1'), false);
  assert.equal(isOutdated(null, '0.35.1'), false);
});

test('status: an agent on an older unpacked copy shows the versions and needs an update', () => {
  const { home, data, env } = machine();
  const ac = createAgentConnect({ home, platform: 'linux', env, launch: { env: { APPIMAGE: '/apps/G.AppImage' }, execPath: '/m/gutcheck', dataDir: data, version } });
  const c = ac.status().clients.find((x) => x.id === 'cursor');
  assert.deepEqual(c.stale, { from: '0.1.0', to: version });
  assert.equal(c.outdated, true);
  assert.deepEqual(staleRegistrations(version, { home, platform: 'linux', env }), [{ id: 'cursor', name: 'Cursor', from: '0.1.0', to: version, allowActions: true }]);
  assert.deepEqual(staleRegistrations('0.0.1', { home, platform: 'linux', env }), [], 'not older than what is installed');
});

test('the CLI offers the update, and agents update re-registers it with --yes (keeping --allow-actions)', async () => {
  const { home, data, env } = machine();
  assert.match(staleOffer(data, env).join('\n'), /Cursor runs GutCheck 0\.1\.0 as its MCP server, but .* is installed\.\n {2}Update it: gutcheck agents update/);

  const o = []; const e = [];
  const out = (s) => o.push(s); const err = (s) => e.push(s);
  assert.equal(await agentsUpdate({ dataDir: data, env, yes: false, out, err }), 1, 'outside the AppImage it points to the app');
  assert.match(e.join('\n'), /Settings > AI agents > Update/);

  const ran = [];
  const runner = async (cmd, args, opts) => { ran.push([cmd, ...args]); if (args[0] === '--appimage-extract') put(path.join(opts.cwd, 'squashfs-root', 'gutcheck'), '#!/bin/sh\n'); return { ok: true, stdout: '', stderr: '' }; };
  const launch = { env: { APPIMAGE: '/apps/G.AppImage' }, execPath: '/m/gutcheck', dataDir: data, version };
  o.length = 0;
  assert.equal(await agentsUpdate({ dataDir: data, env, yes: false, out, err, deps: { launch, runner } }), 0);
  assert.match(o.join('\n'), /Add GutCheck to Cursor: 0\.1\.0 -> .* \(keeps --allow-actions\)/);
  assert.match(o.join('\n'), /Nothing was run/);
  assert.equal(ran.length, 0, 'the preview runs nothing');
  assert.equal(await agentsUpdate({ dataDir: data, env, yes: true, out, err, deps: { launch, runner } }), 0, e.join('\n'));
  const entry = JSON.parse(fs.readFileSync(path.join(home, '.cursor', 'mcp.json'), 'utf8')).mcpServers.gutcheck;
  assert.equal(entry.command, path.join(data, 'mcp-app', version, 'squashfs-root', 'gutcheck'));
  assert.deepEqual(entry.args, ['--mcp', '--allow-actions']);
  assert.deepEqual(staleOffer(data, env), [], 'up to date now');

  o.length = 0;
  const code = await main(['agents', 'update'], { out, err, env: { ...env, GUTCHECK_DATA_DIR: data } });
  assert.equal(code, 0);
  assert.match(o.join('\n'), /Every connected agent runs the installed GutCheck/);
});
