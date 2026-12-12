'use strict';

// Pure helpers for the #524 benchmark harness (bench.mjs). No I/O here except
// promptPath, which only builds a path. Tested by
// tests/unit/case-study/benchmark-lib.test.js.
//
// Contract:
//   FLOWS                 per flow: the app package, the scenario id the glight
//                         arm is asked to save (the maestro arm's flow file is
//                         named after it too), and the prompt file per arm. A
//                         flow without a prompt for an arm cannot run that arm.
//   MODEL, BUDGET_USD     the pinned model id and the per-run cost cap.
//   ARMS                  the arms bench.mjs runs: 'glight', 'raw', 'maestro'.
//   MAESTRO               the pinned Maestro release the maestro arm installs:
//                         { version, url (the release zip), sha256 }.
//   maestroFlowPath(flow) .maestro/<scenario id>.yaml: where the maestro arm
//                         saves its flow, relative to the project.
//   claudeArgs(...)       argv for `claude` (headless, stream-json, bare,
//                         strict MCP config, capped, permissions per arm).
//   streamEvents(text)    the object events of stream-json text, one per
//                         line; blank, unparsable and non-object lines are
//                         skipped.
//   parseStream(text)     { init, result } from Claude Code's stream-json
//                         output; unparsable lines are skipped, the last
//                         result event wins.
//   isolationProblems     what in the init event shows the run is not
//                         isolated; [] means clean: billed through the API
//                         key, the arm's one MCP server and no other, that
//                         server `connected` when the event gives a status,
//                         and glight-generate on the glight arm and no glight
//                         skill on any other. bench.mjs kills the run when it
//                         is not.
//   rawVerdict(text)      'pass' | 'fail' | null from the last
//                         `RESULT: PASS|FAIL` line.
//   budgetCapped(result)  the result's subtype names the budget.
//   parseCalls(tsv)       the glight shim's log: start<TAB>end<TAB>exit<TAB>argv.
//   firstGreenRun(calls)  earliest end of a `run` call that exited 0, or null.
//   firstGreenFlow(timedEvents, flowPath)
//                         timedEvents is [{ t, ev }]: each stream-json event
//                         with its arrival time (epoch seconds). The earliest
//                         t of a tool_result that is not an error (nor a
//                         Maestro result saying success false) for a tool_use
//                         that ran the saved flow: mcp__maestro__run with the
//                         flow in input.files, or a Bash `maestro ... test` on
//                         it. A path matches when it is flowPath or ends in
//                         /flowPath. null when there is none.
//   runFileName(...)      <arm>-<flow>-<rep>.json.
//   scenarioFileName(...) <arm>-<flow>-<rep>.scenario.json: the copy of the
//                         saved scenario bench.mjs writes beside the run file.
//   scrubPaths(v, map)    deep copy of v with every string occurrence of each
//                         map key (a local path) replaced by its value, longest
//                         key first, so run files carry no local paths.
//   flowFileName(...)     <arm>-<flow>-<rep>.flow.yaml: the copy of the maestro
//                         arm's saved flow bench.mjs writes beside the run file.
//   scenarioReps(files, flow), flowReps(files, flow)
//                         the reps of the glight arm's scenarioFileName (the
//                         maestro arm's flowFileName) among file names,
//                         ascending: what replay.mjs replays.
//   SAVED_TESTS[arm]      per replaying arm (glight, maestro), the test it
//                         saves: projectPath(flow) (where in the project:
//                         .glight/scenarios/<scenario id>.json, maestroFlowPath), fileName(...) (the copy beside the
//                         run file: scenarioFileName, flowFileName), reps(files,
//                         flow) (scenarioReps, flowReps) and versionOf(run file)
//                         -> { version } of the tool a replay installs, or
//                         { problem } (glight: the run's glight_version, which
//                         must be set; maestro: its maestro_version, which must
//                         be MAESTRO.version), and ttftLabels { install, test }:
//                         where aggregate.js says its time to first test starts
//                         and what run ends it. Its keys are the replaying arms
//                         in bench.mjs, replay.mjs and aggregate.js.
//   replayingOutcome({ agentGreen, aborted, saved, replay })
//                         the outcome of a run on a replaying arm. agentGreen
//                         is the agent's first green run of the saved test
//                         (epoch seconds) or null; saved, whether the test was
//                         saved; replay() runs it once and returns { status,
//                         seconds, green } (green: when it went green). The
//                         harness replays only when the agent never ran it
//                         green, the run was not aborted and the test exists.
//                         Returns { replayExit (0 when the agent ran it green,
//                         null when nothing ran), replaySeconds, green }.
//   replayFileName(...)   under <out>/replays/: <flow>-<rep>.json on the glight
//                         arm (the names the first replays were committed
//                         under), <arm>-<flow>-<rep>.json on any other.
//   runEnvelopeOutcome(stdout)
//                         { envelope_ok, run_status } from `glight run`'s
//                         envelope (ok, data.status); null for what is absent
//                         or when stdout is not JSON.
//   replayRecord(...)     the replay file, schema 1 (see replay.mjs); arm is
//                         'glight' or 'maestro', and source_run names that
//                         arm's run file.
//   REPEAT_REPLAYS_DIR, REPEAT_PLAN, REPEAT_TIMEOUT_S, parsePlan(text), repeatReplayFileName(...),
//   REPEAT_HANG_SUFFIX, hangRecord(...)
//                         the repeat replays (repeat-replay.mjs, #528), under
//                         <results>/REPEAT_REPLAYS_DIR/. A plan is blocks
//                         `[<count>x](<arm>:<rep>,...)` joined by commas;
//                         parsePlan expands it to [{ arm, rep }] in run order
//                         (arm: a SAVED_TESTS key, rep >= 1) and throws on
//                         anything else. REPEAT_PLAN is the order the
//                         committed set ran in; REPEAT_TIMEOUT_S (180) its
//                         hard timeout per replay, in seconds. A record is named
//                         <NN>-<arm>-<flow>-<rep>.json (NN: its 1-based place
//                         in the plan, zero-padded to at least 2 digits and
//                         to the plan's length); a replay killed at the
//                         timeout writes <NN>-<arm>-<flow>-<rep>.hang.json,
//                         hangRecord: { schema: 1, kind: 'replay-hang', arm,
//                         flow, rep, timeout_s, started_at }.
//   round1(x)             x rounded to 0.1 (seconds in run and replay files);
//                         null and undefined stay null.

