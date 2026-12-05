'use strict';

// Structural guard: the result schema may only ever GROW.
//
// tests/lint/schema-additive.test.js does this for the SCENARIO schema. The
// result schema had no equivalent, and result-coverage.test.js is not one: it
// asks "can an agent fill this field?", not "did this change invalidate result
// files that are already on disk?".
//
// Result files are the tool's durable output. A user's CI keeps last month's
// runs and src/memory/store.js harvests them into run-history, so narrowing a
// type, dropping an enum value, or adding a `required` field retroactively
// breaks data nobody can regenerate.
//
// Two baselines, both checked (#372):
//  - tests/fixtures/result_schema_v2.0.json — a byte-copy of the schema as it
//    stood before slice 3 added anything, created FIRST for exactly that
//    reason. Kept so 2.0-era result files keep validating.
//  - tests/fixtures/result_schema_v1.json — the 1.0 baseline: the schema as
//    1.0 freezes it. Fields added since v2.0 are frozen from here on. Named
//    for the 1.0 freeze point, not a schema version: the result schema's own
//    schema_version stays "2.0". It may only grow: re-copied when
//    subscenarios graduated (#455), which froze executor.subscenarios.

const fs = require('fs');
const path = require('path');
const Ajv = require('ajv');
const { walk, narrowedTypes, additiveViolations } = require('./schema-additive-walker');

const fixture = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8'));
const BASELINES = [
  ['v2.0', fixture('result_schema_v2.0.json')],
  ['the 1.0 baseline', fixture('result_schema_v1.json')],
];
const CURRENT = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'schemas', 'result_schema.json'), 'utf8')
);

// The lockstep walker and every additivity check live in
// tests/lint/schema-additive-walker.js, shared with the scenario and config
// guards so the three cannot disagree on what "additive" means. This guard runs
// every check through additiveViolations(), the same as the other two, so a
// check added there reaches the result schema without an edit here.
//
// `required` is checked for EQUALITY, not containment, because the two
// directions break different readers and both are breaking. Growing it
// retroactively invalidates every result file already on disk; shrinking it
// lets a new file omit a field every consumer is entitled to assume is there.
// Hence `allowRequiredShrink: false`, where the scenario and config guards,
// whose files are input, pass true.
const OPTIONS = { allowRequiredShrink: false };

// Pins the properties-bag fix above with a fixture that is deliberately NOT
// the real schema, so this stays true regardless of what result_schema.json
// happens to contain. `walk()` without the bag skip is reproduced inline
// rather than imported, so the second test only fails if the production
// `walk()` regains the bug it demonstrates.
describe('walk() does not misread a field literally named "type" as this node\'s type keyword', () => {
  const withTypeField = {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['a', 'b'] },
      other: { type: 'string' },
    },
    required: ['type'],
  };

  function* walkWithoutBagSkip(base, cur, pointer = '') {
    if (base === null || typeof base !== 'object' || Array.isArray(base)) return;
    yield { pointer: pointer || '/', base, cur };
    for (const key of Object.keys(base)) {
      const child = base[key];
      if (child === null || typeof child !== 'object' || Array.isArray(child)) continue;
      yield* walkWithoutBagSkip(child, cur && typeof cur === 'object' ? cur[key] : undefined, `${pointer}/${key}`);
    }
  }

  it('the production walk() reports no narrowing for an unchanged schema with a "type" field', () => {
    const cur = JSON.parse(JSON.stringify(withTypeField));
    expect(narrowedTypes([...walk(withTypeField, cur)])).toEqual([]);
  });

  it('would report a false narrowing here if the properties-bag skip were ever removed', () => {
    const cur = JSON.parse(JSON.stringify(withTypeField));
    expect(narrowedTypes([...walkWithoutBagSkip(withTypeField, cur)])).not.toEqual([]);
  });
});

