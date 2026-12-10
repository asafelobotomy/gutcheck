// GutCheck's uQ Settings page: the pure logic.js (the QML runs in tests/uq with qmltestrunner).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const load = async () => {
  const { loadLogic } = await import('../tests/uq/load-logic.mjs');
  return loadLogic(path.join(__dirname, '..', 'uq', 'pages', 'gutcheck', 'logic.js'));
};

test('uQ page: the last scan in brief, with no more than five rows', async () => {
  const L = await load();
  const now = 1_000_000_000;
  const att = Array.from({ length: 7 }, (_, i) => ({ repo: `r${i}`, severity: i ? 'warning' : 'error', title: 't' }));
  const s = L.parseStatus({ code: 0, output: { scanned: true, ts: now - 120000, count: 1, averageScore: 90, errors: 1, warnings: 0, readyPrs: 2, localOnly: [], github: false, attention: att } }, now);
  assert.equal(s.headline, '1 repo, health 90/100');
  assert.equal(s.lines[0], '1 error, 2 pull requests ready to merge · scanned 2 min ago');
  assert.match(s.lines[1], /gh auth login/);
  assert.equal(s.attention.length, 5);
  assert.equal(s.attention[0].error, true);
  assert.equal(L.parseStatus({ code: 0, output: { scanned: false } }).headline, 'No scan yet');
  assert.equal(L.parseStatus({ error: 'timed out' }).ok, false);
});

test('uQ page: setup, hours and folders', async () => {
  const L = await load();
  assert.deepEqual(L.parseSetup({ code: 0, output: { ok: true, workspace: '/w', timer: true, hours: 6 } }), { ok: true, workspace: '/w', timer: true, hours: 6, index: 2 });
  assert.equal(L.parseSetup({ code: 0, output: { ok: true, hours: 5 } }).hours, 1);
  assert.deepEqual(L.hoursLabels(), ['Every hour', 'Every 3 hours', 'Every 6 hours', 'Every 12 hours', 'Once a day', 'Every 3 days', 'Once a week']);
  assert.equal(L.cleanFolder(' ~/Code '), '~/Code');
  assert.equal(L.cleanFolder('Code'), '');
  assert.equal(L.cleanFolder('-rf'), '');
  assert.equal(L.failure({ code: 1, error: 'exit 1', output: { ok: false, error: 'nope' } }), 'nope');
  assert.equal(L.failure({ cancelled: true, error: 'Cancelled' }), '');
});
