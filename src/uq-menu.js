// What a file manager's Git menu shows for one folder (`gutcheck menu <folder> --json`): the repo's
// state on one line and the entries that fit it, from a few local git commands (hooks, fsmonitor and
// the repo's own drivers off, as in every scan) and the last scan's pull requests. No network, no
// scan. Each entry carries the action `gutcheck plan` takes; nothing here runs a change.

const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./exec');
const { readStatus, repoFor } = require('./uq-status');

const MAX_BRANCHES = 30;

function parseStatus(text) {
  const st = { branch: null, upstream: null, ahead: 0, behind: 0, changed: 0, conflicted: 0 };
  for (const line of String(text || '').split('\n')) {
    if (line.startsWith('# branch.head ')) { const b = line.slice(14).trim(); st.branch = b === '(detached)' ? null : b; } else if (line.startsWith('# branch.upstream ')) st.upstream = line.slice(18).trim();
    else if (line.startsWith('# branch.ab ')) { const m = line.match(/\+(\d+) -(\d+)/); if (m) { st.ahead = Number(m[1]); st.behind = Number(m[2]); } } else if (line.startsWith('u ')) st.conflicted++;
    else if (/^[12?] /.test(line)) st.changed++;
  }
  return st;
}

const folderOf = (p) => { try { const r = fs.realpathSync(path.resolve(String(p))); return fs.statSync(r).isDirectory() ? r : path.dirname(r); } catch { return null; } };

function stateLine(st) {
  const bits = [st.branch || 'detached HEAD'];
  if (st.ahead) bits.push(`${st.ahead} to push`);
  if (st.behind) bits.push(`${st.behind} to pull`);
  if (st.conflicted) bits.push(`${st.conflicted} in conflict`);
  else if (st.changed) bits.push(`${st.changed} changed`);
  if (!st.upstream && st.branch) bits.push('not on GitHub yet');
  return bits.join(' · ');
}

// Entries for a repo. kind "plan": run `gutcheck plan <folder> <action>`; "open": the app.
// needs: fields to ask for first ({ name, label }). group: a submenu's name.
function repoEntries(st, branches, row) {
  const e = [];
  const add = (id, label, action, x = {}) => e.push({ id, label, kind: 'plan', action, ...x });
  add('fetch', 'Fetch', { type: 'fetch' }, { safe: true });
  if (st.upstream) add('pull', st.behind ? `Pull (${st.behind})` : 'Pull', { type: 'pull' }, { safe: true, enabled: st.behind > 0 });
  if (st.branch) add('push', st.ahead ? `Push (${st.ahead})` : st.upstream ? 'Push' : 'Push to GitHub', { type: 'push' }, { safe: true, enabled: st.ahead > 0 || !st.upstream });
  if (st.changed && !st.conflicted) add('commit-all', 'Commit all…', { type: 'commit-all' }, { needs: [{ name: 'message', label: 'Commit message' }] });
  const others = branches.filter((b) => b !== st.branch).slice(0, MAX_BRANCHES);
  for (const b of others) add(`checkout:${b}`, `Switch to ${b}`, { type: 'checkout', branch: b }, { group: 'Switch branch' });
  add('create-branch', 'New branch…', { type: 'create-branch' }, { needs: [{ name: 'name', label: 'Branch name' }] });
  if (st.branch) for (const b of others) add(`merge:${b}`, `Merge ${b} into ${st.branch}`, { type: 'merge-branch', branch: b, mode: 'ff-only' }, { group: 'Merge' });
  const prs = (row && row.prs) || [];
  if (st.branch && st.upstream && row && row.remote && !prs.some((p) => p.head === st.branch)) add('pr-create', 'Open a pull request…', { type: 'pr-create', branch: st.branch }, { group: 'Pull requests', needs: [{ name: 'title', label: 'Title' }] });
  for (const p of prs.filter((x) => x.ready)) add(`pr-merge:${p.number}`, `Merge #${p.number}: ${p.title}`, { type: 'pr-merge', number: p.number, method: 'squash', deleteBranch: true }, { group: 'Pull requests' });
  if (row && row.localOnly) add('rescue-bundle', 'Save rescue copy', { type: 'rescue-bundle' });
  e.push({ id: 'open', label: 'Open in GutCheck', kind: 'open' });
  return e;
}

// folder: the right-clicked folder (or file). dataDir: GutCheck's data folder (for the last scan).
async function menu(folder, dataDir) {
  const dir = folderOf(folder);
  if (!dir) return { ok: false, error: 'No such folder.' };
  const status = readStatus(dataDir);
  const top = await git(['rev-parse', '--show-toplevel'], { cwd: dir, timeout: 3000 });
  if (!top.ok) {
    const inWorkspace = !!(status && (status.roots || []).some((r) => dir === r || dir.startsWith(r + path.sep)));
    return {
      ok: true, repo: false, folder: dir, inWorkspace,
      entries: [
        { id: 'clone', label: 'Clone here…', kind: 'plan', action: { type: 'clone' }, needs: [{ name: 'repo', label: 'Repository (owner/name)', pick: 'github' }] },
        { id: 'fork', label: 'Fork and clone here…', kind: 'plan', action: { type: 'clone', fork: true }, needs: [{ name: 'repo', label: 'Repository (owner/name)', pick: 'github' }] },
        ...(inWorkspace ? [{ id: 'open', label: 'Open in GutCheck', kind: 'open' }] : []),
      ],
    };
  }
  const root = fs.realpathSync(top.stdout.trim());
  const [s, refs] = await Promise.all([
    git(['status', '--porcelain=v2', '--branch', '--untracked-files=normal'], { cwd: root, timeout: 5000 }),
    git(['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', 'refs/heads'], { cwd: root, timeout: 3000 }),
  ]);
  if (!s.ok) return { ok: false, error: (s.stderr || 'git status failed').trim().split('\n')[0] };
  const st = parseStatus(s.stdout);
  const branches = refs.ok ? refs.stdout.split('\n').map((x) => x.trim()).filter(Boolean) : [];
  const row = repoFor(status, root);
  return {
    ok: true, repo: true, folder: root, name: path.basename(root), ...st, state: stateLine(st),
    grade: row ? row.grade : null, scannedAt: row && status ? status.ts : null,
    entries: repoEntries(st, branches, row),
  };
}

module.exports = { menu, parseStatus, stateLine, repoEntries };
