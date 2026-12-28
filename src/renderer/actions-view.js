// "GitHub Actions": every repo you administer with Actions on or off, and a switch for one repo or
// for all the ticked ones. Every switch goes through the usual review (runActions). The repo page's
// Settings tab uses the same buttons (repo-view.js). Loaded after app.js, ui.js and remote-view.js;
// shares their globals.

const ActionsView = (() => {
  const av = { filter: 'all', q: '', picked: new Set() };
  const enabled = (r) => (r.actionsSettings ? r.actionsSettings.enabled : null); // true, false, or null when GitHub did not say
  const onGitHub = (r) => !r.error && !!r.remote && !r.remote.unreachable;
  const can = (r) => onGitHub(r) && !r.remote.archived && r.remote.viewerPermission === 'ADMIN';
  const item = (r, on) => ({ repo: r, action: { type: 'actions-settings', setting: on ? 'on' : 'off' } });

  // The switch for one repo: the button for the other state, or both when the state is not known.
  function buttons(r) {
    const on = enabled(r);
    return [on !== true ? btn('Turn on…', () => runActions([item(r, true)])) : null, on !== false ? btn('Turn off…', () => runActions([item(r, false)])) : null].filter(Boolean);
  }

  const FILTERS = { all: ['All', () => true], on: ['On', (r) => enabled(r) === true, 'ok'], off: ['Off', (r) => enabled(r) === false], unknown: ['Unknown', (r) => typeof enabled(r) !== 'boolean', 'warn'] };

  // One row per GitHub repo: linked worktrees and second clones share the setting.
  function repos() {
    const seen = new Map();
    for (const r of [...state.repos.values()].filter(onGitHub)) {
      const k = (r.remote.owner ? `${r.remote.owner}/${r.remote.name}` : r.path).toLowerCase();
      if (!seen.has(k)) seen.set(k, r);
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function row(r) {
    const on = enabled(r);
    return h('div', { class: 'row setrow' }, UI.tick(av.picked, r.path, render, `Select ${r.name}`),
      h('div', { class: 'grow' }, activate(h('b', { class: 'link' }, r.name), () => select(r.path)), ' ', RemoteView.chip(r),
        r.hasWorkflows === false ? h('span', { class: 'muted' }, ' no workflows') : null),
      UI.status(on === true ? 'ok' : on === false ? 'muted' : 'warn', on === true ? 'On' : on === false ? 'Off' : 'Unknown'), ...buttons(r));
  }

  function render() {
    state.view = 'actions'; state.selected = null;
    const d = $('detail');
    const top = d.scrollTop;
    const every = repos();
    const all = every.filter(can);
    const head = [h('div', { class: 'dhead' }, h('h2', {}, 'GitHub Actions'), all.length ? h('span', { class: 'pill' }, `on in ${all.filter(FILTERS.on[1]).length} of ${plural(all.length, 'repo')}`) : null),
      h('p', { class: 'sub' }, 'While Actions is off in a repo, none of its workflows run.')];
    const left = every.length - all.length;
    const note = h('div', { class: 'lnote' }, left ? `${plural(left, 'repo')} not listed: archived, or you are not an admin there. ` : '', 'Repos not cloned here are listed once GutCheck checks them too. ', btn('GitHub repos not cloned here…', () => RemoteView.openSettings(), 'ghost'));
    if (!all.length) return put(d, ...head, state.repos.size ? UI.empty('power', 'No repo to switch', 'You need admin permission on a GitHub repo to turn its Actions on or off.') : UI.empty('scan', 'No scan yet', 'Choose a workspace folder and press Scan.'), state.repos.size ? note : null);
    const q = av.q.toLowerCase();
    const shown = all.filter((r) => FILTERS[av.filter][1](r) && r.name.toLowerCase().includes(q));
    const sel = all.filter((r) => av.picked.has(r.path));
    const bulk = (on) => {
      const list = sel.filter((r) => enabled(r) !== on);
      return list.length ? btn(`Turn ${on ? 'on' : 'off'} ${list.length}…`, async () => { if (await runActions(list.map((r) => item(r, on)), { ask: false })) { av.picked.clear(); if (state.view === 'actions') render(); } }) : null;
    };
    const search = h('input', { type: 'search', id: 'actq', placeholder: 'Filter repos…', 'aria-label': 'Filter repos by name' });
    search.value = av.q;
    search.addEventListener('input', () => { av.q = search.value; const at = search.selectionStart; render(); const s = $('actq'); if (s) { s.focus(); s.setSelectionRange(at, at); } });
    put(d, ...head,
      h('div', { class: 'listhead' }, UI.tickAll(av.picked, shown.map((r) => r.path), render, 'Select every repo shown'),
        UI.segmented(Object.entries(FILTERS).map(([v, [label, f, dot]]) => ({ value: v, label, dot, count: all.filter(f).length })), av.filter, (v) => { av.filter = v; render(); }, 'Show repos'), search),
      UI.bulkBar(sel.length, 'repo', [bulk(false), bulk(true)], () => { av.picked.clear(); render(); }),
      ...shown.map(row), shown.length ? null : h('p', { class: 'empty' }, 'No repos match.'), note);
    d.scrollTop = top;
  }

  $('actions').addEventListener('click', () => { render(); renderList(); });
  return { render, can, enabled, buttons };
})();
