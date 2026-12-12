'use strict';

// case-study/benchmark/lib.js holds the pure pieces of the #524 benchmark
// harness: the `claude` argv per arm, the stream-json reader, the isolation
// check run on the init event, the raw arm's verdict line, the glight shim's
// call log and the run file name. bench.mjs does the I/O around them.

const path = require('path');

const lib = require(path.join(__dirname, '../../../case-study/benchmark/lib.js'));

const line = (o) => JSON.stringify(o);

describe('FLOWS and constants', () => {
  test('watchlist has every arm, notesnook only glight', () => {
    expect(lib.FLOWS.watchlist.package).toBe('io.github.sh3lan93.mobileautomator.showcase');
    expect(lib.FLOWS.watchlist.scenarioId).toBe('watchlist_add_remove');
    expect(Object.keys(lib.FLOWS.watchlist.prompts).sort()).toEqual(['glight', 'maestro', 'raw']);
    expect(lib.FLOWS.notesnook.package).toBe('com.streetwriters.notesnook');
    expect(lib.FLOWS.notesnook.scenarioId).toBe('create_note');
    expect(Object.keys(lib.FLOWS.notesnook.prompts)).toEqual(['glight']);
    expect(lib.MODEL).toBe('claude-sonnet-5-5');
    expect(lib.BUDGET_USD).toBe(5);
    expect(lib.ARMS).toEqual(['glight', 'raw', 'maestro']);
  });

  test('MAESTRO pins 2.13.0: the release zip and its sha256', () => {
    expect(lib.MAESTRO).toEqual({
      version: '2.13.0',
      url: 'https://github.com/mobile-dev-inc/Maestro/releases/download/cli-2.13.0/maestro.zip',
      sha256: 'ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff',
    });
    expect(Object.isFrozen(lib.MAESTRO)).toBe(true);
  });

  test('maestroFlowPath is .maestro/<scenario id>.yaml, the file the maestro prompt names', () => {
    const fs = require('fs');
    expect(lib.maestroFlowPath('watchlist')).toBe('.maestro/watchlist_add_remove.yaml');
    expect(lib.maestroFlowPath('notesnook')).toBe('.maestro/create_note.yaml');
    expect(() => lib.maestroFlowPath('nope')).toThrow(/nope/);
    expect(fs.readFileSync(lib.promptPath('watchlist', 'maestro'), 'utf8')).toContain(`\`${lib.maestroFlowPath('watchlist')}\``);
  });

  test('the maestro prompt asks for the same nine steps as the other arms', () => {
    const fs = require('fs');
    const steps = (arm) => fs.readFileSync(lib.promptPath('watchlist', arm), 'utf8').split('\n').filter((l) => /^\d+\. /.test(l));
    expect(steps('maestro')).toHaveLength(9);
    expect(steps('maestro')).toEqual(steps('raw'));
    expect(steps('maestro')).toEqual(steps('glight'));
  });

  test('round1 rounds to 0.1 and keeps a missing value null', () => {
    expect(lib.round1(91.24)).toBe(91.2);
    expect(lib.round1(0.05)).toBe(0.1);
    expect(lib.round1(null)).toBeNull();
    expect(lib.round1(undefined)).toBeNull();
  });

  test('promptPath resolves an existing prompt and throws for a missing arm', () => {
    const fs = require('fs');
    expect(fs.existsSync(lib.promptPath('watchlist', 'raw'))).toBe(true);
    expect(fs.existsSync(lib.promptPath('notesnook', 'glight'))).toBe(true);
    expect(() => lib.promptPath('notesnook', 'raw')).toThrow(/notesnook.*raw|raw.*notesnook/);
    expect(() => lib.promptPath('nope', 'glight')).toThrow(/nope/);
  });
});

