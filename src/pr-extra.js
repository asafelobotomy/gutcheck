// Two reads about open pull requests that the batched repo query does not cover, made only for repos
// that need them:
//  - workflow runs waiting for a maintainer's approval (conclusion action_required) on a PR's head
//    commit: one REST call per repo with open PRs and workflows;
//  - PRs a later merged PR has overtaken: every file the open PR changes was changed again by a PR
//    merged after it was opened, AND that PR's title names a newer version than the open one's
//    ("uq 0.3.92 checksum" against a merged "uq 0.3.93 checksum"). Both must hold. One GraphQL call,
//    and only when an open non-Dependabot PR names a version in its title.
// Titles and paths are GitHub's text: kept as data, never run.

const os = require('node:os');
const { json: execJson } = require('./exec');
const github = require('./github');
const { cmpVersion, COMMAND_TIMEOUT_MS } = require('./util');

const MAX_CANDIDATES = 10;
const MERGED = 30; // recently merged PRs compared against
const FILES = 100;
const VERSION_IN_TITLE = /(?:^|[^\w.])v?(\d+(?:\.\d+){1,3})(?!\w|\.\d)/;
const isBot = (pr) => /^dependabot\//.test(pr.headRefName || '') || /^renovate\//.test(pr.headRefName || '');

const titleVersion = (t) => { const m = VERSION_IN_TITLE.exec(String(t || '')); return m ? m[1] : null; };
// The words of a title other than its version, for "same kind of change" (3+ letters, lower case).
const words = (t) => new Set(String(t || '').toLowerCase().replace(/v?\d+(\.\d+)+/g, ' ').split(/[^a-z]+/).filter((w) => w.length >= 3));

// open: { number, title, createdAt, files: [path], filesComplete }; merged: [{ number, title, mergedAt, files, filesComplete }]
// -> the newest merged PR that overtook it, or null.
function supersededBy(open, merged) {
  const v = titleVersion(open.title);
  if (!v || !open.filesComplete || !open.files.length) return null;
  const mine = words(open.title);
  const hits = (merged || []).filter((m) => {
    if (!m.mergedAt || !open.createdAt || Date.parse(m.mergedAt) <= Date.parse(open.createdAt)) return false;
    const mv = titleVersion(m.title);
    if (!mv || cmpVersion(mv, v) <= 0) return false;
    if (![...words(m.title)].some((w) => mine.has(w))) return false; // same kind of change, not any newer version
    const changed = new Set(m.files);
    return open.files.every((f) => changed.has(f));
  });
  hits.sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
  return hits.length ? { number: hits[0].number, title: hits[0].title, version: titleVersion(hits[0].title), from: v } : null;
}

const fileList = (c) => ({ files: ((c && c.nodes) || []).map((n) => n && n.path).filter((p) => typeof p === 'string'), filesComplete: !!c && (c.totalCount || 0) <= FILES });

async function fetchSuperseding(ref, prs, { json = execJson } = {}) {
  const cands = prs.filter((p) => !isBot(p) && titleVersion(p.title)).slice(0, MAX_CANDIDATES);
  if (!cands.length) return new Map();
  const one = cands.map((p, i) => `p${i}: pullRequest(number: ${Number(p.number)}) { createdAt files(first: ${FILES}) { totalCount nodes { path } } }`).join('\n');
  const query = `query($o:String!,$n:String!){ repository(owner:$o, name:$n) {
    merged: pullRequests(states: MERGED, first: ${MERGED}, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number title mergedAt files(first: ${FILES}) { totalCount nodes { path } } } }
    ${one} } }`;
  const r = await json('gh', ['api', 'graphql', '-f', `query=${query}`, '-f', `o=${ref.owner}`, '-f', `n=${ref.name}`], { timeout: COMMAND_TIMEOUT_MS, cwd: os.homedir() });
  if (json === execJson) github.noteCall('graphql');
  const repo = r.ok && r.data && r.data.data && r.data.data.repository;
  if (!repo) return new Map();
  const merged = ((repo.merged && repo.merged.nodes) || []).filter(Boolean).map((m) => ({ number: m.number, title: String(m.title || ''), mergedAt: m.mergedAt, ...fileList(m.files) }));
  const out = new Map();
  cands.forEach((p, i) => {
    const n = repo['p' + i];
    if (!n) return;
    const hit = supersededBy({ number: p.number, title: p.title, createdAt: n.createdAt, ...fileList(n.files) }, merged);
    if (hit) out.set(p.number, hit);
  });
  return out;
}

// Runs waiting for approval: [{ id, name, headSha }]. null when they could not be read.
async function fetchAwaitingRuns(ref, { json = execJson } = {}) {
  const r = await json('gh', ['api', `repos/${ref.owner}/${ref.name}/actions/runs?status=action_required&per_page=50`, '--jq', '[.workflow_runs[] | {id, name, head_sha}]'], { timeout: COMMAND_TIMEOUT_MS, cwd: os.homedir() });
  if (json === execJson) github.noteCall('core');
  if (!r.ok || !Array.isArray(r.data)) return null;
  return r.data.filter((x) => x && Number.isSafeInteger(x.id) && /^[0-9a-f]{40}$/.test(x.head_sha || '')).map((x) => ({ id: x.id, name: String(x.name || 'workflow').slice(0, 120), headSha: x.head_sha }));
}

// Adds pr.awaitingRuns and pr.supersededBy to a repo's open PRs (in place). Skipped when the GitHub
// limit is nearly spent: unknown, never "none".
async function enrichPrs(ref, gh, { hasWorkflows, json } = {}) {
  const prs = (gh && gh.prs) || [];
  if (!prs.length || (gh.remote && gh.remote.archived) || github.getRate().limited) return;
  const [runs, sup] = await Promise.all([
    hasWorkflows ? fetchAwaitingRuns(ref, { json }) : null,
    fetchSuperseding(ref, prs, { json }),
  ]);
  for (const p of prs) {
    if (runs) p.awaitingRuns = runs.filter((x) => x.headSha === p.headRefOid).map(({ id, name }) => ({ id, name }));
    if (!p.superseded && sup.has(p.number)) p.supersededBy = sup.get(p.number);
  }
}

module.exports = { enrichPrs, supersededBy, titleVersion, fetchSuperseding, fetchAwaitingRuns };
