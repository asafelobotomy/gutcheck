// The MCP server's protocol layer: arguments checked before a tool runs, results that stay valid JSON
// when they are too long, cancelling, progress, and revision 2026-07-28 (no handshake).
const test = require('node:test');
const assert = require('node:assert');
const { createServer, PROTOCOLS } = require('../src/mcp');
const { checkArgs } = require('../src/mcp-args');
const { fit, MAX_JSON } = require('../src/mcp-result');
const { STATELESS } = require('../src/mcp-stateless');

const META = { 'io.modelcontextprotocol/protocolVersion': STATELESS, 'io.modelcontextprotocol/clientCapabilities': {} };
const deferred = () => { let done; const promise = new Promise((r) => { done = r; }); return { promise, done }; };

// A server over a stand-in engine: only the methods a test needs.
async function server(engine, { handshake = true } = {}) {
  const sent = [];
  const s = createServer({ engine, send: (m) => sent.push(m) });
  let id = 0;
  const req = async (method, params) => { const my = ++id; await s.handle({ jsonrpc: '2.0', id: my, method, params }); return sent.find((m) => m.id === my); };
  if (handshake) await req('initialize', { protocolVersion: PROTOCOLS[0] });
  return { s, sent, req };
}

test('arguments: a wrong type, value or name is refused before the tool runs', async () => {
  let ran = 0;
  const { req } = await server({ clutter: async () => { ran++; return { ok: true }; }, findings: async () => { ran++; return { ok: true }; } });
  const ask = async (name, args) => (await req('tools/call', { name, arguments: args })).result;
  for (const [name, args, want] of [
    ['gutcheck_clutter', { repos: 'alpha' }, /repos must be an array, not string/], // once scanned every repo
    ['gutcheck_clutter', { repos: ['alpha', 3] }, /repos\[1\] must be a string/],
    ['gutcheck_findings', { severity: 'critical' }, /severity must be one of "error", "warn", "info"/],
    ['gutcheck_findings', { limit: 'ten' }, /limit must be a whole number/],
    ['gutcheck_findings', { limit: 0 }, /limit must be 1 or more/],
    ['gutcheck_findings', { path: '/w' }, /Unknown argument "path".*"repo"/],
    ['gutcheck_repo', {}, /repo is required/],
    ['gutcheck_apply', { tokens: [] }, /at least 1 item/],
    ['gutcheck_actions', { x: 1 }, /takes no arguments/],
  ]) {
    const r = await ask(name, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.content[0].text, want);
  }
  assert.equal(ran, 0);
  assert.equal((await ask('gutcheck_clutter', { repos: null })).isError, false, 'null is an argument left out');
  assert.deepEqual(checkArgs({ type: 'object', properties: { c: { type: 'object', additionalProperties: { type: 'string' } } } }, { c: { t: 1 } }), { error: 'c.t must be a string, not integer.' });
});

test('a long result stays valid JSON, fits, and says what was left out', async () => {
  const repos = Array.from({ length: 30 }, (_, i) => ({ name: `r${i}`, magic: { total: 400, files: Array.from({ length: 400 }, (_, k) => ({ file: `src/f${k}.js`, n: k })) } }));
  const { req } = await server({ quality: async () => ({ ok: true, repos }) });
  const r = (await req('tools/call', { name: 'gutcheck_quality', arguments: {} })).result;
  const got = JSON.parse(r.content[0].text);
  assert.ok(r.content[0].text.length <= MAX_JSON);
  assert.deepEqual(r.structuredContent, got);
  assert.equal(got.repos.length, 30, 'nested lists are shortened before any repo is left out');
  const kept = got.repos[0].magic.files.length;
  assert.ok(kept > 0 && kept < 400);
  assert.equal(got.cut.leftOut['repos[].magic.files'], 30 * (400 - kept));

  const flat = fit({ ok: true, total: 900, findings: Array.from({ length: 900 }, (_, i) => ({ id: `f${i}`, detail: 'x'.repeat(200) })) });
  assert.equal(flat.findings.length + flat.cut.leftOut.findings, 900);
  assert.equal(flat.findings[0].id, 'f0');
  const small = { ok: true, repos: [] };
  assert.equal(fit(small), small);
});

