// Workspace scale: the same fix in every repo (fix --all, gutcheck_plan all: true, the overview button),
// pacing by the GitHub rate limit, report --cached and --agent, and stale agent MCP registrations.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isolatedEnv } = require('./helpers/env');
const { main } = require('../src/cli');
const { parseArgs, usageError, commandHelp } = require('../src/cli-args');
const { createService } = require('../src/service');
const { createEngine } = require('../src/engine');
const { createServer } = require('../src/mcp');
const Bulk = require('../src/bulk');
const { buildStatus, writeStatus } = require('../src/uq-status');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
function addRepo(root, name, files = {}) {
  const d = path.join(root, name);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  sh(d, 'config', 'user.email', 't@t'); sh(d, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(d, 'README.md'), `# ${name}\n`);
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(d, f), t);
  sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', 'init');
  return d;
}
function workspace() {
  const root = tmp('gutcheck-bulkws-');
  addRepo(root, 'alpha'); addRepo(root, 'beta'); addRepo(root, 'gamma', { '.editorconfig': 'root = true\n' });
  return root;
}
function cli(env) {
  return async (...argv) => { const o = []; const e = []; const code = await main(argv, { out: (s) => o.push(s), err: (s) => e.push(s), env }); return { code, out: o.join('\n'), err: e.join('\n') }; };
}

// Scan results with a GitHub remote, as the scanner leaves them (no folder is read to plan these).
const gh = (name, remote = {}, extra = {}) => ({
  path: `/work/${name}`, name, score: 90, grade: 'A', git: { branch: 'main', branches: [], dirty: 0 },
  remote: { owner: 'o', name, defaultBranch: 'main', viewerPermission: 'ADMIN', archived: false, isPublic: true, ...remote },
  findings: [{ id: 'code-scanning-off', category: 'Security features', severity: 'info', title: 'Code scanning (CodeQL) is not set up', detail: 'x', fix: { type: 'security-enable', label: 'Enable', feature: 'code-scanning' } }],
  security: {}, ...extra,
});

test('cli parsing: fix --all, report --cached --agent, agents update, and their help', () => {
  assert.deepEqual(parseArgs(['fix', '--all', 'no-editorconfig', 'commit=true']), { _: ['fix', 'no-editorconfig', 'commit=true'], flags: { all: true } });
  assert.equal(usageError('report', { cached: true, agent: true }), null);
  assert.equal(usageError('agents', {}, ['update']), null);
  assert.match(usageError('agents', {}, ['updte']), /did you mean update/);
  assert.match(commandHelp('fix'), /fix --all <finding\|action>/);
  assert.match(commandHelp('report'), /--cached .*last scan/s);
  assert.match(commandHelp('status'), /GitHub API/);
});

test('combine: failures, dangerous fixes and code-running fixes are skipped with the reason', () => {
  const targets = ['a', 'b', 'c', 'd'].map((name) => ({ name }));
  const { plans, skipped } = Bulk.combine(targets, [
    { ok: true, token: 't1', risk: 'safe' },
    { ok: false, error: 'Admin permission is required.' },
    { ok: true, token: 't3', risk: 'danger', confirmName: 'c' },
    { ok: true, token: 't4', risk: 'caution', runsRepoCode: true },
  ]);
  assert.deepEqual(plans.map((p) => p.token), ['t1']);
  assert.deepEqual(skipped.map((s) => [s.repo, s.token || null]), [['b', null], ['c', 't3'], ['d', 't4']]);
  assert.equal(skipped[0].reason, 'Admin permission is required.');
  assert.match(skipped[1].reason, /^Dangerous: fix it one repo at a time/);
  assert.deepEqual(Bulk.groupSkipped([{ repo: 'x', reason: 'r1' }, { repo: 'y', reason: 'r1' }, { repo: 'z', reason: 'r2' }]), [{ reason: 'r1', repos: ['x', 'y'] }, { reason: 'r2', repos: ['z'] }]);
  assert.deepEqual(Bulk.headline('push', [{ risk: 'safe' }, { risk: 'caution' }], [{}]), { title: 'push: 2 of 3 repos', risk: 'caution' });
});

