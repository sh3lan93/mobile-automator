'use strict';

// Structural guard: the config schema may only ever GROW (#372).
//
// config.json is committed in users' repos and edited by hand, by
// `glight config set` and by agents. Dropping a key, narrowing its type,
// removing an enum value (a `mode` or `engine`), adding a `required` key, or
// closing an object that accepts unknown keys would reject a config that loads
// today. The root is `additionalProperties: true` on purpose, so agents can
// persist keys the schema does not anticipate; flipping it to false is the
// "closed objects" check below.
//
// config-schema.test.js is a different guard: it checks that the schema, the
// placeholders, the scaffold and the setup guide agree with EACH OTHER, not
// that the schema still accepts what it accepted at 1.0.
//
// Baseline: tests/fixtures/config_schema_v1.json, a byte copy of the schema
// 1.0 freezes. The walker is tests/lint/schema-additive-walker.js, shared with
// the scenario and result guards.

const fs = require('fs');
const path = require('path');
const { walk, additiveViolations } = require('./schema-additive-walker');

const BASELINE = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'config_schema_v1.json'), 'utf8')
);
const CURRENT = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'schemas', 'config_schema.json'), 'utf8')
);

// config.json is INPUT: dropping a requirement only accepts more.
const violations = additiveViolations(BASELINE, CURRENT, { allowRequiredShrink: true });

describe('config schema is additive over v1', () => {
  it('has a non-trivial baseline to compare against', () => {
    expect(BASELINE.additionalProperties).toBe(true);
    expect(Object.keys(BASELINE.properties).length).toBeGreaterThan(10);
    expect([...walk(BASELINE, CURRENT)].length).toBeGreaterThan(20);
  });

  it.each(Object.keys(violations))('no %s', (check) => {
    expect(violations[check]).toEqual([]);
  });
});
