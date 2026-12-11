// Line-based edits to workflow and Dependabot files. Each edit inserts whole lines at the indentation
// the file already uses; every existing line (comments, quoting, blank lines, line endings) stays byte
// for byte as it was, and nothing is reserialised. A file these rules cannot read with confidence is
// refused, and every edit is read back with the same audit that found the problem before it is offered.

const { auditWorkflow, runLines } = require('./workflows');
const { jobBlocks, stepRange } = require('./workflows-extra');
const { parseDependabot } = require('./dep-automation');

const indentOf = (l) => l.length - l.trimStart().length;
const live = (l) => !!l.trim() && !l.trim().startsWith('#');
const pad = (n) => ' '.repeat(n);

// Why a YAML file cannot be edited by line with confidence, or null. run: scripts are shell, not YAML.
function doubt(lines) {
  const run = new Set(runLines(lines));
  for (const [i, l] of lines.entries()) {
    if (/\t/.test(l.slice(0, indentOf(l)))) return `line ${i + 1} is indented with a tab`;
    if (run.has(i + 1) || !live(l)) continue;
    const code = l.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""').replace(/\s+#.*$/, '');
    if (/(?:^|[\s[{,:-])[&*][A-Za-z_][\w-]*/.test(code) || /^\s*<<\s*:/.test(code)) return `line ${i + 1} uses a YAML anchor, alias or merge key`;
    if (i > 0 && /^(---|\.\.\.)(\s|$)/.test(l)) return `line ${i + 1} starts a second YAML document`;
    if (/^[\w-]+:\s*[{[]/.test(code) && !/^[\w-]+:\s*\[[^\]]*\]\s*$/.test(code)) return `line ${i + 1} writes a top-level key in flow style`;
  }
  return null;
}

// inserts: [{ at, lines }], each placed before original line `at`. eol: '\r' for CRLF files.
function applyInserts(orig, inserts, eol = '') {
  const by = new Map();
  for (const x of inserts) by.set(x.at, [...(by.get(x.at) || []), ...x.lines]);
  const out = [];
  for (let i = 0; i <= orig.length; i++) {
    for (const l of by.get(i) || []) out.push(l + eol);
    if (i < orig.length) out.push(orig[i]);
  }
  return out;
}

// A unified diff of the inserts, two lines of context, as `git diff` would show it.
function diffInserts(file, orig, inserts) {
  const by = new Map();
  for (const x of inserts) by.set(x.at, [...(by.get(x.at) || []), ...x.lines]);
  const rows = [];
  let o = 0, n = 0;
  const len = orig.length && orig[orig.length - 1] === '' ? orig.length - 1 : orig.length; // the final newline is not a line
  for (let i = 0; i <= len; i++) {
    for (const l of by.get(i) || []) rows.push({ t: '+', l, o, n: ++n });
    if (i < len) rows.push({ t: ' ', l: orig[i].replace(/\r$/, ''), o: ++o, n: ++n });
  }
  const keep = rows.map(() => false);
  rows.forEach((r, i) => { if (r.t === '+') for (let k = Math.max(0, i - 2); k <= Math.min(rows.length - 1, i + 2); k++) keep[k] = true; });
  const out = [`--- a/${file}`, `+++ b/${file}`];
  for (let i = 0; i < rows.length;) {
    if (!keep[i]) { i++; continue; }
    let j = i;
    while (j < rows.length && keep[j]) j++;
    const h = rows.slice(i, j);
    const olds = h.filter((r) => r.t === ' ');
    const os = olds.length ? olds[0].o : h[0].o;
    out.push(`@@ -${os},${olds.length} +${h[0].n},${h.length} @@`, ...h.map((r) => r.t + r.l));
    i = j;
  }
  return out.join('\n');
}

const newFileDiff = (file, text) => { const l = text.replace(/\n$/, '').split('\n'); return [`--- /dev/null`, `+++ b/${file}`, `@@ -0,0 +1,${l.length} @@`, ...l.map((x) => '+' + x)].join('\n'); };

// "key: rest" on a line, with the column its key starts at (after any "- ").
function keyAt(l) {
  const m = /^(\s*)(-\s+)?['"]?([\w-]+)['"]?:(?:\s+(.*))?$/.exec(l);
  return m ? { indent: m[1].length + (m[2] || '').length, key: m[3], rest: (m[4] || '').replace(/(^|\s)#.*$/, '').trim() } : null;
}

const hasPullRequest = (code) => code.some((l) => /^\s*pull_request\s*:|^\s*-\s*['"]?pull_request['"]?\s*$|^on:.*\bpull_request\b(?!_)/.test(l));
const others = (x) => ['secretsInherit', 'botActor', 'unsecure', 'envWrite', 'deprecated', 'retired', 'node20', 'prTargetPolicy'].map((k) => x[k].length).join();

// One workflow file -> { content, diff, did: { timeouts: [{ job, minutes, from }], concurrency, persist }, skipped }.
// parts: Set of 'timeouts', 'concurrency', 'persist-credentials'. minutesFor(jobKey, jobName) -> { minutes, from }.
function hardenWorkflow(rel, text, parts, minutesFor = () => ({ minutes: 30, from: null })) {
  const orig = text.split('\n');
  const eol = orig.some((l) => l.endsWith('\r')) ? '\r' : '';
  const plain = orig.map((l) => l.replace(/\r$/, ''));
  const no = (why) => ({ skipped: `${rel}: ${why}, so GutCheck left it alone` });
  const why = doubt(plain);
  if (why) return no(why);
  const before = auditWorkflow(rel, plain.join('\n')).extra;
  const jobs = jobBlocks(plain);
  const unit = jobs.length ? indentOf(plain[jobs[0].start]) : 2;
  const inserts = [];
  const did = { timeouts: [], concurrency: false, persist: 0 };
  const notes = [];

  if (parts.has('timeouts')) for (const t of before.noTimeout) {
    const j = jobs.find((x) => x.start === t.line - 1);
    if (!j || j.props < 0 || !/^\s*['"]?[\w-]+['"]?:\s*(#.*)?$/.test(plain[j.start])) return no(`job ${t.job} is not a plain block`);
    const own = (re) => plain.findIndex((l, i) => i > j.start && i < j.end && indentOf(l) === j.props && re.test(l));
    const nameAt = own(/^\s*name:\s*\S/);
    const name = nameAt < 0 ? null : plain[nameAt].replace(/^\s*name:\s*/, '').replace(/\s+#.*$/, '').replace(/^(['"])(.*)\1$/, '$2');
    const runsOn = own(/^\s*runs-on:\s*(?:[^\s|>&*{[#]|\[[^\]]*\]\s*(#.*)?$)/);
    const { minutes, from } = minutesFor(j.name, name);
    inserts.push({ at: (runsOn >= 0 ? runsOn : j.start) + 1, lines: [`${pad(j.props)}timeout-minutes: ${minutes}`] });
    did.timeouts.push({ job: j.name, minutes, from });
  }

  if (parts.has('concurrency') && before.noConcurrency.length) {
    const run = new Set(runLines(plain));
    const code = plain.map((l, i) => (run.has(i + 1) || !live(l) ? '' : l.replace(/\s+#.*$/, '')));
    const at0 = plain.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
    if (!hasPullRequest(code)) notes.push(`${rel}: no concurrency added, since it is not triggered by pull_request`);
    else if (at0 < 0) return no('it has no plain "jobs:" line');
    else {
      let at = at0;
      while (at > 0 && /^#/.test(plain[at - 1])) at--;
      // The group is named after this file, not github.workflow: in a reusable workflow that is the
      // caller's name, so a called workflow would share (and cancel) its caller's group.
      const stem = rel.replace(/^.*\//, '').replace(/\.ya?ml$/i, '').replace(/[^\w.-]/g, '-');
      inserts.push({ at, lines: ['concurrency:', `${pad(unit)}group: ${stem}-\${{ github.event.pull_request.number || github.ref }}`, `${pad(unit)}cancel-in-progress: \${{ github.event_name == 'pull_request' }}`, ''] });
      did.concurrency = true;
    }
  }

  if (parts.has('persist-credentials')) for (const p of before.persist) {
    const i = p.line - 1;
    const m = /^(\s*)(-\s+)?uses:/.exec(plain[i]);
    if (!m) return no(`the checkout on line ${p.line} is not a plain step`);
    const k = m[1].length + (m[2] || '').length;
    const [s, e] = stepRange(plain, i);
    const w = plain.findIndex((l, x) => x >= s && x < e && (keyAt(l) || {}).key === 'with' && keyAt(l).indent === k);
    if (w >= 0) {
      if (keyAt(plain[w]).rest) return no(`the "with:" on line ${w + 1} is written inline`);
      const next = plain.findIndex((l, x) => x > w && x < e && live(l));
      inserts.push({ at: w + 1, lines: [`${pad(next >= 0 && indentOf(plain[next]) > k ? indentOf(plain[next]) : k + unit)}persist-credentials: false`] });
    } else inserts.push({ at: i + 1, lines: [`${pad(k)}with:`, `${pad(k + unit)}persist-credentials: false`] });
    did.persist++;
  }

  if (!inserts.length) return { skipped: null, notes, did, content: null };
  const out = applyInserts(orig, inserts, eol);
  // Read the result back: the fixed problems are gone, every job and every other finding is unchanged.
  const outPlain = out.map((l) => l.replace(/\r$/, ''));
  const after = auditWorkflow(rel, outPlain.join('\n')).extra;
  const fixedJobs = new Set(did.timeouts.map((t) => t.job));
  const ok = jobBlocks(outPlain).length === jobs.length && others(after) === others(before)
    && after.noTimeout.every((t) => !fixedJobs.has(t.job)) && after.persist.length === before.persist.length - did.persist
    && (!did.concurrency || !after.noConcurrency.length) && !doubt(outPlain);
  if (!ok) return no('the edited file did not read back as expected');
  return { content: out.join('\n'), diff: diffInserts(rel, orig, inserts), did, notes, skipped: null };
}

// .github/dependabot.yml -> { content, diff, added: [{ eco, dir, groups, cooldown }] } or { skipped }.
// Adds a minor-and-patch group and a 7-day cooldown to each `updates:` entry that lacks them.
function groupDependabot(rel, text) {
  const orig = text.split('\n');
  const eol = orig.some((l) => l.endsWith('\r')) ? '\r' : '';
  const plain = orig.map((l) => l.replace(/\r$/, ''));
  const no = (why) => ({ skipped: `${rel}: ${why}, so GutCheck left it alone` });
  const why = doubt(plain);
  if (why) return no(why);
  const entries = [];
  let cur = null;
  plain.forEach((l, i) => {
    if (!live(l)) return;
    const ind = indentOf(l);
    if (cur && ind <= cur.dash) { cur = null; }
    const m = /^(\s*)-\s+package-ecosystem:\s*['"]?([\w-]+)/.exec(l);
    if (m && !cur) { cur = { dash: m[1].length, k: keyAt(l).indent, start: i, last: i, eco: m[2], keys: new Set(['package-ecosystem']), unit: 0 }; entries.push(cur); return; }
    if (!cur) return;
    cur.last = i;
    const k = keyAt(l);
    if (k && k.indent === cur.k) cur.keys.add(k.key);
    else if (!cur.unit && ind > cur.k) cur.unit = ind - cur.k;
  });
  const parsed = parseDependabot(plain.join('\n'));
  if (!entries.length || parsed.length !== entries.length) return no('its update entries are not all "- package-ecosystem:" blocks');
  const inserts = [];
  const added = [];
  entries.forEach((e, n) => {
    const u = e.unit || 2;
    const lines = [];
    if (!e.keys.has('cooldown')) lines.push(`${pad(e.k)}cooldown:`, `${pad(e.k + u)}default-days: 7`);
    if (!e.keys.has('groups')) lines.push(`${pad(e.k)}groups:`, `${pad(e.k + u)}minor-and-patch:`, `${pad(e.k + 2 * u)}update-types: [minor, patch]`);
    if (lines.length) { inserts.push({ at: e.last + 1, lines }); added.push({ eco: e.eco, dir: parsed[n].dir, groups: !e.keys.has('groups'), cooldown: !e.keys.has('cooldown') }); }
  });
  if (!inserts.length) return { skipped: null, added, content: null };
  const out = applyInserts(orig, inserts, eol);
  const outPlain = out.map((l) => l.replace(/\r$/, ''));
  const back = parseDependabot(outPlain.join('\n'));
  if (back.length !== entries.length || !back.every((x) => x.groups && x.cooldown) || doubt(outPlain)) return no('the edited file did not read back as expected');
  return { content: out.join('\n'), diff: diffInserts(rel, orig, inserts), added, skipped: null };
}

module.exports = { hardenWorkflow, groupDependabot, applyInserts, diffInserts, newFileDiff, doubt };
