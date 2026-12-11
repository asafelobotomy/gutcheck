// More than one workspace folder: settings.root stays the main one (History, trends and "new since
// last scan" are kept per main folder), and settings.extraRoots lists up to MAX_EXTRA more folders
// whose repos join every scan of the main one. A scan of any other folder stays that folder only.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { expandHome } = require('./util');

const MAX_EXTRA = 10;

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const same = (a, b) => !!a && !!b && path.resolve(a) === path.resolve(b);

// Clean list: absolute, no duplicates, never the main folder or one inside another listed folder.
function normalizeExtraRoots(list, main = null) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (typeof x !== 'string' || !x.trim() || x.length > 1000 || /[\x00-\x1f]/.test(x)) continue;
    const abs = path.resolve(expandHome(x.trim(), os.homedir()));
    if (same(abs, main) || out.some((o) => same(o, abs))) continue;
    out.push(abs);
    if (out.length >= MAX_EXTRA) break;
  }
  return out;
}

// The extra folders to scan with `root`: only when root is the main workspace folder, and only
// those that exist now.
function extrasFor(root, settings) {
  const s = settings || {};
  if (!same(root, s.root)) return [];
  return normalizeExtraRoots(s.extraRoots, s.root).filter(isDir);
}

// Add or remove one folder. Returns { ok, extraRoots, error? } and the patch to store.
function changeExtraRoots(settings, { add, remove } = {}) {
  const s = settings || {};
  let list = normalizeExtraRoots(s.extraRoots, s.root);
  if (add) {
    const abs = path.resolve(expandHome(String(add).trim(), os.homedir()));
    if (!isDir(abs)) return { ok: false, error: `${abs} is not a folder.` };
    if (same(abs, s.root)) return { ok: false, error: 'That is already the main workspace folder.' };
    if (list.length >= MAX_EXTRA && !list.some((o) => same(o, abs))) return { ok: false, error: `At most ${MAX_EXTRA} more folders.` };
    list = normalizeExtraRoots([...list, abs], s.root);
  }
  if (remove) {
    const abs = path.resolve(expandHome(String(remove).trim(), os.homedir()));
    list = list.filter((o) => !same(o, abs));
  }
  return { ok: true, extraRoots: list, patch: { extraRoots: list } };
}

module.exports = { normalizeExtraRoots, extrasFor, changeExtraRoots, MAX_EXTRA };
