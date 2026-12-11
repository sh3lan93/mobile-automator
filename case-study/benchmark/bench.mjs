#!/usr/bin/env node
// The #524 benchmark harness: runs headless Claude Code against one flow on
// an Android emulator, N times, and writes one run file per repetition.
//
// THIS SPENDS MONEY. Each repetition is one paid `claude -p` call on the
// pinned model (lib.js MODEL), capped at lib.js BUDGET_USD dollars by
// `--max-budget-usd`. A capped run is recorded as a failure, not retried.
//
// Usage:
//   node case-study/benchmark/bench.mjs --arm glight|raw --flow watchlist|notesnook
//     --reps N --device <adb serial> --glight-device <id> --out <dir> [--glight-version <v>]
//
//   --device is the adb serial (emulator-5554); --glight-device is the id
//   `glight devices` lists for it, which on an emulator is the AVD name
//   (see showcase-app/ci/device-id.sh). They differ, so both are asked for.
//
//   --glight-version   the glight-cli version the glight arm installs
//                      (default: latest)
//
// Needs:
//   - a booted Android emulator with the flow's app installed (the showcase
//     app for `watchlist`, Notesnook for `notesnook`); its data is cleared
//     with `pm clear` before every repetition
//   - `adb` and `claude` on PATH
//   - ANTHROPIC_API_KEY set: `--bare` reads no OAuth token or keychain
//   - raw arm: this repo's node_modules (the pinned @mobilenext/mobile-mcp)
//
// Per repetition: a fresh temp root (agent cwd, npm prefix, cold npm cache,
// the glight logging shim, an empty CLAUDE_CONFIG_DIR); device reset; on the
// glight arm `npm i -g glight-cli` into that prefix then `glight init`,
// `glight setup`, `glight devices use`, all timed from the start of the
// install; then the agent, killed as soon as its init event shows anything
// but the expected MCP server and skills (lib.isolationProblems). Afterwards
// the glight arm replays the saved scenario if the agent never ran it green.
// The glight arm's agent has every permission (bypassPermissions) and no adb
// on its PATH; a Bash command naming adb, xcrun or uiautomator fails the run
// (recorded as device_shell_commands).
// The run file (<out>/runs/<arm>-<flow>-<rep>.json, shape below) is written
// as soon as its repetition ends, so a crash keeps the earlier ones. It
// carries no transcript and no local paths. The raw stream stays in the temp
// root, which is removed once the next repetition has reset the device.
//
// Run file, schema 1:
//   { schema, arm, flow, rep, started_at, model, claude_version,
//     glight_version, mobile_mcp_version, device: { serial, api_level, model },
//     timings_s: { install, init, setup, devices_use, agent, replay, first_green },
//     agent: lib.parseStream(..).result, isolation: lib.parseStream(..).init,
//     budget_capped, device_shell_commands, outcome: { passed, replay_exit, verdict }, aborted }
//
// Exit 64 on bad usage, 1 when a precondition is missing, else 0 (a failing
// repetition is data).

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const lib = require('./lib.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const MOBILE_MCP_DIR = path.join(REPO, 'node_modules/@mobilenext/mobile-mcp');
const MOBILE_MCP_ENTRY = path.join(MOBILE_MCP_DIR, 'lib/index.js');
// A hung agent would otherwise stall the whole batch; the budget cap bounds
// cost, this bounds wall time.
const AGENT_TIMEOUT_MS = 45 * 60 * 1000;

const USAGE = `usage: node bench.mjs --arm glight|raw --flow ${Object.keys(lib.FLOWS).join('|')} --reps N --device <adb serial> --glight-device <id> --out <dir> [--glight-version <v>]

Spends money: one paid claude call per rep, capped at $${lib.BUDGET_USD} each.
Needs ANTHROPIC_API_KEY, adb and claude on PATH, and a booted emulator with the app installed.
`;

function die(msg, code = 1) {
  process.stderr.write(`bench: ${msg}\n`);
  process.exit(code);
}

function usage(msg) {
  if (msg) process.stderr.write(`bench: ${msg}\n`);
  process.stderr.write(USAGE);
  process.exit(64);
}

function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      options: {
        arm: { type: 'string' },
        flow: { type: 'string' },
        reps: { type: 'string' },
        device: { type: 'string' },
        'glight-device': { type: 'string' },
        out: { type: 'string' },
        'glight-version': { type: 'string', default: 'latest' },
        help: { type: 'boolean' },
      },
    }));
  } catch (err) {
    usage(err.message);
  }
  if (values.help) {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  for (const k of ['arm', 'flow', 'reps', 'device', 'glight-device', 'out']) if (!values[k]) usage(`--${k} is required`);
  if (!['glight', 'raw'].includes(values.arm)) usage(`unknown arm: ${values.arm}`);
  const reps = Number(values.reps);
  if (!Number.isInteger(reps) || reps < 1) usage(`--reps must be a positive integer, got ${values.reps}`);
  let promptFile;
  try {
    promptFile = lib.promptPath(values.flow, values.arm);
  } catch (err) {
    usage(err.message);
  }
  return {
    arm: values.arm,
    flow: values.flow,
    reps,
    device: values.device,
    glightDevice: values['glight-device'],
    out: path.resolve(values.out),
    glightVersion: values['glight-version'],
    prompt: fs.readFileSync(promptFile, 'utf8'),
  };
}

