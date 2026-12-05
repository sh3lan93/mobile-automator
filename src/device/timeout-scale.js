'use strict';

// How far this host stretches the engine's timeouts (#387).
//
// GLIGHT_TIMEOUT_SCALE multiplies the bounds on starting the engine and on
// waiting for its answers, for a host where both are slow (a hosted iOS
// runner). An environment variable and not a config key: slowness belongs to
// the host, and config.json is committed.
//
// One scale for all of them, because the bounds are ordered against each other
// (tests/unit/device/timeout-invariant.test.js) and multiplying every one by
// the same number keeps the order. Below 1 is refused for the same reason:
// the engine's reap time and the daemon's boot do not shrink with it, so a
// shrunk readiness window would close on a connect that is still failing.
//
// Not scaled: the hello, ping and crash probes, the engine kill grace and the
// telemetry post. They bound something other than how long the engine takes.
//
// This module only reads a scale and applies it. Each base constant, and the
// function that gives its effective value, stays in the module that uses it.

const { envName } = require('../brand');

const TIMEOUT_SCALE_ENV = envName('TIMEOUT_SCALE');
const MIN_TIMEOUT_SCALE = 1;
const MAX_TIMEOUT_SCALE = 10;

// Digits and at most one decimal point, so "3x", "1e1" and "0x3" are refused
// rather than read as whatever Number() makes of them.
const DECIMAL = /^\d+(\.\d+)?$/;

// What a timeout error on a slow host tells the user to do.
const SLOW_HOST_HINT = `On a slow host, set ${TIMEOUT_SCALE_ENV} (${MIN_TIMEOUT_SCALE} to ${MAX_TIMEOUT_SCALE}) to wait longer.`;

// The one validation, whichever place the number came from: anything that is
// not a finite number in range means "unscaled", never an error. A timeout
// knob must not be the reason a verb fails.
function validScale(n) {
  return typeof n === 'number' && n >= MIN_TIMEOUT_SCALE && n <= MAX_TIMEOUT_SCALE ? n : MIN_TIMEOUT_SCALE;
}

// The scale this process's environment asks for.
function resolveTimeoutScale(env = process.env) {
  const raw = env[TIMEOUT_SCALE_ENV];
  return validScale(raw !== undefined && DECIMAL.test(raw) ? Number(raw) : null);
}

// The scale a session handle records: what that daemon runs with, whatever the
// environment says now. A handle without one is an older daemon's, unscaled.
function handleTimeoutScale(handle) {
  return validScale(handle ? handle.timeout_scale : null);
}

function scaleMs(baseMs, scale) {
  return Math.round(baseMs * scale);
}

module.exports = {
  TIMEOUT_SCALE_ENV,
  MIN_TIMEOUT_SCALE,
  MAX_TIMEOUT_SCALE,
  SLOW_HOST_HINT,
  resolveTimeoutScale,
  handleTimeoutScale,
  scaleMs,
};
