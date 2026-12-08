'use strict';

// Build-time guard over the showcase app's scenarios (#305, PRD #304).
//
// The showcase exists to show glight driving a real cross-platform app by what
// a person sees, so its scenarios must stay replayable as written, in
// platform-agnostic terms, and the app must not quietly grow the UI-test
// tooling glight is the alternative to. Each rule below makes one of those
// regressions a build failure:
//
//   1. at least one scenario exists, so the per-file rules are not vacuous;
//   2. every scenario passes `glight validate --strict`, through the same
//      loader (`src/scenario/load.js`) the CLI and `glight run` use;
//   3. every scenario is schema 2.1 or 2.2, platform-agnostic and cross-platform,
//      uses only mechanical assertion types, and names no OS element id;
//   4. every scenario launches the id both platforms build, and the Android
//      applicationId and iOS bundle id are the same string;
//   5. no scenario target or expected value is a Compose testTag literal;
//   6. no target, expected value or pattern after a `type` step matches the
//      text typed before it (see typedTextOffenders);
//   7. the showcase declares no UI test dependency or UI test source set;
//   8. no screen copies the back-arrow top bar: only screens/common/BackTopBar.kt
//      names ArrowBack, and it does;
//   9. the subscenarios the scenarios call (showcase-app/scenarios/subscenarios/,
//      copied into the workspace's subscenarios/ by the replay workflow) each
//      load by id the way a call reads them, use only mechanical assertions and
//      name no OS element id; every call names one of them, and every one of
//      them is reached by some scenario;
//  10. no scenario taps Reset app data in its own steps: it calls the
//      reset_app_data subscenario, the one place that taps it.
//
// Rules 2 and 6 read the scenarios through a scratch workspace (under the OS
// temp dir) holding copies of the subscenarios, since glight reads a
// subscenario only from a workspace; rule 6 walks the EXPANDED scenario with
// each call's inputs bound (bindCallInputs), so a query typed inside a
// subscenario is checked against the title it then looks for.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { REPO_ROOT, repoFiles } = require('./docs-corpus');
const { targetValues, patternValues, osIdLines, nonMechanicalAssertions } = require('./scenario-targets');
const { createValidators } = require('../../src/scenario/validator');
const { loadScenario, readSubscenario } = require('../../src/scenario/load');
const { subscenariosDir } = require('../../src/scenario/subscenario-store');
const { subscenariosUsed } = require('../../src/scenario/expand');
const { flattenSteps } = require('../../src/scenario/steps');
const { matches } = require('../../src/assertion/evaluator');
const { bindInputs } = require('../../src/scenario/inputs');
const { substitute, substituteStep, substituteAssertion, UndefinedVariableError } = require('../../src/run/variables');

const APP = 'showcase-app';
const SCENARIOS = `${APP}/scenarios/`;
const SUBSCENARIOS = `${SCENARIOS}subscenarios/`;
const ANDROID_GRADLE = `${APP}/androidApp/build.gradle.kts`;
const IOS_XCCONFIG = `${APP}/iosApp/Configuration/Config.xcconfig`;
const IOS_PBXPROJ = `${APP}/iosApp/iosApp.xcodeproj/project.pbxproj`;
const APP_SOURCE = `${APP}/shared/src/`;

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

// Every file git knows under showcase-app/ (tracked plus not-yet-staged, minus
// ignored build output and the git-ignored key file).
const appFiles = repoFiles(APP);
// Top-level files of a directory only, as `glight suite` and the replay
// workflow's `scenarios/*.json` glob list them: subscenarios/ is never a scenario.
const topLevelJson = (dir) => appFiles.filter((f) => f.startsWith(dir) && f.endsWith('.json') && !f.slice(dir.length).includes('/'));
const scenarioFiles = topLevelJson(SCENARIOS);
const subscenarioFiles = topLevelJson(SUBSCENARIOS);
const subscenarioId = (file) => path.posix.basename(file, '.json');

// The scratch workspace the scenarios are loaded against: its subscenarios/
// holds a copy of each showcase subscenario, as the replay workflow installs them.
const projectRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-showcase-')));
fs.mkdirSync(subscenariosDir(projectRoot), { recursive: true });
for (const file of subscenarioFiles) {
  fs.copyFileSync(path.join(REPO_ROOT, file), path.join(subscenariosDir(projectRoot), path.posix.basename(file)));
}
afterAll(() => fs.rmSync(projectRoot, { recursive: true, force: true }));

function androidApplicationId() {
  const m = read(ANDROID_GRADLE).match(/applicationId\s*=\s*"([^"]+)"/);
  return m ? m[1] : null;
}

