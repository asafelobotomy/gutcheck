// Findings from the reads in github-security.js: open secret and code scanning alerts, unused, missing
// and old Actions secrets, deploy keys and people with access, immutable releases, required checks that
// nothing reports any more, CODEOWNERS errors and forks behind their upstream. Pure functions over a
// scan snapshot. Only names, counts, kinds and dates appear; never a secret value. Sources: docs/sources.md.

const { compareSecrets } = require('./workflow-secrets');
const { plural, list, DAY } = require('./util');

const KEY_UNUSED_DAYS = 365;
const INVITE_OLD_DAYS = 7; // GitHub lets an invitation expire after seven days
const FORK_BEHIND_MIN = 1;
const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'warning', 'note', 'error', 'unknown'];

const ago = (iso, now) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : null);
const counts = (items, key) => {
  const m = new Map();
  for (const x of items) m.set(x[key], (m.get(x[key]) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

function alertFindings(sec, add) {
  const sa = sec.secretAlerts;
  if (Array.isArray(sa) && sa.length) {
    const kinds = counts(sa, 'kind').map(([k, n]) => (n > 1 ? `${k} (${n})` : k));
    const active = sa.filter((a) => a.validity === 'active').length;
    const bypassed = sa.filter((a) => a.bypassed).length;
    add('secret-alerts-open', 'Security features', 'error', `${plural(sa.length, 'leaked secret')} found by GitHub secret scanning`,
      `${list(kinds, 6)}.${active ? ` GitHub checked ${active} and ${active === 1 ? 'it still works' : 'they still work'}.` : ''}${bypassed ? ` ${bypassed} got past push protection.` : ''} Anyone who can read the repo or its history can use ${sa.length === 1 ? 'it' : 'them'}: revoke and replace each at its provider, then close the alert as revoked.`);
  }
  const ca = sec.codeAlerts;
  if (Array.isArray(ca) && ca.length) {
    const bySev = counts(ca, 'severity').sort((a, b) => SEV_ORDER.indexOf(a[0]) - SEV_ORDER.indexOf(b[0]));
    const serious = ca.filter((a) => a.severity === 'critical' || a.severity === 'high' || a.severity === 'error').length;
    const rules = counts(ca, 'rule').slice(0, 3).map(([r, n]) => `${r} (${n})`);
    add('code-alerts-open', 'Security features', serious ? 'warn' : 'info', `${plural(ca.length, 'open code scanning alert')}`,
      `${bySev.map(([s, n]) => `${n} ${s}`).join(', ')}. Most common: ${rules.join('; ')}.`);
  }
}

function secretFindings(sec, add, now) {
  const wf = sec.workflowSecrets;
  const have = sec.secretNames;
  if (!wf || !have) return;
  const c = compareSecrets(wf, have, now);
  if (c.unused.length) add('actions-secret-unused', 'Actions security', 'info', `${plural(c.unused.length, 'Actions secret')} no workflow uses`,
    `${list(c.unused.map((s) => s.name), 8)}. A secret nothing needs is still a credential someone can leak; delete it here and revoke it where it was issued.`);
  if (c.missing.length) add('actions-secret-missing', 'Actions security', 'info', `Workflows use ${plural(c.missing.length, 'secret')} that ${c.missing.length === 1 ? 'is' : 'are'} not set`,
    `${list(c.missing, 8)}: not a repository, organisation, environment or Dependabot secret. The step gets an empty value, which can fail quietly or skip a check.`);
  if (c.old.length) add('actions-secret-old', 'Actions security', 'info', `${plural(c.old.length, 'Actions secret')} not changed for over a year`,
    `${list(c.old.map((s) => `${s.name} (${ago(s.updatedAt, now)} days)`), 6)}. Rotate long-lived tokens, or move to OIDC so there is no stored secret at all.`);
}

function accessFindings(sec, add, now) {
  const a = sec.access;
  if (!a) return;
  if (Array.isArray(a.keys)) {
    const unused = a.keys.filter((k) => k.enabled && (!k.lastUsed || ago(k.lastUsed, now) > KEY_UNUSED_DAYS) && ago(k.createdAt, now) > 30);
    const write = a.keys.filter((k) => k.enabled && !k.readOnly);
    if (unused.length) add('deploy-keys-unused', 'Access', unused.some((k) => !k.readOnly) ? 'warn' : 'info', `${plural(unused.length, 'deploy key')} not used for a year`,
      `${list(unused.map((k) => `"${k.title}" (${k.readOnly ? 'read-only' : 'can push'}, ${k.lastUsed ? `last used ${ago(k.lastUsed, now)} days ago` : 'never used'})`), 5)}. Whoever holds the private key can still ${unused.some((k) => !k.readOnly) ? 'push to' : 'clone'} this repo.`);
    const used = write.filter((k) => !unused.includes(k));
    if (used.length) add('deploy-key-write', 'Access', 'info', `${plural(used.length, 'deploy key')} can push`,
      `${list(used.map((k) => `"${k.title}"`), 5)}. A deploy key that only clones should be read-only; one that pushes bypasses your own account's 2FA.`);
  }
  if (Array.isArray(a.people)) {
    const strong = a.people.filter((p) => ['admin', 'maintain', 'write'].includes(p.role));
    if (strong.length) add('repo-access', 'Access', 'info', `${plural(strong.length, 'other person', 'other people')} can push or change settings`,
      `${list(strong.map((p) => `${p.login} (${p.role})`), 8)}. Check each still needs it; read or triage is enough to review.`);
  }
  if (Array.isArray(a.invites)) {
    const old = a.invites.filter((i) => ago(i.createdAt, now) >= INVITE_OLD_DAYS);
    if (old.length) add('invites-pending', 'Access', 'info', `${plural(old.length, 'invitation')} never accepted`,
      `${list(old.map((i) => `${i.login} (${i.role || 'unknown role'}, ${ago(i.createdAt, now)} days)`), 6)}. Whoever accepts later gets that access; cancel the ones no longer wanted.`);
  }
}

function settingFindings(s, sec, add) {
  const r = s.remote;
  if (sec.immutable && sec.immutable.enabled === false && r.latestRelease)
    add('immutable-releases-off', 'Security features', r.isPublic ? 'warn' : 'info', 'Releases can be changed after they are published',
      `${r.latestRelease} and every other release can have its files swapped or its tag moved later. Immutable releases lock both once a release is published, and GitHub adds a signed attestation.`,
      { type: 'release-immutable', label: 'Turn on immutable releases…' });
  const required = [...new Set([...(r.requiredChecks || []), ...(sec.rulesetChecks || [])])];
  const seen = new Set(r.seenChecks || []);
  if (required.length && seen.size) {
    const stale = required.filter((c) => !seen.has(c));
    if (stale.length) add('required-check-stale', 'Repo', 'warn', `${plural(stale.length, 'required check')} nothing reports any more`,
      `${list(stale.map((c) => `"${c}"`), 5)} ${stale.length === 1 ? 'is' : 'are'} required on ${r.defaultBranch}, but no recent run on that branch or an open pull request has ${stale.length === 1 ? 'that name' : 'those names'}. A renamed or removed job leaves pull requests waiting forever.`);
  }
  if (Array.isArray(sec.codeownersErrors) && sec.codeownersErrors.length) {
    const e = sec.codeownersErrors;
    add('codeowners-errors', 'Project setup', 'warn', `CODEOWNERS has ${plural(e.length, 'error')}`,
      `${list(e.map((x) => `line ${x.line}: ${x.kind}${x.path ? ` (${x.path})` : ''}`), 5)}. GitHub skips those lines, so the files they cover get no automatic reviewer.`);
  }
  const f = sec.fork;
  if (f && f.behind >= FORK_BEHIND_MIN && r.parent)
    add('fork-behind', 'Repo', 'info', `Fork is ${plural(f.behind, 'commit')} behind ${r.parent.slug}`,
      `${r.defaultBranch} lacks ${plural(f.behind, 'commit')} from ${r.parent.slug}'s ${r.parent.branch}${f.ahead ? `, and has ${plural(f.ahead, 'commit')} of its own` : ''}. Branches made from it start out of date, and upstream fixes are missing.`,
      { type: 'fork-sync', label: 'Sync with upstream…' });
}

function checkSecurityExtra(s, now = Date.now()) {
  const r = s.remote;
  const sec = s.sec;
  if (!r || r.unreachable || r.archived || !sec) return [];
  const out = [];
  const add = (id, category, severity, title, detail, fix) => out.push({ id, category, severity, title, detail, ...(fix ? { fix } : {}) });
  alertFindings(sec, add);
  secretFindings(sec, add, now);
  accessFindings(sec, add, now);
  settingFindings(s, sec, add);
  return out;
}

module.exports = { checkSecurityExtra, KEY_UNUSED_DAYS };
