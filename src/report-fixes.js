// Fix steps for the hygiene findings (checks-hygiene.js and the updated settings/file checks).
// Every step names its source in `ref`, so the person or LLM can check the advice before acting.
// Phases are the report's PHASES indexes: 0 protect secrets and access, 1 save work, 2 CI/PRs,
// 3 project files, 4 dependencies, 5 branches, 6 clutter, 7 settings and housekeeping.

const { sq } = require('./util');
const { historyVerdict, SAFE_EXT } = require('./history');
const { unsafeName } = require('./text-safe');

// Names from git or the filesystem with invisible characters are left out of commands, never altered.
const ok = (n) => !unsafeName(n);
const urlOr = (u) => (u && ok(u) ? u : 'https://github.com/OWNER/REPO.git');

const GH = 'https://docs.github.com/en/';
const REFS = {
  injection: GH + 'actions/reference/security/secure-use#good-practices-for-mitigating-script-injection-attacks',
  prTarget: GH + 'actions/reference/security/secure-use#mitigating-the-risks-of-untrusted-code-checkout',
  pinning: GH + 'actions/reference/security/secure-use#using-third-party-actions',
  permissions: 'https://github.com/ossf/scorecard/blob/main/docs/checks.md#token-permissions',
  selfHosted: GH + 'actions/reference/security/secure-use#hardening-for-self-hosted-runners',
  dependabot: GH + 'code-security/dependabot/working-with-dependabot/dependabot-options-reference',
  largeFiles: GH + 'repositories/working-with-files/managing-large-files/about-large-files-on-github',
  sensitive: GH + 'authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
  stash: 'https://git-scm.com/docs/git-stash',
  worktree: 'https://git-scm.com/docs/git-worktree',
  branch: 'https://git-scm.com/docs/git-branch',
  gc: 'https://git-scm.com/docs/git-gc',
  maintenance: 'https://git-scm.com/docs/git-maintenance',
  submodule: 'https://git-scm.com/docs/git-submodule',
  lineEndings: GH + 'get-started/git-basics/configuring-git-to-handle-line-endings',
  editorconfig: 'https://editorconfig.org/',
  changelog: 'https://keepachangelog.com/en/1.1.0/',
  readme: 'https://github.com/RichardLitt/standard-readme/blob/main/spec.md',
  engines: 'https://docs.npmjs.com/cli/v10/configuring-npm/package-json#engines',
  codeowners: GH + 'repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners',
  issueTemplates: GH + 'communities/using-templates-to-encourage-useful-issues-and-pull-requests/configuring-issue-templates-for-your-repository',
  topics: GH + 'repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics',
  security: GH + 'code-security/getting-started/adding-a-security-policy-to-your-repository',
  secretScanning: GH + 'code-security/secret-scanning/introduction/about-secret-scanning',
  pushProtection: GH + 'code-security/secret-scanning/introduction/about-push-protection',
  codeScanning: GH + 'code-security/code-scanning/enabling-code-scanning/configuring-default-setup-for-code-scanning',
  pvr: GH + 'code-security/security-advisories/working-with-repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository',
  securityUpdates: GH + 'code-security/dependabot/dependabot-security-updates/about-dependabot-security-updates',
  autoDelete: GH + 'repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-the-automatic-deletion-of-branches',
  rulesets: GH + 'repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets',
  license: GH + 'repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository',
  healthFiles: GH + 'communities/setting-up-your-project-for-healthy-contributions/creating-a-default-community-health-file',
};

// The findings GutCheck can fix as a draft pull request (actions-edit.js): offered after the manual steps.
const viaPr = (r, id) => ` Or let GutCheck do it: \`gutcheck fix ${r && r.name && ok(r.name) ? sq(r.name) : '<repo>'} ${id}\` previews a draft pull request with the exact diff (line edits only, comments kept), and runs it with --yes.`;

