'use strict';

const crypto = require('crypto');
const path = require('path');

const { typedFail } = require('../output/typed-fail');
const { invalidInput } = require('./invalid-input');
const { isTypedRefusal } = require('../output/typed-refusal');
const { readUserFile } = require('../workspace/safe-fs');
const { findReplayWarnings, summarize } = require('./replayability');
const { findSubscenarioWarnings, summarizeSubscenarioWarnings } = require('./subscenario-checks');
const { subscenarioPath, idRefusal, SUBSCENARIOS_DIRNAME } = require('./subscenario-store');
const { expandCalls, subscenariosUsed } = require('./expand');

// A loaded document's sha256 (#451): its file's hash when it reaches no
// subscenario, else the hex SHA-256 of the file's hash together with every
// reached subscenario's id and hash (subscenariosUsed), so editing a reached
// subscenario changes the hash of every scenario that reaches it, and editing
// one it does not reach changes nothing. A subscenario's own hash is made the
// same way, so it covers whatever it reaches in turn.
function combinedSha256(fileSha256, expanded) {
  const subscenarios = subscenariosUsed(expanded);
  if (subscenarios.length === 0) return fileSha256;
  return crypto.createHash('sha256').update(JSON.stringify({ scenario: fileSha256, subscenarios })).digest('hex');
}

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
//   kind             the kind's name: a success carries it as `kind` and
//                    returns the parsed document under it
//   findWarnings     the kind's findings (codes, severity and wording live in
//                    the replayability / subscenario-checks modules)
//   summarize        findings -> { blocking, hint }
//   failsOnBlocking  whether blocking findings fail, given the load's opts
//   blockingMessage  the failure's message when they do
//   extraCheck       (doc, file) -> null or a failure; runs after the schema,
//                    before the findings
//   chainOf          (doc, opts) -> the subscenario ids enclosing `doc`'s
//                    calls (expand.js, #450): the load's `opts.chain` plus
//                    the doc's own id for a subscenario, [] for a scenario
const KINDS = {
  // Schema-valid is not the same as replayable: findings are surfaced by
  // default so existing scenarios keep validating; `--strict` fails only on
  // the blocking ones.
  scenario: {
    kind: 'scenario',
    findWarnings: findReplayWarnings,
    summarize,
    failsOnBlocking: (opts) => Boolean(opts.strict),
    blockingMessage: 'scenario cannot replay unattended; see data.warnings',
    extraCheck: () => null,
    chainOf: () => [],
  },
  // A subscenario (#445) must be named `<subscenario_id>.json`, and every
  // blocking finding fails: it has no advisory mode to fall back on, since a
  // caller cannot replay a broken one. `strict` changes nothing here.
  subscenario: {
    kind: 'subscenario',
    findWarnings: findSubscenarioWarnings,
    summarize: summarizeSubscenarioWarnings,
    failsOnBlocking: () => true,
    blockingMessage: 'subscenario has blocking findings; see data.warnings',
    extraCheck: checkSubscenarioFileName,
    chainOf: (doc, opts) => [...(opts.chain || []), doc.subscenario_id],
  },
};

// Schema-validate a parsed document (`doc`, hashed as `sha256` by
// readJsonFile, read from `file`) as the kind `spec` describes, run its extra
// check, expand its subscenario calls (expand.js, #446; `read(id, chain)`
// reads one by id), then its findings, over the expanded tree. `opts.chain`
// is the subscenario ids enclosing a called subscenario (#450); the chain
// expandCalls checks adds the document's own id when it is a subscenario, so
// one validated on its own starts a chain. Returns `{ kind, [kind],
// sha256, warnings, hint }` or `{ failure }`: `[kind]` is the EXPANDED
// document (the same object as `doc` when it has no call), the one every
// finding's ids and paths refer to; `sha256` is combinedSha256's: the
// authored file's hash when the document reaches no subscenario, else one
// that also covers every subscenario it reaches; hint is null when there are
// no warnings.
function checkDoc(spec, validator, doc, sha256, file, opts, read) {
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

  const expansion = expandCalls(doc, { read, chain: spec.chainOf(doc, opts) });
  if (expansion.failure) return { failure: expansion.failure };
  const { expanded } = expansion;

  const warnings = spec.findWarnings(expanded);
  const loaded = {
    kind: spec.kind, [spec.kind]: expanded, sha256: combinedSha256(sha256, expanded), warnings, hint: null,
  };
  if (warnings.length === 0) return loaded;
  const { blocking, hint } = spec.summarize(warnings);
  if (spec.failsOnBlocking(opts) && blocking.length > 0) {
    return invalidInput(spec.blockingMessage, hint, { valid: false, errors: [], warnings });
  }
  return { ...loaded, hint };
}

