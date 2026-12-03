'use strict';

// tests/lint/upstream-watch-workflow.test.js
//
// #405: `.github/workflows/upstream-watch.yml` runs scripts/upstream-watch.js
// weekly and on demand, and opens an issue here when a tracked upstream issue
// closes. It runs rarely and nobody watches it, so a quietly neutralised
// watcher would read green for months while a workaround outlived its bug —
// #264's `if: false` on the `Test` job left its guard passing 61/61. So its
// wiring is pinned. Fail when:
//
//   a. the triggers are not exactly `schedule` (with a cron) +
//      `workflow_dispatch` with a boolean `dry_run` input: never
//      `pull_request` or `push`, since the watcher must never fail an
//      unrelated PR.
//   b. the permissions grant more than `contents: read` + `issues: write`
//      (top level or job level), or the job lacks `issues: write`.
//   c. the token the step hands the script is not the default
//      GITHUB_TOKEN (`secrets.GITHUB_TOKEN` or `github.token`).
//   d. no job runs `node scripts/upstream-watch.js` (with `$DRY_RUN`, which
//      is `--dry-run` only when the dispatch input asks for it).
//   e. an `if:` other than `always()` or a `continue-on-error` sits on that
//      job or any of its steps.
//   f. the job's check name (matrix-expanded) is in
//      `.github/required-checks.json`.
//
// Each rule is a small pure predicate, fed the real workflow and a synthetic
// one that must fail, so the guard is proven to bite.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');
const { loadWorkflow, asList, isAlways, expandJobNames } = require('./workflow-guard');
const { loadPolicy } = require('../../scripts/apply-ruleset');

const WORKFLOW = '.github/workflows/upstream-watch.yml';
const REQUIRED_FILE = '.github/required-checks.json';
const RUN = /^\s*node scripts\/upstream-watch\.js(\s+\$DRY_RUN)?\s*$/;
const DRY_RUN = "${{ inputs.dry_run && '--dry-run' || '' }}";
const TOKENS = ['${{ secrets.GITHUB_TOKEN }}', '${{ github.token }}'];
const ALLOWED = { contents: 'read', issues: 'write' };

const clone = (o) => JSON.parse(JSON.stringify(o));

// --- pure predicates -------------------------------------------------------

function triggerProblems(wf) {
  const on = wf.on;
  if (!on || typeof on !== 'object' || Array.isArray(on)) return ['`on:` is not a map'];
  const problems = [];
  const keys = Object.keys(on).sort();
  if (JSON.stringify(keys) !== JSON.stringify(['schedule', 'workflow_dispatch'])) {
    problems.push(`triggers are ${keys.join(', ')}, want schedule + workflow_dispatch`);
  }
  const crons = asList(on.schedule || []).map((s) => s && s.cron);
  if (crons.length === 0 || crons.some((c) => typeof c !== 'string' || !c.trim())) problems.push('schedule has no cron');
  const input = on.workflow_dispatch && on.workflow_dispatch.inputs && on.workflow_dispatch.inputs.dry_run;
  if (!input || input.type !== 'boolean') problems.push('workflow_dispatch has no boolean dry_run input');
  return problems;
}

/** A permissions block that grants anything outside ALLOWED. */
function grantProblems(perms, where) {
  if (perms === undefined) return [];
  if (typeof perms === 'string') return [`${where} permissions: ${perms}`];
  return Object.entries(perms || {})
    .filter(([k, v]) => v !== 'none' && !(k in ALLOWED && (v === ALLOWED[k] || (ALLOWED[k] === 'write' && v === 'read'))))
    .map(([k, v]) => `${where} grants ${k}: ${v}`);
}

function permissionProblems(wf, jobId) {
  const job = wf.jobs[jobId];
  const problems = [...grantProblems(wf.permissions, 'workflow'), ...grantProblems(job.permissions, `job ${jobId}`)];
  if (wf.permissions === undefined && job.permissions === undefined) problems.push('no permissions block: the default token scope applies');
  const effective = job.permissions !== undefined ? job.permissions : wf.permissions;
  if (!effective || effective.issues !== 'write') problems.push(`job ${jobId} lacks issues: write`);
  return problems;
}

/** The job and step running the watcher. `null` when none does. */
function findWatcher(wf) {
  for (const [id, job] of Object.entries(wf.jobs || {})) {
    const step = (job.steps || []).find((s) => s && typeof s.run === 'string' && RUN.test(s.run));
    if (step) return { id, job, step };
  }
  return null;
}

function stepProblems(found) {
  if (!found) return ['no job runs node scripts/upstream-watch.js'];
  const env = found.step.env || {};
  const problems = [];
  if (!TOKENS.includes(env.GITHUB_TOKEN)) problems.push(`GITHUB_TOKEN is ${JSON.stringify(env.GITHUB_TOKEN)}, want the default token`);
  if (/\$DRY_RUN/.test(found.step.run) && env.DRY_RUN !== DRY_RUN) {
    problems.push(`DRY_RUN is ${JSON.stringify(env.DRY_RUN)}, want ${DRY_RUN}`);
  }
  return problems;
}