test('planBulk: one plan per repo that can take it; private without Advanced Security, no admin and no remote are skipped with why', async () => {
  const known = new Map([
    ['/work/pub', gh('pub')],
    ['/work/priv', gh('priv', { isPublic: false })],
    ['/work/ghas', gh('ghas', { isPublic: false }, { security: { advancedSecurity: 'enabled' } })],
    ['/work/ro', gh('ro', { viewerPermission: 'WRITE' })],
    ['/work/on', gh('on', {}, { security: { codeScanning: 'configured' } })],
  ]);
  const svc = createService({ known, settings: () => ({}), audit() {}, pace: async () => ({ go: true }) });
  const b = await svc.planBulk({ action: { type: 'security-enable', feature: 'code-scanning' } });
  assert.ok(b.ok, b.error);
  assert.deepEqual(b.plans.map((p) => p.repoName), ['ghas', 'pub'], 'in name order');
  assert.ok(b.plans.every((p) => p.display[0].text === `gh api -X PATCH repos/o/${p.repoName}/code-scanning/default-setup -f state=configured`));
  const why = Object.fromEntries(b.skipped.map((s) => [s.repo, s.reason]));
  assert.match(why.priv, /private repo needs GitHub Advanced Security/);
  assert.equal(why.ro, 'Admin permission is required.');
  assert.match(why.on, /already on/);
  assert.equal(b.title, 'security-enable: 2 of 5 repos');

  const byFinding = await svc.planBulk({ finding: 'code-scanning-off' });
  assert.equal(byFinding.plans.length + byFinding.skipped.length, 5, 'every repo with the finding is listed');
  assert.match((await svc.planBulk({ finding: 'nope' })).error, /No repo has the finding "nope"/);
});

test('pacing: a batch across repos checks the rate first and stops with a clear message; nothing runs', async () => {
  const known = new Map([['/work/a', gh('a')], ['/work/b', gh('b')]]);
  const calls = [];
  const svc = createService({ known, settings: () => ({}), audit() {}, pace: async () => { calls.push(1); return { go: false, error: 'Stopped: only 12 of 5000 GitHub API calls are left until 14:05. Run the rest again after that.' }; } });
  const b = await svc.planBulk({ finding: 'code-scanning-off' });
  const out = await svc.applyActions(b.plans.map((p) => p.token));
  assert.deepEqual(out.map((r) => [r.repoName, r.ok, r.skipped]), [['a', false, true], ['b', false, true]]);
  assert.match(out[1].error, /only 12 of 5000 GitHub API calls/);
  assert.equal(calls.length, 1, 'asked once, then the rest are skipped');
});

test('createPacer: plenty goes on, a close reset waits, a far one stops; unknown never stops', async () => {
  const now = () => Date.parse('2026-12-11T12:00:00Z');
  const slept = [];
  const waits = [];
  const pacer = (core) => Bulk.createPacer({ refresh: async () => ({ core }), now, sleep: async (ms) => slept.push(ms), onWait: (w) => waits.push(w.text) });
  assert.deepEqual(await pacer({ remaining: 4000, limit: 5000, reset: '2026-12-11T12:30:00Z' })(), { go: true });
  assert.deepEqual(await pacer(null)(), { go: true });
  const w = await pacer({ remaining: 50, limit: 5000, reset: '2026-12-11T12:05:00Z' })();
  assert.equal(w.go, true);
  assert.equal(slept[0], 5 * 60 * 1000 + 1000);
  assert.match(waits[0], /GitHub API calls are low \(50 left\): waiting until/);
  const stop = await pacer({ remaining: 50, limit: 5000, reset: '2026-12-11T12:40:00Z' })();
  assert.equal(stop.go, false);
  assert.match(stop.error, /^Stopped: only 50 of 5000 GitHub API calls are left until/);
  assert.equal(slept.length, 1, 'a far reset is not waited for');
});

test('status shows the core calls left at the scan and the reset time', async () => {
  const data = tmp('gutcheck-bulkdata-');
  const now = Date.now();
  const st = buildStatus('/w', [], { now, rate: { core: { remaining: 4321, limit: 5000, reset: new Date(now + 600000).toISOString() } } });
  assert.deepEqual(Object.keys(st.rate.core), ['remaining', 'limit', 'reset']);
  writeStatus(data, st);
  const r = await cli(isolatedEnv({ GUTCHECK_DATA_DIR: data }))('status');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /GitHub API: 4321 of 5000 core calls left at the scan, resets at /);
  assert.match(Bulk.rateLine({ core: { remaining: 10, limit: 5000, reset: new Date(now - 1000).toISOString() } }, now), /has reset since the scan/);
  assert.equal(Bulk.rateLine({ core: null }), null);
});

