// Open alerts, Actions secrets, access, immutable releases, stale required checks, CODEOWNERS errors,
// forks behind upstream (security-rules.js, github-security.js, workflow-secrets.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { workflowSecrets, compareSecrets } = require('../src/workflow-secrets');
const { checkSecurityExtra } = require('../src/security-rules');
const { plan } = require('../src/actions');
const { buildReport } = require('../src/report');
const { isSecurity } = require('../src/ignore-rules');

const NOW = Date.parse('2026-12-21T00:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();
const remote = (o = {}) => ({ owner: 'o', name: 'demo', isPublic: true, viewerPermission: 'ADMIN', archived: false, defaultBranch: 'main', latestRelease: 'v1.0.0', requiredChecks: [], seenChecks: [], ...o });
const snap = (sec, r = {}) => ({ remote: remote(r), sec });
const ids = (s) => checkSecurityExtra(s, NOW).map((f) => f.id);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-sec-'));

function repoWith(files) {
  const dir = tmp();
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
  return dir;
}

test('workflowSecrets: names from secrets.X and secrets["X"], environments, never GITHUB_TOKEN or comments', () => {
  const dir = repoWith({ '.github/workflows/ci.yml': [
    'jobs:', '  a:', '    environment: production', '    steps:', '      - run: echo ${{ secrets.NPM_TOKEN }} ${{ secrets.GITHUB_TOKEN }}',
    "      - run: echo ${{ secrets['CODECOV_TOKEN'] }}", '      # - run: echo ${{ secrets.OLD_ONE }}', '  b:', '    environment:', '      name: staging',
  ].join('\n') });
  const wf = workflowSecrets(dir);
  assert.deepEqual(wf.used, ['CODECOV_TOKEN', 'NPM_TOKEN']);
  assert.deepEqual(wf.environments, ['production', 'staging']);
  assert.equal(wf.allMaybeUsed, false);
  assert.equal(workflowSecrets(tmp()), null, 'no workflows folder');
});

test('workflowSecrets: toJSON(secrets) and secrets: inherit to another repo make every secret possibly used', () => {
  assert.equal(workflowSecrets(repoWith({ '.github/workflows/a.yml': 'env:\n  ALL: ${{ toJSON(secrets) }}\n' })).allMaybeUsed, true);
  assert.equal(workflowSecrets(repoWith({ '.github/workflows/a.yml': 'jobs:\n  c:\n    uses: org/shared/.github/workflows/rel.yml@v1\n    secrets: inherit\n' })).allMaybeUsed, true);
  assert.equal(workflowSecrets(repoWith({ '.github/workflows/a.yml': 'jobs:\n  c:\n    uses: ./.github/workflows/rel.yml\n    secrets: inherit\n' })).allMaybeUsed, false, 'a local reusable workflow is read too');
  assert.equal(workflowSecrets(repoWith({ '.github/workflows/a.yml': 'jobs:\n  c:\n    environment: ${{ inputs.env }}\n' })).anyEnvironment, true);
});

test('workflowSecrets: a secret the workflow can do without is used but not required', () => {
  const required = (yml) => workflowSecrets(repoWith({ '.github/workflows/a.yml': yml })).required;
  const step = (env, run) => `jobs:\n  a:\n    steps:\n      - env:\n          ${env}\n        run: |\n          ${run}\n`;
  assert.deepEqual(required(step('KEY: ${{ secrets.AUR_SSH_KEY }}', 'push "$KEY"')), ['AUR_SSH_KEY']);
  assert.deepEqual(required(step('KEY: ${{ secrets.AUR_SSH_KEY }}', 'if [ -n "$KEY" ]; then push; fi')), [], 'tested for emptiness');
  assert.deepEqual(required(step('KEY: ${{ secrets.AUR_SSH_KEY }}', 'if [[ -z "${KEY}" ]]; then exit 0; fi')), []);
  assert.deepEqual(required(step('KEY: ${{ secrets.AUR_SSH_KEY }}', 'push "${KEY:-none}"')), [], 'a shell default');
  assert.deepEqual(required(step('KEY: ${{ secrets.AUR_SSH_KEY }}', 'if [ -n "$KEYS" ]; then push "$KEY"; fi')), ['AUR_SSH_KEY'], 'another variable is tested');
  assert.deepEqual(required('env:\n  KEY: ${{ secrets.K }}\njobs:\n  a:\n    steps:\n      - if: env.KEY != \'\'\n        run: push\n'), []);
  assert.deepEqual(required('env:\n  T: ${{ secrets.PAT || github.token }}\n  HAS: ${{ secrets.K != \'\' }}\n'), [], 'a fallback, and a comparison');
  assert.deepEqual(required('jobs:\n  a:\n    steps:\n      - run: cp secrets.yaml x && python -c "import secrets; secrets.token_hex()"\n'), [], 'not an expression');
  assert.deepEqual(required('on:\n  workflow_call:\n    secrets:\n      T: { required: true }\njobs:\n  a:\n    steps:\n      - run: x ${{ secrets.T }}\n'), [], 'the caller passes it');
});

test('fetchSecretNames: a personal repo has no organisation secrets, so a missing one is reported', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/sh
case "$*" in
  *organization-secrets*) echo 'HTTP 422' >&2; exit 1;;
  *secrets*) echo '[{"total_count":0,"secrets":[]}]';;
