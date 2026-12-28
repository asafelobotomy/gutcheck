// Turning GitHub Actions off and on: the plan, the same change in every repo, the CI findings while
// it is off, the GitHub Actions view and the switch on a repo's Settings tab.
const test = require('node:test');
const assert = require('node:assert');
const { plan } = require('../src/actions');
const { evaluate } = require('../src/checks');
const { createService } = require('../src/service');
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
async function open() {
  const t = await boot({ repos: [repo('a', true), repo('b', false), repo('c', null), repo('d', true), repo('d-copy', true, { name: 'd' }), repo('old', true, { archived: true }), repo('theirs', true, { viewerPermission: 'READ' })] });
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
