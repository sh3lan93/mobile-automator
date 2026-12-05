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

// The file name a subscenario must have: `<subscenario_id>.json`. Null when
// `file` has it, the refusal otherwise.
function checkSubscenarioFileName(subscenario, file) {
  const id = subscenario.subscenario_id;
  const expected = `${id}.json`;
  const name = path.basename(file);
  if (name === expected) return null;
  return invalidInput(
    `subscenario file name "${name}" does not match its subscenario_id "${id}"`,
    `Rename the file to ${expected}, or change subscenario_id to match the file name.`
  );
}

// What differs between the file kinds this module loads; checkDoc is the one
// pipeline over them.
//   resultKey        the key the parsed document is returned under
//   findWarnings     the kind's findings (codes, severity and wording live in
//                    the replayability / subscenario-checks modules)
//   summarize        findings -> { blocking, hint }
//   failsOnBlocking  whether blocking findings fail, given the load's opts
//   blockingMessage  the failure's message when they do
//   extraCheck       (doc, file) -> null or a failure; runs after the schema,
//                    before the findings
const KINDS = {
  // Schema-valid is not the same as replayable: findings are surfaced by
  // default so existing scenarios keep validating; `--strict` fails only on
  // the blocking ones.
  scenario: {
    kind: 'scenario',
    resultKey: 'scenario',
    findWarnings: findReplayWarnings,
    summarize,
    failsOnBlocking: (opts) => Boolean(opts.strict),
    blockingMessage: 'scenario cannot replay unattended; see data.warnings',
    extraCheck: () => null,
  },
  // A subscenario (#445) must be named `<subscenario_id>.json`, and every
  // blocking finding fails: it has no advisory mode to fall back on, since a
  // caller cannot replay a broken one. `strict` changes nothing here.
  subscenario: {
    kind: 'subscenario',
    resultKey: 'subscenario',
    findWarnings: findSubscenarioWarnings,
    summarize: summarizeSubscenarioWarnings,
    failsOnBlocking: () => true,
    blockingMessage: 'subscenario has blocking findings; see data.warnings',
    extraCheck: checkSubscenarioFileName,
  },
};

// Schema-validate a parsed document (`doc`, hashed as `sha256` by
// readJsonFile, read from `file`) as the kind `spec` describes, run its extra
// check, then its findings. Returns `{ [spec.resultKey]: doc, sha256,
// warnings, hint }` (hint null when there are no warnings) or `{ failure }`.
function checkDoc(spec, validator, doc, sha256, file, opts) {
  const result = validator.validate(doc);
  if (!result.valid) {
    return invalidInput(
      `${spec.kind} failed schema validation`,
      'See data.errors for the specific schema violations.',
      { valid: false, errors: result.errors }
    );
  }

  const refused = spec.extraCheck(doc, file);
  if (refused) return refused;

  const warnings = spec.findWarnings(doc);
  if (warnings.length === 0) return { [spec.resultKey]: doc, sha256, warnings, hint: null };
  const { blocking, hint } = spec.summarize(warnings);
  if (spec.failsOnBlocking(opts) && blocking.length > 0) {
    return invalidInput(spec.blockingMessage, hint, { valid: false, errors: [], warnings });
  }
  return { [spec.resultKey]: doc, sha256, warnings, hint };
}

// The one load: read `file` (readJsonFile, with `opts.projectRoot` and
// `opts.onAbsent`), let `pick(doc)` choose `{ spec, validator }`, then
// checkDoc. `tagKind` adds the chosen spec's `kind` to a success.
function loadFile(file, opts, pick, { tagKind = false } = {}) {
  const read = readJsonFile(file, { projectRoot: opts.projectRoot, onAbsent: opts.onAbsent });
  if (read.failure) return read;
  const { spec, validator } = pick(read.doc);
  const checked = checkDoc(spec, validator, read.doc, read.sha256, file, opts);
  return checked.failure || !tagKind ? checked : { kind: spec.kind, ...checked };
}

// Read, parse, schema-validate and replay-check a scenario file. Returns
// `{ scenario, sha256, warnings, hint }` (hint null when there are no
// warnings) or `{ failure: { envelope, exitKind } }`. Shared by `validate`
// (through loadValidatable), `mauto run` (which refuses before any device
// work) and `result finalize --scenario`. `sha256` is the hex SHA-256 of the
// bytes read — the one place a scenario is hashed, so the runner and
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
  return loadFile(file, { projectRoot: opts.projectRoot, strict: opts.strict }, () => ({ spec: KINDS.scenario, validator }));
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

// loadScenario's twin for a subscenario file (#445): the same read (and the
// same `projectRoot` rule), checked as KINDS.subscenario describes. Returns
// `{ subscenario, sha256, warnings, hint }` or `{ failure }`. `onAbsent` as
// for readJsonFile.
function loadSubscenario(validator, file, { projectRoot, onAbsent } = {}) {
  return loadFile(file, { projectRoot, onAbsent }, () => ({ spec: KINDS.subscenario, validator }));
}

// Read a file once and check it as the kind it declares (`validate`'s load):
// a subscenario when isSubscenarioDoc says so, a scenario otherwise.
// `validators` is `{ scenario, subscenario }`, both validators; each compiles
// its schema on its first validate(), and only the one for the file's kind is
// called, so a scenario never pays for compiling the second schema. `opts` as
// for loadScenario (`projectRoot`, `strict`); `strict` reaches only a
// scenario (see KINDS).
//
// Returns `{ kind: 'scenario', scenario, sha256, warnings, hint }`,
// `{ kind: 'subscenario', subscenario, sha256, warnings, hint }`, or
// `{ failure }`.
function loadValidatable(validators, file, opts = {}) {
  return loadFile(file, { projectRoot: opts.projectRoot, strict: opts.strict }, (doc) => {
    const spec = isSubscenarioDoc(doc) ? KINDS.subscenario : KINDS.scenario;
    return { spec, validator: validators[spec.kind] };
  }, { tagKind: true });
}

module.exports = { invalidInput, loadScenario, loadSubscenario, loadValidatable };
