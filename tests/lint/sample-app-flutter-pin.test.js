'use strict';

// tests/lint/sample-app-flutter-pin.test.js
//
// #440: what the engine lists for the Sample Shop app on an iOS simulator
// depends on the Flutter version the app was built with. On 3.35.6 the text
// fields keep their labels and the app-bar title is missing; on 3.47.7 it is
// the other way round, so `smoke_nav` and `golden_search_empty` swap results.
// The iOS known-failure entries and the docs therefore describe ONE Flutter
// version, the one in `sample-app/.fvmrc`. Nothing tied the three together:
// a workflow could install another Flutter, or the pin could move, and the
// docs and the entries would go on describing a build nobody measures.
// Fail when:
//
//   a. `sample-app/.fvmrc` does not name a full `X.Y.Z` Flutter version.
//   b. a step that installs Flutter (`subosito/flutter-action`, in any
//      workflow) does not set `flutter-version` to the pin: without the key
//      the action installs the newest stable. Or the iOS E2E leg, whose
//      results the docs state, has no such step.
//   c. anywhere in the shipping docs, the E2E harness or the known-failures
//      file, a line that names Flutter carries a version other than the pin
//      or one in COMPARED (the builds the pin was measured against), another
//      product's version (`mobilecli X`) aside; or one of
//      those versions is written without "Flutter " in front of it, a form
//      this rule could not follow after a bump; or the page that holds the
//      measurements stops naming the pin, or a COMPARED version is the pin or
//      is named nowhere.
//   d. a known-failure entry the harness applies on iOS, on any engine, does
//      not name the pin in its `reason`: its result was measured on that
//      build only. The entries are picked by the harness's own `entryFor`, so
//      an entry with no `platforms` scope counts.
//
// So a Flutter bump turns this guard red until the two scenarios are measured
// again on a simulator and the entries and docs are rewritten.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, repoFiles, shippingDocs } = require('./docs-corpus');
const { loadWorkflow } = require('./workflow-guard');
const configSchema = require('../../src/schemas/config_schema.json');
const { entryFor } = require('../../sample-app/scripts/lib/known-failures');

const PIN_FILE = 'sample-app/.fvmrc';
const WORKFLOW_DIR = '.github/workflows';
const KNOWN_FAILURES = 'sample-app/scenarios/golden/known-failures.json';
const HARNESS = 'sample-app/scripts';
const RESULTS_PAGE = 'docs/reference/ios-verification.md';
// The Flutter builds the docs compare the pin with. Each was measured (#440).
const COMPARED = ['3.47.7'];
const IOS_LEG = '.github/workflows/sample-app-e2e-ios.yml';
const FLUTTER_ACTION = 'subosito/flutter-action';
const ENGINES = configSchema.properties.engine.enum;

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

function pinOf(text) {
  const version = JSON.parse(text).flutter;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`${PIN_FILE} must name a full X.Y.Z Flutter version, got ${JSON.stringify(version)}`);
  }
  return version;
}

// The steps of a parsed workflow that install Flutter.
function flutterSteps(workflow) {
  return Object.values((workflow && workflow.jobs) || {})
    .flatMap((job) => (job && job.steps) || [])
    .filter((step) => typeof step.uses === 'string' && step.uses.startsWith(`${FLUTTER_ACTION}@`));
}

function workflowProblems(workflows, pin) {
  const problems = [];
  for (const [rel, workflow] of Object.entries(workflows)) {
    for (const step of flutterSteps(workflow)) {
      const version = step.with ? step.with['flutter-version'] : undefined;
      if (version === undefined) problems.push(`${rel}: a ${FLUTTER_ACTION} step sets no flutter-version, so it installs the newest stable`);
      else if (String(version) !== pin) problems.push(`${rel} installs Flutter ${version}, but ${PIN_FILE} pins ${pin}`);
    }
  }
  if (flutterSteps(workflows[IOS_LEG]).length === 0) problems.push(`${IOS_LEG} has no ${FLUTTER_ACTION} step`);
  return problems;
}

const SEMVER = /\d+\.\d+\.\d+/g;
// A version right after one of these names is that product's, not Flutter's.
const OTHER_PRODUCT = /(?:mobilecli|mobile-mcp|mauto)[ @]$/;

