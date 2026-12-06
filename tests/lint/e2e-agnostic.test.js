'use strict';

// Structural guard: the real-device E2E stays a test of the SHIPPED CLI, in
// platform-agnostic terms (#94).
//
// The harness it replaced drifted in exactly the ways this guards against. It
// matched elements by OS element id (`el.identifier === step.target`), so it
// exercised a selector glight's locked invariants forbid; it had its own
// mobile-mcp pin in sample-app/scripts/package.json, so it tested an engine
// users never get; and its matcher was its own, so a green run said nothing
// about how `glight assert` and `glight tap` resolve a target. Each rule below is
// one of those regressions, made a build failure:
//
//   1. no OS-id vocabulary anywhere in the harness source, the scenarios or
//      the subscenarios they call (sample-app/scenarios/subscenarios/, #455);
//   2. the harness runs each scenario through the shipped `glight run` verb
//      (#283) and never resolves a target itself — no findFirst, matches or
//      resolveTarget, no evaluator / action-catalog / fields require — and
//      defines no matcher of its own;
//   3. no scenario or subscenario names an element by a Semantics id from
//      the app source;
//   4. the harness has no package.json, so no private dependency pins;
//   5. every known failure is pinned to an issue, a reason, and exactly one
//      failure — the step it fails at, or the exact set of assertions that
//      fail with every step passing (#415) — since an entry that excuses
//      "failed somewhere" hid a launch crash behind #251 on a real device; an
//      entry scoped to `engines` names only engines the config schema
//      accepts, one scoped to `platforms` only android / ios, no two entries
//      of a scenario apply to one engine and platform, and every entry names
//      its `exit`: the condition that removes it (#373);
//   6. the golden gate is the scenario's `golden` tag — a `golden_` id prefix
//      was a convention nobody declared anywhere, so a renamed scenario
//      silently lost its golden: no missing-fixture failure, no comparison.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');
const { targetValues, osIdLines } = require('./scenario-targets');
const { jsonFileNames } = require('../../src/util/json-file-names');

const SCRIPTS = path.join(REPO_ROOT, 'sample-app', 'scripts');
const SCENARIOS = path.join(REPO_ROOT, 'sample-app', 'scenarios');
const APP_LIB = path.join(REPO_ROOT, 'sample-app', 'lib');
const KNOWN_FAILURES = path.join(SCENARIOS, 'golden', 'known-failures.json');
const configSchema = require('../../src/schemas/config_schema.json');
const { PLATFORMS, entryFor } = require('../../sample-app/scripts/lib/known-failures');

function walk(dir, keep) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, keep));
    else if (keep(full)) out.push(full);
  }
  return out;
}

const rel = (p) => path.relative(REPO_ROOT, p);
const read = (p) => fs.readFileSync(p, 'utf8');

const scriptFiles = walk(SCRIPTS, () => true);
// The scenarios the harness runs, listed as it lists them (jsonFileNames:
// top-level files only, so subscenarios/ is never one).
const scenarioFiles = jsonFileNames(SCENARIOS).map((f) => path.join(SCENARIOS, f));
const loadScenario = (p) => JSON.parse(read(p));
// The subscenarios the scenarios call (#455): what the harness copies into the
// workspace's subscenarios/, listed by the CLI's own lister. Their steps and
// assertions reach the device like a scenario's, so rules 1 and 3 cover them.
const SUBSCENARIOS = path.join(SCENARIOS, 'subscenarios');
const subscenarioFiles = jsonFileNames(SUBSCENARIOS).map((f) => path.join(SUBSCENARIOS, f));
const deviceFiles = [...scenarioFiles, ...subscenarioFiles];

// --- 1. No OS-id vocabulary ---------------------------------------------------

// OS_ID_TOKEN (tests/lint/scenario-targets.js, through osIdLines) is checked against comments too:
// a comment explaining "match on the id when the label is missing" is the
// first draft of the regression.

