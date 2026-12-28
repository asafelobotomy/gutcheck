// What GitHub charges for, off and on: the plans, the same change in every repo, the CI findings while
// Actions is off, the GitHub charges view and the switches on a repo's Settings tab.
const test = require('node:test');
const assert = require('node:assert');
const { plan } = require('../src/actions');
const { evaluate } = require('../src/checks');
const { createService } = require('../src/service');
const Charges = require('../src/renderer/charges');
const { boot, tick } = require('./helpers/dom');

const repo = (name, enabled, remote = {}, extra = {}) => ({
  path: '/w/' + name, name, score: 90, grade: 'A', findings: [], prs: [], ci: { failed: [] }, alerts: [], files: {}, hasWorkflows: true,
  remote: { owner: 'o', name, url: `https://github.com/o/${name}`, defaultBranch: 'main', viewerPermission: 'ADMIN', archived: false, ...remote },
  git: { branch: 'main', dirty: 0, ahead: 0, behind: 0, branches: [], remoteBranches: [], mergedBranches: [] },
  actionsSettings: enabled === null ? null : { enabled, allowedActions: enabled ? 'selected' : null, shaPinningRequired: enabled ? true : null, defaultPermissions: 'read', canApprovePrs: false }, ...extra,
});
const act = (setting) => ({ type: 'actions-settings', setting });

test('off and on are previewed PUTs; the undo of off restores what was allowed', async () => {
  const off = await plan(repo('a', true), act('off'));
  assert.ok(off.ok, off.error);
  assert.deepEqual(off.steps[0].args.slice(0, 4), ['api', '-X', 'PUT', 'repos/o/a/actions/permissions']);
  assert.deepEqual(JSON.parse(off.steps[0].input), { enabled: false });
  assert.equal(off.risk, 'caution');
  assert.equal(off.undo, 'gh api -X PUT repos/o/a/actions/permissions -F enabled=true -f allowed_actions=selected -F sha_pinning_required=true');
  const on = await plan(repo('a', false), act('on'));
  assert.deepEqual(JSON.parse(on.steps[0].input), { enabled: true });
  assert.match(on.undo, /enabled=false$/);
  assert.ok((await plan(repo('a', null), act('off'))).ok, 'an unknown state can still be set');
});

test('nothing to do when it is already so; refused when archived or without admin', async () => {
  assert.equal((await plan(repo('a', false), act('off'))).nothing, true);
  assert.equal((await plan(repo('a', true), act('on'))).nothing, true);
  assert.match((await plan(repo('a', true, { archived: true }), act('off'))).error, /archived/);
  assert.match((await plan(repo('a', true, { viewerPermission: 'WRITE' }), act('off'))).error, /Admin/);
});

test('every repo at once: planned where it applies, the rest skipped with a reason', async () => {
  const repos = [repo('a', true), repo('b', false), repo('c', true, { viewerPermission: 'READ' }), repo('d', true)];
  const s = createService({ known: new Map(repos.map((r) => [r.path, r])), settings: () => ({}), rescan: async () => null });
  const b = await s.planBulk({ action: act('off') });
  assert.deepEqual(b.plans.map((p) => p.repoName), ['a', 'd']);
  assert.deepEqual(b.skipped.map((x) => x.repo), ['b', 'c']);
});

test('a failed run has no re-run fix while Actions is off', () => {
  const failed = [{ databaseId: 5, workflowName: 'CI', headBranch: 'main', displayTitle: 'x', createdAt: new Date().toISOString(), url: 'https://github.com/o/a' }];
  const fix = (on) => evaluate({ ...repo('a', on), ci: { failed, error: null }, deps: { manifests: [], manifestsWithoutLock: [], outdatedNames: [] } }).findings.find((f) => f.id === 'ci-failed-5').fix;
  assert.equal(fix(true).type, 'run-rerun');
  assert.equal(fix(false), undefined);
});

