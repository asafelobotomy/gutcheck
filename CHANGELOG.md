# Changelog

All notable changes to GutCheck. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Add changes under **Unreleased**; `npm run bump -- patch|minor|major` turns that into a dated release, and CI publishes it with this section as the release notes.

## [Unreleased]

### Added

- **GitHub charges: everything GitHub can bill you for, and how to turn each one off.** The new view has a tab per product with a switch for one repo, several or all of them: GitHub Actions, Git LFS, and, in repositories an organization owns, Code Quality, Secret Protection and Code Security. Packages, Codespaces, Copilot, plans, Marketplace apps and sponsorships have no such switch, so the "On your account" tab says what each one charges for, how to stop it, and opens the right page on GitHub.
- The same switches are on each repo's Settings tab, in the CLI (`gutcheck fix <repo> actions-settings setting=off`, `gutcheck fix <repo> charge-switch product=lfs setting=off`, `fix --all` for every repo) and in MCP. As with every change, you see the exact commands first.

### Changed

- A failed run no longer offers "Re-run failed jobs" while GitHub Actions is off in that repo, and the repo page says "Actions off" instead of its CI state.

## [0.38.4] - 2026-12-26

### Changed

- Electron 45.8.2 (was 45.7.0).

## [0.38.3] - 2026-12-23

Fixes from the audit of 2026-12-23.

### Security

- **A pull request's title can no longer steer the agent that reads a handoff issue.** The issue GutCheck writes for a person or a coding agent copied pull request titles, workflow names and commit subjects into its steps. Anyone who can open a pull request chooses those words. They are now left out, and an "@name" in any step is written "(at)name", so only GutCheck's own last line can mention `@claude`.
- **An agent's scan of one folder no longer replaces your last scan.** Over MCP an agent may scan a folder inside your workspace. That scan used to overwrite the stored status and scan, so `gutcheck status`, `report --cached` and uQ showed only that folder. It now stays with the agent, and its overview says it covers only part of the workspace.
- **A damaged settings file turns Read-only mode on.** The lost file may have had it on, so GutCheck no longer guesses "off". Turn it off again in the header.
- GitHub security reads run `gh` in your home folder like every other `gh` call, not in the shared temp folder.

### Fixed

- **Machine-level fixes planned by an agent wait as long as its other plans.** Turning off a plugin or removing an MCP server expired after 5 minutes over MCP while repo plans lasted 30, so a plan could expire while you were reading it.
- **`gutcheck actions` and `gutcheck_actions` list every action.** `protect-tags`, `actions-settings`, `git-op-abort` and `maintenance-register` were missing, so `gutcheck fix` could not name them.
- **The link on the "AUR package is behind" finding opens.** Only GitHub links were allowed out of the app, so its button did nothing.
- **An agent can read a GitHub-only repo again after `report cached`.** `gutcheck_repo` with `rescan: true` answered "Could not rescan" there; it now scans the workspace once and answers.
- **Fix all on a repo that could not be scanned says so,** instead of returning an empty plan.
- **Electron's install script is allowed for the version in the lockfile.** The allow-list still named 45.2.3 after the update to 45.7.0.
- **Files in GutCheck's data folder are written through a temp file of their own.** The app, the CLI and the MCP server shared one fixed temp name per file and could mix their writes. The app's trend file is now private (0600) like the rest.
- **Temp folders left by a killed run are cleaned up.** The tool-check folder goes when GutCheck exits, and day-old leftovers (including a private copy of a repo's history) go at the next run.
- **A branch with `#`, `@` or `+` in its name can be ignored.** Its "no pull request" finding had an id that ignore rules refuse.
- The status file's security list (oysterAV's Developer card) now includes access findings, workflow findings and committed agent config that runs code.
- The uQ page test has a time limit and has to pass before the AppImage is built.
- Wording: `gutcheck_secrets` says its titles are repo and file names, `gutcheck_agent_usage` says the live check needs `--allow-danger` too, and the README lists `gutcheck_local_only`.

## [0.38.2] - 2026-12-22

### Fixed

- **`actions-secret-missing` works on repos owned by a personal account.** GitHub answers an error to the organisation secrets read there, which GutCheck took as "unknown", so the check never reported anything. It also stays quiet about a secret the workflow can do without: one with a fallback, one tested for being empty, one the caller of a reusable workflow passes in, or text such as `secrets.yaml` that is not a secret.

## [0.38.1] - 2026-12-22

### Changed

- **Scroll bars are thin and stay where you can see them.** Every list shows a thin scroll bar while there is more than fits, in the app's colours. On uQ 0.3.112 or newer, Settings › Look and layouts › Windows sets how wide it is and whether it hides until you scroll.

## [0.38.0] - 2026-12-22

### Added

- **Problems have codes, and crashes leave a record.** On uQ, Settings › Problems lists what goes wrong in GutCheck and says what to do: a regular scan that failed, a damaged settings file, a scan that couldn't be saved. `uqctl report --app gutcheck` puts it all in one report. Before, most of these were silent.
- **Changed settings stand out.** In Settings, the remote repos dialog and the quality limits, a setting that isn't at its default is tinted, and a button beside it says what the default is and puts it back. GutCheck's page in uQ Settings does the same. On uQ, its Highlight changed settings switch turns this off.

## [0.37.1] - 2026-12-21

### Changed

- **The MCP server is one process instead of five.** It runs as plain Node once it has started, so each open agent session holds about a third less memory. Agents already connected get this with the update; nothing has to be registered again.

## [0.37.0] - 2026-12-21

### Added

