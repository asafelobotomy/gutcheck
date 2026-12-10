// GutCheck's Settings page offscreen, with the stub org.uq.settings module and a fake ctx:
//   QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/uq/stub -input tests/uq
import QtQuick
import QtTest

Item {
    id: root
    width: 900
    height: 700

    readonly property url pageUrl: Qt.resolvedUrl("../../uq/pages/gutcheck/Page.qml")
    readonly property var answers: ({
            status: { code: 0, output: { ok: true, scanned: true, ts: Date.now() - 600000, root: "/home/me/Projects", count: 12, averageScore: 84, errors: 2, warnings: 5, readyPrs: 1, localOnly: ["notes"], github: true, attention: [{ repo: "api", severity: "error", title: "CI is failing on main" }, { repo: "site", severity: "warning", title: "3 commits not pushed" }] } },
            setup: { code: 0, output: { ok: true, workspace: "/home/me/Projects", extraRoots: ["/home/me/Work"], timer: true, hours: 1, trayIcon: false, choices: [1, 3, 6, 12, 24, 72, 168] } },
            schedule: { code: 0, output: { ok: true, done: [] } },
            "schedule-off": { code: 0, output: { ok: true, done: [] } },
            workspace: { code: 1, error: "exit code 1", output: { ok: false, error: "/home/me/Nope is not a folder." } },
            "workspace-add": { code: 0, output: { ok: true, done: [] } },
            "workspace-remove": { code: 0, output: { ok: true, done: [] } },
            scan: { code: 0, output: null }
        })

    FakeContext {
        id: fake
        commands: root.answers
    }

    Loader {
        id: loader
        anchors.fill: parent
    }

    function find(item, pred) {
        if (pred(item))
            return item;
        for (let i = 0; i < item.children.length; ++i) {
            const hit = find(item.children[i], pred);
            if (hit)
                return hit;
        }
        return null;
    }
    function label(text) {
        return find(loader.item, i => i.text === text);
    }
    function lastRun(id) {
        const runs = fake.calls.filter(c => c[0] === "run" && c[1] === id);
        return runs.length ? runs[runs.length - 1] : null;
    }

    TestCase {
        name: "GutCheckPage"
        when: windowShown

        function init() {
            fake.calls = [];
            fake.commands = root.answers;
            loader.source = "";
            loader.source = root.pageUrl;
            verify(loader.status === Loader.Ready, "the page loads");
            loader.item.ctx = fake.ctx;
        }

        function test_shows_the_last_scan() {
            tryVerify(() => label("12 repos, health 84/100") !== null);
            verify(label("Only on this computer: notes") !== null);
            verify(label("✖ api: CI is failing on main") !== null);
            verify(label("! site: 3 commits not pushed") !== null);
        }

        function test_switching_scans_off_and_on() {
            tryVerify(() => loader.item.setup !== null);
            const sw = find(loader.item, i => i.settingId === "timer");
            sw.chosen(false);
            tryVerify(() => lastRun("schedule-off") !== null);
            tryVerify(() => !loader.item.working);
            sw.chosen(true);
            tryVerify(() => lastRun("schedule") !== null);
            compare(lastRun("schedule")[2], ["1"]);
        }

        function test_a_refused_folder_says_why() {
            tryVerify(() => loader.item.setup !== null);
            loader.item.run("workspace", ["/home/me/Nope"]);
            tryVerify(() => label("/home/me/Nope is not a folder.") !== null);
        }

        function test_more_folders_listed_and_removed() {
            tryVerify(() => label("/home/me/Work") !== null);
            const remove = find(loader.item, i => i.text === "Remove");
            verify(remove !== null);
            remove.clicked();
            tryVerify(() => lastRun("workspace-remove") !== null);
            compare(lastRun("workspace-remove")[2], ["/home/me/Work"]);
        }

        function test_no_scan_yet() {
            fake.commands = Object.assign({}, root.answers, { status: { code: 0, output: { ok: true, scanned: false } } });
            loader.source = "";
            loader.source = root.pageUrl;
            loader.item.ctx = fake.ctx;
            tryVerify(() => label("No scan yet") !== null);
        }
    }
}
