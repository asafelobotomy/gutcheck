// What an agent gets from the engine over MCP: new findings against the stored baseline, the age of a
// scan, one repo read again, parallel scans, and applying a batch (pacing, cancelling).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createEngine } = require('../src/engine');
const { createService } = require('../src/service');
const { applyTokens } = require('../src/engine-apply');
const { isolatedEnv, chooseWorkspace } = require('./helpers/env');

const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();

// Two repos without a GitHub remote, and a private data folder. make(opts) is an engine on them.
function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-mcpeng-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'ws');
  const data = path.join(base, 'data');
  fs.mkdirSync(data);
  for (const n of ['alpha', 'beta']) {
    const d = path.join(root, n);
    fs.mkdirSync(d, { recursive: true });
    git(d, 'init', '-q', '-b', 'main');
    git(d, 'config', 'user.email', 't@t');
    git(d, 'config', 'user.name', 't');
    git(d, 'commit', '-q', '--allow-empty', '-m', 'init');
  }
  chooseWorkspace(data, root);
  return { root, make: (o = {}) => createEngine({ env: isolatedEnv({ GUTCHECK_DATA_DIR: data }), via: 'mcp', ...o }) };
}

test('new findings: compared with the stored baseline without a rescan, and asking does not use it up', async (t) => {
  const { root, make } = setup(t);
  const first = await make().fresh();
  assert.deepEqual([first.compared, first.findings], [false, []], 'nothing stored yet');
  assert.equal((await make().fresh({ rescan: true })).compared, false, 'the first baseline has nothing before it');
  fs.writeFileSync(path.join(root, 'beta', 'new.txt'), 'x');
  for (let i = 0; i < 2; i++) { // a server that starts later, twice: the same answer
    const r = await make().fresh();
    assert.equal(r.compared, true);
    assert.ok(Date.parse(r.since) > 0);
    assert.ok(r.findings.some((f) => f.repo === 'beta' && f.id === 'git-dirty'));
  }
  const e = make();
  assert.ok((await e.fresh({ rescan: true })).findings.some((f) => f.id === 'git-dirty'));
  assert.equal((await make().fresh()).findings.length, 0, 'a rescan here moved the baseline');
});

test('a kept scan says its age, and one repo can be read again on its own', async (t) => {
  const { root, make } = setup(t);
  const e = make();
  const o = await e.repos();
  assert.equal(o.ageMinutes, 0);
  assert.ok(Date.parse(o.scannedAt) > 0);
  fs.writeFileSync(path.join(root, 'beta', 'new.txt'), 'x');
  const has = async (a) => (await e.repoDetail({ repo: 'beta', ...a })).findings.some((f) => f.id === 'git-dirty');
  assert.equal(await has({}), false, 'the kept scan');
  assert.equal(await has({ rescan: true }), true);
  assert.equal(await has({}), true, 'and it stays');
});

test('findings: by id, only fixable ones, and page by page', async (t) => {
  const { make } = setup(t);
  const e = make();
  const all = await e.findings({});
  const byId = await e.findings({ id: 'no-readme' });
  assert.deepEqual(byId.findings.map((f) => f.repo).sort(), ['alpha', 'beta']);
  assert.ok((await e.findings({ id: 'no-*' })).total >= 2);
  assert.ok((await e.findings({ fixable: true })).findings.every((f) => f.fix));
  const pages = [await e.findings({ limit: 2 }), await e.findings({ limit: 1000, offset: 2 })];
  assert.deepEqual(pages.flatMap((p) => p.findings), all.findings);
  assert.equal(pages[1].total, all.total);
});

test('parallel scans of one kind wait for each other instead of failing', async (t) => {
  const { make } = setup(t);
  const e = make();
  const got = await Promise.all(['clutter', 'quality', 'tests'].flatMap((k) => ['alpha', 'beta'].map((r) => e[k]({ repos: [r] }))));
  assert.deepEqual(got.map((r) => [r.ok, r.repos && r.repos[0].name]), ['alpha', 'beta', 'alpha', 'beta', 'alpha', 'beta'].map((n) => [true, n]));
});

