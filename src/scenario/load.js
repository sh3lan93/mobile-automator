'use strict';

const crypto = require('crypto');
const path = require('path');

const { fail } = require('../output/envelope');
const { typedFail } = require('../output/typed-fail');
const { isTypedRefusal } = require('../output/typed-refusal');
const { readUserFile } = require('../workspace/safe-fs');
const { findReplayWarnings, summarize } = require('./replayability');
const { findSubscenarioWarnings, summarizeSubscenarioWarnings } = require('./subscenario-checks');

// The one builder of a loader's invalid_input failure:
// `{ failure: { envelope, exitKind } }`, `data` on the envelope only when
// given. Every refusal in this module and the subscenario store's goes
// through it.
const invalidInput = (message, hint, data) => ({
  failure: { envelope: fail('invalid_input', message, hint, data), exitKind: 'invalid_input' },
});

// Read, hash and parse a JSON file: the prefix every file kind's loader
// shares. Returns `{ doc, sha256 }` or `{ failure: { envelope, exitKind } }`.
// `sha256` is the hex SHA-256 of the bytes read. The read goes through
// safe-fs's readUserFile bounded by `projectRoot` (see loadScenario).
// `onAbsent`, when given, builds the failure for a file that does not exist
// (the subscenario store's not-found); otherwise it is a "cannot read file".
function readJsonFile(file, { projectRoot, onAbsent } = {}) {
  let raw;
  let sha256;
  try {
    const bytes = readUserFile(projectRoot, file, { encoding: null, throwIfAbsent: true });
    sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    raw = bytes.toString('utf8');
  } catch (err) {
    if (err instanceof TypeError) throw err;
    if (isTypedRefusal(err)) return { failure: typedFail(err) };
    if (onAbsent && err.code === 'ENOENT') return { failure: onAbsent() };
    return invalidInput(`cannot read file: ${err.message}`, 'Check that the path exists and is readable.');
  }

  try {
    return { doc: JSON.parse(raw), sha256 };
  } catch (err) {
    return invalidInput(`file is not valid JSON: ${err.message}`, 'Fix the JSON syntax and try again.');
  }
}

const schemaFailure = (kind, errors) => invalidInput(
  `${kind} failed schema validation`,
  'See data.errors for the specific schema violations.',
  { valid: false, errors }
);

// Schema-validate and replay-check a parsed scenario (`doc`, hashed as
// `sha256` by readJsonFile). Returns loadScenario's shapes.
function checkScenario(validator, scenario, sha256, opts = {}) {
  const result = validator.validate(scenario);
  if (!result.valid) return schemaFailure('scenario', result.errors);

  // Schema-valid is not the same as replayable: surface findings by default
  // so existing scenarios keep validating; `--strict` fails only on the
  // blocking ones. Codes, severity and wording live in the replayability module.
  const warnings = findReplayWarnings(scenario);
  if (warnings.length === 0) return { scenario, sha256, warnings, hint: null };
  const { blocking, hint } = summarize(warnings);
  if (opts.strict && blocking.length > 0) {
    return invalidInput('scenario cannot replay unattended; see data.warnings', hint, { valid: false, errors: [], warnings });
  }
  return { scenario, sha256, warnings, hint };
}

// Read, parse, schema-validate and replay-check a scenario file. Returns
// `{ scenario, sha256, warnings, hint }` (hint null when there are no
// warnings) or `{ failure: { envelope, exitKind } }`. Shared by `validate`
// (which wraps it in an envelope), `mauto run` (which refuses before any
// device work) and `result finalize --scenario`. `sha256` is the hex SHA-256
// of the bytes read — the one place a scenario is hashed, so the runner and
// finalize can never disagree on what "the same scenario" means (#275).
// `strict` fails on blocking replayability findings instead of warning.
//
// `projectRoot` (required) bounds the read (#363): the file is read through
// safe-fs's readUserFile, so a scenario inside the checkout reached through a
// committed link (a linked leaf, `flows -> /outside`) is refused environment,
// the message naming the path and never what it points at, while a file
// outside the project is the user's own and is read as named. An explicit
// null means there is no checkout (validate without a workspace): every file
// is then outside it. Leaving it out is a bug: readUserFile's TypeError
// propagates.
function loadScenario(validator, file, opts = {}) {
  const read = readJsonFile(file, { projectRoot: opts.projectRoot });
  if (read.failure) return read;
  return checkScenario(validator, read.doc, read.sha256, opts);
}

