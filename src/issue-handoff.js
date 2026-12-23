// The handoff issue: the findings GutCheck cannot fix by itself, written up as one GitHub issue per
// repo that a person or a coding agent can work from. Pure: no I/O. issue-handoff (actions-issue.js)
// opens or updates the issue.
//
// What goes in: findings with no GutCheck fix, and (for a repo that is not cloned here) findings
// whose fix changes files. What stays out: this machine's own state (local branches, stashes,
// clutter, agent config, installed dependencies), and on a public repo the security findings an
// attacker could use, since an issue there would disclose them.

const { stepsFor, renderSteps } = require('./report');
const { agentBrief } = require('./agent-brief');
const { API_ACTIONS } = require('./renderer/fix-all');

// Hidden in the body so the next run finds and edits the same issue instead of opening another.
const MARKER = '<!-- gutcheck-handoff -->';
const TITLE = 'GutCheck: findings to fix';
const MAX_BODY = 60000; // GitHub's limit is 65,536 characters
const AGENTS = ['none', 'claude', 'copilot'];

// About this machine, not the repository: an issue cannot fix them and should not describe them.
const LOCAL_PREFIX = ['git-', 'ws-', 'agent-', 'clutter-', 'q-', 't-', 'split-'];
const LOCAL_ID = new Set(['remote-credentials', 'remote-http', 'deps-not-installed', 'no-remote', 'archived', 'inactive', 'ci-unavailable', 'nested-repo', 'test-temp-buildup', 'scratch-buildup', 'baseline-drift', 'rescue-bundle']);
const isLocal = (id) => LOCAL_ID.has(id) || LOCAL_PREFIX.some((p) => id.startsWith(p));
// Findings an attacker could use today (a workflow they can inject into or trigger with secrets, a
// committed secret). Hardening advice (pins, permissions blocks, timeouts) is fine to publish: the
// workflow files already show it.
const EXPLOITABLE = /^(?:wf-injection|wf-pr-target|wf-env-write|wf-bot-actor|wf-insecure-commands|wf-self-hosted)|secret|credential|^env-|token/;
// What GitHub itself shows only to people with access: open alerts, deploy keys and who can push.
const PRIVATE_ID = new Set(['alerts', 'code-alerts-open', 'deploy-keys-unused', 'deploy-key-write', 'repo-access', 'invites-pending']);
const isSensitive = (id) => EXPLOITABLE.test(id) || PRIVATE_ID.has(id);

// Findings whose text other people wrote (a pull request's title, a workflow's name, a run's commit
// subject). Anyone who can open a PR picks those words and a coding agent reads the issue, so their
// detail is dropped and their title loses its markup. In every step an "@name" (a branch can be
// called that too) is written "(at)name", so nothing but GutCheck's own last line mentions anyone.
const THIRD_PARTY = /^(?:pr-|ci-failed-)/;
const noMention = (v) => (typeof v === 'string' ? v.replace(/(^|[^\w])@(?=[\w-])/g, '$1(at)') : v);
function tame(s) {
  const o = { ...s, title: noMention(s.title), detail: noMention(s.detail), why: noMention(s.why), note: noMention(s.note) };
  return THIRD_PARTY.test(s.id) ? { ...o, detail: '', title: String(o.title || '').replace(/[`<>[\]]/g, '') } : o;
}

const canFixHere = (f, remote) => !!(f.fix && f.fix.type) && (!remote || API_ACTIONS.has(f.fix.type));

// r: a scan result. -> { steps (report steps), left: { local, fixable, sensitive } (counts) }
function pickSteps(r) {
  const remote = r.source === 'remote';
  const isPublic = !!(r.remote && r.remote.isPublic);
  const left = { local: 0, fixable: 0, sensitive: 0 };
  const kept = [];
  for (const f of r.findings || []) {
    if (isLocal(f.id)) { left.local++; continue; }
    if (canFixHere(f, remote)) { left.fixable++; continue; }
    kept.push(f);
  }
  const steps = stepsFor({ ...r, findings: kept }, null, null, null, null)
    .filter((s) => s.id && kept.some((f) => f.id === s.id)) // not the closing "push" step
    .filter((s) => {
      if (isPublic && isSensitive(s.id)) { left.sensitive++; return false; }
      return true;
    })
    .map(tame);
  return { steps, left };
}

// Local folders must not reach GitHub: the repo's own path becomes ".", the home folder "~".
function scrub(text, r, home) {
  let s = text;
  if (r.path && !String(r.path).startsWith('remote:')) s = s.split(r.path).join('.');
  if (home && home.length > 1) s = s.split(home).join('~');
  return s;
}

// -> { title, body } for the issue. opts: { agent: 'none'|'claude'|'copilot', version, home, now }
function handoffBody(r, steps, opts = {}) {
  const agent = opts.agent || 'none';
  const when = (opts.now || new Date()).toISOString().slice(0, 10);
  const intro = [
    MARKER,
    `GutCheck found ${steps.length === 1 ? '1 thing' : `${steps.length} things`} in this repository that it cannot fix by itself. Each step below says why it matters, how to fix it and where the advice comes from.`,
    '',
    'Fix them in one draft pull request, or one per step if that is easier to review, and link this issue from it.',
    '',
  ];
  // The coding-agent brief's ground rules, less the one about sibling repos (there are none on GitHub).
  const rules = agentBrief(r.name).split('\n').filter((l) => l.startsWith('- ') && !/siblings/.test(l));
  const brief = ['Ground rules for whoever picks this up, person or coding agent:', '', ...rules, ''].join('\n');
  let plan = renderSteps(steps, 1);
  const tail = [
    '---',
    `Written by GutCheck${opts.version ? ` ${opts.version}` : ''} from the scan of ${when}. Run it again after a rescan and this issue is updated in place. Close it once every step is done or no longer applies.`,
    ...(agent === 'claude' ? ['', '@claude please fix the steps above in one draft pull request, following the ground rules, and link this issue from it.'] : []),
  ];
  const room = MAX_BODY - intro.join('\n').length - brief.length - tail.join('\n').length - 200;
  if (plan.length > room) plan = `${plan.slice(0, room).replace(/\n[^\n]*$/, '')}\n\n_The list was cut to fit an issue. Fix these first, then rescan and run the handoff again for the rest._\n`;
  const body = scrub([...intro, brief, '## Steps', '', plan, ...tail].join('\n'), r, opts.home);
  return { title: TITLE, body };
}

module.exports = { pickSteps, handoffBody, MARKER, TITLE, AGENTS, isLocal };
