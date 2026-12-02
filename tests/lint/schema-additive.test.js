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

// Scenario files are INPUT: dropping a requirement only accepts more, so a
// `required` list may shrink but never grow.
const OPTIONS = { allowRequiredShrink: true };

describe('Schema additive over v2.0', () => {
  const v2 = fixture('scenario_schema_v2.0.json');
  const nodes = [...walk(v2, cur)];
  const violations = additiveViolations(v2, cur, OPTIONS);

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

  it('current schema preserves "2.0" in $schema_version enum', () => {
    // Walk the schema to find the $schema_version property's enum.
    function findEnum(node) {
      if (node && typeof node === 'object') {
        if (node.properties && node.properties.$schema_version && Array.isArray(node.properties.$schema_version.enum)) {
          return node.properties.$schema_version.enum;
        }
        for (const v of Object.values(node)) {
          const found = findEnum(v);
          if (found) return found;
        }
      }
      return null;
    }
    const enumValues = findEnum(cur);
    expect(enumValues).toContain('2.0');
  });
});