const click = (el) => el.click();
const button = (el, text) => [...el.querySelectorAll('button')].find((b) => b.textContent === text);
const BASE = () => [repo('a', true), repo('b', false), repo('c', null), repo('d', true), repo('d-copy', true, { name: 'd' }), repo('old', true, { archived: true }), repo('theirs', true, { viewerPermission: 'READ' })];
async function open(repos = BASE()) {
  const t = await boot({ repos });
  click(t.$('#scan')); await tick(80);
  click(t.$('#actions')); await tick();
  return t;
}
const planned = (t) => t.calls.filter((c) => c[0] === 'plan').pop()[1].map((i) => [i.dir, i.action.setting]);

test('the view lists each repo you administer once, with its state, and switches one', async () => {
  const t = await open();
  const rows = t.$$('#detail .setrow');
  assert.deepEqual(rows.map((r) => [r.querySelector('b').textContent, r.querySelector('.status').textContent]), [['a', 'On'], ['b', 'Off'], ['c', 'Unknown'], ['d', 'On']]);
  assert.match(t.$('#detail').textContent, /2 repos not listed/);
  assert.equal(button(rows[0], 'Turn on…'), undefined);
  click(button(rows[1], 'Turn on…')); await tick();
  assert.deepEqual(planned(t), [['/w/b', 'on']]);
});

test('tick all, then turn off only the ones that are not off', async () => {
  const t = await open();
  click(t.$('#detail .listhead input[type=checkbox]')); await tick();
  assert.ok(button(t.$('.bulkbar'), 'Turn on 2…'));
  click(button(t.$('.bulkbar'), 'Turn off 3…')); await tick();
  assert.deepEqual(planned(t), [['/w/a', 'off'], ['/w/c', 'off'], ['/w/d', 'off']]);
});

test('the Settings tab has the switch, and the header says Actions is off', async () => {
  const t = await open();
  t.run("select('/w/b')"); await tick();
  assert.match(t.$('#detail .vit').textContent, /Actions off/);
  const line = t.$$('#detail .setrow').find((r) => r.querySelector('b').textContent === 'GitHub Actions');
  click(button(line, 'Turn on…')); await tick();
  assert.deepEqual(planned(t), [['/w/b', 'on']]);
  t.run("select('/w/theirs')"); await tick();
  assert.ok(!t.$$('#detail .setrow b').some((b) => b.textContent === 'GitHub Actions'), 'no switch without admin');
});

const org = (name, security, remote = {}) => repo(name, true, { ownerIsUser: false, isPublic: false, ...remote }, { security });
const sw = (product, setting) => ({ type: 'charge-switch', product, setting });

test('Git LFS: DELETE and PUT, always possible because GitHub cannot say its state', async () => {
  const off = await plan(repo('a', true, {}, { files: { lfs: true } }), sw('lfs', 'off'));
  assert.ok(off.ok, off.error);
  assert.deepEqual(off.steps[0].args, ['api', '-X', 'DELETE', 'repos/o/a/lfs']);
  assert.equal(off.undo, 'gh api -X PUT repos/o/a/lfs');
  assert.match(off.warnings.join(' '), /tracks files with Git LFS/);
  assert.doesNotMatch((await plan(repo('a', true), sw('lfs', 'off'))).warnings.join(' '), /tracks files/);
  assert.deepEqual((await plan(repo('a', true), sw('lfs', 'on'))).steps[0].args, ['api', '-X', 'PUT', 'repos/o/a/lfs']);
});

test('organization products: the request each one sends, and what undo restores', async () => {
  const body = (p) => JSON.parse(p.steps[0].input).security_and_analysis;
  const cq = await plan(org('a', { codeQuality: 'configured' }), sw('code-quality', 'off'));
  assert.deepEqual(cq.steps[0].args, ['api', '-X', 'PATCH', 'repos/o/a/code-quality/setup', '-f', 'state=not-configured']);
  const sp = await plan(org('a', { secretScanning: 'enabled', pushProtection: 'enabled' }), sw('secret-protection', 'off'));
  assert.deepEqual(body(sp), { secret_scanning: { status: 'disabled' }, secret_scanning_push_protection: { status: 'disabled' } });
  assert.match(sp.undo, /push_protection\]\[status\]=enabled/);
  assert.deepEqual(body(await plan(org('a', { codeSecurity: 'enabled' }), sw('code-security', 'off'))), { code_security: { status: 'disabled' } });
  const bundle = await plan(org('a', { advancedSecurity: 'enabled' }), sw('code-security', 'off'));
  assert.deepEqual(body(bundle), { advanced_security: { status: 'disabled' } });
  assert.match(bundle.warnings.join(' '), /secret scanning stops too/);
  assert.match((await plan(org('a', { codeSecurity: 'disabled' }), sw('code-security', 'on'))).warnings.join(' '), /start charges/);
});

