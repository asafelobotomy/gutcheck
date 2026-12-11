// Release health: the newest version tag, how much has landed since it, whether the manifest's version
// agrees with it, and whether the changelog mentions it. Read-only: git tags and manifest text.

const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./exec');
const { cmpVersion, daysAgo, escapeRe } = require('./util');

const VERSION_TAG = /^v?(\d+\.\d+\.\d+)$/; // plain releases only: v1.2.3 or 1.2.3, no pre-releases
const UNRELEASED_MIN_COMMITS = 5;
const UNRELEASED_MIN_DAYS = 90;
const read = (f) => { try { return fs.readFileSync(f, 'utf8').slice(0, 512 * 1024); } catch { return null; } };

// The `version = "..."` inside the first of the named TOML tables; null when absent (a workspace-inherited
// `version.workspace = true` or a `dynamic` version has no such line).
function tomlVersion(text, names) {
  if (!text) return null;
  let inside = false;
  for (const l of text.split('\n')) {
    const h = /^\s*\[([^\]]+)\]\s*$/.exec(l);
    if (h) { inside = names.includes(h[1].trim()); continue; }
    const m = inside && /^\s*version\s*=\s*["']([^"']+)["']/.exec(l);
    if (m) return m[1];
  }
  return null;
}

// The version a root manifest declares: package.json, Cargo.toml [package] or pyproject [project]/[tool.poetry].
// get(name): that root file's text, or null.
function manifestFrom(get) {
  try { const p = JSON.parse(get('package.json') || 'null'); if (p && typeof p.version === 'string') return { file: 'package.json', version: p.version }; } catch {}
  const cargo = tomlVersion(get('Cargo.toml'), ['package']);
  if (cargo) return { file: 'Cargo.toml', version: cargo };
  const py = tomlVersion(get('pyproject.toml'), ['project', 'tool.poetry']);
  if (py) return { file: 'pyproject.toml', version: py };
  return null;
}
const manifestVersion = (dir) => manifestFrom((n) => read(path.join(dir, n)));

const CHANGELOG_RE = /^(changelog|changes|history|news)(\.(md|markdown|txt|rst))?$/i;
function changelogFrom(names, get) {
  const n = names.find((x) => CHANGELOG_RE.test(x));
  return n ? { file: n, text: get(n) || '' } : null;
}

