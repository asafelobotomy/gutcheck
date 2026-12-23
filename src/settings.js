// settings.json: always a plain object, written atomically (temp file + rename) so a crash mid-write
// cannot leave half a file. A file that does not parse is kept aside as settings.json.bad rather
// than silently overwritten, so the user's choices can be recovered, and Read-only mode is turned on:
// the damaged file may have had it on, and a guess must not allow changes.
const fs = require('node:fs');
const { writeAtomic } = require('./atomic');
const diag = require('./diag');

const SAFE = { readOnly: true }; // what a damaged settings file reads as
const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

function createSettingsStore(file, io = fs) {
  function load() {
    let text;
    try { text = io.readFileSync(file, 'utf8'); } catch { return {}; }
    try {
      const v = JSON.parse(text);
      if (isObject(v)) return v;
    } catch {}
    // The lost settings may have had Read-only mode on, so it is on until the user says otherwise.
    try {
      io.renameSync(file, file + '.bad');
      diag.warn(`[GUTCHECK-003] ${file} could not be read; kept as ${file}.bad. Read-only mode is on until you turn it off.`);
      save(SAFE);
    } catch {}
    return { ...SAFE };
  }
  function save(s) {
    writeAtomic(file, JSON.stringify(s, null, 2), { io });
    return s;
  }
  const update = (patch) => save({ ...load(), ...(isObject(patch) ? patch : {}) });
  return { load, update };
}

module.exports = { createSettingsStore };
