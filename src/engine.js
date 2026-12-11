// Headless GutCheck: the same scans, report and actions as the app, for the command line and the
// MCP server. It shares the app's data folder, so Read-only mode, quality settings, the action
// history and trend snapshots are the same ones the app shows.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createService, AGENT_PLAN_TTL } = require('./service');
const { createSettingsStore } = require('./settings');
const { appendAudit, readAudit } = require('./audit');
const { expandHome } = require('./util');
const { createWorkspaceScanner } = require('./workspace-scan');
const { createRemoteCache } = require('./remote-cache');
const { createPolicyStore, driftReport, repoKey, inactiveIgnores } = require('./policy');
const { ignoreView, agentIgnoreRefusal, wildcardOk, MIN_PREFIX } = require('./ignore-rules');
const { createSeenStore } = require('./schedule');
const uqStatus = require('./uq-status');
const FixAll = require('./renderer/fix-all');
const { createSecretsCtl } = require('./secrets-ctl');
const { engineSecrets, SECRET_TYPES, MCP_REFUSAL } = require('./secrets-glue');
const { engineGitHub } = require('./engine-github');
const { writeLastScan, readLastScan } = require('./last-scan');
const { agentBrief } = require('./agent-brief');

const DANGER_OFF = 'This is a dangerous action. An agent can run it only when GutCheck\'s MCP server was started with --allow-danger as well as --allow-actions; otherwise ask the user to run it in the GutCheck app or with the gutcheck command.';
const OFF = 'Actions are turned off: start GutCheck with --allow-actions to plan and apply changes. Everything else works read-only.';

const { dataDir, agentRootRefusal } = require('./paths');
const { extrasFor } = require('./workspace-roots');

const { ACTION_CATALOG } = require('./action-catalog');

// opts: { allowActions: bool, env } . Without allowActions every plan is refused, whatever the app's switch says.
const READ_ONLY = 'Read-only mode is on in the GutCheck app. The user can turn it off in the app header.';

// A step's output for agents. A successful GitHub API call answers with the whole object it changed
// (several KB of repository JSON): noise in an agent's context, so it is left out.
// Failures keep their full output.
const brief = (x) => {
  const out = (x.out || '').trim();
  if (!out) return undefined;
  if (x.ok && /^gh api\b/.test(x.text || '')) return '(GitHub API response not shown)';
  return out;
};

