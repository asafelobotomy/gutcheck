// The charge-switch action: a product GitHub charges for, off or on for one repository. What can be
// switched, and what can only be stopped on the account, is in renderer/charges.js. GitHub Actions has
// its own switch (actions-settings, in actions-github.js).

const Charges = require('./renderer/charges');

const JSON_HEAD = ['-H', 'Accept: application/vnd.github+json', '--input', '-'];

module.exports = ({ fail, nothing, gh, needRemote }) => {
  // One PATCH of security_and_analysis. fields: { name: 'enabled' | 'disabled' }.
  const patch = (r, slug, fields) => gh(['api', '-X', 'PATCH', `repos/${slug}`, ...JSON_HEAD], r.path, JSON.stringify({ security_and_analysis: Object.fromEntries(Object.entries(fields).map(([k, status]) => [k, { status }])) }));
  const COSTS = 'Turning this on can start charges for the organization that owns the repository.';
  const NEXT_CYCLE = 'Licences freed by this leave the bill from the next billing cycle.';

  const PLANS = {
    lfs(r, slug, on) {
      const uses = r.files && r.files.lfs;
      return {
        steps: [gh(['api', '-X', on ? 'PUT' : 'DELETE', `repos/${slug}/lfs`], r.path)],
        warnings: on ? ['Storage and downloads over the free quota are billed again.']
          : [...(uses ? ['This repository tracks files with Git LFS: expect pushes and downloads of those files to fail while it is off, for everyone.'] : []),
            'Files already in Git LFS are not deleted, and GitHub does not say whether they stop counting as storage.'],
        note: 'GitHub has no way to read this setting, so GutCheck cannot tell whether it is already so.',
        undo: `gh api -X ${on ? 'DELETE' : 'PUT'} repos/${slug}/lfs`,
      };
    },
    'code-quality'(r, slug, on) {
      const api = `repos/${slug}/code-quality/setup`;
      const state = (v) => `state=${v ? 'configured' : 'not-configured'}`;
      return {
        steps: [gh(['api', '-X', 'PATCH', api, '-f', state(on)], r.path)],
        warnings: on ? [COSTS] : ['Code Quality stops scanning this repository.', NEXT_CYCLE],
        undo: `gh api -X PATCH ${api} -f ${state(!on)}`,
      };
    },
    'secret-protection'(r, slug, on) {
      const push = (r.security || {}).pushProtection === 'enabled';
      return {
        steps: [patch(r, slug, on ? { secret_scanning: 'enabled' } : { secret_scanning: 'disabled', ...(push ? { secret_scanning_push_protection: 'disabled' } : {}) })],
        warnings: on ? [COSTS] : ['GitHub stops looking for leaked passwords and keys in this repository, and stops blocking pushes that contain one.', NEXT_CYCLE],
        undo: `gh api -X PATCH repos/${slug} -f "security_and_analysis[secret_scanning][status]=${on ? 'disabled' : 'enabled'}"${!on && push ? ' -f "security_and_analysis[secret_scanning_push_protection][status]=enabled"' : ''}`,
      };
    },
    'code-security'(r, slug, on) {
      // The older bundle (advanced_security) covers both products; GitHub refuses that field on the separate ones.
      const s = r.security || {};
      const bundle = !s.codeSecurity && !!s.advancedSecurity;
      const field = bundle ? 'advanced_security' : 'code_security';
      return {
        steps: [patch(r, slug, { [field]: on ? 'enabled' : 'disabled' })],
        warnings: on ? [COSTS] : ['Code scanning stops in this repository.', ...(bundle ? ['This organization has the older Advanced Security bundle, so secret scanning stops too.'] : []), NEXT_CYCLE],
        undo: `gh api -X PATCH repos/${slug} -f "security_and_analysis[${field}][status]=${on ? 'disabled' : 'enabled'}"`,
      };
    },
  };

  return {
    'charge-switch': {
      plan(r, p) {
        const elsewhere = Charges.account(p.product);
        if (elsewhere) fail(`GitHub has no per-repository switch for ${elsewhere.label}. Stop it on your account: ${elsewhere.url} > ${elsewhere.how}`);
        if (p.product === 'actions') fail('Use actions-settings with setting=off or setting=on for GitHub Actions.');
        const c = Charges.find(p.product) || fail(`Unknown product. Choose ${Object.keys(PLANS).join(', ')}.`);
        if (p.setting !== 'off' && p.setting !== 'on') fail('setting must be "off" or "on".');
        const on = p.setting === 'on';
        const slug = needRemote(r);
        if (r.remote.archived) fail('Repository is archived.');
        if (r.remote.viewerPermission !== 'ADMIN') fail(`Admin permission is required to switch ${c.label}.`);
        const why = c.notBilled(r);
        if (why) nothing(`Nothing to switch: ${why}`);
        if (c.state(r) === on) nothing(`${c.label} is already ${on ? 'on' : 'off'}.`);
        return { risk: 'caution', title: `Turn ${on ? 'on' : 'off'} ${c.label}`, ...PLANS[c.id](r, slug, on) };
      },
    },
  };
};
