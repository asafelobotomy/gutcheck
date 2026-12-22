#!/usr/bin/env node
// GutCheck command line. Same scans, report and actions as the app; also starts the MCP server.
// Run with node (`node src/cli.js ...`, or `gutcheck ...` once linked) or from the AppImage
// (`GutCheck.AppImage --cli ...`, `GutCheck.AppImage --mcp`).

// Set by entry.js to run as plain Node; the programs GutCheck starts (an Electron editor, say) must not get it.
delete process.env.ELECTRON_RUN_AS_NODE;

const { createEngine } = require('./engine');
const { printable: P, termSafe, jsonSafe } = require('./util');
const { summarizeLocalOnly } = require('./local-only');
const { version } = require('../package.json');
const { HELP, parseArgs, usageError, commandHelp, parseValue, nearest } = require('./cli-args');
const { icon, kb, printRepos, printRemote, printFindings, printRepoDetail, printClutter, printQuality, printActions, printHistory, printGitHubList } = require('./cli-print');
const { runUq, UQ_COMMANDS } = require('./cli-uq');

// gutcheck fix <repo> all: every automatic fix in run order; --yes runs them (each plan in turn).
async function fixAll(engine, repo, f, out, err) {
  const p = await engine.plan({ items: [{ repo, all: true }] });
  if (!p.ok) { err(`gutcheck: ${p.error}`); return 1; }
  const plans = p.plans.filter((x) => x.ok);
  for (const x of p.plans.filter((y) => !y.ok)) err(`gutcheck: ${x.error}`);
  plans.forEach((x, i) => { out(`${i + 1}. ${x.title}  (risk: ${x.risk})`); x.commands.forEach((c) => out(`     $ ${c}`)); });
  for (const d of (p.decisions || []).flatMap((r) => r.decisions)) {
    out(`\nYour call: ${d.title}`);
    for (const c of d.choices) out(`  - ${c.label}${c.fields ? ` (needs ${c.fields.join(', ')})` : ''}`);
    out(`  Run it yourself: gutcheck fix ${repo} ${d.finding}${d.choices[0].fields ? d.choices[0].fields.map((k) => ` ${k}="..."`).join('') : ''}`);
  }
  if (p.held) {
    out('\nNot run on its own: it runs the repo\'s own code. Read it, then fix it on its own if you trust it.');
    for (const x of p.held) { out(`  - ${x.title}  (risk: ${x.risk})`); for (const w of x.warnings) out(`      ${w}`); }
  }
  if (!plans.length) { out('Nothing to fix automatically.'); return 0; }
  if (!f.yes) { out('\nNothing was run. Add --yes to run exactly these commands, in this order.'); return 0; }
  const confirm = Object.fromEntries(plans.filter((x) => x.confirmName).map((x) => [x.token, f.confirm]));
  if (Object.keys(confirm).length && f.confirm !== plans.find((x) => x.confirmName).confirmName) { err(`gutcheck: some steps are dangerous: add --confirm ${plans.find((x) => x.confirmName).confirmName}`); return 1; }
  const r = await engine.apply({ tokens: plans.map((x) => x.token), confirm });
  for (const x of r.results) { out(`${x.ok ? 'ok     ' : x.skipped ? 'SKIPPED' : 'FAILED '}  ${x.title || ''}`); if (x.error) err(`gutcheck: ${x.error}`); }
  return r.ok ? 0 : 1;
}

