'use strict';

// The shared helpers for every CI-wiring guard that parses a workflow file.
//
// #161 gave supply-chain-gate.test.js a `load()`, a `runs()` and a
// find-the-gate-step; #164 copied them into eslint-gate.test.js under new
// names; #186 was about to copy them a third time into release-gate.test.js.
// Three hand-maintained copies is the exact threshold at which the three doc
// corpora had already diverged before docs-corpus.js (#162) collapsed them —
// a guard's helpers are as much a drift surface as its corpus. The
// workflow-parsing guards (supply-chain, ESLint, release, required-checks)
// consume this module; the next one does not grow another private copy.
//
// Pure functions only, no jest globals in here, so the module stays
// test-runner-agnostic the same way docs-corpus.js is.

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const { REPO_ROOT } = require('./docs-corpus');

/**
 * Parse a YAML file at a repo-root-relative path — a workflow, dependabot
 * config, whatever the guards pin.
 *
 * @param {string} rel
 */
function loadWorkflow(rel) {
  return yaml.load(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
}

const WORKFLOW_DIR = '.github/workflows';

/**
 * Every workflow file of the repo, parsed, as `{ file, wf }` with `file`
 * repo-root-relative. The one enumeration: a guard that reads "all workflows"
 * calls this rather than listing the directory itself.
 *
 * @returns {{file: string, wf: object}[]}
 */
function allWorkflows() {
  return fs
    .readdirSync(path.join(REPO_ROOT, WORKFLOW_DIR))
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort()
    .map((f) => ({ file: `${WORKFLOW_DIR}/${f}`, wf: loadWorkflow(`${WORKFLOW_DIR}/${f}`) }));
}

/**
 * The steps of a parsed workflow, over all its jobs, that use `action` at any
 * ref (`uses: <action>@<ref>`).
 *
 * @param {object} workflow
 * @param {string} action e.g. `subosito/flutter-action`
 * @returns {object[]}
 */
function stepsUsing(workflow, action) {
  return Object.values((workflow && workflow.jobs) || {})
    .flatMap((job) => (job && job.steps) || [])
    .filter((step) => step && typeof step.uses === 'string' && step.uses.startsWith(`${action}@`));
}

/**
 * A list of steps' `run` commands in job order, `''` for steps that have none
 * (`uses:` steps), so indexOf/findIndex reasoning works on a flat array.
 *
 * @param {object[]} steps
 * @returns {string[]}
 */
function runs(steps) {
  return (steps || []).filter(Boolean).map((s) => s.run || '');
}

/**
 * Every shell script these steps execute, in step order: each step's `run:`
 * and, for actions that take their commands as an input (the Android emulator
 * runner's `with.script`), that input too. Steps with neither contribute
 * nothing, so a rule asking "does any executed script do X" never sees a
 * comment or a `uses:` step as executed text.
 *
 * @param {object[]} steps
 * @returns {string[]}
 */
function executedScripts(steps) {
  return (steps || []).filter(Boolean).flatMap((s) => {
    const out = [];
    if (typeof s.run === 'string') out.push(s.run);
    if (s.with && typeof s.with.script === 'string') out.push(s.with.script);
    return out;
  });
}

/**
 * Whether an `if:` condition is exactly `always()`, bare or wrapped in
 * `${{ }}` — the one condition that still runs a step after an earlier step
 * failed, which is when an artifact upload matters most.
 *
 * @param {string|undefined} cond
 * @returns {boolean}
 */
function isAlways(cond) {
  return /^\s*(\$\{\{\s*)?always\(\)(\s*\}\})?\s*$/.test(String(cond || ''));
}

/**
 * The step that runs exactly this command. Throws rather than returning
 * undefined, so a removed step fails the test with a named cause instead of a
 * TypeError one frame further from the real problem.
 *
 * @param {object[]} steps
 * @param {string} run
 */
function findStep(steps, run) {
  const step = (steps || []).filter(Boolean).find((s) => s.run === run);
  if (!step) throw new Error(`no step with run: "${run}" found`);
  return step;
}

/**
 * The job that owns a step running exactly this command, with its key under
 * `jobs:` (a check name and a neutraliser report need the id). A job-level
 * `continue-on-error` or `if:` neutralises every step in it without touching
 * the step itself, so both levels must be checked against the same target.
 *
 * @param {object} jobs
 * @param {string} run
 * @returns {{ id: string, job: object }}
 */
function findJobEntryWithRun(jobs, run) {
  const entry = Object.entries(jobs || {}).find(([, j]) => (j.steps || []).some((s) => s && s.run === run));
  if (!entry) throw new Error(`no job with a step running "${run}" found`);
  return { id: entry[0], job: entry[1] };
}

/**
 * The job that owns a step running exactly this command (findJobEntryWithRun
 * without the id).
 *
 * @param {object} jobs
 * @param {string} run
 */
function findJobWithRun(jobs, run) {
  return findJobEntryWithRun(jobs, run).job;
}

/**
 * Ways a job that is not a required check can read green without its work
 * running: an `if:` other than `always()` on the job or any step (`false`,
 * `${{ false }}`, `0`, ...), or a `continue-on-error` on the job or any step.
 * required-checks.test.js has its own, stricter rule (an allowlisted job `if:`,
 * no step `if:` at all), because a required job is judged differently.
 *
 * @param {string} id   the job's key under `jobs:`
 * @param {object} job
 * @returns {string[]}
 */
function neutraliserProblems(id, job) {
  const problems = [];
  if ('if' in job && !isAlways(job.if)) problems.push(`job ${id}: if: ${JSON.stringify(job.if)}`);
  if ('continue-on-error' in job) problems.push(`job ${id}: continue-on-error`);
  (job.steps || []).filter(Boolean).forEach((s, i) => {
    if ('if' in s && !isAlways(s.if)) problems.push(`step ${s.name || i}: if: ${JSON.stringify(s.if)}`);
    if ('continue-on-error' in s) problems.push(`step ${s.name || i}: continue-on-error`);
  });
  return problems;
}

/**
 * The job's check names (matrix-expanded) that are in this required list — for
 * a workflow that must never be a required check.
 *
 * @param {object} job
 * @param {string} id
 * @param {string[]} checks
 * @returns {string[]}
 */
function requiredNames(job, id, checks) {
  return expandJobNames(job, id).filter((n) => checks.includes(n));
}

/**
 * The one job, across these already-loaded workflows, whose check-run names
 * include `name` (#249). Same principle as findStep: throws a named error
 * unless there is exactly one, listing what it found — zero producers is a
 * renamed job, two is a check whichever job reports first can satisfy, and
 * destructuring a list of either would fail as a TypeError or check only the
 * first.
 *
 * @param {{ file: string, wf: object }[]} workflows
 * @param {string} name
 * @returns {{ file: string, id: string, wf: object, job: object }}
 */
function findProducer(workflows, name) {
  const found = workflows.flatMap(({ file, wf }) =>
    Object.entries((wf && wf.jobs) || {})
      .filter(([id, job]) => expandJobNames(job, id).includes(name))
      .map(([id, job]) => ({ file, id, wf, job })),
  );
  if (found.length === 0) throw new Error(`no job in any workflow reports check "${name}"`);
  if (found.length > 1) {
    const where = found.map((p) => `${p.file}#${p.id}`).join(', ');
    throw new Error(`${found.length} jobs report check "${name}": ${where}`);
  }
  return found[0];
}

/**
 * `needs:` accepts a single job id or a list; normalise to the list.
 *
 * @param {string|string[]} needs
 * @returns {string[]}
 */
function asList(needs) {
  return Array.isArray(needs) ? needs : [needs];
}

const EXPRESSION = /\$\{\{\s*(.*?)\s*\}\}/g;
const MATRIX_REF = /^matrix\.([A-Za-z_][A-Za-z0-9_-]*)$/;

/**
 * The check-run names a job reports (#249): its `name`, or its id when it has
 * none, with every `${{ matrix.<key> }}` expanded over the cartesian product
 * of the job's `strategy.matrix` arrays, in matrix key order.
 *
 * Loud over clever: anything whose reported name GitHub computes rather than
 * the YAML spelling out throws with a named cause — `include`/`exclude`, a
 * matrix built from an expression, a referenced key that is absent or not an
 * array of scalars, a matrix key the name leaves out (GitHub would append its
 * value as `name (v)`), and any other `${{ }}` expression. A required check
 * name derived by guessing is the forever-pending check this exists to stop.
 *
 * @param {object} job
 * @param {string} id   the job's key under `jobs:`
 * @returns {string[]}
 */
function expandJobNames(job, id) {
  const name = job.name == null ? id : String(job.name);
  const matrix = job.strategy && job.strategy.matrix;
  if (matrix != null && (typeof matrix !== 'object' || Array.isArray(matrix))) {
    throw new Error(`job "${id}": strategy.matrix is not a map of arrays: ${JSON.stringify(matrix)}`);
  }
  for (const key of ['include', 'exclude']) {
    if (matrix && key in matrix) throw new Error(`job "${id}": matrix ${key} is not supported`);
  }

  const refs = [...name.matchAll(EXPRESSION)].map(([, expr]) => {
    const m = MATRIX_REF.exec(expr);
    if (!m) throw new Error(`job "${id}": unsupported expression in name: \${{ ${expr} }}`);
    const values = matrix && matrix[m[1]];
    if (!Array.isArray(values) || values.some((v) => v === null || typeof v === 'object')) {
      throw new Error(`job "${id}": name references matrix.${m[1]}, which is not an array of scalars`);
    }
    return m[1];
  });
  for (const key of Object.keys(matrix || {})) {
    if (!refs.includes(key)) {
      throw new Error(`job "${id}": matrix key "${key}" is not in the job name; spell it out`);
    }
  }

  // Cartesian product of the matrix, then substitute into the name.
  const combos = Object.entries(matrix || {}).reduce(
    (acc, [key, values]) => acc.flatMap((c) => values.map((v) => ({ ...c, [key]: v }))),
    [{}],
  );
  return combos.map((c) => name.replace(EXPRESSION, (_, expr) => String(c[MATRIX_REF.exec(expr)[1]])));
}

module.exports = {
  loadWorkflow,
  allWorkflows,
  stepsUsing,
  runs,
  executedScripts,
  isAlways,
  findStep,
  findJobWithRun,
  findJobEntryWithRun,
  neutraliserProblems,
  requiredNames,
  findProducer,
  asList,
  expandJobNames,
};
