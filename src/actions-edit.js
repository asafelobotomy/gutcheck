// Actions that change a repo's files through a draft pull request: workflow-harden (job timeouts,
// PR concurrency, persist-credentials: false), dependabot-groups (groups and a cooldown) and
// changelog-from-tags (a first CHANGELOG.md). Each reads the files as they are on origin's default
// branch, edits them line by line (workflow-edit.js), and commits the result with `git fast-import`
// onto a new branch made from that commit: the checkout, its index and its current branch are never
// touched. The branch is pushed and a draft pull request opened, so nothing reaches the default
// branch until the owner merges it. The preview shows the exact diff.

const path = require('node:path');
const { validBranch } = require('./git-safety');
const { hardenWorkflow, groupDependabot, newFileDiff } = require('./workflow-edit');
const { buildChangelog, sortTags, VERSION_TAG, MAX_TAGS, MAX_SUBJECTS } = require('./changelog-draft');

const PARTS = ['timeouts', 'concurrency', 'persist-credentials'];
const MAX_FILE = 256 * 1024;
const MAX_WORKFLOWS = 30;
const HISTORY_RUNS = 3; // recent successful runs read per workflow for its job durations
const STEPS = [10, 15, 30, 45, 60];

// About three times the longest recent run, rounded up to 10, 15, 30, 45 or 60 minutes (past an hour,
// to the next half hour, at most the 360-minute default); 30 with no history to go on.
function pickMinutes(sec) {
  if (sec == null) return 30;
  const m = Math.ceil((sec * 3) / 60);
  return STEPS.find((x) => m <= x) || Math.min(360, Math.ceil(m / 30) * 30);
}

