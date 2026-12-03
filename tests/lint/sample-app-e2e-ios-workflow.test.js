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
//   f. in this leg or the Android leg, MAUTO_BIN does not come from
//      `scripts/install-packed-mauto.sh` (the repo's one pack-and-install,
//      shared with scripts/pack-smoke.sh) before the E2E step, or a step
//      installs mauto globally: the legs test the shipped tarball, not npm
//      latest or the checkout.
//   g. the E2E step's env does not set `E2E_ENGINE: mobilecli` (the legacy
//      engine covers Android and real iOS devices, not simulators).
//   h. the artifact upload step loses `if: always()`.
//   i. the simulator install step does not install the `Runner.app` the
//      build step produces.
//   j. the simulator selection (the `UDID=` jq program through `bootstatus`)
//      differs from showcase-replay.yml's iOS job. That workflow is written to
//      be copied whole into other repos, so it cannot call a shared script;
//      the two copies are pinned equal here instead.
//   k. the E2E step's env does not set `E2E_RETRIES: '1'` (a hosted macOS
//      runner's engine timeout is retried once and reported FLAKY), or the
//      Android leg sets E2E_RETRIES anywhere (workflow, job or step env, or a
//      script): a retry there would hide an Android flake.
//   l. no step between the simulator install and the E2E warms the simulator
//      up with one app launch and terminate, the same three commands as
//      showcase-replay.yml's warm-up: without it the first scenario's launch
//      hung in mobile_terminate_app on a fresh runner simulator (#404).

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
const ANDROID_WORKFLOW = '.github/workflows/sample-app-e2e-android.yml';
const SHOWCASE_WORKFLOW = '.github/workflows/showcase-replay.yml';
const E2E_RUN = 'node sample-app/scripts/run-e2e.mjs';
const INSTALL_SCRIPT = './scripts/install-packed-mauto.sh';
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

  test.each([WORKFLOW, ANDROID_WORKFLOW])('f. %s takes MAUTO_BIN from the one pack-and-install script', (file) => {
    // The Android leg runs the E2E inside the emulator action's `with.script`,
    // so the E2E step is found through executedScripts, not `run:` alone.
    const runsE2e = (step) => executedScripts([step]).some((sc) => sc.includes(E2E_RUN));
    const legJob = Object.values(loadWorkflow(file).jobs || {}).find((j) => (j.steps || []).some(runsE2e));
    expect(legJob).toBeDefined();
    const legSteps = legJob.steps;
    const before = legSteps.slice(0, legSteps.findIndex(runsE2e));
    const installs = executedScripts(before).filter(
      (s) =>
        s.split('\n').some((l) => new RegExp(`^\\s*MAUTO_BIN="\\$\\(${INSTALL_SCRIPT.replace(/\./g, '\\.')}\\s`).test(l)) &&
        /^\s*echo "MAUTO_BIN=\$MAUTO_BIN" >> "\$GITHUB_ENV"\s*$/m.test(s),
    );
    expect(installs).toHaveLength(1);
    const all = executedScripts(legSteps).join('\n');
    expect(all).not.toMatch(/npm (i|install) -g\b/);
    expect(all).not.toMatch(/\bnpm pack\b/);
    expect(fs.existsSync(path.join(REPO_ROOT, INSTALL_SCRIPT))).toBe(true);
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

  test('j. the simulator selection is the same text as showcase-replay.yml\'s', () => {
    const selection = (steps_) => {
      const script = executedScripts(steps_).find((sc) => /xcrun simctl bootstatus/.test(sc));
      expect(script).toBeDefined();
      const lines = script.split('\n');
      const from = lines.findIndex((l) => /^\s*UDID="\$\(xcrun simctl list/.test(l));
      const to = lines.findIndex((l) => /xcrun simctl bootstatus/.test(l));
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeGreaterThan(from);
      return lines.slice(from, to + 1).map((l) => l.trim());
    };
    const showcase = loadWorkflow(SHOWCASE_WORKFLOW).jobs.ios.steps;
    expect(selection(steps)).toEqual(selection(showcase));
  });

  test("k. the iOS E2E step retries an engine timeout once; the Android leg never retries", () => {
    expect((e2eStep.env || {}).E2E_RETRIES).toBe('1');
    const android = loadWorkflow(ANDROID_WORKFLOW);
    const envs = [android.env];
    for (const j of Object.values(android.jobs || {})) {
      envs.push(j.env);
      for (const st of j.steps || []) envs.push(st.env, st.with);
    }
    const setters = envs.filter((e) => e && typeof e === 'object' && 'E2E_RETRIES' in e);
    expect(setters).toEqual([]);
    const scripts = Object.values(android.jobs || {}).flatMap((j) => executedScripts(j.steps || []));
    expect(scripts.filter((sc) => /\bE2E_RETRIES\b/.test(sc))).toEqual([]);
  });

  test('l. the simulator is warmed up with one launch between the install and the E2E, as showcase does', () => {
    const WARM = /^\s*xcrun simctl (launch booted|terminate booted) "\$BUNDLE_ID"|^\s*sleep \d+\s*$/;
    const warmLines = (sc) => sc.split('\n').filter((l) => WARM.test(l)).map((l) => l.trim());
    const installIndex = steps.findIndex((st) => /xcrun simctl install /.test(String(st.run || '')));
    const e2eIndex = steps.indexOf(e2eStep);
    const warm = steps
      .slice(installIndex + 1, e2eIndex)
      .map((st) => warmLines(String(st.run || '')))
      .find((ls) => ls.length > 0);
    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(warm).toBeDefined();
    const showcaseWarm = loadWorkflow(SHOWCASE_WORKFLOW)
      .jobs.ios.steps.map((st) => warmLines(String(st.run || '')))
      .find((ls) => ls.length > 0);
    expect(showcaseWarm).toHaveLength(3);
    expect(warm).toEqual(showcaseWarm);
  });
});
