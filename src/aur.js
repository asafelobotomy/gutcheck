// AUR packages a repo keeps under packaging/aur/<name>/PKGBUILD: is the published package behind the
// repo's newest release? The package names come from the repo's own .SRCINFO or PKGBUILD; the published
// versions from the AUR's RPC, in ONE request per scan for every repo. The answer is data: only a
// plain version string is kept from it. Offline, slow or odd answers leave the check out quietly.

const fs = require('node:fs');
const path = require('node:path');
const { cmpVersion } = require('./util');
const { VERSION_TAG } = require('./release');

const RPC = 'https://aur.archlinux.org/rpc/v5/info';
const TIMEOUT_MS = 4000;
const MAX_NAMES = 150; // the RPC takes about this many arg[] before the URL gets too long
const TTL_MS = 2 * 60 * 1000;
const NAME_RE = /^[a-z0-9@_+][a-z0-9@._+-]{0,99}$/; // an Arch package name
const VCS = /-(git|hg|svn|bzr|fossil|darcs|cvs)$/; // versions made from commits, never a release number
const VERSION_RE = /^[A-Za-z0-9._+:~-]{1,64}$/;

const read = (f) => { try { const st = fs.statSync(f); return st.isFile() && st.size <= 256 * 1024 ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; } };

// Package names in a .SRCINFO (pkgname = x) or, without one, a PKGBUILD (pkgname=x or pkgname=(a 'b')).
function pkgNames(dir) {
  const src = read(path.join(dir, '.SRCINFO'));
  let names = [...src.matchAll(/^pkgname = (\S+)\s*$/gm)].map((m) => m[1]);
  if (!names.length) {
    const m = /^pkgname=(?:\(([^)]*)\)|(\S+))/m.exec(read(path.join(dir, 'PKGBUILD')));
    if (m) names = (m[1] != null ? m[1].split(/\s+/) : [m[2]]).map((x) => x.replace(/^["']|["']$/g, ''));
  }
  return [...new Set(names.filter((n) => NAME_RE.test(n)))];
}

// -> { packages: [{ name, folder }], readme } or null when the repo has no packaging/aur/*/PKGBUILD.
function collectAur(dir) {
  const base = path.join(dir, 'packaging', 'aur');
  let subs = [];
  try { subs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch { return null; }
  const packages = [];
  for (const s of subs.slice(0, 10)) {
    if (!fs.existsSync(path.join(base, s, 'PKGBUILD'))) continue;
    for (const name of pkgNames(path.join(base, s))) if (!VCS.test(name)) packages.push({ name, folder: `packaging/aur/${s}` });
  }
  return packages.length ? { packages, readme: fs.existsSync(path.join(base, 'README.md')) } : null;
}

// "1:0.35.0-2" -> "0.35.0": no epoch, no pkgrel.
const upstreamVersion = (v) => String(v).replace(/^\d+:/, '').replace(/-[^-]*$/, '');

const cache = new Map(); // name -> { at, version|null }

// names -> Map(name -> published version, or null when the AUR has no such package), or null when the
// AUR could not be asked (offline, timeout, an error answer). opts.fetch is injectable for tests.
async function fetchVersions(names, { fetch = globalThis.fetch, force = false, timeoutMs = TIMEOUT_MS } = {}) {
  const want = [...new Set(names.filter((n) => NAME_RE.test(n)))];
  if (!want.length || typeof fetch !== 'function') return want.length ? null : new Map();
  const out = new Map();
  const todo = [];
  for (const n of want) { const hit = cache.get(n); if (!force && hit && Date.now() - hit.at < TTL_MS) out.set(n, hit.version); else todo.push(n); }
  if (!todo.length) return out;
  const q = new URLSearchParams();
  for (const n of todo.slice(0, MAX_NAMES)) q.append('arg[]', n);
  let data;
  try {
    const res = await fetch(`${RPC}?${q}`, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' }, redirect: 'error' });
    if (!res.ok) return null;
    data = await res.json();
  } catch { return null; }
  if (!data || data.type === 'error' || !Array.isArray(data.results)) return null;
  const got = new Map();
  for (const x of data.results) if (x && typeof x.Name === 'string' && typeof x.Version === 'string' && VERSION_RE.test(x.Version)) got.set(x.Name, x.Version);
  for (const n of todo.slice(0, MAX_NAMES)) {
    const v = got.has(n) ? got.get(n) : null;
    cache.set(n, { at: Date.now(), version: v });
    out.set(n, v);
  }
  return out;
}

const aurNames = (aur) => (aur ? aur.packages.map((p) => p.name) : []);

// The scan's AUR data with the published versions joined in; versions null when the AUR was not reached.
function joinAur(aur, versions) {
  if (!aur) return null;
  return { ...aur, reached: !!versions, packages: aur.packages.map((p) => ({ ...p, published: versions && versions.has(p.name) ? versions.get(p.name) : null })) };
}

// The newest release: the highest plain version tag here, or GitHub's latest release when newer.
function newestRelease(s) {
  const local = s.release && s.release.version;
  const remote = s.remote && s.remote.latestRelease;
  const r = remote && VERSION_TAG.test(remote) ? remote.replace(/^v/, '') : null;
  if (local && r) return cmpVersion(r, local) > 0 ? r : local;
  return local || r || null;
}

function checkAur(s) {
  const a = s.aur;
  if (!a || !a.reached) return [];
  const newest = newestRelease(s);
  if (!newest) return [];
  const behind = a.packages.filter((p) => p.published && cmpVersion(upstreamVersion(p.published), newest) < 0);
  if (!behind.length) return [];
  const names = behind.map((p) => `${p.name} ${upstreamVersion(p.published)}`).join(', ');
  return [{
    id: 'aur-behind', category: 'Releases', severity: 'warn',
    title: behind.length === 1 ? `AUR package ${behind[0].name} is at ${upstreamVersion(behind[0].published)}, the newest release is ${newest}` : `${behind.length} AUR packages are behind release ${newest}`,
    detail: `On the AUR: ${names}. People who install from the AUR still get the old version. Update ${behind.map((p) => p.folder).filter((f, i, l) => l.indexOf(f) === i).join(', ')} and push it to the AUR${a.readme ? ' as packaging/aur/README.md describes' : ''}.`,
    url: `https://aur.archlinux.org/packages/${encodeURIComponent(behind[0].name)}`,
  }];
}

module.exports = { collectAur, pkgNames, fetchVersions, aurNames, joinAur, checkAur, upstreamVersion, newestRelease, RPC, _cache: cache };
