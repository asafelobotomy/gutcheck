// Running planned tokens for the CLI and the MCP server, and the plan as those callers see it.
// Split from engine.js. Three kinds of token arrive in one list: "s:" (secret backup), "a:" (this
// machine's agent setup) and the service's own repo plans.

// A step's output for agents. A successful GitHub API call answers with the whole object it changed
// (several KB of repository JSON): noise in an agent's context, so it is left out.
// Failures keep their full output.
const brief = (x) => {
  const out = (x.out || '').trim();
  if (!out) return undefined;
  if (x.ok && /^gh api\b/.test(x.text || '')) return '(GitHub API response not shown)';
  return out;
};

// A plan as a headless caller gets it: every command, and the file previews when there are any.
const publicPlan = (p) => (p.ok ? { ok: true, token: p.token, repo: p.repoName, title: p.title, risk: p.risk, commands: p.display.map((d) => d.text), ...(p.display.some((d) => d.preview) ? { previews: p.display.filter((d) => d.preview).map((d) => d.preview) } : {}), warnings: p.warnings, undo: p.undo, note: p.note, confirmName: p.confirmName, ...(p.runsRepoCode ? { runsRepoCode: true } : {}) } : p);

// How far into one plan each phase is, so progress only ever goes up (steps fill 5% to 90%).
const PHASE = { start: 0.01, wait: 0.02, rescan: 0.95, done: 1 };
const within = (e) => (e.phase === 'step' ? 0.05 + 0.85 * (e.step / Math.max(1, e.steps)) : PHASE[e.phase] || 0);
const say = (e) => [e.repoName, (e.phase === 'step' || e.phase === 'wait') && e.text ? e.text : e.phase === 'rescan' ? 'checking the result' : e.title].filter(Boolean).join(': ');

// deps: { service, secretsApply(token), agentsApply(token), readOnly() }.
// opts: { tokens, confirm, signal?, onProgress?(done, total, name, message) }. Repo plans that follow
// each other go to the service as one batch: that is where it sees that several repos call the GitHub
// API, and paces them. signal: once aborted, no further plan starts; the one running finishes.
async function applyTokens({ service, secretsApply, agentsApply, readOnly }, { tokens, confirm = {}, signal, onProgress }) {
  const res = [];
  const failed = new Set(); // a failed plan stops the later ones for the same repo
  const startedAt = Date.now(); // plans fresh now stay valid for the whole batch
  const kind = (t) => (typeof t === 'string' && /^[sa]:/.test(t) ? t[0] : 'repo');
  const tell = (base) => (onProgress ? (e) => onProgress(base + e.index + within(e), tokens.length, e.repoName, say(e)) : undefined);
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i];
    const k = kind(t);
    let next = i + 1;
    if (k === 'repo') {
      while (next < tokens.length && kind(tokens[next]) === 'repo') next++;
      res.push(...(await service.applyActions(tokens.slice(i, next), { confirm, failed, startedAt, signal, onProgress: tell(i) })));
    } else if (signal && signal.aborted) res.push({ ok: false, skipped: true, repoName: k === 's' ? 'Secrets' : 'Agent setup', error: 'Cancelled: this change did not run.' });
    else if (k === 's') res.push({ title: 'Back up secret files', ...(await secretsApply(t)), repoName: 'Secrets' });
    else res.push({ ...(readOnly() ? { ok: false, error: 'Read-only mode is on in the GutCheck app.' } : await agentsApply(t.slice(2))), repoName: 'Agent setup' });
    i = next;
  }
  return { ok: res.every((r) => r.ok), results: res.map((r) => ({ ok: r.ok, ...(r.skipped ? { skipped: true } : {}), repo: r.repoName, title: r.title, error: r.error, steps: (r.results || []).map((x) => ({ cmd: x.text, ok: x.ok, output: brief(x) })) })) };
}

module.exports = { applyTokens, publicPlan, brief };
