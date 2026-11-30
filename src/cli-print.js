// How the command line shows each result. Every line goes through the caller's out(), which makes it
// safe for a terminal: repo, branch, file and PR names are someone else's text.

const icon = { error: '✖', warn: '!', info: '·' };
const kb = (n) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.round((n || 0) / 1024)} KB`);
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const clip = (s, n = 300) => { const t = String(s == null ? '' : s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

function printRepos(r, out) {
  out(`${r.root}: ${r.count} repos, average health ${r.averageScore ?? '-'}/100\n`);
  for (const x of r.repos) {
    if (x.error) { out(`  ${x.name.padEnd(28)} scan failed: ${x.error}`); continue; }
    const git = [x.dirty ? `${x.dirty} uncommitted` : '', x.ahead ? `${x.ahead} unpushed` : '', x.behind ? `${x.behind} behind` : ''].filter(Boolean).join(', ');
    const tag = x.source === 'remote' ? ` [remote${x.partial ? ', GitHub checks only' : ''}]` : '';
    out(`  ${x.grade} ${String(x.score).padStart(3)}  ${x.name.padEnd(28)} ${x.errors}E ${x.warnings}W ${x.info}I${git ? `  (${git})` : ''}${tag}`);
  }
}

function printRemote(r, out) {
  const st = r.status;
  if (!st || !st.ran) out('Remote repos are off. Turn them on in the app\'s Settings, or pass --remote.');
  else if (st.error) out(`Remote repos not checked: ${st.error}`);
  else {
    out(`${plural(st.included, 'remote repo')} checked${st.cloned ? `, ${st.cloned} downloaded or updated` : ''}.`);
    if (st.excluded.length) { out('Left out:'); st.excluded.forEach((x) => out(`  ${x.owner}/${x.name}: ${x.why}`)); }
  }
  out(`Cache: ${kb(r.cacheBytes)}`);
}

const findingLine = (f, repo) => `  ${icon[f.severity]} ${f.title}  [${f.id}]${f.fix ? `  fix: gutcheck fix ${repo} ${f.id}` : ''}`;

function printFindings(r, out) {
  let last = null;
  for (const f of r.findings) {
    if (f.repo !== last) { out(`\n${f.repo}`); last = f.repo; }
    out(findingLine(f, f.repo));
    if (f.detail) out(`      ${clip(f.detail)}`);
  }
  out(`\n${r.total} finding(s)${r.total > r.findings.length ? `, first ${r.findings.length} shown (--limit)` : ''}.`);
}

// gutcheck repo <name>: the header line as in scan, then git state, PRs, failed runs and every finding.
function printRepoDetail(r, out) {
  out(`${r.name}  ${r.grade} ${r.score}/100  ${r.errors}E ${r.warnings}W ${r.info}I`);
  out(`  ${r.path}${r.remote ? `  (github.com/${r.remote})` : ''}`);
  const g = r.git || {};
  const state = [g.branch ? `on ${g.branch}` : 'detached HEAD', g.dirty ? `${g.dirty} uncommitted` : '', g.ahead ? `${g.ahead} unpushed` : '', g.behind ? `${g.behind} behind` : ''].filter(Boolean).join(', ');
  if (r.source !== 'remote') out(`  git: ${state}`);
  const prs = Array.isArray(r.prs) ? r.prs : [];
  if (prs.length) { out(`\nOpen pull requests (${prs.length})`); prs.slice(0, 20).forEach((p) => out(`  #${p.number} ${clip(p.title, 100)}${p.isDraft ? ' (draft)' : ''}${p.headRefName ? `  from ${p.headRefName}` : ''}`)); }
  const runs = Array.isArray(r.failedRuns) ? r.failedRuns : [];
  if (runs.length) { out(`\nFailed CI runs (${runs.length})`); runs.slice(0, 10).forEach((x) => out(`  ✖ ${clip(x.workflowName || 'workflow', 80)}${x.headBranch ? ` on ${x.headBranch}` : ''}${x.streak > 1 ? `, ${x.streak} runs in a row` : ''}`)); }
  out(r.findings.length ? `\nFindings (${r.findings.length})` : '\nNo findings.');
  for (const f of r.findings) { out(findingLine(f, r.name)); if (f.detail) out(`      ${clip(f.detail)}`); }
  if (r.ignored && r.ignored.length) { out(`\nIgnored (${r.ignored.length})`); r.ignored.forEach((x) => out(`  ${x.title || x.id}  [${x.id}]\n      ${x.from}: ${clip(x.reason, 160)}`)); }
}