describe('claudeArgs', () => {
  test('glight arm', () => {
    const args = lib.claudeArgs({ arm: 'glight', prompt: 'do it', mcpConfigPath: '/p/.mcp.json', projectDir: '/p' });
    expect(args).toEqual([
      '-p', 'do it',
      '--model', 'claude-sonnet-5-5',
      '--output-format', 'stream-json',
      '--verbose',
      '--bare',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--mcp-config', '/p/.mcp.json',
      '--add-dir', '/p',
      '--max-budget-usd', '5',
      '--permission-mode', 'bypassPermissions',
    ]);
  });

  test('raw arm allows only mobile-mcp tools plus read/write/search', () => {
    const args = lib.claudeArgs({ arm: 'raw', prompt: 'x', mcpConfigPath: '/r.json' });
    const allowed = args.slice(args.indexOf('--allowedTools') + 1);
    expect(allowed).toEqual(['mcp__mobile-mcp__*', 'Read', 'Write', 'Glob', 'Grep']);
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(args).not.toContain('Edit');
    expect(args).not.toContain('Bash(glight:*)');
  });

  test('--bare skips project skills, so the glight arm adds the project dir back; raw adds none', () => {
    expect(() => lib.claudeArgs({ arm: 'glight', prompt: 'x', mcpConfigPath: '/p/.mcp.json' })).toThrow(/projectDir/);
    expect(lib.claudeArgs({ arm: 'raw', prompt: 'x', mcpConfigPath: '/r.json', projectDir: '/p' })).not.toContain('--add-dir');
  });

  test('maestro arm: every permission granted, no project dir added', () => {
    const args = lib.claudeArgs({ arm: 'maestro', prompt: 'x', mcpConfigPath: '/m.json', projectDir: '/p' });
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('bypassPermissions');
    expect(args).not.toContain('--add-dir');
    expect(args).not.toContain('--allowedTools');
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('/m.json');
  });

  test('unknown arm throws', () => {
    expect(() => lib.claudeArgs({ arm: 'other', prompt: 'x', mcpConfigPath: '/r' })).toThrow(/other/);
  });
});

describe('streamEvents', () => {
  test('keeps object events in order and skips blank, unparsable and non-object lines', () => {
    const text = [
      line({ type: 'system', subtype: 'init' }),
      '',
      '   ',
      'junk',
      '{"type": "res',
      '1',
      '"x"',
      'null',
      'true',
      '[{"type":"result"}]',
      line({ type: 'result' }),
      '',
    ].join('\n');
    expect(lib.streamEvents(text)).toEqual([{ type: 'system', subtype: 'init' }, { type: 'result' }]);
  });

  test('no text is no events', () => {
    expect(lib.streamEvents('')).toEqual([]);
    expect(lib.streamEvents(null)).toEqual([]);
    expect(lib.streamEvents(undefined)).toEqual([]);
  });
});

describe('deviceShellCommands', () => {
  const bash = (command) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } });

  test('finds Bash commands that drive the device outside glight', () => {
    const text = [
      bash('glight elements'),
      bash('~/Library/Android/sdk/platform-tools/adb shell input tap 1 2'),
      'junk',
      bash('xcrun simctl io booted screenshot x.png'),
      bash('glight tap --at 1,2; uiautomator dump'),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'adb.txt' } }] } }),
      bash('cat notes-about-adbkey.txt'),
    ].join('\n');
    expect(lib.deviceShellCommands(text)).toEqual([
      '~/Library/Android/sdk/platform-tools/adb shell input tap 1 2',
      'xcrun simctl io booted screenshot x.png',
      'glight tap --at 1,2; uiautomator dump',
    ]);
  });

  test('none gives an empty list', () => {
    expect(lib.deviceShellCommands(bash('glight run .glight/scenarios/a.json'))).toEqual([]);
  });
});

describe('parseStream', () => {
  const init = {
    type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', claude_code_version: '3.1.0',
    tools: ['Read'], mcp_servers: [{ name: 'glight', status: 'connected' }], slash_commands: ['glight-generate'],
    cwd: '/tmp/secret',
  };
  const result = (cost, text) => ({
    type: 'result', subtype: 'success', is_error: false, total_cost_usd: cost, duration_ms: 1000,
    duration_api_ms: 800, num_turns: 4, result: text, session_id: 'abc',
    usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40, server_tool_use: {} },
    modelUsage: { 'claude-sonnet-5-5': { costUSD: cost } },
  });

  test('skips junk lines, reduces init, keeps the last result', () => {
    const text = [
      'not json',
      line(init),
      '',
      line({ type: 'assistant', message: {} }),
      '{"broken":',
      line(result(1, 'first')),
      line(result(2.5, 'second')),
    ].join('\n');
    const out = lib.parseStream(text);
    expect(out.init).toEqual({
      model: 'claude-sonnet-5-5', claude_code_version: '3.1.0', apiKeySource: null, tools: ['Read'],
      mcp_servers: [{ name: 'glight', status: 'connected' }], slash_commands: ['glight-generate'], skills: null,
    });
    expect(out.result).toEqual({
      subtype: 'success', is_error: false, total_cost_usd: 2.5, duration_ms: 1000, duration_api_ms: 800,
      num_turns: 4, result: 'second',
      usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 },
      modelUsage: { 'claude-sonnet-5-5': { costUSD: 2.5 } },
      permission_denials: [],
    });
  });

  test('permission denials keep the tool and the command only', () => {
    const ev = { type: 'result', subtype: 'success', permission_denials: [
      { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'adb shell ls', description: 'x' } },
      { tool_name: 'WebFetch', tool_use_id: 't2', tool_input: { url: 'u' } },
    ] };
    expect(lib.parseStream(line(ev)).result.permission_denials).toEqual([
      { tool: 'Bash', command: 'adb shell ls' },
      { tool: 'WebFetch', command: null },
    ]);
  });

  test('nothing found gives nulls; missing result keys become null', () => {
    expect(lib.parseStream('junk\n')).toEqual({ init: null, result: null });
    const out = lib.parseStream(line({ type: 'result', subtype: 'error_max_budget_usd' }));
    expect(out.result.subtype).toBe('error_max_budget_usd');
    expect(out.result.total_cost_usd).toBeNull();
    expect(out.result.usage).toEqual({
      input_tokens: null, output_tokens: null, cache_creation_input_tokens: null, cache_read_input_tokens: null,
    });
  });

  test('a system event that is not init is ignored', () => {
    expect(lib.parseStream(line({ type: 'system', subtype: 'other', model: 'x' })).init).toBeNull();
  });
});

