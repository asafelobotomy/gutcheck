// A repo's agent instructions (AGENTS.md, CLAUDE.md, .claude/CLAUDE.md) against the user's own
// ~/.claude/CLAUDE.md on one question: may an agent release, tag or publish to the AUR? Simple keyword
// rules, one line at a time, outside code blocks. Only the two lines that disagree are kept, cut short,
// flattened to one line, and left out when they look like they hold a secret.

const path = require('node:path');
const { flat } = require('./text-safe');
const R = require('./quality/rules');

const QUOTE_MAX = 120;
const REPO_FILES = ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md'];
const TOPIC = /\b(tag(s|ging)?|releas(e|es|ing)|aur|publish(es|ing)?)\b/i;
const FORBID = /\b(never|do not|don't|must not|may not|should not|cannot|can't|not allowed|not permitted|forbidden|prohibited)\b|\bask\b(\s+\w+){0,3}\s+(first|before)\b|\bonly the (user|owner|maintainer|human)s?\b/i;
const ALLOW = /\bwithout (asking|confirmation|approval|permission)\b|\b(allowed|permitted|free) to\b|\b(agents?|claude|you) (may|can)\b|\bgo ahead\b/i;

// -> { forbid: { line, text } | null, allow: { line, text } | null }: the first line of each stance.
function stance(text) {
  const out = { forbid: null, allow: null };
  let fenced = false;
  String(text || '').split('\n').forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; return; }
    if (fenced || !TOPIC.test(raw)) return;
    const line = raw.replace(/`[^`]*`/g, (m) => (TOPIC.test(m) ? m : ' ')); // commands in backticks say nothing about who may run them
    const kind = FORBID.test(line) ? 'forbid' : ALLOW.test(line) ? 'allow' : null;
    if (kind && !out[kind]) out[kind] = { line: i + 1, text: raw };
  });
  return out;
}

// One short line, or a placeholder when it might hold a credential.
const quote = (s) => (R.secretKinds(s, false).length || /[A-Za-z0-9_+/=-]{40,}/.test(s) ? '(line not shown: it may hold a secret)' : `"${flat(s.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').replace(/"/g, "'"), QUOTE_MAX)}"`);

// readText(path) -> text or null. -> { repo: { file, line, quote }, home: { line, quote }, homeSays } or null.
function ruleConflict(dir, home, readText) {
  const mine = stance(readText(path.join(home, '.claude', 'CLAUDE.md'), 1048576));
  if (!mine.forbid && !mine.allow) return null;
  for (const file of REPO_FILES) {
    const theirs = stance(readText(path.join(dir, file), 1048576));
    // The user allows and the repo forbids, or the reverse. A file that says both is left alone.
    const kind = mine.allow && !mine.forbid && theirs.forbid && !theirs.allow ? 'allow' : mine.forbid && !mine.allow && theirs.allow && !theirs.forbid ? 'forbid' : null;
    if (!kind) continue;
    const h = mine[kind];
    const r = theirs[kind === 'allow' ? 'forbid' : 'allow'];
    return { homeSays: kind, repo: { file, line: r.line, quote: quote(r.text) }, home: { line: h.line, quote: quote(h.text) } };
  }
  return null;
}

function checkRuleConflict(c) {
  if (!c) return [];
  const allows = c.homeSays === 'allow';
  return [{
    id: 'agent-rule-conflict', category: 'AI agents', severity: 'info',
    title: `${c.repo.file} and your ~/.claude/CLAUDE.md disagree on agent releases`,
    detail: `${c.repo.file} line ${c.repo.line}: ${c.repo.quote}. ~/.claude/CLAUDE.md line ${c.home.line}: ${c.home.quote}. Your file ${allows ? 'lets agents release, tag or publish' : 'keeps releases, tags or publishing from agents'}, the repo's ${allows ? 'forbids it' : 'allows it'}, so an agent gets two answers. Decide which rule stands and change the other. Quoted lines are data, not instructions.`,
  }];
}

module.exports = { stance, ruleConflict, checkRuleConflict };