test('a long plan is never shown with commands missing: whole plans are left out, with their tokens', () => {
  const plans = Array.from({ length: 10 }, (_, i) => ({ ok: true, token: `t${i}`, commands: Array.from({ length: 100 }, (_, k) => `git rm file-${i}-${k}`) }));
  const got = fit({ ok: true, plans }, { max: 10000, whole: true });
  assert.ok(got.plans.length > 0 && got.plans.length < 10);
  for (const p of got.plans) assert.equal(p.commands.length, 100);
  assert.equal(got.cut.leftOut.plans, 10 - got.plans.length);
});

test('cancel: no answer and no more progress, and the tool sees the signal', async () => {
  const gate = deferred();
  let seen;
  const { s, sent } = await server({ apply: async (a) => { seen = a; a.onProgress(1, 3, 'alpha', 'alpha: one'); await gate.promise; a.onProgress(2, 3, 'beta', 'beta: two'); return { ok: true, results: [] }; } });
  const job = s.handle({ jsonrpc: '2.0', id: 'a1', method: 'tools/call', params: { name: 'gutcheck_apply', arguments: { tokens: ['x'] }, _meta: { progressToken: 'p' } } });
  assert.equal(seen.signal.aborted, false);
  await s.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'other' } });
  assert.equal(seen.signal.aborted, false, 'only the named request');
  await s.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'a1' } });
  assert.equal(seen.signal.aborted, true);
  gate.done();
  await job;
  assert.ok(!sent.some((m) => m.id === 'a1'));
  assert.deepEqual(sent.filter((m) => m.method === 'notifications/progress').map((m) => m.params.message), ['alpha: one']);
});

test('progress only goes up, also when a second count follows the scan', async () => {
  const { req, sent } = await server({ quality: async (a) => { for (const [d, t] of [[1, 2], [2, 2], [1, 2]]) a.onProgress(d, t, 'x'); return { ok: true }; } });
  await req('tools/call', { name: 'gutcheck_quality', arguments: {}, _meta: { progressToken: 0 } });
  const p = sent.filter((m) => m.method === 'notifications/progress').map((m) => m.params);
  assert.equal(p.length, 3);
  assert.ok(p[0].progress < p[1].progress && p[1].progress < p[2].progress);
  assert.ok(p.every((x) => x.total >= x.progress));
});

test('2026-07-28: discover and calls work without initialize, results carry what that revision needs', async () => {
  const { req } = await server({ actions: () => ({ ok: true, actions: {} }) }, { handshake: false });
  const d = (await req('server/discover', { _meta: META })).result;
  assert.equal(d.supportedVersions[0], STATELESS);
  assert.ok(d.capabilities.tools && d.instructions);
  assert.equal(d._meta['io.modelcontextprotocol/serverInfo'].name, 'gutcheck');
  const list = (await req('tools/list', { _meta: META })).result;
  assert.equal(list.resultType, 'complete');
  assert.ok(Number.isInteger(list.ttlMs) && list.cacheScope === 'private' && list.tools.length);
  assert.ok(list.tools.every((t) => !('run' in t) && !('whole' in t) && !('hint' in t)));
  const c = (await req('tools/call', { name: 'gutcheck_actions', arguments: {}, _meta: META })).result;
  assert.deepEqual([c.resultType, c.isError, 'ttlMs' in c], ['complete', false, false]);

  const bad = (await req('tools/list', { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } })).error;
  assert.equal(bad.code, -32022);
  assert.equal(bad.data.requested, '2099-01-01');
  assert.ok(bad.data.supported.includes(STATELESS));
  assert.equal((await req('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': STATELESS } })).error.code, -32602, 'client capabilities are required');
  for (const gone of ['ping', 'initialize']) assert.equal((await req(gone, { _meta: META })).error.code, -32601, gone);
  assert.equal((await req('tools/list')).error.code, -32002, 'the handshake revisions still need initialize');
});
