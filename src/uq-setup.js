// `gutcheck setup --uq`: GutCheck as an optional part of the uQ desktop (Bindle's Developer profile
// runs it). It sets the workspace folder when none is set, turns GutCheck's own tray icon off (uQ's
// bar shows GutCheck instead) and schedules a headless scan with a systemd user timer, so the window
// never has to stay open. `--off` stops the timer. Running it again changes nothing that is set.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('./exec');
const { createSettingsStore } = require('./settings');
const { expandHome } = require('./util');
const { HOURS } = require('./schedule');
const { changeExtraRoots } = require('./workspace-roots');

const UNIT = 'gutcheck-scan';
const UQ_CACHE_GB = 2;

// How systemd should start this GutCheck headless: the packaged launcher, the AppImage, or node.
// Electron needs a display unless told otherwise; timers run with none.
const HEADLESS = '--ozone-platform=headless';

function selfArgv(env = process.env, execPath = process.execPath, versions = process.versions) {
  if (env.APPIMAGE) return [env.APPIMAGE, HEADLESS, '--cli'];
  if (versions.electron) return [execPath.startsWith('/opt/gutcheck/') && fs.existsSync('/usr/bin/gutcheck') ? '/usr/bin/gutcheck' : execPath, HEADLESS, '--cli'];
  return [execPath, path.join(__dirname, 'cli.js')];
}

const quote = (a) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\$])/g, '\\$1').replace(/%/g, '%%')}"`);

function units(argv, hours) {
  const service = [
    '[Unit]',
    'Description=GutCheck: look for new findings in the workspace',
    'Documentation=https://github.com/asafelobotomy/gutcheck',
    '',
    '[Service]',
    'Type=oneshot',
    `ExecStart=${[...argv, 'new', '--notify'].map(quote).join(' ')}`,
    // uQ's rule for periodic background jobs (with scdr and oysterAV): their own slice, idle CPU and IO.
    'Slice=background.slice',
    'CPUWeight=idle',
    'MemoryHigh=1G',
    'Nice=19',
    'IOSchedulingClass=idle',
    '',
  ].join('\n');
  const timer = [
    '[Unit]',
    'Description=GutCheck: scheduled workspace scan',
    '',
    '[Timer]',
    'OnBootSec=10min',
    `OnUnitActiveSec=${hours}h`,
    'Persistent=true',
    'RandomizedDelaySec=5min',
    '',
    '[Install]',
    'WantedBy=timers.target',
    '',
  ].join('\n');
  return { service, timer };
}

const unitDir = (env, home) => path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user');

// opts: { workspace, hours, off, dataDir, env, home, runner }. Returns { ok, done: [lines], error? }.
// What uQ Settings shows: the workspace folder and whether the timer is set up.
function showUq({ dataDir, env = process.env, home = os.homedir() } = {}) {
  const s = createSettingsStore(path.join(dataDir, 'settings.json')).load();
  const uq = s.uq || {};
  const installed = fs.existsSync(path.join(unitDir(env, home), `${UNIT}.timer`));
  return { ok: true, workspace: s.root || null, extraRoots: changeExtraRoots(s).extraRoots, timer: installed && uq.timer !== false, hours: HOURS.includes(Number(uq.hours)) ? Number(uq.hours) : 1, trayIcon: s.trayIcon !== false, choices: HOURS };
}

// `--add-workspace` / `--remove-workspace`: one more folder whose repos join each scan, or one less.
function changeUqRoots({ add, remove, dataDir }) {
  const store = createSettingsStore(path.join(dataDir, 'settings.json'));
  const c = changeExtraRoots(store.load(), { add, remove });
  if (!c.ok) return { ok: false, done: [], error: c.error };
  store.update(c.patch);
  return { ok: true, done: [c.extraRoots.length ? `Also scans: ${c.extraRoots.join(', ')}` : 'Scans only the main workspace folder.'], extraRoots: c.extraRoots };
}

// A workspace given on its own changes only the folder (a timer turned off stays off); a workspace
// given with no folder set yet, or by `--workspace`, must exist.
async function setupUq({ workspace = '~/Projects', workspaceGiven = false, hours = 1, hoursGiven = false, off = false, dataDir, env = process.env, home = os.homedir(), runner = run } = {}) {
  const done = [];
  const store = createSettingsStore(path.join(dataDir, 'settings.json'));
  const dir = unitDir(env, home);
  const files = { service: path.join(dir, `${UNIT}.service`), timer: path.join(dir, `${UNIT}.timer`) };
  const ctl = (...a) => runner('systemctl', ['--user', ...a], { timeout: 20000 });
  if (off) {
    await ctl('disable', '--now', `${UNIT}.timer`);
    for (const f of Object.values(files)) { try { fs.unlinkSync(f); done.push(`Removed ${f}`); } catch {} }
    await ctl('daemon-reload');
    store.update({ uq: { ...(store.load().uq || {}), timer: false } });
    done.push('Scheduled scans are off.');
    return { ok: true, done };
  }
  const h = HOURS.includes(Number(hours)) ? Number(hours) : 1;
  const s = store.load();
  if (workspaceGiven) {
    const abs = expandHome(String(workspace || ''), home);
    let isDir = false;
    try { isDir = fs.statSync(abs).isDirectory(); } catch {}
    if (!isDir) return { ok: false, done, error: `${abs} is not a folder.` };
    store.update({ root: abs });
    done.push(`Workspace folder: ${abs}`);
    if (!hoursGiven && (s.uq || {}).timer === false) return { ok: true, done, timer: false };
  } else if (!s.root) {
    const abs = expandHome(String(workspace || ''), home);
    let isDir = false;
    try { isDir = fs.statSync(abs).isDirectory(); } catch {}
    if (isDir) { store.update({ root: abs }); done.push(`Workspace folder: ${abs}`); } else done.push(`No workspace folder set: ${abs} does not exist yet. Pick one in GutCheck or run gutcheck setup --uq --workspace <folder>.`);
  } else done.push(`Workspace folder kept: ${s.root}`);
  if (s.trayIcon !== false) { store.update({ trayIcon: false }); done.push('GutCheck\'s own tray icon is off: uQ\'s bar shows GutCheck.'); }
  // uQ keeps GutCheck's copies of uncloned repos small (crumBS lists them as a dev cache); a limit
  // the user set stays.
  const remote = s.remote && typeof s.remote === 'object' ? s.remote : {};
  if (remote.cacheMaxGB == null) { store.update({ remote: { ...remote, cacheMaxGB: UQ_CACHE_GB } }); done.push(`Copies of uncloned repos are limited to ${UQ_CACHE_GB} GB.`); }
  const u = units(selfArgv(env), h);
  fs.mkdirSync(dir, { recursive: true });
  let changed = false;
  for (const [k, text] of Object.entries(u)) {
    let old = null;
    try { old = fs.readFileSync(files[k], 'utf8'); } catch {}
    if (old !== text) { fs.writeFileSync(files[k], text); changed = true; }
  }
  if (changed) await ctl('daemon-reload');
  const en = await ctl('enable', '--now', `${UNIT}.timer`);
  store.update({ uq: { ...(store.load().uq || {}), timer: en.ok, hours: h } });
  done.push(en.ok ? `Scans every ${h} hour${h === 1 ? '' : 's'} (systemd user timer ${UNIT}.timer).` : `Wrote ${files.timer}, but systemd did not start it: ${(en.stderr || '').trim().split('\n')[0]}`);
  return { ok: true, done, timer: en.ok };
}

module.exports = { setupUq, showUq, changeUqRoots, units, selfArgv, UNIT, UQ_CACHE_GB };
