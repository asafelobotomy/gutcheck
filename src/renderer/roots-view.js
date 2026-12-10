// More workspace folders: their repos join every scan of the main folder (workspace-roots.js).
function showRoots(list) {
  const box = $('extraroots');
  box.replaceChildren();
  box.hidden = !list.length;
  if (!list.length) return;
  box.append(Object.assign(document.createElement('span'), { textContent: 'Also scans:' }));
  for (const d of list) {
    const chip = Object.assign(document.createElement('span'), { className: 'chip mono', textContent: d });
    const x = Object.assign(document.createElement('button'), { className: 'x', textContent: '×', title: `Stop scanning ${d}` });
    x.setAttribute('aria-label', `Stop scanning ${d}`);
    x.addEventListener('click', async () => { const r = await window.api.removeRoot(d); if (r.ok) { showRoots(r.extraRoots); toast(`${d} is no longer scanned. Scan again to update the list.`); } });
    chip.append(x);
    box.append(chip);
  }
}
$('addroot').addEventListener('click', async () => {
  const r = await window.api.addRoot();
  if (r.canceled) return;
  if (!r.ok) { toast(r.error); return; }
  showRoots(r.extraRoots);
  startScan();
});
window.api.getRoots().then(showRoots).catch(() => {});