function createEngine(opts = {}) {
  const env = opts.env || process.env;
  const dir = dataDir(env);
  // Private: settings, the audit log and ignores say what is on this machine (audit A10).
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); } catch {}
  const store = createSettingsStore(path.join(dir, 'settings.json'));
  const known = new Map();
  const allowActions = !!opts.allowActions;
  // Over MCP the caller is an agent, and it would be the one typing the repo name: dangerous plans
  // need the person who started the server to have said so (audit 2026-11-16, F1).
  const dangerOff = opts.via === 'mcp' && !opts.allowDanger;
  let ws = null; // the shared workspace scanner, made once the service exists
  const settings = () => {
    const s = store.load();
    return { ...s, root: (ws && ws.root()) || cachedRoot || s.root, readOnly: !allowActions || !!s.readOnly };
  };
  const trendFile = path.join(dir, 'trend.json');
  const trendStore = {
    read: () => JSON.parse(fs.readFileSync(trendFile, 'utf8')),
    write: (a) => { fs.writeFileSync(trendFile + '.tmp', JSON.stringify(a), { mode: 0o600 }); fs.renameSync(trendFile + '.tmp', trendFile); },
  };
  const auditFile = path.join(dir, 'audit.log');
  const policy = createPolicyStore(dir);
  const seen = createSeenStore(path.join(dir, 'seen.json'));
  // Machine-level agent fixes (plugins, MCP servers, skills, stale config) plan and apply through
  // agent-connect.js; their tokens carry an "a:" prefix so apply() can route them.
  let agc = null;
  const agentsCtl = () => (agc = agc || require('./agent-connect').createAgentConnect({ env, launch: { dataDir: dir }, audit: (e) => appendAudit(auditFile, { ...e, via: opts.via || 'cli' }) }));
  const service = createService({
    planTtl: opts.via === 'mcp' ? AGENT_PLAN_TTL : undefined,
    known, settings, audit: (e) => appendAudit(auditFile, { ...e, via: opts.via || 'cli' }),
    rescan: async (d) => (await ws.refresh(d)) || known.get(d), trendStore,
    updateSettings: (p) => store.update(p && p.quality ? { quality: p.quality } : {}), // headless callers may only change quality settings
    // The secrets controller links nothing from here (the app does); it reads the vault setting, backs up and verifies.
    secretsCtl: createSecretsCtl({ dataDir: dir, settings: store, env, home: env.HOME || os.homedir(), audit: (e) => appendAudit(auditFile, { ...e, via: opts.via || 'cli' }) }),
    remoteStatus: () => ws && ws.remoteStatus(),
  });

  const remoteCache = (opts.remoteDeps && opts.remoteDeps.cache) || createRemoteCache({ root: path.join(dir, 'remote-cache') });
  ws = createWorkspaceScanner({ known, service, policy: policy.load, seen, onScanned: (r, results, deep, extraRoots) => { uqStatus.writeStatus(dir, uqStatus.buildStatus(r, results, { deep, extraRoots, rate: require('./github').getRate() })); writeLastScan(dir, r, results); }, remote: { settings: () => store.load().remote, cache: remoteCache, ...(opts.remoteDeps || {}) }, extraRoots: (r) => extrasFor(r, store.load()) });
  let cachedRoot = null; // the workspace of a stored scan loaded by report --cached
  const root = () => ws.root() || cachedRoot;
  const via = opts.via || 'cli';
  // Secret files: a read for everyone; backup, verify and skip for the CLI only (MCP is refused).
  const secrets = engineSecrets({ service, via, readOnly: () => !!store.load().readOnly, ensure: (o) => ensure(o) });
  const github = engineGitHub({ ws, known, ensure: (o) => ensure(o), allowActions, readOnly: () => !!store.load().readOnly, audit: (e) => appendAudit(auditFile, { ...e, via }), run: opts.githubRun });

  // Scan a workspace (default: the folder last scanned from the command line or MCP, else the app's).
  // Concurrent calls for the same folder share one scan; another folder waits for it, then scans.
  // recordSeen: compare with the stored findings and store these (only `new` does; other commands
  // must not use up the "new since last scan" baseline).
  async function scan({ root: r, deep = false, recordSeen = false, onProgress, remote } = {}) {
    const s = store.load();
    if (via === 'mcp') { const no = agentRootRefusal(r, s); if (no) return { ok: false, error: no }; }
    const out = await ws.scan({ root: r || s.cliRoot || s.root || '', deep, recordSeen, onProgress, remote });
    // Never replaces the app's own folder, and an agent's choice is never remembered.
    if (out.ok && via !== 'mcp' && out.root !== s.cliRoot) store.update({ cliRoot: out.root });
    return out;
  }

  // Scan on first use, so a caller never has to know the order of calls. A scan in flight is waited
  // for, so parallel calls never read a half-filled workspace.
  const ensure = async ({ onProgress } = {}) => {
    await ws.settled();
    return known.size ? { ok: true, root: root() } : scan({ onProgress });
  };

  // A repo by name, folder name or path. Ambiguous names list the candidates.
  function resolve(ref) {
    if (typeof ref !== 'string' || !ref.trim()) return { error: 'Name a repo (its name or path).' };
    const abs = path.resolve(expandHome(ref.trim(), os.homedir()));
    if (known.has(abs)) return { repo: known.get(abs) };
    const hits = [...known.values()].filter((r) => r.name.toLowerCase() === ref.trim().toLowerCase() || (r.remote && `${r.remote.owner}/${r.remote.name}`.toLowerCase() === ref.trim().toLowerCase()));
    if (hits.length === 1) return { repo: hits[0] };
    if (hits.length > 1) return { error: `"${ref}" matches several repos: ${hits.map((r) => r.path).join(', ')}. Use the path.` };
    return { error: `No repo "${ref}" in the scanned workspace (${root()}). Known: ${[...known.values()].map((r) => r.name).sort().join(', ')}.` };
  }

  const summary = (r) => r.error ? { name: r.name, path: r.path, error: String(r.error) } : {
    name: r.name, path: r.path, grade: r.grade, score: r.score,
    errors: r.findings.filter((f) => f.severity === 'error').length, warnings: r.findings.filter((f) => f.severity === 'warn').length, info: r.findings.filter((f) => f.severity === 'info').length,
    branch: r.git && r.git.branch, dirty: r.git && r.git.dirty, ahead: r.git && r.git.ahead, behind: r.git && r.git.behind,
    remote: r.remote && !r.remote.unreachable ? `${r.remote.owner}/${r.remote.name}` : null,
    source: r.source === 'remote' ? 'remote' : 'local', partial: r.partial || undefined,
  };
  const finding = (r, f) => ({ repo: r.name, id: f.id, severity: f.severity, category: f.category, title: f.title, detail: f.detail, url: f.url || undefined, fix: f.fix ? { ...f.fix, label: undefined } : undefined, fixLabel: f.fix ? f.fix.label : undefined });

  async function repos(o = {}) {
    const s = await ensure({ onProgress: o.onProgress });
    if (!s.ok) return s;
    const list = [...known.values()].map(summary).sort((a, b) => (a.score ?? -1) - (b.score ?? -1));
    const ok = list.filter((r) => !r.error);
    return { ok: true, root: root(), count: list.length, averageScore: ok.length ? Math.round(ok.reduce((n, r) => n + r.score, 0) / ok.length) : null, repos: list };
  }

  async function findings({ repo, severity, category, limit = 200, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    let pool = [...known.values()].filter((r) => !r.error);
    if (repo) { const x = resolve(repo); if (x.error) return { ok: false, error: x.error }; pool = [x.repo]; }
    const order = { error: 0, warn: 1, info: 2 };
    let out = pool.flatMap((r) => r.findings.map((f) => finding(r, f)));
    if (severity) out = out.filter((f) => order[f.severity] <= (order[severity] ?? 2)); // "warn" means warn and worse
    if (category) out = out.filter((f) => f.category.toLowerCase() === String(category).toLowerCase());
    out.sort((a, b) => order[a.severity] - order[b.severity]);
    return { ok: true, total: out.length, findings: out.slice(0, Math.max(1, Math.min(1000, limit))), categories: [...new Set(pool.flatMap((r) => r.findings.map((f) => f.category)))].sort() };
  }

  // Repos holding work that exists only on this machine (scan data; read-only).
  async function localOnly({ onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    return { ok: true, repos: [...known.values()].filter((r) => !r.error && r.localOnly && r.localOnly.any).map((r) => ({ repo: r.name, ...r.localOnly })) };
  }

  async function repoDetail({ repo, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const x = resolve(repo);
    if (x.error) return { ok: false, error: x.error };
    const r = x.repo;
    return { ok: true, ...summary(r), git: r.git, prs: r.prs, failedRuns: r.ci && r.ci.failed, findings: (r.findings || []).map((f) => finding(r, f)), ignored: (r.ignored || []).map(ignoreView), drift: r.drift || undefined };
  }

  // Repos on GitHub not cloned here: what the last scan included and left out, and the cache size.
  async function remote({ clearCache = false, onProgress } = {}) {
    if (clearCache) { const freedBytes = remoteCache.sizeBytes(); remoteCache.clear(); return { ok: true, cleared: true, freedBytes }; }
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    return { ok: true, status: ws.remoteStatus(), cacheBytes: remoteCache.sizeBytes() };
  }

  // The stored last scan in place of a new one (report --cached): nothing is scanned and GitHub is
  // not asked. Only when nothing is in memory yet, so a live scan is never replaced by an older one.
  function loadCached() {
    if (known.size) return { ok: true };
    const c = readLastScan(dir);
    if (!c || !c.results.length) return { ok: false, error: 'No stored scan yet: run gutcheck scan once (or scan in the app), then use --cached.' };
    const no = via === 'mcp' && agentRootRefusal(c.root || '/', store.load()); // an agent reads only the user's workspace
    if (no) return { ok: false, error: no };
    for (const r of c.results) if (r && r.path) known.set(r.path, r);
    cachedRoot = c.root; return { ok: true, ts: c.ts };
  }

  // agent: the brief for a coding agent (agent-brief.js) goes first. cached: the last stored scan.
  async function report({ repo, onProgress, cached = false, agent = false } = {}) {
    const s = cached ? loadCached() : await ensure({ onProgress });
    if (!s.ok) return s;
    const x = repo ? resolve(repo) : {};
    const r = x.error ? { ok: false, error: x.error } : await service.reportText(x.repo && x.repo.path);
    return r.ok && agent ? { ...r, text: agentBrief(x.repo ? x.repo.name : 'the repos in this workspace') + r.text } : r;
  }

  const dirsOf = (names) => {
    if (!Array.isArray(names) || !names.length) return { dirs: undefined };
    const dirs = [];
    for (const n of names) { const x = resolve(n); if (x.error) return { error: x.error }; dirs.push(x.repo.path); }
    return { dirs };
  };
  async function clutter({ repos: names, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const d = dirsOf(names);
    return d.error ? { ok: false, error: d.error } : service.clutterScan(d.dirs);
  }
  async function quality({ repos: names, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const d = dirsOf(names);
    return d.error ? { ok: false, error: d.error } : service.qualityScan(d.dirs);
  }
  async function tests({ repos: names, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const d = dirsOf(names);
    return d.error ? { ok: false, error: d.error } : service.testsScan(d.dirs);
  }
  async function workspace({ onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    return { ok: true, root: root(), advice: (await service.wsAdvice(root())) || [] };
  }

  // items: [{ repo, action: { type, ...params } } | { repo, finding: '<finding id>', params? }]. A finding id
  // uses that finding's own suggested fix, so a caller can go straight from a finding to its plan.
  async function plan({ items, onProgress } = {}) {
    if (!allowActions) return { ok: false, error: OFF };
    if (store.load().readOnly) return { ok: false, error: READ_ONLY };
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    if (!Array.isArray(items) || !items.length) return { ok: false, error: 'Pass items: [{ repo, action: { type, ... } } or { repo, finding }].' };
    if (via === 'mcp' && items.some((it) => it && (it.secretBackup !== undefined || SECRET_TYPES.has(it.action && it.action.type)))) return { ok: false, error: MCP_REFUSAL };
    // { all: true, finding | action, params? } with no repo: the same fix in every repo (bulk.js).
    const bulk = items.find((it) => it && it.all && !it.repo);
    if (bulk) return items.length > 1 ? { ok: false, error: 'Plan a fix for every repo on its own, without other items.' } : planAll(bulk);
    const resolved = [];
    const errors = [];
    const decisions = [];
    for (const it of items.slice(0, 200)) {
      // { agentFix }: a machine-level fix from gutcheck_agent_usage or the workspace advice.
      if (it && it.agentFix && typeof it.agentFix === 'object') {
        const p = agentsCtl().planFix(it.agentFix, [...known.values()].filter((r) => !r.error && r.source !== 'remote'));
        errors.push(p.ok ? { ok: true, token: 'a:' + p.token, repo: 'Agent setup', title: p.title, risk: p.risk || 'caution', commands: p.display, note: p.note } : { ok: false, repoName: 'Agent setup', error: p.error });
        continue;
      }
      if (it && it.secretBackup !== undefined) { // { secretBackup: [paths] }: the CLI's own backup preview
        const p = await secrets.plan(it.secretBackup);
        errors.push(p.ok ? { ok: true, token: p.token, repo: 'Secrets', title: p.title, risk: p.risk, commands: p.display.map((d) => d.text), note: [p.note, ...(p.warnings || [])].join(' ') } : { ok: false, repoName: 'Secrets', error: p.error });
        continue;
      }
      const x = resolve(it && it.repo);
      if (x.error) { errors.push({ ok: false, error: x.error }); continue; }
      // { repo, all: true, answers? }: every automatic fix in run order, plus the owner's answers to the
      // decisions (answers: { "<finding id>": { choice: n, values: { message: "..." } } }). Unanswered
      // decisions come back in `decisions` for the agent to ask the user.
      if (it.all) {
        const fa = FixAll.plan(x.repo);
        const given = it.answers && typeof it.answers === 'object' ? it.answers : {};
        const answers = fa.decisions.map((d) => {
          const a = given[d.id];
          const c = a && d.choices[a.choice];
          return c && c.action ? { action: { ...c.action, ...(a.values && typeof a.values === 'object' ? a.values : {}) }, sev: (x.repo.findings.find((f) => f.id === d.id) || {}).severity } : null;
        });
        for (const action of FixAll.order(x.repo, fa.actions, answers).actions) resolved.push({ dir: x.repo.path, action, all: true });
        const open = fa.decisions.filter((_, k) => !answers[k]);
        if (open.length) decisions.push({ repo: x.repo.name, decisions: open.map((d) => ({ finding: d.id, title: d.title, choices: d.choices.map((c, k) => ({ choice: k, label: c.label, fields: c.fields && c.fields.map((f) => f.name) })) })) });
        continue;
      }
      let action = it.action;
      if (!action && it.finding) {
        const f = (x.repo.findings || []).find((y) => y.id === it.finding);
        if (!f) { errors.push({ ok: false, repoName: x.repo.name, error: `No finding "${it.finding}" in ${x.repo.name}.` }); continue; }
        if (f.fix && SECRET_TYPES.has(f.fix.type)) { errors.push({ ok: false, repoName: x.repo.name, error: via === 'mcp' ? MCP_REFUSAL : 'Back up secret files with gutcheck secrets --backup.' }); continue; }
        if (!f.fix) { errors.push({ ok: false, repoName: x.repo.name, error: `Finding "${it.finding}" has no automatic fix. Follow its detail or the report's steps.` }); continue; }
        const { label, ...fix } = f.fix;
        action = { ...fix, ...(it.params && typeof it.params === 'object' ? it.params : {}), type: fix.type }; // params fill in what the fix needs (a commit message...)
      }
      resolved.push({ dir: x.repo.path, action });
    }
    const plans = resolved.length ? await service.planActions(resolved.map(({ dir, action }) => ({ dir, action }))) : [];
    // Fix all runs in order: once a step is refused (not just "nothing to do"), the later steps for that
    // repo are not offered, since a commit or push after a refused pull is not what was planned (F9).
    const stopped = new Set();
    plans.forEach((p, k) => {
      if (!resolved[k].all) return;
      if (stopped.has(resolved[k].dir)) plans[k] = { ok: false, repoName: p.repoName, error: `Not planned: an earlier fix for ${p.repoName || 'this repo'} was refused. Sort that out, then plan again.` };
      else if (!p.ok && !p.nothing) stopped.add(resolved[k].dir);
    });
    const pub = (p) => (p.ok ? { ok: true, token: p.token, repo: p.repoName, title: p.title, risk: p.risk, commands: p.display.map((d) => d.text), ...(p.display.some((d) => d.preview) ? { previews: p.display.filter((d) => d.preview).map((d) => d.preview) } : {}), warnings: p.warnings, undo: p.undo, note: p.note, confirmName: p.confirmName, ...(p.runsRepoCode ? { runsRepoCode: true } : {}) } : p);
    // Fix all never runs the repo's own hooks or drivers on its own: those plans come back in `held`,
    // without a token, so a caller cannot apply them from this answer. Planning the one action
    // explicitly ({ repo, action }) still returns a token, with the warning.
    const isHeld = (p, k) => resolved[k].all && p.ok && !FixAll.automatic(p);
    const shown = (p) => (dangerOff && p.ok && p.confirmName ? { ok: false, repo: p.repoName, title: p.title, risk: p.risk, commands: p.display.map((d) => d.text), error: DANGER_OFF } : pub(p));
    const held = plans.filter(isHeld).map((p) => { const { token, ...rest } = pub(p); return { ...rest, note: 'This runs the repo\'s own code: ask the user to run this in the GutCheck app or CLI.' }; });
    return { ok: true, plans: [...plans.filter((p, k) => !isHeld(p, k)).map(shown), ...errors], ...(held.length ? { held } : {}), ...(decisions.length ? { decisions } : {}) };
  }

  async function planAll(it) {
    const action = it.action && typeof it.action === 'object' ? it.action : null;
    if (SECRET_TYPES.has(action && action.type)) return { ok: false, error: via === 'mcp' ? MCP_REFUSAL : 'Back up secret files with gutcheck secrets --backup.' };
    const b = await service.planBulk({ finding: typeof it.finding === 'string' ? it.finding : null, action, params: it.params });
    if (!b.ok) return b;
    return { ok: true, bulk: { finding: b.finding, action: b.action, title: b.title, risk: b.risk }, plans: b.plans.map((p) => ({ ok: true, token: p.token, repo: p.repoName, title: p.title, risk: p.risk, commands: p.display.map((d) => d.text), warnings: p.warnings, undo: p.undo, note: p.note })), skipped: b.skipped };
  }

  // Only plans returned by plan() can run. Danger plans need confirm: { <token>: '<repo name>' }.
  async function apply({ tokens, confirm = {} } = {}) {
    if (!allowActions) return { ok: false, error: OFF };
    if (!Array.isArray(tokens) || !tokens.length) return { ok: false, error: 'Pass tokens from gutcheck_plan.' };
    const res = [];
    const failed = new Set(); // a failed plan stops the later ones for the same repo
    const startedAt = Date.now(); // plans fresh now stay valid for the whole batch
    for (const t of tokens) {
      if (typeof t === 'string' && t.startsWith('s:')) res.push({ title: 'Back up secret files', ...(await secrets.apply(t)), repoName: 'Secrets' });
      else if (typeof t === 'string' && t.startsWith('a:')) { const r = store.load().readOnly ? { ok: false, error: 'Read-only mode is on in the GutCheck app.' } : await agentsCtl().apply(t.slice(2)); res.push({ ...r, repoName: 'Agent setup' }); } else res.push(...(await service.applyActions([t], { confirm: dangerOff ? {} : confirm, failed, startedAt })));
    }
    return { ok: res.every((r) => r.ok), results: res.map((r) => ({ ok: r.ok, ...(r.skipped ? { skipped: true } : {}), repo: r.repoName, title: r.title, error: r.error, steps: (r.results || []).map((x) => ({ cmd: x.text, ok: x.ok, output: brief(x) })) })) };
  }

  // Findings that were not there at the previous scan of this workspace (stored ids only).
  async function fresh({ rescan = false, onProgress } = {}) {
    const s = rescan ? await scan({ root: root() || undefined, deep: ws.deep(), recordSeen: true, onProgress }) : await ensure({ onProgress });
    if (!s.ok) return s;
    const f = ws.lastFresh();
    return { ok: true, root: root(), compared: f != null, findings: f || [] };
  }

  // Ignore a finding with a reason (or stop ignoring it). Stored in GutCheck's data folder, logged.
  async function ignore({ repo, finding, reason, remove = false, allRepos = false, onProgress } = {}) {
    if (store.load().readOnly) return { ok: false, error: READ_ONLY }; // ignores change scores and the report
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    let key = '*';
    let r = null;
    if (!allRepos) { const x = resolve(repo); if (x.error) return { ok: false, error: x.error }; r = x.repo; key = repoKey(r); }
    // An agent may not hide errors or security findings: only the user can, in the app or the CLI.
    const scope = r ? [r] : [...known.values()].filter((x) => !x.error);
    const refused = !remove && via === 'mcp' && wildcardOk(String(finding || ''), MIN_PREFIX.user) && agentIgnoreRefusal(String(finding || ''), scope.flatMap((x) => [...(x.findings || []), ...(x.ignored || [])]));
    if (refused) return { ok: false, error: refused };
    const res = remove ? policy.removeIgnore(key, String(finding || '')) : policy.setIgnore(key, String(finding || ''), reason, via, r ? r.path : null);
    if (!res.ok) return res;
    appendAudit(auditFile, { ok: true, repo: r ? r.name : 'all repos', title: `${remove ? 'Stopped ignoring' : 'Ignored'} ${finding}${remove ? '' : `: ${res.reason}`}`, via: opts.via || 'cli' });
    if (r) await ws.refresh(r.path); else await ws.refreshAll(); // an ignore for every repo changes them all
    return { ...res, file: policy.ignoreFile };
  }

  async function ignored({ onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const inactive = inactiveIgnores(policy.load().ignores).map((x) => ({ repo: x.key === '*' ? 'every repo' : x.key, rule: x.id, reason: x.reason, why: x.why }));
    return { ok: true, file: policy.ignoreFile, findings: [...known.values()].flatMap((r) => (r.ignored || []).map((f) => ({ repo: r.name, ...ignoreView(f), rule: f.ignoreRule }))), inactive };
  }

  // Baseline drift: per rule, the repos that do not meet it. init writes a starting baseline.json.
  async function drift({ init = false, onProgress } = {}) {
    if (init && store.load().readOnly) return { ok: false, error: READ_ONLY };
    if (init) { const i = policy.initBaseline(); await ws.refreshAll(); return { ok: true, file: i.file, created: i.created }; }
    const b = policy.load().baseline;
    if (!b) return { ok: true, file: policy.baselineFile, baseline: null, note: via === 'mcp' ? `No baseline yet. The user can create one in the GutCheck app (Baseline) or with "gutcheck baseline init", then edit ${policy.baselineFile}.` : `No baseline yet. Run "gutcheck baseline init" to create ${policy.baselineFile}, then edit it.` };
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const results = [...known.values()];
    return { ok: true, file: policy.baselineFile, rules: driftReport(results, b), repos: results.filter((r) => r.drift).map((r) => ({ name: r.name, missing: r.drift.failed.map((f) => f.id), passed: r.drift.passed, checked: r.drift.checked })).sort((a, b2) => b2.missing.length - a.missing.length) };
  }

  // Opt-in agent usage check: reads transcript tool names; live (the caller's explicit consent) also
  // runs `claude mcp list`, which starts every configured MCP server once. Recorded in History.
  async function agentUsage({ live = false, onProgress } = {}) {
    const s = await ensure({ onProgress });
    if (!s.ok) return s;
    const { scanUsage } = require('./agent-usage');
    const bin = require('./agent-connect').claudeBin();
    const ro = live && !!store.load().readOnly; // Read-only mode turns the live check off, as in the app
    live = live && !ro;
    const r = await scanUsage({ repos: [...known.values()].filter((x) => !x.error && x.source !== 'remote').map((x) => ({ path: x.path, name: x.name })), live: live && !!bin, bin, runner: require('./exec').run });
    if (live && bin) appendAudit(auditFile, { ok: true, repo: 'Agent setup', title: `Started ${(r.servers || []).length} MCP servers to check them (claude mcp list)`, via: opts.via || 'cli' });
    return { ok: true, ...r, note: ro ? 'Read-only mode is on in the GutCheck app, so servers were not started.' : live && !bin ? 'Claude Code was not found, so servers were not checked.' : undefined };
  }

  // One repo on its own (uQportal's Git menu), so a plan needs no workspace scan.
  async function single(repoDir) {
    let abs;
    try { abs = fs.realpathSync(path.resolve(expandHome(String(repoDir || ''), os.homedir()))); } catch { return { ok: false, error: 'No such folder.' }; }
    const res = await ws.single(abs);
    return res ? { ok: !res.error, error: res.error ? String(res.error) : undefined, repo: res } : { ok: false, error: 'Interrupted by another scan.' };
  }

  const history = ({ limit = 50 } = {}) => ({ ok: true, entries: readAudit(auditFile, Math.max(1, Math.min(500, limit))) });

  return { scan, single, repos, findings, localOnly, repoDetail, remote, report, clutter, quality, tests, workspace, plan, apply, history, fresh, ignore, ignored, drift, agentUsage, secrets: secrets.list, secretsPlan: secrets.plan, secretsApply: secrets.apply, secretsVerify: secrets.verify, secretsSkip: secrets.skip, github, actions: () => ({ ok: true, actions: ACTION_CATALOG }), dataDir: dir, allowActions, allowDanger: !!opts.allowDanger };
}

module.exports = { createEngine, dataDir, ACTION_CATALOG, brief };
