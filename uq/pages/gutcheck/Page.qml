// GutCheck's page in uQ Settings (docs/settings-pages.md in the uQ repository), laid out like
// Settings' own pages (uq_api = 2). Every read and change is a `gutcheck --cli` command declared
// in page.toml; all text goes through UqLabel. The pure parts live in logic.js.
import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.uq.settings
import "logic.js" as Logic

SettingsPage {
    id: page

    property var ctx
    property string highlight
    property var status: null
    property var setup: null
    property string readError: ""
    property string note: ""
    property bool working: false
    property bool scanning: false
    property bool dead: false
    property var watches: []

    pageId: "gutcheck"

    /// The rows that aren't at their default, which Settings marks and can put back.
    readonly property var changedSettings: Logic.changedSettings(page.setup)
    function resetSetting(settingId) {
        if (settingId === "timer")
            page.run("schedule-off", []);
        else if (settingId === "hours")
            page.run("schedule", ["1"]);
    }

    readonly property var colors: (ctx && ctx.theme && ctx.theme.colors) || ({})
    readonly property color muted: colors.text_muted || "gray"
    readonly property color errorColor: colors.error || "red"

    Component.onDestruction: {
        dead = true;
        if (ctx)
            for (const w of watches)
                ctx.command.unwatch(w);
    }

    onCtxChanged: {
        if (!ctx)
            return;
        page.watches.push(ctx.command.watch("status", r => {
            if (page.dead)
                return;
            const s = Logic.parseStatus(r);
            page.status = s.ok ? s : null;
            page.readError = s.ok ? "" : s.error;
        }));
        page.watches.push(ctx.command.watch("setup", r => {
            if (page.dead)
                return;
            const s = Logic.parseSetup(r);
            page.setup = s.ok ? s : null;
            if (!s.ok)
                page.readError = s.error;
        }));
    }

    function run(id, args) {
        if (!ctx || page.working)
            return;
        page.working = true;
        page.note = "";
        ctx.command.run(id, args, r => {
            if (page.dead)
                return;
            page.working = false;
            if (r.error || r.cancelled || (r.output && r.output.ok === false))
                page.note = Logic.failure(r);
        });
    }

    function scan() {
        if (!ctx || page.scanning)
            return;
        page.scanning = true;
        page.note = "";
        ctx.command.run("scan", [], r => {
            if (page.dead)
                return;
            page.scanning = false;
            if (r.error && !r.cancelled)
                page.note = Logic.failure(r);
        });
    }

    headerItems: [
        QQC2.Button {
            text: "Open GutCheck"
            onClicked: if (page.ctx) page.ctx.openApp("gutcheck.desktop")
        }
    ]

    banners: [
        ErrorCard {
            visible: page.readError !== ""
            title: "Couldn't read GutCheck"
            detail: page.readError
        },
        ErrorCard {
            visible: page.note !== ""
            title: "That didn't work"
            detail: page.note
        }
    ]

    SettingsTab {
        title: "Repos"
        iconName: "gutcheck"

        SettingsCard {
            title: "Last scan"
            iconName: "vcs-normal"
            help: "What GutCheck found in your workspace. uQ's bar shows a dot when something here needs you."
            actions: [
                QQC2.Button {
                    text: page.scanning ? "Scanning…" : "Scan now"
                    enabled: !page.scanning && page.ctx !== null
                    onClicked: page.scan()
                }
            ]

            UqLabel {
                text: page.status ? page.status.headline : "Checking…"
                font.bold: true
                Layout.fillWidth: true
            }
            Repeater {
                model: page.status ? page.status.lines : []
                UqLabel {
                    required property string modelData
                    text: modelData
                    color: page.muted
                    wrapMode: Text.Wrap
                    Layout.fillWidth: true
                }
            }
            Repeater {
                model: page.status ? page.status.attention : []
                UqLabel {
                    required property var modelData
                    text: (modelData.error ? "✖ " : "! ") + modelData.text
                    color: modelData.error ? page.errorColor : page.colors.text || "black"
                    elide: Text.ElideRight
                    Layout.fillWidth: true
                }
            }
            UqLabel {
                visible: !!page.status && !page.status.scanned
                text: "Press Scan now, or open GutCheck and pick your projects folder."
                color: page.muted
                wrapMode: Text.Wrap
                Layout.fillWidth: true
            }
        }

        SettingsCard {
            title: "Scheduled scans"
            iconName: "chronometer"
            help: "A systemd user timer runs GutCheck in the background at idle priority and notifies you about new findings. GutCheck never pushes, pulls or changes a repo on its own."

            SwitchRow {
                settingId: "timer"
                label: "Scan on a schedule"
                iconName: "chronometer"
                highlight: page.highlight
                value: !!page.setup && page.setup.timer
                enabled: page.setup !== null && !page.working
                onChosen: v => page.run(v ? "schedule" : "schedule-off", v ? [String(page.setup.hours)] : [])
            }
            SettingRow {
                settingId: "hours"
                label: "Scan every"
                iconName: "view-refresh"
                highlight: page.highlight
                enabled: !!page.setup && page.setup.timer && !page.working
                UqComboBox {
                    model: Logic.hoursLabels()
                    currentIndex: page.setup ? page.setup.index : 0
                    onActivated: i => page.run("schedule", [String(Logic.HOURS[i])])
                }
            }
        }

        SettingsCard {
            title: "Workspace"
            iconName: "folder-development"
            help: "The folder whose repos GutCheck checks. Each repo is a folder inside it. Repos in up to ten more folders can join every scan."

            SettingRow {
                settingId: "workspace"
                label: "Workspace folder"
                iconName: "folder-development"
                highlight: page.highlight
                QQC2.TextField {
                    id: folder
                    Layout.preferredWidth: 260
                    placeholderText: "~/Projects"
                    text: page.setup ? page.setup.workspace : ""
                    enabled: page.setup !== null && !page.working
                    onAccepted: use.clicked()
                }
                QQC2.Button {
                    id: use
                    text: "Use"
                    enabled: Logic.cleanFolder(folder.text) !== "" && !!page.setup && folder.text !== page.setup.workspace && !page.working
                    onClicked: page.run("workspace", [Logic.cleanFolder(folder.text)])
                }
            }
            SettingRow {
                settingId: "folders"
                label: "More folders"
                iconName: "folder-new"
                highlight: page.highlight
                QQC2.TextField {
                    id: more
                    Layout.preferredWidth: 260
                    placeholderText: "~/Work"
                    enabled: page.setup !== null && !page.working
                    onAccepted: add.clicked()
                }
                QQC2.Button {
                    id: add
                    text: "Add"
                    enabled: Logic.cleanFolder(more.text) !== "" && !!page.setup && !page.working
                    onClicked: {
                        page.run("workspace-add", [Logic.cleanFolder(more.text)]);
                        more.text = "";
                    }
                }
            }
            Repeater {
                model: page.setup ? page.setup.extraRoots : []
                RowLayout {
                    required property string modelData
                    Layout.fillWidth: true
                    UqLabel {
                        text: modelData
                        color: page.muted
                        elide: Text.ElideMiddle
                        Layout.fillWidth: true
                    }
                    QQC2.Button {
                        text: "Remove"
                        enabled: !page.working
                        onClicked: page.run("workspace-remove", [modelData])
                    }
                }
            }
        }
    }
}
