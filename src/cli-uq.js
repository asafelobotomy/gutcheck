// Commands for desktops that show GutCheck outside its window (uQ's bar icon, uQportal's Git menu,
// Bindle's Developer profile). None of them scans the workspace: status reads the last scan, menu
// reads one folder with local git, plan and apply work on one repo or one clone.

const { createEngine } = require('./engine');
const { dataDir } = require('./paths');
const { readStatus } = require('./uq-status');
const { jsonSafe } = require('./util');

const UQ_COMMANDS = new Set(['status', 'menu', 'plan', 'apply', 'setup', 'quick', 'dots']);

const HELP_LINES = `  status                        the last scan in brief (no scan, no network), with the GitHub API
                                calls left at that scan and their reset time; --security lists
                                only secret and credential findings
  dots <folder>                 one git state word per repo directly inside <folder> (clean, changed,
                                ahead, behind, conflict) for file managers' folder views; local git only
  menu <folder>                 a folder's git state and the Git menu entries that fit it (for file
                                managers; local git only)
  plan <folder> <action-json>   preview one action on the repo holding <folder>, or a clone into it
                                ({"type":"clone","repo":"owner/name"}); prints a token for apply
  apply <token>                 run that preview, only if its commands are still the same (5 minutes);
                                --confirm <repo name> for dangerous ones
  setup --uq [--workspace <folder>] [--hours N] [--off] [--show]
                                GutCheck on the uQ desktop: workspace folder, tray icon off (uQ's bar
                                shows it), a systemd user timer for scheduled scans
  setup --uq --add-workspace <folder> | --remove-workspace <folder>
                                one more folder whose repos join every scan of the workspace (up to 10)
  quick fetch|pull|push <folder> [--notify]
                                run a safe step on the repo holding <folder> at once (file managers'
                                right-click menus); anything that needs a preview is refused`;

function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

