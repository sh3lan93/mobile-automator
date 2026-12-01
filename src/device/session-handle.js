'use strict';

// Read side of .mobile-automator/.session/session.json — the ONLY one. The
// session id it carries is minted, and its shape defined, in session-id.js.
// resolve-connection.js's readHandleDevice() is a projection onto the `device`
// field and delegates here; it used to parse the file itself, which meant two
// readers of one artifact.
//
// The handle is where session_id lives because it is a file that is ALREADY
// there, already written at exactly the right moment (once the daemon is
// listening) and already removed at exactly the right moment (stop()). A verb
// that wants to stamp its events with the live session's id must not have to
// pay a socket round trip for it, and a second copy in the ping reply would be
// a second source of truth that can disagree with this one.
//
// An absent, unreadable or malformed handle means "no session", which is a
// normal state, not an error. The one exception is a path safe-fs refuses
// (#345): readWorkspaceJsonOrNull lets that refusal through, so a symlinked
// .session/ or session.json fails the verb environment instead of being
// trusted as a planted handle.

const realFs = require('fs');

const { handlePath } = require('./session-paths');
const { SESSION_ID_PATTERN } = require('./session-id');
const { MAX_TIMEOUT_SCALE, handleTimeoutScale, resolveTimeoutScale } = require('./timeout-scale');
const { readWorkspaceJsonOrNull } = require('../workspace/safe-fs');

function readHandle(projectRoot, { fs = realFs } = {}) {
  const parsed = readWorkspaceJsonOrNull(projectRoot, handlePath(projectRoot), {}, { fs });
  return parsed && typeof parsed === 'object' ? parsed : null;
}

function readSessionId(projectRoot, { fs = realFs } = {}) {
  const handle = readHandle(projectRoot, { fs });
  const id = handle && handle.session_id;
  return typeof id === 'string' && SESSION_ID_PATTERN.test(id) ? id : null;
}

// Does the daemon that wrote this handle drive the device a call names (#396)?
// An older one overrides it with its own, and so would drive the wrong device:
// anything but an explicit true is one of those. The only decoder.
function handleServesNamedDevice(handle) {
  return Boolean(handle && handle.per_call_device === true);
}

// The scale to wait on this workspace's daemon with (#387): the larger of ours
// and the one it started with. A daemon at scale 3 bounds a call at three times
// its base; a verb whose environment says 1 would give up first, report a
// failure, and invite the retry that runs the action twice (#149).
//
// Read it while the daemon is up: it writes the handle in the same turn it
// starts listening, before it can answer anyone, and removes it in stop().
//
// Unlike readHandle this never throws. A refused path leaves the daemon's scale
// unknown, and the safe answer then is the longest wait: `session end` needs
// nothing else from the handle, and must neither fail on one it used not to
// read nor decide early that a daemon is stuck.
function sessionTimeoutScale(projectRoot, { own = resolveTimeoutScale(), fs = realFs } = {}) {
  let running;
  try {
    running = handleTimeoutScale(readHandle(projectRoot, { fs }));
  } catch (_) {
    running = MAX_TIMEOUT_SCALE;
  }
  return Math.max(own, running);
}

module.exports = { readHandle, readSessionId, handleServesNamedDevice, sessionTimeoutScale };
