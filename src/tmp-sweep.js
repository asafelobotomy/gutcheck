// GutCheck's own private folders in the system temp folder (gutcheck-probe-*, gutcheck-history-*) are
// removed when their work ends. A killed process leaves its folder behind, and the history one holds
// a bare copy of a repo, so each new one first removes this user's leftovers of the same kind that
// are more than a day old (audit 2026-12-23, L4). Never follows links, never touches another user's.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const STALE_MS = 24 * 60 * 60 * 1000;

function sweepStale(prefix, { tmp = os.tmpdir(), now = Date.now(), uid = process.getuid ? process.getuid() : null } = {}) {
  let removed = 0;
  let names = [];
  try { names = fs.readdirSync(tmp); } catch { return 0; }
  for (const n of names) {
    if (!n.startsWith(prefix)) continue;
    const p = path.join(tmp, n);
    try {
      const st = fs.lstatSync(p);
      if (!st.isDirectory() || (uid != null && st.uid !== uid) || now - st.mtimeMs < STALE_MS) continue;
      fs.rmSync(p, { recursive: true, force: true });
      removed++;
    } catch {}
  }
  return removed;
}

// A new private folder of that kind, after the sweep. onExit: also removed when this process ends.
function privateTmp(prefix, { onExit = false, tmp = os.tmpdir() } = {}) {
  sweepStale(prefix, { tmp });
  const dir = fs.mkdtempSync(path.join(tmp, prefix));
  if (onExit) process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return dir;
}

module.exports = { sweepStale, privateTmp, STALE_MS };
