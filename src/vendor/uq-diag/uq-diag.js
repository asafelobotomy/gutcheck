// uq-diag 1.1.2
//
// uQ's log format and crash records for a Node or Electron app. Vendor this file unchanged (see
// uQ's native/uq-diag/README.md); it needs only Node's own modules.
//
//   const diag = require('./uq-diag').init('gutcheck', version);
//   diag.warn('[GUTCHECK-002] the bar icon could not be made: …');
//
// - warn() and error() write to stderr the way every uQ program logs: under systemd the line
//   starts with its syslog priority (`<4>gutcheck: [GUTCHECK-002] …`), so journald files it at
//   the right level; in a terminal it reads `gutcheck: [GUTCHECK-002] …`.
// - An error nothing caught leaves crash.json in uQ's crash folder,
//   $XDG_STATE_HOME/uq/crashes/<program>-<time>-<pid>/. uQ notices it, says so in a notification
//   and lists it on Settings › Problems with a report people can copy. Node still prints the
//   error and exits as before. Electron: watchApp(app) also records a window that crashed.
//
// Start every warning and error with your app's code in brackets, and list the codes in
// uq/diag/<app>.toml.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The version of this file; check-uq-native.sh compares it with the one a repo pins.
const VERSION = '1.1.1';
const STILL_RUNNING_MS = 2000;
const CODE = /\[([A-Z][A-Z0-9]{0,11}-[0-9]{3})\]/;

// Whether stderr is the journal stream JOURNAL_STREAM names ("device:inode"). A program whose
// stderr another one reads inherits the variable too, but not the stream: it writes for people.
function isJournal(env = process.env) {
  try {
    const st = fs.fstatSync(2);
    return env.JOURNAL_STREAM === `${st.dev}:${st.ino}`;
  } catch { return false; } // a closed one
}

// The first [AREA-NNN] in a message, or ''.
function codeIn(message) {
  const m = CODE.exec(String(message));
  return m ? m[1] : '';
}

// The line for one message: later lines are indented and keep the message's priority.
function formatLine(level, program, message, journal) {
  const head = journal ? `<${level}>` : '';
  return `${head}${program}: ${String(message).trimEnd().split('\n').join(`\n${head}  `)}`;
}

function write(level, program, message) {
  // A closed stderr (EPIPE, EBADF) drops the line.
  try { fs.writeSync(2, formatLine(level, program, message, isJournal()) + '\n'); } catch { /* dropped */ }
}

// $XDG_STATE_HOME/uq/crashes (only an absolute one counts), else ~/.local/state/uq/crashes.
function crashDir(env = process.env) {
  const state = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME : path.join(env.HOME || '/tmp', '.local', 'state');
  return path.join(state, 'uq', 'crashes');
}

// Write <dir>/<program>-<time>-<pid>/crash.json (through a temporary file, so uQ never reads
// half of one); the folder.
function saveCrash(record, dir = crashDir()) {
  const folder = path.join(dir, `${record.program}-${record.time}-${record.pid}`);
  // Only for their owner: a message or a path may say more than others should read.
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const tmp = path.join(folder, '.crash.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { flush: true, mode: 0o600 });
  fs.renameSync(tmp, path.join(folder, 'crash.json'));
  return folder;
}

function placeOf(stack) {
  const m = /\(?((?:file:\/\/)?\/[^\s()]+:\d+):\d+\)?/.exec(stack);
  return m ? m[1] : '';
}

const recorded = new Set();

// The same error at the same place is recorded once per run (a timer may throw it every tick).
// `thread` names where it happened (a window, a worker); 'main' otherwise.
function recordCrash(program, version, err, thread = 'main') {
  const isError = err instanceof Error;
  const stack = isError ? String(err.stack || err) : String(err);
  const record = {
    program, version, time: Math.floor(Date.now() / 1000), pid: process.pid, thread,
    message: isError ? `${err.name}: ${err.message}` : String(err),
    location: isError ? placeOf(stack) : '', backtrace: stack,
  };
  const same = `${thread} ${isError ? err.name : record.message} ${record.location}`;
  if (recorded.has(same)) return null;
  recorded.add(same);
  const what = `${program} stopped on an internal error`;
  let folder;
  try { folder = saveCrash(record); } catch (e) {
    write(3, program, `[CRASH-005] ${what} (${record.message}); its crash record couldn't be saved: ${e.message}`);
    return null;
  }
  write(3, program, `[CRASH-004] ${what} at ${record.location || thread}: ${record.message}; report in ${folder}`);
  return folder;
}

let installed = false;

function init(program, version) {
  if (!installed) {
    installed = true;
    // The monitor sees the error (and a rejection nobody handled) before Node, or a handler of
    // the app's own, ends the program: nothing about how it ends changes.
    process.on('uncaughtExceptionMonitor', (err) => {
      if (err && err.code === 'EPIPE') return; // the reader of a pipe went away
      recordCrash(program, version, err);
    });
  }
  return {
    warn: (message) => write(4, program, message),
    error: (message) => write(3, program, message),
    recordCrash: (err, thread) => recordCrash(program, version, err, thread),
    // Electron's main process: a window or helper process that died on its own. When a session
    // ends, every process is stopped at once and the app's last act is to report its helpers as
    // failed, so a record is made only if the app is still running a moment later.
    watchApp: (app, wait = STILL_RUNNING_MS) => {
      let quitting = false;
      app.on('before-quit', () => { quitting = true; });
      const gone = (d, thread, what) => {
        if (!d || ['clean-exit', 'killed'].includes(d.reason)) return;
        setTimeout(() => {
          if (!quitting) recordCrash(program, version, `${what} stopped: ${d.reason} (exit code ${d.exitCode})`, thread);
        }, wait).unref();
      };
      app.on('render-process-gone', (_e, _contents, d) => gone(d, 'window', "The window's process"));
      app.on('child-process-gone', (_e, d) => gone(d, d && d.type, d && (d.name || d.type)));
    },
  };
}

module.exports = { VERSION, init, codeIn, crashDir, formatLine, isJournal, recordCrash, saveCrash };
