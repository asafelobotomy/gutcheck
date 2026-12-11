// The rescue copy: save everything a repo holds that exists only on this machine into a folder
// outside the workspace, without changing the repo. A full bundle (every ref, restorable with no
// remote), a patch of uncommitted changes, one patch per stash, a copy of untracked files that are
// not ignored and not secrets, and MANIFEST.txt (names and sizes, never contents).
// Every git step runs with the repo's hooks, filters and config-defined commands switched off.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { expandHome, printable, plural } = require('./util');
const { findRepoSecrets } = require('./secrets');
const { looksSecret } = require('./secret-patterns');
const { summarizeLocalOnly } = require('./local-only');

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const BUNDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MiB = 1024 * 1024;
const LS_MAX_BUFFER = 128 * MiB;

// The real path of p, even when its last parts do not exist yet.
function realOf(p) {
  let head = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(head), ...rest.reverse()); } catch { /* not there yet */ }
    const up = path.dirname(head);
    if (up === head) return path.resolve(p);
    rest.push(path.basename(head));
    head = up;
  }
}
const within = (child, parent) => child === parent || child.startsWith(parent + path.sep);
const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mb = (n) => (n >= 1024 * MiB ? `${(n / (1024 * MiB)).toFixed(1)} GB` : `${Math.max(1, Math.round(n / MiB))} MB`);

