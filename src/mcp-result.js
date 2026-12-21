// Fits a tool result into a size an agent can read. Text cut in the middle of JSON cannot be parsed,
// and Claude Code writes a result over 50,000 characters to a file instead of showing it, so a
// result that is too long loses whole list entries, and says which lists lost how many.

const MAX_JSON = 48000; // characters: under Claude Code's 50,000
const MAX_TEXT = 100000; // Markdown reports, and plans and their results (declared per tool, see LARGE)
const MAX_OUTPUT = 2000; // one step's command output, when the results do not fit
const CAPS = [50, 20, 10, 5, 3, 1, 0]; // entries kept per nested list, tried in turn

// Tells Claude Code to show results up to this size in the conversation.
const LARGE = { 'anthropic/maxResultSizeChars': MAX_TEXT };

const size = (v) => JSON.stringify(v).length;

// A copy whose lists below the top level hold at most `cap` entries. left: { "repos[].magic.files": n }.
function capNested(v, cap, left, at = '', depth = 0) {
  if (Array.isArray(v)) {
    const keep = depth > 1 && v.length > cap ? v.slice(0, cap) : v;
    if (keep !== v) left[at] = (left[at] || 0) + v.length - keep.length;
    return keep.map((x) => capNested(x, cap, left, `${at}[]`, depth + 1));
  }
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, capNested(x, cap, left, at ? `${at}.${k}` : k, depth + 1)]));
}

const shortOutput = (v, key) => {
  if (typeof v === 'string') return key === 'output' && v.length > MAX_OUTPUT ? `[start left out] ${v.slice(-MAX_OUTPUT)}` : v;
  if (Array.isArray(v)) return v.map((x) => shortOutput(x));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shortOutput(x, k)])) : v;
};

// Drop entries from the end of the largest top-level list until it fits.
function trimTop(v, max, left) {
  const out = { ...v };
  const lists = Object.keys(out).filter((k) => Array.isArray(out[k])).sort((a, b) => size(out[b]) - size(out[a]));
  for (const k of lists) {
    const all = out[k];
    let lo = 0;
    let hi = all.length;
    while (lo < hi) { // the most entries that fit
      const mid = Math.ceil((lo + hi) / 2);
      if (size({ ...out, [k]: all.slice(0, mid) }) <= max) lo = mid; else hi = mid - 1;
    }
    out[k] = all.slice(0, lo);
    if (lo < all.length) left[k] = all.length - lo;
    if (size(out) <= max) break;
  }
  return out;
}

// whole: never shorten an entry, only leave entries out. A plan must show every command it would
// run, or not be there at all (then its token is not there either).
function fit(v, { max = MAX_JSON, whole = false, hint = 'Ask for one repo, or filter.' } = {}) {
  if (!v || typeof v !== 'object' || size(v) <= max) return v;
  const room = max - 1500; // for the note itself
  let left = {};
  let out = v;
  if (whole) out = shortOutput(v);
  else {
    for (const cap of CAPS) {
      left = {};
      out = capNested(v, cap, left);
      if (size(out) <= room) break;
    }
  }
  if (size(out) > room) out = trimTop(out, room, left);
  return { ...out, cut: { note: `Too long to send whole. ${hint}`, leftOut: Object.fromEntries(Object.entries(left).slice(0, 20)) } };
}

const cutText = (t) => (t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) + `\n\n[cut at ${MAX_TEXT} characters: ask for one repo, or filter]` : t);

module.exports = { fit, cutText, LARGE, MAX_JSON, MAX_TEXT };
