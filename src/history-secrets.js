// Deep scan only, and only when gitleaks or trufflehog is installed: secrets anywhere in a repo's git
// history, not just in the files checked out now. Opt-in by nature: Deep scan is ticked per scan.
//
// The tool never reads the repo itself. GutCheck first makes a bare local clone in a temp folder through
// its safe git layer (the repo's own hooks, filters and diff drivers are off), so the copy has a fresh
// config with nothing from the repo, and the repo cannot ship a .gitleaks.toml or .gitleaksignore that
// hides its own findings. The tool runs on that copy with no network checks (trufflehog
// --no-verification) and redaction on (gitleaks --redact). Only the rule, file, line, short commit and
// date are kept: the matched text is dropped before anything is stored. The copy is deleted afterwards.

const fs = require('node:fs');
const path = require('node:path');
const { git, run } = require('./exec');
const { privateTmp } = require('./tmp-sweep');
const { findBin, containing, safePath } = require('./secrets-io');

const TIMEOUT_MS = 5 * 60 * 1000;
const MAX_KEEP = 50;
const TEXT = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, n);
const TOOLS = ['gitleaks', 'trufflehog'];

// The first tool on PATH that is not inside the repo being scanned.
function pickTool(dir, env = process.env) {
  const ws = { repos: [{ path: dir }], root: null };
  for (const bin of TOOLS) {
    const real = findBin(bin, env);
    if (real && !containing(real, ws)) return { bin, path: real, env: { PATH: safePath(env.PATH, ws), GIT_NO_LAZY_FETCH: '1' } };
  }
  return null;
}

const item = (rule, file, line, commit, date) => ({ rule: TEXT(rule, 60) || 'secret', file: TEXT(file, 200), line: Number(line) || null, commit: TEXT(commit, 12), date: TEXT(date, 25) || null });

// gitleaks' JSON report: an array of findings. Secret and Match are never read.
function parseGitleaks(text) {
  let d;
  try { d = JSON.parse(text || '[]'); } catch { return null; }
  return Array.isArray(d) ? d.map((f) => item(f.RuleID || f.Description, f.File, f.StartLine, f.Commit, f.Date)) : null;
}

// trufflehog's JSON lines. Raw, RawV2 and Redacted are never read.
function parseTrufflehog(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    let f;
    try { f = JSON.parse(line); } catch { continue; }
    const g = (f.SourceMetadata && f.SourceMetadata.Data && f.SourceMetadata.Data.Git) || null;
    if (!g || !f.DetectorName) continue;
    out.push(item(f.DetectorName, g.file, g.line, g.commit, g.timestamp));
  }
  return out;
}

// -> { tool, total, findings: [{ rule, file, line, commit, date }] } or { tool, error }, or null (no tool).
async function scanHistorySecrets(dir, opts = {}) {
  const tool = opts.tool || pickTool(dir, opts.env);
  if (!tool) return null;
  const tmp = privateTmp('gutcheck-history-'); // also removes a killed run's day-old copy
  try {
    const copy = path.join(tmp, 'repo.git');
    const c = await git(['clone', '--bare', '--quiet', '--', dir, copy], { cwd: dir, timeout: TIMEOUT_MS });
    if (!c.ok) return { tool: tool.bin, error: 'could not make a private copy of the history to scan' };
    const report = path.join(tmp, 'report.json');
    let found;
    if (tool.bin === 'gitleaks') {
      const common = ['--redact', '--no-banner', '--exit-code', '0', '--report-format', 'json', '--report-path', report, '--log-level', 'error'];
      let r = await run(tool.path, ['git', ...common, copy], { cwd: tmp, env: tool.env, timeout: TIMEOUT_MS });
      if (!r.ok && !fs.existsSync(report)) r = await run(tool.path, ['detect', '--source', copy, ...common], { cwd: tmp, env: tool.env, timeout: TIMEOUT_MS }); // gitleaks before 8.19
      if (!r.ok || !fs.existsSync(report)) return { tool: tool.bin, error: 'gitleaks did not finish' };
      found = parseGitleaks(fs.readFileSync(report, 'utf8'));
    } else {
      const r = await run(tool.path, ['git', `file://${copy}`, '--json', '--no-verification', '--no-update', '--fail=false'], { cwd: tmp, env: tool.env, timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
      if (!r.ok) return { tool: tool.bin, error: 'trufflehog did not finish' };
      found = parseTrufflehog(r.stdout);
    }
    if (!found) return { tool: tool.bin, error: `could not read ${tool.bin}'s report` };
    // One entry per rule and file: the same key in many commits is one leak to rotate.
    const seen = new Map();
    for (const f of found) { const k = `${f.rule}\0${f.file}`; if (!seen.has(k)) seen.set(k, f); }
    const unique = [...seen.values()];
    return { tool: tool.bin, total: unique.length, findings: unique.slice(0, MAX_KEEP) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// The finding: every leak is listed by rule, file and commit, never by value.
function checkHistorySecrets(s) {
  const hs = s.hygiene && s.hygiene.historySecrets;
  if (!hs || hs.error || !hs.total) return [];
  const where = hs.findings.slice(0, 6).map((f) => `${f.rule} in ${f.file}${f.commit ? ` (commit ${f.commit.slice(0, 7)})` : ''}`);
  return [{
    id: 'history-secrets', category: 'Secrets', severity: 'error', title: `${hs.total} secret${hs.total === 1 ? '' : 's'} in git history (${hs.tool})`,
    detail: `${where.join('; ')}${hs.total > where.length ? `; and ${hs.total - where.length} more` : ''}. Deleting a file does not remove it from history: anyone with a clone can still read the value. Revoke and replace each one first; rewriting history is optional and only the owner's call.`,
  }];
}

module.exports = { checkHistorySecrets, scanHistorySecrets, pickTool, parseGitleaks, parseTrufflehog };
