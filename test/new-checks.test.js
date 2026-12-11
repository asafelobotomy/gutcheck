// The AUR, pull request, release and agent-rule checks added in 0.36: aur-behind, pr-runs-awaiting-approval,
// pr-superseded (non-Dependabot), pr-green-draft, release-pending and agent-rule-conflict. Network is stubbed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const aur = require('../src/aur');
const X = require('../src/pr-extra');
const A = require('../src/agent-rules');
const { checkPRs } = require('../src/checks');
const { checkRelease, unreleasedEntries } = require('../src/release');
const { scanContext, checkContext } = require('../src/agent-context');
const { canRepoIgnore, agentIgnoreRefusal } = require('../src/ignore-rules');
const { buildReport } = require('../src/report');
const actions = require('../src/actions');
const FixAll = require('../src/renderer/fix-all');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-new-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const SHA = 'b'.repeat(40);
const pr = (o = {}) => ({ number: 5, title: 'Add a thing', url: 'https://github.com/o/r/pull/5', isDraft: false, mergeable: 'MERGEABLE', statusCheckRollup: 'SUCCESS', headRefName: 'feat', headRefOid: SHA, updatedAt: new Date().toISOString(), ...o });
const remoteResult = (prs) => ({ path: 'remote:o/r', name: 'o/r', source: 'remote', findings: [], git: { branches: [], remoteBranches: [], mergedBranches: [] }, remote: { owner: 'o', name: 'r', url: 'https://github.com/o/r', defaultBranch: 'main', viewerPermission: 'ADMIN' }, prs, ci: { failed: [] }, files: {}, hygiene: {}, deps: {} });
// A cloned repo's report (a remote one lists findings without steps).
const reportFor = (r) => buildReport({ repos: [{ score: 90, grade: 'A', alerts: [], scannedAt: 'now', ...r, source: undefined, hygiene: undefined, path: '/w/r', name: 'r' }] });

// ---------------------------------------------------------------- aur-behind

test('AUR: package names from .SRCINFO, else PKGBUILD; VCS packages and other folders are left out', () => {
  const d = tmp();
  try {
    assert.equal(aur.collectAur(d), null);
    put(d, 'packaging/aur/app-bin/PKGBUILD', 'pkgname=ignored\n');
    put(d, 'packaging/aur/app-bin/.SRCINFO', 'pkgbase = app-bin\n\tpkgver = 1.0.0\npkgname = app-bin\n');
    put(d, 'packaging/aur/split/PKGBUILD', "pkgname=('app-a' \"app-b\")\npkgver=1\n");
    put(d, 'packaging/aur/app-git/PKGBUILD', 'pkgname=app-git\n');
    put(d, 'packaging/aur/notes/README.md', 'no PKGBUILD here');
    put(d, 'packaging/aur/README.md', 'recipe');
    assert.deepEqual(aur.collectAur(d), { packages: [{ name: 'app-bin', folder: 'packaging/aur/app-bin' }, { name: 'app-a', folder: 'packaging/aur/split' }, { name: 'app-b', folder: 'packaging/aur/split' }], readme: true });
  } finally { rm(d); }
});