describe('isolationProblems: auth', () => {
  const init = (apiKeySource) => ({
    model: 'claude-sonnet-5-5', apiKeySource,
    mcp_servers: [{ name: 'glight' }], slash_commands: ['glight-generate'], skills: [],
  });

  test('a run billed through anything but ANTHROPIC_API_KEY is a problem', () => {
    expect(lib.isolationProblems(init('ANTHROPIC_API_KEY'), 'glight')).toEqual([]);
    expect(lib.isolationProblems(init('none'), 'glight').join()).toMatch(/ANTHROPIC_API_KEY/);
    expect(lib.isolationProblems(init(undefined), 'glight').join()).toMatch(/ANTHROPIC_API_KEY/);
  });

  test('the init event keeps apiKeySource', () => {
    const { init: parsed } = lib.parseStream(JSON.stringify({ type: 'system', subtype: 'init', apiKeySource: 'ANTHROPIC_API_KEY' }));
    expect(parsed.apiKeySource).toBe('ANTHROPIC_API_KEY');
  });
});

describe('isolationProblems', () => {
  const ok = (over = {}) => ({
    model: 'claude-sonnet-5-5', claude_code_version: '3', tools: [], apiKeySource: 'ANTHROPIC_API_KEY',
    mcp_servers: [{ name: 'glight', status: 'connected' }], slash_commands: ['/glight-generate'], skills: null, ...over,
  });

  test('a clean glight init passes, with or without leading slash or plugin prefix', () => {
    expect(lib.isolationProblems(ok(), 'glight')).toEqual([]);
    expect(lib.isolationProblems(ok({ slash_commands: [], skills: ['glight-generate'] }), 'glight')).toEqual([]);
  });

  test('a plugin-prefixed name does not satisfy the exact match', () => {
    expect(lib.isolationProblems(ok({ slash_commands: ['other:glight-generate'] }), 'glight')).toHaveLength(1);
  });

  test('glight arm: missing skill', () => {
    const p = lib.isolationProblems(ok({ slash_commands: ['compact'], skills: [] }), 'glight');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/glight-generate/);
  });

  test('glight arm: missing glight mcp server', () => {
    const p = lib.isolationProblems(ok({ mcp_servers: [] }), 'glight');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/glight/);
  });

  test('extra mcp server is a problem on either arm', () => {
    const extra = [{ name: 'glight' }, { name: 'github' }];
    expect(lib.isolationProblems(ok({ mcp_servers: extra }), 'glight').join()).toMatch(/github/);
    const rawExtra = ok({ mcp_servers: [{ name: 'mobile-mcp' }, { name: 'github' }], slash_commands: [] });
    expect(lib.isolationProblems(rawExtra, 'raw').join()).toMatch(/github/);
  });

  test('raw arm: clean, missing mobile-mcp, glight skill present', () => {
    const raw = ok({ mcp_servers: [{ name: 'mobile-mcp' }], slash_commands: ['compact'], skills: [] });
    expect(lib.isolationProblems(raw, 'raw')).toEqual([]);
    expect(lib.isolationProblems({ ...raw, mcp_servers: [] }, 'raw').join()).toMatch(/mobile-mcp/);
    expect(lib.isolationProblems({ ...raw, skills: ['/glight-execute'] }, 'raw').join()).toMatch(/glight-execute/);
    expect(lib.isolationProblems({ ...raw, slash_commands: ['glight-setup'] }, 'raw').join()).toMatch(/glight-setup/);
  });

  test('maestro arm: clean, missing maestro server, glight skill present', () => {
    const m = ok({ mcp_servers: [{ name: 'maestro', status: 'connected' }], slash_commands: ['compact'], skills: [] });
    expect(lib.isolationProblems(m, 'maestro')).toEqual([]);
    expect(lib.isolationProblems({ ...m, mcp_servers: [] }, 'maestro').join()).toMatch(/maestro/);
    expect(lib.isolationProblems({ ...m, skills: ['glight-generate'] }, 'maestro').join()).toMatch(/glight-generate.*maestro/);
    expect(lib.isolationProblems({ ...m, slash_commands: ['/glight-setup'] }, 'maestro').join()).toMatch(/glight-setup/);
  });

  test('the expected server must be connected when the init event gives a status', () => {
    const m = ok({ mcp_servers: [{ name: 'maestro', status: 'failed' }], slash_commands: [] });
    const p = lib.isolationProblems(m, 'maestro');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/"maestro".*failed/);
    expect(lib.isolationProblems(ok({ mcp_servers: [{ name: 'glight', status: 'pending' }] }), 'glight').join()).toMatch(/pending/);
    // no status at all is not held against the run
    expect(lib.isolationProblems(ok({ mcp_servers: [{ name: 'glight' }] }), 'glight')).toEqual([]);
  });

  test('mcp servers given as plain names work too; no init is a problem', () => {
    expect(lib.isolationProblems(ok({ mcp_servers: ['glight'] }), 'glight')).toEqual([]);
    expect(lib.isolationProblems(null, 'glight')).toHaveLength(1);
  });
});