test('a stored scan is not planned on: the workspace is scanned first', async (t) => {
  const { root, make } = setup(t);
  await make().repos();
  fs.writeFileSync(path.join(root, 'beta', 'new.txt'), 'x');
  const e = make({ allowActions: true });
  assert.equal((await e.report({ repo: 'beta', cached: true })).ok, true);
  const p = await e.plan({ items: [{ repo: 'beta', finding: 'git-dirty', params: { message: 'Add new.txt' } }] });
  assert.equal(p.plans[0].ok, true, p.plans[0].error);
});

test('an agent fix whose path was written ~ on the way out is found again', async (t) => {
  const { make } = setup(t);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-mcphome-'));
  const was = process.env.HOME;
  process.env.HOME = home; // os.homedir() reads it, as for a real server
  t.after(() => { process.env.HOME = was; fs.rmSync(home, { recursive: true, force: true }); });
  const skill = path.join(home, '.claude', 'skills', 'old');
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: old\ndescription: x\n---\n');
  const e = make({ allowActions: true, env: { ...isolatedEnv({}), HOME: home, GUTCHECK_DATA_DIR: make().dataDir } });
  const plan = async (p) => (await e.plan({ items: [{ agentFix: { type: 'skill-remove', path: p } }] })).plans[0];
  const real = await plan(skill);
  assert.equal(real.ok, true, real.error);
  assert.equal((await plan('~/.claude/skills/old')).ok, true);
});

// ---- applying a batch, on the real service with its commands stood in for ----
const gh = (name) => ({ path: `/work/${name}`, name, git: { branch: 'main', branches: [], dirty: 0 }, remote: { owner: 'o', name, defaultBranch: 'main', viewerPermission: 'ADMIN', archived: false, isPublic: true }, findings: [], security: {} });

test('a batch over several repos reaches the service whole, so the GitHub rate limit paces it', async () => {
  const known = new Map(['a', 'b'].map((n) => [`/work/${n}`, gh(n)]));
  let asked = 0;
  const service = createService({ known, settings: () => ({}), audit() {}, pace: async () => { asked++; return { go: false, error: 'Stopped: few calls left.' }; } });
  const b = await service.planBulk({ action: { type: 'security-enable', feature: 'code-scanning' } });
  assert.equal(b.plans.length, 2, JSON.stringify(b));
  const r = await applyTokens({ service, readOnly: () => false }, { tokens: b.plans.map((p) => p.token) });
  assert.equal(asked, 1);
  assert.ok(r.results.every((x) => x.skipped && /few calls left/.test(x.error)));
});

test('cancelling a batch: the plan that is running finishes, the rest never start', async (t) => {
  const { root, make } = setup(t);
  const e = make({ allowActions: true });
  const p = await e.plan({ items: ['alpha', 'beta'].map((repo) => ({ repo, action: { type: 'create-branch', name: 'feat' } })) });
  const ctl = new AbortController();
  const steps = [];
  const r = await e.apply({ tokens: p.plans.map((x) => x.token), signal: ctl.signal, onProgress: (done, total, name, message) => { steps.push([done, total, message]); if (/git switch/.test(message)) ctl.abort(); } });
  assert.deepEqual(r.results.map((x) => [x.repo, x.ok, !!x.skipped]), [['alpha', true, false], ['beta', false, true]]);
  assert.match(git(path.join(root, 'alpha'), 'branch'), /feat/);
  assert.doesNotMatch(git(path.join(root, 'beta'), 'branch'), /feat/);
  assert.match(r.results[1].error, /Cancelled/);
  assert.ok(steps.every(([done, total], i) => total === 2 && (!i || done >= steps[i - 1][0])), JSON.stringify(steps));
});