// The bundle id the iOS build actually produces: every PRODUCT_BUNDLE_IDENTIFIER
// in the project, with its ${VAR} / $(VAR) references filled from
// Config.xcconfig's KEY=VALUE lines. All build configurations must resolve to
// one id; anything else (no setting, or two different ids) returns null.
function iosBundleId() {
  const vars = {};
  for (const m of read(IOS_XCCONFIG).matchAll(/^[ \t]*([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*?)[ \t]*$/gm)) vars[m[1]] = m[2];
  const values = [...read(IOS_PBXPROJ).matchAll(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*("(?:[^"\\]|\\.)*"|[^;\s]+)\s*;/g)]
    .map((m) => m[1].replace(/^"(.*)"$/, '$1'))
    .map((v) => v.replace(/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|\(([A-Za-z_][A-Za-z0-9_]*)\))/g, (_, a, b) => vars[a || b] ?? ''));
  const ids = new Set(values);
  return ids.size === 1 ? [...ids][0] : null;
}

describe('showcase scenarios — present', () => {
  test('showcase-app/scenarios holds at least one scenario (the rules below are not vacuous)', () => {
    expect(scenarioFiles.length).toBeGreaterThan(0);
  });
});

describe('showcase app id — one id for both platforms', () => {
  test('the Android applicationId and the iOS bundle id are the same string', () => {
    const android = androidApplicationId();
    expect(android).toEqual(expect.any(String));
    expect(iosBundleId()).toBe(android);
  });
});

const validators = createValidators();

// The exact path `glight validate --strict` and `glight run` take: one call to
// the shared loader per scenario, so a new strict-mode rule reaches this guard
// unrestated. A success carries the expanded scenario (its calls' steps inlined).
const loaded = new Map(scenarioFiles.map((file) => [
  file,
  loadScenario(validators, path.join(REPO_ROOT, file), { projectRoot, strict: true }),
]));

for (const file of scenarioFiles) describe(file, () => {
  const raw = read(file);
  const scenario = JSON.parse(raw);

  test('passes glight validate --strict', () => {
    const { failure } = loaded.get(file);
    expect(failure && failure.envelope).toBeUndefined();
  });

  // 2.2 is the version that can call a subscenario; nothing else differs.
  test('is schema 2.1 or 2.2, platform-agnostic and cross-platform', () => {
    expect({
      $schema_version: ['2.1', '2.2'].includes(scenario.$schema_version),
      mode: scenario.mode,
      platform: scenario.platform,
    }).toEqual({ $schema_version: true, mode: 'platform-agnostic', platform: 'cross-platform' });
  });

  test('uses only mechanical assertion types', () => {
    expect(nonMechanicalAssertions(scenario)).toEqual([]);
  });

  test('names no OS element id', () => {
    expect(osIdLines(file, raw)).toEqual([]);
  });

  test('launches the app id both platforms build', () => {
    expect(scenario.app_package).toBe(androidApplicationId());
    expect(scenario.app_package).toBe(iosBundleId());
  });
});

for (const file of subscenarioFiles) describe(file, () => {
  const raw = read(file);
  const subscenario = JSON.parse(raw);

  // readSubscenario is the one reader a call and `glight subscenario list` use:
  // the id check, the file-name check, the schema and every blocking finding.
  test('loads by its id from the workspace, as a call reads it', () => {
    const { failure } = readSubscenario(validators.subscenario, projectRoot, subscenarioId(file));
    expect(failure && failure.envelope).toBeUndefined();
  });

  test('uses only mechanical assertion types', () => {
    expect(nonMechanicalAssertions(subscenario)).toEqual([]);
  });

  test('names no OS element id', () => {
    expect(osIdLines(file, raw)).toEqual([]);
  });
});

describe('showcase subscenarios — every call resolves, every subscenario is called', () => {
  const ids = subscenarioFiles.map(subscenarioId);
  const callsIn = (doc) => flattenSteps(doc).map(({ step }) => step).filter((s) => s.action === 'run_scenario');

  test('every run_scenario step names a subscenario in showcase-app/scenarios/subscenarios/', () => {
    const offenders = [...scenarioFiles, ...subscenarioFiles].flatMap((file) =>
      callsIn(JSON.parse(read(file)))
        .filter((s) => !ids.includes(s.subscenario))
        .map((s) => `${file} step ${s.id}: ${JSON.stringify(s.subscenario)}`));
    expect(offenders).toEqual([]);
  });

  test('every subscenario is reached by at least one scenario', () => {
    expect(ids.length).toBeGreaterThan(0);
    const reached = new Set([...loaded.values()]
      .filter((l) => !l.failure)
      .flatMap((l) => subscenariosUsed(l.scenario).map((u) => u.subscenario_id)));
    expect(ids.filter((id) => !reached.has(id))).toEqual([]);
  });

  // Resetting is one subscenario, not a block each scenario copies: a step that
  // taps the button in a scenario's own file (before expansion) fails, and
  // reset_app_data itself must still tap it, so the rule is not vacuous.
  const RESET_BUTTON = 'Reset app data';
  const tapsReset = (doc) => flattenSteps(doc).map(({ step }) => step).filter((s) => s.action === 'tap' && (
    (typeof s.target === 'string' && matches({ text: RESET_BUTTON }, s.target))
    || (typeof s.target_pattern === 'string' && new RegExp(s.target_pattern).test(RESET_BUTTON))));

  test('only the reset_app_data subscenario taps Reset app data; scenarios call it', () => {
    const offenders = scenarioFiles.flatMap((file) =>
      tapsReset(JSON.parse(read(file))).map((s) => `${file} step ${s.id}`));
    expect(offenders).toEqual([]);
    expect(tapsReset(JSON.parse(read(`${SUBSCENARIOS}reset_app_data.json`))).length).toBeGreaterThan(0);
  });
});

// Every `testTag("…")` literal in the app source. A testTag reaches the device
// as an OS element id, which a scenario must never target.
function testTags() {
  const tags = new Set();
  for (const file of appFiles.filter((f) => f.startsWith(APP_SOURCE) && f.endsWith('.kt'))) {
    for (const m of read(file).matchAll(/testTag\(\s*"([^"]+)"\s*\)/g)) tags.add(m[1]);
  }
  return tags;
}

describe('showcase scenarios — on-screen strings, not testTags', () => {
  // Zero tags in the app is the expected state and passes.
  test('no scenario target or expected value equals a testTag literal in the app source', () => {
    const tags = testTags();
    const offenders = [];
    for (const file of [...scenarioFiles, ...subscenarioFiles]) {
      for (const { where, value } of targetValues(JSON.parse(read(file)))) {
        if (tags.has(value)) offenders.push(`${file} ${where}: ${JSON.stringify(value)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// The CLI matches a target against an element's text or label (`matches`),
// and a regex field (`target_pattern`, `pattern`) by testing it
// against the element's text. Android exposes a text field's typed text as the
// field's text while iOS does not, so a target the typed text contains, or a
// pattern the typed text matches, would hit the text field itself on Android
// only: the step or assertion passes there without the effect of typing ever
// appearing, and fails on iOS. So nothing positioned after a `type` step (a
// later step, or an assertion whose `after_step` is that step or later) may
// match a value typed earlier. Returns one line per offending value.
//
// Step order is `flattenSteps`' (depth-first, sub_steps included), the same
// order every other step-order check reads. A value anchored to a step id the
// walk does not know cannot be placed, so it is reported, not skipped.
function typedTextOffenders(scenario) {
  const steps = flattenSteps(scenario).map(({ step }) => step);
  const order = new Map(steps.map((s, i) => [s.id, i]));
  const typed = steps
    .map((s, i) => ({ i, id: s.id, action: s.action, value: s.value }))
    .filter((t) => t.action === 'type' && typeof t.value === 'string' && t.value.trim() !== '');
  // Targets go through the CLI's own matcher (`matches`, the one
  // src/run/resolve.js is given), against an element whose text is what was
  // typed: exactly what the Android text field shows. Patterns are compiled as
  // the runner and the evaluator compile them. `matches` treats an empty
  // target as matching everything, which is right for an assertion scope and
  // meaningless here, so empty values are skipped.
  const values = [
    ...targetValues(scenario).map((v) => ({ ...v, verb: 'is matched by', hits: (text) => matches({ text }, v.value) })),
    ...patternValues(scenario).map((v) => ({ ...v, verb: 'matches', hits: (text) => new RegExp(v.value).test(text) })),
  ];
  const offenders = [];
  for (const { where, value, kind, step, verb, hits } of values) {
    const at = order.get(step);
    if (at === undefined) {
      offenders.push(`${where}: anchored to step ${JSON.stringify(step)}, which the scenario does not have`);
      continue;
    }
    if (value === '') continue;
    // A step runs after type steps before it; an assertion runs after its
    // after_step, so a type step at that same index is already done.
    for (const t of typed.filter((earlier) => (kind === 'assertion' ? earlier.i <= at : earlier.i < at))) {
      if (hits(t.value)) {
        offenders.push(`${where}: ${JSON.stringify(value)} ${verb} the text typed by step ${t.id} (${JSON.stringify(t.value)})`);
      }
    }
  }
  return offenders;
}

// The expanded scenario with each call's inputs bound, as the runner binds
// them (src/run/tree.js childScope, which is not exported): bindInputs over the
// call's `with`, each string substituted against the caller's scope, then every
// step inside the call substituted against that scope (substituteStep), and
// each assertion against the scope of the call its after_step is in. Only
// values known before the run bind: a field that reads a variable captured at
// run time is left as written, so it matches nothing typed.
function bindCallInputs(doc) {
  const attempt = (fn, node, variables) => {
    try { return fn(node, variables); } catch (err) { if (err instanceof UndefinedVariableError) return node; throw err; }
  };
  const scopes = new Map([['', {}]]);
  const bindSteps = (steps, variables) => steps.map((step) => {
    const own = attempt(substituteStep, step, variables);
    if (!Array.isArray(step.sub_steps)) return own;
    let inner = variables;
    if (step.expansion) {
      const { values } = bindInputs(step.expansion.inputs, step.with, () => undefined);
      inner = Object.fromEntries(Object.entries(values).flatMap(([name, value]) => {
        if (typeof value !== 'string') return [[name, value]];
        try { return [[name, substitute(value, variables)]]; } catch (err) {
          if (err instanceof UndefinedVariableError) return [];
          throw err;
        }
      }));
      scopes.set(step.id, inner);
    }
    return { ...own, sub_steps: bindSteps(step.sub_steps, inner) };
  });
  const steps = bindSteps(doc.steps || [], {});
  const scopeOf = (stepId) => scopes.get(String(stepId).split('.').slice(0, -1).join('.')) || {};
  const assertions = (doc.assertions || []).map((a) => attempt(substituteAssertion, a, scopeOf(a.after_step)));
  return { ...doc, steps, assertions };
}

describe('showcase scenarios — the effect of typing, never the typed text', () => {
  // Over the expanded scenario: a subscenario's `${query}` is only known once a
  // call binds it, and what follows the call in the caller counts too.
  test('no target, expected value or pattern after a type step matches text typed before it', () => {
    const offenders = scenarioFiles.flatMap((file) => {
      const { scenario, failure } = loaded.get(file);
      if (failure) return [`${file}: does not load (see the validate --strict test)`];
      return typedTextOffenders(bindCallInputs(scenario)).map((line) => `${file} ${line}`);
    });
    expect(offenders).toEqual([]);
  });
});

describe('showcase app — no UI test tooling', () => {
  const UI_TEST_DEP = /espresso|androidx\.test|ui-test|uiTest|XCUITest/i;
  const UI_TEST_DIR = (segment) =>
    segment === 'androidTest' || segment === 'androidInstrumentedTest' || segment.endsWith('UITests');

  test('the build files exist (the rule below is not vacuous)', () => {
    expect(appFiles).toEqual(expect.arrayContaining([ANDROID_GRADLE, `${APP}/gradle/libs.versions.toml`]));
  });

  test('the showcase declares no UI test dependency', () => {
    const buildFiles = appFiles.filter((f) => f.endsWith('.gradle.kts') || f === `${APP}/gradle/libs.versions.toml`);
    const offenders = [];
    for (const file of buildFiles) {
      read(file).split('\n').forEach((line, i) => {
        if (UI_TEST_DEP.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    const dirs = appFiles.filter((f) => f.split('/').slice(0, -1).some(UI_TEST_DIR));
    expect({ offenders, dirs }).toEqual({ offenders: [], dirs: [] });
  });
});

describe('showcase app — one shared back-arrow top bar', () => {
  // The back arrow lives only in screens/common/BackTopBar.kt (#311). Any other
  // source naming ArrowBack has copied the bar.
  const COMMON_MAIN = `${APP_SOURCE}commonMain/`;
  const BACK_TOP_BAR = `${COMMON_MAIN}kotlin/io/github/sh3lan93/mobileautomator/showcase/screens/common/BackTopBar.kt`;
  const sources = appFiles.filter((f) => f.startsWith(COMMON_MAIN) && f.endsWith('.kt'));

  test('the shared bar draws the back arrow (the rule below is not vacuous)', () => {
    expect(sources).toContain(BACK_TOP_BAR);
    expect(read(BACK_TOP_BAR)).toContain('ArrowBack');
  });

  test('no source other than BackTopBar.kt names ArrowBack', () => {
    const offenders = sources.filter((f) => f !== BACK_TOP_BAR && read(f).includes('ArrowBack'));
    expect(offenders).toEqual([]);
  });
});