esac
`, { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${dir}:${saved}`;
  try {
    const { fetchSecretNames } = require('../src/github-security');
    const wf = { used: ['GONE'], required: ['GONE'], environments: [], anyEnvironment: false, allMaybeUsed: false };
    const personal = await fetchSecretNames('me/app', [], true, true);
    assert.deepEqual(personal, { repo: [], org: [], dependabot: [], env: [] });
    assert.deepEqual(compareSecrets(wf, personal, NOW).missing, ['GONE']);
    const org = await fetchSecretNames('org/app', [], true, false);
    assert.equal(org.org, null, 'an organisation list that cannot be read stays unknown');
    assert.deepEqual(compareSecrets(wf, org, NOW).missing, []);
  } finally {
    process.env.PATH = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compareSecrets: unused, missing (only when every list is known) and old', () => {
  const wf = { used: ['NPM_TOKEN', 'ORG_ONE', 'GONE', 'OPTIONAL'], required: ['NPM_TOKEN', 'ORG_ONE', 'GONE'], environments: [], anyEnvironment: false, allMaybeUsed: false };
  const have = { repo: [{ name: 'NPM_TOKEN', updatedAt: daysAgo(500) }, { name: 'LEFTOVER', updatedAt: daysAgo(10) }], org: ['ORG_ONE'], env: [], dependabot: [] };
  const c = compareSecrets(wf, have, NOW);
  assert.deepEqual(c.unused.map((s) => s.name), ['LEFTOVER']);
  assert.deepEqual(c.missing, ['GONE']);
  assert.deepEqual(c.old.map((s) => s.name), ['NPM_TOKEN']);
  assert.deepEqual(compareSecrets(wf, { ...have, org: null }, NOW).missing, [], 'org secrets unreadable: unknown, not missing');
  assert.deepEqual(compareSecrets({ ...wf, allMaybeUsed: true }, have, NOW).unused, [], 'toJSON(secrets): nothing is unused');
  assert.deepEqual(compareSecrets(wf, { ...have, repo: [{ name: 'npm_token' }] }, NOW).unused, [], 'names compare without case');
});

test('open secret scanning alerts: an error naming kinds and counts, never a value', () => {
  const f = checkSecurityExtra(snap({ secretAlerts: [{ number: 1, kind: 'GitHub Personal Access Token', validity: 'active', bypassed: true }, { number: 2, kind: 'GitHub Personal Access Token', validity: 'unknown' }] }), NOW);
  assert.equal(f[0].id, 'secret-alerts-open');
  assert.equal(f[0].severity, 'error');
  assert.match(f[0].detail, /GitHub Personal Access Token \(2\)/);
  assert.match(f[0].detail, /still works/);
  assert.match(f[0].detail, /push protection/);
  assert.ok(isSecurity(f[0]), 'only the user can ignore it');
  assert.deepEqual(ids(snap({ secretAlerts: [] })), []);
  assert.deepEqual(ids(snap({ secretAlerts: null })), [], 'unreadable is not "none"');
});

test('open code scanning alerts: warn with critical or high, info otherwise', () => {
  const a = (severity) => ({ number: 1, severity, rule: 'Uncontrolled command line', path: 'src/x.js' });
  assert.equal(checkSecurityExtra(snap({ codeAlerts: [a('high'), a('low')] }), NOW)[0].severity, 'warn');
  assert.equal(checkSecurityExtra(snap({ codeAlerts: [a('note')] }), NOW)[0].severity, 'info');
  assert.match(checkSecurityExtra(snap({ codeAlerts: [a('high'), a('low')] }), NOW)[0].detail, /^1 high, 1 low/);
});