- **What GitHub's security features found.** `secret-alerts-open` (error): open secret scanning alerts, by kind and count, never the value (read with `hide_secret=true`), and whether GitHub still sees them as working. `code-alerts-open`: open code scanning alerts by severity, a warning when any is critical or high.
- **Actions secrets.** `actions-secret-unused`, `actions-secret-missing` and `actions-secret-old` compare the secret names a repo has (repository, organisation, environment and Dependabot) with the ones its workflows use. Only names are read; a list GitHub does not give makes the answer unknown, never "missing".
- **Who has access.** `deploy-keys-unused` (a deploy key not used for a year; a warning when it can push), `deploy-key-write`, `repo-access` (other people with write, maintain or admin) and `invites-pending`. Only you can ignore them.
- **Immutable releases.** `immutable-releases-off` on repos with a GitHub release, with a new `release-immutable` action (one API call, caution, never picked by Fix all on its own because a workflow that adds files after publishing then fails). It is also on the repo page's Settings tab.
- **Required checks nothing reports** (`required-check-stale`): a check that branch protection or a ruleset requires, but that no run on the default branch or an open PR reports any more.
- **CODEOWNERS errors** (`codeowners-errors`) from GitHub's own CODEOWNERS check.
- **Forks behind their upstream** (`fork-behind`), with a new `fork-sync` action (GitHub's merge-upstream, on GitHub only) and a line on the Settings tab.
- **Secrets in git history** (`history-secrets`, error): during a Deep scan, when gitleaks or trufflehog is installed, GutCheck scans a bare private copy of the repo (fresh config, no hooks, none of the repo's allowlists) with no network checks, keeps the rule, file and commit, and deletes the copy.
- **git, gh and your account.** `ws-git-vulnerable` (git before 2.56.1 or its backports: six CVEs fixed in November 2026), `ws-gh-vulnerable` (gh before 2.93.0, CVE-2026-48501), `ws-2fa-off` and `ws-ssh-keys-unused` in the workspace advice.
- **MCP: revision 2026-07-28.** The server answers `server/discover` and requests without the `initialize` handshake, beside the older revisions.
- **MCP: cancelling a call.** Cancelling `gutcheck_apply` lets the running plan finish and starts no other; before, the rest of the batch still ran. A cancelled call sends nothing more.
- `gutcheck_overview`, `gutcheck_findings` and `gutcheck_repo` say when the scan was made (`scannedAt`, `ageMinutes`), since the server keeps it between calls. `gutcheck_repo` takes `rescan: true` to read just that repo again.
- `gutcheck_findings` filters by `id` (`pr-stale-*` for a family) and `fixable`, and reads on with `offset`.
- MCP progress while plans are applied and during the clutter, quality and test scans, not only the workspace scan.
- **Hand off what GutCheck cannot fix.** A new `issue-handoff` action opens one GitHub issue per repo with the findings GutCheck has no fix for (and, on a repo that is not cloned here, the ones whose fix changes files): the Copy for LLM steps with their reasons and sources, under coding-agent ground rules (a branch and one draft PR, no settings changes or merges, no secrets). Findings about this machine stay out, and on a public repo so do exploitable security findings, open alerts and who has access; local folder paths are removed. Running it again edits the same open issue. `agent=copilot` assigns the issue to Copilot's coding agent with the default branch as its base; `agent=claude` asks `@claude` in the issue. In the app it is **Hand off the rest…** on a repo's Issues tab; on the command line `gutcheck fix <repo> issue-handoff` or `fix --all issue-handoff`; for agents `gutcheck_plan`.

### Changed

- MCP results are compact JSON, and one that is too long keeps its shape: lists are shortened and `cut.leftOut` counts what is missing. It used to be cut mid-text, which no client could parse. A plan is shown whole or left out together with its token.
- MCP arguments are checked before a tool runs. `repos: "alpha"` (text, not a list) used to scan every repo, and an unknown severity returned everything.

### Fixed

- **Bulk fixes from the CLI and MCP are paced by the GitHub API rate limit.** They ran one plan at a time, so the check for several repos never saw more than one.
- `gutcheck_new` without `rescan` always said there was no earlier scan; it now compares with the stored baseline, without replacing it.
- Two clutter, quality or test scans asked for at once over MCP no longer fail with "already running": they take turns.
- Removing a skill, or a repo's MCP server, from `gutcheck_agent_usage` failed with "no longer there", because the path came back with `~`.
- `gutcheck_plan` after `gutcheck_report` with `cached: true` scans first instead of planning on the stored scan.
- `gutcheck fix --all` and `gutcheck_plan` with `all: true` show file previews and diffs, as single plans do.

### Security

- Build dependencies: `plist` 5.2.2 (GHSA-rwwr-mcmf-whxp), `semver` 7.8.6 inside electron-builder (GHSA-rfgr-cjwv-66j6) and `parse5` 8.1.1 (GHSA-wp8c-jm64-5g84), through `overrides` and `npm audit fix`. All three are development dependencies (the AppImage build and the test DOM), not part of the app; `npm audit` in CI failed on them.

## [0.36.0] - 2026-12-11

### Added

- `gutcheck fix --all <finding|action> [key=value...]`: the same fix in every repo that has that finding (an action: every repo), in one preview. Repos where it cannot apply stay in the list as skipped, with the reason (no admin permission, code scanning on a private repo without Advanced Security, already on, no GitHub remote); dangerous fixes and fixes that run a repo's own code are never planned in bulk. `--yes` runs it repo by repo with a result for each, and one failure does not stop the rest. Agents get the same with `gutcheck_plan` `{ all: true, finding }` (still read-only unless `--allow-actions`), and the Workspace overview has **Fix in all N repos…** on a finding group, reviewed in the usual dialog.
- Bulk runs are paced by the GitHub API rate limit: before each repo that calls the API, GutCheck checks the core calls left, waits for a reset under 15 minutes away, or stops with a message saying when to run the rest. `gutcheck status` shows the core calls left at the last scan and the reset time.
- `gutcheck report <repo> --cached` builds the report from the last scan without scanning again (each workspace scan now stores it in the data folder, readable by you only). `--agent` starts the report with a short brief for a coding agent fixing that repo: a branch and one draft PR, no GitHub settings or merges, no secrets, follow sibling repos. The MCP server offers the same as the prompt `fix_repo`, and `gutcheck_report` takes `agent` and `cached`.
- Stale MCP registrations: when an agent still runs an older unpacked GutCheck than the one installed, Settings > AI agents names both versions with **Update to X**, and `gutcheck agents usage` and `gutcheck setup` say so. `gutcheck agents update [--yes]` (from the AppImage) re-registers them, keeping `--allow-actions`.
- `aur-behind` (warn): a repo's `packaging/aur/*/PKGBUILD` package is older on the AUR than the repo's newest release. Each scan asks the AUR once for every repo, with a short timeout, and stays quiet when offline. The report step points at the repo's own `packaging/aur/README.md`; GutCheck never pushes to the AUR.
- `pr-runs-awaiting-approval-<n>` (warn): workflow runs on an open PR that wait for a maintainer's approval, with a new `run-approve` action that is planned and previewed like every other.
- `pr-superseded-<n>` now covers PRs that are not from Dependabot too: an open PR whose every file was changed again by a later merged PR that names a newer version. Its fix closes the PR.
- `pr-green-draft-<n>` (info): a draft whose checks all pass and that merges cleanly, with a new `pr-ready-merge` action (mark it ready, then merge the scanned commit).
- `release-pending` (info): entries under `## [Unreleased]` in the changelog that are not released yet. It replaces the older "commits since the last release" finding for that repo, so the two never both appear.
- `agent-rule-conflict` (info): the repo's AGENTS.md or CLAUDE.md and your `~/.claude/CLAUDE.md` disagree on whether agents may release, tag or publish to the AUR. Only the two lines are quoted, cut short.
- **Workflow, Dependabot and changelog fixes as draft pull requests.** Three new actions edit a repo's files on a new branch made from origin's default branch, push it and open a draft PR; your checkout and current branch are never touched, and the preview shows the exact diff. `workflow-harden` (parts `timeouts`, `concurrency`, `persist-credentials`) adds `timeout-minutes` sized from the job's recent successful runs, a pull-request-only `concurrency` group named after the workflow, and `persist-credentials: false` on checkouts in jobs that never push. `dependabot-groups` adds a minor-and-patch group and a 7-day cooldown to each `.github/dependabot.yml` entry missing them. `changelog-from-tags` drafts a Keep a Changelog `CHANGELOG.md` from the version tags. Edits insert lines only and keep comments and formatting; a file GutCheck cannot read with confidence is left alone. They are the fixes for `actions-no-timeout`, `actions-no-concurrency`, `wf-persist-credentials`, `dependabot-ungrouped` and `no-changelog`, in the app, `gutcheck fix`, the MCP server's `gutcheck_plan`, Fix all (one PR per kind) and the report.
- `dependabot-no-cooldown` (info): a Dependabot entry without a `cooldown`.
- `gutcheck fix` and `gutcheck_plan` show a plan's file previews and diffs, not only its commands.

### Changed

- Turning on auto-delete of merged branches now warns, in the finding, the report and the plan, that workflows which check out a PR's branch after the merge fail once the branch is deleted.
- Enabling CodeQL default setup is refused, with the reason, on a private repo without Advanced Security (GitHub refuses it there) and when it is already on.

### Fixed

- **Release checks read the default branch.** `release-version-behind`, `release-untagged` and `changelog-stale` no longer read an old feature branch or a checkout that is behind its upstream: they read `origin/<default>` instead and say so in the finding, and are skipped when the default branch cannot be told.
- **PR checks that already fail on the default branch.** A PR whose failing checks also fail on the default branch's latest commit is a warning that says it did not cause them, not an error.
- **Nested clones are not uncommitted work.** An untracked folder that is a clean clone of another repo no longer counts as uncommitted or untracked, and the rescue copy leaves it out. It shows as an info finding naming its remote, with advice to exclude or remove it.

## [0.35.1] - 2026-12-11

- **Settings page looks like uQ's own.** Every setting row has an icon, and "Open GutCheck" moves from the Last scan card's buttons into the page header. The page test stubs are the uq-pagetest 1.1.0 ones, whose SettingRow takes iconName.

## [0.35.0] - 2026-12-11

### Added

- `gutcheck github search|mine|clone|fork`: the From GitHub view on the command line. Search GitHub, list your own repos with which are cloned here, and clone or fork into the scanned folder. Clone and fork show the exact `gh` command first and run only with `--yes`; Read-only mode stops them, and each one is recorded in History.
- `--fail-on error|warn|info` for `scan`, `findings` and `new`: exit 3 when a finding is that bad or worse, for CI jobs and timers.
- `gutcheck help <command>` (or `<command> --help`) shows that command alone, and `-h` and `-V` work as `--help` and `--version`.

### Changed

- `repo`, `clutter`, `quality` and `actions` print readable text instead of JSON; `--json` still gives the data. `history` says so when GutCheck has changed nothing yet.
- A mistyped command, option, subcommand, finding id or action names the nearest real one ("did you mean findings?"). `--limit` must be a whole number, and an unknown `--category` lists the categories that exist instead of printing nothing.

### Fixed

- A failed Claude Code plugin set-up no longer skips the repo's other changes in the same run. The plugin is installed for your user, not the repo, so a fetch, commit or clean-up there now runs either way. Before, one failed `claude plugin enable` showed as "1 of 6 succeeded" with the rest skipped.
- Set up for an LSP plugin now checks `~/.claude/settings.json` first. If it is not valid JSON, the review says so with the line and column (never the file's text), instead of a plugin step that fails with Claude Code's own error.
- The results dialog after applying names each change next to its repo, and a change that did not run says **skipped** instead of **failed**. Before, several skipped changes in one repo showed only the repo name, so you could not tell which ones were skipped.

## [0.34.0] - 2026-12-10

### Added

- **More than one workspace folder.** Repos in up to ten more folders join every scan of the main workspace folder: "+ Folder" next to Browse… in the window (remove one with its ×), `gutcheck setup --uq --add-workspace <folder>` / `--remove-workspace <folder>`, and "More folders" on uQ Settings' GutCheck page. History, trends and "new since the last scan" stay with the main folder; a scan of any other folder is still that folder only.
- **Dolphin's right-click Git menu**: `gutcheck-bin` installs `/usr/share/kio/servicemenus/gutcheck-git.desktop` with Fetch, Pull, Push and Open in GutCheck. They run straight away through the new `gutcheck quick fetch|pull|push <folder> --notify` and say how it went in a notification; anything that would need a preview (a pull that can't fast-forward, say) is refused and sent to GutCheck or uQportal. uQportal skips this menu (`X-uQportal-Hide=true`), since it has its own Git submenu.
- **`gutcheck dots <folder> --json`**: one word per repo directly inside the folder (clean, changed, ahead, behind, conflict), from local git only, for uQportal's optional folder dots (`Dots=` in the menu file, uQportal 0.20.0+).

### Changed

- The uQportal menu file moved from `uq/uqportal/` to `desktop/uqportal/` in the source tree (uQ's integration check only allows its own folders under `uq/`); it is installed to the same place.

## [0.33.0] - 2026-12-10

### Added

- **oysterAV checks a fresh clone.** After Clone here… or Fork and clone here… (uQportal, `gutcheck apply`), GutCheck runs oysterAV's quick scan of the new folder when `oyst-cli` is installed and says what it found: `scan` and `note` in the apply answer when it is clean, `warnings` when oysterAV found a threat, was busy or could not finish. GutCheck never quarantines or deletes anything itself.
- **No new copies of uncloned repos while the disk is nearly full.** Under 10% free on the disk that holds GutCheck's remote cache, a repo without a copy is checked from GitHub only ("Disk nearly full, so no copy was made"); copies already there are still refreshed.

### Changed

- **`gutcheck setup --uq` limits the remote cache to 2 GB** (unless you already set a limit). crumBS 0.9.4 lists the cache as a developer cache.

## [0.32.0] - 2026-12-10

### Added

- **A Git submenu in uQportal** (0.19.0+): `gutcheck-bin` installs `/usr/share/uqportal/menus/gutcheck.menu`, so a repo's right-click menu (or empty space in any folder) has Fetch, Pull, Push, Commit all…, branches, merges, ready pull requests, Clone here… and Open in GutCheck. Fetch, pull and push run at once; everything else is previewed first through `gutcheck plan`/`apply`.

### Changed

- The scheduled scan runs in uQ's `background.slice` with idle CPU weight and a 1 GB soft memory cap, like uQ's other background jobs. Run `gutcheck --cli setup --uq` once to update an existing timer.
- `gutcheck menu` labels a branch to switch to as "Switch to <branch>".

## [0.31.0] - 2026-12-10

### Added

- **A GutCheck page in uQ Settings** (Apps › GutCheck, installed by `gutcheck-bin` to `/usr/share/uq/settings/pages/gutcheck/`): the last scan in brief with Scan now and Open GutCheck, scheduled scans on or off and how often, and the workspace folder. Every read and change is a `gutcheck --cli` command; nothing reaches the network.
- `gutcheck setup --uq --show` prints the workspace folder and the timer (`--json` for programs). `--workspace <folder>` now always sets the folder (it must exist), and given on its own leaves a timer you turned off alone.

## [0.30.0] - 2026-12-10

### Added

- GutCheck on the uQ desktop, all optional:
  - **A bar icon** (`uq/widgets/gutcheck`, installed by `gutcheck-bin` to `/usr/share/uq/shell/widgets/gutcheck/`): a check mark with a dot when something needs you (red for errors, amber for warnings or work that exists only on this machine). Click it for repos and average health, the five worst findings, the repos with work only here, and Scan now and Open GutCheck. It reads the last scan from disk, so it never waits on GitHub.
  - `gutcheck status [--json] [--security]`: the last scan in brief, from `last-status.json`, which every scan (app, CLI or MCP) now writes in the data folder (0600; counts, repo names and finding titles, never details). No scan, no network.
  - `gutcheck menu <folder> [--json]`: a folder's git state on one line (branch, to push, to pull, changed) and the Git menu entries that fit it (fetch, pull, push, commit all, switch, new branch, merge, pull requests, rescue copy; clone or fork into a folder that is not a repo). Local git only, with hooks and the repo's drivers off, as in every scan.
  - `gutcheck plan <folder> <action-json>` and `gutcheck apply <token>`: preview one action and run it from another process, for a file manager. The token is signed with a key in the data folder and lasts 5 minutes; apply plans again and runs only when the title, commands and warnings are the same as the preview (a new file for Commit all means a new preview), and a dangerous plan still needs `--confirm <repo name>`. A clone or fork can go into any folder you pick, with the same checks as From GitHub.
  - `gutcheck setup --uq [--workspace <folder>] [--hours N] [--off]`: sets the workspace folder when none is set (default `~/Projects`), turns GutCheck's own tray icon off (uQ's bar shows it) and schedules `gutcheck new --notify` with a systemd user timer (hourly by default, at idle priority), so the window does not have to stay open. Bindle's Developer profile runs it.
- A `trayIcon` setting: `false` leaves the tray icon out.

### Security

- Build tools: `glob` 15 and `tar` 8 forced for electron-builder's packages, clearing new npm audit advisories (none of them reach the app at run time; the glob packages that need the old API are only used for macOS and Windows builds).

## [0.29.0] - 2026-11-25

### Added

- **From GitHub** in the sidebar clones and forks repos into the scanned folder. Search all of GitHub with results as you type, or list your own repos filtered to the ones not here and tick several to clone together. A repo that is only on GitHub has **Clone here** on its page. Each clone or fork is reviewed first (the exact `gh` command and the folder it creates), never lands on an existing folder, skips submodules, is recorded in History, and joins the repo list straight away.
- An AUR package, `gutcheck-bin`, for Arch Linux. It installs the release AppImage's contents to `/opt/gutcheck`, puts `gutcheck` on your `PATH`, adds a menu entry, and keeps Chromium's sandbox on (the AppImage's own menu entry turns it off).
- A progress bar at the bottom of the window while reviewed changes are applied. It shows which change of how many is running, the command it is on, and the rescan after each one. Before, nothing moved between accepting the review and the results dialog, which for a long Fix all looked as if nothing was happening.

### Changed

- The app's pages are redesigned around showing state instead of describing it, shorter lists, and acting on many things at once (the audit is in `docs/ui-audit-2026-11-24.md`):
  - A repo page opens with a score gauge, a severity strip and live git state (branch, uncommitted, to push or pull, open PRs, CI), and splits into tabs: Issues, Pull requests, Branches, Settings and Files, each with its count.
  - Issues fold by category and filter by severity. Tick fixable issues (or all of them) to fix or ignore them together in one review. Pull requests can be squash-merged or closed together, branches filtered (merged, stale, local only, remote only) and deleted together, and missing files added together.
  - Settings shows each protection and security feature as on, off or unknown, with its button beside it.
  - The repo list has a grade bar (click a grade to show only those repos), quick filters (errors, PRs, uncommitted or unpushed work) and a severity strip per repo. The sidebar shows counts next to Workspace overview, Secrets and Clutter.
  - Workspace overview folds by severity, filters by severity or text, shows affected repos as chips that open them, and lets you tick issue types to fix across every repo in one go.
  - The dashboard's cards are grouped (Health, On GitHub, On this machine, Deeper scans). Clutter, Code quality and Tests fold per repo with their key numbers in the header; clutter can be filtered by confidence. Secrets filter by status and can be ticked all at once. Baseline shows each rule as a progress bar with the repos that miss it. History groups changes by day, filters to failures and hides commands until asked.
  - The review dialog counts plans by risk, can tick or untick them all, and fades unticked ones. Results show how many succeeded, failed ones first. The Fix all wizard shows its progress.
  - Read-only mode shows a band under the header and a locked switch. The GitHub API quota is a small gauge, and error messages stay until dismissed.
  - Repeated actions and states are icons instead of words: refresh, folder, GitHub, copy, ignore, open, close, switch, merge and delete buttons, and badges for branch, clutter and secret states. Each keeps its words for screen readers and in a tooltip that names what it acts on. Errors and warnings get different shapes, not just different colours.

- The README describes the redesigned app (a new "Using the app" section: the header, sidebar, repo page and its tabs, bulk actions, icons and read-only mode) and has fresh screenshots, including ticking several issues at once and the From GitHub view. `npm run screenshots` takes those two as well.

- `npm test` runs through `scripts/test.js`, which gives the tests one private temp folder and removes it afterwards. The tests used to leave their throwaway repos in the shared temp folder: about 4,500 folders and 3.5 GB after a day's runs.

### Security

- Electron 45.3.3 (from 45.2.3), which brings Chromium 156.0.8078.100 and its upstream security fixes.
- Fixes that only read or move commits can no longer run a program a cloned repo's `.git/config` names. In a partial clone, a step that needed a missing file (Switch, Pull's fast-forward, Merge, Commit, deleting a branch, aborting) fetched it, which ran the repo's `remote.<name>.uploadpack` or `core.sshCommand`, while the plan said "safe". Every git step now runs with fetching of missing files switched off. A real partial clone still works: its steps get the same checks as Fetch (no programs named for network commands, a plain https, ssh or git remote), the plan says it may download missing files, and only then may it fetch.
- The rescue copy no longer runs an external diff program. With `diff.external` set, by the repo or by you, `uncommitted.patch` came out empty while every step reported success, and the repo's program ran. The patch and the stash patches are now always git's own diff (`--no-ext-diff --no-textconv`).
- A repo whose git config points its work tree at another folder (`core.worktree`) is refused, for scans and for fixes. A Switch rated "safe" could write a branch's files into that folder (your home folder, say), and Commit all could commit files from it. A value that names the repo's own folder, as a submodule's does, is fine. The repo shows as an error that names the setting.
- A TODO or FIXME comment that holds a credential no longer reaches the report, the app or MCP when the value is short, unquoted or inside a URL (`token=abc123def`, `postgres://user:password@host`, `Bearer …`, "password is …"). The comment is still counted and located; its text is hidden.
- Fetch, Pull, Push and remote-branch deletion refuse a repo whose own git config redirects or weakens the connection: a proxy (`http.proxy`, `remote.<name>.proxy`), a switched-off or replaced certificate check (`http.sslVerify`, `http.sslCAInfo` and similar), extra headers, a cookie file, or any address rewrite (`url.<address>.insteadOf` and `pushInsteadOf`, which used to be allowed when the new address was a plain one). These run no program, but they could send your GitHub token to a host the repo chose while the preview said "origin". The same settings in your own global config still apply.
- "Copy for LLM" leaves a branch, tag or file name that starts with `-` out of its commands. A branch named `--force` or `-D` used to appear as `git push -u origin '--force'` and `git branch -d '-D'`, which git reads as options even when quoted.
- The CLI escapes control, bidi and other invisible characters in every line it prints, not only in `secrets` and `local-only`. A repo, workflow file or pull request name could send terminal escapes through `scan`, `findings`, `repo`, `fix` and the rest. `--json` output carries them as `\uXXXX` escapes and still parses.
- An AI agent can no longer confirm its own dangerous actions. Over MCP, `gutcheck_plan` used to return the repo name a dangerous plan needs, so an agent could force-delete a branch, archive a repo or delete remote branches (also on repos not cloned here) with no step from you. Dangerous plans over MCP now need the server started with `--allow-danger` as well as `--allow-actions`; without it the agent gets the commands to show you, but no token. **If your agent relies on dangerous fixes, add `--allow-danger` to its GutCheck server command.** The app and the CLI are unchanged.
- The package install fix (`npm install` and the yarn, pnpm and bun forms) is rated danger and marked as running the repo's code, since it runs the project's install scripts: it needs the typed repo name, like a test run.
- A repo's own `.gutcheck.json` (and an AI agent) can no longer hide work that exists only on your machine or is half done (`git-detached`, `git-stashes`, `git-no-commits`, `git-op`, `git-no-upstream`, `git-upstream-gone`), nor `tag-protection`, `runtime-eol` or `lockfile-drift`. You can still ignore them yourself in the app or the CLI.
- Short credentials are redacted from MCP server failure reasons (`token=…`, `pass=…`, `Bearer …`, a password in a URL, at any length), and a Bash permission rule's first word is shown only when it is a known command name, never a word that might be a password.
- GutCheck's data folder is created private (0700) by the CLI and the MCP server, and `settings.json`, `audit.log`, `ignores.json`, `baseline.json`, `seen.json` and `trend.json` are written readable by you only (0600). Files that already exist keep their mode until they are next rewritten.
- Registering a repo for git maintenance gets the same checks as Fetch, since background maintenance fetches with plain git: it is refused when the repo's config names network programs or connection settings, or its remote is a local folder.
- GutCheck no longer inherits `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and similar variables. Started from a git hook or alias, every scan and fix would have acted on that other repo.
- An MCP result that is cut at 100,000 characters no longer carries the full, uncut data beside the text.
- An ignore of an error or security finding now applies only in the folder it was made in. Ignores are stored by GitHub owner/name, so any folder whose origin URL named one of your repos got your ignores for it, security ones included. Ordinary ignores still follow the repo across clones; for a second clone of your own, ignore the finding there too. Ignores made before this version keep applying everywhere.
- Over MCP, the live agent-usage check (which starts MCP servers, some defined by the repos themselves) needs `--allow-danger` as well as `--allow-actions`.
- "Launch when I log in" is refused when GutCheck runs from a source checkout, which starts without the browser sandbox. Use the AppImage for that; turning it off still works anywhere.
- Releases now carry a build provenance attestation: `gh attestation verify GutCheck-*.AppImage --repo asafelobotomy/gutcheck` shows the AppImage was built by this repo's workflow from its code.
- Over MCP, an AI agent can only scan the workspace folder you chose (in the app or with `gutcheck scan <folder>`) or a folder inside it. It used to accept any folder, `/` and your home folder included, and remembered it as the CLI's workspace. An agent's scan is no longer remembered, and with no workspace set the agent is told to ask you to choose one. **If you use GutCheck only through an agent, run `gutcheck scan <folder>` once, or pick the folder in the app.**
- MCP results write your home folder as `~` (paths, and the report's text), so your user name no longer goes to the model provider, and the email addresses in the git identity findings are masked (`a***@example.com`). Agents can pass `~` paths back.
- Plan previews escape control and bidi characters in clutter paths, `gutcheck new --notify` escapes markup in the notification text, and agent config files are written through a new, unguessable temp file.
- A uQ theme whose text, warning or error colour cannot be told from its background is not applied; GutCheck keeps its own colours. Such a theme would have hidden the preview and warnings of a confirm dialog.
- Secrets backup, hardening:
  - A committed link such as `.env -> .git/config` no longer makes git's own config (which can hold a token) a file to back up, and at most 500 secret-looking files per repo are read and hashed on a scan (the repo says so when there are more).
  - Error text from a password manager is also cleared of the file's contents when the tool echoes them JSON-escaped or percent-encoded.
  - An item ID a tool returns is refused, and nothing is recorded, when it is longer than 128 characters or is part of the file's own contents.
  - A file whose name starts with `-` is attached to KeePassXC with the dashes replaced by `_`, so it cannot be read as an option.
  - Verifying Bitwarden backups asks only for GutCheck's own items (`bw list items --search gutcheck:`), not every item in the vault.
  - The backup record is written through its own new temp file, so the app and the CLI can save at the same moment.
- GitHub steps (`gh`) no longer run inside the repo's folder, where `gh` runs plain git and so the repo's hooks and config; they run in your home folder and name the repo themselves. Two things change as a result: merging a PR with "delete its branch" no longer deletes your local copy of the branch (the next scan lists it as merged), and Open a PR takes its title from the branch's last commit instead of `gh --fill`, with an empty description.
- Planning a test run probes for tools in a new private folder, not the shared temp folder, where another user of the machine could plant a config file that runs code.
- Planning to split an instruction file or prune permission rules refuses a file that is a link leading out of the repo, instead of showing its contents in the preview.

### Fixed

- The header could start without its GitHub sign-in pill and with a blank Read-only switch. The app's startup ran as soon as `app.js` loaded, and when its first replies came back before `ui.js` had loaded it stopped with "UI is not defined". It now waits for the page's scripts.
- The rescue copy saves uncommitted changes made after the last scan. It took "nothing uncommitted" from the scan, so edits made since were left out of the copy with no warning; it now asks git when the plan is made.
- Ignored findings stay ignored when GitHub cannot be reached (offline, rate limit, `gh` logged out). The repo's key fell back to its folder name, so its ignores stopped applying, the findings came back and the score dropped until the next good scan.
- A detached HEAD is no longer listed as a merged branch ("1 local branch already merged: (HEAD detached at …)") with a delete fix.
- When git cannot list a repo's files (a damaged index, a timeout on a huge repo), the clutter, code-quality and tests scans report the repo as failed. They used to carry on with an empty list, so committed files such as `notes.bak` were offered as removable clutter and the quality scan reported no secrets.
- A folder with one unreadable or vanishing entry keeps its real size in the clutter list. `du` exits with an error for it but still prints the total; GutCheck threw that away and counted at most 20,000 files itself.
- A cached copy of an uncloned repo is no longer thrown away and cloned again on every scan when your git uses the reftable format (`init.defaultRefFormat`).
- The large-blob check in a deep scan no longer vanishes on repos with more than about 320,000 objects.
- The list of uncloned repos no longer fails when GitHub leaves one out (an organisation's SAML or IP rule).
- Closing a pull request and deleting its branch (on a repo not cloned here) is rated danger, like deleting an unmerged branch on its own, and the undo command quotes the branch name.
- `npm run bump` moves a changelog entry that contains `$&`, `$'` or `$$` as written.
- A plugin you use through its own commands, skills or subagents (`/name:command`, `name:agent`) is no longer reported as unused with a fix that turns it off. Plugins that ship hooks or output styles are never judged, since those work without being called.
- Long-lived branches on GitHub (`develop`, `staging`, `gh-pages`, `release-1.x`, `release/2.4`, `1.x` and the like) are no longer listed as "merged branch still on GitHub" or "has work and no pull request".
- Commits GitHub made under your `users.noreply.github.com` address (squash merges) no longer count as "commits by you used another email".
- The cache limit for copies of uncloned repos is now a limit. When everything in the cache belongs to the current scan and there is no room for another copy, that repo gets GitHub checks only and a note saying so ("No room left to check its files").
- Deleting a remote branch only goes ahead if the branch on GitHub is still where your clone last saw it, and deleting a local branch is held if it moved after the preview.
- Commit, merge, pull and switch fixes are refused while the repo has an unfinished merge, rebase, cherry-pick or revert. A commit would have concluded it, conflict markers included.
- A scheduled scan no longer starts while the last fix of a batch is still running.
- `gutcheck fix <repo> all` and the MCP's Fix all stop offering a repo's later fixes once one is refused (a refused pull is no longer followed by a commit and push).
- Secrets backup: one file a password manager cannot take (over Bitwarden's 10,000-character note limit) is left out with a note instead of stopping the whole backup, and one failed save no longer stops the files after it (three failures in a row still stop the run).
- Secrets backup: a credentials file under an `XDG_CONFIG_HOME` outside your home folder is named `xdg-config/…`. It used to be named `~/../…`, which `pass` refuses, so it could never be saved.
- The command line rejects a mistyped command or option (`--yess`, `findigs`, `--severity critical`, `--repo` with no value) straight away. An unknown option used to be ignored, so `--yess` gave a preview instead of running, and an unknown command ran a full scan before saying so.
- A branch that shares its name with a tag is listed by its plain name (it was `heads/<name>`), and "merged" is measured against the default branch, not a tag of the same name.
- Up to 100 open pull requests per repo are checked (it was 30; the rest were silently left out).
- "Commits since the last release" is counted on the default branch as last fetched, not on whatever branch is checked out, so a feature branch's own commits no longer count as unreleased.
- Clutter sizes no longer promise more space than a clean-up frees on a disk that compresses files. On btrfs (`compress=`) or bcachefs, `du` gives sizes before compression, so 60 GB of `target/` folders freed 24 GB. GutCheck now says those sizes are before compression (in the app, the plan, the MCP and CLI result's `compressed`), and a clean-up ends with the free space it actually gained, measured on the disk.

## [0.28.1] - 2026-11-15

### Fixed

- Set up for an LSP plugin installs it from the marketplace Claude Code actually has: the one it is already installed from, else `claude-plugins-official` when added, else the built-in `anthropic-plugin-directory`. It used to always name `claude-plugins-official`, so every install failed on machines without it.

## [0.28.0] - 2026-11-15

### Security

- Scanning a repo whose `.git/config` someone else wrote can no longer run their programs. A filter (`clean`, `process`) or diff (`textconv`) driver set in the repo's own config, or in a file it includes, is switched off for every git call a scan or a plan makes; a driver your own global config sets to the same value, such as git-lfs, still runs, while ones only the repo sets, such as git-crypt's, are off during scans. Scans also no longer check commit signatures (which ran `gpg.program`), `git blame` skips textconv, never look inside submodules (whose own config could run a filter), never fetch missing objects in a partial clone (which ran the repo's `uploadpack` or `sshCommand`; on git older than 2.44 a partial clone is refused), never fall back to a repo alias for `git lfs`, and never let the trusted git-lfs filter run a program the repo's config names for it (`lfs.extension.*`, `lfs.customtransfer.*`, `lfs.standalonetransferagent`, plus `core.askPass` and `credential.helper`). A repo whose `git status` then fails is reported as an error instead of looking clean. The `ext::` and `fd::` transports are blocked for scans and actions. If GutCheck cannot read a repo's drivers, it refuses the git call instead of running it unprotected. A submodule with uncommitted edits inside it no longer counts as a change in its parent; new commits in it still do.
- The deep scan's `npm outdated` no longer sees your environment: a repo's `.npmrc` could put a token such as `GH_TOKEN` into the registry URL, or route the request through its own proxy. npm now gets only PATH, HOME, locale, TMPDIR and `NODE_EXTRA_CA_CERTS`, the public registry, your own `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` (or no proxy), and no scripts or logs.
- Push pushes only the current branch, to its upstream branch or `origin`, with one explicit refspec and no tags or submodules. Repo config can no longer turn it into a mirror push that deletes the remote's other branches, a forced push through `remote.origin.push`, or a push of tags (`push.followTags`) or submodules (`push.recurseSubmodules`), and a branch whose name looks like an option (`--mirror`) is refused.
- A cloned repo's own git config and refs can no longer turn GutCheck's actions against you. Branch and remote names that look like options (`--orphan=wipe`, `--mirror`) are refused everywhere. Fetch and Pull only update remote-tracking branches, so a repo's fetch settings cannot delete or overwrite local branches or tags. Fetch, Pull, Push and remote-branch deletion refuse a repo whose own config names programs for network commands (ssh command, credential helper, askpass, upload-pack, a remote helper or `vcs`) or whose remote is a local folder or `file://` URL (a local remote runs that repo's hooks). GutCheck's git steps never recurse into submodules, never sign commits (a note says so if you normally sign), and never run the repo's alternate-refs or signing-key commands or auto gc.
- Steps that would run the repo's own git hooks or filter drivers say so, are rated caution, and Fix all (and the overview's bulk fix) does not run them on its own: the app shows them unticked, and the CLI and MCP list them as held, without a token. This includes repos that keep hooks or git settings in their own files (`.husky`, a config included from the repo), since a branch can bring new ones. Before each change runs, GutCheck checks the repo again; if an earlier step such as a pull brought new hooks or settings, the change is held until you review it again.
- A remote counts as GitHub only when its host really is github.com (any common URL form); lookalike hosts and local paths no longer do.
- "Copy for LLM" only names plain file extensions in `git lfs track`, single-quoted, so a file name can no longer inject a shell command. Report commands leave out branch, folder and tag names that contain invisible characters instead of altering them, and report text drops zero-width, bidi and Unicode tag characters.
- A repo's own `.gutcheck.json` can no longer hide errors, security findings, your baseline drift, or uncommitted and unpushed work, and its wildcards need 4 characters before `*`. The report, CLI and MCP say who ignored each finding ("Ignored by you", "Ignored through an AI agent (MCP)" or "Ignored by the repo's own .gutcheck.json"); the repo's reasons are left out of the report. AI agents can no longer ignore errors or security findings. Every ignore needs 3 characters before `*`; older shorter rules are listed as not applied.
- Read-only mode now also blocks ignoring findings and creating a baseline, in the app, the CLI and MCP.
- The secrets CLI and backup preview escape control, bidi and other invisible characters in file names, so a folder name cannot send terminal escapes.
- Git 2.54's config-based hooks (`hook.<name>.command` and `.event`) in a repo's own config, or a file it includes, no longer run during scans or plan checks: they ran even with `core.hooksPath=/dev/null`. GutCheck now switches each one off with `hook.<name>.enabled=false` for every scan and plan git call; hooks in your own global or system config are left alone, like your own hook files. Plan previews name such a hook (name and event, never the command), and Fix all holds the step like any other repo hook.
- Push no longer sends a branch onto the default branch it tracks. A branch made from `origin/main` (so it tracks `main`) is pushed to a new branch of its own name and tracks that, with a note to open a pull request; before, the "safe" Push sent it to `main`.
### Added

- `inactive` (no pushes for a year) now offers **Archive…** to repo admins, local and remote. It is a danger action (type the repo name), Fix all asks and starts on "leave it", and it runs after every other GitHub change, since an archived repo refuses them.
- On the uQ desktop, the window follows uQ's theme (colours and font, dark or light) and updates when it changes, through the vendored `uq-tokens` 1.0.0. The main process only reads `~/.local/state/uq/theme/tokens.json` (capped at 64 KiB) and watches its folder; the window checks every value before it becomes CSS. Without uQ nothing changes.
- GitHub repos that are not cloned in your workspace can be checked too: your own repos, plus organisations you pick, with forks and archived repos left out unless you include them. Turn it on in Settings > "GitHub repos not cloned here" (or pass `--remote` to the CLI). GutCheck keeps a shallow copy of each in its own data folder (`remote-cache/`), made and refreshed with hooks, every filter driver your git config defines (LFS included), the `ext`/`fd`/`file` transports and submodules switched off, and runs the same checks as for a local repo, minus the ones that describe a working copy (uncommitted work, stashes, branches, local git state, the origin URL, installed dependencies). Repos over the size limit (500 MB by default), or whose copy fails, get the GitHub checks only. They show in the list with a "Remote" tag and an All / Local / Remote filter, in `gutcheck scan` as `[remote]`, and over MCP with `source: "remote"`; `gutcheck remote` shows what was checked and left out, and `gutcheck remote --clear-cache` deletes the copies. Their branches are read from GitHub: merged branches still there, and branches with work not in the default branch and no pull request, are reported (`gh-merged-branches`, `gh-branch-no-pr-<name>`). Fixes made through the GitHub API run on them too: merging, closing or readying pull requests, opening one from a branch, deleting branches (each checked to be at the scanned commit first, with an undo that restores it), closing a PR and deleting its branch, re-running failed CI, branch and tag protection, Actions settings, security features, repository settings and archiving, from Fix all, the finding buttons, `gutcheck fix owner/name ...` and MCP `gutcheck_plan`. Each step is a `gh` command that names the repo, run outside any folder. Fixes that change files or local git are skipped by Fix all and refused otherwise; clone the repo to make them for now.

- Local-only work report and rescue copy. Each scan now records what exists only on this machine: branches with commits on no remote (up to 50 branches, names passed as full refs), stashes, uncommitted and untracked changes, no remote, a deleted upstream, and commits only on a detached HEAD. The workspace advice lists every repo that holds such work; `gutcheck local-only [--json]` and the read-only MCP tool `gutcheck_local_only` show the same. **Save a rescue copy** (`rescue-bundle`, rated safe) writes to `~/GutCheck-rescue/<date>/<repo>/` (or a folder you choose outside the workspace): a full `repo.bundle` checked with `git bundle verify`, `uncommitted.patch`, one patch per stash, the untracked files that are not ignored (skipping secrets, symlinks and files over 100 MB) and a `MANIFEST.txt` of names and sizes with restore steps. It never changes the repo, never overwrites a file, refuses files that changed after the preview, and runs git with the repo's hooks and filters switched off.
- `git-unpushed-branches` check (warn): branches other than the current one whose commits exist on no remote, with a push step per branch in Copy for LLM and the rescue copy as its fix.
- More GitHub Actions workflow checks. A public repo with a `pull_request_target` workflow gets a warning that GitHub blocks it by default from 2 December 2026 unless an Actions event policy allows it (advice only; the check retires in 2027). New warnings: `actions/checkout` without `persist-credentials: false` (info unless the job uploads artifacts; skipped when the job pushes), `secrets: inherit`, spoofable `github.actor == 'dependabot[bot]'` conditions, `ACTIONS_ALLOW_UNSECURE_COMMANDS`, GITHUB_ENV/GITHUB_PATH writes in privileged workflows that read untrusted text, retired runner labels (macos-13, ubuntu-20.04), and first-party actions still on Node 20 (removed from Actions on 23 September 2026). Script-injection now also covers `workflow_run` branch names and titles. Info: deprecated `::set-output`/`::save-state`, jobs without `timeout-minutes`, pull request workflows without `concurrency`. Each has a "Copy for LLM" step with its source.
- GitHub repository-settings checks (repos you administer): release tags with no active tag ruleset blocking deletion and force-push (`tag-protection`, warn), a read/write default Actions token (`actions-token-write`, warn), Actions allowed to approve pull requests (`actions-approve-prs`, warn), and an info hint when every action is SHA-pinned so GitHub can enforce it. Settings GitHub will not show are reported as unknown, not as off. New previewed actions `protect-tags` (additive tag ruleset, admin bypass kept) and `actions-settings` (read-only token, no PR approval), both rated caution, with steps in Copy for LLM. Sources in `docs/sources.md`.

- Secrets view: finds local dev secrets that have no backup anywhere else (untracked or ignored `.env` files, keys and credential files in your repos, loose `.env` files in the workspace folder, and dev credentials in your home folder such as SSH keys, `.npmrc`, `.aws/credentials` and `~/.kube/config`) and saves them to a password manager you link in the app: Proton Pass, 1Password, Bitwarden, KeePassXC, pass or gopass. Each file is `unbacked`, `changed`, `backed`, `skipped`, `missing` or `mismatch`; Verify checks the vault still holds them, and SSH keys are compared by fingerprint. Backup is plan, preview, apply, with the content sent on stdin only. GutCheck never deletes a file or a vault item and never handles a master password. Items are titled by scope (`gutcheck: repo <repo path>/<file>`, `gutcheck: home ~/<file>`, `gutcheck: root <file>`); pass and gopass names (and KeePassXC entries) percent-encode the title under an `@repo/`, `@home/` or `@root/` folder, so no two files share one. A file whose item belongs to another file that still exists is left out with a `skipped:` line (and `--backup --yes` exits 2); a backup whose file is no longer found (a renamed folder, an unmounted disk, a repointed dotfiles link) is never overwritten: the new file is saved as `<name>~<hash>` and the old item kept. Submodules, nested clones and in-repo worktrees are scanned as their own repos, so their committed files are never flagged; a repo git cannot list is reported as not checked. A plan is refused when the vault CLI sits inside a repo or the workspace; vault CLIs run from the home folder with a PATH that leaves out relative and workspace entries. A changed file is saved again: a new item in Proton Pass, 1Password and Bitwarden (the old one stays), the same item overwritten in pass and gopass, the attachment replaced in KeePassXC. Home credentials that are symlinks into a dotfiles folder are backed up from their target. `gutcheck secrets [--backup [--yes] | --verify | --skip <path> <reason>]` on the command line; over MCP, `gutcheck_secrets` is read-only and backups are refused. `~/.gnupg/private-keys-v1.d` is reported but must be exported by hand with `gpg`. Only Proton Pass has been tried against a live vault; the others are marked "untested with a live vault". Sources in `docs/sources.md`.
- The Tests review now looks after the test suite itself. It recommends consolidating near-identical tests into one parameterized test, test bodies copied between files, setup repeated across tests (a fixture or `beforeEach`), and many tiny test files for one module. It flags stale tests (skips and xfails left in for over 6 months, unless their reason names a platform or tool; non-strict xfail; tests untouched while their code changed a lot), unused ones (helpers and fixtures nothing uses, test files the runner never collects, imports of modules that no longer exist) and legacy ones (nose, APIs removed in Python 3.12 and Jest 30, Enzyme, golang/mock, two test runners in one project, snapshots left by deleted tests). Node, Python, Rust and Go. Each finding has a "Copy for LLM" step, and all of it shows in `gutcheck_tests` and the CLI. Ages come from `git blame` and `git log`; nothing runs.
- Clutter advice for test and script output that piles up. pytest temp folders with their own `--basetemp` names (`.tmp/pytest-main`, `.tmp/pytest-a88-side`) are now found, not just `pytest` and `pytest-of-*`. Two or more of them, or one of 1 GB or more, get a warning: pytest empties a `--basetemp` folder only when the next run uses the same name, so use one name and set `tmp_path_retention_policy = "failed"`. Twenty or more git-ignored logs, temp files and backups, or 50 MB of them, get advice to have whatever writes them clean up when it finishes. Both have "Copy for LLM" steps.
- Runtime end-of-life checks. GutCheck reads the Node, Python and Go versions a repo pins (`.nvmrc`, `.node-version`, `.python-version`, `.tool-versions`, `engines.node`, `requires-python`, the go.mod `toolchain` line, and the versions its workflows give setup-node, setup-python and setup-go) and compares them with a bundled, dated table (as of 2026-11-09; nothing is fetched during a scan). `runtime-eol` (warn) names each file and version that has ended and the lines still supported; `runtime-eol-soon` (info) covers the next 90 days. A lower-bound range, the go.mod `go` line, a matrix that also tests a supported version, and aliases such as `lts/*` are not flagged. Both have "Copy for LLM" steps.
- Drift checks. `lockfile-drift`: package-lock.json's root entry disagrees with package.json (warn when dependencies differ, since `npm ci` refuses to install; info when only name or version does; names only, never specifier values), with `npm install --package-lock-only --ignore-scripts` as the step. `version-drift` (warn): version fields differ across package.json, `src-tauri/tauri.conf.json`, `Cargo.toml` and `pyproject.toml` (inherited, `dynamic` and path-style versions are skipped). `cargo-lock-untracked` (info): a Rust binary crate (including `src-tauri`) whose Cargo.lock is not tracked. Sources in `docs/sources.md`.
- Unfinished git operations: a warning when a rebase, `git am`, merge, cherry-pick, revert or bisect is stopped part way (found from the marker files git's own prompt script reads, resolved with `git rev-parse --git-path` so linked worktrees are right). The fix previews `git <operation> --abort`, is rated dangerous (it discards any conflict resolution done so far, so you type the repo name) and is never part of Fix all, which only lists it, on "leave it". The report says to finish with `--continue` and to ask before aborting.
- Maintenance health: one info finding per repo when `git count-objects -v` shows more than 50 packs or 6,700 loose objects (git's `gc.autoPackLimit` and `gc.auto` defaults), a `.git/gc.log` from a failed automatic gc newer than `gc.logExpiry`, or no commit-graph on a history of 10,000+ commits. If the repo is not in your global `maintenance.repo`, the fix is `git maintenance register`, previewed with a note that it writes your global git config; it schedules nothing and Fix all never runs it. This replaces the old "loose git objects" finding (`git-loose`).
- Commit identity: one quiet info finding per repo when no email is configured (git would guess one) or when at least two of your last 50 commits, under your own name, use an email other than the configured one (GitHub noreply forms of one account do not count). The title shows only your configured email; the other addresses are in the detail. With several such repos, one workspace summary suggests `includeIf` blocks and `user.useConfigOnly=true`.
- AI agent config trust flags: a committed `.claude/settings.json` or `.mcp.json` that makes everyone who clones the repo run code or send data elsewhere is now reported, by shape only (key and server names, `sh -c`, scheme and host; never values, URLs or commands). Warnings for auto-approved MCP servers (`enableAllProjectMcpServers`, `enabledMcpjsonServers`), base-URL overrides in `env` (`ANTHROPIC_BASE_URL` and other `*_BASE_URL`), hooks that run commands, `apiKeyHelper` and `headersHelper`, `extraKnownMarketplaces`, MCP servers started through `sh -c` or `curl | sh`, and MCP servers over plain `http://` (not localhost). Info for `npx -y`/`uvx` packages without a pinned version, and for a `CODEOWNERS` file that leaves `.mcp.json` or `.claude/` without an owner. A repo's own `.gutcheck.json` cannot hide these. Files that are not committed are not checked. Each has a "Copy for LLM" step.
- Workspace advice for global package caches over 1 GB (npm, pnpm, uv, pip, cargo, Gradle, Go), with each tool's own prune command printed (`npm cache verify`, `pnpm store prune`, `uv cache prune`, `pip cache purge`, `go clean -cache`/`-modcache`). Sizes come from `du`; nothing is run or deleted. It shows in the app, `gutcheck workspace` and `gutcheck_workspace`.

### Changed

- Detached HEAD is info when every commit is also on a branch, tag or remote, a warning that counts the commits when some are held by nothing else, and is not reported during a rebase or bisect, which detach HEAD on purpose.

### Fixed

- A branch that has diverged from its upstream (local and upstream commits both) is reported as diverged, with `git pull --rebase` steps in "Copy for LLM", instead of "can be fast-forwarded". It no longer offers Pull (ff-only) or Push, which would both fail, and Fix all no longer adds a push for it.
- The code-quality secret scan no longer reports a private-key header written inside a regex (anchored with `^`/`# Changelog

All notable changes to GutCheck. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Add changes under **Unreleased**; `npm run bump -- patch|minor|major` turns that into a dated release, and CI publishes it with this section as the release notes.

 or followed by a group) as a key; GutCheck's own `src/secret-patterns.js` raised two.
- A committed `<name>.env` file that holds only plain settings, such as a release tag and commit a script sources, is no longer reported as a committed secret. It still is when any key name looks like a credential (token, secret, password, key, auth, DSN and similar) or a value is a URL with a user and password; only key names and that URL shape are checked, and nothing from the file reaches the finding. A dotfile `.env` is always reported.
- A linked worktree (`git worktree add`) in the workspace is no longer reported as a second clone of its repo.
- A linked worktree whose main checkout is in the same workspace no longer repeats that repository's GitHub findings (CI, pull requests, repo settings, security features, Dependabot alerts) or loses points for them: they are listed once, under the main checkout.
- Clutter no longer looks inside a LevelDB database (a folder with `CURRENT` and `MANIFEST-*`) or a Chromium user-data folder (`Local State` beside `Default`). Their numbered `.log` files are the database's write-ahead log, not logs, and removing them loses data.
- A CI workflow that failed 3 or more runs in a row no longer offers **Re-run failed jobs**: the finding says how many runs failed and Copy for LLM asks for a fix in the code, since a re-run would fail again.
- Plans made through MCP last 30 minutes instead of 5, so an agent has time to ask you before applying (the app and CLI keep 5). Each step is still checked again before it runs. An expired plan says how long plans last.
- `gutcheck_apply` no longer returns the GitHub API's response body for a successful `gh api` step (several KB of repository JSON per step); failed steps keep their output.
- The MCP server agents run (the unpacked copy under `mcp-app/<version>/`) now tells them when the installed GutCheck is newer: the app records its version when it starts, and the server adds a note to its instructions and to `gutcheck_overview` asking you to press **Update** in Settings > AI agents. Connecting or updating an agent also moves older unpacked copies that no other agent uses (about 275 MB each) to the trash, shown in the preview.

## [0.27.1] - 2026-11-08

### Changed

- Fix all asks before adding a licence, README, CODEOWNERS or CI workflow: these are the owner's call. A licence starts on "leave it", and GutCheck refuses to write one until `git config user.name` is set, instead of naming "Author".
- Setting up an LSP language server that installs for every user (`npm -g`, `dotnet --global`) or as root (`run0 pacman`) is now dangerous: you type the repo name. Installs run from your home folder, so a repo's `.npmrc` or `nuget.config` cannot choose the registry.
- "Copy for LLM" pulls before it commits, as Fix all does, and ends with a push for the commits its steps make.

### Fixed

- Fix all no longer stops at your commit after adding `.gitignore` rules: the changed `.gitignore` goes into that commit.
- A long Fix all (an install, a test run) no longer expires the later steps you already reviewed.
- Protecting a branch never replaces existing protection: it refuses when the scan saw protection or a ruleset, and checks again just before the change.
- Merging a PR merges only the commit that was scanned and previewed (`--match-head-commit`), and an approved PR is offered for merging only once its checks pass.
- Splitting CLAUDE.md keeps `@AGENTS.md` (and other agents' instruction files) as imports, and suggests `git checkout` as the undo only when the file has no uncommitted edits.
- Removing clutter reads each name literally, so a file named like a pattern (`a*b.tmp`) is no longer refused because of another file it would match.
- Rewriting a file (split, permission rules) keeps its permissions and never writes through a temp file someone placed.
- Connecting an agent no longer overwrites changes made to its config file after the preview, and writes through a symlinked config instead of replacing the link.
- "Copy for LLM" lists two failed runs of the same workflow as two steps.

## [0.27.0] - 2026-11-07

### Changed

- The app, the command line and the MCP server share one workspace scan, so they behave the same way.
- The command line remembers the last folder it scanned, separately from the app's.
- The app, the CLI and MCP use the same data folder, including when `GUTCHECK_DATA_DIR` is set.
- In Settings > AI agents, the "allow actions" choice is saved when you connect, not while you review.

### Fixed

- MCP: calls made while a scan is running wait for it to finish, instead of seeing only some of the repos.
- MCP: asking for another folder while a scan is running scans that folder, instead of returning the first one.
- Ignoring a finding in every repo, or creating a baseline, updates every repo straight away, in the app, the CLI and MCP.
- Only `gutcheck new` and scheduled scans use up "new since last scan". Running `findings`, `report` or other commands in between no longer hides what `new` should report.
- A repo whose scan failed, or whose GitHub data could not be fetched, keeps its previous findings, so they don't all come back as new later.
- Deep and normal scans are compared separately, so findings that only a deep scan finds are not reported as new.
- `gutcheck new --notify` notifies only about warnings and errors, as the app does.
- A scheduled scan replaces the app's old results (no deleted repos or stale clutter, quality or test results). It waits while a change is open for review, and a failed one no longer leaves the progress bar showing.
- A refused scan (no such folder, or one already running) no longer clears the results on screen.
- A change or ignore that finishes after a new workspace scan no longer puts a repo from the old workspace back.
- After a change, the repo is rescanned with the same depth (deep or not) as the scan it came from.
- Read-only mode turns off the live MCP server check in `gutcheck_agent_usage`, and blocks machine-level agent fixes in `gutcheck_apply`.

## [0.26.1] - 2026-11-07

### Fixed

- Code quality no longer shows the text of a TODO or FIXME comment that looks like it holds a credential, in the app, the report or MCP. The marker is still counted and located.
- Planning a test run no longer executes anything from the repo. Tools are looked up on disk, or checked from a neutral folder, so a repo's own `pytest.py`, virtualenv `python` or `node_modules/.bin/c8` cannot run before you approve. Only the approved run executes project code.
- "Copy for LLM": a clutter file name with a newline or backticks can no longer break out of a command block or add a step of its own. Such files are left out of the commands, and the report says why.
- A dangerous change now needs its repo name in the main process too, not only in the review dialog. With several dangerous changes, you type the name of each repo concerned, instead of "CONFIRM".
- When a change fails, the later changes for that repo are skipped (shown as skipped), so a failed pull is never followed by a commit and push. This applies in the app, `gutcheck fix <repo> all --yes` and MCP `gutcheck_apply`. Other repos carry on.
- Commit all refuses env files, private keys and credential files (`.env`, `*.pem`, `*.key`, `id_ed25519`, `.netrc`, and similar) and says how to ignore them. It also lists each file inside a new folder, so one added there after the preview stops the commit.
- Commit all no longer refuses when the first file in the preview was committed or reverted in the meantime.
- The `.gitignore` GutCheck adds, and the env rules it appends, keep `.env.example` committable (`!.env.example` after `.env.*`).

## [0.26.0] - 2026-11-07

### Added

- Agent context: how much CLAUDE.md, `.claude/CLAUDE.md` and AGENTS.md load into every session (KB and tokens, with `@`-imports and the largest sections), and a **Split** fix that keeps a core file and moves the largest sections to `docs/agents/` with pointers, keeping every line.
- LSP plugins: Claude Code's official LSP plugins missing or turned off for a repo's main languages, or their language server not on PATH, with a **Set up** fix (`claude plugin install` or `enable`, plus `npm`, `rustup`, `go`, `gem`, `dotnet` or `pacman` through `run0` for the server).
- Permission rules: one-off and token-like rules in `.claude/settings.local.json`, shown only as redacted shapes and hashes, with a **Remove** fix that backs up the file in GutCheck's data folder.
- Stale agent config files (GutCheck's own `.gutcheck.bak` after a week, temp files left by interrupted writes, GutCheck's old backups) with a **Move to trash** fix.
- **Review rules…** on permission findings: every rule in `.claude/settings.local.json` as a redacted shape; **Show** reads one value into that window only, on request (never saved, logged or reported); tick rules to remove them.
- MCP: `gutcheck_agent_usage` (starting servers needs `--allow-actions`), and machine-level fixes through `gutcheck_plan` with `{ agentFix }` and `gutcheck_apply`.
- **Agent usage and health** (Settings > AI agents > Check usage, or `gutcheck agents usage`): opt-in; reads only tool names from 28 days of transcripts, and with a second consent runs `claude mcp list` to test each MCP server. Unused plugins, skills and servers, failing or signed-out servers, and permission rules that never matched get fixes (turn off, remove, sign in).

### Added

- **Fix all issues** on each repo: every fix in one plan. A short wizard asks the choices only you can make (commit message, merge or close a PR, description, installs, test runs); then one review lists every step in coding order (pull, `.gitignore`, your commit, dependencies, new files, clean-up, push, GitHub settings, test runs), worst issues first within a step. Any step can be unticked. Also `gutcheck fix <repo> all`, and `{ repo, all: true, answers }` in `gutcheck_plan`.
- The review dialog numbers the steps and has a tick box on each when there are several.

### Changed

- The `.gitignore` GutCheck adds also ignores the caches of the languages the repo uses (Python, Gradle, Node coverage).
- Committing all changes still refuses if any file appeared since the preview, but goes ahead when there are fewer (for example after a `.gitignore` hid some).

## [0.25.0] - 2026-11-07

### Changed

- The sidebar holds every view, in one order (Dashboard, Workspace overview, Baseline, Code quality, Tests, Clutter & tidy-up, History), and highlights the one you are on. History moved there from the top bar.
- Shorter, plainer intros on the Code quality, Tests, Clutter and AI agents screens; "Rescan" everywhere; fix buttons all start with "Add".
- Dialogs name their action: Settings saves with **Save**, ignoring with **Ignore**.
- Pull requests read "checks passing · not reviewed" instead of raw GitHub values; clutter made today says "today".
- Clutter lists each repo's items first, then workspace and machine advice.

### Fixed

- Intro text no longer breaks in the middle of words, and heatmap column names are no longer cut off.
- The AI agents dialog no longer shows a stray "null", and History rows no longer end in a dangling "·".

## [0.24.2] - 2026-11-07

### Fixed

- Workspace overview: a group whose repos share the same title shows it as is ("1 workflow without a permissions block", "PR #7 has merge conflicts") instead of replacing every number with N. Titles whose numbers differ per repo still read "PR #N ...".

## [0.24.1] - 2026-11-07

### Added

- README: Ko-fi button, badges, feature summary and screenshots of a made-up demo workspace; `npm run screenshots` rebuilds them.

### Changed

- README, CONTRIBUTING and AGENTS.md brought up to date: every MCP tool, protection preset, file template and data file is listed.

## [0.24.0] - 2026-11-07

### Added

- Versioning: this changelog (back-filled from every release), `npm run bump` to move Unreleased into a new version and update `package.json` and `package-lock.json` together, release notes taken from the changelog, and a check that the version being released has a changelog entry.
- The app shows its version in the header and in Settings.

## [0.23.0] - 2026-11-07

### Added

- Dependency automation: workflows that auto-merge bot PRs without checking the update type, and ungrouped Dependabot updates once five or more of their PRs are open. The Dependabot template groups minor and patch updates and adds a 7-day cooldown.
- Release health: manifest version behind a release, a pushed bump that was never tagged, unreleased work on an old release, and a changelog missing the newest release.
- Ignore a finding with a reason (app, CLI, MCP with `--allow-actions`), per repo, for every repo, by prefix, or from a repo's `.gutcheck.json`.
- Baseline: `baseline.json` lists what every repo should have; drift is one finding per repo plus a Baseline view and `gutcheck drift`.
- Scheduled scans in the app, notifying only about new warnings and errors; `gutcheck new [--notify]` for cron or systemd timers.

## [0.22.0] - 2026-11-07

### Added

- Dependabot PRs the default branch has already overtaken are reported as superseded, with a close instead of a rebase.
- A failed CI run says when a newer run is already queued.

## [0.21.1] - 2026-11-07

### Fixed

- The `.gitattributes` template keeps Windows scripts CRLF.
- The Dependabot template adds no github-actions entry to repos without workflows.

## [0.21.0] - 2026-11-07

### Fixed

- Accurate fixes for the files GutCheck adds; no re-run offered for Dependabot Updates runs, which GitHub cannot re-run.

## [0.20.0] - 2026-11-07

### Fixed

- GutCheck run on itself: fixed what it got wrong, and its own findings.

## [0.19.0] - 2026-11-07

### Fixed

- Every finding checked against the real state of the workspace and GitHub, and the wrong ones fixed.

## [0.18.0] - 2026-11-07

### Fixed

- Fewer false alarms, from a real review of another project.

## [0.17.1] - 2026-11-06

### Fixed

- Agents connect through an unpacked copy, because AppImages cannot mount under `NoNewPrivs`.

## [0.17.0] - 2026-11-06

### Added

- Tests view: static review, existing coverage, JUnit and mutation results, and opt-in coverage and mutation runs.

## [0.16.0] - 2026-11-06

### Added

- Storage advice: where a big repo's space is, session-history cleanup, smarter logs and backups.

## [0.15.0] - 2026-11-06

### Added

- The clutter scan finds build output: cargo `target/`, `CACHEDIR.TAG` caches, pytest temp folders and packaged builds.

## [0.14.0] - 2026-11-06

### Added

- Settings > AI agents: connect GutCheck's MCP server to installed coding agents.

## [0.13.0] - 2026-11-06

### Added

- A command line and an MCP server for AI agents.

## [0.12.0] - 2026-11-06

### Added

- AI coding agent checks.

## [0.11.1] - 2026-11-06

### Fixed

- Honest previews, `~` paths, glob rulesets and spec-correct autostart.

## [0.11.0] - 2026-11-05

### Changed

- Checks aligned with GitHub's docs, OpenSSF Scorecard and git guidance.

## [0.10.1] - 2026-11-05

### Fixed

- Safer settings and actions, more accurate findings, UI races and accessibility.

## [0.10.0] - 2026-11-05

### Changed

- New logo, used for the window, tray and AppImage.

## [0.9.1] - 2026-11-05

### Fixed

- A false outdated-package report; quieter magic-number rule.

## [0.9.0] - 2026-11-05

### Added

- Launch on start-up, minimise to tray and close to tray.

## [0.8.0] - 2026-11-05

### Added

- Code quality checks: file length, magic numbers, constants and secrets.
- Releases happen automatically when the version is bumped on main.

## [0.7.1] - 2026-11-05

### Added

- Dashboard with an issue heatmap and trends over time (0.7.0).
- "Copy for LLM" report (0.6.0).
- Clutter cleaner and tidy-up advice (0.5.0).

### Fixed

- Review gaps closed, tech debt paid down, clutter removal and report output hardened (0.6.1 to 0.7.1).

## [0.4.1] - 2026-11-05

### Fixed

- Version bump only.

## [0.4.0] - 2026-11-05

### Added

- Direct actions with plan, preview and confirm.

## [0.3.0] - 2026-11-05

### Changed

- Hardened security and fewer GitHub API calls.

## [0.2.1] - 2026-11-05

### Fixed

- Test script on Node 22.

## [0.2.0] - 2026-11-05

### Added

- First release: health checks for every git repo in a folder.

[Unreleased]: https://github.com/asafelobotomy/gutcheck/compare/v0.38.4...HEAD
[0.38.4]: https://github.com/asafelobotomy/gutcheck/compare/v0.38.3...v0.38.4
[0.38.3]: https://github.com/asafelobotomy/gutcheck/compare/v0.38.2...v0.38.3
[0.38.2]: https://github.com/asafelobotomy/gutcheck/compare/v0.38.1...v0.38.2
[0.38.1]: https://github.com/asafelobotomy/gutcheck/compare/v0.38.0...v0.38.1
[0.38.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.37.1...v0.38.0
[0.37.1]: https://github.com/asafelobotomy/gutcheck/compare/v0.37.0...v0.37.1
[0.37.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.36.0...v0.37.0
[0.36.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.35.1...v0.36.0
[0.35.1]: https://github.com/asafelobotomy/gutcheck/compare/v0.35.0...v0.35.1
[0.35.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.34.0...v0.35.0
[0.34.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.33.0...v0.34.0
[0.33.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.32.0...v0.33.0
[0.32.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.31.0...v0.32.0
[0.31.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.30.0...v0.31.0
[0.30.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.28.1...v0.29.0
[0.28.1]: https://github.com/asafelobotomy/gutcheck/compare/v0.28.0...v0.28.1
[0.28.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.27.1...v0.28.0
[0.27.1]: https://github.com/asafelobotomy/gutcheck/compare/v0.27.0...v0.27.1
[0.27.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.26.1...v0.27.0
[0.26.1]: https://github.com/asafelobotomy/gutcheck/compare/v0.26.0...v0.26.1
[0.26.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.24.2...v0.25.0
[0.24.2]: https://github.com/asafelobotomy/gutcheck/compare/v0.24.1...v0.24.2
[0.24.1]: https://github.com/asafelobotomy/gutcheck/compare/v0.24.0...v0.24.1
[0.24.0]: https://github.com/asafelobotomy/gutcheck/compare/v0.23.0...v0.24.0