describe('rawVerdict', () => {
  test('last matching line wins', () => {
    expect(lib.rawVerdict('RESULT: FAIL\nretried\nRESULT: PASS')).toBe('pass');
    expect(lib.rawVerdict('RESULT: PASS\nRESULT: FAIL  \n')).toBe('fail');
  });
  test('null when none or embedded mid-line', () => {
    expect(lib.rawVerdict('all good')).toBeNull();
    expect(lib.rawVerdict('the RESULT: PASS line')).toBeNull();
    expect(lib.rawVerdict(null)).toBeNull();
  });
});

describe('budgetCapped', () => {
  test('matches budget in the subtype, case-insensitively', () => {
    expect(lib.budgetCapped({ subtype: 'error_max_budget_usd' })).toBe(true);
    expect(lib.budgetCapped({ subtype: 'Error_BUDGET' })).toBe(true);
    expect(lib.budgetCapped({ subtype: 'success' })).toBe(false);
    expect(lib.budgetCapped(null)).toBe(false);
    expect(lib.budgetCapped({})).toBe(false);
  });
});

describe('parseCalls and firstGreenRun', () => {
  const tsv = [
    '100\t105\t0\tdevices',
    'garbage',
    '110\t130\t1\trun .glight/scenarios/a.json',
    '140\t150\t0\tscreen elements',
    '160\t190\t0\trun .glight/scenarios/a.json --device emu',
    '200\t220\t0\trun .glight/scenarios/a.json',
    '',
  ].join('\n');

  test('parseCalls reads the four columns and skips bad lines', () => {
    const calls = lib.parseCalls(tsv);
    expect(calls).toHaveLength(5);
    expect(calls[1]).toEqual({ start: 110, end: 130, exit: 1, argv: 'run .glight/scenarios/a.json' });
    expect(lib.parseCalls('')).toEqual([]);
  });

  test('firstGreenRun ignores red runs and other verbs', () => {
    expect(lib.firstGreenRun(lib.parseCalls(tsv))).toBe(190);
  });

  test('null when no green run; earliest end wins regardless of order', () => {
    expect(lib.firstGreenRun(lib.parseCalls('1\t2\t0\tdevices\n3\t4\t2\trun x'))).toBeNull();
    expect(lib.firstGreenRun([
      { start: 50, end: 90, exit: 0, argv: 'run b' },
      { start: 10, end: 60, exit: 0, argv: 'run a' },
    ])).toBe(60);
    expect(lib.firstGreenRun([{ start: 1, end: 2, exit: 0, argv: 'runner' }])).toBeNull();
  });
});