test('AUR: one request for every name, quietly null when offline, slow or answering an error; odd versions dropped', async () => {
  aur._cache.clear();
  const urls = [];
  const ok = async (url) => { urls.push(url); return { ok: true, json: async () => ({ type: 'multiinfo', results: [{ Name: 'a-bin', Version: '1:1.2.0-3' }, { Name: 'b-bin', Version: '$(rm -rf ~)' }] }) }; };
  const m = await aur.fetchVersions(['a-bin', 'b-bin', 'c-bin', 'a-bin', '--bad'], { fetch: ok, force: true });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /^https:\/\/aur\.archlinux\.org\/rpc\/v5\/info\?arg%5B%5D=a-bin&arg%5B%5D=b-bin&arg%5B%5D=c-bin$/);
  assert.deepEqual([...m], [['a-bin', '1:1.2.0-3'], ['b-bin', null], ['c-bin', null]]);
  assert.equal(aur.upstreamVersion('1:1.2.0-3'), '1.2.0');
  assert.deepEqual([...(await aur.fetchVersions([], { fetch: ok }))], []);
  assert.equal(urls.length, 1, 'no names, no request');
  const offline = async () => { throw new TypeError('fetch failed'); };
  assert.equal(await aur.fetchVersions(['x-bin'], { fetch: offline, force: true }), null);
  assert.equal(await aur.fetchVersions(['x-bin'], { fetch: async () => ({ ok: true, json: async () => ({ type: 'error', error: 'x' }) }), force: true }), null);
  assert.equal(await aur.fetchVersions(['x-bin'], { fetch: async () => ({ ok: false }), force: true }), null);
  const slow = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const keep = setTimeout(() => {}, 5000); // AbortSignal.timeout's timer does not hold the event loop open by itself (a real fetch's socket does)
  try { assert.equal(await aur.fetchVersions(['x-bin'], { fetch: slow, force: true, timeoutMs: 20 }), null); } finally { clearTimeout(keep); }
});

test('aur-behind: a warning when the AUR is behind the newest release, nothing when level, unpublished or unreachable', () => {
  const local = { packages: [{ name: 'app-bin', folder: 'packaging/aur/app-bin' }], readme: true };
  const s = (published, extra = {}) => ({ aur: aur.joinAur(local, published === undefined ? null : new Map([['app-bin', published]])), release: { latest: 'v1.3.0', version: '1.3.0' }, ...extra });
  const f = aur.checkAur(s('1.2.0-1'));
  assert.deepEqual(f.map((x) => [x.id, x.severity]), [['aur-behind', 'warn']]);
  assert.match(f[0].title, /app-bin is at 1\.2\.0, the newest release is 1\.3\.0/);
  assert.match(f[0].detail, /packaging\/aur\/README\.md/);
  assert.deepEqual(aur.checkAur(s('1.3.0-2')), []);
  assert.deepEqual(aur.checkAur(s(null)), [], 'not on the AUR yet');
  assert.deepEqual(aur.checkAur(s(undefined)), [], 'AUR not reached');
  assert.equal(aur.checkAur(s('1.3.0-1', { remote: { latestRelease: 'v1.4.0' } })).length, 1, 'GitHub\'s newer release counts');
  const md = reportFor({ path: '/w/app', name: 'app', ...s('1.2.0-1'), findings: f, git: { branches: [], remoteBranches: [], mergedBranches: [] }, files: {}, deps: {}, prs: [], ci: { failed: [] } });
  assert.match(md, /cat packaging\/aur\/README\.md/);
  assert.match(md, /never pushes to the AUR/);
});

// ---------------------------------------------------------------- pr-runs-awaiting-approval