function hygieneFix(id, r) {
  const slug = r.remote && !r.remote.unreachable ? `${r.remote.owner}/${r.remote.name}` : null;
  const api = (p) => (slug ? sq(`repos/${slug}${p}`) : `repos/OWNER/REPO${p}`);
  const h = r.hygiene || {};
  const steps = {
    'remote-credentials': { phase: 0, rank: 3, why: 'A token in .git/config is readable by anything that can read the repo folder.', cmds: ['git remote get-url origin   # shows the token: do NOT paste the output anywhere', `git remote set-url origin ${sq(urlOr(r.originUrl))}`, 'gh auth setup-git   # let gh supply credentials instead'], note: 'Revoke the token at its provider first (GitHub: Settings > Developer settings). Never print or copy the old URL.', ref: REFS.sensitive },
    'wf-injection': { phase: 0, rank: 4, why: 'Untrusted text (PR titles, branch names, issue bodies) is expanded inside a shell script, so an attacker can run commands with the workflow\'s token and secrets.', cmds: [], note: 'In each listed run: step, move the expression into env: (for example `env: TITLE: ${{ github.event.pull_request.title }}`) and use "$TITLE" in the script, quoted. Do not change what the step does.', ref: REFS.injection },
    'wf-pr-target': { phase: 0, rank: 5, why: 'pull_request_target and workflow_run run with write access and secrets; checking out the PR head runs an outsider\'s code with them.', cmds: [], note: 'Prefer the plain pull_request trigger. If privileges are really needed, split the workflow: an unprivileged pull_request job builds/tests, and a workflow_run job that never checks out PR code does the privileged part. Ask the owner before changing triggers.', ref: REFS.prTarget },
    'wf-pr-target-review': { phase: 7, rank: 9, why: 'A privileged trigger is in use.', cmds: [], note: 'Confirm none of these workflows check out or run code from the pull request.', ref: REFS.prTarget },
    'wf-write-all': { phase: 0, rank: 6, why: 'Every job gets every write scope, so one compromised step can do anything.', cmds: [], note: 'Replace write-all with `permissions: contents: read` at the top and grant specific write scopes only on the jobs that need them.', ref: REFS.permissions },
    'wf-pr-target-blocked': { phase: 0, rank: 5, why: 'GitHub blocks pull_request_target by default on public repos from 2 December 2026 (brownouts on 9 and 16 November), so these workflows would start failing.', cmds: [], note: 'Check GitHub Insights for the runs that would be blocked. Then either move the workflow to the plain pull_request trigger (usually fine when it only builds or tests), or add an Actions event policy that permits pull_request_target, limited to the listed workflow files. GutCheck cannot set the policy for you. Ask the owner before changing triggers.', ref: 'https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2' },
    'wf-persist-credentials': { phase: 0, rank: 8, why: 'actions/checkout stores the job token in .git/config, where later steps and uploaded artifacts can read it.', cmds: [], note: 'In each listed checkout step add `with:\n  persist-credentials: false` (merge it into an existing `with:`). Leave steps that later push or commit alone.' + viaPr(r, 'wf-persist-credentials'), ref: 'https://docs.zizmor.sh/audits/#artipacked' },
    'wf-secrets-inherit': { phase: 0, rank: 8, why: '"secrets: inherit" hands every secret the caller can see to the called workflow.', cmds: [], note: 'Replace `secrets: inherit` with a `secrets:` map naming only what the called workflow declares, for example `TOKEN: ${{ secrets.TOKEN }}`.', ref: 'https://docs.zizmor.sh/audits/#secrets-inherit' },
    'wf-bot-actor': { phase: 0, rank: 6, why: 'github.actor is whoever triggered the run, so an `== \'dependabot[bot]\'` condition can be met by someone else.', cmds: [], note: 'Compare `github.event.pull_request.user.login` (the PR author) instead, and do not auto-merge from pull_request_target. Do not change the logic otherwise.', ref: 'https://docs.zizmor.sh/audits/#bot-conditions' },
    'wf-insecure-commands': { phase: 0, rank: 6, why: 'ACTIONS_ALLOW_UNSECURE_COMMANDS lets text in logs set environment variables and PATH.', cmds: [], note: 'Remove it, and replace ::set-env and ::add-path with writes to the $GITHUB_ENV and $GITHUB_PATH files.', ref: 'https://docs.zizmor.sh/audits/#insecure-commands' },
    'wf-env-write': { phase: 0, rank: 5, why: 'A privileged workflow that reads PR-controlled text and writes to GITHUB_ENV or GITHUB_PATH lets a contributor change later steps (PATH, NODE_OPTIONS, LD_PRELOAD).', cmds: [], note: 'Write only constants there. Pass computed values through $GITHUB_OUTPUT and validate them, or move the work to an unprivileged workflow.', ref: 'https://docs.zizmor.sh/audits/#github-env' },
    'actions-retired-runner': { phase: 2, rank: 3, why: 'GitHub has retired this runner image, so jobs that ask for it never start.', cmds: [], note: 'Change the label to a current one (macos-14 or macos-15, ubuntu-22.04 or ubuntu-24.04) and run the workflow once to check it.', ref: 'https://github.com/actions/runner-images#available-images' },
    'actions-node20': { phase: 2, rank: 4, why: 'GitHub removed Node 20 from Actions on 23 September 2026; actions that declare node20 can fail.', cmds: [], note: 'Update each listed action to a release whose action.yml says `using: node24`, keeping SHA pins (`uses: owner/action@<sha> # vN`). Major bumps can change inputs: read the release notes.', ref: 'https://github.blog/changelog/2026-09-23-node-20-is-no-longer-available-in-github-actions' },
    'actions-deprecated-commands': { phase: 2, rank: 5, why: '::set-output and ::save-state are deprecated workflow commands.', cmds: [], note: 'Replace `echo "::set-output name=x::v"` with `echo "x=v" >> "$GITHUB_OUTPUT"` (and ::save-state with $GITHUB_STATE).', ref: 'https://github.blog/changelog/2022-10-11-github-actions-deprecating-save-state-and-set-output-commands/' },
    'actions-no-timeout': { phase: 7, rank: 9, why: 'A job without timeout-minutes can run for the 360-minute default if it hangs.', cmds: [], note: 'Add `timeout-minutes:` to each listed job, about three times its longest recent run (`gh run view <id> --json jobs`), rounded up to 10, 15, 30, 45 or 60.' + viaPr(r, 'actions-no-timeout'), ref: GH + 'actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idtimeout-minutes' },
    'actions-no-concurrency': { phase: 7, rank: 9, why: 'Without concurrency, every push to a pull request starts another full run while old ones continue.', cmds: [], note: 'Add at the top of the workflow `concurrency:\n  group: <workflow file name>-${{ github.event.pull_request.number || github.ref }}\n  cancel-in-progress: ${{ github.event_name == \'pull_request\' }}`. Name the group after the file, not github.workflow: in a reusable workflow that is the caller\'s name, so a called workflow would cancel its caller (a release, say). Cancelling only on pull requests keeps pushes and releases running to the end.' + viaPr(r, 'actions-no-concurrency'), ref: GH + 'actions/reference/workflows-and-actions/workflow-syntax#concurrency' },
    'wf-permissions': { phase: 0, rank: 7, why: 'Without a permissions block the token gets the repository default, which may include write access.', cmds: [], note: 'Add `permissions:\\n  contents: read` at the top of each listed workflow; add job-level permissions where a job must write (releases, comments, packages).', ref: REFS.permissions },
    'wf-unpinned': { phase: 0, rank: 8, why: 'A tag can be moved to different code, so the workflow may run something you never reviewed.', cmds: unpinnedCmds(h), note: 'Replace each `uses: owner/action@tag` with `uses: owner/action@<full 40-char SHA> # tag`, taking the SHA from the action\'s own repository. Keep Dependabot (github-actions) enabled so the pins get update PRs.', ref: REFS.pinning },
    'wf-self-hosted': { phase: 0, rank: 9, why: 'On a public repo anyone can open a PR that runs on that machine.', cmds: [], note: 'Use GitHub-hosted runners for public repos, or restrict the self-hosted runner to trusted events. Ask the owner.', ref: REFS.selfHosted },
    'dependabot-no-actions': { phase: 4, rank: 6, why: 'Pinned actions never get updates without it.', cmds: [], note: 'Add to .github/dependabot.yml under updates:\\n  - package-ecosystem: "github-actions"\\n    directory: "/"\\n    schedule:\\n      interval: "weekly"', ref: REFS.dependabot },
    'git-no-commits': { phase: 1, rank: 5, why: 'Nothing is recorded yet.', cmds: ['git status', 'git add <files>', 'git commit -m "Initial commit"'], note: 'Check for secrets and clutter before the first commit.' },
    'git-unpushed-branches': { phase: 1, rank: 5, why: 'These commits exist only on this machine.', cmds: ((r.localOnly && r.localOnly.branches) || []).filter((b) => b.name !== (r.git && r.git.branch) && ok(b.name)).slice(0, 20).map((b) => `git push -u origin ${sq(b.name)}`), note: 'Ask the owner before pushing a branch they may have meant to delete; Save a rescue copy keeps everything without pushing.', ref: REFS.branch },
    'git-stashes': { phase: 1, rank: 6, why: 'Stashes are easy to forget and cannot be recovered once dropped.', cmds: ['git stash list', 'git stash show -p stash@{0}   # review each one', 'git stash branch <new-branch> stash@{0}   # keep it as a branch'], note: 'Ask the owner per stash: keep as a branch, or drop with git stash drop. Never run git stash clear.', ref: REFS.stash },
    'git-gone': { phase: 5, rank: 2, why: 'Their remote branches were deleted (usually after a merged PR).', cmds: [...(h.goneBranches || []).filter(ok).slice(0, 20).map((b) => `git branch -d ${sq(b)}`)], note: '-d refuses to delete unmerged work; if it refuses, show the owner `git log origin/HEAD..<branch>` and ask before using -D.', ref: REFS.branch },
    'git-worktrees': { phase: 7, rank: 6, why: 'Git still tracks worktrees whose folders are gone.', cmds: ['git worktree prune -n -v   # preview', 'git worktree prune -v'], note: 'If a folder was moved rather than deleted, use git worktree repair instead.', ref: REFS.worktree },
    'git-submodules': { phase: 7, rank: 7, why: 'Code the project depends on is missing from this checkout.', cmds: ['git submodule status', 'git submodule update --init --recursive'], ref: REFS.submodule },
    'remote-http': { phase: 0, rank: 10, why: 'http:// sends code and credentials unencrypted.', cmds: [`git remote set-url origin ${sq(urlOr((r.originUrl || '').replace(/^http:/i, 'https:')))}`] },
    'repo-size': sizeStep(h.history),
    'history-large-blobs': { phase: 7, rank: 8, why: 'Every clone downloads these, and GitHub rejects pushes with files over 100 MB.', cmds: [...((h.historyBlobs || []).filter((b) => /^[0-9a-f]{40,64}$/.test(b.id)).slice(0, 5).map((b) => `git log --all --oneline --find-object=${b.id}   # ${(b.size / 1048576).toFixed(0)} MB`))], note: 'Find which file each object is, then ask the owner: keep, move to Git LFS (git lfs migrate import), or remove with git filter-repo. Both rewrite history; back up first and coordinate before any force-push.', ref: REFS.largeFiles },
    'git-garbage': { phase: 7, rank: 9, why: 'Stray files in .git/objects are left by interrupted commands.', cmds: ['git count-objects -vH', 'git fsck --connectivity-only --no-dangling'], note: 'Report what fsck says to the owner before deleting anything inside .git.', ref: REFS.gc },
    'readme-thin': { phase: 3, rank: 2, why: 'People cannot tell what the project does or how to run it.', cmds: [], note: 'Add: a one-line description, Install, Usage (with a runnable example), Contributing and License sections, using facts from the code and manifest only.', ref: REFS.readme },
    'no-changelog': { phase: 3, rank: 7, why: 'Users cannot see what changed between versions.', cmds: ['git tag --sort=-creatordate | head', `gh release create <tag>${slug ? ` -R ${slug}` : ''} --generate-notes   # or keep CHANGELOG.md`], note: 'Either publish GitHub releases with notes for each tag, or add CHANGELOG.md in Keep a Changelog format (newest first, ## [x.y.z] - YYYY-MM-DD). Do not paste raw git logs.' + (slug ? viaPr(r, 'no-changelog') : ''), ref: REFS.changelog },
    'no-gitattributes': { phase: 3, rank: 8, why: 'Line endings depend on each contributor\'s settings.', cmds: ["printf '* text=auto\\n' > .gitattributes", 'git add --renormalize .', 'git status   # review what changed before committing'], note: 'Commit pending work first. Add explicit rules (e.g. *.sh text eol=lf, *.png binary) if the project needs them.', ref: REFS.lineEndings },
    'no-editorconfig': { phase: 3, rank: 9, why: 'Editors disagree on indentation and whitespace.', cmds: [], note: 'Add .editorconfig with root = true and the indentation the code already uses (check a few files first; do not reformat the project).', ref: REFS.editorconfig },
    'no-runtime-pin': { phase: 4, rank: 7, why: 'Developers and CI may run different language versions.', cmds: [], note: 'Pin the version the project is tested with: .nvmrc or "engines" in package.json for Node, .python-version or requires-python for Python. Match the version used in CI.', ref: REFS.engines },
    'no-codeowners': { phase: 3, rank: 10, why: 'Nobody is requested automatically to review changes, including workflow changes.', cmds: [], note: 'Add .github/CODEOWNERS, e.g. `* @owner` and `/.github/workflows/ @owner`. Ask the owner who should own what.', ref: REFS.codeowners },
    'no-issue-templates': { phase: 3, rank: 11, why: 'Bug reports arrive without the details you need.', cmds: [], note: 'Add .github/ISSUE_TEMPLATE/bug_report.yml (name, description, body fields) and optionally config.yml with contact_links.', ref: REFS.issueTemplates },
    'no-topics': { phase: 7, rank: 10, why: 'Topics make the project discoverable.', cmds: slug ? [`gh repo edit ${slug} --add-topic <topic>`] : [], note: 'Up to 20 lowercase topics, letters, numbers and hyphens. Topics are always public.', ref: REFS.topics },
    'no-auto-delete': { phase: 7, rank: 2, why: 'Merged PR branches pile up on GitHub.', cmds: slug ? [`gh repo edit ${slug} --delete-branch-on-merge`] : [], note: 'A workflow that checks out the PR\'s branch after the merge (on pull_request closed, or a workflow_run after it) will fail once the branch is deleted: point it at the merge commit or the base branch first.', ref: REFS.autoDelete },
    'secret-scanning-off': { phase: 0, rank: 11, why: 'GitHub would alert you to committed credentials.', cmds: [`echo '{"security_and_analysis":{"secret_scanning":{"status":"enabled"}}}' | gh api -X PATCH ${api('')} --input -`], ref: REFS.secretScanning },
    'push-protection-off': { phase: 0, rank: 12, why: 'Known secret formats would be blocked before they are pushed.', cmds: [`echo '{"security_and_analysis":{"secret_scanning_push_protection":{"status":"enabled"}}}' | gh api -X PATCH ${api('')} --input -`], ref: REFS.pushProtection },
    'security-updates-off': { phase: 4, rank: 3, why: 'Vulnerable dependencies will not get fix PRs automatically.', cmds: [`gh api -X PUT ${api('/automated-security-fixes')}`], ref: REFS.securityUpdates },
    'code-scanning-off': { phase: 7, rank: 3, why: 'Common vulnerabilities in the code go unnoticed.', cmds: [`gh api -X PATCH ${api('/code-scanning/default-setup')} -f state=configured`], note: 'Needs GitHub Actions enabled. Results appear under Security > Code scanning.', ref: REFS.codeScanning },
    'private-reporting-off': { phase: 7, rank: 4, why: 'Researchers otherwise have to report vulnerabilities in public.', cmds: [`gh api -X PUT ${api('/private-vulnerability-reporting')}`], ref: REFS.pvr },
  };
  return steps[id] || null;
}