// spawnSync with wall time; never throws.
function sh(cmd, args, opts = {}) {
  const t = Date.now();
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  return {
    status: r.error ? null : r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || (r.error ? r.error.message : ''),
    seconds: (Date.now() - t) / 1000,
  };
}

function preflight(opts) {
  if (!process.env.ANTHROPIC_API_KEY) die('ANTHROPIC_API_KEY is not set (--bare reads no OAuth token or keychain)');
  const adb = sh('adb', ['devices']);
  if (adb.status !== 0) die('adb is not on PATH or `adb devices` failed');
  const online = adb.stdout
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((cols) => cols[1] === 'device')
    .map((cols) => cols[0]);
  if (!online.includes(opts.device)) die(`device ${opts.device} is not in \`adb devices\` (online: ${online.join(', ') || 'none'})`);
  const claude = sh('claude', ['--version']);
  if (claude.status !== 0) die('claude is not on PATH or `claude --version` failed');
  let mobileMcpVersion = null;
  if (opts.arm === 'raw') {
    if (!fs.existsSync(MOBILE_MCP_ENTRY)) die(`mobile-mcp not found at ${MOBILE_MCP_ENTRY}; run npm ci in the repo`);
    mobileMcpVersion = JSON.parse(fs.readFileSync(path.join(MOBILE_MCP_DIR, 'package.json'), 'utf8')).version;
  }
  const prop = (name) => sh('adb', ['-s', opts.device, 'shell', 'getprop', name]).stdout.trim() || null;
  const api = prop('ro.build.version.sdk');
  return {
    claudeVersion: claude.stdout.trim(),
    mobileMcpVersion,
    device: { serial: opts.device, glight_id: opts.glightDevice, api_level: api === null ? null : Number(api), model: prop('ro.product.model') },
  };
}

// The env every child gets: the caller's, minus anything Claude Code set for
// the session this script may itself run inside.
// The child's environment: no CLAUDE* variables from this session, and no
// PATH directory that holds an `adb`, so the agent is not handed the device
// shell (glight's engine finds the SDK by itself). The harness's own adb
// calls use the parent's PATH.
function baseEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
  env.PATH = withoutAdb(process.env.PATH || '');
  return env;
}

function withoutAdb(pathValue) {
  return pathValue
    .split(path.delimiter)
    .filter((dir) => dir && !fs.existsSync(path.join(dir, 'adb')))
    .join(path.delimiter);
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-bench-'));
  const dirs = {};
  for (const d of ['project', 'npm', 'npm-cache', 'shim', 'claude-config']) {
    dirs[d] = path.join(root, d);
    fs.mkdirSync(dirs[d]);
  }
  return { root, ...dirs, calls: path.join(root, 'calls.tsv'), stream: path.join(root, 'stream.jsonl') };
}

// A transparent wrapper: runs the installed glight, logs start/end/exit/argv.
function writeShim(r) {
  const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const shim = path.join(r.shim, 'glight');
  fs.writeFileSync(
    shim,
    [
      '#!/bin/bash',
      'start=$(date +%s)',
      `${q(path.join(r.npm, 'bin', 'glight'))} "$@"`,
      'code=$?',
      'end=$(date +%s)',
      `printf '%s\\t%s\\t%s\\t%s\\n' "$start" "$end" "$code" "$*" >> ${q(r.calls)}`,
      'exit $code',
      '',
    ].join('\n'),
  );
  fs.chmodSync(shim, 0o755);
}