const path = require('path');

const FLOWS = Object.freeze({
  watchlist: Object.freeze({
    package: 'io.github.sh3lan93.mobileautomator.showcase',
    scenarioId: 'watchlist_add_remove',
    prompts: Object.freeze({
      glight: 'prompts/glight-watchlist.md',
      raw: 'prompts/raw-watchlist.md',
      maestro: 'prompts/maestro-watchlist.md',
    }),
  }),
  notesnook: Object.freeze({
    package: 'com.streetwriters.notesnook',
    scenarioId: 'create_note',
    prompts: Object.freeze({ glight: 'prompts/glight-notesnook.md' }),
  }),
});

const MODEL = 'claude-sonnet-5-5';
const BUDGET_USD = 5;

// The raw arm runs in don't-ask mode with only mobile-mcp's tools (no shell).
// The glight arm runs with every permission granted (bypassPermissions): the
// pilot showed an allow-list cannot keep up with the compound shell commands
// the agent writes, and one denial makes a headless agent stop. That equals a
// user approving every prompt. Driving the device around glight is caught
// afterwards by deviceShellCommands, which fails the run (user decision,
// 2026-12-11).
const ALLOWED_TOOLS = Object.freeze({
  raw: Object.freeze(['mcp__mobile-mcp__*', 'Read', 'Write', 'Glob', 'Grep']),
});
const ARMS = Object.freeze(['glight', 'raw', 'maestro']);

// The MCP server each arm must see, and nothing else.
const EXPECTED_SERVER = Object.freeze({ glight: 'glight', raw: 'mobile-mcp', maestro: 'maestro' });

// The Maestro release the maestro arm installs into each run's temp root,
// checked against the release's own sha256 (user decision, 2026-12-12).
const MAESTRO = Object.freeze({
  version: '2.13.0',
  url: 'https://github.com/mobile-dev-inc/Maestro/releases/download/cli-2.13.0/maestro.zip',
  sha256: 'ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff',
});

