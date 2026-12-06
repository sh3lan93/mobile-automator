'use strict';

// Resolves the observability control surface from the environment.
//
// Defaults are asymmetric on purpose: stderr is a HUMAN's channel during an
// interactive run, so it stays quiet at `warn`; the file is a forensic record
// nobody reads unless something broke, so it keeps `info`. One GLIGHT_LOG_LEVEL
// overrides both, because a user debugging wants the same detail in both
// places and a second env var to remember is a worse interface.

const { LEVELS } = require('./event');
const { readEnv } = require('../brand');

const DEFAULT_STDERR_LEVEL = 'warn';
const DEFAULT_FILE_LEVEL = 'info';

function resolveLevels(env = process.env) {
  const raw = String(readEnv('LOG_LEVEL', env) || '').toLowerCase();
  if (raw === 'silent') return { stderr: null, file: null };
  if (LEVELS.includes(raw)) return { stderr: raw, file: raw };
  // Unrecognised values fall back rather than throw: a typo in an env var must
  // never break `glight tap`.
  return { stderr: DEFAULT_STDERR_LEVEL, file: DEFAULT_FILE_LEVEL };
}

// True when `level` is at or above `threshold`. A null threshold means the
// sink is off, so nothing passes.
function atLeast(level, threshold) {
  if (!threshold) return false;
  const a = LEVELS.indexOf(level);
  const b = LEVELS.indexOf(threshold);
  if (a === -1 || b === -1) return false;
  return a >= b;
}

// GLIGHT_RUN_ID is the ONLY correlation input for device verbs — deliberately no
// --run-id flag on the twelve of them. The agent exports it once per run; a
// value that cannot change inside a run does not want twelve flags, each of
// which is another place to forget it. The three `result` verbs correlate
// through the --run-id they already require, which cli.js prefers over this.
//
// This answers "is there a run id", not "is it usable as a filename" — that is
// runTracePath's job, and keeping it there means one gate rather than two that
// can drift apart.
function resolveRunId(env = process.env) {
  const raw = readEnv('RUN_ID', env);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

module.exports = { DEFAULT_STDERR_LEVEL, DEFAULT_FILE_LEVEL, resolveLevels, atLeast, resolveRunId };
