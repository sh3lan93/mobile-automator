'use strict';

// Where subscenarios live (#445): the workspace's `subscenarios/` directory,
// one `<subscenario_id>.json` per id. The pure half of reading one by id: the
// id check and the path. The read itself, readSubscenario, lives in load.js
// beside the loader it calls (this module would otherwise require load.js
// while load.js requires it: a cycle).
//
// An id is refused before any filesystem access unless it is one path
// segment (pathSegmentRefusal) in the scenario id's snake_case form, so it
// can never name a file outside the directory. The directory is optional: a
// workspace without it simply has no subscenarios.

const path = require('path');

const { workspaceDir } = require('../workspace/layout');
const { pathSegmentRefusal } = require('../util/path-segment');
const scenarioSchema = require('../schemas/scenario_schema.json');

const SUBSCENARIOS_DIRNAME = 'subscenarios';

// The subscenario schema takes its id form from the scenario schema's
// scenario_id; so does this check.
const ID_PATTERN = new RegExp(scenarioSchema.properties.scenario_id.pattern);

function subscenariosDir(projectRoot) {
  return path.join(workspaceDir(projectRoot), SUBSCENARIOS_DIRNAME);
}

function subscenarioPath(projectRoot, id) {
  return path.join(subscenariosDir(projectRoot), `${id}.json`);
}

// Why `id` cannot name a subscenario, or null when it can.
function idRefusal(id) {
  if (typeof id !== 'string') return 'not a string';
  const segment = pathSegmentRefusal(id);
  if (segment) return segment;
  if (!ID_PATTERN.test(id)) return `does not match ${ID_PATTERN.source}`;
  return null;
}

module.exports = { subscenariosDir, subscenarioPath, idRefusal, SUBSCENARIOS_DIRNAME };
