// Report steps ("Copy for LLM") for the findings in security-rules.js and history-secrets.js. Commands
// read or change GitHub through gh; none of them prints a secret value.
const GH = 'https://docs.github.com/en/';
const REFS = {
  secretAlerts: GH + 'code-security/secret-scanning/managing-alerts-from-secret-scanning/resolving-alerts-from-secret-scanning',
  codeAlerts: GH + 'code-security/code-scanning/managing-code-scanning-alerts/assessing-code-scanning-alerts-for-your-repository',
  actionsSecrets: GH + 'actions/security-for-github-actions/security-guides/using-secrets-in-github-actions',
  deployKeys: GH + 'authentication/connecting-to-github-with-ssh/managing-deploy-keys',
  access: GH + 'account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-access-to-your-personal-repositories',
  immutable: GH + 'code-security/how-tos/secure-your-supply-chain/establish-provenance-and-integrity/prevent-release-changes',
  rules: GH + 'rest/repos/rules',
  codeowners: GH + 'rest/repos/repos#list-codeowners-errors',
  fork: GH + 'pull-requests/collaborating-with-pull-requests/working-with-forks/syncing-a-fork',
  history: GH + 'authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
};

function securityFix(id, r) {
  const slug = r.remote && !r.remote.unreachable ? `${r.remote.owner}/${r.remote.name}` : 'OWNER/REPO';
  const api = (p) => `repos/${slug}${p}`;
  const def = (r.remote && r.remote.defaultBranch) || 'main';
  if (id === 'secret-alerts-open') return { phase: 0, rank: -1, why: 'A leaked secret works for anyone who finds it until it is revoked.', ref: REFS.secretAlerts,
    cmds: [`gh api '${api('/secret-scanning/alerts?state=open&hide_secret=true')}' --jq '.[] | {number, secret_type_display_name, validity, html_url}'`, '# revoke and replace each secret at the service that issued it, update wherever it is used, then:', `gh api -X PATCH ${api('/secret-scanning/alerts/<number>')} -f state=resolved -f resolution=revoked`],
    note: 'Never print, copy or paste the secret itself; the owner revokes it at the provider. Ask before closing an alert.' };
  if (id === 'code-alerts-open') return { phase: 0, rank: 20, why: 'Code scanning found code patterns that are commonly exploitable.', ref: REFS.codeAlerts,
    cmds: [`gh api '${api('/code-scanning/alerts?state=open&per_page=100')}' --jq '.[] | {number, severity: .rule.security_severity_level, rule: .rule.description, path: .most_recent_instance.location.path}'`],
    note: 'Fix the critical and high ones first, each on a branch with a test. Dismiss one only with the owner\'s reason (false positive, used in tests, won\'t fix).' };
  if (id === 'actions-secret-unused') return { phase: 0, rank: 21, why: 'A secret nothing uses is still a credential that can leak.', ref: REFS.actionsSecrets,
    cmds: [`gh secret list -R ${slug}`, `# after the owner confirms it is unused: gh secret delete <NAME> -R ${slug}`], note: 'Ask first: a secret may be used by a workflow on another branch. Revoke it where it was issued too.' };
  if (id === 'actions-secret-missing') return { phase: 2, rank: 9, why: 'A step that reads an unset secret gets an empty string.', ref: REFS.actionsSecrets,
    cmds: [`gh secret list -R ${slug}`, `# the owner sets it: gh secret set <NAME> -R ${slug}`], note: 'Never set a secret value yourself; ask the owner. If the workflow no longer needs it, remove the reference instead.' };
  if (id === 'actions-secret-old') return { phase: 7, rank: 12, why: 'Long-lived tokens are the ones that leak.', ref: REFS.actionsSecrets,
    cmds: [`gh secret list -R ${slug}`], note: 'Ask the owner to rotate them, or replace a cloud or registry token with OIDC (trusted publishing) so no secret is stored.' };
  if (id === 'deploy-keys-unused' || id === 'deploy-key-write') return { phase: 0, rank: 22, why: 'A deploy key works for whoever holds its private half.', ref: REFS.deployKeys,
    cmds: [`gh repo deploy-key list -R ${slug}`, `# after the owner confirms: gh repo deploy-key delete <id> -R ${slug}`], note: 'Replace a key that pushes with a read-only one where it only needs to clone.' };
  if (id === 'repo-access' || id === 'invites-pending') return { phase: 7, rank: 13, why: 'Access nobody needs is access that can be misused.', ref: REFS.access,
    cmds: [`gh api ${api('/collaborators?affiliation=direct')} --jq '.[] | {login, role_name}'`, `gh api ${api('/invitations')} --jq '.[] | {id, login: .invitee.login, permissions}'`, `# remove someone: gh api -X DELETE ${api('/collaborators/<login>')}`, `# cancel an invitation: gh api -X DELETE ${api('/invitations/<id>')}`],
    note: 'Only the owner decides who keeps access; list it for them and ask.' };
  if (id === 'immutable-releases-off') return { phase: 7, rank: 2, why: 'A published release can otherwise have its files replaced or its tag moved.', ref: REFS.immutable,
    cmds: [`gh api ${api('/immutable-releases')}`, `gh api -X PUT ${api('/immutable-releases')}`], note: 'First check the release workflow publishes only after uploading every file (create as a draft, upload, publish).' };
  if (id === 'required-check-stale') return { phase: 2, rank: 8, why: 'A required check nothing reports keeps every pull request waiting.', ref: REFS.rules,
    cmds: [`gh api ${api(`/rules/branches/${def}`)} --jq '.[] | select(.type == "required_status_checks")'`, `gh api ${api(`/branches/${def}/protection/required_status_checks`)}`], note: 'Rename the required check to the job name CI reports now (Settings > Rules, or branch protection). Ask before removing a requirement.' };
  if (id === 'codeowners-errors') return { phase: 3, rank: 11, why: 'GitHub ignores CODEOWNERS lines it cannot read.', ref: REFS.codeowners,
    cmds: [`gh api ${api('/codeowners/errors')} --jq '.errors[] | {line, kind, message}'`], note: 'Fix each line (unknown user or team, bad pattern) in a pull request.' };
  if (id === 'fork-behind') return { phase: 7, rank: 7, why: 'The fork is missing upstream changes.', ref: REFS.fork,
    cmds: [`gh repo sync ${slug} -b ${def}`, 'git pull --ff-only   # then update this checkout'], note: 'If the fork has its own commits and they conflict, sync refuses; merge upstream locally instead.' };
  if (id === 'history-secrets') return { phase: 0, rank: -1, why: 'A secret in any commit can be read by anyone with a clone.', ref: REFS.history,
    cmds: ['gitleaks git --redact -v .   # or trufflehog git file://. --no-verification; shows where each one is'], note: 'Revoke and replace every secret first; that is the fix. Rewriting history (git filter-repo) is optional, breaks every clone and fork, and is only for the owner to decide. Never print the values.' };
  return null;
}

module.exports = { securityFix, REFS };
