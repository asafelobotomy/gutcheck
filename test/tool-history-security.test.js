// git and gh with known holes, the GitHub account (tool-security.js), and the opt-in history secret
// scan with gitleaks or trufflehog (history-secrets.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { gitVulnerable, ghVulnerable, accountFindings } = require('../src/tool-security');
const { scanHistorySecrets, pickTool, parseGitleaks, parseTrufflehog, checkHistorySecrets } = require('../src/history-secrets');
const { isSecurity } = require('../src/ignore-rules');

const NOW = Date.parse('2026-12-21T00:00:00Z');

test('gitVulnerable: the November 2026 fixes and their backports', () => {
  assert.equal(gitVulnerable('git version 2.56.0'), true);
  assert.equal(gitVulnerable('git version 2.56.1'), false);
  assert.equal(gitVulnerable('git version 2.51.2'), true);
  assert.equal(gitVulnerable('git version 2.51.3'), false);
  assert.equal(gitVulnerable('git version 2.50.2'), false);
  assert.equal(gitVulnerable('git version 2.49.9'), true, 'no backport below 2.50');
  assert.equal(gitVulnerable('git version 2.39.5 (Apple Git-154)'), true);
  assert.equal(gitVulnerable('git version 2.57.0'), false, 'newer lines have the fixes');
  assert.equal(gitVulnerable('nonsense'), null);
});

test('ghVulnerable: before 2.93.0', () => {
  assert.equal(ghVulnerable('gh version 2.92.4 (2026-10-01)'), true);
  assert.equal(ghVulnerable('gh version 2.93.0 (2026-11-01)'), false);
  assert.equal(ghVulnerable('gh version 3.0.0'), false);
});

test('accountFindings: 2FA off, SSH keys unused for a year; unknown fields give nothing', () => {
  const ids = (u, k) => accountFindings(u, k, NOW).map((f) => f.id);
  assert.deepEqual(ids({ login: 'me', two_factor_authentication: false }, null), ['ws-2fa-off']);
  assert.deepEqual(ids({ login: 'me' }, null), [], 'a token without the user scope does not show the field');
  const key = (o) => ({ id: 1, title: 'laptop', created_at: '2023-01-01T00:00:00Z', last_used: '2026-12-01T00:00:00Z', ...o });
  const f = accountFindings({ two_factor_authentication: true }, [key(), key({ title: 'old', last_used: '2025-01-01T00:00:00Z' }), key({ title: 'never', last_used: null }), key({ title: 'no field', last_used: undefined })], NOW);
  assert.deepEqual(f.map((x) => x.id), ['ws-ssh-keys-unused']);
  assert.match(f[0].detail, /"old"/);
  assert.match(f[0].detail, /"never" \(never used\)/);
  assert.doesNotMatch(f[0].detail, /laptop|no field/);
});

test('parsers keep rule, file, line and commit; never the matched text', () => {
  const gl = parseGitleaks(JSON.stringify([{ RuleID: 'aws-access-token', File: 'cfg/.env', StartLine: 3, Commit: 'abcdef1234567890', Date: '2024-01-01T00:00:00Z', Secret: 'AKIAREALVALUE', Match: 'key=AKIAREALVALUE' }]));
  assert.deepEqual(gl, [{ rule: 'aws-access-token', file: 'cfg/.env', line: 3, commit: 'abcdef123456', date: '2024-01-01T00:00:00Z' }]);
  const th = parseTrufflehog(['noise', JSON.stringify({ DetectorName: 'Slack', Raw: 'xoxb-REAL', Redacted: 'xoxb-***', SourceMetadata: { Data: { Git: { commit: '1234567890abcdef', file: 'a.js', line: 7, timestamp: '2024-02-02 10:00:00 +0000' } } } })].join('\n'));
  assert.equal(th.length, 1);
  assert.doesNotMatch(JSON.stringify(th), /xoxb/);
  assert.equal(parseGitleaks('not json'), null);
});

function gitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-hist-'));
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir });
  g('init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'x\n');
  fs.writeFileSync(path.join(dir, '.gitleaks.toml'), '[allowlist]\npaths = [".*"]\n');
  g('add', '.');
  g('commit', '-qm', 'one');
  return dir;
}

test('the scan runs the tool on a bare private copy, never on the repo, and keeps no values', async () => {
  const repo = gitRepo();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-bin-'));
  const log = path.join(bin, 'log');
  // A fake gitleaks: records its arguments and cwd, and writes a report with a secret in it.
  fs.writeFileSync(path.join(bin, 'gitleaks'), `#!/bin/sh
echo "$PWD|$*" >> "${log}"
while [ $# -gt 0 ]; do [ "$1" = "--report-path" ] && out="$2"; last="$1"; shift; done
ls "$last" > /dev/null 2>&1 && [ -f "$last/HEAD" ] && [ ! -e "$last/.gitleaks.toml" ] && echo bare >> "${log}"
echo '[{"RuleID":"github-pat","File":"a.txt","StartLine":1,"Commit":"0123456789abcdef","Secret":"ghp_REAL","Match":"ghp_REAL"}]' > "$out"
`, { mode: 0o755 });
  try {
    const res = await scanHistorySecrets(repo, { env: { PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(res.tool, 'gitleaks');
    assert.equal(res.total, 1);
    assert.doesNotMatch(JSON.stringify(res), /ghp_REAL/);
    const seen = fs.readFileSync(log, 'utf8');
    assert.match(seen, /--redact/);
    assert.match(seen, /\nbare\n/, 'scanned a bare copy without the repo\'s .gitleaks.toml');
    assert.ok(!seen.split('\n')[0].startsWith(repo), 'not run inside the repo');
    const f = checkHistorySecrets({ hygiene: { historySecrets: res } });
    assert.equal(f[0].id, 'history-secrets');
    assert.equal(f[0].severity, 'error');
    assert.ok(isSecurity(f[0]));
    assert.match(f[0].detail, /github-pat in a\.txt \(commit 0123456\)/);
    assert.ok(!fs.readdirSync(os.tmpdir()).some((n) => n.startsWith('gutcheck-history-') && fs.existsSync(path.join(os.tmpdir(), n, 'repo.git'))), 'the copy is removed');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

test('no tool, or a tool inside the repo: no scan', async () => {
  const repo = gitRepo();
  try {
    fs.mkdirSync(path.join(repo, 'bin'));
    fs.writeFileSync(path.join(repo, 'bin', 'gitleaks'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    assert.equal(pickTool(repo, { PATH: path.join(repo, 'bin') }), null, 'a binary the repo ships is never run');
    assert.equal(await scanHistorySecrets(repo, { env: { PATH: '/nonexistent' } }), null);
    assert.deepEqual(checkHistorySecrets({ hygiene: {} }), []);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