function scenarioIdOf(flow) {
  const f = FLOWS[flow];
  if (!f) throw new Error(`unknown flow: ${flow}`);
  return f.scenarioId;
}

const maestroFlowPath = (flow) => `.maestro/${scenarioIdOf(flow)}.yaml`;

const GLIGHT_SKILL = 'glight-generate';

function promptPath(flow, arm) {
  const f = FLOWS[flow];
  if (!f) throw new Error(`unknown flow: ${flow}`);
  const rel = f.prompts[arm];
  if (!rel) throw new Error(`flow ${flow} has no prompt for arm ${arm}`);
  return path.join(__dirname, rel);
}

function claudeArgs({ arm, prompt, mcpConfigPath, projectDir }) {
  if (!ARMS.includes(arm)) throw new Error(`unknown arm: ${arm}`);
  // --bare skips project-level skills and commands; --add-dir loads the ones
  // `glight init` wrote, which the quick-start path needs (verified with
  // Claude Code 2.1.345). The raw and maestro arms' projects have none to load.
  if (arm === 'glight' && !projectDir) throw new Error('claudeArgs: projectDir is required for the glight arm');
  const addDir = arm === 'glight' ? ['--add-dir', projectDir] : [];
  // The maestro arm, like glight, gets a shell and every permission (user
  // decision, 2026-12-12): `maestro test` from the shell is allowed, as
  // `glight run` is, and the same device-shell rule applies afterwards.
  const permissions = arm === 'raw'
    ? ['--permission-mode', 'dontAsk', '--allowedTools', ...ALLOWED_TOOLS.raw]
    : ['--permission-mode', 'bypassPermissions'];
  return [
    '-p', prompt,
    '--model', MODEL,
    '--output-format', 'stream-json',
    '--verbose',
    '--bare',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--mcp-config', mcpConfigPath,
    ...addDir,
    '--max-budget-usd', String(BUDGET_USD),
    ...permissions,
  ];
}

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k] === undefined ? null : obj[k]]));

const INIT_KEYS = ['model', 'claude_code_version', 'apiKeySource', 'tools', 'mcp_servers', 'slash_commands', 'skills'];
const RESULT_KEYS = ['subtype', 'is_error', 'total_cost_usd', 'duration_ms', 'duration_api_ms', 'num_turns', 'result'];
const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];

function reduceResult(ev) {
  return {
    ...pick(ev, RESULT_KEYS),
    usage: pick(ev.usage || {}, USAGE_KEYS),
    modelUsage: ev.modelUsage === undefined ? null : ev.modelUsage,
    permission_denials: (ev.permission_denials || []).map((d) => ({
      tool: d.tool_name ?? null,
      command: (d.tool_input && typeof d.tool_input.command === 'string') ? d.tool_input.command : null,
    })),
  };
}

// The object events of stream-json text, one per line; blank, unparsable and
// non-object lines (1, "x", null, arrays) are skipped.
function streamEvents(text) {
  const events = [];
  for (const raw of String(text || '').split('\n')) {
    let ev;
    try {
      ev = JSON.parse(raw);
    } catch {
      continue;
    }
    if (ev && typeof ev === 'object' && !Array.isArray(ev)) events.push(ev);
  }
  return events;
}

function parseStream(text) {
  let init = null;
  let result = null;
  for (const ev of streamEvents(text)) {
    if (ev.type === 'system' && ev.subtype === 'init') init = pick(ev, INIT_KEYS);
    else if (ev.type === 'result') result = reduceResult(ev);
  }
  return { init, result };
}

