'use strict';

// Expected-failure bookkeeping for the real-device E2E harness.
//
// sample-app/scenarios/golden/known-failures.json lists scenarios that are
// known to fail for a tracked reason outside this repo's control (an engine
// bug, typically), keyed by scenario id. A scenario's value is always a
// non-empty array of entry objects, one per way it fails in different legs:
//
//   { "<id>":  [ { "issue": <n>, "reason": "...", "exit": "...",
//                  "failing_step": "<step id>",
//                  "engines": ["mobilecli"], "platforms": ["android"] } ],
//     "<id2>": [ { ..., "failing_assertions": ["<assertion id>", ...] },
//                { ... } ] }
//
// Any other shape (a bare object, null, an empty array, a non-object element)
// is a thrown harness fault, never filtered away: a malformed excuse must not
// read as "unlisted".
//
// `exit` names the condition that removes the entry (#373), typically an
// upstream fix landing in the pinned engine. XPASS quotes it, so the message
// that asks for the entry's removal names what to check first;
// tests/lint/e2e-agnostic.test.js requires it on every entry.
//
// `engines` and `platforms` are optional scopes: absent, the entry applies on
// every engine / platform; present, only on the ones it names (engines from
// the config schema's `engine` enum, platforms from PLATFORMS below, both
// guarded by tests/lint/e2e-agnostic.test.js). The platform is the one the
// run itself reports (reportedPlatform), never a label the leg sets. Outside its scope the entry
// does not exist — the scenario must pass, and a failure there is a plain
// FAIL. #251 is the case: the default mobilecli robot drops TextField labels
// on Android, the legacy robot does not, and the iOS simulator does not either
// while the app is built with the pinned Flutter 3.35.6 (on Flutter 3.47.7 it does, #440),
// so golden_search_empty is excused at tap_search on Android mobilecli only;
// on iOS it fails later, on an assertion (#415). A scoped entry with no
// current engine / platform given (a run whose platform the bridge could not
// report) is a thrown harness fault. For one engine
// and platform at most ONE entry of a scenario may apply; more is a thrown
// harness fault too (the guard rules it out statically).
//
// An entry excuses ONE exact failure, named by exactly one of:
//   failing_step       — the run's first failed step is this step;
//   failing_assertions — no step failed, and the set of assertions that did
//                        not pass is exactly this set (order aside).
// Excusing "the scenario failed" was too broad — on a real device a launch
// failure (an unrelated uiautomator crash) was reported as the #251 known
// failure, which hid a real fault behind a stale excuse. Likewise one more (or
// one fewer) failed assertion than listed is a behaviour change, not the
// known failure.
//
// The four outcomes, pytest-style:
//   pass  — no entry applies, passed.                        Job OK.
//   fail  — failed, other than exactly as the entry says.    Job FAILS.
//   xfail — an entry applies, and the run failed as it says. Job OK.
//   xpass — an entry applies, but the run passed.            Job FAILS.
//
// xpass failing the job is the other half of the point: once the upstream fix
// lands, the entry must be removed, or the scenario would be free to regress
// again behind the excuse.

const FILE = 'sample-app/scenarios/golden/known-failures.json';

// The platforms an entry may be scoped to.
const PLATFORMS = Object.freeze(['android', 'ios']);

// The platform a run drove, as `glight run` reports it in its envelope's
// `data.executor` (src/run/handle.js), or null when the bridge could not
// report one.
function reportedPlatform(executor) {
  return executor && typeof executor.platform === 'string' && executor.platform ? executor.platform : null;
}

// The entries listed for a scenario: [] when it is unlisted, else its value,
// which must be a non-empty array of entry objects.
function listedEntries(scenarioId, knownFailures) {
  if (!knownFailures || !Object.prototype.hasOwnProperty.call(knownFailures, scenarioId)) return [];
  const value = knownFailures[scenarioId];
  if (!Array.isArray(value)) throw new Error(`known failure "${scenarioId}" must be an array of entries, not ${JSON.stringify(value)}`);
  if (value.length === 0) throw new Error(`known failure "${scenarioId}" is an empty array of entries`);
  value.forEach((e, i) => {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) {
      throw new Error(`known failure "${scenarioId}"[${i}] must be an entry object, not ${JSON.stringify(e)}`);
    }
  });
  return value;
}

// Whether `entry` applies on `current` for one scope (engines / platforms).
function inScope(scenarioId, entry, key, current) {
  if (!Array.isArray(entry[key])) return true;
  const noun = key.slice(0, -1);
  if (typeof current !== 'string' || !current) {
    throw new Error(`known failure "${scenarioId}" is scoped to ${key} [${entry[key].join(', ')}], but no current ${noun} was given`);
  }
  return entry[key].includes(current);
}

// The entry that applies to this scenario on this engine and platform, or
// null. Ambiguity and missing context are harness faults, thrown rather than
// guessed: ignoring them would turn an excuse into a silent pass.
// tests/lint/e2e-agnostic.test.js calls it for every engine and platform, so
// the guard and the harness share this one selector.
function entryFor(scenarioId, knownFailures, engine, platform) {
  const applying = listedEntries(scenarioId, knownFailures).filter(
    (e) => inScope(scenarioId, e, 'engines', engine) && inScope(scenarioId, e, 'platforms', platform)
  );
  if (applying.length > 1) {
    throw new Error(
      `known failure "${scenarioId}" has more than one entry applying to engine ${engine} on platform ${platform} (issues ${applying
        .map((e) => `#${e.issue}`)
        .join(', ')})`
    );
  }
  const entry = applying[0] || null;
  if (entry && entry.failing_step !== undefined && entry.failing_assertions !== undefined) {
    throw new Error(`known failure "${scenarioId}" (#${entry.issue}) must name exactly one of failing_step and failing_assertions`);
  }
  return entry;
}

