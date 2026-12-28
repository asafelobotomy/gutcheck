// "GitHub charges": everything GitHub can bill (charges.js). A tab per product with a switch for one
// repo or for all the ticked ones, and one tab for what can only be stopped on the account. Every
// switch goes through the usual review (runActions). The repo page's Settings tab uses the same buttons
// (repo-view.js). Loaded after app.js, ui.js, remote-view.js and charges.js; shares their globals.

const ChargesView = (() => {
  const cv = { tab: 'actions', filter: 'all', q: '', picked: new Set() };
  const onGitHub = (r) => !r.error && !!r.remote && !r.remote.unreachable;
  const can = (r) => onGitHub(r) && !r.remote.archived && r.remote.viewerPermission === 'ADMIN';
  const item = (c, r, on) => ({ repo: r, action: Charges.action(c.id, on) });

  // The switch for one repo: the button for the other state, or both when the state is not known.
  function buttons(c, r) {
    const on = c.state(r);
    return [on !== true ? btn('Turn on…', () => runActions([item(c, r, true)])) : null, on !== false ? btn('Turn off…', () => runActions([item(c, r, false)])) : null].filter(Boolean);
  }

  const filters = (c) => ({ all: ['All', () => true], on: ['On', (r) => c.state(r) === true, 'ok'], off: ['Off', (r) => c.state(r) === false], unknown: ['Unknown', (r) => c.state(r) === null, 'warn'] });

  // One row per GitHub repo: linked worktrees and second clones share the setting.
  function repos() {
    const seen = new Map();
    for (const r of [...state.repos.values()].filter(onGitHub)) {
      const k = (r.remote.owner ? `${r.remote.owner}/${r.remote.name}` : r.path).toLowerCase();
      if (!seen.has(k)) seen.set(k, r);
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function hint(c, r) {
    if (c.id === 'actions' && r.hasWorkflows === false) return h('span', { class: 'muted' }, ' no workflows');
    if (c.id === 'lfs' && r.files && r.files.lfs) return h('span', { class: 'muted' }, ' uses Git LFS');
    return null;
  }

  function row(c, r) {
    const on = c.state(r);
    return h('div', { class: 'row setrow' }, UI.tick(cv.picked, r.path, render, `Select ${r.name}`),
      h('div', { class: 'grow' }, activate(h('b', { class: 'link' }, r.name), () => select(r.path)), ' ', RemoteView.chip(r), hint(c, r)),
      UI.status(on === true ? 'ok' : on === false ? 'muted' : 'warn', on === true ? 'On' : on === false ? 'Off' : 'Unknown'), ...buttons(c, r));
  }

  const accountTab = () => [h('p', { class: 'sub' }, 'GitHub has no per-repo switch for these, and no way for an app to change them on a personal account. Each button opens the page on GitHub where you stop it.'),
    ...Charges.ACCOUNT.map((c) => h('div', { class: 'row setrow' }, UI.icon('external'),
      h('div', { class: 'grow' }, h('b', {}, c.label), h('div', { class: 'muted' }, c.what), h('div', {}, c.how)),
      btn('Open on GitHub ↗', () => window.api.openUrl(c.url))))];

  function productTab(c) {
    const F = filters(c);
    const every = repos();
    const admin = every.filter(can);
    const all = admin.filter((r) => !c.notBilled(r));
    const known = all.some((r) => c.state(r) !== null);
    const sub = h('p', { class: 'sub' }, known ? h('b', {}, `On in ${all.filter(F.on[1]).length} of ${plural(all.length, 'repo')}. `) : null, c.sub);
    const left = every.length - admin.length;
    const free = admin.length - all.length;
    const note = h('div', { class: 'lnote' }, left ? `${plural(left, 'repo')} not listed: archived, or you are not an admin there. ` : '', free ? `${plural(free, 'repo')} not listed: GitHub does not charge for ${c.label} there. ` : '',
      'Repos not cloned here are listed once GutCheck checks them too. ', btn('GitHub repos not cloned here…', () => RemoteView.openSettings(), 'ghost'));
    if (!state.repos.size) return [sub, UI.empty('scan', 'No scan yet', 'Choose a workspace folder and press Scan.')];
    if (!all.length) return [sub, free ? UI.empty('power', 'Nothing to turn off', `None of your repos can be charged for ${c.label}. ${c.notBilled(admin[0])}`) : UI.empty('power', 'No repo to switch', `You need admin permission on a GitHub repo to switch its ${c.label}.`), note];
    const q = cv.q.toLowerCase();
    const shown = all.filter((r) => F[cv.filter][1](r) && r.name.toLowerCase().includes(q));
    const sel = all.filter((r) => cv.picked.has(r.path));
    const bulk = (on) => {
      const list = sel.filter((r) => c.state(r) !== on);
      return list.length ? btn(`Turn ${on ? 'on' : 'off'} ${list.length}…`, async () => { if (await runActions(list.map((r) => item(c, r, on)), { ask: false })) { cv.picked.clear(); if (state.view === 'actions') render(); } }) : null;
    };
    const search = h('input', { type: 'search', id: 'actq', placeholder: 'Filter repos…', 'aria-label': 'Filter repos by name' });
    search.value = cv.q;
    search.addEventListener('input', () => { cv.q = search.value; const at = search.selectionStart; render(); const s = $('actq'); if (s) { s.focus(); s.setSelectionRange(at, at); } });
    return [sub,
      h('div', { class: 'listhead' }, UI.tickAll(cv.picked, shown.map((r) => r.path), render, 'Select every repo shown'),
        known ? UI.segmented(Object.entries(F).map(([v, [label, f, dot]]) => ({ value: v, label, dot, count: all.filter(f).length })), cv.filter, (v) => { cv.filter = v; render(); }, 'Show repos') : null, search),
      UI.bulkBar(sel.length, 'repo', [bulk(false), bulk(true)], () => { cv.picked.clear(); render(); }),
      ...shown.map((r) => row(c, r)), shown.length ? null : h('p', { class: 'empty' }, 'No repos match.'), note];
  }

  function render() {
    state.view = 'actions'; state.selected = null;
    const d = $('detail');
    const top = d.scrollTop;
    const tabs = [...Charges.SWITCHES.map((c) => ({ value: c.id, label: c.label })), { value: 'account', label: 'On your account', count: Charges.ACCOUNT.length }];
    put(d, h('div', { class: 'dhead' }, h('h2', {}, 'GitHub charges')),
      h('div', { class: 'toolbar' }, UI.segmented(tabs, cv.tab, (v) => { Object.assign(cv, { tab: v, filter: 'all' }); cv.picked.clear(); render(); }, 'What GitHub charges for')),
      ...(cv.tab === 'account' ? accountTab() : productTab(Charges.find(cv.tab))));
    d.scrollTop = top;
  }

  $('actions').addEventListener('click', () => { render(); renderList(); });
  return { render, can, buttons };
})();