// Pins the combinator walk with a synthetic fixture, kept beside the
// properties-bag cases so the walker's own tests live in one place. Before the
// fix, walk() skipped every array-valued child, so each case below reported [].
describe('walk() descends into oneOf/anyOf/allOf branches positionally', () => {
  const withBranches = {
    type: 'array',
    items: {
      oneOf: [
        { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
        { type: 'object', required: ['x'], properties: { x: { type: 'number' } } },
      ],
    },
  };
  const copy = () => JSON.parse(JSON.stringify(withBranches));

  it('reports nothing for an unchanged schema', () => {
    const violations = additiveViolations(withBranches, copy(), OPTIONS);
    for (const list of Object.values(violations)) expect(list).toEqual([]);
  });

  it('reports a dropped branch as a dropped node', () => {
    const cur = copy();
    cur.items.oneOf.pop();
    expect(additiveViolations(withBranches, cur, OPTIONS)['dropped nodes']).toContain('/items/oneOf/1');
  });

  it('reports a type narrowed inside a branch', () => {
    const cur = copy();
    cur.items.oneOf[0].properties.name.type = 'integer';
    expect(additiveViolations(withBranches, cur, OPTIONS)['narrowed types']).toEqual([
      '/items/oneOf/0/properties/name/type: string',
    ]);
  });

  it('reports a new required key inside a branch', () => {
    const cur = copy();
    cur.items.oneOf[1].required.push('y');
    expect(additiveViolations(withBranches, cur, OPTIONS)['changed required lists']).toEqual([
      '/items/oneOf/1/required: ["x"] -> ["x","y"]',
    ]);
  });
});

describe.each(BASELINES)('result schema is additive over %s', (_label, BASELINE) => {
  const violations = additiveViolations(BASELINE, CURRENT, OPTIONS);

  it('has a non-trivial baseline to compare against', () => {
    // Guards the guard: an empty or truncated fixture would make every check
    // below vacuously pass.
    expect(Object.keys(BASELINE.properties).length).toBeGreaterThan(10);
    expect([...walk(BASELINE, CURRENT)].length).toBeGreaterThan(20);
  });

  it.each(Object.keys(violations))('no %s', (check) => {
    expect(violations[check]).toEqual([]);
  });
});

describe('result schema still accepts v2.0 documents', () => {
  it('still accepts schema_version "2.0"', () => {
    // const today, enum if a 2.1 ever lands — same shape the scenario guard
    // uses, so a future version bump extends this rather than rewriting it.
    const node = CURRENT.properties.schema_version;
    const accepted = node.const !== undefined ? [node.const] : node.enum || [];
    expect(accepted).toContain('2.0');
  });

  // The checks above are structural. This one is behavioural, and it is the
  // one that would actually have caught a subtle break: a schema can satisfy
  // every rule above and still reject a document, through a keyword none of
  // them models. A file that used to validate and now does not IS the failure.
  it('a v2.0-era result document still validates against the current schema', () => {
    // validateFormats:false — ajv 8 ships no format implementations, and this
    // guard is about structure, not about whether `date-time` parses.
    const ajv = new Ajv({ strict: false, validateFormats: false });
    const validate = ajv.compile(CURRENT);
    const legacy = {
      run_id: 'run_20260101_120000',
      schema_version: '2.0',
      scenario_id: 'login_smoke',
      metadata: {
        app_version: '1.0.0',
        device_model: 'Pixel 7',
        api_level: '34',
        environment: 'staging',
        timestamp: '2026-01-01T12:00:00.000Z',
      },
      status: 'passed',
      total_assertions: 1,
      passed_assertions: 1,
      failed_assertions: 0,
      duration_seconds: 42,
      captured_variables: {},
      steps_executed: [
        {
          step_id: 'tap_login',
          status: 'passed',
          screenshot: null,
          error_message: null,
          retried: false,
          retry_count: 0,
          observations: null,
        },
      ],
      assertion_results: [
        { assertion_id: 'a1', status: 'passed', expected: null, actual: null, message: 'ok' },
      ],
      observations: [],
      summary: 'passed: 1/1 assertion(s) passed across 1 step(s).',
    };
    validate(legacy);
    expect(validate.errors || []).toEqual([]);
  });
});
