'use strict';

const fs = require('fs');
const path = require('path');

const { formatError } = require('../schemas/format-error');
const { createCliAjv } = require('../schemas/cli-ajv');

// Path to the canonical scenario schema, bundled inside the package.
// src/scenario/validator.js -> ../schemas/scenario_schema.json
const DEFAULT_SCHEMA_PATH = path.resolve(__dirname, '../schemas/scenario_schema.json');
// The subscenario schema (#445) takes its steps, assertions and variable
// types from the scenario schema by $ref, so it compiles with that schema
// registered under its file name.
const SUBSCENARIO_SCHEMA_PATH = path.resolve(__dirname, '../schemas/subscenario_schema.json');

const readSchema = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

class ScenarioValidator {
  // `refs`: schema files the compiled one $refs, each registered under its
  // base name (`scenario_schema.json#/definitions/step`).
  //
  // Construction only records the paths: the schema is read and compiled on
  // the first validate() call and reused after, so building a validator a
  // verb never uses costs nothing. A missing, unparseable or uncompilable
  // schema therefore throws from that first validate(), not from here.
  constructor({ schemaPath = DEFAULT_SCHEMA_PATH, refs = [] } = {}) {
    this._schemaPath = schemaPath;
    this._refs = refs;
    this._validateFn = null;
  }

  _compiled() {
    if (!this._validateFn) {
      const ajv = createCliAjv();
      for (const ref of this._refs) ajv.addSchema(readSchema(ref), path.basename(ref));
      this._validateFn = ajv.compile(readSchema(this._schemaPath));
    }
    return this._validateFn;
  }

  validate(scenarioObject) {
    const validateFn = this._compiled();
    const valid = validateFn(scenarioObject);
    if (valid) {
      return { valid: true, errors: [] };
    }
    const errors = (validateFn.errors || []).map(formatError);
    return { valid: false, errors };
  }
}

// The same class over the subscenario schema, the scenario schema registered
// for its $refs.
function createSubscenarioValidator() {
  return new ScenarioValidator({ schemaPath: SUBSCENARIO_SCHEMA_PATH, refs: [DEFAULT_SCHEMA_PATH] });
}

// Both validators a scenario load takes (#446): `{ scenario, subscenario }`,
// the pair loadScenario and loadValidatable read. Each still compiles on its
// first validate(), so an unused one costs nothing.
function createValidators() {
  return { scenario: new ScenarioValidator(), subscenario: createSubscenarioValidator() };
}

module.exports = {
  ScenarioValidator, createSubscenarioValidator, createValidators, DEFAULT_SCHEMA_PATH, SUBSCENARIO_SCHEMA_PATH,
};
