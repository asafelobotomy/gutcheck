// GitHub reads behind the security and access checks in security-rules.js, made per repo and only when
// they can matter: open secret and code scanning alerts, Actions secret names, deploy keys, people with
// access, pending invitations, immutable releases, required checks from rulesets, CODEOWNERS errors and
// how far a fork is behind its upstream. Every read is GET; a failed one (403/404, no plan, rate limit)
// gives null, which means "unknown", never "none". Secret values are never asked for (hide_secret=true)
// and only names, counts, kinds and dates are kept. Sources are in docs/sources.md.

const os = require('node:os');
const { json } = require('./exec');
const github = require('./github');
const { workflowSecrets } = require('./workflow-secrets');
const { COMMAND_TIMEOUT_MS } = require('./util');

const TTL_MS = 2 * 60 * 1000;
const MIN_CORE = 100;
const MAX_ITEMS = 300;
const MAX_ENVS = 5;
const TEXT_MAX = 80;

const cache = new Map();
const low = () => { const c = github.getRate().core; return !!c && c.remaining < MIN_CORE; };
const enc = (s) => encodeURIComponent(String(s));
const text = (s, n = TEXT_MAX) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, n);
const date = (s) => (typeof s === 'string' && !Number.isNaN(Date.parse(s)) ? s : null);

// One GET (paged with --slurp when `paged`). gh runs in the home folder, as every other gh call does: never
// in the repo (gh would run plain git there) and never in the shared temp folder, where anyone can leave a .git.
async function get(p, { paged = false, jq = null } = {}) {
  const args = ['api', ...(paged ? ['--paginate', '--slurp'] : []), ...(jq ? ['--jq', jq] : []), p];
  const r = await json('gh', args, { cwd: os.homedir(), timeout: COMMAND_TIMEOUT_MS });
  github.noteCall('core', paged ? 2 : 1);
  if (!r.ok) return undefined;
  return paged && Array.isArray(r.data) ? r.data.flatMap((page) => (Array.isArray(page) ? page : (page && (page.secrets || page.environments)) || [])) : r.data;
}

async function cached(kind, key, force, fn) {
  const k = `${kind}:${key}`;
  const hit = cache.get(k);
  if (!force && hit && Date.now() - hit.at < TTL_MS) return hit.val;
  if (low()) return null;
  const val = await fn();
  cache.set(k, { at: Date.now(), val });
  return val;
}

// Open secret scanning alerts: number, kind and dates only (the API is asked to leave the secret out).
const fetchSecretAlerts = (key, force) => cached('secret', key, force, async () => {
  const d = await get(`repos/${key}/secret-scanning/alerts?state=open&hide_secret=true&per_page=100`, { paged: true });
  if (!Array.isArray(d)) return null;
  return d.slice(0, MAX_ITEMS).map((a) => ({ number: Number(a.number), kind: text(a.secret_type_display_name || a.secret_type), validity: text(a.validity, 12) || null, createdAt: date(a.created_at), bypassed: a.push_protection_bypassed === true }));
});

// Open code scanning alerts: severity, rule and file.
const fetchCodeAlerts = (key, force) => cached('code', key, force, async () => {
  const d = await get(`repos/${key}/code-scanning/alerts?state=open&per_page=100`, { paged: true });
  if (!Array.isArray(d)) return null;
  return d.slice(0, MAX_ITEMS).map((a) => {
    const rule = a.rule || {};
    const loc = (a.most_recent_instance && a.most_recent_instance.location) || {};
    return { number: Number(a.number), severity: text(rule.security_severity_level || rule.severity, 12).toLowerCase() || 'unknown', rule: text(rule.description || rule.name || rule.id), tool: text(a.tool && a.tool.name, 40), path: text(loc.path, 200) || null };
  });
});

// Actions secret names for the repo, plus the organisation, environment and Dependabot secrets a workflow
// could also be reading. Environments come from the workflow files (at most MAX_ENVS). A repo owned by a
// person has no organisation, and GitHub answers 422 to that read, so there the list is empty, not unknown.
const fetchSecretNames = (key, envs, force, ownerIsUser = false) => cached('names', `${key}:${envs.join(',')}`, force, async () => {
  const names = (d) => (Array.isArray(d) ? d.map((s) => text(s.name, 200)) : null);
  const [repo, org, dependabot] = await Promise.all([
    get(`repos/${key}/actions/secrets?per_page=100`, { paged: true }),
    ownerIsUser ? [] : get(`repos/${key}/actions/organization-secrets?per_page=100`, { paged: true }),
    get(`repos/${key}/dependabot/secrets?per_page=100`, { paged: true }),
  ]);
  let env = [];
  for (const e of envs.slice(0, MAX_ENVS)) {
    const d = await get(`repos/${key}/environments/${enc(e)}/secrets?per_page=100`, { paged: true });
    if (!Array.isArray(d)) { env = null; break; }
    env.push(...names(d));
  }
  if (envs.length > MAX_ENVS) env = null;
  return { repo: Array.isArray(repo) ? repo.map((s) => ({ name: text(s.name, 200), updatedAt: date(s.updated_at) })) : null, org: names(org), dependabot: names(dependabot), env };
});

