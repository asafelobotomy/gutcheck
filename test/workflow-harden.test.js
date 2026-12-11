// Edit actions as draft pull requests: workflow-harden, dependabot-groups and changelog-from-tags.
// The line editors keep every existing line; the plans commit on a new branch with git fast-import
// (the checkout is not touched), push it and open a draft PR. gh is stubbed; git runs for real.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { plan, apply } = require('../src/actions');
const { scanRepo } = require('../src/scanner');
const { run } = require('../src/exec');
const { hardenWorkflow, groupDependabot } = require('../src/workflow-edit');
const { pickMinutes } = require('../src/actions-edit');
const { buildChangelog } = require('../src/changelog-draft');
const { checkWorkflowAudits } = require('../src/checks-workflows');
const { checkDepAutomation } = require('../src/dep-automation');
const FixAll = require('../src/renderer/fix-all');
const { buildReport } = require('../src/report');

const ALL = new Set(['timeouts', 'concurrency', 'persist-credentials']);
const CI = `name: CI
# runs on PRs
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

# the jobs
jobs:
  test:
    name: Test suite
    runs-on: ubuntu-latest  # fast
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: |
          npm ci
          npm test
  lint:
    runs-on: ubuntu-latest
    steps:
      - name: co
        uses: actions/checkout@v4
        with:
          fetch-depth: 0 # full history
      - run: npm run lint
  release:
    uses: ./.github/workflows/release.yml
`;

test('hardenWorkflow inserts lines at the file\'s own indentation and keeps every other line', () => {
  const r = hardenWorkflow('.github/workflows/ci.yml', CI, ALL, (key) => ({ minutes: key === 'test' ? 15 : 30, from: null }));
  assert.equal(r.skipped, null);
  const out = r.content.split('\n');
  const removed = CI.split('\n').filter((l) => !out.includes(l));
  assert.deepEqual(removed, [], 'no original line is changed or dropped');
  assert.equal(out[out.indexOf('    runs-on: ubuntu-latest  # fast') + 1], '    timeout-minutes: 15', 'after runs-on');
  assert.ok(out.includes('    timeout-minutes: 30'));
  assert.equal(out.filter((l) => /timeout-minutes/.test(l)).length, 2, 'a reusable-workflow job gets none');
  assert.equal(out[out.indexOf('      - uses: actions/checkout@v4') + 1], '        with:');
  assert.equal(out[out.indexOf('      - uses: actions/checkout@v4') + 2], '          persist-credentials: false');
  assert.equal(out[out.indexOf('          persist-credentials: false', out.indexOf('      - name: co')) + 1], '          fetch-depth: 0 # full history', 'merged into the existing with:');
  // Concurrency goes above the comment that belongs to jobs:, named after the file, cancelling only on PRs.
  const c = out.indexOf('concurrency:');
  assert.deepEqual(out.slice(c, c + 5), ['concurrency:', '  group: ci-${{ github.event.pull_request.number || github.ref }}', "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}", '', '# the jobs']);
  assert.match(r.diff, /^--- a\/\.github\/workflows\/ci\.yml\n\+\+\+ b\/\.github\/workflows\/ci\.yml\n@@ /);
  assert.equal(r.diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length, out.length - CI.split('\n').length);
  // Run again on the result: nothing left to do.
  const again = hardenWorkflow('.github/workflows/ci.yml', r.content, ALL);
  assert.equal(again.content, null);
});

test('hardenWorkflow keeps CRLF line endings, and only does the parts asked for', () => {
  const crlf = CI.replace(/\n/g, '\r\n');
  const r = hardenWorkflow('ci.yml', crlf, new Set(['timeouts']));
  assert.ok(r.content.split('\n').slice(0, -1).every((l) => l.endsWith('\r')));
  assert.ok(!/concurrency|persist-credentials/.test(r.content));
  assert.equal(r.did.timeouts.length, 2);
});

