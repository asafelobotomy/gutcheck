// issue-handoff: open (or update) one GitHub issue with the findings GutCheck cannot fix by itself,
// written so a person or a coding agent can work from it (issue-handoff.js builds it). Only GitHub
// API steps, so it also runs on repos that are not cloned here. agent=copilot assigns the issue to
// Copilot's coding agent; agent=claude asks @claude (the Claude GitHub app) in the issue.
const os = require('node:os');
const { pickSteps, handoffBody, MARKER, AGENTS } = require('./issue-handoff');
const { version } = require('../package.json');

const COPILOT = 'copilot-swe-agent[bot]';
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

module.exports = ({ fail, nothing, gh, needRemote, defaultBranch, readGh }) => ({
  'issue-handoff': {
    async plan(r, p = {}, ctx) {
      const slug = needRemote(r);
      const agent = p.agent == null ? 'none' : p.agent;
      if (!AGENTS.includes(agent)) fail('Choose agent "none", "claude" or "copilot".');
      const { steps, left } = pickSteps(r);
      if (!steps.length) nothing(`Nothing to hand off: GutCheck can fix ${left.fixable ? 'every finding here itself' : 'or has no finding for'} this repo's GitHub side.${left.sensitive ? ` ${left.sensitive} security finding${left.sensitive === 1 ? ' is' : 's are'} left out because the repo is public.` : ''}`);

      // The issue this handoff opened last time, if it is still open: it is edited, not duplicated.
      const me = await readGh(ctx, ['api', 'user', '--jq', '.login']);
      const login = me.ok ? me.stdout.trim() : '';
      if (!LOGIN.test(login)) fail('Could not read your GitHub login. Check `gh auth status`, then plan again.');
      const found = await readGh(ctx, ['api', `repos/${slug}/issues?state=open&creator=${login}&per_page=100`, '--jq', `[.[] | select(.pull_request == null and ((.body // "") | contains("${MARKER}"))) | .number] | first`]);
      if (!found.ok) fail('Could not read this repository\'s open issues. Check that Issues are turned on, then plan again.');
      const existing = /^\d+$/.test(found.stdout.trim()) ? Number(found.stdout.trim()) : null;

      const { title, body } = handoffBody(r, steps, { agent, version, home: os.homedir() });
      const json = { title, body };
      if (agent === 'copilot') {
        json.assignees = [COPILOT];
        json.agent_assignment = { target_repo: slug, base_branch: defaultBranch(r) || undefined };
      }
      const step = existing
        ? gh(['api', '-X', 'PATCH', `repos/${slug}/issues/${existing}`, '--input', '-'], r.path, JSON.stringify(json))
        : gh(['api', '-X', 'POST', `repos/${slug}/issues`, '--input', '-'], r.path, JSON.stringify(json));
      step.preview = body;

      const warnings = [];
      if (left.sensitive) warnings.push(`${left.sensitive} security finding${left.sensitive === 1 ? ' is' : 's are'} left out: this repo is public, so the issue would disclose ${left.sensitive === 1 ? 'it' : 'them'}. Fix ${left.sensitive === 1 ? 'it' : 'them'} from the report instead.`);
      if (r.remote && r.remote.isPublic) warnings.push('This repo is public: anyone can read the issue.');
      if (agent === 'copilot') warnings.push('Copilot starts work as soon as the issue is assigned, and opens a draft pull request. It needs a Copilot plan with the coding agent turned on for this repo.');
      if (agent === 'claude') warnings.push('@claude only answers where the Claude GitHub app and its workflow are installed on this repo.');
      const skipped = [left.fixable && `${left.fixable} GutCheck can fix itself (Fix all)`, left.local && `${left.local} about this machine, not the repo`].filter(Boolean);

      return {
        risk: 'caution',
        title: existing ? `Update handoff issue #${existing} (${steps.length} step${steps.length === 1 ? '' : 's'})` : `Open a handoff issue with ${steps.length} step${steps.length === 1 ? '' : 's'}`,
        steps: [step],
        warnings,
        note: skipped.length ? `Left out: ${skipped.join('; ')}.` : null,
        undo: existing ? null : `gh issue close <number> -R ${slug}`,
      };
    },
  },
});