// Where the manifest and changelog are read from. The working tree only when HEAD is the default
// branch and has everything origin has of it; otherwise the default branch as last fetched (an old
// feature branch, or a checkout one commit behind the version bump, says nothing about the release).
// { ref: null } is the working tree; { skip: true } when there is a remote but its default branch
// cannot be told, so the version checks are left out rather than guessed.
async function releaseSource(dir) {
  const run = (args) => git(args, { cwd: dir });
  const remote = await run(['for-each-ref', '--format=%(refname)', 'refs/remotes/origin']);
  const names = remote.stdout.split('\n').filter(Boolean).map((r) => r.slice('refs/remotes/origin/'.length)).filter((n) => n !== 'HEAD');
  if (!names.length) return { ref: null }; // never pushed: the working tree is all there is
  const sym = await run(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']);
  let def = sym.ok ? sym.stdout.trim().replace(/^refs\/remotes\/origin\//, '') : null;
  // Without origin/HEAD: a single remote branch, or exactly one of main and master.
  if (!def || !names.includes(def)) {
    const usual = names.filter((n) => n === 'main' || n === 'master');
    def = names.length === 1 ? names[0] : usual.length === 1 ? usual[0] : null;
  }
  if (!def) return { skip: true };
  const ref = `refs/remotes/origin/${def}`;
  const head = await run(['symbolic-ref', '-q', '--short', 'HEAD']);
  const upToDate = head.ok && head.stdout.trim() === def && (await run(['merge-base', '--is-ancestor', ref, 'HEAD'])).ok;
  return upToDate ? { ref: null } : { ref, label: `origin/${def}` };
}

async function readAtRef(dir, ref) {
  const ls = await git(['ls-tree', '--name-only', ref], { cwd: dir });
  if (!ls.ok) return null;
  const names = ls.stdout.split('\n').filter(Boolean);
  // cat-file blob: the stored bytes, never a textconv or filter driver.
  const texts = new Map(await Promise.all(names.filter((n) => n === 'package.json' || n === 'Cargo.toml' || n === 'pyproject.toml' || CHANGELOG_RE.test(n))
    .map(async (n) => { const r = await git(['cat-file', 'blob', `${ref}:${n}`], { cwd: dir }); return [n, r.ok ? r.stdout.slice(0, 512 * 1024) : null]; })));
  const get = (n) => texts.get(n) || null;
  return { manifest: manifestFrom(get), cl: changelogFrom(names, get) };
}

function changelogText(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  return changelogFrom(names, (n) => read(path.join(dir, n)));
}

// Entries (list items) under a "## [Unreleased]" heading, up to the next "## " heading: 0 when it holds
// only the heading or empty sub-headings.
function unreleasedEntries(text) {
  const lines = String(text || '').split('\n');
  const at = lines.findIndex((l) => /^##\s+\[?unreleased\]?\s*$/i.test(l.trim()));
  if (at < 0) return 0;
  let n = 0;
  for (const l of lines.slice(at + 1)) {
    if (/^##\s/.test(l)) break;
    if (/^\s*[-*+]\s+\S/.test(l)) n++;
  }
  return n;
}

async function collectRelease(dir) {
  const t = await git(['tag', '--list'], { cwd: dir });
  const tags = t.stdout.split('\n').map((x) => x.trim()).filter((x) => VERSION_TAG.test(x));
  const src = await releaseSource(dir);
  const atRef = src.ref ? await readAtRef(dir, src.ref) : null;
  const skip = src.skip || (src.ref && !atRef); // the default branch cannot be read: no version checks
  const manifest = skip ? null : atRef ? atRef.manifest : manifestVersion(dir);
  const from = atRef ? { readFrom: src.label } : {};
  const vAll = t.stdout.split('\n').map((x) => x.trim()).filter((x) => /^v\S*$/.test(x)); // any v* tag: what a tag ruleset covers
  const vTag = vAll[0] || null;
  const vTags = vAll.length;
  if (!tags.length) return { latest: null, manifest, vTag, vTags, ...from };
  const latest = tags.sort((a, b) => cmpVersion(a.replace(/^v/, ''), b.replace(/^v/, ''))).pop();
  // Counted on the default branch as last fetched (origin/HEAD), not on whatever branch is checked
  // out: a feature branch's own commits are not "unreleased". Without that ref, HEAD.
  const tip = (await git(['rev-parse', '-q', '--verify', 'refs/remotes/origin/HEAD'], { cwd: dir })).ok ? 'refs/remotes/origin/HEAD' : 'HEAD';
  const [since, date] = await Promise.all([
    git(['rev-list', '--count', `refs/tags/${latest}..${tip}`], { cwd: dir }),
    git(['log', '-1', '--format=%cI', `refs/tags/${latest}`], { cwd: dir }),
  ]);
  const cl = skip ? null : atRef ? atRef.cl : changelogText(dir);
  const ver = latest.replace(/^v/, '');
  const esc = escapeRe(ver);
  return {
    latest, version: ver, vTag, vTags, ...from,
    commitsSince: since.ok ? Number(since.stdout.trim()) || 0 : null,
    taggedAt: date.ok ? date.stdout.trim() : null,
    manifest,
    // Only a versioned changelog (one that names at least one release) is expected to name this one.
    changelog: cl ? { file: cl.file, unreleased: unreleasedEntries(cl.text), versioned: /\b\d+\.\d+\.\d+\b/.test(cl.text), mentions: new RegExp(`(^|[^\\d.])v?${esc}(?![\\d])`, 'm').test(cl.text) } : null,
  };
}

function checkRelease(s) {
  const r = s.release;
  if (!r || !r.latest || (s.files && s.files.aurPackage)) return [];
  const out = [];
  const add = (id, severity, title, detail) => out.push({ id, category: 'Releases', severity, title, detail });
  const m = r.manifest;
  // GitHub's latest release counts as released too: tags made by CI may not be fetched here yet.
  const remoteTag = s.remote && s.remote.latestRelease;
  const newest = remoteTag && VERSION_TAG.test(remoteTag) && cmpVersion(remoteTag.replace(/^v/, ''), r.version) > 0 ? remoteTag.replace(/^v/, '') : r.version;
  // Read from the default branch rather than this checkout: say so, and local edits do not matter.
  const on = r.readFrom ? ` on ${r.readFrom}` : '';
  const said = r.readFrom ? ` (read from ${r.readFrom}, not this checkout's HEAD)` : '';
  if (m && /^\d+\.\d+\.\d+$/.test(m.version)) {
    const c = cmpVersion(m.version, newest);
    if (c < 0) add('release-version-behind', 'warn', `${m.file}${on} says ${m.version}, but ${newest} is already released`, `The next release would reuse or go backwards from an old version number. Bump ${m.file} past ${newest}.${said}`);
    else if (c > 0 && s.git && (r.readFrom || (!s.git.ahead && !s.git.dirty))) add('release-untagged', 'info', `Version ${m.version} is not tagged yet`, `${m.file}${on} is at ${m.version}, the newest tag is ${newest}. If CI tags releases, check that its last run succeeded; otherwise tag and publish ${m.version}.${said}`);
  }
  const age = daysAgo(r.taggedAt);
  // Entries written up under Unreleased: no age gate. It replaces release-unreleased, which says less.
  const pending = r.changelog && r.changelog.unreleased > 0 && newest === r.version;
  if (pending)
    add('release-pending', 'info', `${r.changelog.unreleased} ${r.changelog.unreleased === 1 ? 'change' : 'changes'} under Unreleased in ${r.changelog.file}${on}`, `Written up but not released yet${r.commitsSince ? ` (${r.commitsSince} commits since ${r.latest}${age != null ? `, ${age} days ago` : ''})` : ''}. Cut a release when they are ready to ship.`);
  else if (r.commitsSince >= UNRELEASED_MIN_COMMITS && age != null && age >= UNRELEASED_MIN_DAYS && newest === r.version)
    add('release-unreleased', 'info', `${r.commitsSince} commits since ${r.latest} (${age} days ago)`, 'Users of the released version are missing these changes. Cut a release, or say in the README that releases are not kept up to date.');
  if (r.changelog && r.changelog.versioned && !r.changelog.mentions)
    add('changelog-stale', 'info', `${r.changelog.file}${on} does not mention ${r.latest}`, `The newest release is missing from the changelog. Add a section for ${r.version}.${said}`);
  return out;
}

module.exports = { collectRelease, checkRelease, manifestVersion, tomlVersion, unreleasedEntries, VERSION_TAG };
