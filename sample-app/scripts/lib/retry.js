'use strict';

// Retry-once on an engine timeout, for the real-device E2E (#404).
//
// On a hosted macOS runner `glight run` sometimes fails outright with error
// kind `timeout` (exit 2, no verdict) and then works on a re-run. With
// E2E_RETRIES=1 the harness runs such a scenario once more, after ending the
// session (a timed-out daemon may be wedged). Only the envelope's error kind
// decides, never the message text. Any other failure kind, and every answer
// (`test_failed`, `incomplete`), is final. A scenario that then passes, or
// fails exactly as a known failure says, is reported FLAKY: visible in its
// summary line, in summary.json and as a GitHub warning, but not a job
// failure, the same as showcase-app/ci/replay.sh's REPLAY_RETRIES.
//
// E2E_RETRIES is unset on the Android legs, so a flake there stays red.

const FLAKY_NOTE = 'FLAKY (passed on retry after an engine timeout)';

function e2eRetries(env) {
  const raw = env && typeof env.E2E_RETRIES === 'string' ? env.E2E_RETRIES.trim() : '';
  if (raw === '' || raw === '0') return 0;
  if (raw === '1') return 1;
  throw new Error(`E2E_RETRIES must be 0 or 1, got "${raw}".`);
}

function isEngineTimeout(err) {
  const error = err && err.envelope && err.envelope.error;
  return Boolean(error && typeof error === 'object' && error.kind === 'timeout');
}

// attempt(n) runs one `glight run` (n = 1, 2) and returns its data or throws.
// Returns { data, firstError }: firstError is the first attempt's message when
// the data came from the retry, else null. A retry that throws again rethrows
// its own error with `firstError` set on it.
async function runWithRetry({ retries, attempt, beforeRetry, log = () => {} }) {
  try {
    return { data: await attempt(1), firstError: null };
  } catch (err) {
    if (retries < 1 || !isEngineTimeout(err)) throw err;
    const firstError = err.message;
    log(`attempt 1 timed out; ending the session and retrying once: ${firstError}`);
    try {
      await beforeRetry();
    } catch (endErr) {
      log(`session end before the retry failed (retrying anyway): ${endErr.message}`);
    }
    try {
      return { data: await attempt(2), firstError };
    } catch (retryErr) {
      if (retryErr && typeof retryErr === 'object') retryErr.firstError = firstError;
      throw retryErr;
    }
  }
}

function isFlaky(outcome, firstError) {
  return Boolean(firstError) && (outcome === 'pass' || outcome === 'xfail');
}

// "<id>: PASS" -> "<id>: PASS FLAKY (...)"; the note goes right after the
// outcome word so it is the first thing read.
function flakyMessage(message, scenarioId) {
  const head = `${scenarioId}: `;
  const rest = message.slice(head.length);
  const word = rest.split(' ')[0];
  return `${head}${word} ${FLAKY_NOTE}${rest.slice(word.length)}`;
}

// A workflow command's message must escape %, CR and LF; its title must hold
// no comma, since GitHub splits properties on ",".
function escapeData(s) {
  return String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function flakyAnnotation(scenarioId, firstError) {
  return `::warning title=Flaky E2E scenario (passed on retry)::${scenarioId}: first attempt failed: ${escapeData(firstError)}`;
}

module.exports = { e2eRetries, isEngineTimeout, runWithRetry, isFlaky, flakyMessage, flakyAnnotation };
