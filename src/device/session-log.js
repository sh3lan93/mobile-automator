'use strict';

// Lifecycle of the workspace's daemon.log, so its two users stay
// filesystem-free: session-spawn.js hands the stdio triple to
// child_process.spawn, and resolve-connection.js hands `stderr` to a one-shot's
// engine (#385), which would otherwise write to the verb's own stderr.
//
// Failure policy is PER-STEP, not whole-module. Rotation is a disk guard;
// the diagnostics are the point. A rotation that cannot run — a race with a
// concurrent spawn, a permissions problem — must not cost us the log. Only an
// unopenable log degrades, and it degrades to today's `stdio: 'ignore'`:
// a read-only or full workspace loses diagnostics, never the CLI.

const realFs = require('fs');

const { logFilePath } = require('./session-paths');
const { ensureSessionDir } = require('./session-dir');
const { openWorkspaceFile } = require('../workspace/safe-fs');
// Rotation lives in src/util/log-rotate.js because the structured event log
// wants the identical policy. Re-exported below so this module's public surface
// is unchanged for its existing callers.
const { MAX_LOG_BYTES, rotateIfLarge } = require('../util/log-rotate');
const { CLI_NAME } = require('../brand');

// The degraded handle, expressed as a VALUE so callers never branch on null.
// `stdio: 'ignore'` is the behaviour that predates #163.
const IGNORED = Object.freeze({ stdio: 'ignore', stderr: 'ignore', write() {}, close() {} });

// The line that opens each writer's output in the shared append-only log:
// 'daemon' (bin/glight-session-daemon.js, written by the daemon itself) or
// 'one-shot' (resolve-connection.js, written by the verb, whose pid it names).
function logBanner(kind, now = new Date()) {
  return `\n=== ${CLI_NAME} ${kind} ${now.toISOString()} pid=${process.pid} ===\n`;
}

// The one sentence pointing a user at the captured output of the daemon (#163)
// or of a one-shot's engine (#385).
// It lives here because it is a fact about the log, and it is re-exported
// through connection.js so cli.js reaches it via the device facade it already
// imports rather than reaching into a connection-strategy module.
function daemonLogHint(projectRoot) {
  return `The output of the session daemon and the device engine (including stack traces) is captured in ${logFilePath(projectRoot)}.`;
}

// Returns { stdio, stderr, write, close } — NEVER null.
//
//   stdio  the triple for child_process.spawn. stdout AND stderr point at the
//          same fd on purpose: the child gets dups sharing one O_APPEND file
//          description, so the two streams interleave without clobbering. That
//          one descriptor also captures mobile-mcp, whose MCP stdio transport
//          defaults its stderr to 'inherit' and therefore writes to whatever
//          fd 2 the daemon has. Point fd 2 at /dev/null and its crashes vanish.
//   stderr that same fd alone, or 'ignore': where a one-shot's engine writes
//          (#385). Its stdout is the MCP pipe, so it has no use for the triple.
//   write  for diagnostics only the PARENT can see. A spawn that fails to exec
//          leaves the child with nothing to say, so this is the sole record of
//          EMFILE/EACCES/ENOENT-on-the-bin (#163).
//   close  releases the parent's dup; the child holds its own.
//
// Only a daemon spawn rotates. A one-shot passes `maxBytes: Infinity`: it can
// run beside a live daemon that still holds the file open, and rotating would
// strand that daemon's output in daemon.log.1.
function openDaemonLog(projectRoot, { maxBytes = MAX_LOG_BYTES, fs = realFs } = {}) {
  let fd;
  try {
    // The parent must create .session/ (0700, as startDaemon would, #346):
    // startDaemon runs in the child — too late for an fd the parent has to
    // open first. Only .session/, never the fallback socket directory: if that
    // is refused, the daemon's start fails, and this log is what explains it.
    ensureSessionDir(projectRoot, { fs });

    const logPath = logFilePath(projectRoot);
    rotateIfLarge(logPath, { maxBytes, fs });

    // Append, never truncate. Lock-race losers exit ELOCKED through
    // bin/glight-session-daemon.js and write to this same file; truncating on
    // open would let a loser erase the winner's just-written crash trace.
    // Through safe-fs: a planted daemon.log link is refused, not written
    // through, and a new log is 0600 (it holds stack traces and device output).
    const { O_WRONLY, O_APPEND, O_CREAT } = realFs.constants;
    fd = openWorkspaceFile(projectRoot, logPath, O_WRONLY | O_APPEND | O_CREAT, 0o600, { fs });
  } catch (_) {
    // Including a refused path (UnsafePathError): no log, never no spawn.
    return IGNORED;
  }

  const write = (text) => {
    try {
      fs.writeSync(fd, text);
    } catch (_) {
      // Full disk, closed fd — the diagnostics are optional, the spawn is not.
    }
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      fs.closeSync(fd);
    } catch (_) {
      // Already reaped by the runtime; nothing left to do.
    }
  };

  return { stdio: ['ignore', fd, fd], stderr: fd, write, close };
}

module.exports = { MAX_LOG_BYTES, IGNORED, logBanner, daemonLogHint, openDaemonLog };