test('fix --all: one preview for every repo with the finding, --yes runs each; an action lists skipped repos with the reason', async () => {
  const root = workspace();
  const run = cli(isolatedEnv({ GUTCHECK_DATA_DIR: tmp('gutcheck-bulkdata-') }));
  const p = await run('fix', '--all', 'no-editorconfig', '--root', root);
  assert.equal(p.code, 0, p.err);
  assert.match(p.out, /^no-editorconfig: 2 of 2 repos/);
  assert.match(p.out, /\nalpha: /);
  assert.match(p.out, /\nbeta: /);
  assert.ok(!/gamma/.test(p.out), 'gamma has the file already: not listed');
  assert.match(p.out, /Nothing was run\. Add --yes to run these in all 2 repos\./);
  assert.ok(!fs.existsSync(path.join(root, 'alpha', '.editorconfig')));

  const y = await run('fix', '--all', 'no-editorconfig', '--root', root, '--yes');
  assert.equal(y.code, 0, y.err);
  assert.match(y.out, /ok +alpha: /);
  assert.match(y.out, /2 done\./);
  assert.ok(fs.existsSync(path.join(root, 'alpha', '.editorconfig')) && fs.existsSync(path.join(root, 'beta', '.editorconfig')));

  const push = await run('fix', '--all', 'push', '--root', root);
  assert.equal(push.code, 0, push.err);
  assert.match(push.out, /Skipped 3:\n {2}alpha, beta, gamma: /, 'the same reason once, with every repo');
  assert.match(push.out, /Nothing to run\./);

  const typo = await run('fix', '--all', 'no-licnse', '--root', root);
  assert.equal(typo.code, 1);
  assert.match(typo.err, /No repo has the finding "no-licnse"\. Did you mean no-license\?/);
  assert.equal((await run('fix', '--all', '--root', root)).code, 1);
});

test('bulk apply: one failed repo does not stop the others', async () => {
  const root = workspace();
  const env = isolatedEnv({ GUTCHECK_DATA_DIR: tmp('gutcheck-bulkdata-') });
  const e = createEngine({ allowActions: true, env, via: 'cli' });
  await e.scan({ root });
  const p = await e.plan({ items: [{ all: true, finding: 'no-editorconfig' }] });
  assert.ok(p.ok, p.error);
  assert.deepEqual(p.plans.map((x) => x.repo), ['alpha', 'beta']);
  fs.writeFileSync(path.join(root, 'alpha', '.editorconfig'), 'mine\n'); // appears after the preview
  const r = await e.apply({ tokens: p.plans.map((x) => x.token) });
  assert.deepEqual(r.results.map((x) => [x.repo, x.ok]), [['alpha', false], ['beta', true]]);
  assert.equal(fs.readFileSync(path.join(root, 'alpha', '.editorconfig'), 'utf8'), 'mine\n', 'never overwritten');
  assert.match((await e.plan({ items: [{ all: true, finding: 'no-license' }, { repo: 'alpha', finding: 'no-license' }] })).error, /without other items/);
});

test('MCP: gutcheck_plan all: true is refused read-only and plans every repo with actions allowed', async () => {
  const root = workspace();
  const data = tmp('gutcheck-bulkdata-');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ root }));
  const env = isolatedEnv({ GUTCHECK_DATA_DIR: data });
  const call = async (engine, args) => { const sent = []; const s = createServer({ engine, send: (m) => sent.push(m) }); await s.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: {} }); await s.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'gutcheck_plan', arguments: args } }); return sent[1].result; };
  const ro = await call(createEngine({ env, via: 'mcp' }), { items: [{ all: true, finding: 'no-editorconfig' }] });
  assert.equal(ro.isError, true);
  assert.match(ro.content[0].text, /--allow-actions/);
  const ok = await call(createEngine({ env, via: 'mcp', allowActions: true }), { items: [{ all: true, finding: 'no-editorconfig' }] });
  const body = JSON.parse(ok.content[0].text);
  assert.deepEqual(body.plans.map((x) => x.repo), ['alpha', 'beta']);
  assert.equal(body.bulk.title, 'no-editorconfig: 2 of 2 repos');
  assert.deepEqual(body.skipped, []);
});