test('Actions secrets: unused, missing and old become three findings', () => {
  const sec = { workflowSecrets: { used: ['A', 'MISSING'], required: ['A', 'MISSING'], environments: [], anyEnvironment: false, allMaybeUsed: false }, secretNames: { repo: [{ name: 'A', updatedAt: daysAgo(400) }, { name: 'UNUSED', updatedAt: daysAgo(1) }], org: [], env: [], dependabot: [] } };
  assert.deepEqual(ids(snap(sec)).sort(), ['actions-secret-missing', 'actions-secret-old', 'actions-secret-unused']);
});

test('access: unused deploy keys, keys that push, people with write or more, old invitations', () => {
  const key = (o) => ({ id: 1, title: 'ci', readOnly: true, createdAt: daysAgo(900), lastUsed: daysAgo(3), enabled: true, ...o });
  const f = checkSecurityExtra(snap({ access: {
    keys: [key({ title: 'old box', readOnly: false, lastUsed: daysAgo(400) }), key({ title: 'deploy', readOnly: false }), key({ title: 'fresh', lastUsed: null, createdAt: daysAgo(5) })],
    people: [{ login: 'pal', role: 'write' }, { login: 'reader', role: 'read' }],
    invites: [{ login: 'late', role: 'admin', createdAt: daysAgo(20) }, { login: 'new', role: 'write', createdAt: daysAgo(1) }],
  } }), NOW);
  const by = Object.fromEntries(f.map((x) => [x.id, x]));
  assert.equal(by['deploy-keys-unused'].severity, 'warn', 'an unused key that can push');
  assert.match(by['deploy-keys-unused'].detail, /"old box" \(can push, last used 400 days ago\)/);
  assert.doesNotMatch(by['deploy-keys-unused'].detail, /fresh/, 'a key added this month is not unused yet');
  assert.match(by['deploy-key-write'].detail, /"deploy"/);
  assert.match(by['repo-access'].detail, /pal \(write\)/);
  assert.doesNotMatch(by['repo-access'].detail, /reader/);
  assert.match(by['invites-pending'].detail, /late/);
  assert.doesNotMatch(by['invites-pending'].detail, /new/);
});

test('immutable releases: only for repos with a release, warn when public, with a fix', async () => {
  const f = checkSecurityExtra(snap({ immutable: { enabled: false } }), NOW)[0];
  assert.equal(f.id, 'immutable-releases-off');
  assert.equal(f.severity, 'warn');
  assert.equal(f.fix.type, 'release-immutable');
  assert.equal(checkSecurityExtra(snap({ immutable: { enabled: false } }, { isPublic: false }), NOW)[0].severity, 'info');
  assert.deepEqual(ids(snap({ immutable: { enabled: false } }, { latestRelease: null })), []);
  assert.deepEqual(ids(snap({ immutable: { enabled: true } })), []);
  const p = await plan({ path: '/tmp/x', remote: remote(), sec: { immutable: { enabled: false } } }, { type: 'release-immutable' });
  assert.ok(p.ok, p.error);
  assert.deepEqual(p.steps[0].args, ['api', '-X', 'PUT', 'repos/o/demo/immutable-releases']);
  assert.ok(p.warnings.some((w) => /draft/.test(w)));
  assert.equal((await plan({ path: '/tmp/x', remote: remote(), sec: { immutable: { enabled: true } } }, { type: 'release-immutable' })).ok, false);
  assert.equal((await plan({ path: '/tmp/x', remote: remote({ viewerPermission: 'WRITE' }) }, { type: 'release-immutable' })).ok, false);
});

test('required checks nothing reports: only when some checks were seen', () => {
  const f = checkSecurityExtra(snap({ rulesetChecks: ['build (ubuntu)'] }, { requiredChecks: ['test'], seenChecks: ['test', 'build'] }), NOW);
  assert.deepEqual(f.map((x) => x.id), ['required-check-stale']);
  assert.match(f[0].detail, /"build \(ubuntu\)"/);
  assert.doesNotMatch(f[0].detail, /"test"/);
  assert.deepEqual(ids(snap({ rulesetChecks: ['x'] }, { seenChecks: [] })), [], 'no runs seen: cannot tell');
});

