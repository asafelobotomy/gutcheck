// Git state dots for a file manager's folder view (`gutcheck dots <folder> --json`, uQportal's
// optional dots): for each repo directly inside <folder>, one word from local git only, no network.
// Hooks, fsmonitor and the repo's own drivers stay off (exec.git), every call has a time limit, and
// a folder with very many entries is cut short rather than slowing the view down.

const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./exec');
const { parseStatus } = require('./uq-menu');

const MAX_REPOS = 200;
const POOL = 6;

// conflict > changed > ahead (to push) > behind (to pull) > clean.
function stateOf(st) {
  if (st.conflicted) return 'conflict';
  if (st.changed) return 'changed';
  if (st.ahead) return 'ahead';
  if (st.behind) return 'behind';
  return 'clean';
}

async function one(dir) {
  const r = await git(['status', '--porcelain=v2', '--branch', '--untracked-files=normal'], { cwd: dir, timeout: 3000 });
  if (!r.ok) return null;
  const st = parseStatus(r.stdout);
  return { state: stateOf(st), branch: st.branch, ahead: st.ahead, behind: st.behind, changed: st.changed };
}

async function dots(folder) {
  let dir;
  try { dir = fs.realpathSync(path.resolve(String(folder))); if (!fs.statSync(dir).isDirectory()) throw new Error(); } catch { return { ok: false, error: 'No such folder.' }; }
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch { return { ok: false, error: 'Cannot read that folder.' }; }
  const repos = names.filter((n) => fs.existsSync(path.join(dir, n, '.git')));
  const cut = repos.length > MAX_REPOS;
  const queue = repos.slice(0, MAX_REPOS);
  const out = {};
  await Promise.all(Array.from({ length: Math.min(POOL, queue.length) }, async () => {
    while (queue.length) { const n = queue.shift(); const s = await one(path.join(dir, n)); if (s) out[n] = s; }
  }));
  return { ok: true, folder: dir, repos: out, ...(cut ? { cut: true } : {}) };
}

module.exports = { dots, stateOf, MAX_REPOS };
