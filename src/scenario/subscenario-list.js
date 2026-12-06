'use strict';

// `glight subscenario list` (#453): what the workspace's `subscenarios/`
// directory holds, read-only, so an agent writing a scenario can see what it
// may call and how.
//
// The directory is walked through safe-fs's safeDir, as every workspace read
// is: a linked `subscenarios/` (or a linked component above it) is refused
// environment, the message naming the path and never what it points at. A
// missing directory is an empty list. Each top-level `*.json` file
// (jsonFileNames) is read by id, the file name minus `.json`, through
// readSubscenario, the one subscenario reader, so the list says valid exactly
// when a call to that id would load. A file it refuses (bad JSON, a schema
// failure, a name that is not its subscenario_id or not an id at all,
// blocking findings, a linked leaf) is listed as invalid with the refusal's
// message and hint; one bad file never fails the list.

const { safeDir } = require('../workspace/safe-fs');
const { isTypedRefusal } = require('../output/typed-refusal');
const { typedFail } = require('../output/typed-fail');
const { jsonFileNames } = require('../util/json-file-names');
const { readSubscenario } = require('./load');
const { subscenariosDir, subscenarioPath } = require('./subscenario-store');

const JSON_EXT = '.json';

// What a caller needs from a declaration: an input's type and default (when
// it has one), an output's type.
const mapDeclared = (declared, pick) =>
  Object.fromEntries(Object.entries(declared || {}).map(([name, d]) => [name, pick(d)]));
const inputSummary = (d) => (Object.hasOwn(d, 'default') ? { type: d.type, default: d.default } : { type: d.type });
const outputSummary = (d) => ({ type: d.type });

function entryFor(validator, projectRoot, name) {
  const id = name.slice(0, -JSON_EXT.length);
  const file = subscenarioPath(projectRoot, id);
  const read = readSubscenario(validator, projectRoot, id);
  if (read.failure) {
    const { error, hint } = read.failure.envelope;
    return { id, file, valid: false, error: { message: error.message, hint } };
  }
  const sub = read.subscenario;
  return {
    id,
    file,
    valid: true,
    ...(typeof sub.description === 'string' ? { description: sub.description } : {}),
    inputs: mapDeclared(sub.inputs, inputSummary),
    outputs: mapDeclared(sub.outputs, outputSummary),
  };
}

// Returns `{ subscenarios: [entry] }`, sorted by file name, or
// `{ failure: { envelope, exitKind } }` when the directory itself is refused.
// An entry is `{ id, file, valid: true, description?, inputs, outputs }` or
// `{ id, file, valid: false, error: { message, hint } }`.
function listSubscenarios(validator, projectRoot) {
  const dir = subscenariosDir(projectRoot);
  let real;
  try {
    real = safeDir(projectRoot, dir, { missingOk: true });
  } catch (err) {
    if (isTypedRefusal(err)) return { failure: typedFail(err) };
    throw err;
  }
  if (real === null) return { subscenarios: [] };
  return { subscenarios: jsonFileNames(dir).map((name) => entryFor(validator, projectRoot, name)) };
}

module.exports = { listSubscenarios };