function claimProblems(files, pin, compared = COMPARED) {
  const problems = [];
  const allowed = [pin, ...compared];
  const named = new Set();
  for (const [rel, text] of Object.entries(files)) {
    text.split('\n').forEach((line, i) => {
      const at = `${rel}:${i + 1}`;
      for (const m of line.matchAll(SEMVER)) {
        const version = m[0];
        if (OTHER_PRODUCT.test(line.slice(0, m.index))) continue;
        const prefixed = line.slice(0, m.index).endsWith('Flutter ');
        if (/flutter/i.test(line) && !allowed.includes(version)) {
          problems.push(`${at} names Flutter with ${version}; ${PIN_FILE} pins ${pin} (compared builds: ${compared.join(', ')})`);
        } else if (allowed.includes(version) && !prefixed) {
          problems.push(`${at} writes ${version} without "Flutter " in front of it`);
        } else if (prefixed) named.add(`${rel} ${version}`);
      }
    });
  }
  if (!named.has(`${RESULTS_PAGE} ${pin}`)) problems.push(`${RESULTS_PAGE} does not name Flutter ${pin}, the build its results are for`);
  for (const version of compared) {
    if (version === pin) problems.push(`Flutter ${version} is the pin, so it cannot also be a compared build: measure again`);
    else if (![...named].some((n) => n.endsWith(` ${version}`))) problems.push(`no file names the compared build Flutter ${version}`);
  }
  return problems;
}

// The entries the harness applies on iOS, on any engine, each once.
function iosEntries(knownFailures) {
  const found = [];
  for (const id of Object.keys(knownFailures)) {
    for (const engine of ENGINES) {
      const entry = entryFor(id, knownFailures, engine, 'ios');
      if (entry && !found.some((f) => f.entry === entry)) found.push({ id, entry });
    }
  }
  return found;
}

function entryProblems(knownFailures, pin) {
  return iosEntries(knownFailures)
    .filter(({ entry }) => !String(entry.reason).includes(`Flutter ${pin}`))
    .map(({ id, entry }) => `${KNOWN_FAILURES}: ${id} (#${entry.issue}) applies on iOS but its reason does not name Flutter ${pin}`);
}

// --- the real data ----------------------------------------------------------

const pin = pinOf(read(PIN_FILE));
const workflows = Object.fromEntries(
  fs.readdirSync(path.join(REPO_ROOT, WORKFLOW_DIR))
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => [`${WORKFLOW_DIR}/${f}`, loadWorkflow(`${WORKFLOW_DIR}/${f}`)]),
);
const claims = Object.fromEntries([...new Set([...shippingDocs(), ...repoFiles(HARNESS), KNOWN_FAILURES])].map((rel) => [rel, read(rel)]));
const knownFailures = JSON.parse(read(KNOWN_FAILURES));

describe('the sample-app Flutter pin vs the iOS results that depend on it (#440)', () => {
  test('b. every workflow installs the pinned Flutter', () => {
    expect(workflowProblems(workflows, pin)).toEqual([]);
  });

  test('c. every Flutter version the docs and the harness name is the pin or a compared build', () => {
    expect(claimProblems(claims, pin)).toEqual([]);
  });

  test('d. every iOS known-failure entry names the pin, and there is one', () => {
    expect(entryProblems(knownFailures, pin)).toEqual([]);
    expect(iosEntries(knownFailures).length).toBeGreaterThan(0);
  });
});

