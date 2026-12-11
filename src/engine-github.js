// Clone and fork from GitHub for the command line (github-get.js, the same code as the app's From
// GitHub view). Plans need actions allowed and Read-only mode off; a clone that worked joins the
// workspace scan. The MCP server does not offer this.

const { createGitHubGet } = require('./github-get');
const { parseGithubRemote } = require('./scanner');

function engineGitHub({ ws, known, ensure, allowActions, readOnly, audit, run }) {
  const getter = createGitHubGet({
    ...(run ? { run } : {}),
    root: () => ws.root(),
    readOnly: () => !allowActions || readOnly(),
    audit,
    adopt: (dir, key) => ws.adopt(dir, key),
    local: () => [...known.values()].filter((r) => r && !r.error && r.source !== 'remote').map((r) => ({ path: r.path, ...parseGithubRemote(r.originUrl) })),
  });
  // Every call scans first, so "cloned here already" and the destination folder are known.
  const after = (fn) => async (arg, o = {}) => { const s = await ensure(o); return s.ok ? fn(arg) : s; };
  return {
    search: after((q) => getter.search(String(q || ''))),
    mine: after(() => getter.mine()),
    plan: after(async (items) => ({ ok: true, plans: await getter.plan(items) })),
    apply: async (tokens) => { const results = await getter.apply(tokens); return { ok: results.every((r) => r.ok), results }; },
  };
}

module.exports = { engineGitHub };
