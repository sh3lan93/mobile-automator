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

// Whether a parsed file declares itself a subscenario: an object with its own
// `subscenario_id` and no `scenario_id`. `validate` dispatches on it
// (load.js), and the reference checks treat a subscenario's own top level as
// a subscenario scope (references.js, #448). A file
// with a `scenario_id` stays a scenario whatever else it carries (the
// scenario schema accepts unknown root keys), so every file that validated
// as a scenario before subscenarios existed still does, with the same
// envelope; only a file the scenario schema refused for want of a
// `scenario_id` can read as a subscenario.
function isSubscenarioDoc(doc) {
  return doc !== null && typeof doc === 'object' && !Array.isArray(doc)
    && Object.hasOwn(doc, 'subscenario_id') && !Object.hasOwn(doc, 'scenario_id');
}

module.exports = { subscenarioPath, idRefusal, isSubscenarioDoc, SUBSCENARIOS_DIRNAME };
