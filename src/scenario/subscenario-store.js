'use strict';

// Where subscenarios live and how one is read by id (#445): the workspace's
// `subscenarios/` directory, one `<subscenario_id>.json` per id. A thin
// layer over loadSubscenario, so the resolver that expands a call (S2, #446)
// can take readSubscenario as its by-id reader.
//
// An id is refused before any filesystem access unless it is one path
// segment (pathSegmentRefusal) in the scenario id's snake_case form, so it
// can never name a file outside the directory. The read goes through
// readUserFile like a scenario's, so a linked file or a linked directory
// inside the checkout is refused environment. The directory is optional: a
// workspace without it simply has no subscenarios, and reading one reports
// not-found without creating anything.

const path = require('path');

const { fail } = require('../output/envelope');
const { workspaceDir } = require('../workspace/layout');
const { pathSegmentRefusal } = require('../util/path-segment');
const scenarioSchema = require('../schemas/scenario_schema.json');
const { loadSubscenario } = require('./load');

const SUBSCENARIOS_DIRNAME = 'subscenarios';

// The subscenario schema takes its id form from the scenario schema's
// scenario_id; so does this check.
const ID_PATTERN = new RegExp(scenarioSchema.properties.scenario_id.pattern);

const invalid = (message, hint) => ({
  failure: { envelope: fail('invalid_input', message, hint), exitKind: 'invalid_input' },
});

function subscenarioPath(projectRoot, id) {
  return path.join(workspaceDir(projectRoot), SUBSCENARIOS_DIRNAME, `${id}.json`);
}

// Why `id` cannot name a subscenario, or null when it can.
function idRefusal(id) {
  if (typeof id !== 'string') return 'not a string';
  const segment = pathSegmentRefusal(id);
  if (segment) return segment;
  if (!ID_PATTERN.test(id)) return `does not match ${ID_PATTERN.source}`;
  return null;
}

// `{ subscenario, sha256, warnings, hint }` or `{ failure }`, as
// loadSubscenario returns.
function readSubscenario(validator, projectRoot, id) {
  const refusal = idRefusal(id);
  if (refusal) {
    return invalid(
      `invalid subscenario id ${JSON.stringify(id === undefined ? null : id)}: ${refusal}`,
      'A subscenario id is snake_case (lowercase letters, digits and underscores, starting with a letter).'
    );
  }
  const file = subscenarioPath(projectRoot, id);
  return loadSubscenario(validator, file, {
    projectRoot,
    onAbsent: () => invalid(
      `no subscenario "${id}": ${file} does not exist`,
      `Create ${SUBSCENARIOS_DIRNAME}/${id}.json in the workspace, or check the id.`
    ).failure,
  });
}

module.exports = { subscenarioPath, readSubscenario, SUBSCENARIOS_DIRNAME };
