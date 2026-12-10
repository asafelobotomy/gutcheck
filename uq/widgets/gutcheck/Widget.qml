// GutCheck's icon in uQ's bar (docs/integrating.md in the uQ repository).
// A check mark in a ring, with a dot when something needs you: amber for warnings or work that
// exists only on this machine, red for errors. Clicking it shows the last scan: repos, average
// health, the worst rows, and Scan now and Open GutCheck.
// It reads `gutcheck --cli status --json` (a file GutCheck writes after each scan; no network)
// when it appears, every 5 minutes while its bar shows, and after Scan now.
// Every string goes through ctx.UqText as plain text: repo names and finding titles are others' text.
import QtQuick

Item {
    id: widget

    property var ctx
    // `gutcheck status --json`: {scanned, ts, count, averageScore, errors, warnings, state,
    // localOnly: [names], readyPrs, attention: [{repo, severity, title}], github}.
    property var found: null
    property bool scanning: false
    property string problem: ""
    property real lastRefresh: 0

    readonly property bool scanned: found !== null && found.scanned === true
    readonly property string state: !scanned ? "none" : String(found.state)
    readonly property int localOnly: scanned && Array.isArray(found.localOnly) ? found.localOnly.length : 0
    readonly property bool watching: !ctx || !ctx.view || ctx.view.shown
    readonly property color dot: !ctx ? "transparent"
        : state === "error" ? ctx.Theme.error
        : (state === "warn" || localOnly > 0) ? ctx.Theme.warning
        : "transparent"

    function refresh() {
        lastRefresh = Date.now();
        ctx.command.run("status", [], function (r) {
            if (r.error) {
                widget.problem = "Couldn't read GutCheck's last scan: " + String(r.error);
                return;
            }
            widget.found = r.output;
            if (!widget.scanning)
                widget.problem = "";
        });
    }

    function scan() {
        if (scanning)
            return;
        scanning = true;
        problem = "";
        ctx.command.run("scan", [], function (r) {
            widget.scanning = false;
            if (r.error)
                widget.problem = "The scan failed: " + String(r.error);
            widget.refresh();
        });
    }

    function openWindow() {
        ctx.closePopup();
        ctx.command.run("open", [], function (r) {
            widget.problem = r.error ? "Couldn't open GutCheck: " + String(r.error) : "";
        });
    }

    function ago(ts) {
        var m = Math.round((Date.now() - Number(ts)) / 60000);
        if (!(m >= 0))
            return "";
        if (m < 2)
            return "just now";
        if (m < 120)
            return m + " minutes ago";
        if (m < 2880)
            return Math.round(m / 60) + " hours ago";
        return Math.round(m / 1440) + " days ago";
    }

    function headline() {
        if (scanning)
            return "Scanning your repos…";
        if (!found)
            return "GutCheck";
        if (!scanned)
            return "No scan yet";
        var n = Number(found.count) || 0;
        return n + (n === 1 ? " repo" : " repos")
            + (found.averageScore !== null && found.averageScore !== undefined ? ", health " + found.averageScore + "/100" : "");
    }

    function summary() {
        if (!scanned)
            return "Scan now to check every repo in your workspace folder.";
        var bits = [];
        var e = Number(found.errors) || 0, w = Number(found.warnings) || 0;
        bits.push(e + (e === 1 ? " error, " : " errors, ") + w + (w === 1 ? " warning" : " warnings"));
        if (found.readyPrs)
            bits.push(found.readyPrs + " ready to merge");
        return bits.join(" · ") + " · scanned " + ago(found.ts);
    }

    Component.onCompleted: refresh()
    onWatchingChanged: if (watching && Date.now() - lastRefresh > 30000) refresh()

    Timer {
        interval: 300000
        running: widget.watching
        repeat: true
        onTriggered: widget.refresh()
    }

    Rectangle {
        anchors.fill: parent
        radius: widget.ctx ? Math.max(0, widget.ctx.Theme.radius - 2) : 4
        color: mouse.containsMouse && widget.ctx ? widget.ctx.Theme.overlay : "transparent"
    }

    // The icon: a check mark in a ring.
    Canvas {
        id: icon
        anchors.centerIn: parent
        width: 18
        height: 18
        property color ink: widget.ctx ? widget.ctx.Theme.text : "white"
        onInkChanged: requestPaint()
        onPaint: {
            var g = getContext("2d");
            g.reset();
            g.strokeStyle = String(ink);
            g.lineWidth = 1.6;
            g.lineCap = "round";
            g.lineJoin = "round";
            g.beginPath();
            g.arc(9, 9, 7, 0, Math.PI * 2);
            g.moveTo(5.5, 9.2);
            g.lineTo(8, 11.6);
            g.lineTo(12.6, 6.6);
            g.stroke();
        }
    }

    // The dot: something needs you, or a muted dot while a scan runs.
    Rectangle {
        visible: widget.scanning || widget.dot !== Qt.color("transparent")
        anchors.right: parent.right
        anchors.top: parent.top
        width: 7
        height: 7
        radius: 3.5
        color: widget.scanning && widget.ctx ? widget.ctx.Theme.textMuted : widget.dot
    }

    MouseArea {
        id: mouse
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton | Qt.MiddleButton
        // Middle click: straight to the GutCheck window.
        onClicked: function (m) {
            if (m.button === Qt.MiddleButton) {
                widget.openWindow();
                return;
            }
            widget.refresh();
            widget.ctx.openPopup();
        }
    }

    property Component popup: Component {
        Item {
            id: pop
            property var ctx: null
            implicitWidth: 340
            implicitHeight: column.implicitHeight + 16

            Column {
                id: column
                x: 8
                y: 8
                width: pop.width - 16
                spacing: 6

                Loader {
                    width: column.width
                    sourceComponent: widget.ctx ? widget.ctx.UqText : null
                    onLoaded: {
                        item.width = Qt.binding(function () { return column.width; });
                        item.baseBold = true;
                        item.text = Qt.binding(function () { return widget.headline(); });
                    }
                }

                Loader {
                    width: column.width
                    sourceComponent: widget.ctx ? widget.ctx.UqText : null
                    onLoaded: {
                        item.width = Qt.binding(function () { return column.width; });
                        item.wrapMode = Text.Wrap;
                        item.color = Qt.binding(function () { return widget.ctx.Theme.textMuted; });
                        item.text = Qt.binding(function () { return widget.summary(); });
                    }
                }

                // The worst rows, worst first.
                Repeater {
                    model: widget.scanned && Array.isArray(widget.found.attention) ? widget.found.attention.slice(0, 5) : []
                    delegate: Loader {
                        id: row
                        required property var modelData
                        width: column.width
                        sourceComponent: widget.ctx ? widget.ctx.UqText : null
                        onLoaded: {
                            item.width = Qt.binding(function () { return row.width; });
                            item.wrapMode = Text.Wrap;
                            item.color = Qt.binding(function () {
                                return row.modelData.severity === "error" ? widget.ctx.Theme.error : widget.ctx.Theme.text;
                            });
                            item.text = String(row.modelData.repo) + ": " + String(row.modelData.title);
                        }
                    }
                }

                Loader {
                    width: column.width
                    active: widget.localOnly > 0
                    visible: active
                    sourceComponent: widget.ctx ? widget.ctx.UqText : null
                    onLoaded: {
                        item.width = Qt.binding(function () { return column.width; });
                        item.wrapMode = Text.Wrap;
                        item.text = Qt.binding(function () {
                            return "Only on this machine: " + (widget.scanned ? widget.found.localOnly.join(", ") : "");
                        });
                    }
                }

                Loader {
                    width: column.width
                    active: widget.scanned && widget.found.github === false
                    visible: active
                    sourceComponent: widget.ctx ? widget.ctx.UqText : null
                    onLoaded: {
                        item.width = Qt.binding(function () { return column.width; });
                        item.wrapMode = Text.Wrap;
                        item.color = Qt.binding(function () { return widget.ctx.Theme.textMuted; });
                        item.text = "No GitHub data: sign in with gh auth login for CI and pull requests.";
                    }
                }

                Loader {
                    width: column.width
                    active: widget.problem !== ""
                    visible: active
                    // An error gets a "Copy to clipboard" button (ErrorLine, uQ 0.3.71+).
                    sourceComponent: !widget.ctx ? null : widget.ctx.ErrorLine ? widget.ctx.ErrorLine : widget.ctx.UqText
                    onLoaded: {
                        item.width = Qt.binding(function () { return column.width; });
                        item.wrapMode = Text.Wrap;
                        item.color = Qt.binding(function () { return widget.ctx.Theme.error; });
                        item.text = Qt.binding(function () { return widget.problem; });
                    }
                }

                Row {
                    spacing: 6
                    Repeater {
                        model: [
                            { label: "Open GutCheck", act: "open" },
                            { label: "Scan now", act: "scan" }
                        ]
                        delegate: Rectangle {
                            id: button
                            required property var modelData
                            readonly property bool primary: modelData.act === "open"
                            readonly property bool usable: !(modelData.act === "scan" && widget.scanning)
                            width: caption.width + 16
                            height: 24
                            opacity: usable ? 1 : 0.5
                            radius: widget.ctx ? Math.max(0, widget.ctx.Theme.radius - 4) : 4
                            color: !widget.ctx ? "gray"
                                : primary ? widget.ctx.Theme.accent
                                : (press.containsMouse ? widget.ctx.Theme.overlay : widget.ctx.Theme.surfaceAlt)
                            Loader {
                                id: caption
                                anchors.centerIn: parent
                                sourceComponent: widget.ctx ? widget.ctx.UqText : null
                                onLoaded: {
                                    item.text = Qt.binding(function () { return button.modelData.label; });
                                    item.color = Qt.binding(function () {
                                        return button.primary ? widget.ctx.Theme.accentText : widget.ctx.Theme.text;
                                    });
                                }
                            }
                            MouseArea {
                                id: press
                                anchors.fill: parent
                                hoverEnabled: true
                                enabled: button.usable
                                onClicked: {
                                    if (button.modelData.act === "open")
                                        widget.openWindow();
                                    else
                                        widget.scan();
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