// gutcheck fix --all <finding|action> [key=value...]: the same fix in every repo that has the finding
// (or, for an action, every repo), previewed together; skipped repos are listed with the reason.
// --yes runs them: one result per repo, and a failure in one repo does not stop the others.
async function fixBulk(engine, rest, f, out, err) {
  const [what, ...kv] = rest;
  if (!what || what === 'all') { err('gutcheck: usage: gutcheck fix --all <finding-id | action-type> [key=value...]'); return 1; }
  const params = Object.fromEntries(kv.map((p) => p.split(/=(.*)/s)).filter(([k]) => k).map(([k, v]) => [k, parseValue(k, v ?? '')]));
  const isAction = Object.prototype.hasOwnProperty.call(engine.actions().actions, what);
  const p = await engine.plan({ items: [isAction ? { all: true, action: { ...params, type: what } } : { all: true, finding: what, params }] });
  if (!p.ok) {
    const near = /^No repo has the finding/.test(p.error) && nearest(what, [...new Set(((await engine.findings({ limit: 1000 })).findings || []).map((x) => x.id)), ...Object.keys(engine.actions().actions)]);
    err(`gutcheck: ${p.error}${near ? ` Did you mean ${P(near)}?` : ''}`);
    return 1;
  }
  out(`${p.bulk.title}  (risk: ${p.bulk.risk})`);
  for (const x of p.plans) {
    out(`\n${x.repo}: ${x.title}`);
    x.commands.forEach((c) => out(`  $ ${c}`));
    (x.previews || []).forEach((d) => out(`\n${d.replace(/^/gm, '    ')}\n`)); // a file's content or the exact diff
    (x.warnings || []).forEach((w) => out(`  ! ${w}`));
  }
  const skipped = require('./bulk').groupSkipped(p.skipped);
  if (skipped.length) out(`\nSkipped ${p.skipped.length}:`);
  for (const s of skipped) out(`  ${s.repos.join(', ')}: ${s.reason}`);
  if (!p.plans.length) { out('\nNothing to run.'); return 0; }
  if (!f.yes) { out(`\nNothing was run. Add --yes to run these in ${p.plans.length === 1 ? 'that repo' : `all ${p.plans.length} repos`}.`); return 0; }
  const r = await engine.apply({ tokens: p.plans.map((x) => x.token) });
  out('');
  for (const x of r.results) { out(`${x.ok ? 'ok     ' : x.skipped ? 'SKIPPED' : 'FAILED '}  ${x.repo || ''}: ${x.title || ''}`); if (x.error) err(`gutcheck: ${x.repo ? `${x.repo}: ` : ''}${x.error}`); }
  const failed = r.results.filter((x) => !x.ok).length;
  out(`\n${r.results.length - failed} done${failed ? `, ${failed} not done` : ''}.`);
  return r.ok ? 0 : 1;
}

// gutcheck secrets: the status table, or --backup [--yes], --verify, --skip <path> <reason...>.
// Names come from the filesystem (a cloned repo picks its own), so every one goes through P (printable).
// The plan's display, warnings, note and results come escaped from the controller and print as they are.
async function secretsCmd(engine, f, rest, out, err, json) {
  const fail = (r) => { err(`gutcheck: ${P(r.error)}`); return 1; };
  if (Object.prototype.hasOwnProperty.call(f, 'skip')) {
    const r = await engine.secretsSkip(typeof f.skip === 'string' ? f.skip : '', rest.join(' '));
    if (!r.ok) return fail(r);
    out(`Not backing up ${P(f.skip)}: ${P(rest.join(' '))}`);
    return 0;
  }
  if (f.verify) {
    const r = await engine.secretsVerify();
    if (!r.ok) return fail(r);
    if (f.json) json(r); else out(`Checked ${r.checked}: ${r.missing} missing from the password manager, ${r.mismatch} with a different key.`);
    return 0;
  }
  const list = await engine.secrets();
  if (!list.ok) return fail(list);
  if (!f.backup) {
    if (f.json) { json(list); return 0; }
    out(list.linked ? `Password manager: ${P(list.tool)}\n` : 'No password manager linked: link one in the GutCheck app (Secrets > Password manager…).\n');
    for (const x of list.items) out(`  ${x.status.padEnd(9)} ${x.kind.padEnd(5)} ${String(x.size).padStart(8)}  ${P(x.title.replace(/^gutcheck: /, ''))}${x.note ? `  (${P(x.note)})` : ''}${x.sameAs ? '  (same as a backed-up file)' : ''}`);
    if (!list.items.length) out('No secret files found.');
    for (const x of list.problems || []) out(`  warning: ${P(x.error)}`);
    return 0;
  }
  // Everything unbacked or changed that can be saved as one file; probable test keys are left to the app.
  const todo = list.items.filter((x) => x.saveable && x.confidence !== 'low' && !['backed', 'skipped'].includes(x.status));
  if (!todo.length) { out('Nothing to back up.'); return 0; }
  const p = await engine.secretsPlan(todo.map((x) => x.path));
  if (!p.ok) return fail(p);
  out(`${p.title}  (risk: ${p.risk})`);
  p.display.forEach((d) => out(`  $ ${d.text}`));
  (p.warnings || []).forEach((w) => out(`  ${w}`));
  out(`  ${p.note}`);
  if (!f.yes) { out('\nNothing was run. Add --yes to run exactly these commands.'); return 0; }
  const r = await engine.secretsApply(p.token);
  if (r.error) err(`gutcheck: ${P(r.error)}`);
  for (const x of r.results || []) out(`  ${x.ok ? 'ok    ' : 'FAILED'}  ${x.text}${x.out ? `\n    ${x.out.replace(/\n/g, '\n    ')}` : ''}`);
  if (!r.ok) return 1;
  // Exit 2: everything planned was saved, but a file asked for was left out (see its skipped: line).
  if (p.skipped) { out(`\nNot backed up: ${p.skipped === 1 ? '1 file was' : `${p.skipped} files were`} left out; see the skipped: lines above.`); return 2; }
  return 0;
}

