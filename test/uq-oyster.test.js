// uQ hand-offs: oysterAV checks a fresh clone, the remote cache stays small under uQ and pauses
// when the disk is nearly full.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanClone } = require('../src/uq-oyster');
const { scanOne, LOW_DISK } = require('../src/remote-stage');
const { setupUq, UQ_CACHE_GB } = require('../src/uq-setup');
const { normalizeRemoteSettings } = require('../src/remote-settings');
const { ensureEmptyRepo } = require('../src/remote-scan');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const result = (o) => JSON.stringify({ job_id: 'j', clean: true, findings: [], pack_errors: [], ...o });

test('oysterAV not installed: nothing runs and nothing is said', async () => {
  let ran = false;
  const r = await scanClone('/x', { exists: () => false, run: async () => { ran = true; } });
  assert.equal(ran, false);
  assert.deepEqual(r, { ran: false, clean: null, threats: [], note: null });
});

test('oysterAV: the quick scan of the clone only, clean, threats and busy', async () => {
  const calls = [];
  const clean = await scanClone('/w/repo', { exists: () => true, run: async (cmd, args) => { calls.push([cmd, ...args]); return { ok: true, code: 0, stdout: result({}) }; } });
  assert.deepEqual(calls[0], ['/usr/bin/oyst-cli', 'scan', '--profile', 'quick', '--json', '--', '/w/repo']);
  assert.equal(clean.clean, true);
  assert.match(clean.note, /clean/);
  const bad = await scanClone('/w/repo', { exists: () => true, run: async () => ({ ok: false, code: 1, stdout: result({ clean: false, findings: [{ pack: 'clamav', path: '/w/repo/a.exe', threat_name: 'Win.Test.EICAR' }] }) }) });
  assert.equal(bad.clean, false);
  assert.deepEqual(bad.threats, [{ path: '/w/repo/a.exe', name: 'Win.Test.EICAR' }]);
  assert.match(bad.note, /1 threat in the clone/);
  const busy = await scanClone('/w/repo', { exists: () => true, run: async () => ({ ok: false, code: 3, stdout: '' }) });
  assert.equal(busy.ran, false);
  assert.match(busy.note, /busy/);
  const errs = await scanClone('/w/repo', { exists: () => true, run: async () => ({ ok: true, code: 0, stdout: result({ clean: false, pack_errors: [{ pack: 'clamav', error: 'x' }] }) }) });
  assert.equal(errs.clean, null);
  assert.match(errs.note, /could not finish/);
});

test('setup --uq limits the remote cache to 2 GB once, and keeps a limit the user set', async () => {
  const home = tmp('gutcheck-uqhome-');
  const data = tmp('gutcheck-uqdata-');
  const runner = async () => ({ ok: true, stdout: '', stderr: '' });
  const env = { XDG_CONFIG_HOME: path.join(home, '.config') };
  await setupUq({ dataDir: data, env, home, runner });
  const read = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
  assert.equal(read().remote.cacheMaxGB, UQ_CACHE_GB);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ...read(), remote: { enabled: true, cacheMaxGB: 7 } }));
  await setupUq({ dataDir: data, env, home, runner });
  assert.deepEqual(read().remote, { enabled: true, cacheMaxGB: 7 });
});

test('under 10% free: no new copy is made, an existing copy is still refreshed', async () => {
  assert.equal(LOW_DISK, 0.1);
  const root = tmp('gc-low-');
  const synced = [];
  const cache = { root, has: (l) => l.name === 'old', sync: async (l) => { synced.push(l.name); return { ok: false, error: 'stop here' }; }, evictFor() {}, sizeBytes: () => 0 };
  const ctx = { settings: normalizeRemoteSettings({ enabled: true }), cache, emptyDir: () => ensureEmptyRepo(root), ghRes: null, policy: {}, keep: new Set(), freeShare: () => 0.05 };
  const L = (name) => ({ owner: 'octo', name, diskKB: 10, defaultBranch: 'main' });
  const fresh = await scanOne(L('new'), ctx);
  assert.deepEqual(synced, []);
  assert.ok(fresh.res.findings.some((f) => f.id === 'uncloned-disk-low'));
  await scanOne(L('old'), ctx).catch(() => null);
  assert.deepEqual(synced, ['old']);
});
