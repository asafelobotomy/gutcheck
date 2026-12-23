// Fixes from the audit of 2026-12-23 that have no better home (H2, M1, M2, M5, M6, L2, L3, L4, L7).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isolatedEnv, chooseWorkspace } = require('./helpers/env');
const { createEngine, ACTION_CATALOG } = require('../src/engine');
const { TOOLS } = require('../src/mcp');
const { readStatus } = require('../src/uq-status');
const { readLastScan } = require('../src/last-scan');

const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rm = (...d) => d.forEach((x) => fs.rmSync(x, { recursive: true, force: true }));
const tool = (n) => TOOLS.find((t) => t.name === n);

function workspace() {
  const root = fs.realpathSync(tmp('gutcheck-a23-ws-'));
  for (const n of ['alpha', 'beta']) {
    const d = path.join(root, 'group', n);
    fs.mkdirSync(d, { recursive: true });
    sh(d, 'init', '-q', '-b', 'main');
    sh(d, 'config', 'user.email', 't@t');
    sh(d, 'config', 'user.name', 't');
    sh(d, 'commit', '-q', '--allow-empty', '-m', 'init');
  }
  fs.mkdirSync(path.join(root, 'broken', '.git'), { recursive: true }); // a repo that cannot be read
  return root;
}

test('H2: an agent\'s scan of one folder does not replace the user\'s last scan or status', async () => {
  const root = workspace();
  const data = tmp('gutcheck-a23-data-');
  try {
    chooseWorkspace(data, root);
    const e = createEngine({ env: isolatedEnv({ GUTCHECK_DATA_DIR: data }), via: 'mcp' });
    const whole = await tool('gutcheck_overview').run(e, {});
    assert.ok(whole.ok, whole.error);
    assert.equal(whole.note, undefined);
    const before = { status: readStatus(data), scan: readLastScan(data) };
    assert.equal(before.scan.root, root);
    const part = await tool('gutcheck_overview').run(e, { root: path.join(root, 'group', 'alpha') });
    assert.ok(part.ok, part.error);
    assert.equal(part.count, 1);
    assert.match(part.note, /one folder inside/);
    assert.equal(readLastScan(data).root, root, 'report --cached still reads the whole workspace');
    assert.equal(readLastScan(data).results.length, before.scan.results.length);
    assert.deepEqual(readStatus(data), before.status, 'the status file is untouched');
    const again = await tool('gutcheck_overview').run(e, { rescan: true });
    assert.equal(again.note, undefined);
    assert.equal(again.count, whole.count);
  } finally { rm(root, data); }
});

test('M1: an agent\'s machine-level plan lasts as long as its repo plans', async () => {
  const { createAgentConnect } = require('../src/agent-connect');
  const { AGENT_PLAN_TTL } = require('../src/service');
  const home = tmp('gutcheck-a23-home-');
  const data = tmp('gutcheck-a23-data-');
  const realNow = Date.now;
  try {
    const stale = () => { const f = path.join(home, `.claude.json.tmp.${Math.random()}`); fs.writeFileSync(f, '{}'); const t = (realNow() - 10 * 86400000) / 1000; fs.utimesSync(f, t, t); };
    const make = (planTtl) => createAgentConnect({ home, env: { PATH: '' }, platform: 'linux', trash: async (p) => fs.rmSync(p), launch: { dataDir: data }, planTtl });
    for (const [ttl, ok] of [[undefined, false], [AGENT_PLAN_TTL, true]]) {
      stale();
      const ac = make(ttl);
      const p = ac.planFix({ type: 'agent-config-cleanup' });
      assert.equal(p.ok, true, p.error);
      Date.now = () => realNow() + 6 * 60 * 1000; // the user took six minutes to say yes
      const r = await ac.apply(p.token);
      Date.now = realNow;
      assert.equal(r.ok, ok, r.error);
    }
  } finally { Date.now = realNow; rm(home, data); }
});

test('M2: the catalogue lists every action that can be planned, and nothing else', () => {
  const real = require('../src/actions').types().filter((t) => !require('../src/secrets-glue').SECRET_TYPES.has(t)).sort();
  assert.deepEqual(Object.keys(ACTION_CATALOG).sort(), real);
  for (const [k, v] of Object.entries(ACTION_CATALOG)) assert.ok(v.about && v.params && typeof v.params === 'object', k);
});

test('M5: a pinned allowScripts entry names the version in the lockfile', () => {
  const pkg = require('../package.json');
  const lock = require('../package-lock.json');
  for (const key of Object.keys(pkg.allowScripts || {})) {
    const at = key.lastIndexOf('@');
    if (at <= 0) continue; // a bare name allows any version
    const name = key.slice(0, at);
    assert.equal(key.slice(at + 1), lock.packages[`node_modules/${name}`].version, `${key} is not the installed version, so npm would skip its install script`);
  }
  assert.ok(Object.keys(pkg.allowScripts).some((k) => k === 'electron' || k.startsWith('electron@')));
});