// The one load: read `file` (readJsonFile, with `opts.projectRoot` and
// `opts.onAbsent`), let `pick(doc)` choose `{ spec, validator }`, then
// checkDoc. A call's subscenario is read by readSubscenario with
// `opts.validators.subscenario`, inside the same `projectRoot`, with the
// chain of subscenarios enclosing it.
function loadFile(file, opts, pick) {
  const read = readJsonFile(file, { projectRoot: opts.projectRoot, onAbsent: opts.onAbsent });
  if (read.failure) return read;
  const { spec, validator } = pick(read.doc);
  const readById = (id, chain) => readSubscenario(opts.validators.subscenario, opts.projectRoot, id, chain);
  return checkDoc(spec, validator, read.doc, read.sha256, file, opts, readById);
}

// Read, parse, schema-validate, expand and replay-check a scenario file.
// Returns `{ kind: 'scenario', scenario, sha256, warnings, hint }` (hint null
// when there are no warnings) or `{ failure: { envelope, exitKind } }`.
// `scenario` is the expanded document (checkDoc): the parsed file itself when
// it has no call, else a copy with each call's subscenario expanded into it;
// the warnings' ids and paths refer to it. Shared by `validate`
// (through loadValidatable), `glight run` (which refuses before any device
// work) and `result finalize --scenario`. `sha256` is the hex SHA-256 of the
// bytes read, combined with the hash of every subscenario the scenario
// reaches when it reaches any (combinedSha256, #451) — the one place a
// scenario is hashed, so the runner and finalize can never disagree on what
// "the same scenario" means (#275).
// `strict` fails on blocking replayability findings instead of warning.
// `validators` is `{ scenario, subscenario }`, as for loadValidatable: the
// subscenario validator checks each subscenario a call reaches (#446).
//
// `projectRoot` (required) bounds the read (#363): the file is read through
// safe-fs's readUserFile, so a scenario inside the checkout reached through a
// committed link (a linked leaf, `flows -> /outside`) is refused environment,
// the message naming the path and never what it points at, while a file
// outside the project is the user's own and is read as named. An explicit
// null means there is no checkout (validate without a workspace): every file
// is then outside it, and a call to a subscenario cannot be resolved. Leaving
// it out is a bug: readUserFile's TypeError propagates.
function loadScenario(validators, file, opts = {}) {
  return loadFile(file, { projectRoot: opts.projectRoot, strict: opts.strict, validators }, () => ({
    spec: KINDS.scenario, validator: validators.scenario,
  }));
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
// `{ kind: 'subscenario', subscenario, sha256, warnings, hint }` or
// `{ failure }`, `subscenario` the expanded document as for loadScenario.
// `onAbsent` as for readJsonFile. `chain` is the subscenario ids enclosing
// this one when a call reads it (#450); left out, it starts a chain.
function loadSubscenario(validator, file, { projectRoot, onAbsent, chain } = {}) {
  return loadFile(file, { projectRoot, onAbsent, chain, validators: { subscenario: validator } }, () => ({
    spec: KINDS.subscenario, validator,
  }));
}

// Read a subscenario by id from the workspace's `subscenarios/` directory
// (#445): the id is refused before any filesystem access unless
// subscenario-store's idRefusal allows it, then loadSubscenario reads
// `subscenarioPath(projectRoot, id)` through the same link-refusing reader
// as a scenario (a linked file or directory inside the checkout is refused
// environment). A null `projectRoot` (validate with no workspace) has no
// `subscenarios/` to read from, so it is refused too.
//
// `chain` is the subscenario ids enclosing the call (expand.js), passed on to
// loadSubscenario so the subscenario's own calls are checked against it.
//
// Returns loadSubscenario's result plus `file`, the path read (null when the
// id or the missing workspace was refused first), on success and failure
// alike, so a caller can name the file.
function readSubscenario(validator, projectRoot, id, chain) {
  const refusal = idRefusal(id);
  if (refusal) {
    return {
      ...invalidInput(
        `invalid subscenario id ${JSON.stringify(id === undefined ? null : id)}: ${refusal}`,
        'A subscenario id is snake_case (lowercase letters, digits and underscores, starting with a letter).'
      ),
      file: null,
    };
  }
  if (projectRoot === null) {
    return {
      ...invalidInput(
        `no workspace: cannot resolve subscenario "${id}"`,
        `Run glight validate inside a workspace (a directory with .mobile-automator/config.json) that holds ${SUBSCENARIOS_DIRNAME}/${id}.json.`
      ),
      file: null,
    };
  }
  const file = subscenarioPath(projectRoot, id);
  const loaded = loadSubscenario(validator, file, {
    projectRoot,
    chain,
    onAbsent: () => invalidInput(
      `no subscenario "${id}": ${file} does not exist`,
      `Create ${SUBSCENARIOS_DIRNAME}/${id}.json in the workspace, or check the id.`
    ).failure,
  });
  return { ...loaded, file };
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
// `{ failure }`; the document is the expanded one, as for loadScenario, and
// the warnings' ids and paths refer to it.
function loadValidatable(validators, file, opts = {}) {
  return loadFile(file, { projectRoot: opts.projectRoot, strict: opts.strict, validators }, (doc) => {
    const spec = isSubscenarioDoc(doc) ? KINDS.subscenario : KINDS.scenario;
    return { spec, validator: validators[spec.kind] };
  });
}

module.exports = { loadScenario, loadSubscenario, loadValidatable, readSubscenario };