test('CODEOWNERS errors and a fork behind upstream', async () => {
  assert.match(checkSecurityExtra(snap({ codeownersErrors: [{ line: 3, kind: 'Unknown owner', path: '.github/CODEOWNERS' }] }), NOW)[0].detail, /line 3: Unknown owner/);
  const fork = { isFork: true, parent: { slug: 'up/demo', branch: 'main' } };
  const f = checkSecurityExtra(snap({ fork: { behind: 12, ahead: 2 } }, fork), NOW)[0];
  assert.equal(f.id, 'fork-behind');
  assert.match(f.title, /12 commits behind up\/demo/);
  assert.equal(f.fix.type, 'fork-sync');
  assert.deepEqual(ids(snap({ fork: { behind: 0, ahead: 2 } }, fork)), []);
  const p = await plan({ path: '/tmp/x', remote: remote(fork), sec: { fork: { behind: 12, ahead: 2 } } }, { type: 'fork-sync' });
  assert.ok(p.ok, p.error);
  assert.deepEqual(p.steps[0].args, ['api', '-X', 'POST', 'repos/o/demo/merge-upstream', '-f', 'branch=main']);
  assert.ok(p.warnings.some((w) => /merge commit/.test(w)), 'its own commits: a merge commit');
  assert.equal((await plan({ path: '/tmp/x', remote: remote() }, { type: 'fork-sync' })).ok, false, 'not a fork');
});

test('the report has a step for each new finding', () => {
  const sec = { secretAlerts: [{ number: 1, kind: 'Slack token' }], immutable: { enabled: false }, fork: { behind: 3, ahead: 0 } };
  const r = { path: '/tmp/demo', name: 'demo', git: { branch: 'main', branches: [] }, prs: [], ci: { failed: [] }, ...snap(sec, { isFork: true, parent: { slug: 'up/demo', branch: 'main' } }) };
  r.findings = checkSecurityExtra(r, NOW);
  const text = buildReport({ repos: [r] });
  assert.match(text, /resolution=revoked/);
  assert.match(text, /immutable-releases/);
  assert.match(text, /gh repo sync o\/demo -b main/);
});

test('github-security reads: hide_secret, no values kept, failures are unknown', async () => {
  const dir = tmp();
  const log = path.join(dir, 'log');
  fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/sh
echo "$@" >> "${log}"
case "$*" in
  *o/denied/*) echo 'HTTP 403' >&2; exit 1;;
  *secret-scanning/alerts*) echo '[[{"number":4,"secret_type":"slack","secret_type_display_name":"Slack Token","secret":"xoxb-SHOULD-NOT-APPEAR","validity":"active"}]]';;
  *immutable-releases*) echo '{"enabled":false,"enforced_by_owner":false}';;
  *compare/*) echo '{"ahead_by":5,"behind_by":1}';;
  *keys*) echo '[[{"id":9,"key":"ssh-ed25519 AAAA","title":"box","read_only":false,"created_at":"2024-01-01T00:00:00Z","last_used":null,"enabled":true}]]';;
  *collaborators*) echo '[[{"login":"o","role_name":"admin"},{"login":"pal","role_name":"write"}]]';;
  *invitations*) echo '[[]]';;
esac
`, { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${dir}:${saved}`;
  try {
    const g = require('../src/github-security');
    const a = await g.fetchSecretAlerts('o/ok', true);
    assert.deepEqual(a, [{ number: 4, kind: 'Slack Token', validity: 'active', createdAt: null, bypassed: false }]);
    assert.doesNotMatch(JSON.stringify(a), /xoxb/);
    assert.match(fs.readFileSync(log, 'utf8'), /hide_secret=true/);
    assert.equal(await g.fetchSecretAlerts('o/denied', true), null);
    assert.deepEqual(await g.fetchImmutable('o/ok', true), { enabled: false, enforcedByOwner: false });
    assert.deepEqual(await g.fetchForkCompare('o/ok', 'main', { slug: 'up/ok', branch: 'main' }, true), { behind: 5, ahead: 1 });
    assert.match(fs.readFileSync(log, 'utf8'), /--jq \{ahead_by, behind_by\} repos\/o\/ok\/compare\/main\.\.\.up:ok:main/);
    const acc = await g.fetchAccess('o/ok', 'o', true);
    assert.deepEqual(acc.people, [{ login: 'pal', role: 'write' }], 'the owner is left out');
    assert.equal(acc.keys[0].readOnly, false);
    assert.equal(acc.keys[0].key, undefined, 'the public key is not kept either');
  } finally {
    process.env.PATH = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
