// Report steps for dependency automation, release health, AUR packages, baseline drift, and the pull
// request findings that need more than the scan's own PR data (runs awaiting approval, green drafts,
// PRs a later merge overtook).
const { sq } = require('./util');
const { unsafeName } = require('./text-safe');
const { viaPr } = require('./report-fixes');

const GH = 'https://docs.github.com/en/';
const REFS = {
  dependabotOptions: GH + 'code-security/dependabot/working-with-dependabot/dependabot-options-reference',
  autoMerge: GH + 'code-security/dependabot/working-with-dependabot/automating-dependabot-with-github-actions',
  semver: 'https://semver.org/',
  changelog: 'https://keepachangelog.com/',
  approveRuns: GH + 'actions/managing-workflow-runs-and-deployments/managing-workflow-runs/approving-workflow-runs-from-forks',
};

const GROUP_SNIPPET = '# under each "- package-ecosystem:" entry in .github/dependabot.yml:\n    groups:\n      minor-and-patch:\n        update-types: [minor, patch]\n    cooldown:\n      default-days: 7';

function upkeepFix(id, r) {
  const rel = r.release || {};
  const m = rel.manifest && !unsafeName(rel.manifest.file) ? rel.manifest : null; // names with invisible characters stay out of commands
  const tag = rel.latest && !unsafeName(rel.latest) ? rel.latest : null;
  if (id === 'automerge-ungated') return { phase: 4, rank: 1, why: 'Major updates and brand-new releases merge with nobody looking.', cmds: [], note: 'In the auto-merge workflow, read the update type with dependabot/fetch-metadata and only merge when steps.metadata.outputs.update-type is "version-update:semver-patch" or "version-update:semver-minor". Keep "Require status checks to pass" on the default branch so a failing update never merges.', ref: REFS.autoMerge };
  if (id === 'dependabot-ungrouped') return { phase: 4, rank: 6, why: 'One PR per package is noise you end up ignoring.', cmds: [GROUP_SNIPPET], note: 'Groups bundle routine updates into one PR; majors stay separate. Cooldown waits a week before proposing a new release (security updates are never delayed). Afterwards Dependabot closes the single-package PRs it replaces.' + viaPr(r, id), ref: REFS.dependabotOptions };
  if (id === 'dependabot-no-cooldown') return { phase: 4, rank: 7, why: 'Brand-new releases, a hijacked one included, are proposed the moment they are published.', cmds: ['# under each "- package-ecosystem:" entry in .github/dependabot.yml:\n    cooldown:\n      default-days: 7'], note: 'Security updates are never delayed by a cooldown.' + viaPr(r, id), ref: REFS.dependabotOptions };
  if (id === 'release-version-behind') return { phase: 7, rank: 2, why: 'The manifest version is older than a released version.', cmds: m ? [`grep -n version ${sq(m.file)}`, `git tag --list --sort=-v:refname | head -3`] : [], note: 'Bump the manifest past the newest released version before the next release (and the lockfile, if it records the version).', ref: REFS.semver };
  if (id === 'release-untagged') return { phase: 7, rank: 3, why: 'The version was bumped but never tagged.', cmds: ['git fetch --tags', `git tag --list --sort=-v:refname | head -3`, 'gh run list --limit 5   # did the release workflow run?'], note: 'If CI tags releases, fix or re-run that workflow. Otherwise ask the owner before tagging or publishing anything.' };
  if (id === 'release-unreleased') return { phase: 7, rank: 6, why: 'Users of the released version are missing a lot of work.', cmds: tag ? [`git log --oneline ${sq('refs/tags/' + tag)}..HEAD`] : [], note: 'Ask the owner whether to cut a release. GutCheck never tags or publishes.' };
  if (id === 'changelog-stale') return { phase: 7, rank: 7, why: 'The changelog skips the newest release.', cmds: tag ? [`git log --oneline -30 ${sq('refs/tags/' + tag)}   # the changes up to the release`] : [], note: `Add a section for ${rel.version || 'the latest version'} from those commits.`, ref: REFS.changelog };
  if (id === 'release-pending') return { phase: 7, rank: 5, why: 'Changes are written up under Unreleased but not released.', cmds: tag ? [`git log --oneline ${sq('refs/tags/' + tag)}..HEAD`] : [], note: 'Ask the owner whether to cut a release now. Follow the repo\'s own release recipe (AGENTS.md, CONTRIBUTING.md or the release workflow): it usually moves Unreleased into a dated version section and bumps the manifest.', ref: REFS.changelog };
  if (id === 'aur-behind') {
    const a = r.aur || {};
    return { phase: 7, rank: 4, why: 'People installing from the AUR get an old version.', cmds: a.readme ? ['cat packaging/aur/README.md   # the repo\'s own update and publish recipe'] : [], note: `Update ${[...new Set((a.packages || []).map((p) => p.folder))].join(', ') || 'the package folder'} to the newest release (pkgver, checksums, .SRCINFO) on a branch, open a pull request, and push to the AUR only as the recipe says, with the owner's go-ahead. GutCheck never pushes to the AUR.` };
  }
  const pr = prFix(id, r);
  if (pr) return pr;
  if (id === 'baseline-drift') return { phase: 3, rank: 8, why: 'The owner\'s baseline says every repo should have these.', cmds: [], note: `Missing: ${((r.drift && r.drift.failed) || []).map((f) => f.label).join(', ')}. The other steps for this repo cover most of them; anything left needs the owner's decision.` };
  return null;
}

// Pull request steps that read data pr-extra.js adds to the scan.
function prFix(id, r) {
  const num = (/-(\d+)$/.exec(id) || [])[1];
  if (!num) return null;
  const slug = r.remote && !r.remote.unreachable ? `${r.remote.owner}/${r.remote.name}` : null;
  const R = slug ? ` -R ${slug}` : '';
  const pr = (r.prs || []).find((p) => String(p.number) === num) || {};
  if (id.startsWith('pr-runs-awaiting-approval-')) {
    const runs = (pr.awaitingRuns || []).filter((x) => Number.isSafeInteger(x.id));
    return { phase: 2, rank: 2, why: 'Workflow runs on this PR wait for a maintainer to approve them.', cmds: [`gh pr diff ${num}${R}   # read every change, workflow files included`, ...(slug ? runs.map((x) => `gh api -X POST repos/${slug}/actions/runs/${x.id}/approve`) : [])], note: 'Approving runs the contributor\'s code in CI. Ask the owner before approving.', ref: REFS.approveRuns };
  }
  if (id.startsWith('pr-green-draft-')) return { phase: 2, rank: 4, why: 'A draft whose checks all pass and that merges cleanly.', cmds: [`gh pr ready ${num}${R}`, `gh pr merge ${num} --squash --delete-branch${R}`], note: 'Ask the owner whether the draft is finished before marking it ready and merging.' };
  if (id.startsWith('pr-superseded-') && pr.supersededBy) {
    const b = pr.supersededBy;
    return { phase: 2, rank: 3, why: `PR #${b.number}, merged later, changed the same files for a newer version.`, cmds: [`gh pr close ${num}${R} --comment ${sq(`Superseded by #${b.number}.`)}`], note: 'Ask the owner before closing PRs.' };
  }
  return null;
}

module.exports = { upkeepFix, REFS };