// Schema-validate a parsed subscenario (#445), check that `file` is named
// `<subscenario_id>.json`, and run its reference checks. Every blocking
// finding fails (a subscenario has no advisory mode to fall back on: a caller
// cannot replay a broken one); advisory ones are returned as warnings.
// Returns `{ subscenario, sha256, warnings, hint }` or `{ failure }`.
function checkSubscenario(validator, subscenario, sha256, file) {
  const result = validator.validate(subscenario);
  if (!result.valid) return schemaFailure('subscenario', result.errors);

  const id = subscenario.subscenario_id;
  const expected = `${id}.json`;
  const name = path.basename(file);
  if (name !== expected) {
    return invalidInput(
      `subscenario file name "${name}" does not match its subscenario_id "${id}"`,
      `Rename the file to ${expected}, or change subscenario_id to match the file name.`
    );
  }

  const warnings = findSubscenarioWarnings(subscenario);
  if (warnings.length === 0) return { subscenario, sha256, warnings, hint: null };
  const { blocking, hint } = summarizeSubscenarioWarnings(warnings);
  if (blocking.length > 0) {
    return invalidInput('subscenario has blocking findings; see data.warnings', hint, { valid: false, errors: [], warnings });
  }
  return { subscenario, sha256, warnings, hint };
}

// Whether a parsed file declares itself a subscenario: an object with its own
// `subscenario_id` and no `scenario_id`. `validate` dispatches on it. A file
// with a `scenario_id` stays a scenario whatever else it carries (the
// scenario schema accepts unknown root keys), so every file that validated
// as a scenario before subscenarios existed still does, with the same
// envelope; only a file the scenario schema refused for want of a
// `scenario_id` can read as a subscenario.
function isSubscenarioDoc(doc) {
  return doc !== null && typeof doc === 'object' && !Array.isArray(doc)
    && Object.hasOwn(doc, 'subscenario_id') && !Object.hasOwn(doc, 'scenario_id');
}

// loadScenario's twin for a subscenario file: the same read (and the same
// `projectRoot` rule), then checkSubscenario. `onAbsent` as for readJsonFile.
function loadSubscenario(validator, file, { projectRoot, onAbsent } = {}) {
  const read = readJsonFile(file, { projectRoot, onAbsent });
  if (read.failure) return read;
  return checkSubscenario(validator, read.doc, read.sha256, file);
}

// Read a file once and check it as the kind it declares (`validate`'s load):
// a subscenario when isSubscenarioDoc says so, a scenario otherwise.
// `validators` is `{ scenario, subscenario }`, both validators; each compiles
// its schema on its first validate(), and only the one for the file's kind is
// called, so a scenario never pays for compiling the second schema. `opts` as for
// loadScenario (`projectRoot`, `strict`). `strict` reaches only a scenario: a
// subscenario's blocking findings fail anyway (see checkSubscenario), so it
// changes nothing there.
//
// Returns `{ kind: 'scenario', scenario, sha256, warnings, hint }`,
// `{ kind: 'subscenario', subscenario, sha256, warnings, hint }`, or
// `{ failure }`.
function loadValidatable(validators, file, opts = {}) {
  const read = readJsonFile(file, { projectRoot: opts.projectRoot });
  if (read.failure) return read;
  if (isSubscenarioDoc(read.doc)) {
    const checked = checkSubscenario(validators.subscenario, read.doc, read.sha256, file);
    return checked.failure ? checked : { kind: 'subscenario', ...checked };
  }
  const checked = checkScenario(validators.scenario, read.doc, read.sha256, opts);
  return checked.failure ? checked : { kind: 'scenario', ...checked };
}

module.exports = { invalidInput, loadScenario, loadSubscenario, loadValidatable };
