// Regression tests for false alarms that came from reading the checkout instead of the default
// branch: release versions on an old branch, PR checks that also fail on main, nested clones.
// (test/accuracy.test.js is near the 400-line limit, so these live here.)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { evaluate } = require('../src/checks');
const { scanRepo } = require('../src/scanner');
const { collectRelease, checkRelease } = require('../src/release');
const { failingChecks } = require('../src/github');

const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-accdb-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const put = (dir, rel, text) => fs.writeFileSync(path.join(dir, rel), text);
const ident = (d) => { sh(d, 'config', 'user.email', 't@t'); sh(d, 'config', 'user.name', 't'); };
const repo = () => { const d = tmp(); sh(d, 'init', '-q', '-b', 'main'); ident(d); return d; };
const release = (d, v) => {
  put(d, 'package.json', JSON.stringify({ name: 'x', version: v }));
  put(d, 'CHANGELOG.md', `# Changelog\n\n## ${v}\n- x\n`);
  sh(d, 'add', '-A'); sh(d, 'commit', '-qm', `release: ${v}`); sh(d, 'tag', `v${v}`);
};
const ids = (rel) => checkRelease({ release: rel, git: { ahead: 0, dirty: 0 }, files: {} }).map((f) => f.id);

test('release: an old feature branch is not "behind" the release on main (audit 2026-12-11)', async () => {
  const bare = tmp(); const d = repo();
  try {
    sh(bare, 'init', '-q', '--bare', '-b', 'main');
    release(d, '0.29.0');
    sh(d, 'branch', 'old-feature');
    release(d, '0.34.0');
    sh(d, 'remote', 'add', 'origin', bare); sh(d, 'push', '-q', '-u', 'origin', 'main', 'old-feature', '--tags');
    sh(d, 'checkout', '-q', 'old-feature');
    const rel = await collectRelease(d);
    assert.equal(rel.readFrom, 'origin/main');
    assert.deepEqual(rel.manifest, { file: 'package.json', version: '0.34.0' });
    assert.deepEqual(ids(rel), [], 'the working tree says 0.29.0, main says 0.34.0');
    // A finding read from main says so.
    const stale = checkRelease({ release: { ...rel, changelog: { ...rel.changelog, mentions: false } }, git: {}, files: {} });
    assert.match(stale[0].title, /on origin\/main/);
    assert.match(stale[0].detail, /read from origin\/main/);
    // On main itself, up to date: the working tree, as before.
    sh(d, 'checkout', '-q', 'main');
    assert.equal((await collectRelease(d)).readFrom, undefined);
  } finally { rm(d); rm(bare); }
});

test('release: a checkout one commit behind the version bump is not "behind" (audit 2026-12-11)', async () => {
  const bare = tmp(); const d = repo(); const c = tmp();
  try {
    sh(bare, 'init', '-q', '--bare', '-b', 'main');
    release(d, '0.33.0');
    sh(d, 'remote', 'add', 'origin', bare); sh(d, 'push', '-q', '-u', 'origin', 'main', '--tags');
    sh(c, 'clone', '-q', bare, '.'); ident(c);
    release(d, '0.34.0'); sh(d, 'push', '-q', 'origin', 'main', '--tags');
    sh(c, 'fetch', '-q', '--tags');
    const rel = await collectRelease(c);
    assert.equal(rel.latest, 'v0.34.0');
    assert.equal(rel.readFrom, 'origin/main');
    assert.deepEqual(ids(rel), []);
  } finally { rm(d); rm(bare); rm(c); }
});

test('release: no way to tell the default branch means no version checks, not a guess', async () => {
  const bare = tmp(); const d = repo();
  try {
    sh(bare, 'init', '-q', '--bare', '-b', 'main');
    release(d, '0.1.0');
    sh(d, 'branch', 'dev'); sh(d, 'branch', '-m', 'main', 'trunk');
    sh(d, 'remote', 'add', 'origin', bare); sh(d, 'push', '-q', 'origin', 'trunk', 'dev');
    sh(d, 'checkout', '-q', 'dev');
    const rel = await collectRelease(d);
    assert.equal(rel.manifest, null);
    assert.equal(rel.changelog, null);
  } finally { rm(d); rm(bare); }
});

test('PR checks also failing on the default branch: warn, and say the PR did not cause it (audit 2026-12-11)', () => {
  assert.deepEqual(failingChecks({ contexts: { nodes: [{ name: 'test', conclusion: 'FAILURE' }, { name: 'lint', conclusion: 'SUCCESS' }, { context: 'ci/legacy', state: 'ERROR' }, {}] } }), ['test', 'ci/legacy']);
  const s = {
    remote: { owner: 'o', name: 'r', defaultBranch: 'main', defaultFailing: ['test'] }, ci: { failed: [], error: null }, hasWorkflows: true,
    git: { branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirty: 0, branches: [], mergedBranches: [] }, files: {}, alerts: [], deps: { manifestsWithoutLock: [], needsInstall: false, outdated: null, outdatedNames: [] },
    prs: [
      { number: 1, title: 'a', url: 'u', updatedAt: new Date().toISOString(), statusCheckRollup: 'FAILURE', failingChecks: ['test'] },
      { number: 2, title: 'b', url: 'u', updatedAt: new Date().toISOString(), statusCheckRollup: 'FAILURE', failingChecks: ['test', 'lint'] },
      { number: 3, title: 'c', url: 'u', updatedAt: new Date().toISOString(), statusCheckRollup: 'FAILURE' },
    ],
  };
  const f = Object.fromEntries(evaluate(s).findings.filter((x) => x.id.startsWith('pr-ci-')).map((x) => [x.id, x]));
  assert.equal(f['pr-ci-1'].severity, 'warn');
  assert.match(f['pr-ci-1'].detail, /test also failing on main: not caused by this PR/);
  assert.equal(f['pr-ci-2'].severity, 'error', 'lint fails only on the PR');
  assert.match(f['pr-ci-2'].detail, /test also failing on main/);
  assert.equal(f['pr-ci-3'].severity, 'error', 'no check names: unchanged');
  assert.equal(f['pr-ci-3'].detail, 'c');
});

test('git: a clean nested clone is not uncommitted work (audit 2026-12-11)', async () => {
  const bare = tmp(); const d = repo();
  try {
    sh(bare, 'init', '-q', '--bare', '-b', 'main');
    put(d, 'a.txt', 'a\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'a');
    sh(d, 'remote', 'add', 'origin', bare); sh(d, 'push', '-q', '-u', 'origin', 'main');
    sh(d, 'clone', '-q', bare, 'vendored');
    const r = await scanRepo(d, {});
    const got = evaluate(r).findings;
    assert.ok(!got.some((x) => x.id === 'git-dirty'), 'the clone is not the user\'s work');
    assert.equal(r.localOnly.untracked, 0);
    const n = got.find((x) => x.id === 'git-nested-clone-vendored');
    assert.equal(n.severity, 'info');
    assert.match(n.title, /^Nested clone of .+, no local changes$/);
    assert.match(n.detail, /\.git\/info\/exclude/);
    // A change inside it is work again.
    put(path.join(d, 'vendored'), 'new.txt', 'x');
    const r2 = await scanRepo(d, {});
    assert.ok(evaluate(r2).findings.some((x) => x.id === 'git-dirty'));
    assert.deepEqual(r2.git.nestedClones, []);
  } finally { rm(d); rm(bare); }
});
