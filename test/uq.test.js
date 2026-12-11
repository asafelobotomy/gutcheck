// GutCheck outside its window (uQ): the last-scan status, the Git menu, signed plans across processes
// and the scan timer set-up, on real temp repos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isolatedEnv } = require('./helpers/env');
const { main } = require('../src/cli');
const { buildStatus, readStatus } = require('../src/uq-status');
const { parseStatus, repoEntries } = require('../src/uq-menu');
const P = require('../src/uq-plan');
const { units, setupUq, showUq } = require('../src/uq-setup');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
function repo(root, name) {
  const d = path.join(root, name);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  sh(d, 'config', 'user.email', 't@t');
  sh(d, 'config', 'user.name', 't');
  sh(d, 'commit', '-q', '--allow-empty', '-m', 'init');
  return d;
}
const run = async (argv, env) => { const o = []; const e = []; const code = await main(argv, { out: (s) => o.push(s), err: (s) => e.push(s), env }); return { code, out: o.join('\n'), err: e.join('\n') }; };

test('status: a scan writes last-status.json; status reads it without scanning', async () => {
  const root = tmp('gutcheck-uqws-');
  repo(root, 'alpha');
  fs.writeFileSync(path.join(root, 'alpha', 'x.txt'), 'x');
  const data = tmp('gutcheck-uqdata-');
  const env = isolatedEnv({ GUTCHECK_DATA_DIR: data });
  assert.match((await run(['status'], env)).out, /No scan yet/);
  assert.equal((await run(['scan', root], env)).code, 0);
  const s = readStatus(data);
  assert.equal(s.count, 1);
  assert.equal(s.repos[0].name, 'alpha');
  assert.ok(s.repos[0].dirty >= 1);
  assert.deepEqual(s.roots, [root]);
  assert.equal((fs.statSync(path.join(data, 'last-status.json')).mode & 0o777), 0o600);
  const j = JSON.parse((await run(['status', '--json'], env)).out);
  assert.equal(j.scanned, true);
  assert.ok(['ok', 'warn', 'error'].includes(j.state));
});

test('status: worst first, security findings and ready pull requests counted, no details kept', () => {
  const s = buildStatus('/w', [
    { name: 'a', path: '/w/a', score: 90, grade: 'A', findings: [{ id: 'pr-ready-4', severity: 'info', category: 'PRs', title: 'PR #4 approved', detail: 'secret detail' }], prs: [{ number: 4, title: 'Fix', headRefName: 'fix' }] },
    { name: 'b', path: '/w/b', score: 40, grade: 'D', findings: [{ id: 'remote-credentials', severity: 'error', category: 'Git hygiene', title: 'Credentials in origin', detail: 'token=abc' }, { id: 'ci-failed-1', severity: 'error', category: 'CI', title: 'CI failing' }], localOnly: { any: true } },
  ]);
  assert.equal(s.state, 'error');
  assert.equal(s.readyPrs, 1);
  assert.deepEqual(s.ciFailing, ['b']);
  assert.deepEqual(s.localOnly, ['b']);
  assert.equal(s.security.length, 1);
  assert.equal(s.attention[0].repo, 'b');
  assert.equal(s.repos[0].prs[0].ready, true);
  assert.ok(!JSON.stringify(s).includes('token=abc') && !JSON.stringify(s).includes('secret detail'));
});

test('menu: state line and entries follow the repo', async () => {
  const st = parseStatus('# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -1\n1 .M N... 100644 100644 100644 a a f\n? new\n');
  assert.deepEqual([st.branch, st.ahead, st.behind, st.changed], ['main', 2, 1, 2]);
  const e = repoEntries(st, ['main', 'dev'], { remote: 'o/r', prs: [{ number: 7, title: 'x', ready: true, head: 'dev' }], localOnly: true });
  const ids = e.map((x) => x.id);
  for (const id of ['fetch', 'pull', 'push', 'commit-all', 'checkout:dev', 'merge:dev', 'pr-merge:7', 'rescue-bundle', 'open']) assert.ok(ids.includes(id), id);
  const root = tmp('gutcheck-uqmenu-');
  const d = repo(root, 'r');
  const data = tmp('gutcheck-uqdata-');
  const env = isolatedEnv({ GUTCHECK_DATA_DIR: data });
  const m = JSON.parse((await run(['menu', path.join(d), '--json'], env)).out);
  assert.equal(m.repo, true);
  assert.match(m.state, /^main/);
  const out = JSON.parse((await run(['menu', root, '--json'], env)).out);
  assert.equal(out.repo, false);
  assert.ok(out.entries.some((x) => x.id === 'clone'));
});

