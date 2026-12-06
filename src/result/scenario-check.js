'use strict';

// Whether what a run recorded belongs to the scenario it claims (#275).
// Shared by `result finalize --scenario`.

const { flattenSteps } = require('../scenario/steps');
const { subscenariosUsed } = require('../scenario/expand');
const { isPlainObject } = require('../util/is-plain-object');

const unique = (values) => [...new Set(values)];

// Every id the recorded run names that the scenario does not, as readable
// problem strings; empty when the result is consistent with the scenario. A
// recorded scenario_id of null (a run recorded without --scenario-id) is not
// compared. Steps are matched against the whole step tree, sub_steps included.
function crossCheck(recorded, scenario) {
  const problems = [];
  if (recorded.scenario_id != null && recorded.scenario_id !== scenario.scenario_id) {
    problems.push(`the run recorded scenario_id "${recorded.scenario_id}" but the scenario is "${scenario.scenario_id}"`);
  }
  const stepIds = new Set(flattenSteps(scenario).map(({ step }) => step.id));
  // `glight run` records each precondition device_action as `precondition_<n>`
  // (1-based position in preconditions.device_actions).
  const setup = scenario.preconditions && scenario.preconditions.device_actions;
  if (Array.isArray(setup)) setup.forEach((_, i) => stepIds.add(`precondition_${i + 1}`));
  for (const id of unique(recorded.steps.map((s) => s.step_id))) {
    if (!stepIds.has(id)) problems.push(`step "${id}" is not in the scenario`);
  }
  const assertionIds = new Set((scenario.assertions || []).map((a) => a.id));
  for (const id of unique(recorded.assertions.map((a) => a.assertion_id))) {
    if (!assertionIds.has(id)) problems.push(`assertion "${id}" is not in the scenario`);
  }
  return problems;
}

// What changed between the subscenarios a run recorded (`executor.subscenarios`,
// absent for a run that reached none) and the ones the scenario reaches now
// (subscenariosUsed, #451): `{ scenario_file, subscenarios }`, `subscenarios`
// as `{ subscenario_id, change }` (`changed` or `added` in the scenario's
// order, then `removed` in the recorded order). `scenario_file` is true when
// no subscenario differs (then the file itself must have changed) and null
// when one does: the combined hash cannot tell whether the file changed too,
// so it is reported unknown rather than guessed false.
function changedSince(executor, scenario) {
  const listed = Array.isArray(executor.subscenarios) ? executor.subscenarios : [];
  const before = new Map(listed
    .filter((s) => isPlainObject(s) && typeof s.subscenario_id === 'string')
    .map((s) => [s.subscenario_id, s.sha256]));
  const now = subscenariosUsed(scenario);
  const nowIds = new Set(now.map((s) => s.subscenario_id));
  const subscenarios = [
    ...now.filter((s) => !before.has(s.subscenario_id) || before.get(s.subscenario_id) !== s.sha256)
      .map((s) => ({ subscenario_id: s.subscenario_id, change: before.has(s.subscenario_id) ? 'changed' : 'added' })),
    ...[...before.keys()].filter((id) => !nowIds.has(id)).map((id) => ({ subscenario_id: id, change: 'removed' })),
  ];
  return { scenario_file: subscenarios.length === 0 ? true : null, subscenarios };
}

// changedSince's result as the refusal's message names it.
function describeChanged({ scenario_file: scenarioFile, subscenarios }) {
  if (scenarioFile) return 'the scenario file changed';
  return subscenarios.map((s) => `subscenario "${s.subscenario_id}" ${s.change}`).join(', ');
}

