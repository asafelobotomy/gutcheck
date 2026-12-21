// What the engine reads out of a finished scan for the CLI and the MCP server: the repo list, the
// findings and one repo in full. Split from engine.js, which owns the scan and the changes.

const { ignoreView } = require('./ignore-rules');

const ORDER = { error: 0, warn: 1, info: 2 };
const MAX_FINDINGS = 1000;
const MINUTE = 60 * 1000;

const summary = (r) => r.error ? { name: r.name, path: r.path, error: String(r.error) } : {
  name: r.name, path: r.path, grade: r.grade, score: r.score,
  errors: r.findings.filter((f) => f.severity === 'error').length, warnings: r.findings.filter((f) => f.severity === 'warn').length, info: r.findings.filter((f) => f.severity === 'info').length,
  branch: r.git && r.git.branch, dirty: r.git && r.git.dirty, ahead: r.git && r.git.ahead, behind: r.git && r.git.behind,
  remote: r.remote && !r.remote.unreachable ? `${r.remote.owner}/${r.remote.name}` : null,
  source: r.source === 'remote' ? 'remote' : 'local', partial: r.partial || undefined,
};
const finding = (r, f) => ({ repo: r.name, id: f.id, severity: f.severity, category: f.category, title: f.title, detail: f.detail, url: f.url || undefined, fix: f.fix ? { ...f.fix, label: undefined } : undefined, fixLabel: f.fix ? f.fix.label : undefined });

// "no-topics" is that finding; "pr-stale-*" is every id with that prefix.
const idMatcher = (id) => (id.endsWith('*') ? (x) => x.startsWith(id.slice(0, -1)) : (x) => x === id);

// deps: { known, ensure, resolve, root(), scannedAt() (ms or null), refresh(path), now? }
function engineRead({ known, ensure, resolve, root, scannedAt, refresh, now = Date.now }) {
  // When the workspace was scanned. The MCP server keeps a scan for as long as it runs, so an agent
  // has to be able to tell a fresh answer from yesterday's.
  const age = () => { const t = scannedAt(); return t ? { scannedAt: new Date(t).toISOString(), ageMinutes: Math.max(0, Math.round((now() - t) / MINUTE)) } : {}; };

  async function repos({ onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const list = [...known.values()].map(summary).sort((a, b) => (a.score ?? -1) - (b.score ?? -1));
    const ok = list.filter((r) => !r.error);
    return { ok: true, root: root(), ...age(), count: list.length, averageScore: ok.length ? Math.round(ok.reduce((n, r) => n + r.score, 0) / ok.length) : null, repos: list };
  }

  async function findings({ repo, id, severity, category, fixable = false, limit = 200, offset = 0, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    let pool = [...known.values()].filter((r) => !r.error);
    if (repo) { const x = resolve(repo); if (x.error) return { ok: false, error: x.error }; pool = [x.repo]; }
    let out = pool.flatMap((r) => (r.findings || []).map((f) => finding(r, f)));
    if (id) { const is = idMatcher(id); out = out.filter((f) => is(f.id)); }
    if (severity) out = out.filter((f) => ORDER[f.severity] <= (ORDER[severity] ?? 2)); // "warn" means warn and worse
    if (category) out = out.filter((f) => f.category.toLowerCase() === String(category).toLowerCase());
    if (fixable) out = out.filter((f) => f.fix);
    out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
    const from = Math.max(0, offset);
    return { ok: true, ...age(), total: out.length, ...(from ? { offset: from } : {}), findings: out.slice(from, from + Math.max(1, Math.min(MAX_FINDINGS, limit))), categories: [...new Set(pool.flatMap((r) => (r.findings || []).map((f) => f.category)))].sort() };
  }

  // Repos holding work that exists only on this machine (scan data; read-only).
  async function localOnly({ onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    return { ok: true, ...age(), repos: [...known.values()].filter((r) => !r.error && r.localOnly && r.localOnly.any).map((r) => ({ repo: r.name, ...r.localOnly })) };
  }

  // rescan: read this one repo again first (after an edit or a push), without scanning the workspace.
  async function repoDetail({ repo, rescan = false, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const x = resolve(repo);
    if (x.error) return { ok: false, error: x.error };
    const r = rescan ? await refresh(x.repo.path) : x.repo;
    if (!r) return { ok: false, error: `Could not rescan ${x.repo.name} on its own. Scan the workspace again.` };
    return { ok: true, ...summary(r), ...(rescan ? { scannedAt: new Date(now()).toISOString(), ageMinutes: 0 } : age()), git: r.git, prs: r.prs, failedRuns: r.ci && r.ci.failed, findings: (r.findings || []).map((f) => finding(r, f)), ignored: (r.ignored || []).map(ignoreView), drift: r.drift || undefined };
  }

  return { repos, findings, localOnly, repoDetail };
}

module.exports = { engineRead };
