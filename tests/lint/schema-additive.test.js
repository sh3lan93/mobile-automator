// tests/lint/schema-additive.test.js
const fs = require('fs');
const path = require('path');

describe('Schema additive over v2.0', () => {
  const fixturePath = path.resolve(
    __dirname, '..', 'fixtures', 'scenario_schema_v2.0.json'
  );
  const currentPath = path.resolve(
    __dirname, '..', '..',
    'src', 'schemas', 'scenario_schema.json'
  );
  const v2 = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const cur = JSON.parse(fs.readFileSync(currentPath, 'utf8'));

  function collectEnums(node, at = '$', found = {}) {
    if (node && typeof node === 'object') {
      if (Array.isArray(node.enum)) found[at] = node.enum;
      for (const [k, v] of Object.entries(node)) collectEnums(v, `${at}.${k}`, found);
    }
    return found;
  }

  const v2Enums = collectEnums(v2);
  const curEnums = collectEnums(cur);

  it('finds the action, precondition and assertion enums (the guard is not vacuous)', () => {
    for (const at of [
      '$.definitions.step.properties.action',
      '$.properties.preconditions.properties.device_actions.items.properties.action',
      '$.definitions.assertion.properties.type',
    ]) {
      expect(Object.keys(v2Enums)).toContain(at);
      expect(v2Enums[at].length).toBeGreaterThan(0);
    }
  });

  it.each(Object.keys(v2Enums))('every v2.0 enum value at %s is preserved', (at) => {
    const kept = curEnums[at] || [];
    expect(v2Enums[at].filter((v) => !kept.includes(v))).toEqual([]);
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
