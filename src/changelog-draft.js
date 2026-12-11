// A first CHANGELOG.md in Keep a Changelog style (https://keepachangelog.com/en/1.1.0/), drafted
// from a repo's version tags and the commit subjects between them. Pure text: the git reads are in
// actions-edit.js. A "release: X.Y.Z — summary" commit gives its section a summary line and is not
// listed itself; other subjects are listed as they are, for the owner to tidy before merging.

const { cmpVersion } = require('./util');

const VERSION_TAG = /^v?\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?$/;
const MAX_TAGS = 30; // newest versions with their own section
const MAX_SUBJECTS = 40; // listed per version
const RELEASE = /^(?:release|chore\(release\)|chore: release)[:\s]+v?\d[\w.+-]*\s*(?:[—–:-]\s*)?(.*)$/i;
const BUMP_ONLY = /^(?:bump version|version bump|v?\d+\.\d+(?:\.\d+)?)$/i;

const sortTags = (tags) => [...tags].sort((a, b) => cmpVersion(b.name, a.name) || (b.date < a.date ? -1 : b.date > a.date ? 1 : 0));
const version = (tag) => tag.replace(/^v/, '');
// Markdown would read a leading "#", "-" or number as structure: a subject is always one list item.
const item = (s) => `- ${s.replace(/^([#>*+-]|\d+\.)\s/, '\\$1 ')}`;

// sections: newest first, [{ name, date, prev, subjects }]. slug: "owner/name" for compare links, or null.
function buildChangelog(sections, slug) {
  const out = ['# Changelog', '', 'All notable changes to this project are documented in this file.', '',
    'The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).', '', '## [Unreleased]', ''];
  for (const s of sections) {
    out.push(`## [${version(s.name)}] - ${s.date}`, '');
    const summary = s.subjects.map((x) => RELEASE.exec(x)).find((m) => m && m[1].trim());
    if (summary) out.push(summary[1].trim(), '');
    const list = s.subjects.filter((x) => !RELEASE.test(x) && !BUMP_ONLY.test(x.trim()));
    if (list.length) {
      out.push('### Changed', '', ...list.slice(0, MAX_SUBJECTS).map(item));
      if (list.length > MAX_SUBJECTS) out.push(`- and ${list.length - MAX_SUBJECTS} more commits`);
      out.push('');
    } else if (!summary) out.push('No changes recorded.', '');
  }
  if (slug && sections.length) {
    const url = `https://github.com/${slug}`;
    out.push(`[Unreleased]: ${url}/compare/${sections[0].name}...HEAD`);
    for (const s of sections) out.push(`[${version(s.name)}]: ${s.prev ? `${url}/compare/${s.prev}...${s.name}` : `${url}/releases/tag/${s.name}`}`);
    out.push('');
  }
  return out.join('\n');
}

module.exports = { buildChangelog, sortTags, VERSION_TAG, MAX_TAGS, MAX_SUBJECTS };