test('hardenWorkflow refuses files it cannot read with confidence', () => {
  const anchor = 'on: pull_request\njobs:\n  a: &base\n    runs-on: ubuntu-latest\n  b: *base\n';
  assert.match(hardenWorkflow('x.yml', anchor, ALL).skipped, /anchor/);
  assert.match(hardenWorkflow('x.yml', 'on: pull_request\njobs:\n\ta:\n\t\truns-on: x\n', ALL).skipped, /tab/);
  assert.match(hardenWorkflow('x.yml', 'on: {pull_request: {}}\njobs:\n  a:\n    runs-on: x\n', ALL).skipped, /flow style/);
  assert.match(hardenWorkflow('x.yml', 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v4\n        with: { fetch-depth: 0 }\n', new Set(['persist-credentials'])).skipped, /inline/);
  // Shell in run: blocks is not YAML: a glob or && there is fine.
  assert.equal(hardenWorkflow('x.yml', 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: ls *foo && echo &bar\n', ALL).skipped, null);
});

test('concurrency is added only to workflows triggered by pull_request', () => {
  const target = 'on: pull_request_target\njobs:\n  a:\n    runs-on: x\n    timeout-minutes: 5\n    steps:\n      - run: echo\n';
  const r = hardenWorkflow('t.yml', target, new Set(['concurrency']));
  assert.equal(r.content, null);
  assert.match(r.notes[0], /not triggered by pull_request/);
  const list = hardenWorkflow('l.yml', 'on: [push, pull_request]\njobs:\n  a:\n    runs-on: x\n    timeout-minutes: 5\n', new Set(['concurrency']));
  assert.match(list.content, /^concurrency:\n {2}group: l-/m);
});

test('timeouts: three times the longest recent run, rounded up to 10, 15, 30, 45 or 60', () => {
  assert.equal(pickMinutes(null), 30);
  assert.deepEqual([60, 240, 290, 540, 720, 1080].map(pickMinutes), [10, 15, 15, 30, 45, 60]);
  assert.equal(pickMinutes(25 * 60), 90, 'past an hour: the next half hour');
  assert.equal(pickMinutes(500 * 60), 360);
});

test('groupDependabot adds a group and a cooldown where missing, keeping comments', () => {
  const dep = 'version: 2\nupdates:\n  # npm first\n  - package-ecosystem: npm\n    directory: /\n    schedule:\n      interval: weekly   # weekly\n  - package-ecosystem: "github-actions"\n    directory: "/"\n    schedule:\n      interval: weekly\n    cooldown:\n      default-days: 3\n';
  const r = groupDependabot('.github/dependabot.yml', dep);
  assert.deepEqual(r.added.map((a) => [a.eco, a.groups, a.cooldown]), [['npm', true, true], ['github-actions', true, false]]);
  assert.ok(dep.split('\n').every((l) => r.content.split('\n').includes(l)));
  assert.match(r.content, /interval: weekly {3}# weekly\n {4}cooldown:\n {6}default-days: 7\n {4}groups:\n {6}minor-and-patch:\n {8}update-types: \[minor, patch\]\n {2}- package-ecosystem: "github-actions"/);
  assert.match(r.content, /default-days: 3\n {4}groups:/, 'an existing cooldown is kept');
  assert.equal(groupDependabot('d.yml', r.content).content, null);
  assert.match(groupDependabot('d.yml', 'version: 2\nupdates:\n  -\n    package-ecosystem: npm\n').skipped, /package-ecosystem/);
});

test('findings carry the PR fixes, and Fix all merges them into one decision per PR', () => {
  const hygiene = { workflows: { files: 1, extra: { prTargetPolicy: [], persist: [{ file: 'a.yml', line: 3 }], secretsInherit: [], botActor: [], unsecure: [], envWrite: [], retired: [], node20: [], deprecated: [], noTimeout: [{ file: 'a.yml', job: 'b' }], noConcurrency: [{ file: 'a.yml' }] } } };
  const f = checkWorkflowAudits({ hygiene, remote: { owner: 'o', name: 'r' } });
  assert.deepEqual(f.map((x) => x.fix && x.fix.parts), [['persist-credentials'], ['timeouts'], ['concurrency']]);
  assert.ok(checkWorkflowAudits({ hygiene }).every((x) => !x.fix), 'no GitHub remote, no PR');
  const dep = checkDepAutomation({ depAutomation: { dependabot: [{ eco: 'npm', dir: '/', groups: false, cooldown: false }], renovate: false, autoMerge: [] }, prs: [1, 2, 3, 4, 5].map((n) => ({ number: n, headRefName: `dependabot/npm_and_yarn/p${n}` })) });
  assert.deepEqual(dep.map((x) => [x.id, x.fix.type]), [['dependabot-ungrouped', 'dependabot-groups'], ['dependabot-no-cooldown', 'dependabot-groups']]);
  const fa = FixAll.plan({ findings: [...f, ...dep], git: {} });
  assert.equal(fa.actions.length, 0, 'opening a PR is the owner\'s call');
  assert.equal(fa.decisions.length, 2);
  const wf = fa.decisions.find((d) => d.choices[0].action.type === 'workflow-harden');
  assert.deepEqual(wf.choices[0].action.parts.sort(), ['concurrency', 'persist-credentials', 'timeouts']);
  assert.match(wf.choices[0].label, /draft pull request/);
  const ordered = FixAll.order({ git: {} }, [], fa.decisions.map((d) => ({ action: d.choices[0].action })));
  assert.deepEqual(ordered.actions.map((a) => a.type).sort(), ['dependabot-groups', 'workflow-harden']);
});

test('changelog: Keep a Changelog sections from tags, release summaries, compare links', () => {
  const md = buildChangelog([
    { name: 'v0.2.0', date: '2026-02-01', prev: 'v0.1.0', subjects: ['release: 0.2.0 — Faster scans', 'Add cache', '# not a heading'] },
    { name: 'v0.1.0', date: '2026-01-01', prev: null, subjects: ['first'] },
  ], 'o/r');
  assert.match(md, /^# Changelog\n/);
  assert.match(md, /## \[Unreleased\]\n\n## \[0\.2\.0\] - 2026-02-01\n\nFaster scans\n\n### Changed\n\n- Add cache\n- \\# not a heading\n/);
  assert.ok(!/release: 0\.2\.0/.test(md));
  assert.match(md, /\[0\.2\.0\]: https:\/\/github\.com\/o\/r\/compare\/v0\.1\.0\.\.\.v0\.2\.0\n\[0\.1\.0\]: https:\/\/github\.com\/o\/r\/releases\/tag\/v0\.1\.0/);
});

// A real repo whose origin/main holds a workflow, a Dependabot config and two tags.
const sh = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
function repoWithOrigin() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-edit-'));
  sh(dir, 'init', '-q', '-b', 'main');
  sh(dir, 'config', 'user.name', 'Test User');
  sh(dir, 'config', 'user.email', 't@example.com');
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), CI);
  fs.writeFileSync(path.join(dir, '.github', 'dependabot.yml'), 'version: 2\nupdates:\n  - package-ecosystem: npm # js\n    directory: /\n    schedule:\n      interval: weekly\n');
  sh(dir, 'add', '-A');
  sh(dir, 'commit', '-qm', 'first');
  sh(dir, 'tag', 'v0.1.0');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'x\n');
  sh(dir, 'add', '-A');
  sh(dir, 'commit', '-qm', 'Add a');
  sh(dir, 'commit', '-q', '--allow-empty', '-m', 'release: 0.2.0 — Better things');
  sh(dir, 'tag', 'v0.2.0');
  sh(dir, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  sh(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return dir;
}

// git runs for real except push; gh answers the run history and records the PR.
function runner(calls, jobs = 'Test suite\t2026-01-01T00:00:00Z\t2026-01-01T00:04:00Z\nlint\t2026-01-01T00:00:00Z\t2026-01-01T00:01:00Z') {
  return async (cmd, args, o = {}) => {
    calls.push({ cmd, args, input: o.input });
    if (cmd === 'gh' && args[0] === 'run') return { ok: true, code: 0, stdout: '[{"databaseId":7}]', stderr: '' };
    if (cmd === 'gh' && args[0] === 'api') return { ok: true, code: 0, stdout: jobs, stderr: '' };
    if (cmd === 'gh') return { ok: true, code: 0, stdout: 'https://github.com/o/r/pull/9\n', stderr: '' };
    if (cmd === 'git' && args.includes('push')) return { ok: true, code: 0, stdout: '', stderr: '' };
    return run(cmd, args, o);
  };
}
const scan = async (dir) => ({ ...(await scanRepo(dir, {})), remote: { owner: 'o', name: 'r', defaultBranch: 'main' } });

test('workflow-harden plans a draft PR from origin/main and never touches the checkout', async () => {
  const dir = repoWithOrigin();
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'local edit\n'); // uncommitted work stays as it is
    const calls = [];
    const p = await plan(await scan(dir), { type: 'workflow-harden' }, { run: runner(calls) });
    assert.ok(p.ok, p.error);
    assert.equal(p.risk, 'caution');
    assert.deepEqual(p.steps.map((s) => s.kind === 'check' ? 'check' : s.args.find((a) => ['fast-import', 'push', 'pr'].includes(a))), ['check', 'fast-import', 'push', 'pr']);
    assert.match(p.display[1].preview, /\+ {4}timeout-minutes: 15\n/, '4 minutes x 3 = 12 -> 15');
    assert.match(p.display[1].preview, /\+ {4}timeout-minutes: 10\n/, '1 minute x 3 -> 10');
    assert.ok(calls.some((c) => c.cmd === 'gh' && c.args.join(' ') === 'run list -R o/r --workflow ci.yml --status success --limit 3 --json databaseId'));
    const pr = p.steps[3].args;
    assert.deepEqual(pr.slice(0, 9), ['pr', 'create', '-R', 'o/r', '--draft', '--base', 'main', '--head', 'gutcheck/workflow-harden']);
    const r = await apply(p, { run: runner(calls) });
    assert.ok(r.ok, JSON.stringify(r.results));
    assert.equal(sh(dir, 'branch', '--show-current'), 'main');
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'local edit\n');
    assert.equal(fs.readFileSync(path.join(dir, '.github/workflows/ci.yml'), 'utf8'), CI, 'the work tree keeps the old file');
    const committed = sh(dir, 'show', 'gutcheck/workflow-harden:.github/workflows/ci.yml');
    assert.match(committed, /timeout-minutes: 15/);
    assert.match(committed, /persist-credentials: false/);
    assert.equal(sh(dir, 'rev-parse', 'gutcheck/workflow-harden~1'), sh(dir, 'rev-parse', 'origin/main'));
    assert.equal(sh(dir, 'log', '-1', '--format=%an <%ae>', 'gutcheck/workflow-harden'), 'Test User <t@example.com>');
    // The next plan picks a free branch name; a branch that appears before apply stops it.
    const p2 = await plan(await scan(dir), { type: 'workflow-harden' }, { run: runner([]) });
    assert.equal(p2.steps[3].args[8], 'gutcheck/workflow-harden-2');
    sh(dir, 'branch', 'gutcheck/workflow-harden-2');
    const r2 = await apply(p2, { run: runner([]) });
    assert.ok(!r2.ok);
    assert.match(r2.results[0].out, /appeared since the preview/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('dependabot-groups and changelog-from-tags plan draft PRs too', async () => {
  const dir = repoWithOrigin();
  try {
    const repo = await scan(dir);
    const d = await plan(repo, { type: 'dependabot-groups' }, { run: runner([]) });
    assert.ok(d.ok, d.error);
    assert.match(d.display[1].preview, /^\+ {4}cooldown:$/m);
    assert.ok((await apply(d, { run: runner([]) })).ok);
    assert.match(sh(dir, 'show', 'gutcheck/dependabot-groups:.github/dependabot.yml'), /package-ecosystem: npm # js\n[^]*update-types: \[minor, patch\]/);

    const c = await plan(repo, { type: 'changelog-from-tags' }, { run: runner([]) });
    assert.ok(c.ok, c.error);
    assert.match(c.display[1].preview, /^\+## \[0\.2\.0\] - \d{4}-\d{2}-\d{2}\n\+\n\+Better things\n\+\n\+### Changed\n\+\n\+- Add a$/m);
    assert.ok((await apply(c, { run: runner([]) })).ok);
    assert.match(sh(dir, 'show', 'gutcheck/changelog:CHANGELOG.md'), /## \[Unreleased\]\n\n## \[0\.2\.0\]/);

    assert.match((await plan(repo, { type: 'workflow-harden', parts: ['nope'] }, { run: runner([]) })).error, /parts must be/);
    const noOrigin = await plan({ ...repo, remote: null }, { type: 'dependabot-groups' }, { run: runner([]) });
    assert.match(noOrigin.error, /no reachable GitHub remote/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the report offers the PR fix after the manual steps', () => {
  const r = { name: 'app', path: '/w/app', git: {}, remote: { owner: 'o', name: 'r' }, findings: [{ id: 'actions-no-timeout', category: 'Actions upkeep', severity: 'info', title: 't', detail: 'd' }] };
  const md = buildReport({ repos: [r] });
  assert.match(md, /gutcheck fix 'app' actions-no-timeout/);
});
