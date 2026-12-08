'use strict';

// Build-time guard over the Notesnook case study's scenarios (#374, gate #267).
//
// The case study measures `glight run` on an app we do not control, and its
// numbers are published. A scenario that quietly stops replaying unattended,
// drives a different app, or leans on an OS element id would skew them, and
// would only show as a wrong table. Each rule below makes one of those a build
// failure:
//
//   1. at least one scenario exists, so the per-file rules are not vacuous;
//   2. every scenario passes `glight validate --strict`, through the same
//      loader (`src/scenario/load.js`) the CLI and `glight run` use;
//   3. every scenario is schema 2.1 and platform-agnostic, and uses only
//      mechanical assertion types, so `glight run` never ends `incomplete`;
//   4. no scenario names an OS element id anywhere in its text;
//   5. every scenario launches APP_PACKAGE, read from app.env (the one source
//      the workflow, fetch-apk.sh and the README share);
//   6. the README's Scenarios table has one row per scenario file and names
//      no file that does not exist.
//
// The helpers are shared with the other scenario guards: the OS-id scan and
// the mechanical-type check from ./scenario-targets, the app.env parser from
// ./case-study-app, the table reader from ./markdown.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, repoFiles } = require('./docs-corpus');
const { osIdLines, nonMechanicalAssertions } = require('./scenario-targets');
const { CASE_APP_DIR, appEnv } = require('./case-study-app');
const { requireSection, codeKeyedRows } = require('./markdown');
const { createValidators } = require('../../src/scenario/validator');
const { loadScenario } = require('../../src/scenario/load');

const SCENARIOS = `${CASE_APP_DIR}/scenarios/`;
const README = `${CASE_APP_DIR}/README.md`;

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

const scenarioFiles = repoFiles(SCENARIOS).filter(
  (f) => f.endsWith('.json') && !f.slice(SCENARIOS.length).includes('/'),
);

describe('case-study scenarios — present', () => {
  test(`${SCENARIOS} holds at least one scenario (the rules below are not vacuous)`, () => {
    expect(scenarioFiles.length).toBeGreaterThan(0);
  });

  test('app.env names the package the scenarios launch', () => {
    expect(appEnv().APP_PACKAGE).toMatch(/^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/);
  });
});

const validators = createValidators();

for (const file of scenarioFiles) describe(file, () => {
  const raw = read(file);
  const scenario = JSON.parse(raw);

  test('passes glight validate --strict', () => {
    const { failure } = loadScenario(validators, path.join(REPO_ROOT, file), { projectRoot: REPO_ROOT, strict: true });
    expect(failure && failure.envelope).toBeUndefined();
  });

  test('is schema 2.1 and platform-agnostic', () => {
    expect({ $schema_version: scenario.$schema_version, mode: scenario.mode }).toEqual({
      $schema_version: '2.1',
      mode: 'platform-agnostic',
    });
  });

  test('uses only mechanical assertion types (glight run never ends incomplete)', () => {
    expect(nonMechanicalAssertions(scenario)).toEqual([]);
  });

  test('names no OS element id', () => {
    expect(osIdLines(file, raw)).toEqual([]);
  });

  test("launches app.env's APP_PACKAGE", () => {
    expect(scenario.app_package).toBe(appEnv().APP_PACKAGE);
  });
});

describe('case-study README — the Scenarios table', () => {
  const files = scenarioFiles.map((f) => f.slice(SCENARIOS.length));
  const rows = codeKeyedRows(requireSection(read(README), '## Scenarios', README));

  test('every scenario file has exactly one row, and every row names a file that exists', () => {
    expect({
      missingRows: files.filter((f) => !rows.includes(f)),
      rowsWithoutFile: rows.filter((r) => !files.includes(r)),
      duplicateRows: rows.filter((r, i) => rows.indexOf(r) !== i),
    }).toEqual({ missingRows: [], rowsWithoutFile: [], duplicateRows: [] });
  });
});
