// oysterAV hand-off: a repo GutCheck has just cloned for uQ is checked with oysterAV's quick
// (ClamAV) scan before anyone opens it, when oysterAV is installed. GutCheck only reads the
// result: oysterAV decides what to do about a threat (quarantine stays its own, confirmed step).
// `oyst-cli scan` exits 0 when clean, 1 when it found threats and 3 when another scan is running.

const fs = require('node:fs');
const { run: execRun } = require('./exec');

const OYST = '/usr/bin/oyst-cli';
const TIMEOUT_MS = 15 * 60 * 1000;

function parse(stdout) {
  try { return JSON.parse(String(stdout || '').trim().split('\n').pop()); } catch { return null; }
}

// { ran, clean, threats: [{ path, name }], note } — ran is false when oysterAV is not installed.
async function scanClone(dir, { run = execRun, exists = fs.existsSync, cli = OYST } = {}) {
  if (!exists(cli)) return { ran: false, clean: null, threats: [], note: null };
  const r = await run(cli, ['scan', '--profile', 'quick', '--json', '--', dir], { timeout: TIMEOUT_MS });
  const code = r.ok ? 0 : r.code;
  if (code === 3) return { ran: false, clean: null, threats: [], note: 'oysterAV is busy with another scan; check this folder in oysterAV later.' };
  const out = parse(r.stdout);
  if (!out || typeof out !== 'object') return { ran: false, clean: null, threats: [], note: 'oysterAV could not check the clone.' };
  const threats = (Array.isArray(out.findings) ? out.findings : []).map((f) => ({ path: String(f.path || ''), name: String(f.threat_name || '') }));
  if (code === 1 || threats.length) return { ran: true, clean: false, threats, note: `oysterAV found ${threats.length || 'a'} threat${threats.length === 1 ? '' : 's'} in the clone: open oysterAV before you open it.` };
  if (out.clean === true && code === 0) return { ran: true, clean: true, threats: [], note: 'oysterAV checked the clone: clean.' };
  return { ran: true, clean: null, threats: [], note: 'oysterAV could not finish checking the clone; check it in oysterAV.' };
}

module.exports = { scanClone, OYST };