describe('firstGreenFlow', () => {
  const FLOW = '.maestro/watchlist_add_remove.yaml';
  const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id, extra = {}) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...extra }] } });
  const at = (t, ev) => ({ t, ev });

  test('the arrival of the first non-error result of mcp__maestro__run on the saved flow', () => {
    const events = [
      at(10, { type: 'system', subtype: 'init' }),
      at(20, use('a', 'mcp__maestro__run', { files: [`/tmp/x/project/${FLOW}`] })),
      at(30, result('a', { is_error: true })),
      at(40, use('b', 'mcp__maestro__run', { files: [FLOW] })),
      at(50, result('b', { is_error: false })),
      at(60, use('c', 'mcp__maestro__run', { files: [FLOW] })),
      at(70, result('c')),
    ];
    expect(lib.firstGreenFlow(events, FLOW)).toBe(50);
  });

  test('an absolute or ./ path to the flow matches; another flow, another tool or no files does not', () => {
    expect(lib.firstGreenFlow([at(1, use('a', 'mcp__maestro__run', { files: [`/abs/project/${FLOW}`] })), at(2, result('a'))], FLOW)).toBe(2);
    expect(lib.firstGreenFlow([at(1, use('a', 'mcp__maestro__run', { files: [`./${FLOW}`] })), at(2, result('a'))], FLOW)).toBe(2);
    for (const input of [{ files: ['.maestro/other.yaml'] }, { files: [`x${FLOW}`] }, { yaml: 'appId: x' }, {}]) {
      expect(lib.firstGreenFlow([at(1, use('a', 'mcp__maestro__run', input)), at(2, result('a'))], FLOW)).toBeNull();
    }
    expect(lib.firstGreenFlow([at(1, use('a', 'mcp__maestro__take_screenshot', { files: [FLOW] })), at(2, result('a'))], FLOW)).toBeNull();
  });

  test('a run result whose JSON says success false is not green', () => {
    const text = (o) => [{ type: 'text', text: JSON.stringify(o) }];
    const events = [
      at(1, use('a', 'mcp__maestro__run', { files: [FLOW] })),
      at(2, result('a', { content: text({ success: false }) })),
      at(3, use('b', 'mcp__maestro__run', { files: [FLOW] })),
      at(4, result('b', { content: text({ success: true }) })),
    ];
    expect(lib.firstGreenFlow(events, FLOW)).toBe(4);
  });

  test('a Bash maestro test on the flow counts; other commands do not', () => {
    const bash = (id, command) => use(id, 'Bash', { command });
    expect(lib.firstGreenFlow([at(1, bash('a', `maestro test ${FLOW}`)), at(2, result('a'))], FLOW)).toBe(2);
    expect(lib.firstGreenFlow([at(1, bash('a', `cd /p && maestro --device emulator-5554 test "${FLOW}" 2>&1 | tail -5`)), at(3, result('a'))], FLOW)).toBe(3);
    expect(lib.firstGreenFlow([at(1, bash('a', `/opt/maestro/bin/maestro test /p/${FLOW}`)), at(4, result('a'))], FLOW)).toBe(4);
    for (const command of [`cat ${FLOW}`, `maestro check-syntax ${FLOW}`, `maestro test .maestro/other.yaml`, `echo maestro test; cat ${FLOW}`, 'maestro test']) {
      expect(lib.firstGreenFlow([at(1, bash('a', command)), at(2, result('a'))], FLOW)).toBeNull();
    }
    expect(lib.firstGreenFlow([at(1, bash('a', `maestro test ${FLOW}`)), at(2, result('a', { is_error: true }))], FLOW)).toBeNull();
  });

  test('a result with no matching tool use, and no events, is null', () => {
    expect(lib.firstGreenFlow([at(2, result('zz'))], FLOW)).toBeNull();
    expect(lib.firstGreenFlow([], FLOW)).toBeNull();
  });
});

describe('runFileName', () => {
  test('arm-flow-rep.json', () => {
    expect(lib.runFileName({ arm: 'raw', flow: 'watchlist', rep: 2 })).toBe('raw-watchlist-2.json');
  });
});

describe('scrubPaths', () => {
  test('replaces each path everywhere in a nested value, longest first', () => {
    const value = {
      a: '/tmp/glight-bench-x/project/.glight/scenarios/s.json',
      b: ['see /Users/me/file and /Users/me'],
      c: 3,
      d: null,
    };
    const out = lib.scrubPaths(value, { '/Users/me': '~', '/tmp/glight-bench-x': '<root>' });
    expect(out).toEqual({ a: '<root>/project/.glight/scenarios/s.json', b: ['see ~/file and ~'], c: 3, d: null });
    const nested = lib.scrubPaths({ p: '/Users/me/tmp/glight-bench-x/y' }, { '/Users/me': '~', '/Users/me/tmp/glight-bench-x': '<root>' });
    expect(nested.p).toBe('<root>/y');
  });
  test('empty or missing paths are ignored', () => {
    expect(lib.scrubPaths('a/b', { '': 'X' })).toBe('a/b');
  });
});

