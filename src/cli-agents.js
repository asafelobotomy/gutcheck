// Stale MCP registrations on the command line: an agent still runs an older unpacked GutCheck
// (mcp-app/<version>/) than the one installed. `gutcheck agents usage` and `gutcheck setup` say so;
// `gutcheck agents update` re-registers them (plan, preview, --yes), like Settings > AI agents > Update.

const os = require('node:os');
const { version } = require('../package.json');
const { installedVersion, isOutdated } = require('./app-version');
const { staleRegistrations, createAgentConnect } = require('./agent-connect');

// The newest GutCheck on this machine: the app's recorded version, or this copy if it is newer.
const newest = (dataDir) => { const i = installedVersion(dataDir); return i && isOutdated(version, i) ? i : version; };
const homeOf = (env) => env.HOME || os.homedir();

// One line per stale agent, and how to update; [] when every registration is current.
function staleOffer(dataDir, env) {
  const st = staleRegistrations(newest(dataDir), { home: homeOf(env), env });
  if (!st.length) return [];
  return [
    ...st.map((x) => `! ${x.name} runs GutCheck ${x.from} as its MCP server, but ${x.to} is installed.`),
    `  Update ${st.length === 1 ? 'it' : 'them'}: gutcheck agents update (from the AppImage: GutCheck.AppImage --cli agents update), or in GutCheck: Settings > AI agents > Update.`,
  ];
}

// gutcheck agents update [--yes]: plan re-registering each stale agent with this copy.
// deps (tests): { launch, runner }.
async function agentsUpdate({ dataDir, env, yes, out, err, deps = {} }) {
  const to = newest(dataDir);
  const st = staleRegistrations(to, { home: homeOf(env), env });
  if (!st.length) { out('Every connected agent runs the installed GutCheck.'); return 0; }
  // Only the AppImage (or the installed app) can register itself; a source checkout would register node.
  if (!deps.launch && !env.APPIMAGE) {
    err(`gutcheck: run this from the GutCheck AppImage (GutCheck.AppImage --cli agents update), or update in GutCheck: Settings > AI agents > Update.`);
    return 1;
  }
  if (isOutdated(version, to)) { err(`gutcheck: this is GutCheck ${version}, but ${to} is installed: run the update from the installed GutCheck.`); return 1; }
  const ac = createAgentConnect({ home: homeOf(env), env, launch: deps.launch || { env, execPath: process.execPath, isPackaged: true, dataDir, version }, runner: deps.runner, audit: deps.audit });
  const plans = [];
  for (const x of st) {
    const p = ac.plan(x.id, { allowActions: x.allowActions });
    if (!p.ok) { err(`gutcheck: ${x.name}: ${p.error}`); continue; }
    out(`${p.title}: ${x.from} -> ${x.to}${x.allowActions ? ' (keeps --allow-actions)' : ''}`);
    p.display.forEach((d) => out(`  $ ${d}`));
    plans.push({ ...p, name: x.name });
  }
  if (!plans.length) return 1;
  if (!yes) { out('\nNothing was run. Add --yes to run exactly these steps.'); return 0; }
  let ok = true;
  for (const p of plans) {
    const r = await ac.apply(p.token);
    ok = ok && r.ok;
    out(`${r.ok ? 'ok    ' : 'FAILED'}  ${p.name}${r.note ? `  (${r.note})` : ''}`);
    for (const x of r.results || []) if (!x.ok) err(`gutcheck: ${x.text}: ${x.out}`);
  }
  if (ok) out('Start a new agent session to use it.');
  return ok ? 0 : 1;
}

module.exports = { staleOffer, agentsUpdate, newest };