module.exports = ({ fail, nothing, git, gh, needRemote, defaultBranch, readGit, readGh, cleanText }) => {
  const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

  // origin's default branch as this clone last fetched it: the base of the new branch.
  async function base(r, ctx) {
    const slug = needRemote(r);
    const def = defaultBranch(r) || fail('GutCheck does not know this repo\'s default branch. Rescan and try again.');
    if (!validBranch(def)) fail(`"${cleanText(def, 60)}" is not a safe branch name.`);
    const v = await readGit(ctx, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${def}^{commit}`], r.path);
    const sha = v.ok ? v.stdout.trim() : '';
    if (!SHA.test(sha)) fail(`This clone has no origin/${def}. Fetch, then plan again.`);
    return { slug, def, sha };
  }

  // Tree entries at `p` in commit `sha` (a folder's contents when p ends in /): [{ mode, oid, path }].
  async function tree(r, ctx, sha, p) {
    const t = await readGit(ctx, ['ls-tree', '-z', sha, ...(p ? ['--', p] : [])], r.path);
    if (!t.ok) fail('Could not read the default branch\'s files.');
    return t.stdout.split('\0').filter(Boolean).map((e) => { const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(e); return m && m[2] === 'blob' ? { mode: m[1], oid: m[3], path: m[4] } : null; }).filter(Boolean);
  }
  async function blob(r, ctx, e) {
    const s = await readGit(ctx, ['cat-file', '-s', e.oid], r.path);
    if (!s.ok || Number(s.stdout.trim()) > MAX_FILE) return null;
    const b = await readGit(ctx, ['cat-file', 'blob', e.oid], r.path);
    return b.ok ? b.stdout : null;
  }

  // gutcheck/<name>, or -2, -3... when that name is taken here or on origin.
  async function freeBranch(r, ctx, name) {
    for (let n = 1; n < 10; n++) {
      const b = n === 1 ? `gutcheck/${name}` : `gutcheck/${name}-${n}`;
      const x = await readGit(ctx, ['for-each-ref', '--format=%(refname)', `refs/heads/${b}`, `refs/remotes/origin/${b}`], r.path);
      if (x.ok && !x.stdout.trim()) return b;
    }
    return fail(`Branches gutcheck/${name} to gutcheck/${name}-9 all exist. Delete the old ones, then plan again.`);
  }

  async function ident(r, ctx) {
    const get = async (k) => (await readGit(ctx, ['config', k], r.path)).stdout.trim();
    const name = await get('user.name'), email = await get('user.email');
    if (!name || !email) fail('Set your name and email first (git config user.name, git config user.email): the commit needs an author.');
    if (/[<>\n\r\0]/.test(name + email)) fail('Your git user.name or user.email holds a character a commit author cannot have.');
    return { name, email };
  }

  // The steps: a commit on a new branch (no checkout), push that branch, open a draft PR.
  async function prPlan(r, ctx, b, { name, files, message, title, body, summary, warnings = [], note }) {
    const branch = await freeBranch(r, ctx, name);
    const who = await ident(r, ctx);
    const len = (s) => Buffer.byteLength(s, 'utf8');
    const msg = `${message}\n`;
    let stream = `commit refs/heads/${branch}\ncommitter ${who.name} <${who.email}> now\ndata ${len(msg)}\n${msg}from ${b.sha}\n`;
    for (const f of files) stream += `M ${f.mode} inline ${f.path}\ndata ${len(f.content)}\n${f.content}\n`;
    stream += 'done\n';
    const commit = { ...git(['fast-import', '--quiet', '--date-format=now', '--done'], r.path), input: stream, display: `git fast-import --quiet --date-format=now --done   # commits the diff below on a new branch ${branch}, from origin/${b.def} (${b.sha.slice(0, 7)}); your checkout is not touched`, preview: files.map((f) => f.diff).join('\n') };
    const steps = [
      { kind: 'check', safeGit: true, cmd: 'git', args: ['for-each-ref', '--format=%(refname)', `refs/heads/${branch}`], cwd: r.path, expect: '', changed: `A branch ${branch} appeared since the preview. Plan again.`, display: `check there is no branch ${branch} yet` },
      commit,
      git(['push', '--no-follow-tags', '--recurse-submodules=no', '--', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], r.path, undefined, ['-c', 'remote.origin.mirror=false', '-c', 'push.default=simple']),
      gh(['pr', 'create', '-R', b.slug, '--draft', '--base', b.def, '--head', branch, '--title', title, '--body', `${body}\n\nOpened as a draft by GutCheck. Nothing changes on ${b.def} until you merge it.`]),
    ];
    return {
      risk: 'caution', title: `Open a draft pull request: ${summary}`, steps, uses: ['ref-update', 'push'], remotes: ['origin'], pushes: true, warnings,
      note: [`The change is committed on a new branch ${branch} from origin/${b.def}; your checkout and current branch stay as they are.`, note].filter(Boolean).join(' '),
      undo: `gh pr close ${branch} -R ${b.slug} --delete-branch && git branch -D ${branch}`,
    };
  }

  // Longest successful duration (seconds) of each job in the workflow's last few successful runs.
  async function history(ctx, slug, file) {
    const l = await readGh(ctx, ['run', 'list', '-R', slug, '--workflow', path.basename(file), '--status', 'success', '--limit', String(HISTORY_RUNS), '--json', 'databaseId']);
    let ids = [];
    try { ids = l.ok ? JSON.parse(l.stdout).map((x) => x.databaseId).filter(Number.isSafeInteger) : []; } catch {}
    const max = new Map();
    for (const id of ids.slice(0, HISTORY_RUNS)) {
      const j = await readGh(ctx, ['api', `repos/${slug}/actions/runs/${id}/jobs?per_page=100`, '--jq', '.jobs[] | [.name, .started_at, .completed_at] | @tsv']);
      if (!j.ok) continue;
      for (const line of j.stdout.split('\n')) {
        const [n, a, z] = line.split('\t');
        const s = (Date.parse(z) - Date.parse(a)) / 1000;
        if (n && s >= 0) max.set(n, Math.max(max.get(n) || 0, s));
      }
    }
    return max;
  }
  // A job shows in the API under its name: (or its key), with " (matrix values)" for each matrix leg.
  const minutesFor = (runs) => (key, name) => {
    const d = name || key;
    let best = null;
    if (!d.includes('${{')) for (const [n, s] of runs) if (n === d || n.startsWith(`${d} (`)) best = Math.max(best || 0, s);
    return { minutes: pickMinutes(best), from: best };
  };

  const actions = {
    'workflow-harden': {
      async plan(r, p, ctx) {
        const want = p.parts == null ? PARTS : Array.isArray(p.parts) ? p.parts : [p.parts];
        if (!want.length || !want.every((x) => PARTS.includes(x))) fail(`parts must be one or more of ${PARTS.join(', ')}.`);
        const parts = new Set(want);
        const b = await base(r, ctx);
        const wf = (await tree(r, ctx, b.sha, '.github/workflows/')).filter((e) => /\.ya?ml$/i.test(e.path) && /^[\w./-]+$/.test(e.path)).slice(0, MAX_WORKFLOWS);
        if (!wf.length) nothing(`origin/${b.def} has no workflow files.`);
        const files = [], warnings = [], lines = [];
        let refused = 0;
        const done = new Set();
        for (const e of wf) {
          const text = await blob(r, ctx, e);
          if (text == null) { refused++; warnings.push(`${e.path}: too large to read, so GutCheck left it alone`); continue; }
          let res = hardenWorkflow(e.path, text, parts);
          // Run history (a few gh calls) only for files that need timeouts.
          if (res.did && res.did.timeouts.length) res = hardenWorkflow(e.path, text, parts, minutesFor(await history(ctx, b.slug, e.path)));
          if (res.skipped) { refused++; warnings.push(res.skipped); continue; }
          warnings.push(...(res.notes || []));
          if (!res.content) continue;
          files.push({ path: e.path, mode: e.mode, content: res.content, diff: res.diff });
          const d = res.did;
          if (d.timeouts.length) done.add('timeouts');
          if (d.concurrency) done.add('concurrency');
          if (d.persist) done.add('persist-credentials');
          for (const t of d.timeouts) lines.push(`- ${e.path}: \`timeout-minutes: ${t.minutes}\` on job \`${t.job}\` (${t.from == null ? 'no recent successful run to measure, so the 30-minute default' : `longest of the last ${HISTORY_RUNS} successful runs ${Math.ceil(t.from / 60)} min, times 3, rounded up`})`);
          if (d.concurrency) lines.push(`- ${e.path}: a concurrency group named after the workflow; superseded runs are cancelled on pull requests only`);
          if (d.persist) lines.push(`- ${e.path}: \`persist-credentials: false\` on ${d.persist} checkout step${d.persist === 1 ? '' : 's'} in jobs that never push`);
        }
        if (!files.length && refused) fail(`Nothing GutCheck can change safely:\n${warnings.join('\n')}`);
        if (!files.length) nothing(`The workflows on origin/${b.def} already have ${want.join(', ')}.`);
        const what = PARTS.filter((x) => done.has(x)).map((x) => ({ timeouts: 'job timeouts', concurrency: 'PR concurrency', 'persist-credentials': 'persist-credentials: false' })[x]).join(', ');
        return prPlan(r, ctx, b, {
          name: 'workflow-harden', files, summary: `${what} in ${files.length} workflow${files.length === 1 ? '' : 's'}`,
          message: `ci: add ${what} to workflows`, title: `ci: add ${what} to workflows`,
          body: `Line-based edits; comments and formatting are kept.\n\n${lines.join('\n')}`,
          warnings, note: lines.length ? lines.map((l) => l.slice(2)).join('. ').replace(/`/g, '') + '.' : null,
        });
      },
    },

    'dependabot-groups': {
      async plan(r, p, ctx) {
        const b = await base(r, ctx);
        const e = (await tree(r, ctx, b.sha, '.github/')).find((x) => /^\.github\/dependabot\.ya?ml$/.test(x.path));
        if (!e) fail(`origin/${b.def} has no .github/dependabot.yml. Add one first (gutcheck fix <repo> no-dependabot-config).`);
        const text = await blob(r, ctx, e);
        if (text == null) fail(`${e.path} is too large to read.`);
        const res = groupDependabot(e.path, text);
        if (res.skipped) fail(res.skipped);
        if (!res.content) nothing(`Every entry in ${e.path} already has groups and a cooldown.`);
        const lines = res.added.map((a) => `- ${a.eco} (${a.dir}): ${[a.groups && 'a minor-and-patch group', a.cooldown && 'a 7-day cooldown'].filter(Boolean).join(' and ')}`);
        return prPlan(r, ctx, b, {
          name: 'dependabot-groups', files: [{ path: e.path, mode: e.mode, content: res.content, diff: res.diff }],
          summary: `group Dependabot updates and add a cooldown (${res.added.length} entr${res.added.length === 1 ? 'y' : 'ies'})`,
          message: 'deps: group Dependabot updates and add a cooldown', title: 'deps: group Dependabot updates and add a cooldown',
          body: `Minor and patch updates arrive as one PR per ecosystem (majors stay separate), and new releases wait 7 days first. Security updates are never delayed. Comments and formatting are kept.\n\n${lines.join('\n')}`,
        });
      },
    },

    'changelog-from-tags': {
      async plan(r, p, ctx) {
        const b = await base(r, ctx);
        const top = await tree(r, ctx, b.sha, '');
        const have = top.find((x) => /^(changelog|changes|history)(\.md|\.txt|\.rst)?$/i.test(x.path));
        if (have) nothing(`origin/${b.def} already has ${have.path}.`);
        const t = await readGit(ctx, ['for-each-ref', '--merged', b.sha, '--format=%(refname:strip=2)%00%(creatordate:short)', 'refs/tags'], r.path);
        const tags = (t.ok ? t.stdout.split('\n') : []).map((l) => l.split('\0')).filter(([n, d]) => VERSION_TAG.test(n || '') && /^\d{4}-\d{2}-\d{2}$/.test(d || '')).map(([name, date]) => ({ name, date }));
        if (!tags.length) nothing(`No version tags (v1.2.3 or 1.2.3) on origin/${b.def} to build a changelog from.`);
        const sections = await buildSections(r, ctx, tags);
        const content = buildChangelog(sections, b.slug);
        return prPlan(r, ctx, b, {
          name: 'changelog', files: [{ path: 'CHANGELOG.md', mode: '100644', content, diff: newFileDiff('CHANGELOG.md', content) }],
          summary: `CHANGELOG.md from ${sections.length} tag${sections.length === 1 ? '' : 's'}`,
          message: 'docs: add CHANGELOG.md drafted from tags', title: 'docs: add CHANGELOG.md drafted from tags',
          body: `A first CHANGELOG.md in Keep a Changelog style, drafted from ${sections.length} version tag${sections.length === 1 ? '' : 's'} and the commit subjects between them. Edit the entries into prose for users before merging.`,
          note: 'Commit subjects are a draft: tidy them before you merge.',
        });
      },
    },
  };

  // Newest first: each tag's commit subjects since the tag before it.
  async function buildSections(r, ctx, tags) {
    const sorted = sortTags(tags).slice(0, MAX_TAGS + 1);
    const out = [];
    for (const [i, tag] of sorted.slice(0, MAX_TAGS).entries()) {
      const prev = sorted[i + 1];
      const range = prev ? [`refs/tags/${prev.name}..refs/tags/${tag.name}`] : [`refs/tags/${tag.name}`];
      const l = await readGit(ctx, ['log', '--no-merges', '--format=%s', '-n', String(MAX_SUBJECTS * 2), ...range, '--'], r.path);
      out.push({ ...tag, prev: prev ? prev.name : null, subjects: (l.ok ? l.stdout.split('\n') : []).map((s) => cleanText(s, 200)).filter(Boolean) });
    }
    return out;
  }

  return { actions, pickMinutes };
};
module.exports.PARTS = PARTS;
module.exports.pickMinutes = pickMinutes;