test('protection that costs nothing is never switched off: personal and public repos', async () => {
  const mine = await plan(repo('a', true, { ownerIsUser: true }, { security: { secretScanning: 'enabled' } }), sw('secret-protection', 'off'));
  assert.equal(mine.nothing, true); assert.match(mine.error, /organization/);
  const pub = await plan(org('a', { secretScanning: 'enabled' }, { isPublic: true }), sw('secret-protection', 'off'));
  assert.equal(pub.nothing, true); assert.match(pub.error, /free on public/);
});

test('refused: no admin, archived, unknown product; an account charge says where to stop it', async () => {
  assert.match((await plan(repo('a', true, { viewerPermission: 'WRITE' }), sw('lfs', 'off'))).error, /Admin/);
  assert.match((await plan(repo('a', true, { archived: true }), sw('lfs', 'off'))).error, /archived/);
  assert.equal((await plan(repo('a', true), sw('nope', 'off'))).ok, false);
  assert.equal((await plan(repo('a', true), sw('lfs', 'maybe'))).ok, false);
  for (const c of Charges.ACCOUNT) {
    assert.ok((await plan(repo('a', true), sw(c.id, 'off'))).error.includes(c.url), c.id);
    assert.match(c.url, /^https:\/\/github\.com\//, 'main.js opens only these');
  }
});

test('a scan notices Git LFS in .gitattributes, not in a comment', async () => {
  const fs = require('node:fs'); const path = require('node:path');
  const { collectLocal } = require('../src/scanner');
  const d = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'gutcheck-lfs-'));
  try {
    require('node:child_process').execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: d });
    fs.writeFileSync(path.join(d, '.gitattributes'), '# *.bin filter=lfs\n');
    assert.equal((await collectLocal(d, {})).files.lfs, false);
    fs.writeFileSync(path.join(d, '.gitattributes'), '*.txt text\n*.psd filter=lfs diff=lfs merge=lfs -text\n');
    assert.equal((await collectLocal(d, {})).files.lfs, true);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

const tab = async (t, label) => { click([...t.$$('#detail .segb')].find((b) => b.textContent.startsWith(label))); await tick(); };

test('the Git LFS tab switches the ticked repos', async () => {
  const t = await open([repo('a', true, {}, { files: { lfs: true } }), repo('b', true)]);
  await tab(t, 'Git LFS');
  assert.match(t.$('#detail .setrow').textContent, /uses Git LFS.*Unknown/);
  click(t.$('#detail .listhead input[type=checkbox]')); await tick();
  click(button(t.$('.bulkbar'), 'Turn off 2…')); await tick();
  assert.deepEqual(t.calls.filter((c) => c[0] === 'plan').pop()[1].map((i) => i.action), [sw('lfs', 'off'), sw('lfs', 'off')]);
});

test('an organization product lists only repos that can be billed; the account tab has no switch', async () => {
  const t = await open([repo('mine', true, { ownerIsUser: true }), org('work', { secretScanning: 'enabled' })]);
  await tab(t, 'Secret Protection');
  assert.deepEqual(t.$$('#detail .setrow b').map((b) => b.textContent), ['work']);
  await tab(t, 'On your account');
  assert.deepEqual(t.$$('#detail .setrow b').map((b) => b.textContent), Charges.ACCOUNT.map((c) => c.label));
  assert.ok(!t.$$('#detail button').some((b) => /^Turn /.test(b.textContent)));
  const only = await open([repo('mine', true, { ownerIsUser: true })]);
  await tab(only, 'Code Quality');
  assert.match(only.$('#detail').textContent, /None of your repos can be charged/);
});
