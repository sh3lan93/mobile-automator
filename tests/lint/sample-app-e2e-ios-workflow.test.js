'use strict';

// tests/lint/sample-app-e2e-ios-workflow.test.js
//
// #404 (1.0 gate #267): `.github/workflows/sample-app-e2e-ios.yml` runs the
// sample-app real-device E2E (`sample-app/scripts/run-e2e.mjs`) on an iOS
// simulator, through the shipped mauto tarball. It runs weekly, on demand and
// on PRs that touch the app or this leg, and it is never a required check
// (#47 was closed over macOS cost). Because it is rarely triggered, a quietly
// neutralised leg would read green for months — #264's `if: false` on the
// `Test` job left its guard passing 61/61. So its wiring is pinned. Fail when:
//
//   a. the triggers are not exactly `schedule` + `workflow_dispatch` +
//      `pull_request` (so never `push` or `pull_request_target`), the
//      schedule has no cron, or `pull_request` has no `paths` naming
//      `sample-app/**`, this workflow file and this guard.
//   b. no job runs `node sample-app/scripts/run-e2e.mjs`.
//   c. that job or any of its steps has an `if:` other than `always()`
//      (`if: false`, `${{ false }}`, `0`, ...), or `continue-on-error` is set
//      on the job or the E2E step: a red E2E must read red.
//   d. the job does not run on a macOS label (`macos-…`).
//   e. the job's check name (matrix-expanded) is in
//      `.github/required-checks.json`.
//   f. MAUTO_BIN does not come from `npm pack` + an install into a prefix:
//      the leg tests the shipped tarball, not npm latest or the checkout.
//   g. the E2E step's env does not set `E2E_ENGINE: mobilecli` (the legacy
//      engine covers Android and real iOS devices, not simulators).
//   h. the artifact upload step loses `if: always()`.
//   i. the simulator install step does not install the `Runner.app` the
//      build step produces.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');
const {
  loadWorkflow,
  asList,
  executedScripts,
  isAlways,
  findStep,
  findJobWithRun,
  expandJobNames,
} = require('./workflow-guard');
const { loadPolicy } = require('../../scripts/apply-ruleset');

const WORKFLOW = '.github/workflows/sample-app-e2e-ios.yml';
const GUARD = 'tests/lint/sample-app-e2e-ios-workflow.test.js';
const REQUIRED_FILE = '.github/required-checks.json';
const E2E_RUN = 'node sample-app/scripts/run-e2e.mjs';
const BUILD_CMD = /^\s*flutter build ios --simulator --debug\s*$/m;
// What `flutter build ios --simulator --debug` writes, relative to its working directory.
const BUILD_OUTPUT = 'build/ios/iphonesimulator/Runner.app';

describe('sample-app E2E iOS workflow (#404)', () => {
  const wf = loadWorkflow(WORKFLOW);
  const jobs = wf.jobs || {};
  const [jobId, job] = Object.entries(jobs).find(([, j]) => j === findJobWithRun(jobs, E2E_RUN)) || [];
  const steps = (job && job.steps) || [];
  const e2eStep = findStep(steps, E2E_RUN);

  test('a. triggers are exactly schedule + workflow_dispatch + path-filtered pull_request', () => {
    const on = wf.on;
    expect(on && typeof on === 'object' && !Array.isArray(on)).toBe(true);
    expect(Object.keys(on).sort()).toEqual(['pull_request', 'schedule', 'workflow_dispatch']);
    const crons = asList(on.schedule || []).map((s) => s && s.cron);
    expect(crons.length).toBeGreaterThan(0);
    for (const c of crons) expect(typeof c === 'string' && c.trim().length > 0).toBe(true);
    const paths = asList((on.pull_request && on.pull_request.paths) || []);
    expect(paths).toEqual(expect.arrayContaining(['sample-app/**', WORKFLOW, GUARD]));
  });

  test('b. a job runs the sample-app E2E harness', () => {
    expect(jobId).toBeDefined();
    expect(e2eStep.run).toBe(E2E_RUN);
  });

  test('c. nothing neutralises the E2E job: no if: but always(), no continue-on-error', () => {
    const ifs = [];
    if ('if' in job && !isAlways(job.if)) ifs.push(`job ${jobId}: if: ${JSON.stringify(job.if)}`);
    steps.forEach((s, i) => {
      if ('if' in s && !isAlways(s.if)) ifs.push(`step ${s.name || i}: if: ${JSON.stringify(s.if)}`);
    });
    expect(ifs).toEqual([]);
    expect(job['continue-on-error']).toBeUndefined();
    expect(e2eStep['continue-on-error']).toBeUndefined();
  });

  test('d. the E2E job runs on a macOS runner', () => {
    expect(String(job['runs-on'])).toMatch(/^macos-/);
  });

  test('e. the E2E job is not a required check', () => {
    const { checks } = loadPolicy(fs.readFileSync(path.join(REPO_ROOT, REQUIRED_FILE), 'utf8'));
    const names = expandJobNames(job, jobId);
    expect(names.filter((n) => checks.includes(n))).toEqual([]);
  });

  test('f. MAUTO_BIN is the packed tarball installed into a prefix', () => {
    const e2eIndex = steps.indexOf(e2eStep);
    const packs = executedScripts(steps.slice(0, e2eIndex)).filter(
      (s) =>
        /\bnpm pack\b/.test(s) &&
        /\bnpm install\b[^\n]*--prefix\b/.test(s) &&
        /MAUTO_BIN=[^\n]*>>\s*"?\$GITHUB_ENV"?/.test(s),
    );
    expect(packs).toHaveLength(1);
    expect(executedScripts(steps).join('\n')).not.toMatch(/npm (i|install) -g\b/);
  });

  test('g. the E2E step selects the mobilecli engine', () => {
    expect((e2eStep.env || {}).E2E_ENGINE).toBe('mobilecli');
  });

  test('h. the artifact upload runs with if: always()', () => {
    const uploads = steps.filter((s) => /^actions\/upload-artifact@/.test(String(s.uses || '')));
    expect(uploads.length).toBeGreaterThan(0);
    for (const s of uploads) expect(isAlways(s.if)).toBe(true);
  });

  test('i. the simulator install step installs the Runner.app the build produces', () => {
    const build = steps.find((s) => BUILD_CMD.test(String(s.run || '')));
    expect(build).toBeDefined();
    // Steps run from the repo root unless they say otherwise, so the install
    // must name the build's output from there, exactly.
    const built = path.posix.join(build['working-directory'] || '.', BUILD_OUTPUT);
    const INSTALL = /^\s*xcrun simctl install\s+"\$UDID"\s+"?([^"\s]+)"?\s*$/;
    const installIndex = steps.findIndex((s) =>
      String(s.run || '')
        .split('\n')
        .some((l) => {
          const m = INSTALL.exec(l);
          return Boolean(m) && path.posix.normalize(m[1]) === built;
        }),
    );
    expect(installIndex).toBeGreaterThan(steps.indexOf(build));
    expect(installIndex).toBeLessThan(steps.indexOf(e2eStep));
  });
});