// Local secret files that no password manager holds (secret-status.js), per repo and for the workspace/home.
// fix is the finding's fix: with no password manager linked (secret-link), the CLI can't back up yet.
const SECRET_IDS = new Set(['secret-unbacked', 'secret-changed', 'ws-secret-unbacked', 'ws-secret-changed']);
function secretFix(id, fix) {
  if (!SECRET_IDS.has(id)) return null;
  const why = 'This file exists only on this machine; losing the disk loses the secret.';
  if (fix && fix.type === 'secret-link') return { phase: 0, rank: 2, why, cmds: [], note: 'No password manager is linked yet. Ask the owner to link a password manager in the GutCheck app (Secrets > Password manager…); backing up comes after that.' };
  return { phase: 0, rank: 2, why, cmds: ['gutcheck secrets --backup'], note: 'Ask the owner first: this copies secrets into their password manager.' };
}

// The repo-size step depends on where the space is (history.js, deep scans). History rewrites are
// listed as options for the owner with a backup first; they are never part of an automatic plan.
// One command per distinct unpinned action (up to 10): the SHA its tag points at now.
function unpinnedCmds(h) {
  const acts = [...new Set(((h.workflows && h.workflows.unpinned) || []).map((u) => u.uses))].filter((u) => /^[\w.-]+\/[\w.-]+[\w./-]*@[\w./-]+$/.test(u)).slice(0, 10);
  if (!acts.length) return ['gh api repos/OWNER/ACTION/commits/TAG --jq .sha   # the SHA a tag points at now'];
  return acts.map((u) => { const at = u.lastIndexOf('@'); return `gh api repos/${u.slice(0, at).split('/').slice(0, 2).join('/')}/commits/${u.slice(at + 1)} --jq .sha   # ${u}`; });
}