function sameSet(a, b) {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

// Whether a failed run failed exactly as `entry` says.
function failedAsListed(entry, failedStep, failedAssertions, incomplete) {
  if (Array.isArray(entry.failing_assertions)) {
    // An incomplete run stopped at a step that needed an agent, with no step
    // failed: its assertion verdicts are not the whole run's, so they excuse
    // nothing.
    return (
      !incomplete &&
      failedStep === null &&
      entry.failing_assertions.length > 0 &&
      sameSet(failedAssertions, entry.failing_assertions)
    );
  }
  return Boolean(entry.failing_step) && failedStep === entry.failing_step;
}

/**
 * @param {{scenarioId: string, passed: boolean, failedStep?: string|null, failedAssertions?: string[],
 *          incomplete?: boolean, knownFailures?: object, engine?: string, platform?: string|null}} run
 *   `failedStep` is the id of the first step that failed, or null when every
 *   step passed (the run can still have failed on an assertion).
 *   `failedAssertions` the ids of the assertions that did not pass
 *   (failedAssertionIds). `incomplete` is true when the run's status was
 *   `incomplete` (a step needed an agent). `engine` is the leg's and
 *   `platform` the one the run reported (reportedPlatform); each is required
 *   when an entry of the scenario is scoped by it.
 */
function classify({ scenarioId, passed, failedStep = null, failedAssertions = [], incomplete = false, knownFailures = {}, engine, platform }) {
  const entry = entryFor(scenarioId, knownFailures, engine, platform);
  if (!entry) return passed ? 'pass' : 'fail';
  if (passed) return 'xpass';
  return failedAsListed(entry, failedStep, failedAssertions, incomplete) ? 'xfail' : 'fail';
}

function isJobFailure(outcome) {
  return outcome === 'fail' || outcome === 'xpass';
}

// The ids of the recorded assertions that did not pass, each once, in record
// order. Fail closed, as the run summary counts them: anything but the
// install's own `passed` verdict (src/result/outcome.js, passed in) counts.
function failedAssertionIds(assertionResults, isPassedAssertion) {
  if (!Array.isArray(assertionResults)) return [];
  const ids = [];
  for (const a of assertionResults) {
    if (isPassedAssertion(a)) continue;
    const id = a && a.assertion_id;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

const list = (ids) => `[${ids.join(', ')}]`;

function describeEntry(entry) {
  if (!entry) return '';
  const issue = entry.issue === undefined ? '' : `#${entry.issue}`;
  const scopes = [entry.engines, entry.platforms].filter(Array.isArray).map((s) => s.join(', '));
  const scope = scopes.length ? `on ${scopes.join(' / ')}` : '';
  return [[issue, scope].filter(Boolean).join(' '), entry.reason].filter(Boolean).join(': ');
}

function expectation(entry) {
  return Array.isArray(entry.failing_assertions)
    ? `expected exactly assertions ${list(entry.failing_assertions)} to fail with every step passing`
    : `expected to fail at step "${entry.failing_step}"`;
}

function actualFailure(entry, failedStep, failedAssertions) {
  if (failedStep) return `failed at step "${failedStep}"`;
  if (Array.isArray(entry.failing_assertions)) {
    return failedAssertions.length
      ? `every step passed and the assertions that failed: ${list(failedAssertions)}`
      : 'every step passed and no assertion failed';
  }
  return 'every step passed but an assertion failed';
}

function outcomeMessage({ scenarioId, outcome, knownFailures = {}, failedStep = null, failedAssertions = [], engine, platform }) {
  const entry = entryFor(scenarioId, knownFailures, engine, platform);
  switch (outcome) {
    case 'pass':
      return `${scenarioId}: PASS`;
    case 'fail': {
      if (!entry) return `${scenarioId}: FAIL`;
      return (
        `${scenarioId}: FAIL — listed as a known failure (${describeEntry(entry)}) ${expectation(entry)}, ` +
        `but ${actualFailure(entry, failedStep, failedAssertions)}. This is a different failure; it is not excused.`
      );
    }
    case 'xfail': {
      const at = Array.isArray(entry.failing_assertions)
        ? `of assertions ${list(entry.failing_assertions)}`
        : `at step "${entry.failing_step}"`;
      return `${scenarioId}: XFAIL (known failure ${at}, ${describeEntry(entry)})`;
    }
    case 'xpass': {
      const scoped = [
        Array.isArray(entry.engines) && entry.engines.length > 1 ? `drop ${engine} from its engines` : null,
        Array.isArray(entry.platforms) && entry.platforms.length > 1 ? `drop ${platform} from its platforms` : null,
      ].filter(Boolean);
      return (
        `${scenarioId}: XPASS — listed as a known failure (${describeEntry(entry)}) but it passed. ` +
        (entry.exit ? `Its exit condition: ${entry.exit}. ` : '') +
        `If the fix has landed, remove its #${entry.issue} entry under "${scenarioId}" from ${FILE}` +
        (scoped.length ? ` (or ${scoped.join(' and ')}).` : '.')
      );
    }
    default:
      return `${scenarioId}: ${outcome}`;
  }
}

module.exports = { PLATFORMS, classify, entryFor, isJobFailure, outcomeMessage, reportedPlatform, failedAssertionIds };