module.exports = ({ fail, nothing }) => ({
  'rescue-bundle': {
    async plan(r, p, ctx) {
      const home = ctx.home || os.homedir();
      if (p.dest != null && typeof p.dest !== 'string') fail('dest must be a folder path.');
      const base = expandHome(p.dest || ctx.rescueDir || path.join(home, 'GutCheck-rescue'), home);
      const name = path.basename(r.path);
      const dest = path.join(base, today(), name);
      const real = realOf(dest);
      const guarded = [ctx.workspaceRoot, ...(ctx.repoPaths || []), r.path].filter(Boolean).map(realOf);
      if (guarded.some((g) => within(real, g))) fail('Choose a folder outside the workspace and its repos.');
      let existing = [];
      try { existing = fs.readdirSync(dest); } catch { /* not there yet */ }
      if (existing.length) fail(`${printable(dest)} already has files. Choose another folder.`);

      const git = (args) => ctx.safeGit(args, r.path);
      const lo = r.localOnly || { branches: [], stashes: 0, uncommitted: 0, untracked: 0, any: false };
      const hasCommits = !(r.hygiene && r.hygiene.noCommits) && (await git(['rev-parse', '-q', '--verify', 'HEAD'])).ok;
      const ls = await ctx.safeGit(['ls-files', '-o', '--exclude-standard', '-z'], r.path, { maxBuffer: LS_MAX_BUFFER });
      // A rescue that silently saved no untracked files would be worse than none.
      if (!ls.ok) fail(`Could not list the untracked files, so a rescue would miss them: ${printable(String(ls.stderr || '').trim().split('\n').pop().slice(0, 200))}`);
      // A clean nested clone (scanner: git.nestedClones) is not local work: its remote already has it.
      const clones = new Set(((r.git && r.git.nestedClones) || []).map((n) => n.rel + '/'));
      const others = ls.stdout.split('\0').filter((f) => f && !clones.has(f));
      if (!hasCommits && !others.length) nothing('Nothing to save: the repo has no commits and no untracked files.');

      // Untracked files: keep regular files that are not secrets and not too large.
      const secrets = new Set((await findRepoSecrets(r.path).catch(() => [])).map((c) => c.real));
      const max = ctx.maxFileBytes || MAX_FILE_BYTES;
      const keep = [];
      const skipped = [];
      for (const rel of others) {
        const abs = path.join(r.path, rel);
        let st;
        try { st = fs.lstatSync(abs); } catch { continue; }
        if (!st.isFile()) { skipped.push(`skipped ${printable(rel)}: not a regular file`); continue; }
        let rp = abs;
        try { rp = fs.realpathSync(abs); } catch { /* keep abs */ }
        // The name check fails closed where the secret scan stops (depth, size, build folders).
        if (secrets.has(rp) || looksSecret(rel)) { skipped.push(`skipped ${printable(rel)}: secret (back it up with GutCheck's Secrets backup)`); continue; }
        if (st.size > max) { skipped.push(`skipped ${printable(rel)}: too large (${mb(st.size)})`); continue; }
        keep.push({ rel, size: st.size, mtimeMs: st.mtimeMs });
      }

      const step = (args, extra = {}) => ({ safeGit: true, cmd: 'git', args, cwd: r.path, display: `git ${args.map(printable).join(' ')}`, ...extra });
      const out = (f) => path.join(dest, f);
      // exclusive: apply creates the folder itself, so it fails if the folder exists by then, and
      // refuses a path that now resolves into the workspace (a symlink swapped in after the preview).
      const steps = [{ kind: 'mkdir', path: dest, exclusive: true, guard: guarded, display: `create ${printable(dest)} (private, new)` }];
      const written = [];
      const warnings = [];
      if (hasCommits) {
        steps.push(step(['bundle', 'create', out('repo.bundle'), '--all'], { timeout: BUNDLE_TIMEOUT_MS }));
        steps.push(step(['bundle', 'verify', out('repo.bundle')]));
        written.push('repo.bundle: every branch, tag and the latest stash (git clone repo.bundle <folder>)');
        // Asked now, not taken from the scan: edits made since would otherwise be left out.
        const st = await git(['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=dirty']);
        if (!st.ok) fail('Could not check for uncommitted changes, so a rescue could miss them.');
        if (st.stdout.trim()) {
          // Git's own diff only: an external diff program (diff.external, GIT_EXTERNAL_DIFF) or a textconv
          // filter would run instead and leave a patch that cannot be applied.
          steps.push(step(['diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--binary', `--output=${out('uncommitted.patch')}`]));
          written.push('uncommitted.patch: changes to tracked files (git apply uncommitted.patch)');
        }
        // Counted now, not taken from the scan: a stash dropped since would stop the rescue halfway.
        const stashCount = (await git(['stash', 'list', '--format=%gd'])).stdout.split('\n').filter(Boolean).length;
        if (stashCount > 0) {
          // Feature check on the real git rather than a version number.
          const withUntracked = (await git(['stash', 'show', '--include-untracked', '--stat', 'stash@{0}'])).ok;
          if (!withUntracked) warnings.push('This git cannot include untracked files in stash patches; they stay only in the bundle\'s stash commits.');
          for (let n = 0; n < stashCount; n++) {
            steps.push(step(['stash', 'show', '-p', '--no-ext-diff', '--no-textconv', '--binary', ...(withUntracked ? ['--include-untracked'] : []), `--output=${out(`stash-${n}.patch`)}`, `stash@{${n}}`]));
            // A stash patch applies to the commit the stash was made on, not to HEAD. The bundle
            // holds that commit when a ref reaches it (nothing reachable only from older stashes).
            const base = (await git(['rev-parse', '-q', '--verify', `stash@{${n}}^1`])).stdout.trim();
            const held = /^[0-9a-f]{40,64}$/.test(base) && (await git(['rev-list', '--count', base, '--not', '--all'])).stdout.trim() === '0';
            written.push(`stash-${n}.patch: stash@{${n}}, made on commit ${base || '(unknown)'}`
              + (held ? `\n    restore: git switch -c rescued-stash-${n} ${base} && git apply stash-${n}.patch`
                : '\n    that commit is not in the bundle: apply it with git apply --3way on the nearest commit'));
          }
        }
      }
      if (keep.length) {
        steps.push({ kind: 'copy', root: r.path, dest: out('untracked'), files: keep, display: `copy ${plural(keep.length, 'untracked file')} to untracked/`, preview: keep.slice(0, 50).map((f) => printable(f.rel)).join('\n') });
        written.push(`untracked/: ${plural(keep.length, 'file')} not committed and not ignored`);
      }

      const version = (await git(['--version'])).stdout.trim();
      const head = hasCommits ? (await git(['rev-parse', 'HEAD'])).stdout.trim() : '(no commits)';
      const manifest = [
        `GutCheck rescue copy of ${printable(name)}`,
        `Folder: ${printable(r.path)}`,
        `Date: ${new Date().toISOString()}`,
        `HEAD: ${head}`,
        version,
        '',
        `Local-only work: ${summarizeLocalOnly(lo) || 'none found (saved anyway)'}`,
        ...lo.branches.map((b) => `  branch ${printable(b.name)}: ${plural(b.ahead, 'commit')} on no remote`),
        '',
        'Files:',
        ...written.map((w) => `  ${w}`),
        '',
        ...(skipped.length ? ['Not copied:', ...skipped.map((s) => `  ${s}`), ''] : []),
        'Not included: local work inside submodules and linked worktrees.',
        '',
        'Restore:',
        '  git clone repo.bundle <name>',
        '  cd <name> && git apply ../uncommitted.patch   # on the commit named in HEAD above',
        '  each stash: the restore line under Files (a stash applies to the commit it was made on)',
        '  cp -r ../untracked/. .',
        '',
      ].join('\n');
      steps.push({ kind: 'write', root: dest, path: out('MANIFEST.txt'), content: manifest, display: 'write MANIFEST.txt (names and sizes only)' });

      const kib = (r.hygiene && r.hygiene.storage && r.hygiene.storage.packKiB) || 0;
      const size = kib * 1024 + keep.reduce((n, f) => n + f.size, 0);
      return {
        risk: 'safe',
        title: `Save a rescue copy of ${printable(name)}`,
        steps,
        warnings,
        note: `Writes only to ${printable(dest)} (about ${mb(size)}); the repo is not changed. If a step fails, what was written so far stays there.${lo.any ? '' : ' Nothing in this repo is local-only; this saves it anyway.'}`,
      };
    },
  },
});
