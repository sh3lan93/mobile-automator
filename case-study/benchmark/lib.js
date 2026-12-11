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
//   claudeArgs(...)       argv for `claude` (headless, stream-json, bare,
//                         strict MCP config, capped, allow-list per arm).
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
//   scrubPaths(v, map)    deep copy of v with every string occurrence of each
//                         map key (a local path) replaced by its value, longest
//                         key first, so run files carry no local paths.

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

const ALLOWED_TOOLS = Object.freeze({
  // Beside glight itself, a few file commands an agent reaches for while
  // following the generate guide (the pilot's first call was a mkdir for the
  // screenshot folder); a person in an interactive session would approve
  // them. No adb, no other shell.
  glight: Object.freeze(['Bash(glight:*)', 'Bash(mkdir:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(cp:*)', 'Bash(mv:*)', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'mcp__glight__*']),
  raw: Object.freeze(['mcp__mobile-mcp__*', 'Read', 'Write', 'Glob', 'Grep']),
});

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
  const allowed = ALLOWED_TOOLS[arm];
  if (!allowed) throw new Error(`unknown arm: ${arm}`);
  // --bare skips project-level skills and commands; --add-dir loads the ones
  // `glight init` wrote, which the quick-start path needs (verified with
  // Claude Code 2.1.345). The raw arm's project has none to load.
  if (arm === 'glight' && !projectDir) throw new Error('claudeArgs: projectDir is required for the glight arm');
  const addDir = arm === 'glight' ? ['--add-dir', projectDir] : [];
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
    '--permission-mode', 'dontAsk',
    '--allowedTools', ...allowed,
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

function parseStream(text) {
  let init = null;
  let result = null;
  for (const raw of String(text || '').split('\n')) {
    let ev;
    try {
      ev = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!ev || typeof ev !== 'object') continue;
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
  promptPath,
  claudeArgs,
  parseStream,
  isolationProblems,
  rawVerdict,
  budgetCapped,
  parseCalls,
  firstGreenRun,
  runFileName,
  scrubPaths,
};
