const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const wf = read('.github/workflows/build.yml');
const releaseJob = wf.slice(wf.indexOf('\n  release:'));

test('package.json and package-lock.json agree on the version (a bump must touch both)', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+(-[\w.]+)?$/);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});

test('dependency overrides never force a package onto a major version it does not accept', () => {
  // A too-broad override once put minimatch 11 under glob@7 (which needs 3.x) and broke glob.sync.
  const { packages } = JSON.parse(read('package-lock.json'));
  // Deliberate: every minimatch 9.x and 10.x is in the advisory range (see package.json overrides).
  // 9/10 -> 11 keeps the same named exports, and the CI AppImage build proves app-builder-lib works.
  // tar 8 and glob 15 (2026-12-10): every tar 7 and glob <=14.0.5 is in an advisory range. tar 8 keeps the
  // same named exports (x, c, extract), and the AppImage build extracts its tools with it. glob is only
  // reached by asar.createPackage and temp's rimraf, which the macOS and Windows builds use; GutCheck builds Linux only.
  // plist 5 (2026-12-21): every plist below 5.0.1 is in an advisory range (GHSA-rwwr-mcmf-whxp). It keeps parse
  // and build, and only the macOS targets call it; the Linux AppImage build still succeeds with it.
  const ALLOWED = new Set([
    'node_modules/@electron/osx-sign>plist', 'node_modules/@electron/universal>plist', 'node_modules/app-builder-lib>plist',
    'node_modules/@electron/universal>minimatch', 'node_modules/app-builder-lib>minimatch',
    'node_modules/app-builder-lib>tar', 'node_modules/node-gyp>tar',
    'node_modules/@electron/asar>glob', 'node_modules/rimraf>glob',
  ]);
  const resolve = (from, name) => {
    for (let dir = from; ; dir = dir.slice(0, dir.lastIndexOf('/node_modules/')) || '') {
      const hit = packages[(dir ? dir + '/' : '') + 'node_modules/' + name];
      if (hit) return hit;
      if (!dir) return null;
    }
  };
  for (const [where, pkg] of Object.entries(packages)) {
    for (const [name, spec] of Object.entries({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      const m = /^\^(\d+)\./.exec(spec);
      const got = resolve(where, name);
      if (!m || !got || !got.version || m[1] === '0' || ALLOWED.has(where + '>' + name)) continue;
      assert.equal(got.version.split('.')[0], m[1], `${where || 'root'} wants ${name}@${spec} but gets ${got.version}`);
    }
  }
});

test('CI releases on a version bump to main and on v* tags, only after tests and the build pass', () => {
  assert.match(wf, /branches: \[main\]/);
  assert.match(wf, /tags: \['v\*'\]/);
  assert.match(releaseJob, /needs: appimage/);
  assert.match(wf, /appimage:\n {4}needs: \[test, uq-page\]/, 'the uQ page test gates the build too');
  assert.match(releaseJob, /github\.ref == 'refs\/heads\/main'/);
  assert.match(releaseJob, /startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.match(releaseJob, /github\.event_name == 'push'/, 'pull requests must never publish');
});

test('the release is created from package.json version, once, with the built files and checksums', () => {
  assert.match(wf, /require\('\.\/package\.json'\)\.version/);
  assert.match(releaseJob, /TAG="v\$VERSION"/);
  assert.match(releaseJob, /gh release view "\$TAG"/, 'skips when the release already exists');
  assert.match(releaseJob, /git\/ref\/tags\/\$TAG/, 'does not re-release a version whose tag is taken');
  assert.match(releaseJob, /gh release create "\$TAG" dist\/\*\.AppImage dist\/SHA256SUMS\.txt/);
  assert.match(releaseJob, /--target "\$GITHUB_SHA"/);
  assert.match(releaseJob, /--prerelease/);
});

test('a pushed tag must match package.json, otherwise the build fails', () => {
  assert.match(wf, /\$GITHUB_REF_NAME" != "v\$VERSION"/);
  assert.match(wf, /exit 1/);
});

test('release permissions stay minimal and actions stay pinned to SHAs', () => {
  assert.match(wf, /permissions:\n {2}contents: read/);
  assert.equal((releaseJob.match(/contents: write/g) || []).length, 1);
  assert.equal((wf.match(/contents: write/g) || []).length, 1, 'only the release job may write');
  for (const line of wf.split('\n').filter((l) => /^\s*-?\s*uses:/.test(l))) assert.match(line, /@[0-9a-f]{40}\b/, line);
  assert.match(releaseJob, /concurrency:\n {6}group: release\n {6}cancel-in-progress: false/, 'releases are serialised, never cancelled half way');
});

const os = require('node:os');
const version = require('../scripts/version');

test('CHANGELOG.md has a section for the version being released, and an Unreleased section', () => {
  const log = read('CHANGELOG.md');
  assert.ok(version.check(root));
  assert.notEqual(version.section(log, 'Unreleased'), null);
});

test('version bump: next versions, changelog sections and compare links move, both package files agree', () => {
  assert.deepEqual(['patch', 'minor', 'major', '2.0.0'].map((k) => version.next('1.4.2', k)), ['1.4.3', '1.5.0', '2.0.0', '2.0.0']);
  assert.equal(version.next('1.5.0-rc.1', 'patch'), '1.5.0');
  assert.throws(() => version.next('1.4.2', 'huge'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gutcheck-ver-'));
  try {
    fs.writeFileSync(path.join(d, 'package.json'), '{\n  "name": "x",\n  "version": "1.4.2",\n  "dependencies": { "a": "1.0.0" }\n}\n');
    fs.writeFileSync(path.join(d, 'package-lock.json'), JSON.stringify({ name: 'x', version: '1.4.2', lockfileVersion: 3, packages: { '': { name: 'x', version: '1.4.2' }, 'node_modules/a': { version: '1.0.0' } } }, null, 2));
    const log = '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A bug.\n\n## [1.4.2] - 2026-01-01\n\n- Old.\n\n[Unreleased]: https://github.com/o/x/compare/v1.4.2...HEAD\n';
    fs.writeFileSync(path.join(d, 'CHANGELOG.md'), log);
    assert.equal(version.bump(d, 'minor', { today: '2026-02-03' }), '1.5.0');
    const out = fs.readFileSync(path.join(d, 'CHANGELOG.md'), 'utf8');
    assert.equal(version.section(out, 'Unreleased'), '');
    assert.equal(version.section(out, '1.5.0'), '### Fixed\n\n- A bug.');
    assert.match(out, /## \[1\.5\.0\] - 2026-02-03/);
    assert.match(out, /^\[Unreleased\]: https:\/\/github\.com\/o\/x\/compare\/v1\.5\.0\.\.\.HEAD\n\[1\.5\.0\]: https:\/\/github\.com\/o\/x\/compare\/v1\.4\.2\.\.\.v1\.5\.0$/m);
    const lock = JSON.parse(fs.readFileSync(path.join(d, 'package-lock.json'), 'utf8'));
    assert.deepEqual([JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version, lock.version, lock.packages[''].version, lock.packages['node_modules/a'].version], ['1.5.0', '1.5.0', '1.5.0', '1.0.0'], 'dependency versions are untouched');
    assert.throws(() => version.bump(d, 'patch'), /Nothing under/, 'an empty Unreleased cannot be released');
    assert.throws(() => version.bump(d, '1.0.0'), /not newer/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