describe('replay helpers', () => {
  test('scenarioReps: the reps of a flow\'s saved glight scenarios, sorted numerically', () => {
    const files = [
      'glight-watchlist-10.scenario.json',
      'glight-watchlist-2.scenario.json',
      'glight-watchlist-2.json',
      'glight-notesnook-1.scenario.json',
      'raw-watchlist-1.json',
      'glight-watchlist-x.scenario.json',
    ];
    expect(lib.scenarioReps(files, 'watchlist')).toEqual([2, 10]);
    expect(lib.scenarioReps([], 'watchlist')).toEqual([]);
  });

  test('scenarioFileName is <arm>-<flow>-<rep>.scenario.json', () => {
    expect(lib.scenarioFileName({ arm: 'glight', flow: 'watchlist', rep: 3 })).toBe('glight-watchlist-3.scenario.json');
    expect(lib.scenarioFileName({ arm: 'glight', flow: 'watchlist', rep: 3 }).endsWith(lib.SCENARIO_SUFFIX)).toBe(true);
  });

  test('scenarioReps finds exactly the reps scenarioFileName names, for the glight arm only', () => {
    const name = (arm, flow, rep) => lib.scenarioFileName({ arm, flow, rep });
    const files = [
      name('glight', 'watchlist', 7),
      name('glight', 'watchlist', 1),
      name('raw', 'watchlist', 4),
      name('glight', 'notesnook', 5),
      lib.runFileName({ arm: 'glight', flow: 'watchlist', rep: 9 }),
    ];
    expect(lib.scenarioReps(files, 'watchlist')).toEqual([1, 7]);
    expect(lib.scenarioReps(files, 'notesnook')).toEqual([5]);
  });

  test('replayFileName: <flow>-<rep>.json on the glight arm (the committed names), <arm>-<flow>-<rep>.json otherwise', () => {
    expect(lib.replayFileName({ arm: 'glight', flow: 'watchlist', rep: 3 })).toBe('watchlist-3.json');
    expect(lib.replayFileName({ arm: 'maestro', flow: 'watchlist', rep: 3 })).toBe('maestro-watchlist-3.json');
  });

  test('flowFileName is <arm>-<flow>-<rep>.flow.yaml; flowReps finds exactly the maestro reps it names', () => {
    expect(lib.flowFileName({ arm: 'maestro', flow: 'watchlist', rep: 2 })).toBe('maestro-watchlist-2.flow.yaml');
    const files = [
      lib.flowFileName({ arm: 'maestro', flow: 'watchlist', rep: 3 }),
      lib.flowFileName({ arm: 'maestro', flow: 'watchlist', rep: 1 }),
      lib.flowFileName({ arm: 'maestro', flow: 'notesnook', rep: 2 }),
      lib.flowFileName({ arm: 'maestro', flow: 'watchlist', rep: 'x' }),
      lib.runFileName({ arm: 'maestro', flow: 'watchlist', rep: 4 }),
      lib.scenarioFileName({ arm: 'glight', flow: 'watchlist', rep: 5 }),
    ];
    expect(lib.flowReps(files, 'watchlist')).toEqual([1, 3]);
    expect(lib.scenarioReps(files, 'watchlist')).toEqual([5]);
  });

  test('SAVED_TESTS: where each replaying arm saves its test and the copy beside the run file', () => {
    expect(Object.keys(lib.SAVED_TESTS)).toEqual(['glight', 'maestro']);
    const { glight, maestro } = lib.SAVED_TESTS;
    expect(glight.projectPath('watchlist')).toBe('.glight/scenarios/watchlist_add_remove.json');
    expect(glight.projectPath('notesnook')).toBe('.glight/scenarios/create_note.json');
    expect(maestro.projectPath('watchlist')).toBe(lib.maestroFlowPath('watchlist'));
    expect(() => glight.projectPath('nope')).toThrow(/nope/);
    expect(glight.fileName).toBe(lib.scenarioFileName);
    expect(maestro.fileName).toBe(lib.flowFileName);
    const files = [
      lib.scenarioFileName({ arm: 'glight', flow: 'watchlist', rep: 2 }),
      lib.flowFileName({ arm: 'maestro', flow: 'watchlist', rep: 4 }),
    ];
    expect(glight.reps(files, 'watchlist')).toEqual([2]);
    expect(maestro.reps(files, 'watchlist')).toEqual([4]);
  });

  test('SAVED_TESTS: every replaying arm names where its time to first test starts and ends', () => {
    for (const [arm, t] of Object.entries(lib.SAVED_TESTS)) {
      expect([arm, typeof t.ttftLabels.install, typeof t.ttftLabels.test]).toEqual([arm, 'string', 'string']);
      expect(t.ttftLabels.install.length * t.ttftLabels.test.length).toBeGreaterThan(0);
    }
  });

  test('SAVED_TESTS versionOf: glight needs a glight_version, maestro the pinned maestro_version', () => {
    const { glight, maestro } = lib.SAVED_TESTS;
    expect(glight.versionOf({ glight_version: '2.0.1' })).toEqual({ version: '2.0.1' });
    expect(glight.versionOf({ glight_version: null })).toEqual({ problem: 'records no glight_version' });
    expect(glight.versionOf({})).toEqual({ problem: 'records no glight_version' });
    expect(maestro.versionOf({ maestro_version: lib.MAESTRO.version })).toEqual({ version: lib.MAESTRO.version });
    expect(maestro.versionOf({ maestro_version: '2.12.0' }))
      .toEqual({ problem: `records maestro_version 2.12.0; this harness pins ${lib.MAESTRO.version}` });
    expect(maestro.versionOf({})).toEqual({ problem: `records maestro_version none; this harness pins ${lib.MAESTRO.version}` });
  });

  test('replayingOutcome: the agent\'s green run stands, no replay', () => {
    const replay = jest.fn();
    expect(lib.replayingOutcome({ agentGreen: 100, aborted: null, saved: true, replay }))
      .toEqual({ replayExit: 0, replaySeconds: null, green: 100 });
    expect(lib.replayingOutcome({ agentGreen: 100, aborted: 'agent exceeded 45 min', saved: true, replay }))
      .toEqual({ replayExit: 0, replaySeconds: null, green: 100 });
    expect(replay).not.toHaveBeenCalled();
  });

  test('replayingOutcome: no agent green run, so the harness replays the saved test once', () => {
    const green = lib.replayingOutcome({ agentGreen: null, aborted: null, saved: true, replay: () => ({ status: 0, seconds: 12.3, green: 200 }) });
    expect(green).toEqual({ replayExit: 0, replaySeconds: 12.3, green: 200 });
    const red = lib.replayingOutcome({ agentGreen: null, aborted: null, saved: true, replay: () => ({ status: 1, seconds: 9, green: 200 }) });
    expect(red).toEqual({ replayExit: 1, replaySeconds: 9, green: null });
  });

  test('replayingOutcome: an aborted run or no saved test is never replayed', () => {
    const replay = jest.fn();
    const none = { replayExit: null, replaySeconds: null, green: null };
    expect(lib.replayingOutcome({ agentGreen: null, aborted: 'isolation: x', saved: true, replay })).toEqual(none);
    expect(lib.replayingOutcome({ agentGreen: null, aborted: null, saved: false, replay })).toEqual(none);
    expect(replay).not.toHaveBeenCalled();
  });

  test('runEnvelopeOutcome reads ok and data.status, null when absent or unparsable', () => {
    const env = (o) => JSON.stringify({ schema_version: '1', error: null, hint: null, ...o });
    expect(lib.runEnvelopeOutcome(env({ ok: true, data: { status: 'passed' } }))).toEqual({ envelope_ok: true, run_status: 'passed' });
    expect(lib.runEnvelopeOutcome(env({ ok: false, data: { status: 'failed' } }))).toEqual({ envelope_ok: false, run_status: 'failed' });
    expect(lib.runEnvelopeOutcome(env({ ok: false, data: null }))).toEqual({ envelope_ok: false, run_status: null });
    expect(lib.runEnvelopeOutcome('not json')).toEqual({ envelope_ok: null, run_status: null });
    expect(lib.runEnvelopeOutcome('')).toEqual({ envelope_ok: null, run_status: null });
  });

  test('replayRecord: schema 1, kind replay, passed only on exit 0', () => {
    const base = {
      flow: 'watchlist', rep: 2, startedAt: '2026-12-12T10:00:00.000Z', glightVersion: '2.0.1',
      mobileMcpVersion: '1.0.21', device: { serial: 'emulator-5554', glight_id: 'Pixel_9_Pro', api_level: 36, model: 'm' },
      seconds: 21.26, exitCode: 0, stdout: JSON.stringify({ ok: true, data: { status: 'passed' } }),
    };
    expect(lib.replayRecord({ arm: 'glight', ...base })).toEqual({
      schema: 1, kind: 'replay', arm: 'glight', flow: 'watchlist', rep: 2, source_run: 'glight-watchlist-2.json',
      started_at: '2026-12-12T10:00:00.000Z', glight_version: '2.0.1', mobile_mcp_version: '1.0.21', maestro_version: null,
      device: base.device, replay_s: 21.3, exit_code: 0, envelope_ok: true, run_status: 'passed', passed: true,
    });
    const red = lib.replayRecord({ ...base, exitCode: 6, stdout: JSON.stringify({ ok: false, data: { status: 'failed' } }) });
    expect(red).toMatchObject({ exit_code: 6, envelope_ok: false, run_status: 'failed', passed: false });
    expect(lib.replayRecord({ ...base, exitCode: null, seconds: null, stdout: '' }))
      .toMatchObject({ exit_code: null, replay_s: null, passed: false });
  });

  test('replayRecord on the maestro arm: its run file and its Maestro version', () => {
    const rec = lib.replayRecord({
      arm: 'maestro', flow: 'watchlist', rep: 1, startedAt: 's', glightVersion: null, mobileMcpVersion: null,
      maestroVersion: '2.13.0', device: null, seconds: 7.74, exitCode: 0, stdout: 'Flow passed',
    });
    expect(rec).toMatchObject({
      arm: 'maestro', source_run: 'maestro-watchlist-1.json', glight_version: null, maestro_version: '2.13.0',
      replay_s: 7.7, envelope_ok: null, run_status: null, passed: true,
    });
  });
});