function printClutter(r, out) {
  for (const x of r.repos) {
    out(`\n${x.name}: ${x.count ? `${plural(x.count, 'item')}, ${kb(x.totalSize)}` : 'no clutter'}${x.truncated ? ' (list cut short)' : ''}`);
    for (const i of x.items || []) out(`  ${i.mode === 'delete' ? 'delete' : i.mode === 'trash' ? 'trash ' : 'keep  '} ${kb(i.size).padStart(7)}  ${i.path}${i.kind === 'dir' ? '/' : ''}  ${i.reason}${i.confidence === 'low' ? ' (check first)' : ''}`);
    for (const a of x.advice || []) out(`  ${icon[a.severity]} ${a.title}${a.fix ? `  fix: gutcheck fix ${x.name} ${a.id}` : ''}\n      ${clip(a.detail)}`);
  }
  if (!r.repos.length) out('No repos to check.');
}

function printQuality(r, out) {
  for (const x of r.repos) {
    const langs = (x.languages || []).slice(0, 4).map((l) => `${l.lang} ${l.lines}`).join(', ');
    out(`\n${x.name}: ${plural(x.files, 'file')}, ${x.lines} lines${langs ? ` (${langs})` : ''}; ${x.sourceFiles} source, ${x.testFiles} test`);
    if (x.loc && x.loc.overCount) out(`  ${plural(x.loc.overCount, 'file')} over ${x.loc.max} lines: ${x.loc.over.slice(0, 5).map((o) => `${o.path} (${o.measured ?? o.lines})`).join(', ')}`);
    if (x.markers && x.markers.total) out(`  ${x.markers.total} TODO/FIXME/HACK markers`);
    if (x.debugCount) out(`  ${plural(x.debugCount, 'debug statement')}`);
    if (x.secretCount) out(`  ${plural(x.secretCount, 'possible secret')} in source (locations only: gutcheck quality ${x.name} --json)`);
    for (const a of x.advice || []) out(`  ${icon[a.severity]} ${a.title}\n      ${clip(a.detail)}`);
  }
  if (!r.repos.length) out('No repos to check.');
}

function printActions(r, out) {
  for (const [type, a] of Object.entries(r.actions)) {
    out(`${type.padEnd(22)} ${a.about}${a.risk ? `  (risk: ${a.risk})` : ''}`);
    for (const [k, v] of Object.entries(a.params || {})) out(`  ${k}=  ${Array.isArray(v) ? v.join(' | ') : v}`);
  }
  out('\nUse: gutcheck fix <repo> <action> [key=value...]   (a,b,c for a list)');
}

function printHistory(r, out) {
  if (!r.entries.length) { out('GutCheck has not changed anything yet.'); return; }
  r.entries.forEach((e) => out(`${e.ts}  ${e.ok ? 'ok    ' : 'FAILED'}  ${e.repo}: ${e.title}${e.via ? `  (${e.via})` : ''}`));
}

// github search / mine: one line each, with where it is cloned already.
function printGitHubList(r, out) {
  if (r.login) out(`Your repos on GitHub (${r.login}): ${r.repos.length}\n`);
  else if (r.total != null) out(`${r.total} match${r.total === 1 ? '' : 'es'} on GitHub${r.total > r.repos.length ? `, best ${r.repos.length} shown` : ''}\n`);
  for (const x of r.repos) {
    const tags = [x.isPrivate ? 'private' : '', x.isFork ? 'fork' : '', x.isArchived ? 'archived' : '', x.empty ? 'empty' : '', x.mine && !r.login ? 'yours' : ''].filter(Boolean).join(', ');
    const stars = x.stars != null ? `★${String(x.stars).padStart(6)}  ` : '';
    out(`  ${stars}${`${x.owner}/${x.name}`.padEnd(40)}${x.language ? ` ${x.language}` : ''}${tags ? ` [${tags}]` : ''}${x.here ? `  cloned: ${x.here}` : ''}`.trimEnd());
    if (x.description) out(`      ${clip(x.description, 160)}`);
  }
  if (!r.repos.length) out('Nothing found.');
  else out(`\nClone one: gutcheck github clone owner/name    Fork one: gutcheck github fork owner/name`);
}

module.exports = { icon, kb, printRepos, printRemote, printFindings, printRepoDetail, printClutter, printQuality, printActions, printHistory, printGitHubList };
