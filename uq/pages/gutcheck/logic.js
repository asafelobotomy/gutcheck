// The pure parts of GutCheck's Settings page: no Qt calls, so Node tests run it as is.
.pragma library
.import "uq-page.js" as UqPage

var HOURS = [1, 3, 6, 12, 24, 72, 168];

function hoursLabel(h) {
    if (h === 1) return "Every hour";
    if (h < 24) return "Every " + h + " hours";
    if (h === 24) return "Once a day";
    if (h === 168) return "Once a week";
    return "Every " + (h / 24) + " days";
}

function hoursLabels() {
    return HOURS.map(hoursLabel);
}

function ago(ts, now) {
    var m = Math.round(((now || Date.now()) - ts) / 60000);
    if (!(m >= 0)) return "";
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    if (m < 2880) return Math.round(m / 60) + " h ago";
    return Math.round(m / 1440) + " days ago";
}

function failure(r) {
    if (!r || UqPage.isCancelled(r)) return "";
    var o = r.output;
    if (UqPage.isObject(o) && typeof o.error === "string") return UqPage.clip(o.error);
    return UqPage.clip(r.error || "Something went wrong.");
}

// The status command's answer → what the Last scan card shows.
function parseStatus(r, now) {
    if (!r || r.error || !UqPage.isObject(r.output)) return { ok: false, error: failure(r) || "GutCheck gave no answer." };
    var s = r.output;
    if (!s.scanned) return { ok: true, scanned: false, headline: "No scan yet", lines: [], attention: [] };
    var n = Number(s.count) || 0;
    var headline = UqPage.plural(n, "repo", "repos") + (s.averageScore !== null && s.averageScore !== undefined ? ", health " + s.averageScore + "/100" : "");
    var parts = [];
    if (s.errors) parts.push(UqPage.plural(s.errors, "error", "errors"));
    if (s.warnings) parts.push(UqPage.plural(s.warnings, "warning", "warnings"));
    if (s.readyPrs) parts.push(UqPage.plural(s.readyPrs, "pull request", "pull requests") + " ready to merge");
    var lines = [(parts.length ? parts.join(", ") : "Nothing needs you") + " · scanned " + ago(s.ts, now)];
    var local = Array.isArray(s.localOnly) ? s.localOnly : [];
    if (local.length) lines.push("Only on this computer: " + UqPage.clip(local.join(", ")));
    if (s.github === false) lines.push("No GitHub data: sign in with gh auth login to see CI and pull requests.");
    var att = (Array.isArray(s.attention) ? s.attention : []).slice(0, 5).map(function (a) {
        return { text: UqPage.clip((a.repo || "") + ": " + (a.title || ""), 120), error: a.severity === "error" };
    });
    return { ok: true, scanned: true, headline: headline, lines: lines, attention: att, root: UqPage.clip(s.root || "") };
}

// The setup --show answer → { ok, workspace, extraRoots, timer, hours, index }.
function parseSetup(r) {
    if (!r || r.error || !UqPage.isObject(r.output) || r.output.ok !== true) return { ok: false, error: failure(r) || "GutCheck gave no answer." };
    var o = r.output;
    var h = HOURS.indexOf(Number(o.hours)) >= 0 ? Number(o.hours) : 1;
    var extra = (Array.isArray(o.extraRoots) ? o.extraRoots : []).map(cleanFolder).filter(function (x) { return x !== ""; }).slice(0, 10);
    return { ok: true, workspace: typeof o.workspace === "string" ? UqPage.clip(o.workspace, 1000) : "", extraRoots: extra, timer: o.timer === true, hours: h, index: HOURS.indexOf(h) };
}

// The settings that aren't at GutCheck's own default, { settingId: the default in words }, which
// Settings marks: no scheduled scan, and every hour once there is one. The folders are yours to pick.
function changedSettings(setup) {
    if (!setup || !setup.ok) return {};
    var rows = [{ id: "timer", value: setup.timer, "default": false }];
    if (setup.timer) rows.push({ id: "hours", value: setup.hours, "default": 1, words: hoursLabel(1) });
    return UqPage.changedSettings(rows);
}

// What the person typed as a workspace folder, or "" when it can't be one.
function cleanFolder(text) {
    var t = String(text || "").trim();
    if (!/^(~|\/)/.test(t) || /[\u0000-\u001f]/.test(t) || t.length > 1000) return "";
    return t;
}
