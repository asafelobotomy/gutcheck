// The command line's own behaviour: short flags, "did you mean", per-command help, readable output
// for every command, --fail-on exit codes, and clone from GitHub (gh stubbed, temp repos only).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isolatedEnv } = require('./helpers/env');
const { main } = require('../src/cli');
const { parseArgs, usageError, commandHelp, nearest } = require('../src/cli-args');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
function workspace() {
  const root = tmp('gutcheck-uxws-');
  const d = path.join(root, 'alpha');
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  sh(d, 'config', 'user.email', 't@t'); sh(d, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(d, 'README.md'), '# alpha\n');
  sh(d, 'add', 'README.md');
  sh(d, 'commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(d, '__pycache__'));
  fs.writeFileSync(path.join(d, '__pycache__', 'x.pyc'), 'x');
  return root;
}
function runner(env, engineOpts = {}) {
  return async (...argv) => { const o = []; const e = []; const code = await main(argv, { out: (s) => o.push(s), err: (s) => e.push(s), env, engineOpts }); return { code, out: o.join('\n'), err: e.join('\n') }; };
}

test('cli args: -h and -V, "--" ends options, typos name the nearest word', () => {
  assert.deepEqual(parseArgs(['-h']).flags, { help: true });
  assert.deepEqual(parseArgs(['-V']).flags, { version: true });
  assert.deepEqual(parseArgs(['ignore', 'r', 'id', '--', '--not-a-flag']), { _: ['ignore', 'r', 'id', '--not-a-flag'], flags: {} });
  assert.match(usageError('findigs', {}), /unknown command "findigs" \(did you mean findings\?\)/);
  assert.match(usageError('scan', { yess: true }), /unknown option --yess \(did you mean --yes\?\)/);
  assert.match(usageError('scan', { x: true }), /unknown option -x$/);
  assert.equal(usageError('zzzzzz', {}), 'unknown command "zzzzzz"', 'nothing close: no guess');
  assert.match(usageError('github', {}, ['serch']), /unknown github command "serch" \(did you mean search\?\)/);
  assert.match(usageError('agents', {}, []), /agents needs one of: usage/);
  assert.match(usageError('history', { limit: '0' }), /--limit is a whole number/);
  assert.match(usageError('scan', { 'fail-on': 'bad' }), /--fail-on is error, warn or info/);
  assert.equal(nearest('puhs', ['push', 'pull']), 'push');
  assert.match(commandHelp('fix'), /fix <repo> all/);
  assert.ok(!/^ {2}ignore /m.test(commandHelp('unignore')), 'one command, not its neighbours');
  assert.equal(commandHelp('nope'), null);
});

test('cli: help, usage errors print nothing else and exit 1', async () => {
  const run = runner(isolatedEnv({ GUTCHECK_DATA_DIR: tmp('gutcheck-uxdata-') }));
  assert.equal((await run('-V')).out, require('../package.json').version);
  assert.match((await run('-h')).out, /Usage: gutcheck <command>/);
  const h = await run('help', 'github');
  assert.equal(h.code, 0);
  assert.match(h.out, /github clone <owner\/name\.\.\.>/);
  assert.match((await run('fix', '--help')).out, /^Usage: gutcheck fix/);
  for (const argv of [['help', 'nope'], ['scna'], ['github'], ['baseline', 'start'], ['history', '--limit', 'x'], ['github', 'clone', 'not-a-ref']]) {
    const r = await run(...argv);
    assert.equal(r.code, 1, argv.join(' '));
    assert.equal(r.out, '', argv.join(' '));
  }
});

test('cli: repo, clutter, actions and history read as text; --json keeps the data; --fail-on exits 3', async () => {
  const root = workspace();
  const run = runner(isolatedEnv({ GUTCHECK_DATA_DIR: tmp('gutcheck-uxdata-') }));
  try {
    const repo = await run('repo', 'alpha', '--root', root);
    assert.equal(repo.code, 0, repo.err);
    assert.match(repo.out, /^alpha {2}[A-F] \d+\/100/);
    assert.match(repo.out, /git: on main/);
    assert.match(repo.out, /\[no-remote\]/);
    assert.equal(JSON.parse((await run('repo', 'alpha', '--json', '--root', root)).out).name, 'alpha');
    const cl = await run('clutter', 'alpha', '--root', root);
    assert.match(cl.out, /alpha: 1 item/);
    assert.match(cl.out, /delete .* __pycache__\/ {2}Python bytecode cache/);
    assert.match((await run('actions')).out, /^fetch +Fetch all remotes/m);
    assert.match((await run('history')).out, /has not changed anything yet/);
    assert.match((await run('quality', '--root', root)).out, /alpha: \d+ files?/);

    assert.equal((await run('findings', '--root', root, '--fail-on', 'warn')).code, 3);
    assert.equal((await run('findings', '--root', root, '--fail-on', 'error')).code, 0);
    assert.equal((await run('scan', root, '--fail-on', 'info')).code, 3);
    const cat = await run('findings', '--root', root, '--category', 'nope');
    assert.equal(cat.code, 1);
    assert.match(cat.err, /no category "nope"\. Categories here: /);
    const typo = await run('fix', 'alpha', 'no-remot', '--root', root);
    assert.equal(typo.code, 1);
    assert.match(typo.err, /Did you mean no-remote\?/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cli: github clone previews, runs only with --yes, and the clone joins the workspace', async () => {
  const root = workspace();
  const data = tmp('gutcheck-uxdata-');
  const calls = [];
  const githubRun = async (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'me\n', stderr: '' };
    if (args[0] === 'repo' && args[1] === 'clone') {
      const dest = args[3];
      fs.mkdirSync(dest);
      sh(dest, 'init', '-q', '-b', 'main');
      sh(dest, 'config', 'user.email', 't@t'); sh(dest, 'config', 'user.name', 't');
      sh(dest, 'commit', '-q', '--allow-empty', '-m', 'init');
      return { ok: true, stdout: '', stderr: '' };
    }
    return { ok: false, stdout: '', stderr: 'unexpected' };
  };
  const run = runner(isolatedEnv({ GUTCHECK_DATA_DIR: data }), { githubRun });
  try {
    const dest = path.join(root, 'tool');
    const pre = await run('github', 'clone', 'octo/tool', 'octo/alpha', '--root', root);
    assert.equal(pre.code, 0, pre.err);
    assert.match(pre.out, new RegExp(`\\$ gh repo clone octo/tool ${dest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} -- --no-recurse-submodules`));
    assert.match(pre.err, /octo\/alpha: .*alpha already exists/);
    assert.match(pre.out, /Nothing was run/);
    assert.ok(!fs.existsSync(dest), 'the preview runs nothing');
    assert.ok(!calls.some((c) => c.startsWith('gh repo clone')));

    const ran = await run('github', 'clone', 'https://github.com/octo/tool.git', '--yes', '--root', root);
    assert.equal(ran.code, 0, ran.err);
    assert.match(ran.out, /^ok {4}  Clone octo\/tool/m);
    assert.ok(fs.existsSync(path.join(dest, '.git')));
    assert.match(fs.readFileSync(path.join(data, 'audit.log'), 'utf8'), /gh-clone/);
    assert.match((await run('scan', root)).out, /tool/, 'the new clone is in the next scan');

    const again = await run('github', 'clone', 'octo/tool', '--root', root);
    assert.equal(again.code, 1, 'a folder already there is refused');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cli: github clone respects Read-only mode', async () => {
  const root = workspace();
  const data = tmp('gutcheck-uxdata-');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ readOnly: true }));
  const run = runner(isolatedEnv({ GUTCHECK_DATA_DIR: data }), { githubRun: async () => ({ ok: false, stdout: '', stderr: 'no' }) });
  try {
    const r = await run('github', 'clone', 'octo/tool', '--yes', '--root', root);
    assert.equal(r.code, 1);
    assert.match(r.err, /Read-only mode is on/);
    assert.ok(!fs.existsSync(path.join(root, 'tool')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