// notify-send hands the body to the daemon as markup: repo and branch names in it are others' text.
const notify = (title, body) => require('./exec').run('notify-send', ['--app-name=GutCheck', '--', title, String(body).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')]).catch(() => null);

async function runUq(cmd, rest, f, { out, err, rawOut, env, engineOpts = {} }) {
  const json = (v) => rawOut(jsonSafe(JSON.stringify(v, null, 2)));
  const dir = dataDir(env);
  const fail = (e) => { if (f.json) json({ ok: false, error: e }); else err(`gutcheck: ${e}`); return 1; };

  if (cmd === 'status') {
    const s = readStatus(dir);
    if (!s) { if (f.json) json({ ok: true, scanned: false }); else out('No scan yet. Run gutcheck scan <folder>, or open GutCheck.'); return 0; }
    if (f.security) { const v = { ok: true, scanned: true, ts: s.ts, findings: s.security }; if (f.json) json(v); else s.security.forEach((x) => out(`${x.severity === 'error' ? '✖' : '!'} ${x.repo}: ${x.title}`)); return 0; }
    if (f.json) { json({ ok: true, scanned: true, ...s }); return 0; }
    out(`${s.root}: ${s.count} repos, average health ${s.averageScore ?? '-'}/100, scanned ${ago(s.ts)}`);
    out(`${s.errors} errors, ${s.warnings} warnings${s.readyPrs ? `, ${s.readyPrs} pull requests ready to merge` : ''}`);
    if (s.localOnly.length) out(`Work only on this machine: ${s.localOnly.join(', ')}`);
    s.attention.forEach((x) => out(`  ${x.severity === 'error' ? '✖' : '!'} ${x.repo}: ${x.title}`));
    const rl = require('./bulk').rateLine(s.rate);
    if (rl) out(rl);
    return 0;
  }

  if (cmd === 'menu') {
    if (!rest[0]) return fail('usage: gutcheck menu <folder> [--json]');
    const r = await require('./uq-menu').menu(rest[0], dir);
    if (!r.ok) return fail(r.error);
    if (f.json) { json(r); return 0; }
    out(r.repo ? `${r.name}: ${r.state}` : `${r.folder}: not a git repo`);
    let group = null;
    for (const e of r.entries) {
      if (e.group !== group) { group = e.group; if (group) out(`  ${group}:`); }
      out(`${group ? '    ' : '  '}${e.label}${e.enabled === false ? '  (nothing to do)' : ''}`);
    }
    return 0;
  }

  if (cmd === 'dots') {
    if (!rest[0]) return fail('usage: gutcheck dots <folder> [--json]');
    const r = await require('./uq-dots').dots(rest[0]);
    if (!r.ok) return fail(r.error);
    if (f.json) json(r); else Object.entries(r.repos).forEach(([n, x]) => out(`${x.state.padEnd(8)} ${n}`));
    return 0;
  }

  if (cmd === 'setup') {
    if (!f.uq) return fail('usage: gutcheck setup --uq [--workspace <folder>] [--hours N] [--off] [--show]');
    const U = require('./uq-setup');
    if (f.show) { const v = U.showUq({ dataDir: dir, env }); if (f.json) json(v); else out(`Workspace: ${v.workspace || '(none)'}; scans ${v.timer ? `every ${v.hours} h` : 'off'}`); return 0; }
    if (f['add-workspace'] || f['remove-workspace']) {
      const c = U.changeUqRoots({ add: f['add-workspace'], remove: f['remove-workspace'], dataDir: dir });
      if (f.json) json(c); else { c.done.forEach((l) => out(l)); if (c.error) err(`gutcheck: ${c.error}`); }
      return c.ok ? 0 : 1;
    }
    const r = await U.setupUq({ workspace: f.workspace || '~/Projects', workspaceGiven: !!f.workspace, hours: f.hours || 1, hoursGiven: !!f.hours, off: !!f.off, dataDir: dir, env });
    if (f.json) json(r); else { r.done.forEach((l) => out(l)); if (r.error) err(`gutcheck: ${r.error}`); require('./cli-agents').staleOffer(dir, env).forEach((l) => out(l)); }
    return r.ok ? 0 : 1;
  }

  // plan and apply change things only when asked, through the same checks as gutcheck fix.
  const engine = createEngine({ allowActions: true, env, via: 'uq', ...engineOpts });
  const P = require('./uq-plan');
  if (cmd === 'plan') {
    const [folder, raw] = rest;
    if (!folder || !raw) return fail('usage: gutcheck plan <folder> <action-json> [--json]');
    let action;
    try { action = JSON.parse(raw); } catch { return fail('The action must be JSON, for example {"type":"push"}.'); }
    const p = await P.plan(engine, folder, action);
    if (!p.ok) return fail(p.error);
    if (f.json) { json(p); return 0; }
    out(`${p.title}  (risk: ${p.risk})`);
    p.commands.forEach((c) => out(`  $ ${c}`));
    (p.warnings || []).forEach((w) => out(`  ! ${w}`));
    if (p.undo) out(`  undo: ${p.undo}`);
    out(`\nNothing was run. To run exactly these commands: gutcheck apply ${p.token}${p.confirmName ? ` --confirm ${p.confirmName}` : ''}`);
    return 0;
  }
  if (cmd === 'apply') {
    if (!rest[0]) return fail('usage: gutcheck apply <token> [--confirm <repo name>] [--json]');
    const r = await P.apply(engine, rest[0], { confirm: f.confirm });
    if (f.json) { json(r); return r.ok ? 0 : 1; }
    if (r.error) err(`gutcheck: ${r.error}`);
    for (const st of r.steps || []) out(`  ${st.ok ? 'ok' : 'FAILED'}  ${st.cmd}${st.output ? `\n    ${String(st.output).replace(/\n/g, '\n    ')}` : ''}`);
    return r.ok ? 0 : 1;
  }
  if (cmd === 'quick') {
    // Dolphin's right-click Git menu (desktop/dolphin): no window and no preview, so only safe steps run.
    const [type, folder] = rest;
    const tell = async (ok, msg) => {
      if (f.notify) await notify(`GutCheck: ${ok ? 'done' : 'not done'}`, msg);
      if (f.json) json({ ok, message: msg }); else (ok ? out : err)(msg);
      return ok ? 0 : 1;
    };
    if (!P.SAFE_TYPES.has(type) || !folder) return tell(false, 'usage: gutcheck quick fetch|pull|push <folder> [--notify]');
    const top = await require('./exec').git(['rev-parse', '--show-toplevel'], { cwd: folder, timeout: 3000 }).catch(() => ({ ok: false }));
    if (!top.ok) return tell(false, `${folder} is not in a git repo.`);
    const p = await P.plan(engine, top.stdout.trim(), { type }).catch((e) => ({ ok: false, error: String((e && e.message) || e).split('\n')[0] }));
    if (!p.ok) return tell(false, p.error);
    if (!p.safe) return tell(false, `${p.title}: this needs a look first. Open GutCheck, or use uQportal's Git menu.`);
    const r = await P.apply(engine, p.token);
    return tell(r.ok, r.ok ? `Done: ${p.title}` : `${p.title}: ${r.error}`);
  }
  return fail(`unknown command "${cmd}"`);
}

module.exports = { runUq, UQ_COMMANDS, HELP_LINES };