describe('the predicates bite', () => {
  const OTHER = '9.9.9';

  test.each(['{"flutter":"stable"}', '{"flutter":"3.35"}', '{}'])('a. a pin of %s throws', (text) => {
    expect(() => pinOf(text)).toThrow(/full X\.Y\.Z/);
  });

  const step = (withBlock) => ({ jobs: { a: { steps: [{ run: 'true' }, { uses: `${FLUTTER_ACTION}@v2`, ...withBlock }] } } });

  test('b. a Flutter step on another version fails, in any workflow', () => {
    const files = { ...workflows, 'x.yml': step({ with: { 'flutter-version': OTHER } }) };
    expect(workflowProblems(files, pin)).toEqual([`x.yml installs Flutter ${OTHER}, but ${PIN_FILE} pins ${pin}`]);
    expect(workflowProblems(workflows, OTHER).length).toBeGreaterThanOrEqual(1);
  });

  test('b. a Flutter step with no flutter-version fails, however many others pin one', () => {
    for (const unpinned of [step({}), step({ with: { channel: 'stable' } })]) {
      const problems = workflowProblems({ ...workflows, [IOS_LEG]: unpinned }, pin);
      expect(problems).toEqual([`${IOS_LEG}: a ${FLUTTER_ACTION} step sets no flutter-version, so it installs the newest stable`]);
    }
  });

  test('b. an iOS leg that installs no Flutter fails', () => {
    expect(workflowProblems({ ...workflows, [IOS_LEG]: { jobs: { a: { steps: [{ run: 'true' }] } } } }, pin)).toEqual([
      `${IOS_LEG} has no ${FLUTTER_ACTION} step`,
    ]);
  });

  const page = (text) => ({ [RESULTS_PAGE]: `built with Flutter ${pin}; on Flutter ${COMPARED[0]} it differs\n${text}` });

  test('c. the real corpus holds the results page, the harness and the known-failures file', () => {
    expect(Object.keys(claims)).toEqual(expect.arrayContaining([RESULTS_PAGE, KNOWN_FAILURES, `${HARNESS}/lib/known-failures.js`, 'TROUBLESHOOTING.md']));
    expect(claimProblems(page(''), pin)).toEqual([]);
  });

  test.each([
    `built on Flutter ${OTHER}`,
    `the pinned Flutter (${OTHER})`,
    `depends on the Flutter version (listed on ${OTHER})`,
    `| flutter-version | ${OTHER} |`,
  ])('c. another version on a line that names Flutter fails: %s', (line) => {
    expect(claimProblems(page(line), pin)).toHaveLength(1);
  });

  test.each([`For the ${pin} build`, `missing on ${COMPARED[0]}`, `the pinned Flutter (${pin})`])(
    'c. the pin or a compared build without "Flutter " in front fails: %s',
    (line) => {
      expect(claimProblems(page(line), pin)).toEqual([`${RESULTS_PAGE}:2 writes ${line.match(SEMVER)[0]} without "Flutter " in front of it`]);
    },
  );

  test('c. after a bump, every line still naming the old pin fails', () => {
    const stale = claimProblems(claims, OTHER).filter((p) => p.includes(`names Flutter with ${pin}`));
    const mentions = Object.values(claims).join('\n').split(`Flutter ${pin}`).length - 1;
    expect(mentions).toBeGreaterThan(3);
    expect(stale.length).toBeGreaterThan(3);
  });

  test('c. a results page that does not name the pin, and a compared build that is the pin or unnamed, fail', () => {
    expect(claimProblems({ [RESULTS_PAGE]: `on Flutter ${COMPARED[0]} it differs` }, pin)).toHaveLength(1);
    expect(claimProblems(page(''), pin, [pin])).toContain(`Flutter ${pin} is the pin, so it cannot also be a compared build: measure again`);
    expect(claimProblems(page(''), pin, [...COMPARED, OTHER])).toEqual([`no file names the compared build Flutter ${OTHER}`]);
  });

  test('c. a version on a line that does not name Flutter is not a claim', () => {
    expect(claimProblems(page('mauto 0.44.1 on Xcode 27.2.0'), pin)).toEqual([]);
  });

  test('c. another product\'s version on a line that names Flutter is not a claim', () => {
    expect(claimProblems(page(`a Flutter app on mobilecli ${OTHER}, mobile-mcp@${OTHER}`), pin)).toEqual([]);
  });

  test('d. an entry that applies on iOS and does not name the pin fails, scoped or not', () => {
    const entry = (extra) => ({ issue: 1, reason: 'the title is missing', exit: 'x', failing_step: 's', ...extra });
    const problem = (id) => `${KNOWN_FAILURES}: ${id} (#1) applies on iOS but its reason does not name Flutter ${pin}`;
    expect(entryProblems({ scoped: [entry({ platforms: ['ios'] })] }, pin)).toEqual([problem('scoped')]);
    expect(entryProblems({ everywhere: [entry({})] }, pin)).toEqual([problem('everywhere')]);
    expect(entryProblems({ oneEngine: [entry({ engines: [ENGINES[0]] })] }, pin)).toEqual([problem('oneEngine')]);
    expect(entryProblems({ android: [entry({ platforms: ['android'] })] }, pin)).toEqual([]);
    expect(entryProblems({ named: [entry({ reason: `on Flutter ${pin} the title is missing` })] }, pin)).toEqual([]);
    expect(entryProblems(knownFailures, OTHER).length).toBeGreaterThan(0);
  });
});
