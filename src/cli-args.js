// The command line's words: the help text, parsing, and the checks that turn a typo into an error
// (with the nearest real word) before anything is scanned or run.

const { printable: P } = require('./util');
const { version } = require('../package.json');
const { UQ_COMMANDS, HELP_LINES: UQ_HELP } = require('./cli-uq');

const HELP = `GutCheck ${version}: health checks for every git repo in a folder.

Usage: gutcheck <command> [options]      gutcheck help <command> shows one command

  scan [folder]                 scan and list repos, worst first (default folder: the last one scanned here, else the app's)
  new [--notify]                scan, then list only findings that were not there last scan; --notify
                                also shows a desktop notification (for a cron job or systemd timer)
  findings                      every finding; filter with --repo, --severity error|warn|info, --category
  repo <name>                   one repo in full: git state, open PRs, failed CI runs, findings
  report [repo] [--cached] [--agent]
                                the Markdown fix plan ("Copy for LLM"); --cached builds it from the
                                last scan without scanning again; --agent starts it with a brief for
                                a coding agent fixing that repo (branch, one draft PR, no settings)
  clutter [repo...]             caches, temp files, stray env files (read-only)
  quality [repo...]             code-quality scan (read-only)
  tests [repo...]               test review: missing, skipped and assertion-free tests, CI gaps,
                                coverage and mutation results (read-only); run them with
                                fix <repo> tests-run kind=coverage|mutation --yes
  workspace                     workspace and machine advice (git config, disk, AI agent setup)
  local-only                    repos holding work that exists only on this machine
  remote [--clear-cache]        your GitHub repos not cloned in this folder: which were checked, which
                                were left out and why, and the cache size; --clear-cache deletes
                                GutCheck's copies of them. Turn remote repos on in the app's Settings
  github search <words...>      search GitHub for a repo to clone, best match first
  github mine                   your own GitHub repos, and which are cloned here already
  github clone <owner/name...>  plan cloning repos into the scanned folder; add --yes to run it
  github fork <owner/name>      plan forking a repo to your account and cloning the fork; --yes runs it
  secrets                       secret files that exist only on this machine (env files, keys,
                                credentials in your home folder) and whether they are backed up
  secrets --backup [--yes]      preview copying every unbacked or changed one into the password
                                manager linked in the app; --yes runs it (exit 2 if a file
                                was left out because its vault item is taken)
  secrets --verify              check the backed-up items are still in the password manager
  secrets --skip <path> <reason...>
                                don't back up that file (shown as skipped, with the reason)
  actions                       actions that fix accepts, with parameters
  fix <repo> <finding|action> [key=value...]
                                plan a fix and show the exact commands; add --yes to run them
                                (and --confirm <repo name> for dangerous ones)
  fix --all <finding|action> [key=value...]
                                the same fix in every repo that has that finding (an action: every
                                repo), in one preview; repos where it can't apply are listed with the
                                reason. --yes runs it repo by repo (one failure does not stop the
                                rest), pacing GitHub API calls by the rate limit
  fix <repo> all                every automatic fix for the repo in run order, and the choices
                                only you can make (commit message, PRs...) with how to make them
  ignore <repo> <finding> <reason...>
                                accept a finding: it leaves the score and report, shown with the
                                reason (--all for every repo, a trailing * matches a prefix)
  unignore <repo> <finding>     stop ignoring it (--all for an every-repo ignore)
  ignored                       every ignored finding and why
  drift                         compare every repo with your baseline (baseline.json)
  baseline init                 create a starting baseline.json to edit
  agents usage [--live --yes]   which skills, plugins and MCP servers your agents use (reads only tool
                                names from Claude Code's transcripts); --live --yes also starts each
                                MCP server once to see whether it works
  agents update [--yes]         re-register GutCheck's MCP server with agents that still run an older
                                copy than the one installed (run it from the AppImage)
  history [--limit n]           changes GutCheck has made
  mcp [--allow-actions [--allow-danger]]
                                run as an MCP server on stdio (read-only unless --allow-actions;
                                dangerous fixes also need --allow-danger)
${UQ_HELP}

Options: --root <folder>  --deep  --json  --yes  --confirm <name>  --limit <n>  -h, --help  -V, --version
--yes plans and runs in one go, without stopping at the preview: leave it off to read the commands first.
         --remote / --no-remote  include or leave out GitHub repos not cloned here, for this run
         --fail-on error|warn|info  scan, findings and new exit 3 when a finding is that bad or worse (for CI)

Exit codes: 0 done, 1 error or bad usage, 2 secrets backup left a file out, 3 --fail-on matched.
`;

