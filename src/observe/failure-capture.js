'use strict';

// Photograph a device failure while the bridge is still live.
//
// The value is in what it replaces: today a failed run's result file carries
// the agent's NARRATIVE of what the screen looked like. This makes it carry the
// screen.
//
// It is a module rather than four lines inside connectBridge because every one
// of its rules is a rule about failure handling, and they are easier to state —
// and to test — where they are not interleaved with commander:
//
//   1. It never throws. A capture is a daemon round-trip and can fail for
//      exactly the reasons the original call failed.
//   2. It never touches the caller's result. The original error is what the
//      agent needs; the screenshot is a footnote. The return value is
//      deliberately ignored at the call site, and the envelope reaches emit()
//      byte-identical whether this succeeded, failed, or never ran.
//   3. It captures only what it can correlate. With no run id there is no trace
//      to reference the file from and no finalize to collect it, so the PNG
//      would be litter in a directory the user did not ask us to fill — the
//      same argument the file sink already makes about creating
//      .mobile-automator/. It also makes the run id the single switch for this
//      whole slice: export it and you get traces, measured durations and
//      failure evidence; leave it unset and 0.24.0's behaviour is unchanged.

const realFs = require('fs');
const path = require('path');

const { workspaceDir } = require('../workspace/layout');
const { safeWorkspaceDest } = require('../workspace/safe-fs');
const { record } = require('./recorder');
const { runTracePath } = require('./paths');

// The failure kinds worth a picture.
//
// `device` is the ordinary "the device said no". `timeout` is included
// deliberately and is arguably the more valuable of the two: a timed-out call
// may have PARTIALLY executed — session-client's own hint says so — and the
// screen is the only way to find out what actually happened.
//
// `invalid_input` is excluded: nothing reached the device, so the picture would
// show the state BEFORE the verb and be evidence of nothing. `internal` is
// excluded for the same reason, and because a crashed CLI has a stack trace,
// which is the artifact that actually helps. `test_failed` / `incomplete` are
// excluded too: the device answered and the app failed, and the evidence is the
// step's own screenshot — a second capture would only duplicate it.
const CAPTURED_KINDS = new Set(['device', 'timeout']);

// `run` photographs its own failing step (src/run/step.js), so a capture here
// would only duplicate it, and would ask an engine that just timed out (#387)
// for one more call.
const CAPTURE_EXEMPT_VERBS = new Set(['run']);

function isCapturable(result, verb) {
  return Boolean(
    !CAPTURE_EXEMPT_VERBS.has(verb) &&
      result && result.envelope &&
      result.envelope.ok === false &&
      CAPTURED_KINDS.has(result.exitKind)
  );
}

// verb becomes a filename, not a correlation key the way runId does (see
// runTracePath's comment in ./paths.js) — the event this module records
// carries the raw verb in its own field regardless of what the filename
// says, so nothing downstream reads the filename to learn which verb failed.
// That means a REJECT-and-fall-back is enough here; there is no
// isValidRunId-style argument that sanitizing would corrupt a measurement.
//
// It is safe today only because verb is always command.name() from a
// commander command that already parsed successfully — a guarantee this
// module does not control and must not depend on. Anything that is not a
// plain token falls back to the same 'device' literal the module already
// used for a missing verb, so the ordinary case is unaffected.
const SAFE_VERB_TOKEN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

function safeVerbToken(verb) {
  return typeof verb === 'string' && SAFE_VERB_TOKEN.test(verb) ? verb : 'device';
}

// .mobile-automator/screenshots/<runId>/<verb>-<ts>.png.
//
// Under screenshots/, NOT results/<run_id>/screenshots/ which the execute guide
// uses for agent-directed captures, because `mauto setup` writes
// .mobile-automator/.gitignore covering `screenshots/` and not the results tree.
// A photograph of a failing app is precisely the artifact that must not ride
// into a user's commit on a `git add -A`.
function failureShotPath(projectRoot, runId, verb) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return path.join(
    workspaceDir(projectRoot),
    'screenshots',
    runId,
    `${safeVerbToken(verb)}-${stamp}.png`
  );
}

async function captureOnFailure({
  bridge,
  result,
  projectRoot,
  runId,
  verb,
  env = process.env,
  fs = realFs,
} = {}) {
  // Resolved once and reused as BOTH the trace target and the is-this-id-safe
  // predicate — one gate rather than a second check that can disagree with it.
  // Declared here and assigned inside the try so a non-string projectRoot
  // (path.join throws via logsDir for a VALID run id) is caught by this
  // function's own catch instead of escaping to a caller that has none.
  let tracePath = null;
  try {
    tracePath = runTracePath(projectRoot, runId, env);
    if (!isCapturable(result, verb)) return null;
    if (!tracePath) return null;
    // The same permission the file sink requires (see sinks/file.js): an
    // observability artifact may not create .mobile-automator/ where no
    // workspace exists. A valid run id is not consent to litter — without this
    // gate a failing verb would mkdir screenshots/ into an undiscoverable
    // tree, the #188 pathology.
    if (!fs.existsSync(workspaceDir(projectRoot))) return null;
    if (!bridge || typeof bridge.screenshot !== 'function') return null;

    // The engine writes the PNG, so the destination is checked before it is
    // handed over (#347): its directories walked and created, a planted link
    // (screenshots/ -> a shared dir) refused. A refusal lands in the catch
    // below like any other capture failure: no screenshot, no bridge call.
    const dest = safeWorkspaceDest(projectRoot, failureShotPath(projectRoot, runId, verb), { fs });
    // Bounded by the layers below, not here: the daemon fails a call at
    // DAEMON_CALL_TIMEOUT_MS and the client gives up on a reply at its own
    // timeout (a one-shot call has its own too), each times
    // MAUTO_TIMEOUT_SCALE, so this cannot wait forever. A third bound would be a third
    // policy to keep in step with the other two.
    const saved = (await bridge.screenshot(dest)) || dest;

    record(
      {
        // info, not warn — the inverse of slice 2's daemon choice, for slice
        // 2's own reason. The daemon's stderr is a log file; the CLI's is a
        // human's terminal, and the envelope has already told them the verb
        // failed. A second line about the screenshot is noise on top of noise.
        level: 'info',
        src: 'cli',
        event: 'screenshot.on_failure',
        verb,
        run_id: runId,
        error_kind: result.envelope.error && result.envelope.error.kind,
        // sends:false in the event catalog — a path leaks usernames and project
        // layout, so it stays local. `result finalize` reads it back from here.
        path: saved,
      },
      { projectRoot, env, tracePath }
    );
    return saved;
  } catch (err) {
    // Recorded and discarded. Replacing the original error with "could not take
    // a screenshot" would answer a question nobody asked and lose the answer to
    // the one they did.
    try {
      record(
        {
          level: 'info',
          src: 'cli',
          event: 'screenshot.capture_failed',
          verb,
          run_id: runId,
          message: (err && (err.message || String(err))) || 'unknown capture failure',
        },
        { projectRoot, env, tracePath }
      );
    } catch (_) {
      // record() is already total; this exists so the outer catch cannot itself
      // be the thing that throws.
    }
    return null;
  }
}

module.exports = { captureOnFailure, isCapturable, CAPTURED_KINDS };
