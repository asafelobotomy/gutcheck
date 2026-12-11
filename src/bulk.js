// The same fix in many repos at once (`gutcheck fix --all`, gutcheck_plan with all: true, the
// overview's "Fix in all N repos…"), and pacing for runs that call the GitHub API repo after repo.
//
// A bulk plan is one plan per repo, previewed together. Repos where the fix cannot apply stay in the
// list as skipped, with the planner's own reason (no admin permission, a private repo without
// Advanced Security...). Dangerous fixes and fixes that run a repo's own code are never planned in
// bulk: they are skipped with a pointer to fixing that repo on its own.

// Below this many core REST calls left, a bulk run waits for the reset (if it is close) or stops.
// github.js stops its own scan calls at 100; a bulk run keeps a margin above that for the next scan.
const BULK_MIN_CORE = 200;
const MAX_WAIT_MS = 15 * 60 * 1000;

const ONE_BY_ONE = (what) => `${what}: fix it one repo at a time (gutcheck fix <repo> ...), so you review each one.`;

// The repos a bulk fix is planned for: every repo with that finding (by id), or for an action type,
// every scanned repo (the planner says why it cannot apply where it can't).
function bulkTargets(repos, { finding, action }) {
  const ok = repos.filter((r) => r && !r.error).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (finding) return ok.filter((r) => (r.findings || []).some((f) => f.id === finding));
  if (action) return ok;
  return [];
}

// The action to plan in one repo: the finding's own fix (with params filled in) or the action given.
function itemFor(r, { finding, action, params }) {
  const extra = params && typeof params === 'object' ? params : {};
  if (action) return { action: { ...extra, ...action } };
  const f = (r.findings || []).find((x) => x.id === finding);
  if (!f || !f.fix) return { skip: `"${finding}" has no automatic fix here. Follow its detail or the report's steps.` };
  const { label, ...fix } = f.fix;
  return { action: { ...fix, ...extra, type: fix.type } };
}

// plans: one planner answer per target, in the same order. -> { plans (ok ones), skipped: [{ repo, reason, token? }] }.
// A skipped plan that already has a token gives it back in `token`, so the caller can forget it.
function combine(targets, plans) {
  const ok = [];
  const skipped = [];
  plans.forEach((p, i) => {
    const repo = targets[i].name;
    if (!p || !p.ok) { skipped.push({ repo, reason: (p && p.error) || 'Could not plan it.', nothing: !!(p && p.nothing) }); return; }
    if (p.risk === 'danger' || p.confirmName) { skipped.push({ repo, reason: ONE_BY_ONE('Dangerous'), token: p.token }); return; }
    if (p.runsRepoCode) { skipped.push({ repo, reason: ONE_BY_ONE('It runs the repo\'s own code (hooks or filter drivers)'), token: p.token }); return; }
    ok.push(p);
  });
  return { plans: ok, skipped };
}

const RISK = { safe: 0, caution: 1, danger: 2 };
// A one-line heading for the combined preview.
function headline(what, plans, skipped) {
  const risk = plans.reduce((m, p) => (RISK[p.risk] > RISK[m] ? p.risk : m), 'safe');
  const total = plans.length + skipped.length;
  return { title: `${what}: ${plans.length} of ${total} repo${total === 1 ? '' : 's'}`, risk };
}

// Skipped repos grouped by reason, so fifty "no GitHub remote" lines read as one.
function groupSkipped(skipped) {
  const by = new Map();
  for (const s of skipped) { const k = s.reason; if (!by.has(k)) by.set(k, []); by.get(k).push(s.repo); }
  return [...by.entries()].map(([reason, repos]) => ({ reason, repos }));
}

// Pacing. refresh() -> { core: { remaining, limit, reset (ISO) } | null } (github.refreshRate).
// Returns pace({ onWait? }) -> { go: true, waited? } or { go: false, error }. A null core (gh not signed in, no
// network, no GitHub repos scanned) never stops a run: each step then fails or succeeds on its own.
function createPacer({ refresh, sleep = (ms) => new Promise((res) => setTimeout(res, ms)), now = Date.now, min = BULK_MIN_CORE, maxWait = MAX_WAIT_MS, onWait = () => {} } = {}) {
  return async function pace(o = {}) {
    const tellWait = typeof o.onWait === 'function' ? o.onWait : onWait;
    let r = null;
    try { r = await refresh(); } catch {}
    const core = r && r.core;
    if (!core || typeof core.remaining !== 'number' || core.remaining >= min) return { go: true };
    const resetAt = Date.parse(core.reset);
    const wait = Number.isFinite(resetAt) ? resetAt - now() + 1000 : Infinity;
    if (wait <= 0) return { go: true };
    const at = Number.isFinite(resetAt) ? new Date(resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'its reset';
    if (wait <= maxWait) {
      tellWait({ remaining: core.remaining, reset: core.reset, ms: wait, text: `GitHub API calls are low (${core.remaining} left): waiting until ${at} for the limit to reset.` });
      await sleep(wait);
      return { go: true, waited: wait };
    }
    return { go: false, error: `Stopped: only ${core.remaining} of ${core.limit || '?'} GitHub API calls are left until ${at}. Run the rest again after that.` };
  };
}

// The rate as `gutcheck status` prints it, from a stored getRate() snapshot.
function rateLine(rate, now = Date.now()) {
  const core = rate && rate.core;
  if (!core) return null;
  const reset = Date.parse(core.reset);
  if (Number.isFinite(reset) && reset <= now) return `GitHub API: ${core.limit} core calls an hour (the limit has reset since the scan)`;
  const at = Number.isFinite(reset) ? new Date(reset).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '?';
  return `GitHub API: ${core.remaining} of ${core.limit} core calls left at the scan, resets at ${at}${core.remaining < BULK_MIN_CORE ? ' (low: bulk fixes will wait or stop)' : ''}`;
}

module.exports = { bulkTargets, itemFor, combine, headline, groupSkipped, createPacer, rateLine, BULK_MIN_CORE, MAX_WAIT_MS };
