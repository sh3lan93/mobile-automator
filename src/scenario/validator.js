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
  constructor({ schemaPath = DEFAULT_SCHEMA_PATH, refs = [] } = {}) {
    const schema = readSchema(schemaPath);
    const ajv = createCliAjv();
    for (const ref of refs) ajv.addSchema(readSchema(ref), path.basename(ref));
    this._validateFn = ajv.compile(schema);
  }

  validate(scenarioObject) {
    const valid = this._validateFn(scenarioObject);
    if (valid) {
      return { valid: true, errors: [] };
    }
    const errors = (this._validateFn.errors || []).map(formatError);
    return { valid: false, errors };
  }
}

// The same class over the subscenario schema, the scenario schema registered
// for its $refs.
function createSubscenarioValidator() {
  return new ScenarioValidator({ schemaPath: SUBSCENARIO_SCHEMA_PATH, refs: [DEFAULT_SCHEMA_PATH] });
}

module.exports = { ScenarioValidator, createSubscenarioValidator, DEFAULT_SCHEMA_PATH, SUBSCENARIO_SCHEMA_PATH };