function sizeStep(hist) {
  const base = { phase: 7, rank: 8, why: 'Large repositories are slow to clone and GitHub may ask you to reduce them.', ref: REFS.largeFiles };
  if (!hist) return { ...base, cmds: ['git count-objects -vH', 'git lfs migrate info --everything --above=10MB   # what is taking the space (needs git-lfs)'], note: 'Run a GutCheck Deep scan first: it shows whether the space is current files or old history. Moving history to LFS or stripping blobs rewrites history: never do it without the owner, and never force-push a shared branch without coordinating.' };
  const big = hist.folders.slice(0, 3).map((f) => f.name);
  // Extension names come from file names: only plain ones (no "(none)", no shell syntax), single-quoted.
  const exts = hist.extensions.map((e) => String(e.name)).filter((e) => SAFE_EXT.test(e)).slice(0, 4);
  const cmds = [
    ...(exts.length ? ['# 1. Stop it growing (no rewrite): track big binaries with Git LFS from now on', `git lfs track ${exts.map((e) => sq('*.' + e)).join(' ')}`, 'git add .gitattributes && git commit -m "Track binaries with Git LFS"'] : []),
    '# 2. Keep generated or archived files out of git (no rewrite; history keeps old copies)',
    ...big.filter((f) => ok(f) && /archive|_out|cache|build|dist|shots/i.test(f)).map((f) => `git rm -r --cached -- ${sq(f.replace(/\/$/, ''))}   # then add it to .gitignore`),
  ];
  if (hist.rewriteWorthIt || hist.historyOnly >= 200 * 1024 * 1024) cmds.push(
    '# 3. Only with the owner: shrink history (rewrites every commit id, needs a force-push)',
    'git clone --mirror . ../backup-before-rewrite.git   # full backup first',
    'git filter-repo --analyze   # needs git-filter-repo; review .git/filter-repo/analysis',
    ...hist.deletedFolders.filter((f) => ok(f.name) && f.bytes >= 10 * 1024 * 1024).slice(0, 3).map((f) => `git filter-repo --invert-paths --path ${sq(f.name)}   # folder no longer in the tree: removes only old files`),
    ...(exts.length ? ['git lfs migrate import --everything --include=' + sq(exts.map((e) => `*.${e}`).join(',')) + '   # or move old binaries into LFS'] : []),
  );
  return { ...base, why: historyVerdict(hist), cmds, note: 'Steps 1 and 2 are safe and stop the growth. Step 3 rewrites history: do it only if the owner asks, after the backup, then force-push every branch and tag and tell everyone with a clone to re-clone. GitHub LFS storage has quotas. Encrypted files (git-crypt, if used) must stay listed in .gitattributes after any rewrite.' };
}

module.exports = { viaPr, hygieneFix, secretFix, sizeStep, REFS };