function resetDevice(opts, prev) {
  if (prev) {
    sh('glight', ['session', 'end'], { cwd: prev.root.project, env: prev.env });
  } else {
    sh('glight', ['session', 'end'], { cwd: os.tmpdir(), env: baseEnv() });
  }
  sh('pkill', ['-f', 'mobilecli.* daemon']);
  if (prev) fs.rmSync(prev.root.root, { recursive: true, force: true });
  const clear = sh('adb', ['-s', opts.device, 'shell', 'pm', 'clear', lib.FLOWS[opts.flow].package]);
  return clear.status === 0 && /Success/.test(clear.stdout) ? null : `pm clear failed: ${(clear.stdout + clear.stderr).trim()}`;
}

// Spawns claude and kills it the moment its init event fails the isolation
// check. Resolves with the wall time and an abort reason (or null).
function runAgent({ args, cwd, env, streamPath, arm }) {
  return new Promise((resolve) => {
    const t = Date.now();
    const out = fs.createWriteStream(streamPath);
    let aborted = null;
    let checked = false;
    let pending = '';
    let stderr = '';
    const child = spawn('claude', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      aborted = aborted || `agent exceeded ${AGENT_TIMEOUT_MS / 60000} min`;
      child.kill('SIGTERM');
    }, AGENT_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      out.write(chunk);
      if (checked) return;
      pending += chunk.toString('utf8');
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const l of lines) {
        const { init } = lib.parseStream(l);
        if (!init) continue;
        checked = true;
        pending = '';
        const problems = lib.isolationProblems(init, arm);
        if (problems.length) {
          aborted = `isolation: ${problems.join('; ')}`;
          child.kill('SIGTERM');
        }
        break;
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    const finish = (reason) => {
      clearTimeout(timer);
      out.end(() => {
        if (!aborted && reason) aborted = reason;
        if (!aborted && !checked) aborted = 'isolation: no init event';
        resolve({ seconds: (Date.now() - t) / 1000, aborted, stderr });
      });
    };
    child.on('error', (err) => finish(`claude failed to start: ${err.message}`));
    child.on('close', () => finish(null));
  });
}

function newestJson(dir) {
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  return files.length ? files[0].f : null;
}

function readCalls(r) {
  return lib.parseCalls(fs.existsSync(r.calls) ? fs.readFileSync(r.calls, 'utf8') : '');
}

const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

