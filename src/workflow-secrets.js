// Which secrets a repo's workflows use, read from .github/workflows as text (never run). Only names
// are kept. The unused and missing secret checks (security-rules.js) compare them with the secret
// names GitHub lists for the repo, its organisation, its environments and Dependabot.

const fs = require('node:fs');
const path = require('node:path');

const MAX_FILES = 60;
const MAX_BYTES = 512 * 1024;
const NAME = '[A-Za-z_][A-Za-z0-9_]*';
const DOT_RE = new RegExp(`\\bsecrets\\.(${NAME})`, 'g');
const INDEX_RE = new RegExp(`\\bsecrets\\[\\s*['"](${NAME})['"]\\s*\\]`, 'g');
// Every secret at once: toJSON(secrets), or secrets[<expression>]. Any secret may be used then.
const DYNAMIC_RE = /\btoJSON\(\s*secrets\s*\)|\bsecrets\[\s*[^'"\s]/;
const INHERIT_RE = /^\s*secrets:\s*inherit\s*(#.*)?$/m;
// A reusable workflow in another repo: with `secrets: inherit` it can use any secret of this one.
const REMOTE_CALL_RE = /^\s*uses:\s*['"]?[^.\s'"][^\s'"]*\/\.github\/workflows\//m;
const ENV_INLINE_RE = /^[ \t]*environment:[ \t]*['"]?([^'"#\s{$][^'"#\n]*?)['"]?[ \t]*(#.*)?$/gm;
const ENV_BLOCK_RE = /^([ \t]*)environment:[ \t]*(#.*)?\n\1[ \t]+name:[ \t]*['"]?([^'"#\n$][^'"#\n]*?)['"]?[ \t]*(#.*)?$/gm;
const ENV_EXPR_RE = /^[ \t]*environment:[ \t]*['"]?\$\{\{|^[ \t]*environment:[ \t]*\n[ \t]+name:[ \t]*['"]?\$\{\{/m;
const BUILTIN = new Set(['GITHUB_TOKEN']);
const EXPR_RE = /\$\{\{([\s\S]*?)\}\}/g;
// The caller passes these secrets in, under names this repo's own list does not have.
const CALLED_RE = /^\s*(?:workflow_call:|on:.*\bworkflow_call\b|-\s*workflow_call\b)/m;

const namesIn = (s) => [DOT_RE, INDEX_RE].flatMap((re) => [...s.matchAll(re)].map((m) => m[1])).filter((n) => !BUILTIN.has(n));

// The secrets a workflow file cannot do without: read in a ${{ }} expression (so not a file called
// secrets.yaml or Python's secrets.token_hex), with no fallback (secrets.X || ...), and never tested for
// being empty, in an expression, a shell script or an `if:` on the env variable that holds it.
function requiredSecrets(code) {
  if (CALLED_RE.test(code)) return [];
  const need = new Set();
  const optional = new Set();
  for (const [, expr] of code.matchAll(EXPR_RE)) {
    for (const n of namesIn(expr)) (/\|\||&&|[!=]=|!\s*secrets\b/.test(expr) ? optional : need).add(n);
  }
  for (const m of code.matchAll(new RegExp(`^[ \\t]*(?:-[ \\t]+)?(${NAME}):[ \\t]*['"]?\\$\\{\\{([^}]*)\\}\\}['"]?[ \\t]*(?:#.*)?$`, 'gm'))) {
    const v = m[1];
    const shellTest = new RegExp(`(?:-[nz][ \\t]+"?|\\[\\[?[ \\t]+!?[ \\t]*"?)\\$\\{?${v}\\b|\\$\\{${v}:?[-+]|^[ \\t]*(?:-[ \\t]+)?if:.*\\benv\\.${v}\\b`, 'm');
    if (shellTest.test(code)) for (const n of namesIn(m[2])) optional.add(n);
  }
  return [...need].filter((n) => !optional.has(n));
}

// dir: the repo folder. -> { files, used: [name], required: [name] (requiredSecrets in any file),
// environments: [name], anyEnvironment, allMaybeUsed }
function workflowSecrets(dir) {
  const wfDir = path.join(dir, '.github', 'workflows');
  let names = [];
  try { names = fs.readdirSync(wfDir).filter((n) => /\.ya?ml$/i.test(n)).sort().slice(0, MAX_FILES); } catch { return null; }
  const used = new Set();
  const required = new Set();
  const envs = new Set();
  let allMaybeUsed = false;
  let anyEnvironment = false;
  let files = 0;
  for (const n of names) {
    let text;
    try {
      const p = path.join(wfDir, n);
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.size > MAX_BYTES) { allMaybeUsed = true; continue; } // unread: cannot say a secret is unused
      text = fs.readFileSync(p, 'utf8');
    } catch { allMaybeUsed = true; continue; }
    files++;
    const code = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    for (const s of namesIn(code)) used.add(s);
    for (const s of requiredSecrets(code)) required.add(s);
    if (DYNAMIC_RE.test(code)) allMaybeUsed = true;
    if (INHERIT_RE.test(code) && REMOTE_CALL_RE.test(code)) allMaybeUsed = true;
    if (ENV_EXPR_RE.test(code)) anyEnvironment = true;
    for (const m of code.matchAll(ENV_INLINE_RE)) envs.add(m[1].trim());
    for (const m of code.matchAll(ENV_BLOCK_RE)) envs.add(m[3].trim());
  }
  return { files, used: [...used].sort(), required: [...required].sort(), environments: [...envs].filter((e) => e && e.length <= 255).sort(), anyEnvironment, allMaybeUsed };
}

// GitHub stores secret names in upper case and compares them without case.
const norm = (n) => String(n).toUpperCase();

// wf: workflowSecrets(); have: { repo: [{ name, updatedAt }], org, env, dependabot: [name] | null each }.
// -> { unused: [{ name, updatedAt }], missing: [name], old: [{ name, updatedAt }] }. A list GitHub did
// not give (null) makes the answer unknown, never "missing".
function compareSecrets(wf, have, now = Date.now(), oldDays = 365) {
  const out = { unused: [], missing: [], old: [] };
  if (!wf || !have || !Array.isArray(have.repo)) return out;
  const used = new Set(wf.used.map(norm));
  if (!wf.allMaybeUsed) out.unused = have.repo.filter((s) => !used.has(norm(s.name)));
  const known = [have.repo.map((s) => s.name), have.org, have.env, have.dependabot];
  if (known.every(Array.isArray) && !wf.anyEnvironment) {
    const all = new Set(known.flat().map(norm));
    out.missing = wf.required.filter((n) => !all.has(norm(n)));
  }
  const unused = new Set(out.unused.map((s) => s.name));
  out.old = have.repo.filter((s) => !unused.has(s.name) && s.updatedAt && now - Date.parse(s.updatedAt) > oldDays * 86400000);
  return out;
}

module.exports = { workflowSecrets, compareSecrets };