// gutcheck github search|mine|clone|fork: the app's From GitHub view. clone and fork go plan, preview,
// then run with --yes, like fix; a clone lands in the scanned folder and nowhere else.
async function githubCmd(engine, rest, f, out, err, done) {
  const [sub, ...args] = rest;
  if (sub === 'search') {
    if (!args.join(' ').trim()) { err('gutcheck: usage: gutcheck github search <words...>'); return 1; }
    return done(await engine.github.search(args.join(' ')), printGitHubList);
  }
  if (sub === 'mine') return done(await engine.github.mine(), printGitHubList);
  const refs = args.map((x) => { const m = /^(?:https:\/\/github\.com\/)?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(x); return m ? { owner: m[1], name: m[2], kind: sub } : { bad: x }; });
  if (!refs.length || (sub === 'fork' && refs.length > 1)) { err(`gutcheck: usage: gutcheck github ${sub} <owner/name>${sub === 'clone' ? '...' : ''}`); return 1; }
  const bad = refs.find((r) => r.bad != null);
  if (bad) { err(`gutcheck: "${P(bad.bad)}" is not owner/name (or a github.com link).`); return 1; }
  const p = await engine.github.plan(refs);
  if (!p.ok) return done(p);
  const plans = p.plans.filter((x) => x.ok);
  const refused = p.plans.filter((y) => !y.ok && !y.nothing);
  for (const x of p.plans.filter((y) => y.nothing)) out(`${x.repoName}: ${x.error}`);
  for (const x of refused) err(`gutcheck: ${x.repoName ? `${x.repoName}: ` : ''}${x.error}`);
  for (const x of plans) {
    out(`${x.title}  (risk: ${x.risk})`);
    x.display.forEach((d) => out(`  $ ${d.text}`));
    (x.warnings || []).forEach((w) => out(`  ! ${w}`));
    out(`  ${x.note}\n  undo: ${x.undo}`);
  }
  if (!plans.length) return refused.length ? 1 : 0;
  if (!f.yes) { out('\nNothing was run. Add --yes to run exactly these commands.'); return 0; }
  const r = await engine.github.apply(plans.map((x) => x.token));
  for (const x of r.results) {
    out(`${x.ok ? 'ok    ' : 'FAILED'}  ${x.title || x.repoName || ''}${x.dir ? `  ->  ${x.dir}` : ''}`);
    if (x.error) err(`gutcheck: ${x.error}`);
    for (const st of x.results || []) if (!st.ok && st.out) out(`    ${st.out.replace(/\n/g, '\n    ')}`);
  }
  return r.ok && !refused.length ? 0 : 1;
}

