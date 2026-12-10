// Commands for desktops that show GutCheck outside its window (uQ's bar icon, uQportal's Git menu,
// Bindle's Developer profile). None of them scans the workspace: status reads the last scan, menu
// reads one folder with local git, plan and apply work on one repo or one clone.

const { createEngine } = require('./engine');
const { dataDir } = require('./paths');
const { readStatus } = require('./uq-status');
const { jsonSafe } = require('./util');

const UQ_COMMANDS = new Set(['status', 'menu', 'plan', 'apply', 'setup']);

const HELP_LINES = `  status                        the last scan in brief (no scan, no network); --security lists only
                                secret and credential findings
  menu <folder>                 a folder's git state and the Git menu entries that fit it (for file
                                managers; local git only)
  plan <folder> <action-json>   preview one action on the repo holding <folder>, or a clone into it
                                ({"type":"clone","repo":"owner/name"}); prints a token for apply
  apply <token>                 run that preview, only if its commands are still the same (5 minutes);
                                --confirm <repo name> for dangerous ones
  setup --uq [--workspace <folder>] [--hours N] [--off] [--show]
                                GutCheck on the uQ desktop: workspace folder, tray icon off (uQ's bar
                                shows it), a systemd user timer for scheduled scans`;

function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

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

  if (cmd === 'setup') {
    if (!f.uq) return fail('usage: gutcheck setup --uq [--workspace <folder>] [--hours N] [--off] [--show]');
    const U = require('./uq-setup');
    if (f.show) { const v = U.showUq({ dataDir: dir, env }); if (f.json) json(v); else out(`Workspace: ${v.workspace || '(none)'}; scans ${v.timer ? `every ${v.hours} h` : 'off'}`); return 0; }
    const r = await U.setupUq({ workspace: f.workspace || '~/Projects', workspaceGiven: !!f.workspace, hours: f.hours || 1, hoursGiven: !!f.hours, off: !!f.off, dataDir: dir, env });
    if (f.json) json(r); else { r.done.forEach((l) => out(l)); if (r.error) err(`gutcheck: ${r.error}`); }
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
  return fail(`unknown command "${cmd}"`);
}

module.exports = { runUq, UQ_COMMANDS, HELP_LINES };
