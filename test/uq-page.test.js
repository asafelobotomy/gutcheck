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
  assert.deepEqual(L.parseSetup({ code: 0, output: { ok: true, workspace: '/w', timer: true, hours: 6 } }), { ok: true, workspace: '/w', extraRoots: [], timer: true, hours: 6, index: 2 });
  assert.deepEqual(L.parseSetup({ code: 0, output: { ok: true, extraRoots: ['/a', 'rel', 3, '/b\u0007'] } }).extraRoots, ['/a']);
  assert.equal(L.parseSetup({ code: 0, output: { ok: true, hours: 5 } }).hours, 1);
  assert.deepEqual(L.hoursLabels(), ['Every hour', 'Every 3 hours', 'Every 6 hours', 'Every 12 hours', 'Once a day', 'Every 3 days', 'Once a week']);
  assert.equal(L.cleanFolder(' ~/Code '), '~/Code');
  assert.equal(L.cleanFolder('Code'), '');
  assert.equal(L.cleanFolder('-rf'), '');
  assert.equal(L.failure({ code: 1, error: 'exit 1', output: { ok: false, error: 'nope' } }), 'nope');
  assert.equal(L.failure({ cancelled: true, error: 'Cancelled' }), '');
});

test('uQ page: what is not at its default', async () => {
  const L = await load();
  const changed = (output) => L.changedSettings(L.parseSetup({ code: 0, output: { ok: true, ...output } }));
  assert.deepEqual(L.changedSettings(null), {});
  assert.deepEqual(changed({ timer: false, hours: 6 }), {}, 'the hours mean nothing without a schedule');
  assert.deepEqual(changed({ timer: true, hours: 1 }), { timer: 'Off' });
  assert.deepEqual(changed({ timer: true, hours: 6 }), { timer: 'Off', hours: 'Every hour' });
});

test('uQportal menu file: fixed /usr/bin/gutcheck commands that answer JSON, headless', () => {
  const fs = require('node:fs');
  const text = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'uqportal', 'gutcheck.menu'), 'utf8');
  const keys = Object.fromEntries(text.split('\n').filter((l) => /^[A-Za-z]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  assert.match(text, /^\[uQportal Menu\]$/m);
  for (const k of ['Menu', 'Plan', 'Apply', 'ApplyConfirm', 'Dots']) {
    assert.match(keys[k], /^\/usr\/bin\/gutcheck --ozone-platform=headless --cli /, k);
    assert.match(keys[k], / --json$/, k);
  }
  assert.match(keys.Plan, / plan %f %a /);
  assert.match(keys.ApplyConfirm, / apply %t --confirm %c /);
});