describe('E2E harness — no OS element ids', () => {
  test('the harness source exists (the rules below are not vacuous)', () => {
    expect(scriptFiles.map(rel)).toEqual(
      expect.arrayContaining(['sample-app/scripts/run-e2e.mjs', 'sample-app/scripts/lib/glight.js'])
    );
  });

  test('the retired executor and resolver copies are gone (#283)', () => {
    expect(fs.existsSync(path.join(SCRIPTS, 'lib', 'executor.js'))).toBe(false);
    expect(fs.existsSync(path.join(SCRIPTS, 'lib', 'resolve.js'))).toBe(false);
  });

  test('no file under sample-app/scripts names identifier / resource-id / resource_id', () => {
    const offenders = scriptFiles.flatMap((file) => osIdLines(rel(file), read(file)));
    expect(offenders).toEqual([]);
  });

  test('the subscenarios exist (the scenario rules below cover them, not vacuously)', () => {
    expect(subscenarioFiles.map(rel)).toEqual(
      expect.arrayContaining(['sample-app/scenarios/subscenarios/open_tab.json', 'sample-app/scenarios/subscenarios/visit_tab.json'])
    );
  });

  test('no scenario or subscenario file names identifier / resource-id / resource_id', () => {
    const offenders = deviceFiles.flatMap((file) => osIdLines(rel(file), read(file)));
    expect(offenders).toEqual([]);
  });
});

// --- 2. The shipped runner executes; the harness only calls it ----------------