async function runRep(opts, env0, rep, prev) {
  const r = makeRoot();
  const started = new Date().toISOString();
  const flow = lib.FLOWS[opts.flow];
  const timings = { install: null, init: null, setup: null, devices_use: null, agent: null, replay: null, first_green: null };
  const outcome = { passed: false, replay_exit: null, verdict: null };
  const rec = {
    schema: 1,
    arm: opts.arm,
    flow: opts.flow,
    rep,
    started_at: started,
    model: lib.MODEL,
    claude_version: env0.claudeVersion,
    glight_version: null,
    mobile_mcp_version: opts.arm === 'raw' ? env0.mobileMcpVersion : null,
    device: env0.device,
    timings_s: timings,
    agent: null,
    isolation: null,
    budget_capped: false,
    outcome,
    aborted: null,
    device_shell_commands: [],
  };
  let env = { ...baseEnv(), CLAUDE_CONFIG_DIR: r['claude-config'] };
  const state = { root: r, env };

  const done = () => {
    const replacements = {
      [r.root]: '<tmp>',
      [fs.realpathSync(r.root)]: '<tmp>',
      [REPO]: '<repo>',
      [os.homedir()]: '~',
    };
    const name = lib.runFileName({ arm: opts.arm, flow: opts.flow, rep });
    fs.writeFileSync(path.join(opts.out, 'runs', name), JSON.stringify(lib.scrubPaths(rec, replacements), null, 2) + '\n');
    const cost = rec.agent && rec.agent.total_cost_usd != null ? `$${rec.agent.total_cost_usd.toFixed(2)}` : '-';
    process.stdout.write(
      `${opts.arm} ${opts.flow} rep ${rep}: ${outcome.passed ? 'PASS' : 'FAIL'}` +
        ` cost ${cost} agent ${timings.agent ?? '-'}s first_green ${timings.first_green ?? '-'}s` +
        `${rec.budget_capped ? ' (budget capped)' : ''}${rec.aborted ? ` (aborted: ${rec.aborted})` : ''}\n`,
    );
    return state;
  };

  const resetProblem = resetDevice(opts, prev);
  if (resetProblem) {
    rec.aborted = resetProblem;
    return done();
  }

  let mcpConfigPath;
  let t0 = null;
  if (opts.arm === 'glight') {
    t0 = Date.now() / 1000;
    const install = sh('npm', ['i', '-g', '--prefix', r.npm, `glight-cli@${opts.glightVersion}`], {
      env: { ...env, npm_config_cache: r['npm-cache'] },
    });
    timings.install = round1(install.seconds);
    if (install.status !== 0) {
      rec.aborted = `npm install exited ${install.status}`;
      return done();
    }
    writeShim(r);
    env = { ...env, PATH: `${r.shim}${path.delimiter}${path.join(r.npm, 'bin')}${path.delimiter}${env.PATH}` };
    state.env = env;
    rec.glight_version = sh(path.join(r.npm, 'bin', 'glight'), ['--version'], { env }).stdout.trim() || null;
    const steps = [
      ['init', ['init', '--agent', 'claude']],
      ['setup', ['setup', '--mode', 'agnostic']],
      ['devices_use', ['devices', 'use', opts.glightDevice]],
    ];
    for (const [key, args] of steps) {
      const res = sh('glight', args, { cwd: r.project, env });
      timings[key] = round1(res.seconds);
      if (res.status !== 0) {
        rec.aborted = `glight ${args.join(' ')} exited ${res.status}`;
        return done();
      }
    }
    mcpConfigPath = path.join(r.project, '.mcp.json');
  } else {
    mcpConfigPath = path.join(r.root, 'raw-mcp.json');
    fs.writeFileSync(
      mcpConfigPath,
      JSON.stringify({ mcpServers: { 'mobile-mcp': { command: process.execPath, args: [MOBILE_MCP_ENTRY] } } }, null, 2),
    );
  }

  const agent = await runAgent({
    args: lib.claudeArgs({ arm: opts.arm, prompt: opts.prompt, mcpConfigPath, projectDir: r.project }),
    cwd: r.project,
    env,
    streamPath: r.stream,
    arm: opts.arm,
  });
  timings.agent = round1(agent.seconds);
  const streamText = fs.readFileSync(r.stream, 'utf8');
  const parsed = lib.parseStream(streamText);
  rec.device_shell_commands = lib.deviceShellCommands(streamText);
  rec.agent = parsed.result;
  rec.isolation = parsed.init;
  rec.budget_capped = lib.budgetCapped(parsed.result);
  rec.aborted = agent.aborted;
  if (!parsed.result && !rec.aborted) rec.aborted = `no result event; claude stderr: ${agent.stderr.trim().slice(-500)}`;

  if (opts.arm === 'glight') {
    const scenDir = path.join(r.project, '.glight', 'scenarios');
    const wanted = `${flow.scenarioId}.json`;
    const scenFile = fs.existsSync(path.join(scenDir, wanted)) ? wanted : newestJson(scenDir);
    if (!rec.aborted) {
      if (lib.firstGreenRun(readCalls(r)) !== null) {
        outcome.replay_exit = 0;
      } else if (scenFile) {
        const replay = sh('glight', ['run', `.glight/scenarios/${scenFile}`, '--device', opts.glightDevice], { cwd: r.project, env });
        timings.replay = round1(replay.seconds);
        outcome.replay_exit = replay.status;
      }
    }
    const green = lib.firstGreenRun(readCalls(r));
    timings.first_green = green === null ? null : round1(green - t0);
    if (scenFile) {
      const text = fs.readFileSync(path.join(scenDir, scenFile), 'utf8');
      const copy = lib.scrubPaths(text, { [r.root]: '<tmp>', [fs.realpathSync(r.root)]: '<tmp>', [os.homedir()]: '~' });
      fs.writeFileSync(path.join(opts.out, 'runs', `${opts.arm}-${opts.flow}-${rep}.scenario.json`), copy);
    }
    outcome.passed = green !== null;
  } else {
    outcome.verdict = lib.rawVerdict(parsed.result && parsed.result.result);
    outcome.passed = outcome.verdict === 'pass';
  }
  // A glight-arm run that drove the device with adb, xcrun or uiautomator
  // fails, whatever it produced (user decision, 2026-12-11).
  if (rec.budget_capped || rec.aborted || rec.device_shell_commands.length > 0) outcome.passed = false;
  return done();
}

async function main() {
  const opts = parseOptions(process.argv.slice(2));
  const env0 = preflight(opts);
  fs.mkdirSync(path.join(opts.out, 'runs'), { recursive: true });
  let prev = null;
  for (let rep = 1; rep <= opts.reps; rep++) {
    prev = await runRep(opts, env0, rep, prev);
  }
  if (prev) {
    sh('glight', ['session', 'end'], { cwd: prev.root.project, env: prev.env });
    sh('pkill', ['-f', 'mobilecli.* daemon']);
    fs.rmSync(prev.root.root, { recursive: true, force: true });
  }
}

main().catch((err) => die(err.stack || String(err)));
