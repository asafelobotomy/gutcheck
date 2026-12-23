// The last scan in brief, for desktops that show GutCheck outside its window (uQ's bar icon, its
// file manager menu, crumBS and oysterAV). Every workspace scan writes last-status.json in the data
// folder; `gutcheck status --json` reads it back without scanning or touching the network.
// It holds repo names and folders, counts, finding titles and pull request titles: never finding
// details, file contents or settings values. Written readable by the user only (0600).

const fs = require('node:fs');
const { writeAtomic } = require('./atomic');
const path = require('node:path');

const FILE = 'last-status.json';
const VERSION = 1;
const TOP = 5; // rows the bar shows
const MAX_SECURITY = 50;
const MAX_PRS = 10; // per repo
const order = { error: 0, warn: 1, info: 2 };

// Findings about secrets and credentials, on this machine or on GitHub (oysterAV's Developer card).
// The categories and id prefixes are the ones the ignore rules protect (ignore-rules.js), so a new
// security check shows up here too. That file's id list is wider (work only on this machine counts
// there), so this card keeps its own short one.
const { SECURITY_CATEGORIES, SECURITY_PREFIXES } = require('./ignore-rules');
const SECURITY_IDS = new Set(['remote-credentials', 'remote-http']);
const isSecurity = (f) => SECURITY_CATEGORIES.has(f.category) || SECURITY_IDS.has(f.id) || SECURITY_PREFIXES.some((p) => String(f.id).startsWith(p)) || /^(dependabot|alerts?)-/.test(f.id);

const count = (fs2, sev) => fs2.filter((f) => f.severity === sev).length;
const one = (s, max = 200) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

function repoRow(r) {
  if (r.error) return { name: r.name, path: r.path, error: one(r.error, 300) };
  const f = r.findings || [];
  const g = r.git || {};
  const prs = (r.prs || []).slice(0, MAX_PRS).map((p) => ({
    number: p.number, title: one(p.title), head: p.headRefName || null, draft: !!p.isDraft,
    ready: f.some((x) => x.id === `pr-ready-${p.number}`), url: p.url || null,
  }));
  return {
    name: r.name, path: r.path, source: r.source === 'remote' ? 'remote' : 'local',
    remote: r.remote && !r.remote.unreachable && r.remote.owner ? `${r.remote.owner}/${r.remote.name}` : null,
    grade: r.grade, score: r.score, errors: count(f, 'error'), warnings: count(f, 'warn'),
    branch: g.branch || null, dirty: (g.dirty || 0) + (g.untracked || 0), ahead: g.ahead || 0, behind: g.behind || 0,
    localOnly: !!(r.localOnly && r.localOnly.any),
    ciFailing: f.some((x) => /^ci-failed-/.test(x.id)),
    prs,
  };
}

// results: the workspace scan's results. roots: every workspace folder this status covers.
// rate: github.getRate() at the end of the scan (remaining REST calls and their reset, for `gutcheck status`).
function buildStatus(root, results, { now = Date.now(), deep = false, extraRoots = [], rate = null } = {}) {
  const list = (results || []).filter(Boolean);
  const ok = list.filter((r) => !r.error);
  const all = ok.flatMap((r) => (r.findings || []).map((f) => ({ r, f })));
  const attention = all.filter(({ f }) => f.severity !== 'info')
    .sort((a, b) => order[a.f.severity] - order[b.f.severity] || (a.r.score ?? 100) - (b.r.score ?? 100))
    .slice(0, TOP)
    .map(({ r, f }) => ({ repo: r.name, path: r.path, id: f.id, severity: f.severity, title: one(f.title) }));
  const grades = {};
  for (const r of ok) grades[r.grade] = (grades[r.grade] || 0) + 1;
  const security = all.filter(({ f }) => isSecurity(f) && f.severity !== 'info').slice(0, MAX_SECURITY)
    .map(({ r, f }) => ({ repo: r.name, path: r.path, id: f.id, severity: f.severity, category: f.category, title: one(f.title) }));
  const errors = all.filter(({ f }) => f.severity === 'error').length;
  const warnings = all.filter(({ f }) => f.severity === 'warn').length;
  return {
    version: VERSION, ts: now, root, roots: root ? [root, ...extraRoots] : [], deep: !!deep,
    count: list.length, failed: list.length - ok.length,
    averageScore: ok.length ? Math.round(ok.reduce((n, r) => n + (r.score || 0), 0) / ok.length) : null,
    grades, errors, warnings,
    state: errors ? 'error' : warnings ? 'warn' : 'ok',
    localOnly: ok.filter((r) => r.localOnly && r.localOnly.any).map((r) => r.name),
    ciFailing: ok.filter((r) => (r.findings || []).some((f) => /^ci-failed-/.test(f.id))).map((r) => r.name),
    readyPrs: ok.reduce((n, r) => n + (r.findings || []).filter((f) => /^pr-ready-/.test(f.id)).length, 0),
    github: ok.some((r) => r.remote && !r.remote.unreachable && Array.isArray(r.prs)),
    attention, security,
    rate: rate && rate.core ? { core: { remaining: rate.core.remaining, limit: rate.core.limit, reset: rate.core.reset } } : null,
    repos: list.map(repoRow),
  };
}

function writeStatus(dir, status, io = fs) {
  const file = path.join(dir, FILE);
  try {
    io.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeAtomic(file, JSON.stringify(status), { io });
    return true;
  } catch { return false; }
}

// The stored status, or null when there is none yet (or it is from a newer, unknown format).
function readStatus(dir, io = fs) {
  try {
    const v = JSON.parse(io.readFileSync(path.join(dir, FILE), 'utf8'));
    return v && v.version === VERSION ? v : null;
  } catch { return null; }
}

// The repo in a status that holds this folder (its own folder or one inside it), or null.
function repoFor(status, dir) {
  if (!status || !Array.isArray(status.repos)) return null;
  const abs = path.resolve(dir);
  return status.repos.find((r) => r.path && !String(r.path).startsWith('remote:') && (abs === r.path || abs.startsWith(r.path + path.sep))) || null;
}

module.exports = { buildStatus, writeStatus, readStatus, repoFor, isSecurity, FILE, VERSION };
