// Every action fix and gutcheck_plan accept, with its parameters (shared by the CLI, MCP and uQ menus).

// Catalogue of every action an agent can plan: parameters and allowed values. Planning still
// validates everything; this only saves the caller from guessing.
const ACTION_CATALOG = {
  fetch: { about: 'Fetch all remotes and prune deleted branches', params: {} },
  pull: { about: 'Fast-forward the current branch from its upstream', params: {} },
  push: { about: 'Push the current branch (sets the upstream if missing)', params: {} },
  checkout: { about: 'Switch to a local branch', params: { branch: 'local branch name' } },
  'create-branch': { about: 'Create a branch and switch to it', params: { name: 'new branch name', from: 'optional start point (branch)' } },
  'merge-branch': { about: 'Merge a local branch into the current one', params: { branch: 'local branch', mode: '"ff-only" (default) or "no-ff"' } },
  'delete-local': { about: 'Delete a local branch', params: { branch: 'local branch', force: 'true to delete unmerged work (danger)' } },
  'delete-merged': { about: 'Delete local branches already merged', params: { branches: 'array of branch names from the scan' } },
  'delete-remote': { about: 'Delete a branch on GitHub', params: { branch: 'remote branch', branches: 'repos not cloned here: up to 30 branch names from the scan (instead of branch)' } },
  'commit-all': { about: 'Stage and commit every change', params: { message: 'commit message' } },
  'pr-create': { about: 'Open a pull request', params: { branch: 'head branch', title: 'PR title' } },
  'pr-merge': { about: 'Merge a pull request', params: { number: 'PR number', method: '"squash", "merge" or "rebase"', deleteBranch: 'true to delete the head branch' } },
  'pr-close': { about: 'Close a pull request', params: { number: 'PR number', deleteBranch: 'repos not cloned here: true to delete its branch on GitHub too' } },
  'pr-ready': { about: 'Mark a draft pull request ready for review', params: { number: 'PR number' } },
  'pr-ready-merge': { about: 'Mark a green draft pull request ready and merge it', params: { number: 'PR number', method: '"squash" (default), "merge" or "rebase"', deleteBranch: 'false to keep the head branch' } },
  'run-approve': { about: 'Approve the workflow runs of a pull request that wait for approval (they run the contributor\'s code)', params: { number: 'PR number' } },
  'run-rerun': { about: 'Re-run a failed CI run', params: { runId: 'run id from the scan', failedOnly: 'true to re-run only failed jobs' } },
  'protect-branch': { about: 'Protect the default branch', params: { preset: '"minimal" (no force-push or deletion, direct pushes allowed), "basic" (PR required) or "strict"' } },
  'unprotect-branch': { about: 'Remove protection from the default branch', params: {} },
  'security-enable': { about: 'Turn on a GitHub security feature', params: { feature: '"alerts", "security-fixes", "secret-scanning", "push-protection", "code-scanning" or "private-reporting"' } },
  'worktree-prune': { about: 'Prune worktrees whose folders are gone', params: {} },
  'repo-edit': { about: 'Edit repository settings', params: { description: 'new description', deleteBranchOnMerge: 'true to auto-delete merged branches' } },
  'repo-archive': { about: 'Archive the repository on GitHub (danger)', params: {} },
  'add-file': { about: 'Add a standard file on the default branch', params: { template: '"license", "readme", "gitignore", "security", "contributing", "conduct", "pr-template", "dependabot" or "ci-node"', commit: 'true to commit it' } },
  'npm-install': { about: 'Install dependencies with the project\'s package manager', params: {} },
  'clean-clutter': { about: 'Move detected clutter to the trash (caches are deleted)', params: { paths: 'array of clutter paths from gutcheck_clutter' } },
  'rescue-bundle': { about: 'Save a copy of everything in this repo that exists only on this machine (bundle, patches, untracked files), outside the workspace; the repo is not changed', params: { dest: 'optional: base folder (default ~/GutCheck-rescue)' } },
  'tests-run': { about: 'Run the tests with coverage, or mutation testing (runs the project\'s own code; dangerous, needs the repo name)', params: { kind: '"coverage" or "mutation"', stack: 'optional: "rust", "python", "node" or "go" (from gutcheck_tests runnable)', root: 'optional: the stack\'s folder, e.g. "wizard"' } },
  'gitignore-append': { about: 'Append known-safe rules to .gitignore', params: { entries: 'array of rules from a clutter finding' } },
  'permissions-prune': { about: 'Remove permission rules from .claude/settings.local.json (shown redacted, backed up outside the repo)', params: { hashes: 'array of rule hashes from an AI agents finding' } },
  'split-instructions': { about: 'Move the largest sections of an instruction file into docs/agents/ with pointers (every line kept)', params: { file: '"CLAUDE.md", ".claude/CLAUDE.md" or "AGENTS.md"' } },
  'workflow-harden': { about: 'Open a draft PR that adds job timeouts (about 3x recent run time), PR concurrency and persist-credentials: false to the workflows on the default branch (line edits, comments kept; the checkout is not touched)', params: { parts: 'optional: array of "timeouts", "concurrency", "persist-credentials" (default all three)' } },
  'dependabot-groups': { about: 'Open a draft PR that adds a minor-and-patch group and a 7-day cooldown to each .github/dependabot.yml entry missing them', params: {} },
  'changelog-from-tags': { about: 'Open a draft PR with a CHANGELOG.md (Keep a Changelog) drafted from the version tags and the commit subjects between them', params: {} },
  'issue-handoff': { about: 'Open (or update) one GitHub issue listing the findings GutCheck cannot fix by itself, with steps, sources and coding-agent ground rules (machine-only findings left out; security findings left out on public repos)', params: { agent: 'optional: "none" (default), "copilot" (assigns Copilot\'s coding agent, which opens a draft PR) or "claude" (asks @claude, needs the Claude GitHub app)' } },
  'lsp-setup': { about: 'Install or turn on a Claude Code LSP plugin and its language server', params: { plugin: 'plugin name from an AI agents finding, e.g. "rust-analyzer-lsp"' } },
};

module.exports = { ACTION_CATALOG };