const serverName = (s) => (typeof s === 'string' ? s : s && s.name);
const stripSlash = (n) => String(n).replace(/^\//, '');

function isolationProblems(init, arm) {
  const expected = EXPECTED_SERVER[arm];
  if (!expected) throw new Error(`unknown arm: ${arm}`);
  if (!init) return ['no init event'];
  const problems = [];
  if (init.apiKeySource !== 'ANTHROPIC_API_KEY') {
    problems.push(`billed through ${init.apiKeySource ?? 'unknown'}, not ANTHROPIC_API_KEY`);
  }
  const entries = init.mcp_servers || [];
  const servers = entries.map(serverName);
  const names = [...(init.slash_commands || []), ...(init.skills || [])].map(stripSlash);

  if (!servers.includes(expected)) problems.push(`MCP server "${expected}" missing`);
  for (const s of servers) {
    if (s !== expected) problems.push(`unexpected MCP server "${s}"`);
  }
  // A server that failed to start (a hung Maestro JVM) shows here, before
  // any paid turn. An entry with no status is not held against the run.
  for (const e of entries) {
    if (serverName(e) === expected && e && typeof e === 'object' && e.status !== undefined && e.status !== 'connected') {
      problems.push(`MCP server "${expected}" is ${e.status}, not connected`);
    }
  }
  if (arm === 'glight') {
    if (!names.includes(GLIGHT_SKILL)) problems.push(`skill or command "${GLIGHT_SKILL}" missing`);
  } else {
    for (const n of names) {
      if (n.startsWith('glight')) problems.push(`glight skill or command "${n}" present on the ${arm} arm`);
    }
  }
  return problems;
}

// A Bash command naming a device tool other than glight: adb, xcrun or
// uiautomator as a word. The device was then driven outside glight, which
// fails a glight-arm run.
const DEVICE_SHELL = /(^|[\s/;&|(`'"])(adb|xcrun|uiautomator)(?=$|[\s;&|)`'"])/;

function deviceShellCommands(streamText) {
  const found = [];
  for (const ev of streamEvents(streamText)) {
    if (ev.type !== 'assistant' || !ev.message || !Array.isArray(ev.message.content)) continue;
    for (const c of ev.message.content) {
      if (c && c.type === 'tool_use' && c.name === 'Bash' && c.input && typeof c.input.command === 'string'
        && DEVICE_SHELL.test(c.input.command)) found.push(c.input.command);
    }
  }
  return found;
}

function rawVerdict(resultText) {
  const matches = [...String(resultText || '').matchAll(/^RESULT:\s*(PASS|FAIL)\s*$/gm)];
  if (!matches.length) return null;
  return matches[matches.length - 1][1].toLowerCase();
}

function budgetCapped(result) {
  return Boolean(result && typeof result.subtype === 'string' && /budget/i.test(result.subtype));
}

function parseCalls(tsv) {
  const calls = [];
  for (const raw of String(tsv || '').split('\n')) {
    const cols = raw.split('\t');
    if (cols.length < 4) continue;
    const [start, end, exit] = cols.slice(0, 3).map(Number);
    if (![start, end, exit].every(Number.isFinite)) continue;
    calls.push({ start, end, exit, argv: cols.slice(3).join('\t') });
  }
  return calls;
}

function firstGreenRun(calls) {
  let best = null;
  for (const c of calls) {
    if (c.exit !== 0 || c.argv.split(/\s+/)[0] !== 'run') continue;
    if (best === null || c.end < best) best = c.end;
  }
  return best;
}

// A path that is the flow, or ends in /<flow> (absolute, ./ or under a dir).
const namesFlow = (p, flowPath) => typeof p === 'string' && (p === flowPath || p.endsWith(`/${flowPath}`));
const unquote = (w) => w.replace(/^['"]|['"]$/g, '');

// A Bash command with a `maestro ... test ... <flow>` segment (segments split
// at ;, &&, || and |, so `echo maestro test; cat <flow>` is not one).
function bashTestsFlow(command, flowPath) {
  return String(command).split(/;|&&|\|\||\||\n/).some((segment) => {
    const words = segment.trim().split(/\s+/).map(unquote);
    const m = words.findIndex((w) => w === 'maestro' || w.endsWith('/maestro'));
    if (m < 0) return false;
    const t = words.indexOf('test', m + 1);
    return t >= 0 && words.slice(t + 1).some((w) => namesFlow(w, flowPath));
  });
}

function runsFlow(use, flowPath) {
  const input = use.input || {};
  if (use.name === 'mcp__maestro__run') return Array.isArray(input.files) && input.files.some((f) => namesFlow(f, flowPath));
  if (use.name === 'Bash') return typeof input.command === 'string' && bashTestsFlow(input.command, flowPath);
  return false;
}

// Maestro's run result is JSON with `success`; a result that says false is
// not green even when the tool call itself is not marked an error.
function saysFailed(content) {
  const texts = typeof content === 'string' ? [content] : (Array.isArray(content) ? content : []).map((c) => c && c.text);
  return texts.some((text) => {
    try {
      const v = JSON.parse(text);
      return Boolean(v && typeof v === 'object' && v.success === false);
    } catch {
      return false;
    }
  });
}

const contentOf = (ev) => (ev && ev.message && Array.isArray(ev.message.content) ? ev.message.content : []);

function firstGreenFlow(timedEvents, flowPath) {
  const uses = new Map();
  let best = null;
  for (const { t, ev } of timedEvents) {
    if (!ev) continue;
    for (const c of contentOf(ev)) {
      if (!c) continue;
      if (ev.type === 'assistant' && c.type === 'tool_use') uses.set(c.id, c);
      if (ev.type !== 'user' || c.type !== 'tool_result') continue;
      const use = uses.get(c.tool_use_id);
      if (!use || c.is_error === true || !runsFlow(use, flowPath) || saysFailed(c.content)) continue;
      if (best === null || t < best) best = t;
    }
  }
  return best;
}

const runFileName = ({ arm, flow, rep }) => `${arm}-${flow}-${rep}.json`;

const SCENARIO_SUFFIX = '.scenario.json';
const scenarioFileName = ({ arm, flow, rep }) => `${arm}-${flow}-${rep}${SCENARIO_SUFFIX}`;

const FLOW_SUFFIX = '.flow.yaml';
const flowFileName = ({ arm, flow, rep }) => `${arm}-${flow}-${rep}${FLOW_SUFFIX}`;

// The reps among file names that nameOf (a file-name builder) names: the
// name with a marker for the rep, split around it, so the spelling lives in
// the builder alone.
function repsNamed(files, nameOf) {
  const MARK = '\0';
  const [prefix, suffix] = nameOf(MARK).split(MARK);
  return files
    .filter((f) => f.length > prefix.length + suffix.length && f.startsWith(prefix) && f.endsWith(suffix))
    .map((f) => f.slice(prefix.length, f.length - suffix.length))
    .filter((rep) => /^\d+$/.test(rep))
    .map(Number)
    .sort((a, b) => a - b);
}

const scenarioReps = (files, flow) => repsNamed(files, (rep) => scenarioFileName({ arm: 'glight', flow, rep }));
const flowReps = (files, flow) => repsNamed(files, (rep) => flowFileName({ arm: 'maestro', flow, rep }));

// The glight arm keeps the names its first replays were committed under.
const replayFileName = ({ arm, flow, rep }) => (arm === 'glight' ? `${flow}-${rep}.json` : `${arm}-${flow}-${rep}.json`);

const SAVED_TESTS = Object.freeze({
  glight: Object.freeze({
    projectPath: (flow) => `.glight/scenarios/${scenarioIdOf(flow)}.json`,
    fileName: scenarioFileName,
    reps: scenarioReps,
    versionOf: (run) => (run.glight_version ? { version: run.glight_version } : { problem: 'records no glight_version' }),
    ttftLabels: Object.freeze({ install: '`npm i -g glight-cli`', test: '`glight run`' }),
  }),
  maestro: Object.freeze({
    projectPath: maestroFlowPath,
    fileName: flowFileName,
    reps: flowReps,
    versionOf: (run) => (run.maestro_version === MAESTRO.version
      ? { version: run.maestro_version }
      : { problem: `records maestro_version ${run.maestro_version ?? 'none'}; this harness pins ${MAESTRO.version}` }),
    ttftLabels: Object.freeze({ install: 'the Maestro install', test: 'flow run' }),
  }),
});

function replayingOutcome({ agentGreen, aborted, saved, replay }) {
  if (agentGreen !== null) return { replayExit: 0, replaySeconds: null, green: agentGreen };
  if (aborted || !saved) return { replayExit: null, replaySeconds: null, green: null };
  const r = replay();
  return { replayExit: r.status, replaySeconds: r.seconds, green: r.status === 0 ? r.green : null };
}

function runEnvelopeOutcome(stdout) {
  let env;
  try {
    env = JSON.parse(stdout);
  } catch {
    return { envelope_ok: null, run_status: null };
  }
  if (!env || typeof env !== 'object') return { envelope_ok: null, run_status: null };
  const status = env.data && typeof env.data.status === 'string' ? env.data.status : null;
  return { envelope_ok: typeof env.ok === 'boolean' ? env.ok : null, run_status: status };
}

const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

function replayRecord({ arm, flow, rep, startedAt, glightVersion, mobileMcpVersion, maestroVersion = null, device, seconds, exitCode, stdout }) {
  return {
    schema: 1,
    kind: 'replay',
    arm,
    flow,
    rep,
    source_run: runFileName({ arm, flow, rep }),
    started_at: startedAt,
    glight_version: glightVersion,
    mobile_mcp_version: mobileMcpVersion,
    maestro_version: maestroVersion,
    device,
    replay_s: round1(seconds),
    exit_code: exitCode,
    ...runEnvelopeOutcome(stdout),
    passed: exitCode === 0,
  };
}

const REPEAT_REPLAYS_DIR = 'repeat-replays';
const REPEAT_HANG_SUFFIX = '.hang.json';
const REPEAT_PLAN = '10x(maestro:2,glight:2),5x(maestro:1,glight:1,maestro:3,glight:3)';
// The hard timeout per repeat replay, in seconds: repeat-replay.mjs's default.
const REPEAT_TIMEOUT_S = 180;

function parsePlan(text) {
  const plan = [];
  const blocks = String(text).replace(/\s+/g, '').match(/(\d+x)?\([^)]*\)|[^,]+/g) || [];
  if (!blocks.length) throw new Error('the plan is empty');
  for (const block of blocks) {
    const m = /^(?:(\d+)x)?\(([^)]+)\)$/.exec(block);
    if (!m) throw new Error(`bad plan block: ${block} (expected [<count>x](<arm>:<rep>,...))`);
    const count = m[1] === undefined ? 1 : Number(m[1]);
    const items = m[2].split(',').map((item) => {
      const [arm, rep, extra] = item.split(':');
      if (extra !== undefined || !Object.hasOwn(SAVED_TESTS, arm) || !/^[1-9]\d*$/.test(rep || '')) {
        throw new Error(`bad plan item: ${item} (arm one of ${Object.keys(SAVED_TESTS).join(', ')}, rep >= 1)`);
      }
      return { arm, rep: Number(rep) };
    });
    for (let i = 0; i < count; i++) plan.push(...items.map((x) => ({ ...x })));
  }
  return plan;
}

function repeatReplayFileName({ n, total, arm, flow, rep, hang = false }) {
  const nn = String(n).padStart(Math.max(2, String(total).length), '0');
  return `${nn}-${arm}-${flow}-${rep}${hang ? REPEAT_HANG_SUFFIX : '.json'}`;
}

const hangRecord = ({ arm, flow, rep, timeoutS, startedAt }) => ({
  schema: 1, kind: 'replay-hang', arm, flow, rep, timeout_s: timeoutS, started_at: startedAt,
});

function scrubPaths(value, replacements) {
  const pairs = Object.entries(replacements)
    .filter(([from]) => from)
    .sort((a, b) => b[0].length - a[0].length);
  const walk = (v) => {
    if (typeof v === 'string') return pairs.reduce((s, [from, to]) => s.split(from).join(to), v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}

module.exports = {
  FLOWS,
  MODEL,
  BUDGET_USD,
  ARMS,
  MAESTRO,
  maestroFlowPath,
  promptPath,
  claudeArgs,
  streamEvents,
  parseStream,
  isolationProblems,
  deviceShellCommands,
  rawVerdict,
  budgetCapped,
  parseCalls,
  firstGreenRun,
  firstGreenFlow,
  runFileName,
  SCENARIO_SUFFIX,
  scenarioFileName,
  FLOW_SUFFIX,
  flowFileName,
  scrubPaths,
  scenarioReps,
  flowReps,
  SAVED_TESTS,
  replayingOutcome,
  replayFileName,
  runEnvelopeOutcome,
  replayRecord,
  round1,
  REPEAT_REPLAYS_DIR,
  REPEAT_HANG_SUFFIX,
  REPEAT_PLAN,
  REPEAT_TIMEOUT_S,
  parsePlan,
  repeatReplayFileName,
  hangRecord,
};
