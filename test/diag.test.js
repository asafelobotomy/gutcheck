// diag.js: problems have codes uQ can explain, and an error nothing caught leaves a record.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SRC = path.join(__dirname, '..', 'src');
// Runs a script in a process of its own, with its crash records in a folder of its own.
function node(script) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-diag-'));
  const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, XDG_STATE_HOME: state } });
  const dir = path.join(state, 'uq', 'crashes');
  const records = fs.existsSync(dir) ? fs.readdirSync(dir).map((d) => JSON.parse(fs.readFileSync(path.join(dir, d, 'crash.json'), 'utf8'))) : [];
  return { ...r, records };
}

test('a damaged settings file is kept aside and said once', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gc-settings-')), 'settings.json');
  fs.writeFileSync(file, '{ not json');
  const r = node(`const s = require(${JSON.stringify(path.join(SRC, 'settings.js'))}).createSettingsStore(${JSON.stringify(file)}); s.load(); s.load();`);
  assert.equal(r.status, 0);
  assert.equal(r.stderr, `gutcheck: [GUTCHECK-003] ${file} could not be read; kept as ${file}.bad. Read-only mode is on until you turn it off.\n`);
  assert.equal(fs.readFileSync(`${file}.bad`, 'utf8'), '{ not json');
});

test('an error nothing caught leaves a crash record, a closed pipe does not', () => {
  const diag = JSON.stringify(path.join(SRC, 'diag.js'));
  const r = node(`require(${diag}); throw new TypeError('boom');`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^gutcheck: \[CRASH-004\] /);
  assert.equal(r.records.length, 1);
  assert.equal(r.records[0].program, 'gutcheck');
  assert.equal(r.records[0].version, require('../package.json').version);
  assert.equal(r.records[0].message, 'TypeError: boom');
  assert.equal(node(`require(${diag}); throw Object.assign(new Error('x'), { code: 'EPIPE' });`).records.length, 0);
});
