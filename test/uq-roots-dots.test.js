// More workspace folders, the folder-view dots and Dolphin's right-click Git menu (uQ).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { normalizeExtraRoots, extrasFor, changeExtraRoots, MAX_EXTRA } = require('../src/workspace-roots');
const { createWorkspaceScanner } = require('../src/workspace-scan');
const { dots, stateOf } = require('../src/uq-dots');
const { changeUqRoots, showUq } = require('../src/uq-setup');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const repo = (d, files = {}) => {
  fs.mkdirSync(d, { recursive: true });
  const sh = (...a) => execFileSync('git', a, { cwd: d, stdio: 'pipe' });
  sh('init', '-q', '-b', 'main'); sh('config', 'user.email', 't@t'); sh('config', 'user.name', 't');
  fs.writeFileSync(path.join(d, 'README.md'), '# x\n'); sh('add', '-A'); sh('commit', '-q', '-m', 'init');
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(d, f), t);
  return d;
};

test('extra folders: absolute, no repeats, never the main folder, at most ten', () => {
  const main = tmp('gc-main-');
  assert.deepEqual(normalizeExtraRoots(['/a', '/a/', 7, '', '/b\n', main, '/c'], main), ['/a', '/c']);
  assert.equal(normalizeExtraRoots(Array.from({ length: 20 }, (_, i) => `/x${i}`)).length, MAX_EXTRA);
  const other = tmp('gc-other-');
  assert.deepEqual(extrasFor(main, { root: main, extraRoots: [other, '/does/not/exist'] }), [other]);
  assert.deepEqual(extrasFor(other, { root: main, extraRoots: [other] }), [], 'only a scan of the main folder adds them');
  assert.equal(changeExtraRoots({ root: main }, { add: '/does/not/exist' }).ok, false);
  assert.equal(changeExtraRoots({ root: main }, { add: main }).ok, false);
  assert.deepEqual(changeExtraRoots({ root: main, extraRoots: [other] }, { remove: other }).extraRoots, []);
});

test('a scan of the main folder includes the repos of the extra folders; adopt accepts them', async () => {
  const main = tmp('gc-main-');
  const other = tmp('gc-other-');
  repo(path.join(main, 'one'));
  repo(path.join(other, 'two'));
  const known = new Map();
  let scanned = null;
  const ws = createWorkspaceScanner({ known, service: { forgetPlans() {}, recordScan() {} }, policy: () => null,
    extraRoots: (r) => (r === main ? [other] : []), onScanned: (r, results, deep, extra) => { scanned = { r, n: results.length, extra }; } });
  const out = await ws.scan({ root: main });
  assert.ok(out.ok, out.error);
  assert.equal(out.count, 2);
  assert.deepEqual(out.extraRoots, [other]);
  assert.deepEqual(scanned, { r: main, n: 2, extra: [other] });
  assert.ok(known.has(path.join(other, 'two')));
  assert.ok(await ws.adopt(repo(path.join(other, 'three'))));
  const only = await ws.scan({ root: other });
  assert.equal(only.count, 2, 'another folder is scanned on its own');
});

test('setup --uq --add-workspace / --remove-workspace, and --show lists them', () => {
  const data = tmp('gc-data-');
  const home = tmp('gc-home-');
  const other = tmp('gc-other-');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ root: home }));
  assert.deepEqual(changeUqRoots({ add: other, dataDir: data }).extraRoots, [other]);
  assert.deepEqual(showUq({ dataDir: data, env: { XDG_CONFIG_HOME: path.join(home, '.config') }, home }).extraRoots, [other]);
  assert.equal(changeUqRoots({ add: '/no/such/dir', dataDir: data }).ok, false);
  assert.deepEqual(changeUqRoots({ remove: other, dataDir: data }).extraRoots, []);
});

test('dots: one state per repo directly inside the folder, local git only', async () => {
  const d = tmp('gc-dots-');
  repo(path.join(d, 'clean'));
  repo(path.join(d, 'dirty'), { 'new.txt': 'x' });
  fs.mkdirSync(path.join(d, 'plain'));
  fs.mkdirSync(path.join(d, '.hidden'));
  const r = await dots(d);
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.repos).sort(), ['clean', 'dirty']);
  assert.equal(r.repos.clean.state, 'clean');
  assert.equal(r.repos.dirty.state, 'changed');
  assert.equal((await dots(path.join(d, 'nope'))).ok, false);
  assert.equal(stateOf({ conflicted: 1, changed: 3, ahead: 1 }), 'conflict');
  assert.equal(stateOf({ conflicted: 0, changed: 0, ahead: 2, behind: 1 }), 'ahead');
  assert.equal(stateOf({ conflicted: 0, changed: 0, ahead: 0, behind: 1 }), 'behind');
});

test('Dolphin service menu: only safe steps, fixed commands, hidden from uQportal', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'dolphin', 'gutcheck-git.desktop'), 'utf8');
  assert.match(text, /^Type=Service$/m);
  assert.match(text, /^MimeType=inode\/directory;$/m);
  assert.match(text, /^X-uQportal-Hide=true$/m);
  const execs = text.split('\n').filter((l) => l.startsWith('Exec='));
  assert.equal(execs.length, 4);
  for (const t of ['fetch', 'pull', 'push']) assert.ok(execs.includes(`Exec=/usr/bin/gutcheck --ozone-platform=headless --cli quick ${t} %f --notify`), t);
  assert.ok(execs.includes('Exec=/usr/bin/gutcheck'));
  const pkg = fs.readFileSync(path.join(__dirname, '..', 'packaging', 'aur', 'gutcheck-bin', 'PKGBUILD'), 'utf8');
  assert.match(pkg, /usr\/share\/kio\/servicemenus\/gutcheck-git\.desktop/);
});

test('quick: refuses anything but fetch, pull and push, and folders outside a repo', async () => {
  const { main } = require('../src/cli');
  const lines = [];
  const io = { out: (l) => lines.push(l), err: (l) => lines.push(l), env: { ...process.env, GUTCHECK_DATA_DIR: tmp('gc-data-') } };
  assert.equal(await main(['quick', 'commit-all', tmp('gc-x-')], io), 1);
  assert.equal(await main(['quick', 'fetch', tmp('gc-x-')], io), 1);
  assert.match(lines.join('\n'), /usage: gutcheck quick/);
  assert.match(lines.join('\n'), /is not in a git repo/);
});
