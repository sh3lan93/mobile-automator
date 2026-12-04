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
//   b. a workflow installs another Flutter than the pin (any
//      `flutter-version` key under `.github/workflows/`), or fewer than the
//      three sample-app workflows install one.
//   c. a file that states the measured results does not name the pin, or
//      names another version as the pin ("pinned Flutter X.Y.Z",
//      "Flutter X.Y.Z (the CI pin)").
//   d. a known-failure entry scoped to iOS does not name the pin in its
//      `reason`: its result was measured on that build only.
//
// So a Flutter bump turns this guard red until the two scenarios are measured
// again on a simulator and the entries and docs are rewritten.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');
const { loadWorkflow } = require('./workflow-guard');

const PIN_FILE = 'sample-app/.fvmrc';
const WORKFLOW_DIR = '.github/workflows';
const KNOWN_FAILURES = 'sample-app/scenarios/golden/known-failures.json';
const CLAIM_FILES = ['docs/reference/ios-verification.md', 'sample-app/README.md', 'CLAUDE.md'];
const SAMPLE_APP_WORKFLOWS = 3; // sample-app.yml and the two E2E legs

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

function pinOf(text) {
  const version = JSON.parse(text).flutter;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`${PIN_FILE} must name a full X.Y.Z Flutter version, got ${JSON.stringify(version)}`);
  }
  return version;
}

// Every `flutter-version` value anywhere in a parsed workflow.
function flutterVersions(node, found = []) {
  if (Array.isArray(node)) node.forEach((n) => flutterVersions(n, found));
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'flutter-version') found.push(String(value));
      else flutterVersions(value, found);
    }
  }
  return found;
}

function workflowProblems(workflows, pin) {
  const problems = [];
  let installs = 0;
  for (const [rel, workflow] of Object.entries(workflows)) {
    for (const version of flutterVersions(workflow)) {
      installs += 1;
      if (version !== pin) problems.push(`${rel} installs Flutter ${version}, but ${PIN_FILE} pins ${pin}`);
    }
  }
  if (installs < SAMPLE_APP_WORKFLOWS) {
    problems.push(`only ${installs} workflow(s) set flutter-version; the ${SAMPLE_APP_WORKFLOWS} sample-app workflows must`);
  }
  return problems;
}

const PIN_PHRASES = [/pinned Flutter (\d+\.\d+\.\d+)/g, /Flutter (\d+\.\d+\.\d+) \(the CI pin\)/g];

function claimProblems(files, pin) {
  const problems = [];
  for (const [rel, text] of Object.entries(files)) {
    const named = PIN_PHRASES.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]));
    if (named.length === 0) problems.push(`${rel} does not say which Flutter its iOS results are for ("pinned Flutter ${pin}")`);
    for (const version of named) {
      if (version !== pin) problems.push(`${rel} calls Flutter ${version} the pin, but ${PIN_FILE} pins ${pin}`);
    }
  }
  return problems;
}

function entryProblems(knownFailures, pin) {
  const problems = [];
  for (const [id, entries] of Object.entries(knownFailures)) {
    entries.forEach((entry, i) => {
      if (!Array.isArray(entry.platforms) || !entry.platforms.includes('ios')) return;
      if (!String(entry.reason).includes(`Flutter ${pin}`)) {
        problems.push(`${KNOWN_FAILURES}: ${id}[${i}] is scoped to iOS but its reason does not name Flutter ${pin}`);
      }
    });
  }
  return problems;
}

// --- the real data ----------------------------------------------------------

const pin = pinOf(read(PIN_FILE));
const workflows = Object.fromEntries(
  fs.readdirSync(path.join(REPO_ROOT, WORKFLOW_DIR))
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => [`${WORKFLOW_DIR}/${f}`, loadWorkflow(`${WORKFLOW_DIR}/${f}`)]),
);
const claims = Object.fromEntries(CLAIM_FILES.map((rel) => [rel, read(rel)]));
const knownFailures = JSON.parse(read(KNOWN_FAILURES));

describe('the sample-app Flutter pin vs the iOS results that depend on it (#440)', () => {
  test('b. every workflow installs the pinned Flutter', () => {
    expect(workflowProblems(workflows, pin)).toEqual([]);
  });

  test('c. every file that states the iOS results names the pin', () => {
    expect(claimProblems(claims, pin)).toEqual([]);
  });

  test('d. every iOS known-failure entry names the pin, and there is one', () => {
    expect(entryProblems(knownFailures, pin)).toEqual([]);
    const ios = Object.values(knownFailures).flat().filter((e) => (e.platforms || []).includes('ios'));
    expect(ios.length).toBeGreaterThan(0);
  });
});

describe('the predicates bite', () => {
  const OTHER = '9.9.9';

  test.each(['{"flutter":"stable"}', '{"flutter":"3.35"}', '{}'])('a. a pin of %s throws', (text) => {
    expect(() => pinOf(text)).toThrow(/full X\.Y\.Z/);
  });

  test('b. a workflow on another Flutter fails, at any depth', () => {
    const [rel] = Object.keys(workflows).filter((r) => flutterVersions(workflows[r]).length > 0);
    expect(workflowProblems(workflows, OTHER).some((p) => p.startsWith(`${rel} installs Flutter ${pin}`))).toBe(true);
    const nested = { 'x.yml': { jobs: { a: { steps: [{ with: { 'flutter-version': OTHER } }] } } } };
    expect(workflowProblems({ ...workflows, ...nested }, pin)).toEqual([`x.yml installs Flutter ${OTHER}, but ${PIN_FILE} pins ${pin}`]);
  });

  test('b. too few workflows installing Flutter fails', () => {
    expect(workflowProblems({}, pin)).toHaveLength(1);
  });

  test('c. a file naming no pin, or another version as the pin, fails', () => {
    expect(claimProblems({ 'a.md': 'the label is listed on iOS' }, pin)).toHaveLength(1);
    expect(claimProblems({ 'a.md': `built with the pinned Flutter ${OTHER}` }, pin)).toHaveLength(1);
    expect(claimProblems({ 'a.md': `| Flutter ${OTHER} (the CI pin) | 6 |` }, pin)).toHaveLength(1);
    expect(claimProblems(claims, OTHER).length).toBeGreaterThanOrEqual(CLAIM_FILES.length);
  });

  test('c. another version that is not called the pin is fine', () => {
    expect(claimProblems({ 'a.md': `the pinned Flutter ${pin}; on Flutter ${OTHER} it differs` }, pin)).toEqual([]);
  });

  test('d. an iOS entry that does not name the pin fails; an Android one is not asked to', () => {
    const entries = {
      s: [
        { reason: 'on iOS the title is missing', platforms: ['ios'] },
        { reason: 'labels dropped', platforms: ['android'] },
        { reason: 'everywhere' },
      ],
    };
    expect(entryProblems(entries, pin)).toEqual([`${KNOWN_FAILURES}: s[0] is scoped to iOS but its reason does not name Flutter ${pin}`]);
    expect(entryProblems(knownFailures, OTHER).length).toBeGreaterThan(0);
  });
});