test('report --cached builds from the stored scan without scanning; --agent starts with the brief', async () => {
  const root = workspace();
  const data = tmp('gutcheck-bulkdata-');
  const run = cli(isolatedEnv({ GUTCHECK_DATA_DIR: data }));
  const none = await run('report', '--cached');
  assert.equal(none.code, 1);
  assert.match(none.err, /No stored scan yet/);
  assert.equal((await run('scan', root)).code, 0);
  assert.equal(fs.statSync(path.join(data, 'last-scan.json')).mode & 0o777, 0o600);
  addRepo(root, 'delta'); // after the scan: a rescan would list it
  const all = await run('report', '--cached');
  assert.equal(all.code, 0, all.err);
  assert.match(all.text || all.out, /alpha/);
  assert.ok(!/^## .*delta/m.test(all.out), (all.out.match(/.*delta.*/g) || []).join("\n"));
  const one = await run('report', 'beta', '--cached', '--agent');
  assert.equal(one.code, 0, one.err);
  assert.match(one.out, /^# Brief: fix beta from GutCheck's report/);
  assert.match(one.out, /one draft pull request/);
  assert.match(one.out, /never merge/);
  assert.ok(!/alpha/.test(one.out.split('---')[1]), 'only beta\'s report follows');
});

test('MCP prompt fix_repo: the agent brief and that repo\'s report', async () => {
  const root = workspace();
  const data = tmp('gutcheck-bulkdata-');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ root }));
  const sent = [];
  const s = createServer({ engine: createEngine({ env: isolatedEnv({ GUTCHECK_DATA_DIR: data }), via: 'mcp' }), send: (m) => sent.push(m) });
  await s.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: {} });
  assert.deepEqual(sent[0].result.capabilities.prompts, { listChanged: false });
  await s.handle({ jsonrpc: '2.0', id: 1, method: 'prompts/list' });
  assert.deepEqual(sent[1].result.prompts.map((p) => p.name), ['fix_repo']);
  await s.handle({ jsonrpc: '2.0', id: 2, method: 'prompts/get', params: { name: 'fix_repo', arguments: { repo: 'alpha' } } });
  const text = sent[2].result.messages[0].content.text;
  assert.match(text, /^# Brief: fix alpha/);
  assert.match(text, /alpha/);
  await s.handle({ jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'fix_repo', arguments: {} } });
  assert.equal(sent[3].error.code, -32602);
});

test('no-auto-delete: the finding, the report note and the plan warn about workflows that check out the merged branch', async () => {
  const { buildReport } = require('../src/report');
  const f = { id: 'no-auto-delete', category: 'Repo', severity: 'info', title: 'Merged branches are not deleted automatically', detail: 'x', fix: { type: 'repo-edit', deleteBranchOnMerge: true } };
  const text = buildReport({ repos: [{ ...gh('app'), findings: [f] }] });
  assert.match(text, /checks out the PR's branch after the merge .* will fail once the branch is deleted/);
  const svc = createService({ known: new Map([['/work/app', gh('app')]]), settings: () => ({}), audit() {} });
  const [p] = await svc.planActions([{ dir: '/work/app', action: { type: 'repo-edit', deleteBranchOnMerge: true } }]);
  assert.ok(p.ok, p.error);
  assert.match(p.warnings[0], /will fail once the branch is deleted automatically/);
});

test('app: a finding group in several repos gets "Fix in all N repos…", reviewed in the usual dialog with the skipped repos', async () => {
  const { boot, tick, REPOS } = require('./helpers/dom');
  const f = { id: 'no-auto-delete', severity: 'info', category: 'Repo', title: 'Merged branches are not deleted automatically', detail: '', fix: { type: 'repo-edit', label: 'Turn on auto-delete…', deleteBranchOnMerge: true } };
  const t = await boot({ repos: REPOS.map((r) => ({ ...r, findings: [...r.findings, f] })) });
  const click = (el) => el.dispatchEvent(new t.w.MouseEvent('click', { bubbles: true }));
  t.w.api.planBulk = async (id) => { t.calls.push(['planBulk', id]); return { ok: true, title: 'no-auto-delete: 2 of 3 repos', plans: ['alpha', 'beta'].map((n, k) => ({ ok: true, token: 'b' + k, repoName: n, title: 'Edit repository settings', risk: 'caution', display: [{ text: `gh repo edit me/${n} --delete-branch-on-merge=true` }], warnings: [] })), skipped: [{ repo: 'gamma', reason: 'Repository is archived.' }] }; };
  t.w.api.applyActions = async (tokens) => { t.calls.push(['apply', tokens]); return tokens.map((tk) => ({ ok: true, repoName: tk, title: 'x', results: [] })); };
  click(t.$('#scan')); await tick(80);
  click(t.$('#overview')); await tick();
  const b = t.$$('#detail button').find((x) => x.textContent === 'Fix in all 3 repos…');
  assert.ok(b, 'the button is on the group');
  click(b); await tick();
  assert.deepEqual(t.calls.find((c) => c[0] === 'planBulk'), ['planBulk', 'no-auto-delete']);
  assert.match(t.$('.modal').textContent, /Skipped gamma: Repository is archived\./);
  click(t.$$('.modal button').find((x) => /^Apply 2 changes$/.test(x.textContent))); await tick(80);
  assert.deepEqual(t.calls.find((c) => c[0] === 'apply'), ['apply', ['b0', 'b1']]);
});