// Deploy keys, people with direct access other than the owner, and pending invitations.
const fetchAccess = (key, owner, force) => cached('access', key, force, async () => {
  const [keys, people, invites] = await Promise.all([
    get(`repos/${key}/keys?per_page=100`, { paged: true }),
    get(`repos/${key}/collaborators?affiliation=direct&per_page=100`, { paged: true }),
    get(`repos/${key}/invitations?per_page=100`, { paged: true }),
  ]);
  return {
    keys: Array.isArray(keys) ? keys.slice(0, MAX_ITEMS).map((k) => ({ id: Number(k.id), title: text(k.title), readOnly: k.read_only !== false, createdAt: date(k.created_at), lastUsed: date(k.last_used), enabled: k.enabled !== false })) : null,
    people: Array.isArray(people) ? people.filter((p) => p && p.login && String(p.login).toLowerCase() !== String(owner).toLowerCase()).slice(0, MAX_ITEMS).map((p) => ({ login: text(p.login, 40), role: text(p.role_name, 20) || null })) : null,
    invites: Array.isArray(invites) ? invites.slice(0, MAX_ITEMS).map((i) => ({ login: text(i.invitee && i.invitee.login, 40) || '(email invite)', role: text(i.permissions, 20) || null, createdAt: date(i.created_at) })) : null,
  };
});

const fetchImmutable = (key, force) => cached('immutable', key, force, async () => {
  const d = await get(`repos/${key}/immutable-releases`);
  return d && typeof d.enabled === 'boolean' ? { enabled: d.enabled, enforcedByOwner: d.enforced_by_owner === true } : null;
});

// Check names the default branch's active rulesets require (readers can see these).
const fetchRulesetChecks = (key, branch, force) => cached('rules', `${key}:${branch}`, force, async () => {
  const d = await get(`repos/${key}/rules/branches/${enc(branch)}?per_page=100`);
  if (!Array.isArray(d)) return null;
  return [...new Set(d.filter((r) => r && r.type === 'required_status_checks').flatMap((r) => ((r.parameters && r.parameters.required_status_checks) || []).map((c) => text(c.context, 200))).filter(Boolean))];
});

const fetchCodeownersErrors = (key, force) => cached('codeowners', key, force, async () => {
  const d = await get(`repos/${key}/codeowners/errors`);
  if (!d || !Array.isArray(d.errors)) return null;
  return d.errors.slice(0, 50).map((e) => ({ line: Number(e.line) || null, kind: text(e.kind, 60), path: text(e.path, 80) }));
});

// How the fork's default branch compares with its upstream's: behind = upstream commits it lacks,
// ahead = its own commits. Only the two counts are read (--jq), never the commit list.
const fetchForkCompare = (key, branch, parent, force) => cached('fork', `${key}:${branch}`, force, async () => {
  const [po, pn] = parent.slug.split('/');
  const d = await get(`repos/${key}/compare/${enc(branch)}...${enc(po)}:${enc(pn)}:${enc(parent.branch)}`, { jq: '{ahead_by, behind_by}' });
  return d && Number.isInteger(d.ahead_by) && Number.isInteger(d.behind_by) ? { behind: d.ahead_by, ahead: d.behind_by } : null;
});

// Fills remote.sec for one repo. local: collectLocal's result (its dir is the folder to read files in).
async function enrichSecurity(ref, remote, local, opts = {}) {
  const r = remote.remote;
  if (!r || r.unreachable || r.archived) return;
  const key = `${ref.owner}/${ref.name}`;
  const force = !!opts.force;
  const admin = r.viewerPermission === 'ADMIN';
  const sec = {};
  const s = remote.security || {};
  if (admin && s.secretScanning === 'enabled') sec.secretAlerts = await fetchSecretAlerts(key, force);
  const codeOn = s.codeScanning === 'configured' || !!(local.hygiene && local.hygiene.workflows && local.hygiene.workflows.codeql);
  if (admin && codeOn) sec.codeAlerts = await fetchCodeAlerts(key, force);
  if (admin && local.hasWorkflows) {
    const wf = workflowSecrets(local.dir);
    if (wf) { sec.workflowSecrets = wf; sec.secretNames = await fetchSecretNames(key, wf.environments, force, r.ownerIsUser); }
  }
  if (admin) sec.access = await fetchAccess(key, ref.owner, force);
  if (admin && r.latestRelease) sec.immutable = await fetchImmutable(key, force);
  if (r.defaultBranch && r.ruleset) sec.rulesetChecks = await fetchRulesetChecks(key, r.defaultBranch, force);
  if (local.hygiene && local.hygiene.project && local.hygiene.project.codeowners) sec.codeownersErrors = await fetchCodeownersErrors(key, force);
  if (r.isFork && r.parent && r.parent.branch && r.defaultBranch && ['ADMIN', 'MAINTAIN', 'WRITE'].includes(r.viewerPermission)) sec.fork = await fetchForkCompare(key, r.defaultBranch, r.parent, force);
  remote.sec = sec;
}

module.exports = { enrichSecurity, fetchSecretAlerts, fetchCodeAlerts, fetchSecretNames, fetchAccess, fetchImmutable, fetchRulesetChecks, fetchCodeownersErrors, fetchForkCompare };
