'use strict';

// Structural guard: the scenario schema may only ever GROW. Scenario files are
// user-authored input that lives in their repos, so a dropped node, a removed
// enum value, a narrowed type, a new `required` field or a newly closed object
// would reject files that validate today.
//
// The walker and its checks are tests/lint/schema-additive-walker.js, shared
// with the result and config guards. Before #372 this file ran its own
// enum-only walk.

const fs = require('fs');
const path = require('path');
const { walk, additiveViolations } = require('./schema-additive-walker');

const fixture = (name) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', name), 'utf8'));

const cur = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'schemas', 'scenario_schema.json'), 'utf8')
);

// Three baselines (#372): v2.0, so 2.0-era scenarios keep validating, v2.1,
// the schema 1.0 freezes, so everything added since v2.0 is frozen too, and
// v2.2 (#446), which adds the run_scenario step and its subscenario field.
//
// Scenario files are INPUT: dropping a requirement only accepts more, so a
// `required` list may shrink but never grow.
const OPTIONS = { allowRequiredShrink: true };

describe.each([
  ['v2.0', 'scenario_schema_v2.0.json', '2.0'],
  ['v2.1', 'scenario_schema_v2.1.json', '2.1'],
  ['v2.2', 'scenario_schema_v2.2.json', '2.2'],
])('Schema additive over %s', (_label, file, version) => {
  const baseline = fixture(file);
  const nodes = [...walk(baseline, cur)];
  const violations = additiveViolations(baseline, cur, OPTIONS);

  it('finds the action, precondition and assertion enums (the guard is not vacuous)', () => {
    const enumPointers = nodes.filter((n) => Array.isArray(n.base.enum) && n.base.enum.length).map((n) => n.pointer);
    for (const at of [
      '/definitions/step/properties/action',
      '/properties/preconditions/properties/device_actions/items/properties/action',
      '/definitions/assertion/properties/type',
    ]) {
      expect(enumPointers).toContain(at);
    }
  });

  it.each(Object.keys(violations))('no %s', (check) => {
    expect(violations[check]).toEqual([]);
  });

  // Read at its exact pointer: a scenario file declares its version at the root.
  it(`current schema still accepts $schema_version "${version}"`, () => {
    expect(cur.properties.$schema_version.enum).toContain(version);
  });
});