function neutraliserProblems(found) {
  if (!found) return ['no watcher job'];
  const { id, job } = found;
  const problems = [];
  if ('if' in job && !isAlways(job.if)) problems.push(`job ${id}: if: ${JSON.stringify(job.if)}`);
  if ('continue-on-error' in job) problems.push(`job ${id}: continue-on-error`);
  (job.steps || []).forEach((s, i) => {
    if ('if' in s && !isAlways(s.if)) problems.push(`step ${s.name || i}: if: ${JSON.stringify(s.if)}`);
    if ('continue-on-error' in s) problems.push(`step ${s.name || i}: continue-on-error`);
  });
  return problems;
}

function requiredProblems(found, checks) {
  if (!found) return ['no watcher job'];
  return expandJobNames(found.job, found.id)
    .filter((n) => checks.includes(n))
    .map((n) => `check "${n}" is required`);
}

// --- the real workflow ------------------------------------------------------

const wf = loadWorkflow(WORKFLOW);
const watcher = findWatcher(wf);
const { checks } = loadPolicy(fs.readFileSync(path.join(REPO_ROOT, REQUIRED_FILE), 'utf8'));

describe('upstream-watch workflow (#405)', () => {
  test('a. triggers are exactly schedule + workflow_dispatch with a boolean dry_run', () => {
    expect(triggerProblems(wf)).toEqual([]);
  });

  test('b. permissions are at most contents: read + issues: write, and the job has issues: write', () => {
    expect(watcher).not.toBeNull();
    expect(permissionProblems(wf, watcher.id)).toEqual([]);
  });

  test('c+d. a job runs the watcher with the default token', () => {
    expect(stepProblems(watcher)).toEqual([]);
  });

  test('e. nothing neutralises the watcher job', () => {
    expect(neutraliserProblems(watcher)).toEqual([]);
  });

  test('f. the watcher is not a required check', () => {
    expect(requiredProblems(watcher, checks)).toEqual([]);
  });
});

describe('the predicates bite', () => {
  const mutate = (fn) => {
    const w = clone(wf);
    fn(w);
    return w;
  };

  test.each([
    ['a pull_request trigger', (w) => (w.on.pull_request = null)],
    ['a push trigger', (w) => (w.on.push = { branches: ['main'] })],
    ['no schedule', (w) => delete w.on.schedule],
    ['a schedule without a cron', (w) => (w.on.schedule = [{}])],
    ['no dry_run input', (w) => delete w.on.workflow_dispatch.inputs],
    ['a string dry_run input', (w) => (w.on.workflow_dispatch.inputs.dry_run.type = 'string')],
  ])('triggers: %s', (_label, fn) => {
    expect(triggerProblems(mutate(fn)).length).toBeGreaterThan(0);
  });

  test.each([
    ['issues: write dropped', (w) => delete w.jobs[watcher.id].permissions.issues],
    ['contents: write', (w) => (w.jobs[watcher.id].permissions.contents = 'write')],
    ['pull-requests: write', (w) => (w.jobs[watcher.id].permissions['pull-requests'] = 'write')],
    ['write-all at top level', (w) => (w.permissions = 'write-all')],
    ['no permissions anywhere', (w) => {
      delete w.permissions;
      delete w.jobs[watcher.id].permissions;
    }],
  ])('permissions: %s', (_label, fn) => {
    expect(permissionProblems(mutate(fn), watcher.id).length).toBeGreaterThan(0);
  });

  test.each([
    ['a PAT', (s) => (s.env.GITHUB_TOKEN = '${{ secrets.MY_PAT }}')],
    ['no token', (s) => delete s.env.GITHUB_TOKEN],
    ['DRY_RUN always on', (s) => (s.env.DRY_RUN = '--dry-run')],
  ])('step: %s', (_label, fn) => {
    const w = mutate(() => {});
    const found = findWatcher(w);
    fn(found.step);
    expect(stepProblems(found).length).toBeGreaterThan(0);
  });

  test('step: the script is not run', () => {
    const w = mutate((x) => {
      for (const s of x.jobs[watcher.id].steps) if (s.run) s.run = 'echo skipped';
    });
    expect(stepProblems(findWatcher(w))).toEqual(['no job runs node scripts/upstream-watch.js']);
  });

  test.each([
    ['job if: false', (j) => (j.if = false)],
    ['step if: ${{ false }}', (j) => (j.steps[j.steps.length - 1].if = '${{ false }}')],
    ['job continue-on-error', (j) => (j['continue-on-error'] = true)],
    ['step continue-on-error', (j) => (j.steps[j.steps.length - 1]['continue-on-error'] = true)],
  ])('neutraliser: %s', (_label, fn) => {
    const w = mutate((x) => fn(x.jobs[watcher.id]));
    expect(neutraliserProblems(findWatcher(w)).length).toBeGreaterThan(0);
  });

  test('required: the job name listed as a required check', () => {
    expect(requiredProblems(watcher, [...checks, ...expandJobNames(watcher.job, watcher.id)]).length).toBeGreaterThan(0);
  });
});
