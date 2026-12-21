// Advice about this machine's git and gh, and the GitHub account gh is signed in as: a git or gh with
// known security holes, two-factor authentication off, and SSH keys on the account that are no longer
// used. Read-only: two `--version` calls and three GETs. An answer GitHub does not give (a token
// without the scope, no network) gives no advice, never a guess. Sources are in docs/sources.md.

const os = require('node:os');
const { run, json } = require('./exec');
const { DAY, COMMAND_TIMEOUT_MS, plural, list } = require('./util');

// git 2.56.1 (10 Nov 2026) fixed six CVEs, one of them code execution during a recursive clone; the
// same fixes went to these maintenance releases. Anything older than the oldest line has none of them.
const GIT_FIXED = { '2.56': 1, '2.55': 1, '2.54': 1, '2.53': 1, '2.52': 1, '2.51': 3, '2.50': 2 };
const GIT_ADVISORY = 'https://github.blog/open-source/git/git-security-vulnerabilities-announced-7/';
// gh 2.93.0 stopped sending the GitHub token to TUF mirrors (CVE-2026-48501, high).
const GH_FIXED = [2, 93, 0];
const GH_ADVISORY = 'https://advisories.gitlab.com/golang/github.com/cli/cli/v2/CVE-2026-48501/';
const KEY_UNUSED_DAYS = 365;

const parse = (s) => { const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(s || '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null; };
const older = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

// "git version 2.55.0" -> true (vulnerable), false, or null when it cannot tell (newer than the table).
function gitVulnerable(versionText) {
  const v = parse(versionText);
  if (!v) return null;
  const line = `${v[0]}.${v[1]}`;
  if (GIT_FIXED[line] != null) return v[2] < GIT_FIXED[line];
  if (v[0] < 2 || (v[0] === 2 && v[1] < 50)) return true;
  return false; // a newer line than 2.56 already has the fixes
}

const ghVulnerable = (versionText) => { const v = parse(versionText); return v ? older(v, GH_FIXED) : null; };

async function toolAdvice() {
  const out = [];
  const [g, h] = await Promise.all([run('git', ['--version'], { cwd: os.homedir(), timeout: 15000 }), run('gh', ['--version'], { cwd: os.homedir(), timeout: 15000 })]);
  const gv = g.ok && parse(g.stdout);
  if (gv && gitVulnerable(g.stdout)) out.push({
    id: 'ws-git-vulnerable', severity: 'warn', title: `git ${gv.join('.')} has known security holes`,
    detail: 'Git 2.56.1 and the maintenance releases 2.50.2 to 2.55.1 fixed six vulnerabilities in November 2026, one of them running a repo\'s code during a recursive clone. Distributions that patch git without changing its version (Debian, Ubuntu, RHEL) may already have the fixes: check their security notice.',
    cmds: ['git --version', '# update git with your package manager, e.g. sudo pacman -Syu git | sudo apt upgrade git | brew upgrade git'], ref: GIT_ADVISORY,
  });
  const hv = h.ok && parse(h.stdout);
  if (hv && ghVulnerable(h.stdout)) out.push({
    id: 'ws-gh-vulnerable', severity: 'warn', title: `gh ${hv.join('.')} has a known security hole`,
    detail: 'Before 2.93.0, gh attestation and gh release verify sent your GitHub token to a mirror that is not GitHub\'s API (CVE-2026-48501). GutCheck runs every GitHub call through gh.',
    cmds: ['gh --version', '# update gh with your package manager, e.g. sudo pacman -Syu github-cli | brew upgrade gh'], ref: GH_ADVISORY,
  });
  return out;
}

// user: GET /user; keys: GET /user/keys (null when the token cannot read them).
function accountFindings(user, keys, now = Date.now()) {
  const out = [];
  if (user && user.two_factor_authentication === false) out.push({
    id: 'ws-2fa-off', severity: 'warn', title: 'Two-factor authentication is off on your GitHub account',
    detail: `A stolen password is then enough to push to every repo ${user.login ? `${String(user.login).slice(0, 40)} ` : ''}can write to. GitHub requires 2FA for anyone who contributes code.`,
    cmds: ['# github.com > Settings > Password and authentication > Enable two-factor authentication'], ref: 'https://docs.github.com/en/authentication/securing-your-account-with-two-factor-authentication-2fa/configuring-two-factor-authentication',
  });
  if (Array.isArray(keys)) {
    const old = keys.filter((k) => k && k.last_used !== undefined && (!k.last_used || now - Date.parse(k.last_used) > KEY_UNUSED_DAYS * DAY) && now - Date.parse(k.created_at) > 30 * DAY);
    if (old.length) out.push({
      id: 'ws-ssh-keys-unused', severity: 'info', title: `${plural(old.length, 'SSH key')} on your GitHub account not used for a year`,
      detail: `${list(old.map((k) => `"${String(k.title || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 60)}" (${k.last_used ? `last used ${Math.floor((now - Date.parse(k.last_used)) / DAY)} days ago` : 'never used'})`), 5)}. A key on a lost or old machine still pushes as you.`,
      cmds: ['gh ssh-key list', '# delete the ones you no longer use: gh ssh-key delete <id>'], ref: 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/reviewing-your-ssh-keys',
    });
  }
  return out;
}

async function accountAdvice() {
  const opts = { cwd: os.homedir(), timeout: COMMAND_TIMEOUT_MS };
  const [user, keys] = await Promise.all([json('gh', ['api', 'user'], opts), json('gh', ['api', 'user/keys?per_page=100'], opts)]);
  if (!user.ok) return [];
  return accountFindings(user.data, keys.ok ? keys.data : null);
}

module.exports = { toolAdvice, accountAdvice, accountFindings, gitVulnerable, ghVulnerable, GIT_FIXED, GH_FIXED };