describe('repeat replays (#528)', () => {
  test('the default plan is the order the committed set ran in: 10x (maestro 2, glight 2), then 5x (maestro 1, glight 1, maestro 3, glight 3)', () => {
    const plan = lib.parsePlan(lib.REPEAT_PLAN);
    expect(plan).toHaveLength(40);
    expect(plan.slice(0, 2)).toEqual([{ arm: 'maestro', rep: 2 }, { arm: 'glight', rep: 2 }]);
    expect(plan.slice(20, 24)).toEqual([
      { arm: 'maestro', rep: 1 }, { arm: 'glight', rep: 1 }, { arm: 'maestro', rep: 3 }, { arm: 'glight', rep: 3 },
    ]);
    expect(plan[39]).toEqual({ arm: 'glight', rep: 3 });
  });

  test('parsePlan: a block without a count runs once; bad input throws naming it', () => {
    expect(lib.parsePlan('(glight:1),2x(maestro:3)')).toEqual([{ arm: 'glight', rep: 1 }, { arm: 'maestro', rep: 3 }, { arm: 'maestro', rep: 3 }]);
    expect(() => lib.parsePlan('2x(raw:1)')).toThrow(/raw/);
    expect(() => lib.parsePlan('2x(glight:0)')).toThrow(/glight:0/);
    expect(() => lib.parsePlan('glight:1')).toThrow(/glight:1/);
    expect(() => lib.parsePlan('')).toThrow(/empty/);
  });

  test('file names keep the run order, the arm and the rep; a hang has its own suffix', () => {
    expect(lib.repeatReplayFileName({ n: 1, total: 40, arm: 'maestro', flow: 'watchlist', rep: 2 })).toBe('01-maestro-watchlist-2.json');
    expect(lib.repeatReplayFileName({ n: 40, total: 40, arm: 'glight', flow: 'watchlist', rep: 3 })).toBe('40-glight-watchlist-3.json');
    expect(lib.repeatReplayFileName({ n: 7, total: 120, arm: 'glight', flow: 'watchlist', rep: 1, hang: true })).toBe('007-glight-watchlist-1.hang.json');
    expect(lib.REPEAT_REPLAYS_DIR).toBe('repeat-replays');
    expect(lib.repeatReplayFileName({ n: 3, total: 9, arm: 'glight', flow: 'w', rep: 1, hang: true }).endsWith(lib.REPEAT_HANG_SUFFIX)).toBe(true);
  });

  test('hangRecord: schema 1, kind replay-hang', () => {
    expect(lib.hangRecord({ arm: 'maestro', flow: 'watchlist', rep: 3, timeoutS: 180, startedAt: 't' })).toEqual({
      schema: 1, kind: 'replay-hang', arm: 'maestro', flow: 'watchlist', rep: 3, timeout_s: 180, started_at: 't',
    });
  });
});
