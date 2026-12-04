'use strict';

// Structural guard: the JUnit report must not silently drop what the result
// file records (#436). The renderer (src/result/junit.js) left out durations,
// retries, crashes, observations and the screenshot evidence for months, and
// nothing failed, because nothing compared it with the result schema.
//
// Every property the result schema declares at the nodes in NODES is either
// rendered or listed in NOT_RENDERED with a reason. "Rendered" is not
// declared anywhere: it is proven, by changing that one field of the rich
// fixture to a different value and requiring the XML to change. So a new
// schema field fails here until the renderer shows it or NOT_RENDERED says why
// it does not, and a NOT_RENDERED entry fails once the renderer does show it.

const schema = require('../../src/schemas/result_schema.json');
const { toJUnit } = require('../../src/result/junit');
const RICH = require('../unit/result/fixtures/rich.json');

// Where the result schema declares fields, and the fixture entries that carry
// them. `schema` is read from a schema passed in, so the guard can be run
// against an edited copy (see "guards the guard").
const NODES = {
  root: { schema: (s) => s, entries: (r) => [r] },
  metadata: { schema: (s) => s.properties.metadata, entries: (r) => [r.metadata] },
  step: { schema: (s) => s.properties.steps_executed.items, entries: (r) => r.steps_executed },
  assertion: { schema: (s) => s.properties.assertion_results.items, entries: (r) => r.assertion_results },
  observation: { schema: (s) => s.properties.observations.items, entries: (r) => r.observations },
  crash: { schema: (s) => s.properties.crashes.items, entries: (r) => r.crashes },
  executor: { schema: (s) => s.properties.executor, entries: (r) => [r.executor] },
};

// Fields the report deliberately leaves out, each with why. The one copy:
// src/result/junit.js declares nothing, its output is what is checked.
const NOT_RENDERED = {
  root: {
    schema_version: 'the result file format, not a fact about the run',
    total_assertions: 'implied by the assertion testcases the suite holds',
    passed_assertions: 'implied by the assertion testcases without a failure or skipped child',
    failed_assertions: 'implied by the suite failures count and the assertion testcases',
    captured_variables: 'run data, not an outcome; values can be credentials or tokens a CI report must not publish',
    measurements: 'how the duration was measured; the measured duration itself is the suite time',
    summary: 'restates the counts; used only as the body of the synthetic run status failure, when nothing failing was recorded',
  },
  metadata: {},
  step: {
    condition_evaluated: 'why a conditional step ran or not; the skipped testcase already says it did not run',
    sub_steps_executed: 'top-level steps only (#436 decision 1); a failed sub-step fails its parent, which is rendered',
  },
  assertion: {
    mechanical: 'provenance of the verdict, not the verdict; read it from the result file',
    judge: 'provenance of the verdict, not the verdict; read it from the result file',
  },
  observation: {},
  crash: {},
  executor: {
    kind: 'provenance; the report shows outcomes and the scenario file',
    mauto_version: 'provenance; the report shows outcomes and the scenario file',
    engine: 'provenance; the report shows outcomes and the scenario file',
    platform: 'provenance; device_model and api_level are already suite properties',
    device_id: 'provenance; device_model and api_level are already suite properties',
    scenario_sha256: 'provenance; scenario_path is rendered as the file attribute',
    mode: 'provenance; the report shows outcomes and the scenario file',
  },
};

const clone = (value) => JSON.parse(JSON.stringify(value));
const BASE_XML = toJUnit([RICH]).xml;

// A value of the field's declared type that differs from the current one.
function sentinel(fieldSchema, current, field) {
  if (fieldSchema.enum) return fieldSchema.enum.find((v) => v !== current);
  const type = [].concat(fieldSchema.type).find((t) => t !== 'null');
  switch (type) {
    case 'string': return `sentinel-${field}`;
    case 'boolean': return current !== true;
    case 'integer': return (Number.isInteger(current) ? current : 0) + 7;
    case 'number': return current === 0.25 ? 0.75 : 0.25;
    // A list of strings gets a new member; a list of entries is emptied.
    case 'array': return fieldSchema.items && fieldSchema.items.type === 'string' ? ['sentinel'] : [];
    case 'object': return {};
    default: throw new Error(`junit-coverage: no sentinel for ${field} (type ${JSON.stringify(fieldSchema.type)})`);
  }
}

// Whether changing `field` in any one fixture entry of `node` changes the XML.
function isRendered(resultSchema, node, field) {
  const fieldSchema = NODES[node].schema(resultSchema).properties[field];
  return NODES[node].entries(RICH).some((_entry, index) => {
    const mutated = clone(RICH);
    const target = NODES[node].entries(mutated)[index];
    target[field] = sentinel(fieldSchema, target[field], field);
    return toJUnit([mutated]).xml !== BASE_XML;
  });
}

const fieldsOf = (resultSchema, node) => Object.keys(NODES[node].schema(resultSchema).properties);

// Every `node.field` of the schema that is neither rendered nor allowlisted.
function unaccounted(resultSchema) {
  return Object.keys(NODES).flatMap((node) =>
    fieldsOf(resultSchema, node)
      .filter((field) => !Object.hasOwn(NOT_RENDERED[node], field) && !isRendered(resultSchema, node, field))
      .map((field) => `${node}.${field}`)
  );
}

describe('JUnit coverage — result schema ↔ renderer (#436)', () => {
  test('every result-schema field is rendered in the JUnit report or listed in NOT_RENDERED', () => {
    expect(unaccounted(schema)).toEqual([]);
  });

  test('NODES and NOT_RENDERED name the same nodes', () => {
    expect(Object.keys(NOT_RENDERED).sort()).toEqual(Object.keys(NODES).sort());
  });

  const allowlisted = Object.entries(NOT_RENDERED).flatMap(([node, fields]) =>
    Object.entries(fields).map(([field, reason]) => [`${node}.${field}`, node, field, reason])
  );

  describe.each(allowlisted)('NOT_RENDERED %s', (_label, node, field, reason) => {
    test('names a field the schema declares, with a reason', () => {
      expect(fieldsOf(schema, node)).toContain(field);
      expect(typeof reason).toBe('string');
      expect(reason.trim().length).toBeGreaterThan(0);
    });

    // An entry for a field the report does show is a stale excuse: remove it.
    test('is really not rendered', () => {
      expect(isRendered(schema, node, field)).toBe(false);
    });
  });

  describe('guards the guard', () => {
    test.each(Object.keys(NODES))('the rich fixture has a %s entry to mutate, and the schema declares fields there', (node) => {
      expect(NODES[node].entries(RICH).length).toBeGreaterThan(0);
      for (const entry of NODES[node].entries(RICH)) expect(entry).toEqual(expect.any(Object));
      expect(fieldsOf(schema, node).length).toBeGreaterThan(0);
    });

    // The failure this guard exists for, produced on a copy of the schema: a
    // field added at each node, which the renderer cannot know.
    test.each(Object.keys(NODES))('a field added to the schema at %s, in neither list, is reported', (node) => {
      const edited = clone(schema);
      NODES[node].schema(edited).properties.zz_new_field = { type: ['string', 'null'] };
      expect(unaccounted(edited)).toEqual([`${node}.zz_new_field`]);
    });

    test('a field counts as rendered only when its own value reaches the XML', () => {
      expect(isRendered(schema, 'step', 'step_duration_ms')).toBe(true);
      expect(isRendered(schema, 'crash', 'excerpt')).toBe(true);
      expect(isRendered(schema, 'root', 'tags')).toBe(true);
      expect(isRendered(schema, 'root', 'captured_variables')).toBe(false);
    });
  });
});