// Everything the command line takes. A typo (--yess, "findigs") is an error before anything is scanned
// or run, never a silent preview or a full scan followed by "unknown command".
const COMMANDS = [...UQ_COMMANDS, 'help', 'mcp', 'scan', 'new', 'findings', 'repo', 'report', 'clutter', 'quality', 'tests', 'workspace', 'local-only', 'remote', 'github', 'secrets', 'actions', 'fix', 'ignore', 'unignore', 'ignored', 'drift', 'baseline', 'history', 'agents'];
const SUBCOMMANDS = { github: ['search', 'mine', 'clone', 'fork'], baseline: ['init'], agents: ['usage', 'update'] };
const VALUE_FLAGS = ['root', 'repo', 'severity', 'category', 'confirm', 'limit', 'skip', 'fail-on', 'workspace', 'hours', 'add-workspace', 'remove-workspace'];
const FLAGS = [...VALUE_FLAGS, 'json', 'deep', 'yes', 'all', 'notify', 'help', 'version', 'remote', 'no-remote', 'clear-cache', 'backup', 'verify', 'live', 'cached', 'agent', 'allow-actions', 'allow-danger', 'uq', 'off', 'security', 'show'];
const SHORT = { h: 'help', V: 'version', v: 'version' };
const SEVERITIES = ['error', 'warn', 'info'];

// Edit distance, for "did you mean". Words here are short, so the plain table is fine.
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); // swapped letters
    }
  }
  return d[a.length][b.length];
}
// The closest word, when it is close enough to be a typo (a third of its letters, at least one).
function nearest(word, words) {
  const w = String(word).toLowerCase();
  let best = null;
  for (const c of words) { const n = distance(w, c); if (n <= Math.max(1, Math.floor(c.length / 3)) && (!best || n < best.n)) best = { c, n }; }
  return best && best.c;
}
const suggest = (word, words, prefix = '') => { const n = nearest(word, words); return n ? ` (did you mean ${prefix}${n}?)` : ''; };

function parseArgs(argv) {
  const o = { _: [], flags: {} };
  let rest = false; // after "--" every word is a plain argument
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (rest || a === '-' || !a.startsWith('-')) { o._.push(a); continue; }
    if (a === '--') { rest = true; continue; }
    if (!a.startsWith('--')) { // -h, -V; anything else is kept as given so the check can name it
      o.flags[SHORT[a.slice(1)] || a.slice(1)] = true;
      continue;
    }
    const [k, inline] = a.slice(2).split(/=(.*)/s);
    if (VALUE_FLAGS.includes(k)) o.flags[k] = inline !== undefined ? inline : argv[++i];
    else o.flags[k] = true;
  }
  return o;
}

function usageError(cmd, f, rest = []) {
  const bad = Object.keys(f).find((k) => !FLAGS.includes(k));
  if (bad != null) return `unknown option ${bad.length === 1 ? '-' : '--'}${P(bad)}${suggest(bad, FLAGS, '--')}`;
  const empty = VALUE_FLAGS.find((k) => k in f && (typeof f[k] !== 'string' || !f[k] || f[k].startsWith('--')));
  if (empty) return `--${empty} needs a value`;
  if (f.severity && !SEVERITIES.includes(f.severity)) return '--severity is error, warn or info';
  if (f['fail-on'] && !SEVERITIES.includes(f['fail-on'])) return '--fail-on is error, warn or info';
  if ('limit' in f && !/^[1-9]\d*$/.test(f.limit)) return '--limit is a whole number above 0';
  if (cmd && !COMMANDS.includes(cmd)) return `unknown command "${P(cmd)}"${suggest(cmd, COMMANDS)}`;
  const subs = SUBCOMMANDS[cmd];
  if (subs && !f.help && cmd !== 'help') {
    if (!rest[0]) return `${cmd} needs one of: ${subs.join(', ')}`;
    if (!subs.includes(rest[0])) return `unknown ${cmd} command "${P(rest[0])}"${suggest(rest[0], subs)}`;
  }
  return null;
}

// gutcheck help <command>: that command's lines from the help text (its entry and continuation lines).
function commandHelp(cmd) {
  const lines = HELP.split('\n');
  const out = [];
  let on = false;
  for (const l of lines) {
    const entry = /^ {2}(\S+)/.exec(l);
    if (entry) on = entry[1] === cmd;
    else if (!/^ {3,}\S/.test(l)) on = false;
    if (on) out.push(l);
  }
  return out.length ? `Usage: gutcheck ${cmd} ...\n\n${out.join('\n')}\n\nOptions for every command: gutcheck --help` : null;
}

// key=value pairs for fix: numbers and booleans are converted, a,b,c becomes a list for list params.
const LIST_PARAMS = new Set(['branches', 'paths', 'entries', 'hashes', 'parts']);
function parseValue(k, v) {
  if (LIST_PARAMS.has(k)) return v.split(',').map((x) => x.trim()).filter(Boolean);
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

module.exports = { HELP, COMMANDS, FLAGS, parseArgs, usageError, commandHelp, parseValue, nearest };
