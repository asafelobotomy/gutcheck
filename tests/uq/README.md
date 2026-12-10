# Settings page test kit

Copy this folder into your app's repository as `tests/uq/` to test your page offscreen, without
uQ Settings or Kirigami:

```
tests/uq/stub/org/uq/settings/   stand-ins for the components pages may use (UqLabel, …)
tests/uq/FakeContext.qml         a stand-in `ctx`: canned command and D-Bus answers, a call log
tests/uq/tst_page.qml            an example test: loads the page, gives it the fake ctx
tests/uq/tst_components.qml      checks the stub itself (keep or drop)
tests/uq/load-logic.mjs          loads a page's logic.js (and what it `.import`s) into Node
tests/uq/toml-lite.mjs           reads page.toml in Node, for tests of the manifest
```

Everything but `tst_page.qml` is the kit **uq-pagetest**: don't edit your copies. Pin them in
`uq/native.toml` and `scripts/check-uq-native.sh` keeps them the same as uQ's (uQ's
`native/README.md`):

```toml
[uq-pagetest]
version = "1.0.0"
dir = "tests/uq"
```

`scripts/check-uq-native.sh --sync ../uq` then copies the kit's current files into `tests/uq/`.

1. In `tst_page.qml`, point `pageUrl` at your page: `Qt.resolvedUrl("../../uq/pages/<id>/Page.qml")`.
2. Give `FakeContext` the answers your page expects: `commands` (command id → result, or a
   function of the arguments), `dbus` (method or property → `{value}` or `{error}`), and
   `confirmed`/`confirms` for commands with `confirm`, and `events` (command id → the lines a
   `ctx.command.stream` of it delivers before its `commands` answer). Every request is logged in
   `calls`.
   `fake.change(id)` stands for a change to a watched command's files or signals: each
   `ctx.command.watch` of it runs again.
3. Run it:

   ```
   QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/uq/stub -input tests/uq
   ```

   (`/usr/lib/qt6/bin/qmltestrunner` on Arch.) Pure logic in a `logic.js` can also be tested
   with Node's built-in runner.

The stub matches the components as documented for `uq_api = 1` in uQ's
`docs/settings-pages.md` ("Components pages may use"); uQ's own tests check that every property
and signal of the stub exists on the real component.