test('M6: Fix all on a repo that could not be scanned says so instead of planning nothing', async () => {
  const root = workspace();
  const data = tmp('gutcheck-a23-data-');
  try {
    chooseWorkspace(data, root);
    const e = createEngine({ env: isolatedEnv({ GUTCHECK_DATA_DIR: data }), via: 'mcp', allowActions: true });
    const ov = await e.repos();
    const bad = ov.repos.find((r) => r.error);
    if (!bad) return; // this git reads the folder after all: nothing to check
    const p = await e.plan({ items: [{ repo: bad.path, all: true }] });
    assert.ok(p.ok, p.error);
    assert.equal(p.plans.length, 1);
    assert.equal(p.plans[0].ok, false);
    assert.match(p.plans[0].error, /could not be scanned/);
  } finally { rm(root, data); }
});

test('L2: the status file\'s security list follows the ignore rules\' categories and prefixes', () => {
  const { buildStatus } = require('../src/uq-status');
  const f = (id, category) => ({ id, category, severity: 'warn', title: id });
  const s = buildStatus('/w', [{ name: 'a', path: '/w/a', grade: 'B', score: 80, findings: [f('repo-access', 'Access'), f('agent-trust-hook', 'AI agents'), f('wf-unpinned', 'CI'), f('no-readme', 'Docs'), f('git-dirty', 'Working tree')] }]);
  assert.deepEqual(s.security.map((x) => x.id).sort(), ['agent-trust-hook', 'repo-access', 'wf-unpinned']);
});

test('L3: data files are replaced through a temp file of their own; a damaged settings file turns Read-only on', () => {
  const { writeAtomic } = require('../src/atomic');
  const { createSettingsStore } = require('../src/settings');
  const dir = tmp('gutcheck-a23-data-');
  try {
    const file = path.join(dir, 'x.json');
    const names = [];
    const io = { ...fs, writeFileSync: (p, ...a) => { names.push(p); return fs.writeFileSync(p, ...a); } };
    writeAtomic(file, 'one', { io });
    writeAtomic(file, 'two', { io });
    assert.equal(fs.readFileSync(file, 'utf8'), 'two');
    assert.notEqual(names[0], names[1], 'two writers never share a temp file');
    assert.ok(names.every((n) => n !== file + '.tmp' && n.startsWith(file + '.') && n.endsWith('.tmp')));
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.throws(() => writeAtomic(path.join(dir, 'missing', 'y.json'), 'x'));
    assert.deepEqual(fs.readdirSync(dir), ['x.json'], 'no temp file is left behind');

    const sf = path.join(dir, 'settings.json');
    fs.writeFileSync(sf, '{"readOnly": tr');
    const store = createSettingsStore(sf);
    assert.deepEqual(store.load(), { readOnly: true });
    assert.equal(fs.readFileSync(sf + '.bad', 'utf8'), '{"readOnly": tr');
    assert.deepEqual(createSettingsStore(sf).load(), { readOnly: true }, 'and it stays on for the next process');
    assert.deepEqual(store.update({ readOnly: false }), { readOnly: false }, 'until the user turns it off');
  } finally { rm(dir); }
});

test('L4: a killed run\'s day-old temp folders are removed, newer ones and other names are kept', () => {
  const { sweepStale, privateTmp, STALE_MS } = require('../src/tmp-sweep');
  const base = tmp('gutcheck-a23-tmp-');
  try {
    const mk = (n, ageMs) => { const d = path.join(base, n); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'f'), 'x'); const t = (Date.now() - ageMs) / 1000; fs.utimesSync(d, t, t); return d; };
    const old = mk('gutcheck-history-old', STALE_MS + 60000);
    const fresh = mk('gutcheck-history-new', 1000);
    const other = mk('someone-else-old', STALE_MS + 60000);
    fs.writeFileSync(path.join(base, 'gutcheck-history-file'), 'x');
    assert.equal(sweepStale('gutcheck-history-', { tmp: base }), 1);
    assert.ok(!fs.existsSync(old) && fs.existsSync(fresh) && fs.existsSync(other));
    const d = privateTmp('gutcheck-history-', { tmp: base });
    assert.ok(fs.statSync(d).isDirectory() && path.dirname(d) === base);
  } finally { rm(base); }
});

test('L7: a branch name with characters an ignore rule cannot hold still gives an id that can be ignored', () => {
  const { idPart, branchFindings } = require('../src/remote-branches');
  const ID_RE = /^[A-Za-z0-9][\w.:/-]{0,120}\*?$/; // policy.js
  for (const n of ['fix#12', 'wip@home', 'a+b', 'ünï', 'x'.repeat(300), 'feature/ok-1.2']) assert.match(`gh-branch-no-pr-${idPart(n)}`, ID_RE, n);
  assert.equal(idPart('feature/ok-1.2'), 'feature/ok-1.2', 'ordinary names are unchanged');
  assert.equal(typeof branchFindings, 'function');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'policy.js'), 'utf8'), /\[\\w\.:\/-\]\{0,120\}/, 'the rule this test copies is still policy.js\'s');
});
