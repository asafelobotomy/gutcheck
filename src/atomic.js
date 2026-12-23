// One way to replace a file in GutCheck's data folder: write a temp file, then rename it over the
// target. The app, the CLI and the MCP server share that folder and can write at the same moment,
// so each write has its own temp name (a fixed "<file>.tmp" let two writers mix their bytes and
// one rename the other's half-written file, audit 2026-12-23 L3). Opened exclusively (wx), so a
// link planted at that name is never followed; removed again when the write fails.
const fs = require('node:fs');
const crypto = require('node:crypto');

function writeAtomic(file, text, { io = fs, mode = 0o600 } = {}) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    io.writeFileSync(tmp, text, { mode, flag: 'wx' });
    io.renameSync(tmp, file);
  } catch (e) {
    try { io.unlinkSync(tmp); } catch {}
    throw e;
  }
}

module.exports = { writeAtomic };
