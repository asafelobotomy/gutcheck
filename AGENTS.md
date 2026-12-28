# AGENTS.md

GutCheck is an Electron app (plus a CLI and an MCP server) that checks the health of every git repo in a folder, using `git` and the `gh` CLI.

## Commands

- `npm install`: install dependencies (Node 22 or newer)
- `npm test`: run every unit test (`scripts/test.js` runs `node --test` on `test/*.test.js` with a private temp folder it removes afterwards; no network needed, temp git repos only). One file: `npm test -- test/cli.test.js`
- `npm start`: run the app
- `npm run dist`: build the AppImage into `dist/`
- `node src/cli.js --help`: the command line; `node src/cli.js mcp` runs the MCP server

## Layout

- `src/exec.js`: `run` and the scans' `git`; `src/git-drivers.js` blanks the repo's own filter and diff drivers before each scan or plan git call; `ctx.safeGit` (apply.js) is that layer for plans and checks.
- `src/main.js`: Electron wiring only (IPC, window, tray). `src/entry.js` picks app, `--cli` or `--mcp`.
- `src/service.js`, `src/engine.js`: the logic behind the IPC handlers and the headless CLI/MCP, with dependencies injected so it runs without Electron. `src/workspace-scan.js` is the one workspace scan all three use (it owns the `known` map).
- Checks: `scanner.js` collects, `checks.js` and `checks-hygiene.js` turn it into findings, `report.js` and `report-fixes.js` write the "Copy for LLM" plan.
- Security and access: `github-security.js` (the reads: open alerts, Actions secret names, deploy keys, people and invitations, immutable releases, ruleset checks, CODEOWNERS errors, fork compare), `security-rules.js` (their findings), `workflow-secrets.js` (secret names the workflows use), `report-security.js` (report steps), `history-secrets.js` (Deep scan with gitleaks or trufflehog on a bare private copy), `tool-security.js` (git and gh versions, the GitHub account).
- Upkeep checks: `dep-automation.js` (Dependabot grouping, auto-merge), `release.js` (tags vs manifest, changelog, Unreleased entries), `aur.js` (packaging/aur packages against the AUR, one request per scan), `pr-extra.js` (runs awaiting approval, PRs a later merge overtook).
- The user's rules: `policy.js` (ignores with reasons, baseline drift), `schedule.js` (new-since-last-scan, scheduled scans). Report steps for these are in `report-upkeep.js`.
- AI agent context: `agent-context.js` (instruction size, LSP plugins, permission rules; redacted; `agent-rules.js` compares release rules with ~/.claude/CLAUDE.md), `actions-agent.js` (split, prune, LSP set-up), `agent-tidy.js` (stale config files and machine-level fixes), `agent-usage.js` (the opt-in usage and health check).
- Fix safety: `git-safety.js` (plan-time checks on a repo's own git config: network programs and settings, hooks, partial clones, unfinished operations) and `text-safe.js` (names left out of report commands).
- Local-only work: `local-only.js` (what exists on no remote), `actions-rescue.js` (the rescue copy).
- Secrets backup: `secrets.js` (find), `secret-status.js` (the record), `secrets-ctl.js`, `secrets-io.js` and `vault-adapters.js` (plan and save to a password manager), `secrets-glue.js` (IPC).
- Headless: `cli.js` (dispatch), `cli-args.js` (help text, parsing, typo hints), `cli-print.js` (text output), `engine-github.js` (clone and fork for the CLI), `engine-read.js` and `engine-apply.js` (split from `engine.js`: what it reads out of a scan, and running tokens), `mcp.js` (the MCP server; `--allow-actions`, `--allow-danger`) with `mcp-args.js` (arguments checked against each tool's schema), `mcp-result.js` (fitting long results) and `mcp-stateless.js` (revision 2026-07-28), `agent-connect.js` (registering it with agents).
- Local git state: `git-state.js` (unfinished operations, detached HEAD, maintenance, identity), `checks-gitstate.js`, `actions-gitstate.js` (abort, maintenance register), `report-gitstate.js`.
- Repos on GitHub not cloned here: `remote-settings.js` (settings, name rules), `remote-list.js` (list and filter), `remote-cache.js` (hook-free shallow copies under the data folder), `remote-scan.js` (scan a copy, working-copy checks left out; `repoDir(r)` is the folder to read), `remote-stage.js` (the workspace scan's second stage), `remote-branches.js` (branches from GitHub and their findings), `renderer/remote-view.js`. Results use the key `remote:owner/name`, never a folder: code that reads files goes through `repoDir`. Plans on them allow only `FixAll.API_ACTIONS` (gh steps, run in the home folder; `actions.js` enforces it).
- Clone and fork from GitHub: `github-get.js` (search, your repos, clone and fork plans with their own tokens; a clone goes straight into the scanned folder and joins it through `workspace-scan.js` `adopt`), `renderer/github-view.js` (the From GitHub view, and Clone here on a repo page).
- GitHub charges: `renderer/charges.js` (shared data: what GitHub bills, which products have a per-repo switch, and where the rest are stopped), `renderer/charges-view.js` (the GitHub charges view, and the switches on a repo's Settings tab), `actions-charges.js` (the `charge-switch` action: Git LFS, Code Quality, Secret Protection, Code Security). GitHub Actions itself is `actions-settings` with `setting` `off` or `on` (`actions-github.js`).
- Other scans: `clutter.js` (+ `clutter-rules.js`), `quality/`, `tests/`, `agents.js`, `history.js`.
- Handoff issues: `issue-handoff.js` (which findings, and the issue body, from `report.js` steps and `agent-brief.js`), `actions-issue.js` (the `issue-handoff` action: open or update one issue, optionally for Copilot or @claude).
- Bulk: `bulk.js` (one fix in every repo with a finding, skipped reasons, rate-limit pacing; `service.planBulk`, paced in `service.applyActions`). `last-scan.js` stores the last scan for `report --cached`; `agent-brief.js` is the coding-agent brief (`report --agent`, MCP prompt `fix_repo`); `cli-agents.js` offers and runs updates of stale agent MCP registrations.
- Actions: `actions.js` plans, `apply.js` runs exactly the planned steps. `renderer/fix-all.js` (shared with the CLI and MCP) builds a repo's "Fix all issues" plan and its run order; `renderer/fixall-view.js` is the wizard.
- `packaging/aur/gutcheck-bin/`: the AUR package (the release AppImage unpacked into `/opt/gutcheck`); `packaging/aur/README.md` is the update and publish recipe.
- `scripts/version.js`: changelog sections, `npm run bump`, release notes. `scripts/demo/`: the made-up workspace and Electron capture behind `npm run screenshots` (README images in `docs/images/`).
- `src/renderer/`: plain DOM scripts loaded in order by `index.html`, sharing globals. `test/helpers/dom.js` loads them in the same order in jsdom. `ui.js` holds the shared building blocks (icons, filters, folds, tick boxes with a bulk action bar, the severity strip, the score gauge); `repo-view.js` is the repo page and its tabs.
- uQ theme: `src/uq-theme.js` (main: read and watch uQ's tokens.json), `window.uqTokens` in `preload.js`, `renderer/uq-theme.mjs` (the one ES module, loads `src/vendor/uq-tokens/`, copied unchanged) and `renderer/uq-theme.css` (maps `--uq-*` onto the app's colours).

## Rules

- Scans are read-only and never run a repo's code: every git call goes through `exec.git` (hooks and fsmonitor disabled). Only the opt-in `tests-run` and `npm-install` actions execute project code; both are rated danger.
- Every change goes plan, preview, apply. Nothing deletes repos, changes visibility, force-pushes or rewrites history.
- Never put secret values, `.env` contents or settings values into findings, reports or logs.
- Keep files under 400 lines; GutCheck checks itself.
- Explain each new rule's source in `docs/sources.md`, and add a test for each false alarm you fix (`test/accuracy.test.js`).
- Changes go under `## [Unreleased]` in `CHANGELOG.md`.
- Releasing: `npm run bump -- patch|minor|major` (moves Unreleased into a dated version and updates `package.json` and `package-lock.json`; tests check all three agree), commit, open a pull request and merge it once the `test` check passes (`main` requires it, so a direct push is refused). CI then tags `v<version>` and publishes the release with that changelog section as its notes.
