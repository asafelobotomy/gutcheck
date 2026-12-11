// The last workspace scan in full, so `gutcheck report --cached` can build the report without
// scanning again (no git calls, no GitHub). Every workspace scan from the app, the CLI or the MCP
// server writes last-scan.json in the private data folder (0600, like settings and the audit log).
// It holds what the scan found: findings never carry secret values (AGENTS.md), so neither does this.

const fs = require('node:fs');
const path = require('node:path');

const FILE = 'last-scan.json';
const VERSION = 1;

function writeLastScan(dir, root, results, { now = Date.now(), io = fs } = {}) {
  const file = path.join(dir, FILE);
  try {
    io.mkdirSync(dir, { recursive: true, mode: 0o700 });
    io.writeFileSync(file + '.tmp', JSON.stringify({ version: VERSION, ts: now, root, results: (results || []).filter(Boolean) }), { mode: 0o600 });
    io.renameSync(file + '.tmp', file);
    return true;
  } catch { return false; }
}

// -> { ts, root, results } or null (no scan stored yet, or an unknown format).
function readLastScan(dir, io = fs) {
  try {
    const v = JSON.parse(io.readFileSync(path.join(dir, FILE), 'utf8'));
    return v && v.version === VERSION && Array.isArray(v.results) ? v : null;
  } catch { return null; }
}

module.exports = { writeLastScan, readLastScan, FILE };
