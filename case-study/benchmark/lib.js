'use strict';

// Pure helpers for the #524 benchmark harness (bench.mjs). No I/O here except
// promptPath, which only builds a path. Tested by
// tests/unit/case-study/benchmark-lib.test.js.
//
// Contract:
//   FLOWS                 per flow: the app package, the scenario id the glight
//                         arm is asked to save, and the prompt file per arm. A
//                         flow without a prompt for an arm cannot run that arm.
//   MODEL, BUDGET_USD     the pinned model id and the per-run cost cap.
//   ARMS                  the arms bench.mjs runs: 'glight', 'raw'.
//   claudeArgs(...)       argv for `claude` (headless, stream-json, bare,
//                         strict MCP config, capped, allow-list per arm).
//   streamEvents(text)    the object events of stream-json text, one per
//                         line; blank, unparsable and non-object lines are
//                         skipped.
//   parseStream(text)     { init, result } from Claude Code's stream-json
//                         output; unparsable lines are skipped, the last
//                         result event wins.
//   isolationProblems     what in the init event shows the run is not
//                         isolated; [] means clean. bench.mjs kills the run
//                         when it is not.
//   rawVerdict(text)      'pass' | 'fail' | null from the last
//                         `RESULT: PASS|FAIL` line.
//   budgetCapped(result)  the result's subtype names the budget.
//   parseCalls(tsv)       the glight shim's log: start<TAB>end<TAB>exit<TAB>argv.
//   firstGreenRun(calls)  earliest end of a `run` call that exited 0, or null.
//   runFileName(...)      <arm>-<flow>-<rep>.json.
//   scenarioFileName(...) <arm>-<flow>-<rep>.scenario.json: the copy of the
//                         saved scenario bench.mjs writes beside the run file.
//   scrubPaths(v, map)    deep copy of v with every string occurrence of each
//                         map key (a local path) replaced by its value, longest
//                         key first, so run files carry no local paths.
//   scenarioReps(files, flow)
//                         the reps of the glight arm's scenarioFileName among
//                         file names, ascending: what replay.mjs replays.
//   replayFileName(...)   <flow>-<rep>.json (under <out>/replays/).
//   runEnvelopeOutcome(stdout)
//                         { envelope_ok, run_status } from `glight run`'s
//                         envelope (ok, data.status); null for what is absent
//                         or when stdout is not JSON.
//   replayRecord(...)     the replay file, schema 1 (see replay.mjs).
//   round1(x)             x rounded to 0.1 (seconds in run and replay files);
//                         null and undefined stay null.

const path = require('path');

const FLOWS = Object.freeze({
  watchlist: Object.freeze({
    package: 'io.github.sh3lan93.mobileautomator.showcase',
    scenarioId: 'watchlist_add_remove',
    prompts: Object.freeze({ glight: 'prompts/glight-watchlist.md', raw: 'prompts/raw-watchlist.md' }),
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
const ARMS = Object.freeze(['glight', 'raw']);

// The MCP server each arm must see, and nothing else.
const EXPECTED_SERVER = Object.freeze({ glight: 'glight', raw: 'mobile-mcp' });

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
  // Claude Code 2.1.345). The raw arm's project has none to load.
  if (arm === 'glight' && !projectDir) throw new Error('claudeArgs: projectDir is required for the glight arm');
  const addDir = arm === 'glight' ? ['--add-dir', projectDir] : [];
  const permissions = arm === 'glight'
    ? ['--permission-mode', 'bypassPermissions']
    : ['--permission-mode', 'dontAsk', '--allowedTools', ...ALLOWED_TOOLS.raw];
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
  const servers = (init.mcp_servers || []).map(serverName);
  const names = [...(init.slash_commands || []), ...(init.skills || [])].map(stripSlash);

  if (!servers.includes(expected)) problems.push(`MCP server "${expected}" missing`);
  for (const s of servers) {
    if (s !== expected) problems.push(`unexpected MCP server "${s}"`);
  }
  if (arm === 'glight') {
    if (!names.includes(GLIGHT_SKILL)) problems.push(`skill or command "${GLIGHT_SKILL}" missing`);
  } else {
    for (const n of names) {
      if (n.startsWith('glight')) problems.push(`glight skill or command "${n}" present on the raw arm`);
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

const runFileName = ({ arm, flow, rep }) => `${arm}-${flow}-${rep}.json`;

const SCENARIO_SUFFIX = '.scenario.json';
const scenarioFileName = ({ arm, flow, rep }) => `${arm}-${flow}-${rep}${SCENARIO_SUFFIX}`;

// Matches scenarioFileName itself: the name with a marker for the rep, split
// around it, so the spelling lives in one place.
function scenarioReps(files, flow) {
  const MARK = '\0';
  const [prefix, suffix] = scenarioFileName({ arm: 'glight', flow, rep: MARK }).split(MARK);
  return files
    .filter((f) => f.length > prefix.length + suffix.length && f.startsWith(prefix) && f.endsWith(suffix))
    .map((f) => f.slice(prefix.length, f.length - suffix.length))
    .filter((rep) => /^\d+$/.test(rep))
    .map(Number)
    .sort((a, b) => a - b);
}

const replayFileName = ({ flow, rep }) => `${flow}-${rep}.json`;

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

function replayRecord({ flow, rep, startedAt, glightVersion, mobileMcpVersion, device, seconds, exitCode, stdout }) {
  return {
    schema: 1,
    kind: 'replay',
    flow,
    rep,
    source_run: runFileName({ arm: 'glight', flow, rep }),
    started_at: startedAt,
    glight_version: glightVersion,
    mobile_mcp_version: mobileMcpVersion,
    device,
    replay_s: round1(seconds),
    exit_code: exitCode,
    ...runEnvelopeOutcome(stdout),
    passed: exitCode === 0,
  };
}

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
  runFileName,
  SCENARIO_SUFFIX,
  scenarioFileName,
  scrubPaths,
  scenarioReps,
  replayFileName,
  runEnvelopeOutcome,
  replayRecord,
  round1,
};