// Why a recorded run cannot be finalized against a loaded scenario
// (`{scenario, sha256}`, from loadScenario), as `{message, hint, data}`, or
// null when it can. A scenario whose hash differs from the one the run
// recorded was edited since (the hash covers every subscenario it reaches,
// so editing one of those counts): refused first, since checking ids against
// a different file proves nothing, naming what changed (changedSince). Then
// every recorded id must be the scenario's (crossCheck).
function scenarioMismatch(recorded, { scenario, sha256 }) {
  const recordedSha = recorded.executor && recorded.executor.scenario_sha256;
  if (recordedSha && recordedSha !== sha256) {
    const changed = changedSince(recorded.executor, scenario);
    return {
      message: `the scenario changed since the run: ${describeChanged(changed)}`,
      hint: `The run was recorded against ${recorded.executor.scenario_path} (sha256 ${recordedSha}); finalize with that file, or re-run the scenario.`,
      data: { recorded_sha256: recordedSha, scenario_sha256: sha256, changed },
    };
  }
  const problems = crossCheck(recorded, scenario);
  if (problems.length === 0) return null;
  return {
    message: `the run does not match the scenario: ${problems.length} problem(s)`,
    hint: 'See data.problems. Pass the scenario this run executed, or fix the recorded ids; nothing was written.',
    data: { problems },
  };
}

// The reverse of crossCheck (#335): what the scenario declares that the run
// never recorded, in document order: `{steps, assertions}`, steps as ids and
// assertions as `{assertion_id, step_id, type}` (the shape pendingAssertions
// in src/result/pending-hint.js gives, `step_id` the assertion's `after_step`),
// so every consumer prints a record line without looking back into the
// scenario. A run that stopped after its last record would otherwise derive
// `passed` from what little it holds.
//
// Declared steps are `precondition_<n>` (one per device_action, as `glight run`
// records them) then the whole step tree. A step counts as recorded when it,
// an ancestor or a descendant has a record: the runner records only top-level
// steps and carries their sub-steps in `sub_steps_executed`, while an agent
// may record sub-steps one by one. A sub-step whose parent has no record and
// that has none of its own stays unrecorded, even when a sibling has one.
// Preconditions have no tree, so only their own id covers them.
//
// No step is exempt for a reason: the runner records every step it reaches,
// a false condition or an optional miss as `skipped`, and evaluates the
// assertions after each; it stops early only on a failed step or one needing
// an agent, whose run is already decided `failed` or `incomplete`.
function unrecordedEntries(recorded, scenario) {
  const stepIds = new Set(recorded.steps.map((s) => s.step_id));
  const setup = scenario.preconditions && scenario.preconditions.device_actions;
  const preconditions = (Array.isArray(setup) ? setup : [])
    .map((_, i) => `precondition_${i + 1}`)
    .filter((id) => !stepIds.has(id));

  const tree = flattenSteps(scenario);
  const recordedPaths = tree.filter(({ step }) => stepIds.has(step.id)).map(({ path }) => path);
  const within = (inner, outer) => inner === outer || inner.startsWith(`${outer}.`);
  const covered = (path) => recordedPaths.some((p) => within(path, p) || within(p, path));
  const steps = tree.filter(({ path }) => !covered(path)).map(({ step }) => step.id);

  const assertionIds = new Set(recorded.assertions.map((a) => a.assertion_id));
  const assertions = (scenario.assertions || [])
    .filter((a) => !assertionIds.has(a.id))
    .map((a) => ({ assertion_id: a.id, step_id: a.after_step, type: a.type }));
  return { steps: [...preconditions, ...steps], assertions };
}

// Whether an unrecordedEntries list names anything; null-safe, since only
// `result finalize --scenario` has one.
const hasUnrecorded = (unrecorded) =>
  Boolean(unrecorded) && unrecorded.steps.length + unrecorded.assertions.length > 0;

// The unrecorded entries named for a message or hint:
// `steps tap, confirm; assertions shown`.
function describeUnrecorded({ steps, assertions }) {
  return [
    steps.length ? `steps ${steps.join(', ')}` : null,
    assertions.length ? `assertions ${assertions.map((a) => a.assertion_id).join(', ')}` : null,
  ].filter(Boolean).join('; ');
}

module.exports = { crossCheck, scenarioMismatch, unrecordedEntries, hasUnrecorded, describeUnrecorded };