test('runs awaiting approval: matched to the PR by head commit, a warning, and a run-approve plan per run', async () => {
  const calls = [];
  const json = async (cmd, args) => {
    calls.push(args.join(' '));
    if (args[1] === 'graphql') return { ok: true, data: { data: { repository: { merged: { nodes: [] } } } } };
    return { ok: true, data: [{ id: 11, name: 'CI', head_sha: SHA }, { id: 12, name: 'Lint', head_sha: SHA }, { id: 13, name: 'CI', head_sha: 'c'.repeat(40) }, { id: 'x', head_sha: SHA }] };
  };
  const gh = { remote: {}, prs: [pr(), pr({ number: 6, headRefOid: 'd'.repeat(40) })] };
  await X.enrichPrs({ owner: 'o', name: 'r' }, gh, { hasWorkflows: true, json });
  assert.ok(calls.some((c) => c.includes('repos/o/r/actions/runs?status=action_required')));
  assert.deepEqual(gh.prs[0].awaitingRuns, [{ id: 11, name: 'CI' }, { id: 12, name: 'Lint' }]);
  assert.deepEqual(gh.prs[1].awaitingRuns, []);
  const f = checkPRs({ prs: gh.prs }).find((x) => x.id === 'pr-runs-awaiting-approval-5');
  assert.equal(f.severity, 'warn');
  assert.deepEqual(f.fix, { type: 'run-approve', label: 'Approve runs…', number: 5 });
  const p = await actions.plan(remoteResult(gh.prs), { type: 'run-approve', number: 5 });
  assert.ok(p.ok, p.error);
  assert.equal(p.risk, 'caution');
  assert.deepEqual(p.steps.map((s) => s.args.join(' ')), ['api -X POST repos/o/r/actions/runs/11/approve', 'api -X POST repos/o/r/actions/runs/12/approve']);
  assert.match(p.warnings.join(' '), /contributor's code/);
  assert.equal((await actions.plan(remoteResult(gh.prs), { type: 'run-approve', number: 6 })).ok, false);
  const d = FixAll.decision(f, f.fix);
  assert.equal(d.choices[d.pick].action, null, 'Fix all starts on "leave them waiting"');
  const md = reportFor({ path: 'remote:o/r', name: 'o/r', ...remoteResult(gh.prs), findings: [f] });
  assert.match(md, /gh api -X POST repos\/o\/r\/actions\/runs\/11\/approve/);
});

test('runs awaiting approval: no call without open PRs or workflows; an unreadable answer is unknown, not none', async () => {
  let n = 0;
  const json = async () => { n++; return { ok: false, error: 'HTTP 403' }; };
  await X.enrichPrs({ owner: 'o', name: 'r' }, { remote: {}, prs: [] }, { hasWorkflows: true, json });
  assert.equal(n, 0);
  const gh = { remote: {}, prs: [pr()] };
  await X.enrichPrs({ owner: 'o', name: 'r' }, gh, { hasWorkflows: false, json });
  assert.equal(n, 0, 'the title names no version and there are no workflows');
  await X.enrichPrs({ owner: 'o', name: 'r' }, gh, { hasWorkflows: true, json });
  assert.equal(gh.prs[0].awaitingRuns, undefined);
});

// ---------------------------------------------------------------- pr-superseded (non-Dependabot)

const open = { number: 3, title: 'uq 0.3.92 checksum', createdAt: '2026-12-01T00:00:00Z', files: ['packaging/uq/PKGBUILD', 'packaging/uq/.SRCINFO'], filesComplete: true };
const later = { number: 4, title: 'uq 0.3.93 checksum', mergedAt: '2026-12-02T00:00:00Z', files: ['packaging/uq/PKGBUILD', 'packaging/uq/.SRCINFO', 'README.md'], filesComplete: true };

test('pr-superseded: needs every file changed again by a later merge AND a newer version of the same change', () => {
  assert.deepEqual(X.supersededBy(open, [later]), { number: 4, title: 'uq 0.3.93 checksum', version: '0.3.93', from: '0.3.92' });
  assert.equal(X.supersededBy(open, [{ ...later, files: ['packaging/uq/PKGBUILD'] }]), null, 'one file not changed again');
  assert.equal(X.supersededBy(open, [{ ...later, title: 'uq checksum fix' }]), null, 'no version in the merged title');
  assert.equal(X.supersededBy(open, [{ ...later, title: 'uq 0.3.91 checksum' }]), null, 'an older version');
  assert.equal(X.supersededBy(open, [{ ...later, title: 'Node 22.1.0 support' }]), null, 'a newer version of something else');
  assert.equal(X.supersededBy(open, [{ ...later, mergedAt: '2026-11-30T00:00:00Z' }]), null, 'merged before this PR was opened');
  assert.equal(X.supersededBy({ ...open, filesComplete: false }, [later]), null, 'more files than were read');
  assert.equal(X.supersededBy({ ...open, title: 'uq checksum' }, [later]), null, 'the open PR names no version');
});

test('pr-superseded: one GraphQL read for PRs that name a version, a pr-close fix and its own report step', async () => {
  const args = [];
  const json = async (cmd, a) => {
    args.push(a);
    if (a[1] !== 'graphql') return { ok: true, data: [] };
    const files = (l) => ({ totalCount: l.length, nodes: l.map((p) => ({ path: p })) });
    return { ok: true, data: { data: { repository: { merged: { nodes: [{ ...later, files: files(later.files) }] }, p0: { createdAt: open.createdAt, files: files(open.files) } } } } };
  };
  const prs = [pr({ number: 3, title: open.title, headRefName: 'uq-0.3.92' }), pr({ number: 9, title: 'Bump x from 1.0.0 to 1.1.0', headRefName: 'dependabot/npm_and_yarn/x-1.1.0' })];
  await X.enrichPrs({ owner: 'o', name: 'r' }, { remote: {}, prs }, { hasWorkflows: false, json });
  assert.equal(args.length, 1);
  assert.match(args[0].join(' '), /p0: pullRequest\(number: 3\)/);
  assert.doesNotMatch(args[0].join(' '), /number: 9/, 'Dependabot PRs have their own check');
  const f = checkPRs({ prs }).find((x) => x.id === 'pr-superseded-3');
  assert.equal(f.severity, 'info');
  assert.match(f.title, /superseded by #4/);
  assert.equal(f.fix.type, 'pr-close');
  const md = reportFor({ path: 'remote:o/r', name: 'o/r', ...remoteResult(prs), findings: [f] });
  assert.match(md, /gh pr close 3 -R o\/r --comment 'Superseded by #4\.'/);
});

// ---------------------------------------------------------------- pr-green-draft

test('pr-green-draft: a draft with every check green that merges cleanly; the fix marks it ready then merges the scanned commit', async () => {
  const draft = pr({ isDraft: true });
  const f = checkPRs({ prs: [draft] }).find((x) => x.id === 'pr-green-draft-5');
  assert.equal(f.severity, 'info');
  assert.equal(f.fix.type, 'pr-ready-merge');
  for (const o of [{ statusCheckRollup: 'PENDING' }, { statusCheckRollup: 'NONE' }, { mergeable: 'CONFLICTING' }, { isDraft: false }])
    assert.ok(!checkPRs({ prs: [{ ...draft, ...o }] }).some((x) => x.id.startsWith('pr-green-draft-')), JSON.stringify(o));
  const p = await actions.plan(remoteResult([draft]), { type: 'pr-ready-merge', number: 5 });
  assert.ok(p.ok, p.error);
  assert.deepEqual(p.steps.map((s) => s.args.slice(0, 2).join(' ')), ['pr ready', 'pr merge']);
  assert.ok(p.steps[1].args.includes('--squash') && p.steps[1].args.includes('--delete-branch'));
  assert.equal(p.steps[1].args[p.steps[1].args.indexOf('--match-head-commit') + 1], SHA);
  assert.equal((await actions.plan(remoteResult([pr()]), { type: 'pr-ready-merge', number: 5 })).ok, false, 'not a draft');
  assert.equal((await actions.plan(remoteResult([draft]), { type: 'pr-merge', number: 5, method: 'squash' })).ok, false, 'plain merge still refuses a draft');
  const md = reportFor({ path: 'remote:o/r', name: 'o/r', ...remoteResult([draft]), findings: [f] });
  assert.match(md, /gh pr ready 5 -R o\/r/);
});

// ---------------------------------------------------------------- release-pending

test('release-pending: entries under Unreleased, no age gate, and it replaces release-unreleased', () => {
  assert.equal(unreleasedEntries('# Changelog\n\n## [Unreleased]\n\n### Added\n\n## [1.0.0]\n- old\n'), 0, 'headings only');
  assert.equal(unreleasedEntries('## [Unreleased]\n### Added\n- one\n- two\n  - nested\n## [1.0.0]\n- old\n'), 3);
  assert.equal(unreleasedEntries('## Unreleased\n* a\n'), 1);
  assert.equal(unreleasedEntries('## 1.0.0\n- a\n'), 0);
  const rel = (unreleased, commitsSince = 1, age = 1) => ({ latest: 'v1.0.0', version: '1.0.0', commitsSince, taggedAt: new Date(Date.now() - age * 864e5).toISOString(), manifest: null, changelog: { file: 'CHANGELOG.md', versioned: true, mentions: true, unreleased } });
  const ids = (r, extra = {}) => checkRelease({ release: r, git: {}, files: {}, ...extra }).map((f) => f.id);
  assert.deepEqual(ids(rel(2)), ['release-pending']);
  assert.deepEqual(ids(rel(0)), []);
  assert.deepEqual(ids(rel(2, 9, 200)), ['release-pending'], 'not reported twice');
  assert.deepEqual(ids(rel(0, 9, 200)), ['release-unreleased']);
  assert.deepEqual(ids(rel(2), { remote: { latestRelease: 'v1.1.0' } }), [], 'released on GitHub already, tag not fetched yet');
});

// ---------------------------------------------------------------- agent-rule-conflict

test('agent-rule-conflict: the repo forbids what ~/.claude/CLAUDE.md allows, or the reverse; only the two lines, short', async () => {
  const home = tmp();
  const d = tmp();
  try {
    put(home, '.claude/CLAUDE.md', '# Global\n\n## Releases\n\n- Tag and release without asking once CI is green.\n');
    put(d, 'AGENTS.md', `# Repo\n\nRun \`npm test\`.\n\n\`\`\`\nnever tag\n\`\`\`\n- Agents must never tag, release or push to the AUR. ${'More words follow here. '.repeat(15)}\n`);
    const c = await scanContext(d, { home });
    assert.deepEqual({ ...c.ruleConflict, repo: { ...c.ruleConflict.repo, quote: undefined } }, { homeSays: 'allow', repo: { file: 'AGENTS.md', line: 8, quote: undefined }, home: { line: 5, quote: '"Tag and release without asking once CI is green."' } });
    assert.ok(c.ruleConflict.repo.quote.length <= 122);
    const f = checkContext({ agents: { context: c } }).find((x) => x.id === 'agent-rule-conflict');
    assert.equal(f.severity, 'info');
    assert.match(f.detail, /AGENTS\.md line 8: "Agents must never tag/);
    assert.doesNotMatch(f.detail, /Run|npm test|Global/, 'nothing else from either file');
    // The reverse: the user forbids, the repo allows.
    put(home, '.claude/CLAUDE.md', 'Never tag or release without asking me first.\n');
    put(d, 'AGENTS.md', 'Agents may tag releases once CI passes.\n');
    assert.equal((await scanContext(d, { home })).ruleConflict.homeSays, 'forbid');
  } finally { rm(home); rm(d); }
});

test('agent-rule-conflict false alarms: neutral release recipes, files that say both, no home file; secrets never quoted', () => {
  const conflict = (homeText, repoText) => A.ruleConflict('/repo', '/home', (p) => ({ [path.join('/home', '.claude', 'CLAUDE.md')]: homeText, [path.join('/repo', 'AGENTS.md')]: repoText })[p] ?? null);
  const allow = '- Tag and release without asking once CI is green.';
  assert.equal(conflict(allow, 'Releasing: `npm run bump -- patch`, commit, open a pull request; CI then tags `v<version>`.'), null);
  assert.equal(conflict(allow, 'Never tag by hand.\nAgents may release with `npm run release`.'), null);
  assert.equal(conflict(null, 'Agents must never tag.'), null);
  assert.equal(conflict('Use run0, never sudo.', 'Agents must never tag.'), null, 'a home rule about something else');
  const c = conflict(allow, `Never release with token ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}.`);
  assert.match(c.repo.quote, /not shown/);
});

// ---------------------------------------------------------------- ignores

test('every new finding can be ignored by the user, a repo\'s .gutcheck.json or an agent', () => {
  for (const id of ['aur-behind', 'pr-runs-awaiting-approval-5', 'pr-superseded-3', 'pr-green-draft-5', 'release-pending', 'agent-rule-conflict']) {
    const f = { id, severity: id === 'aur-behind' || id.startsWith('pr-runs-') ? 'warn' : 'info', category: 'x' };
    assert.ok(canRepoIgnore(f), id);
    assert.equal(agentIgnoreRefusal(id, [f]), null, id);
  }
});