describe('E2E harness — scenarios run through the shipped `glight run`', () => {
  const runnerSrc = read(path.join(SCRIPTS, 'run-e2e.mjs'));

  // The one `glight run` call, from `.run([ 'run',` to the end of its options.
  const RUN_CALL = /\.run\(\s*\[\s*'run'\s*,[\s\S]*?\}\s*\)/;

  test('run-e2e.mjs calls `glight run` through the shim', () => {
    expect(runnerSrc).toMatch(/\.run\(\s*\[\s*'run'\s*,/);
  });

  // That the call passes no opt-in gate variable is tests/lint/retired-gates
  // .test.js's rule, which scans the harness with everything else.
  test('the call accepts test_failed and incomplete', () => {
    const call = (runnerSrc.match(RUN_CALL) || [''])[0];
    const kinds = (call.match(/acceptKinds\s*:\s*\[([^\]]*)\]/) || ['', ''])[1];
    expect(kinds).toMatch(/'test_failed'/);
    expect(kinds).toMatch(/'incomplete'/);
  });

  // #278: the run-id format is the install's, shared with `glight run`.
  test('run-e2e.mjs loads src/run/run-id.js from the install under test', () => {
    expect(runnerSrc).toMatch(/require\(\s*path\.join\(\s*pkgDir\s*,\s*['"]src\/run\/run-id\.js['"]\s*\)\s*\)/);
  });

  test('no file under sample-app/scripts resolves targets or loads the matcher, catalog or field mapping', () => {
    const FORBIDDEN = [
      /\bfindFirst\b/,
      /\bmatches\(/,
      /\bresolveTarget\b/,
      /src\/assertion\/evaluator(\.js)?['"]/,
      /src\/device\/action-catalog(\.js)?['"]/,
      /src\/assertion\/fields(\.js)?['"]/,
    ];
    const offenders = [];
    for (const file of scriptFiles) {
      read(file).split('\n').forEach((line, i) => {
        if (FORBIDDEN.some((re) => re.test(line))) offenders.push(`${rel(file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  test('no file under sample-app/scripts defines its own matcher', () => {
    const OWN_MATCHER = [
      /\bfunction\s+(matches|findFirst)\b/,
      /\b(const|let|var)\s+(matches|findFirst)\s*=/,
      /\b(matches|findFirst)\s*:\s*(function|\(|[a-z_]+\s*=>)/,
      /toLowerCase\(\)\s*\.\s*includes\(/,
    ];
    const offenders = [];
    for (const file of scriptFiles) {
      read(file).split('\n').forEach((line, i) => {
        if (OWN_MATCHER.some((re) => re.test(line))) offenders.push(`${rel(file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

// --- 3. Scenarios never name a Semantics id -----------------------------------

// Every `identifier: '...'` literal in the app source (Semantics ids, which the
// engine surfaces as OS element ids). An interpolated id such as
// 'cart_item_$id' becomes a prefix.
function semanticsIds() {
  const exact = new Set();
  const prefixes = new Set();
  for (const file of walk(APP_LIB, (p) => p.endsWith('.dart'))) {
    for (const m of read(file).matchAll(/identifier:\s*'([^']+)'/g)) {
      const id = m[1];
      const dollar = id.indexOf('$');
      if (dollar === -1) exact.add(id);
      else if (dollar > 0) prefixes.add(id.slice(0, dollar));
    }
  }
  return { exact, prefixes };
}

describe('E2E scenarios — on-screen strings, not Semantics ids', () => {
  const ids = semanticsIds();

  test('the app source declares Semantics ids (the rule is not vacuous)', () => {
    expect(ids.exact.size).toBeGreaterThan(0);
  });

  test('no step target or assertion target/expected value equals a Semantics id', () => {
    const offenders = [];
    for (const file of deviceFiles) {
      for (const { where, value } of targetValues(loadScenario(file))) {
        const hit = ids.exact.has(value) || [...ids.prefixes].some((p) => value.startsWith(p));
        if (hit) offenders.push(`${rel(file)} ${where}: ${JSON.stringify(value)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// --- 4. No private dependency pins ---------------------------------------------

describe('E2E harness — no private dependencies', () => {
  test('sample-app/scripts/package.json does not exist (the harness runs the shipped glight, nothing else)', () => {
    expect(fs.existsSync(path.join(SCRIPTS, 'package.json'))).toBe(false);
  });
});

// --- 5. Known failures are pinned ----------------------------------------------

describe('E2E known failures — each pinned to an issue, a reason and an exact failure', () => {
  const known = JSON.parse(read(KNOWN_FAILURES));
  const byId = new Map(scenarioFiles.map((f) => [loadScenario(f).scenario_id, loadScenario(f)]));
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // A scenario's value is always a non-empty array of entry objects (#415);
  // the harness throws on anything else (lib/known-failures.js). A value of
  // another shape contributes no cases below and fails the shape test.
  const cases = Object.keys(known).flatMap((id) =>
    Array.isArray(known[id]) ? known[id].map((entry, i) => [`${id}[${i}]`, id, entry]) : []
  );

  test('every entry names a scenario that exists', () => {
    expect(Object.keys(known).filter((id) => !byId.has(id))).toEqual([]);
  });

  test.each(Object.keys(known))('%s is a non-empty array of entry objects', (id) => {
    const entries = known[id];
    expect(Array.isArray(entries)).toBe(true);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) expect(e !== null && typeof e === 'object' && !Array.isArray(e)).toBe(true);
  });

  test.each(cases)('%s has a numeric issue and a reason', (_label, _id, entry) => {
    expect(Number.isInteger(entry.issue)).toBe(true);
    expect(typeof entry.reason).toBe('string');
    expect(entry.reason.trim()).not.toBe('');
  });

  // An entry excuses one exact failure: the first failed step, or the exact
  // set of failed assertions with every step passing (#415). Both, or
  // neither, would leave the harness guessing which one it excuses.
  test.each(cases)('%s names exactly one of failing_step / failing_assertions, from its scenario', (_label, id, entry) => {
    expect([has(entry, 'failing_step'), has(entry, 'failing_assertions')].filter(Boolean)).toHaveLength(1);
    const scenario = byId.get(id) || { steps: [], assertions: [] };
    if (has(entry, 'failing_step')) {
      expect(typeof entry.failing_step).toBe('string');
      expect(scenario.steps.map((s) => s.id)).toContain(entry.failing_step);
    } else {
      const ids = entry.failing_assertions;
      expect(Array.isArray(ids)).toBe(true);
      expect(ids.length).toBeGreaterThan(0);
      expect(new Set(ids).size).toBe(ids.length);
      const assertions = (scenario.assertions || []).map((a) => a.id);
      expect(ids.filter((a) => !assertions.includes(a))).toEqual([]);
    }
  });

  // An excuse with no stated way out outlives its reason (#373). `exit` names
  // the condition that removes the entry — an upstream fix in the pinned
  // engine, typically — and the XPASS message quotes it
  // (sample-app/scripts/lib/known-failures.js).
  test.each(cases)('%s names its exit condition in a non-empty `exit`', (_label, _id, entry) => {
    expect(typeof entry.exit).toBe('string');
    expect(entry.exit.trim()).not.toBe('');
  });

  // `engines` scopes an entry to the device engines it fails on (#251). The
  // valid values are the config schema's `engine` enum — derived, not restated —
  // so a typo ("mobileCli") cannot scope an excuse to an engine no leg runs,
  // and an empty array cannot quietly mean "applies nowhere".
  const ENGINES = configSchema.properties.engine.enum;

  test('the config schema declares an engine enum (the rule below is not vacuous)', () => {
    expect(Array.isArray(ENGINES) && ENGINES.length).toBeTruthy();
  });

  test.each(cases)('%s: engines, if present, is a non-empty array of config-schema engines', (_label, _id, entry) => {
    if (!has(entry, 'engines')) return;
    expect(Array.isArray(entry.engines)).toBe(true);
    expect(entry.engines.length).toBeGreaterThan(0);
    expect(entry.engines.filter((e) => !ENGINES.includes(e))).toEqual([]);
    expect(new Set(entry.engines).size).toBe(entry.engines.length);
  });

  // `platforms` scopes an entry the same way (#415), to the harness's own
  // platform list (PLATFORMS in lib/known-failures.js).
  test.each(cases)('%s: platforms, if present, is a non-empty array of E2E platforms', (_label, _id, entry) => {
    if (!has(entry, 'platforms')) return;
    expect(Array.isArray(entry.platforms)).toBe(true);
    expect(entry.platforms.length).toBeGreaterThan(0);
    expect(entry.platforms.filter((p) => !PLATFORMS.includes(p))).toEqual([]);
    expect(new Set(entry.platforms).size).toBe(entry.platforms.length);
  });

  // The harness applies at most one entry per (engine, platform); two that
  // both apply would be a runtime fault on a leg that may run once a week. So
  // the harness's own selector (entryFor, which throws on that) is run for
  // every engine and platform here, rather than a restatement of its filter.
  test.each(Object.keys(known))('%s: the harness selects at most one entry on every engine and platform', (id) => {
    const faults = [];
    for (const engine of ENGINES) {
      for (const platform of PLATFORMS) {
        try {
          entryFor(id, known, engine, platform);
        } catch (err) {
          faults.push(`${engine}/${platform}: ${err.message}`);
        }
      }
    }
    expect(faults).toEqual([]);
  });
});

// The harness selects the engine through the workspace config only; a script
// that set MOBILEMCP_LEGACY_ROBOT would test the variable instead (#251).
describe('E2E harness — the engine comes from the workspace config', () => {
  test('no file under sample-app/scripts assigns MOBILEMCP_LEGACY_ROBOT', () => {
    const offenders = [];
    for (const file of scriptFiles) {
      read(file).split('\n').forEach((line, i) => {
        if (/MOBILEMCP_LEGACY_ROBOT['"]?\s*(:|=(?!=))/.test(line)) offenders.push(`${rel(file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  test('run-e2e.mjs applies E2E_ENGINE with `glight config set engine`', () => {
    expect(read(path.join(SCRIPTS, 'run-e2e.mjs'))).toMatch(/\[\s*'config'\s*,\s*'set'\s*,\s*'engine'\s*,\s*engine\s*\]/);
  });
});

// --- 6. The golden gate is the scenario's `golden` tag ---------------------------

// Which scenarios get a golden comparison is declared data (the scenario's
// `tags`, checked by tests/unit/e2e-harness/golden.test.js against
// lib/golden.js), so the runner must hand the tags through — not re-derive the
// decision from the id.

describe('E2E harness — the golden gate is the golden tag', () => {
  const runnerSrc = read(path.join(SCRIPTS, 'run-e2e.mjs'));

  test('no file under sample-app/scripts keys the golden gate on a golden_ id prefix', () => {
    const offenders = [];
    for (const file of scriptFiles) {
      read(file).split('\n').forEach((line, i) => {
        if (/startsWith\(\s*['"]golden_/.test(line)) offenders.push(`${rel(file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  test('run-e2e.mjs hands the scenario tags to the golden decision (lib/golden.js)', () => {
    expect(runnerSrc).toMatch(/goldenProblems\(/);
    expect(runnerSrc).toMatch(/tags:\s*scenario\.tags/);
  });
});
