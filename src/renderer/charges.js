// Every way GitHub charges money, and how each one is turned off. Shared by the GitHub charges view
// (global `Charges`), the charge-switch action, the CLI and MCP; no DOM. Sources are in docs/sources.md.
//
// - SWITCHES: products GitHub lets an admin turn off per repository through its API.
// - ACCOUNT: charges with no such switch. They are stopped on the account's own billing pages, so each
//   says where and how instead of offering a button that could not work.
(function (root) {
  const ownedByOrg = (r) => !!r.remote && r.remote.ownerIsUser === false;
  const ORG_ONLY = 'GitHub bills this only for repositories an organization owns.';
  const FREE_PUBLIC = 'It is free on public repositories.';
  const orgPrivate = (r) => (!ownedByOrg(r) ? ORG_ONLY : r.remote.isPublic ? FREE_PUBLIC : null);
  const onOff = (v, on, off) => (v === on ? true : v === off ? false : null);
  const sec = (r) => r.security || {};

  // state(r): true, false, or null when GitHub did not say. notBilled(r): why the repo is left out, or null.
  const SWITCHES = [
    { id: 'actions', label: 'GitHub Actions', sub: 'Runner minutes on private repos, larger runners everywhere, and stored artifacts. While Actions is off, no workflow runs; artifacts it already stored count until they expire or are deleted.',
      state: (r) => (r.actionsSettings && typeof r.actionsSettings.enabled === 'boolean' ? r.actionsSettings.enabled : null), notBilled: () => null },
    { id: 'lfs', label: 'Git LFS', sub: 'Storage and downloads of large files over the free quota, public repos included. GitHub has no way to read this switch, so it shows as unknown. Files already stored may still count as storage.',
      state: () => null, notBilled: () => null },
    { id: 'code-quality', label: 'Code Quality', sub: 'A licence per active committer, AI credits, and the Actions minutes its scans use.',
      state: (r) => onOff(sec(r).codeQuality, 'configured', 'not-configured'), notBilled: (r) => (ownedByOrg(r) ? null : ORG_ONLY) },
    { id: 'secret-protection', label: 'Secret Protection', sub: 'A licence per active committer on private repos. Off means no secret scanning and no push protection there.',
      state: (r) => onOff(sec(r).secretScanning, 'enabled', 'disabled'), notBilled: orgPrivate },
    { id: 'code-security', label: 'Code Security', sub: 'A licence per active committer on private repos. Off means no code scanning there.',
      state: (r) => onOff(sec(r).codeSecurity || sec(r).advancedSecurity, 'enabled', 'disabled'), notBilled: orgPrivate },
  ];

  const BILLING = 'https://github.com/settings/billing';
  const budget = (product) => `Budgets and alerts > New budget > Product-level budget: choose ${product}, amount $0, and turn on "Stop usage when budget limit is reached".`;
  const ACCOUNT = [
    { id: 'packages', label: 'GitHub Packages', what: 'Storage and downloads of private packages over the free quota. Public packages and container images are free.', how: budget('Packages'), url: BILLING },
    { id: 'codespaces', label: 'Codespaces', what: 'Compute while a codespace runs, and storage until it is deleted, stopped ones and prebuilds included.', how: `${budget('Codespaces')} Then delete the codespaces you no longer need.`, url: BILLING },
    { id: 'copilot', label: 'Copilot extra usage', what: 'AI credits used beyond your plan by chat, the CLI and the cloud agent.', how: 'Budgets and alerts > set the AI credits budget to $0 and turn on "Stop usage when budget limit is reached".', url: BILLING },
    { id: 'copilot-agent', label: 'Copilot cloud agent', what: 'AI credits for each task it is given.', how: 'Set "Repository access" to "No repositories".', url: 'https://github.com/settings/copilot/coding_agent' },
    { id: 'copilot-review', label: 'Copilot automatic code review', what: 'AI credits, and Actions minutes, for each review of your pull requests.', how: 'Code review > turn off "Automatic Copilot code review". A repo ruleset can ask for reviews too: check Settings > Rules there.', url: 'https://github.com/settings/copilot' },
    { id: 'copilot-sandboxes', label: 'Copilot cloud sandboxes', what: 'Compute and memory while one runs, and snapshot storage until it is deleted. Local sandboxes are not billed.', how: `${budget('cloud sandboxes')} Then delete the sandboxes you no longer need.`, url: BILLING },
    { id: 'plans', label: 'GitHub and Copilot plans', what: 'The fixed price of GitHub Pro, Team or a Copilot plan. A budget does not stop these.', how: 'Downgrade the plan to Free.', url: BILLING },
    { id: 'marketplace', label: 'Marketplace apps', what: 'Paid plans of apps from other companies.', how: 'Marketplace apps (or Additional billing details) > Edit > Cancel plan. It ends on your next billing date.', url: BILLING },
    { id: 'sponsors', label: 'Sponsorships', what: 'Payments to people you sponsor.', how: 'Additional billing details > GitHub Sponsors > your tier > Cancel sponsorship. It ends on your next billing date.', url: BILLING },
  ];

  const find = (id) => SWITCHES.find((x) => x.id === id) || null;
  const account = (id) => ACCOUNT.find((x) => x.id === id) || null;
  const action = (id, on) => (id === 'actions' ? { type: 'actions-settings', setting: on ? 'on' : 'off' } : { type: 'charge-switch', product: id, setting: on ? 'on' : 'off' });

  const api = { SWITCHES, ACCOUNT, find, account, action };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Charges = api;
})(typeof window !== 'undefined' ? window : globalThis);