// engineOpts: extra createEngine options (tests stub GitHub and the remote cache through it).
async function main(argv, { out: rawOut = (s) => process.stdout.write(s + '\n'), err: rawErr = (s) => process.stderr.write(s + '\n'), env = process.env, engineOpts = {} } = {}) {
  // Every line printed: repo, branch, file and PR names are someone else's text.
  const out = (s) => rawOut(termSafe(s));
  const err = (s) => rawErr(termSafe(s));
  const a = parseArgs(argv);
  const [cmd, ...rest] = a._;
  const f = a.flags;
  const bad = usageError(cmd, f, rest);
  if (bad) { err(`gutcheck: ${bad}. Try gutcheck ${cmd && !/^unknown command/.test(bad) ? `help ${P(cmd)}` : '--help'}.`); return 1; }
  if (f.version) { out(version); return 0; }
  if (!cmd || f.help || cmd === 'help') {
    const topic = cmd === 'help' ? rest[0] : cmd;
    if (!topic) { out(HELP); return cmd || f.help ? 0 : 1; }
    const h = commandHelp(topic);
    if (!h) { err(`gutcheck: no command "${P(topic)}". Try gutcheck --help.`); return 1; }
    out(h);
    return 0;
  }
  if (UQ_COMMANDS.has(cmd)) return runUq(cmd, rest, f, { out, err, rawOut, env, engineOpts });
  if (cmd === 'mcp') { await require('./mcp').start({ allowActions: !!f['allow-actions'], allowDanger: !!f['allow-danger'] }); return 0; }

  // fix is explicit, so the CLI may plan; it still runs nothing without --yes.
  const engine = createEngine({ allowActions: cmd === 'fix' || (cmd === 'github' && ['clone', 'fork'].includes(rest[0])), env, via: 'cli', ...engineOpts });
  const json = (v) => rawOut(jsonSafe(JSON.stringify(v, null, 2)));
  const scanned = async () => {
    const s = await engine.scan({ root: f.root || (cmd === 'scan' ? rest[0] : undefined), deep: !!f.deep, recordSeen: cmd === 'new', remote: f.remote ? true : f['no-remote'] ? false : undefined, onProgress: (d, t) => { if (process.stderr.isTTY) process.stderr.write(`\rScanning ${d}/${t}…`); } });
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    return s;
  };
  const done = (r, print) => {
    if (!r.ok) { err(`gutcheck: ${r.error}`); return 1; }
    if (f.json || !print) json(r); else print(r, out);
    return 0;
  };
  // --fail-on <severity>: exit 3 when any of these findings is that bad or worse (CI, cron jobs).
  const rank = { error: 0, warn: 1, info: 2 };
  const failOn = (code, list) => (code === 0 && f['fail-on'] && list.some((x) => rank[x.severity] <= rank[f['fail-on']]) ? 3 : code);

  if (cmd === 'actions') return done(engine.actions(), printActions);
  if (cmd === 'baseline') {
    if (rest[0] !== 'init') { err('gutcheck: usage: gutcheck baseline init'); return 1; }
    const r = await engine.drift({ init: true });
    out(`${r.created ? 'Created' : 'Already there'}: ${r.file}. Edit "require" and "skip" in it, then run gutcheck drift.`);
    return r.ok ? 0 : 1;
  }
  if (cmd === 'history') return done(engine.history({ limit: Number(f.limit) || 50 }), printHistory);

  if (cmd === 'remote' && f['clear-cache']) return done(await engine.remote({ clearCache: true }), (r) => out(`Cleared the remote repo cache (${kb(r.freedBytes)}).`));

  if (cmd === 'agents' && rest[0] === 'update') return require('./cli-agents').agentsUpdate({ dataDir: engine.dataDir, env, yes: !!f.yes, out, err, deps: engineOpts.agentDeps });
  // report --cached: the stored last scan, without scanning again.
  if (cmd === 'report' && f.cached) { const r = await engine.report({ repo: rest[0], cached: true, agent: !!f.agent }); if (!r.ok) return done(r); out(r.text); return 0; }

  const s = await scanned();
  if (!s.ok && cmd !== 'scan') { err(`gutcheck: ${s.error}`); return 1; }
  switch (cmd) {
    case 'scan': {
      if (!s.ok) { err(`gutcheck: ${s.error}`); return 1; }
      const code = done(await engine.repos(), printRepos);
      return f['fail-on'] ? failOn(code, (await engine.findings({ limit: 1000 })).findings || []) : code;
    }
    case 'findings': {
      const r = await engine.findings({ repo: f.repo, severity: f.severity, category: f.category, limit: Number(f.limit) || 1000 });
      if (r.ok && f.category && !r.total && !r.categories.some((c) => c.toLowerCase() === f.category.toLowerCase())) { err(`gutcheck: no category "${P(f.category)}". Categories here: ${r.categories.join(', ')}.`); return 1; }
      return failOn(done(r, printFindings), r.findings || []);
    }
    case 'new': {
      const r = await engine.fresh();
      if (!r.ok || f.json) return failOn(done(r), r.findings || []);
      if (!r.compared) { out('First scan of this workspace: nothing to compare with yet. The next run lists what is new.'); return 0; }
      if (!r.findings.length) { out('No new findings since the last scan.'); return 0; }
      r.findings.forEach((x) => out(`${icon[x.severity]} ${x.repo}: ${x.title}  [${x.id}]`));
      if (f.notify) {
        const n = require('./schedule').notification(r.findings); // warnings and errors only, as in the app
        // notify-send hands the body to the daemon as markup: workflow and branch names in it are others' text.
        if (n) await require('./exec').run('notify-send', ['--app-name=GutCheck', '--', n.title, n.body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')]);
      }
      return failOn(0, r.findings);
    }
    case 'ignore': case 'unignore': {
      const [repo, id, ...why] = f.all ? [null, ...rest] : rest;
      const r = await engine.ignore({ repo, finding: id, reason: why.join(' '), remove: cmd === 'unignore', allRepos: !!f.all });
      return done(r, (x) => out(`${cmd === 'ignore' ? `Ignoring ${x.id} in ${x.key === '*' ? 'every repo' : x.key}: ${x.reason}` : `No longer ignoring ${x.id} in ${x.key === '*' ? 'every repo' : x.key}`}  (${x.file})`));
    }
    case 'ignored': return done(await engine.ignored(), (r) => { if (!r.findings.length && !(r.inactive || []).length) out('Nothing is ignored.'); r.findings.forEach((x) => out(`${x.repo}: ${x.title}  [${x.id}]\n    ${x.from}: ${x.reason}`)); if ((r.inactive || []).length) { out('Not applied (fix or remove with gutcheck unignore):'); r.inactive.forEach((x) => out(`  ${x.repo}: ${x.rule}  ${x.why}`)); } });
    case 'drift': return done(await engine.drift(), (r) => {
      if (!r.rules) { out(r.note); return; }
      out(`Baseline: ${r.file}\n`);
      for (const x of r.rules) out(`  ${x.missing.length ? '!' : '✓'} ${x.label.padEnd(34)} ${x.ok} ok${x.missing.length ? `, missing in ${x.missing.join(', ')}` : ''}`);
    });
    case 'agents': {
      if (f.live && !f.yes) { err('gutcheck: --live starts every configured MCP server (runs their code). Add --yes to agree.'); return 1; }
      return done(await engine.agentUsage({ live: !!(f.live && f.yes) }), (r) => {
        out(`${r.sessions} sessions in the last 28 days; ${r.inventory.plugins} plugins, ${r.inventory.servers} MCP servers, ${r.inventory.skills} skills.`);
        for (const s of r.servers || []) out(`  ${s.status === 'working' ? '✓' : s.status === 'needs-auth' ? '!' : '✖'} ${s.name}: ${s.status}${s.reason ? ` (${s.reason})` : ''}`);
        for (const x of r.items) out(`${icon[x.severity]} ${x.title}\n    ${x.detail}${x.fix ? `\n    Fix in the app (Settings > AI agents > Check usage) or: ${x.fix.type === 'permissions-prune' ? `gutcheck fix ${x.repo} permissions-prune hashes=${x.fix.hashes.join(',')}` : x.fix.label}` : ''}`);
        if (!r.items.length) out('Everything you have set up was used, and nothing is broken.');
        if (r.note) out(r.note);
        require('./cli-agents').staleOffer(engine.dataDir, env).forEach((l) => out(l));
      });
    }
    case 'repo': return done(await engine.repoDetail({ repo: rest[0] }), printRepoDetail);
    case 'remote': return done(await engine.remote(), printRemote);
    case 'report': { const r = await engine.report({ repo: rest[0], agent: !!f.agent }); if (!r.ok) return done(r); out(r.text); return 0; }
    case 'clutter': return done(await engine.clutter({ repos: rest }), printClutter);
    case 'quality': return done(await engine.quality({ repos: rest }), printQuality);
    case 'github': return githubCmd(engine, rest, f, out, err, done);
    case 'tests': return done(await engine.tests({ repos: rest }), (r) => r.repos.forEach((x) => { out(`\n${x.name}: ${x.testCases} tests in ${x.testFiles} files${x.results && x.results.coverage ? `, coverage ${x.results.coverage.percent}%` : ''}${x.results && x.results.mutation ? `, mutation score ${x.results.mutation.score}%` : ''}`); (x.advice || []).forEach((a) => out(`  ${icon[a.severity]} ${a.title}${a.fix ? `  (gutcheck fix ${x.name} tests-run kind=${a.fix.kind}${a.fix.stack ? ` stack=${a.fix.stack}` : ''})` : ''}\n      ${String(a.detail).slice(0, 300)}`)); }));
    case 'secrets': return secretsCmd(engine, f, rest, out, err, json);
    case 'local-only': return done(await engine.localOnly(), (r) => { if (!r.repos.length) out('No repo holds work that exists only on this machine.'); r.repos.forEach((x) => out(`${P(x.repo)}: ${summarizeLocalOnly(x)}`)); });
    case 'workspace': return done(await engine.workspace(), (r) => r.advice.forEach((x) => out(`${icon[x.severity]} ${x.title}\n    ${x.detail}${x.ref ? `\n    Source: ${x.ref}` : ''}`)));
    case 'fix': {
      if (f.all) return fixBulk(engine, rest, f, out, err);
      const [repo, what, ...kv] = rest;
      if (!repo || !what) { err('gutcheck: usage: gutcheck fix <repo> <finding-id | action-type> [key=value...]'); return 1; }
      if (what === 'all') return fixAll(engine, repo, f, out, err);
      const isAction = Object.prototype.hasOwnProperty.call(engine.actions().actions, what);
      const params = Object.fromEntries(kv.map((p) => p.split(/=(.*)/s)).filter(([k]) => k).map(([k, v]) => [k, parseValue(k, v ?? '')]));
      const p = await engine.plan({ items: [isAction ? { repo, action: { type: what, ...params } } : { repo, finding: what, params }] });
      if (!p.ok) return done(p);
      const plan = p.plans[0];
      if (!plan.ok) {
        // A mistyped finding id or action: name the closest of this repo's findings and the actions.
        const ids = /^No finding /.test(plan.error || '') && ((await engine.findings({ repo, limit: 1000 })).findings || []).map((x) => x.id);
        const near = ids && nearest(what, [...ids, ...Object.keys(engine.actions().actions)]);
        err(`gutcheck: ${plan.error}${ids ? `${near ? ` Did you mean ${P(near)}?` : ''} See its findings: gutcheck repo ${P(repo)}. Actions: gutcheck actions.` : ''}`);
        return 1;
      }
      out(`${plan.title}  (risk: ${plan.risk}, ${plan.repo})`);
      plan.commands.forEach((c) => out(`  $ ${c}`));
      (plan.previews || []).forEach((d) => out(`\n${d.replace(/^/gm, '    ')}\n`)); // a file's content or the exact diff
      (plan.warnings || []).forEach((w) => out(`  ! ${w}`));
      if (plan.undo) out(`  undo: ${plan.undo}`);
      if (!f.yes) { out('\nNothing was run. Add --yes to run exactly these commands.'); return 0; }
      if (plan.confirmName && f.confirm !== plan.confirmName) { err(`gutcheck: dangerous action: add --confirm ${plan.confirmName}`); return 1; }
      const r = await engine.apply({ tokens: [plan.token], confirm: plan.confirmName ? { [plan.token]: f.confirm } : {} });
      for (const x of r.results) { if (x.error) err(`gutcheck: ${x.error}`); for (const st of x.steps) out(`  ${st.ok ? 'ok' : 'FAILED'}  ${st.cmd}${st.output ? `\n    ${st.output.replace(/\n/g, '\n    ')}` : ''}`); }
      return r.ok ? 0 : 1;
    }
    default: err(`gutcheck: unknown command "${cmd}". Try gutcheck --help.`); return 1;
  }
}

if (require.main === module) {
  const diag = require('./diag');
  // `gutcheck findings | head` closes the pipe early: stop quietly instead of throwing EPIPE.
  for (const st of [process.stdout, process.stderr]) st.on('error', (e) => { if (e && e.code === 'EPIPE') process.exit(0); throw e; });
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { diag.recordCrash(e); process.stderr.write(`gutcheck: ${e && e.stack}\n`); process.exitCode = 1; });
}

module.exports = { main, parseArgs, parseValue };
