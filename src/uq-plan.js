// Plans that outlive one process, for a file manager's Git menu (uQportal): `gutcheck plan` shows the
// exact commands and returns a signed token; `gutcheck apply <token>` plans the same thing again and
// runs it only when the commands are identical to the ones shown, within 5 minutes. The token is
// signed with a key kept in GutCheck's data folder (0600), so only this user's GutCheck made it; it
// carries the request, never a command to run.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createGitHubGet } = require('./github-get');
const { appendAudit } = require('./audit');
const { createSettingsStore } = require('./settings');
const { validRef } = require('./remote-settings');
const { scanClone } = require('./uq-oyster');

const TTL_MS = 5 * 60 * 1000;
const SAFE_TYPES = new Set(['fetch', 'pull', 'push']); // may skip the confirm sheet, if the user chose that
const KEY_FILE = 'uq-plan.key';

function key(dir) {
  const file = path.join(dir, KEY_FILE);
  try { const k = fs.readFileSync(file); if (k.length === 32) return k; } catch {}
  const k = crypto.randomBytes(32);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, k, { mode: 0o600 });
  return k;
}
const b64 = (s) => Buffer.from(s).toString('base64url');
const mac = (dir, body) => crypto.createHmac('sha256', key(dir)).update(body).digest('base64url');
// What the preview showed: a change to any of it (a new file for Commit all, say) means a new preview.
const digest = (p) => crypto.createHash('sha256').update(JSON.stringify([p.title, p.commands, p.warnings || [], p.confirmName || null])).digest('hex');

function sign(dir, payload) { const body = b64(JSON.stringify(payload)); return `${body}.${mac(dir, body)}`; }
function verify(dir, token, now = Date.now()) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return { error: 'Not a GutCheck plan token.' };
  const want = Buffer.from(mac(dir, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { error: 'Not a GutCheck plan token.' };
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return { error: 'Not a GutCheck plan token.' }; }
  if (!p || typeof p.ts !== 'number' || now - p.ts > TTL_MS || p.ts > now + 60000) return { error: 'This preview is more than 5 minutes old, so nothing ran. Look at it again.' };
  return { payload: p };
}

// "owner/name" (or a GitHub URL) to { owner, name }.
function parseRepoRef(s) {
  const m = String(s || '').trim().replace(/\.git$/, '').match(/^(?:https:\/\/github\.com\/)?([^/\s]+)\/([^/\s]+)$/);
  const ref = m ? { owner: m[1], name: m[2] } : null;
  return ref && validRef(ref) ? ref : null;
}

// A clone or fork into any folder the user picked (github-get.js does the checks and the run).
function cloner(dataDir, into) {
  const store = createSettingsStore(path.join(dataDir, 'settings.json'));
  return createGitHubGet({ root: () => into, local: () => [], readOnly: () => !!store.load().readOnly, audit: (e) => appendAudit(path.join(dataDir, 'audit.log'), { ...e, via: 'uq' }) });
}

const cloneItem = (a) => { const ref = parseRepoRef(a.repo); return ref ? { ...ref, kind: a.fork ? 'fork' : 'clone' } : null; };
const realDir = (d) => { try { const r = fs.realpathSync(path.resolve(String(d))); return fs.statSync(r).isDirectory() ? r : null; } catch { return null; } };

// One plan, in-process. folder: the repo (or, for a clone, the folder it goes into).
// action: { type, ...params } as `gutcheck actions` lists, or { type: 'clone', repo: 'owner/name', fork }.
async function planIn(engine, folder, action) {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') return { ok: false, error: 'Pass an action: {"type": "push"}.' };
  if (action.type === 'clone') {
    const into = realDir(folder);
    if (!into) return { ok: false, error: 'Pick a folder to clone into.' };
    const item = cloneItem(action);
    if (!item) return { ok: false, error: 'Name the repository as owner/name.' };
    const gg = cloner(engine.dataDir, into);
    const [p] = await gg.plan([item]);
    if (!p || !p.ok) return { ok: false, error: (p && p.error) || 'Could not plan the clone.' };
    return { ok: true, gg, inner: p.token, title: p.title, risk: p.risk, commands: p.display.map((d) => d.text), warnings: p.warnings || [], note: p.note, undo: p.undo, confirmName: null, dir: into, dest: p.dest };
  }
  const one = await engine.single(folder);
  if (!one.ok) return { ok: false, error: one.error };
  const r = await engine.plan({ items: [{ repo: one.repo.path, action }] });
  if (!r.ok) return r;
  const p = r.plans[0];
  if (!p || !p.ok) return { ok: false, error: (p && p.error) || 'Nothing to do.' };
  return { ok: true, inner: p.token, title: p.title, risk: p.risk, commands: p.commands, warnings: p.warnings || [], note: p.note, undo: p.undo, confirmName: p.confirmName || null, dir: one.repo.path, repo: one.repo.name };
}

async function plan(engine, folder, action) {
  const p = await planIn(engine, folder, action);
  if (!p.ok) return p;
  const token = sign(engine.dataDir, { v: 1, ts: Date.now(), folder: p.dir, action, digest: digest(p) });
  const { gg, inner, ...shown } = p;
  return { ...shown, token, safe: p.risk === 'safe' && SAFE_TYPES.has(action.type) };
}

async function apply(engine, token, { confirm, scan = scanClone } = {}) {
  const v = verify(engine.dataDir, token);
  if (v.error) return { ok: false, error: v.error };
  const { folder, action } = v.payload;
  const p = await planIn(engine, folder, action);
  if (!p.ok) return { ok: false, error: `Nothing ran: ${p.error}` };
  if (digest(p) !== v.payload.digest) return { ok: false, error: 'Something changed since the preview, so nothing ran. Look at it again.' };
  if (p.confirmName && confirm !== p.confirmName) return { ok: false, confirmName: p.confirmName, error: `This is dangerous: type ${p.confirmName} to run it.` };
  if (p.gg) {
    const [r] = await p.gg.apply([p.inner]);
    const out = { ok: !!(r && r.ok), title: p.title, dir: r && r.dir, error: (r && r.error) || (r && r.ok ? undefined : 'A step failed, so the rest did not run.'), steps: ((r && r.results) || []).map((x) => ({ cmd: x.text, ok: x.ok, output: x.out })) };
    // A fresh clone is someone else's code: oysterAV (when installed) checks it before it is opened.
    if (out.ok && out.dir) {
      const sc = await scan(out.dir);
      if (sc.ran || sc.note) out.scan = sc;
      if (sc.note && sc.clean === true) out.note = sc.note;
      else if (sc.note) out.warnings = [sc.note];
    }
    return out;
  }
  const r = await engine.apply({ tokens: [p.inner], confirm: p.confirmName ? { [p.inner]: confirm } : {} });
  const x = r.results[0] || {};
  return { ok: r.ok, title: p.title, error: x.error || (r.ok ? undefined : 'A step failed, so the rest did not run.'), steps: x.steps || [] };
}

module.exports = { plan, apply, sign, verify, digest, parseRepoRef, TTL_MS, SAFE_TYPES };