test('plan and apply: runs only the previewed commands, once, and refuses tampered or changed plans', async () => {
  const root = tmp('gutcheck-uqplan-');
  const d = repo(root, 'r');
  fs.writeFileSync(path.join(d, 'a.txt'), 'a');
  const data = tmp('gutcheck-uqdata-');
  const env = isolatedEnv({ GUTCHECK_DATA_DIR: data });
  const p = JSON.parse((await run(['plan', d, '{"type":"commit-all","message":"add a"}', '--json'], env)).out);
  assert.equal(p.ok, true);
  assert.ok(p.commands.some((c) => /git commit/.test(c)));
  const [body, sig] = p.token.split('.');
  const forged = `${Buffer.from(Buffer.from(body, 'base64url').toString().replace('add a', 'evil')).toString('base64url')}.${sig}`;
  assert.match((await run(['apply', forged], env)).err, /Not a GutCheck plan token/);
  fs.writeFileSync(path.join(d, 'b.txt'), 'b'); // the repo changed after the preview
  assert.match((await run(['apply', p.token], env)).err, /changed since the preview/);
  fs.unlinkSync(path.join(d, 'b.txt'));
  const r = await run(['apply', p.token], env);
  assert.equal(r.code, 0, r.err);
  assert.match(sh(d, 'log', '--oneline'), /add a/);
  assert.notEqual((await run(['apply', p.token], env)).code, 0, 'the same plan does not run twice');
});

test('plan tokens expire after 5 minutes and need this install\'s key', () => {
  const a = tmp('gutcheck-uqkey-');
  const b = tmp('gutcheck-uqkey-');
  const t = P.sign(a, { v: 1, ts: Date.now(), folder: '/x', action: { type: 'fetch' }, digest: 'd' });
  assert.ok(P.verify(a, t).payload);
  assert.match(P.verify(b, t).error, /Not a GutCheck/);
  assert.match(P.verify(a, t, Date.now() + P.TTL_MS + 1000).error, /5 minutes/);
  assert.deepEqual(P.parseRepoRef('https://github.com/o/r.git'), { owner: 'o', name: 'r' });
  assert.equal(P.parseRepoRef('o/r; rm -rf /'), null);
});

test('setup --uq: workspace, tray icon off and a user timer; --off removes it', async () => {
  const home = tmp('gutcheck-uqhome-');
  fs.mkdirSync(path.join(home, 'Projects'));
  const data = tmp('gutcheck-uqdata-');
  const calls = [];
  const runner = async (cmd, args) => { calls.push([cmd, ...args].join(' ')); return { ok: true, stdout: '', stderr: '' }; };
  const env = { XDG_CONFIG_HOME: path.join(home, '.config') };
  const r = await setupUq({ dataDir: data, env, home, runner, hours: 6 });
  assert.equal(r.timer, true);
  const s = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
  assert.equal(s.root, path.join(home, 'Projects'));
  assert.equal(s.trayIcon, false);
  const timer = fs.readFileSync(path.join(home, '.config/systemd/user/gutcheck-scan.timer'), 'utf8');
  assert.match(timer, /OnUnitActiveSec=6h/);
  assert.ok(calls.includes('systemctl --user enable --now gutcheck-scan.timer'));
  await setupUq({ dataDir: data, env, home, runner, off: true });
  assert.ok(!fs.existsSync(path.join(home, '.config/systemd/user/gutcheck-scan.timer')));
  assert.match(units(['/usr/bin/gutcheck', '--ozone-platform=headless', '--cli'], 1).service, /ExecStart=\/usr\/bin\/gutcheck --ozone-platform=headless --cli new --notify/);
});

test('setup --uq --show and a workspace on its own: a timer that is off stays off', async () => {
  const home = tmp('gutcheck-uqhome-');
  fs.mkdirSync(path.join(home, 'Projects'));
  fs.mkdirSync(path.join(home, 'Code'));
  const data = tmp('gutcheck-uqdata-');
  const runner = async () => ({ ok: true, stdout: '', stderr: '' });
  const env = { XDG_CONFIG_HOME: path.join(home, '.config') };
  assert.deepEqual(showUq({ dataDir: data, env, home }).timer, false);
  await setupUq({ dataDir: data, env, home, runner, hours: 3, hoursGiven: true });
  assert.deepEqual(showUq({ dataDir: data, env, home }), { ok: true, workspace: path.join(home, 'Projects'), extraRoots: [], timer: true, hours: 3, trayIcon: false, choices: [1, 3, 6, 12, 24, 72, 168] });
  await setupUq({ dataDir: data, env, home, runner, off: true });
  const r = await setupUq({ dataDir: data, env, home, runner, workspace: '~/Code', workspaceGiven: true });
  assert.equal(r.timer, false);
  const v = showUq({ dataDir: data, env, home });
  assert.equal(v.workspace, path.join(home, 'Code'));
  assert.equal(v.timer, false);
  const bad = await setupUq({ dataDir: data, env, home, runner, workspace: '~/Nope', workspaceGiven: true });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /not a folder/);
});
