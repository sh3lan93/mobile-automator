#!/usr/bin/env node
// The #524 benchmark harness: runs headless Claude Code against one flow on
// an Android emulator, N times, and writes one run file per repetition.
//
// THIS SPENDS MONEY. Each repetition is one paid `claude -p` call on the
// pinned model (lib.js MODEL), capped at lib.js BUDGET_USD dollars by
// `--max-budget-usd`. A capped run is recorded as a failure, not retried.
// A --dry-run spends nothing (see below).
//
// Usage:
//   node case-study/benchmark/bench.mjs --arm glight|raw|maestro --flow watchlist|notesnook
//     --reps N --device <adb serial> --glight-device <id> --out <dir> [--glight-version <v>]
//     [--dry-run <flow.yaml>]
//
//   --device is the adb serial (emulator-5554); --glight-device is the id
//   `glight devices` lists for it, which on an emulator is the AVD name
//   (see showcase-app/ci/device-id.sh). They differ, so both are asked for;
//   the maestro arm needs only --device.
//
//   --glight-version   the glight-cli version the glight arm installs
//                      (default: latest)
//   --dry-run <file>   maestro arm only: run each repetition with no model
//                      call. Everything else runs as for a real repetition
//                      (install, checksum, maestroEnv, MCP config); the given
//                      flow file stands in for the agent's, the harness
//                      replays it with `maestro test`, and the run file
//                      carries dry_run: true, which aggregate.js refuses.
//                      Needs no API key and no claude.
//
// Needs:
//   - a booted Android emulator with the flow's app installed (the showcase
//     app for `watchlist`, Notesnook for `notesnook`); its data is cleared
//     with `pm clear` before every repetition
//   - `adb` and `claude` on PATH
//   - ANTHROPIC_API_KEY set: `--bare` reads no OAuth token or keychain
//   - raw arm: this repo's node_modules (the pinned @mobilenext/mobile-mcp)
//   - maestro arm: `curl`, `unzip` and a Java runtime (Maestro needs one)
//
// Per repetition: a fresh temp root (agent cwd, npm prefix, cold npm cache,
// the glight logging shim, an empty CLAUDE_CONFIG_DIR); device reset; on the
// glight arm `npm i -g glight-cli` into that prefix then `glight init`,
// `glight setup`, `glight devices use`, all timed from the start of the
// install; on the maestro arm the pinned Maestro zip (lib.MAESTRO) is
// downloaded, checked and unzipped into the temp root (harness.installMaestro,
// timed as install: time to first test starts at the install on both arms),
// harness.maestroEnv sets the JLine workaround, and one `maestro` MCP server
// (`maestro mcp --working-dir <project>`) is configured; then the agent,
// killed as soon as its init event shows anything but the expected MCP server
// (connected) and skills (lib.isolationProblems). Afterwards the glight arm
// replays the saved scenario if the agent never ran it green, and the maestro
// arm runs `maestro test` on .maestro/<scenario id>.yaml if the agent never
// ran it green (lib.firstGreenFlow, from each stdout line's arrival time).
// The glight and maestro arms' agents have every permission
// (bypassPermissions) and no adb on their PATH; a Bash command naming adb,
// xcrun or uiautomator fails the run (recorded as device_shell_commands).
// The run file (<out>/runs/<arm>-<flow>-<rep>.json, shape below) is written
// as soon as its repetition ends, so a crash keeps the earlier ones, with the
// saved scenario (<arm>-<flow>-<rep>.scenario.json) or flow
// (<arm>-<flow>-<rep>.flow.yaml) beside it. It carries no transcript and no
// local paths. The raw stream stays in the temp
// root, which is removed once the next repetition has reset the device.
//
// Run file, schema 1:
//   { schema, arm, flow, rep, started_at, model, claude_version,
//     glight_version, mobile_mcp_version, maestro_version,
//     device: { serial, glight_id, api_level, model },
//     timings_s: { install, init, setup, devices_use, agent, replay, first_green },
//     agent: lib.parseStream(..).result, isolation: lib.parseStream(..).init,
//     budget_capped, device_shell_commands, outcome: { passed, replay_exit, verdict }, aborted }
//   plus dry_run: true on a --dry-run repetition.
//
// Exit 64 on bad usage, 1 when a precondition is missing, else 0 (a failing
// repetition is data).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const lib = require('./lib.js');
const { round1 } = lib;
const {
  REPO, sh, baseEnv, probeDevice, stopGlight, resetDevice, prepareProject, writeScrubbed, installMaestro, maestroEnv, maestroTest,
} = require('./harness.js');

const MOBILE_MCP_DIR = path.join(REPO, 'node_modules/@mobilenext/mobile-mcp');
const MOBILE_MCP_ENTRY = path.join(MOBILE_MCP_DIR, 'lib/index.js');
// A hung agent would otherwise stall the whole batch; the budget cap bounds
// cost, this bounds wall time.
const AGENT_TIMEOUT_MS = 45 * 60 * 1000;

const USAGE = `usage: node bench.mjs --arm ${lib.ARMS.join('|')} --flow ${Object.keys(lib.FLOWS).join('|')} --reps N --device <adb serial> --glight-device <id> --out <dir> [--glight-version <v>] [--dry-run <flow.yaml>]

Spends money: one paid claude call per rep, capped at $${lib.BUDGET_USD} each.
Needs ANTHROPIC_API_KEY, adb and claude on PATH, and a booted emulator with the app installed.
--glight-device is not needed on the maestro arm. --dry-run <flow.yaml> (maestro arm
only) calls no model: the file stands in for the agent's flow and is replayed.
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
        'dry-run': { type: 'string' },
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
  for (const k of ['arm', 'flow', 'reps', 'device', 'out']) if (!values[k]) usage(`--${k} is required`);
  if (!lib.ARMS.includes(values.arm)) usage(`unknown arm: ${values.arm}`);
  if (values.arm !== 'maestro' && !values['glight-device']) usage('--glight-device is required');
  if (values['dry-run'] !== undefined) {
    if (values.arm !== 'maestro') usage('--dry-run is for the maestro arm only');
    if (!fs.existsSync(values['dry-run'])) usage(`--dry-run file not found: ${values['dry-run']}`);
  }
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
    glightDevice: values['glight-device'] ?? null,
    out: path.resolve(values.out),
    glightVersion: values['glight-version'],
    dryRun: values['dry-run'] === undefined ? null : path.resolve(values['dry-run']),
    prompt: fs.readFileSync(promptFile, 'utf8'),
  };
}

function preflight(opts) {
  if (!opts.dryRun && !process.env.ANTHROPIC_API_KEY) die('ANTHROPIC_API_KEY is not set (--bare reads no OAuth token or keychain)');
  const { device, problem } = probeDevice(opts.device, opts.glightDevice);
  if (problem) die(problem);
  let claudeVersion = null;
  if (!opts.dryRun) {
    const claude = sh('claude', ['--version']);
    if (claude.status !== 0) die('claude is not on PATH or `claude --version` failed');
    claudeVersion = claude.stdout.trim();
  }
  let mobileMcpVersion = null;
  if (opts.arm === 'raw') {
    if (!fs.existsSync(MOBILE_MCP_ENTRY)) die(`mobile-mcp not found at ${MOBILE_MCP_ENTRY}; run npm ci in the repo`);
    mobileMcpVersion = JSON.parse(fs.readFileSync(path.join(MOBILE_MCP_DIR, 'package.json'), 'utf8')).version;
  }
  if (opts.arm === 'maestro') {
    if (sh('curl', ['--version']).status !== 0) die('curl is not on PATH (the maestro arm downloads Maestro with it)');
    if (sh('unzip', ['-v']).status !== 0) die('unzip is not on PATH (the maestro arm unpacks Maestro with it)');
  }
  return { claudeVersion, mobileMcpVersion, device };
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

// Ends the previous repetition's glight session (or any left over before the
// first) and the mobilecli daemon, removes its temp root, clears the app.
function resetBetweenReps(opts, prev) {
  const ctx = prev ? { cwd: prev.root.project, env: prev.env } : { cwd: os.tmpdir(), env: baseEnv() };
  const problem = resetDevice({ device: opts.device, flow: opts.flow, ...ctx });
  if (prev) fs.rmSync(prev.root.root, { recursive: true, force: true });
  return problem;
}

// Spawns claude and kills it the moment its init event fails the isolation
// check. Resolves with the wall time, an abort reason (or null), and every
// complete stdout line with its arrival time (epoch seconds): [{ t, line }].
function runAgent({ args, cwd, env, streamPath, arm }) {
  return new Promise((resolve) => {
    const t = Date.now();
    const out = fs.createWriteStream(streamPath);
    let aborted = null;
    let checked = false;
    let pending = '';
    let stderr = '';
    const lines = [];
    const child = spawn('claude', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      aborted = aborted || `agent exceeded ${AGENT_TIMEOUT_MS / 60000} min`;
      child.kill('SIGTERM');
    }, AGENT_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      out.write(chunk);
      const now = Date.now() / 1000;
      pending += chunk.toString('utf8');
      const complete = pending.split('\n');
      pending = complete.pop();
      for (const l of complete) {
        lines.push({ t: now, line: l });
        if (checked) continue;
        const { init } = lib.parseStream(l);
        if (!init) continue;
        checked = true;
        const problems = lib.isolationProblems(init, arm);
        if (problems.length) {
          aborted = `isolation: ${problems.join('; ')}`;
          child.kill('SIGTERM');
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    const finish = (reason) => {
      clearTimeout(timer);
      if (pending) lines.push({ t: Date.now() / 1000, line: pending });
      pending = '';
      out.end(() => {
        if (!aborted && reason) aborted = reason;
        if (!aborted && !checked) aborted = 'isolation: no init event';
        resolve({ seconds: (Date.now() - t) / 1000, aborted, stderr, lines });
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

// The outcome of a run on an arm that saves a test and replays it (glight,
// maestro), with the arm's pieces: agentGreen() (the agent's first green run,
// epoch seconds, or null), savedTest() (the saved test's absolute path, or
// null) and replay(saved) (sh's result plus green, when it went green).
// lib.replayingOutcome decides; this records it in rec and copies the saved
// test beside the run file.
function replayingArmOutcome({ opts, r, rep, rec, t0 }, arm) {
  const saved = arm.savedTest();
  const o = lib.replayingOutcome({ agentGreen: arm.agentGreen(), aborted: rec.aborted, saved: saved !== null, replay: () => arm.replay(saved) });
  rec.timings_s.replay = round1(o.replaySeconds);
  rec.outcome.replay_exit = o.replayExit;
  rec.timings_s.first_green = o.green === null ? null : round1(o.green - t0);
  if (saved) {
    const name = lib.SAVED_TESTS[opts.arm].fileName({ arm: opts.arm, flow: opts.flow, rep });
    writeScrubbed(path.join(opts.out, 'runs', name), fs.readFileSync(saved, 'utf8'), r.root);
  }
  rec.outcome.passed = o.green !== null;
}

async function runRep(opts, env0, rep, prev) {
  const r = makeRoot();
  const started = new Date().toISOString();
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
    maestro_version: null,
    device: env0.device,
    timings_s: timings,
    agent: null,
    isolation: null,
    budget_capped: false,
    outcome,
    aborted: null,
    device_shell_commands: [],
  };
  if (opts.dryRun) rec.dry_run = true;
  let env = { ...baseEnv(), CLAUDE_CONFIG_DIR: r['claude-config'] };
  const state = { root: r, env };

  const done = () => {
    const name = lib.runFileName({ arm: opts.arm, flow: opts.flow, rep });
    writeScrubbed(path.join(opts.out, 'runs', name), rec, r.root);
    const cost = rec.agent && rec.agent.total_cost_usd != null ? `$${rec.agent.total_cost_usd.toFixed(2)}` : '-';
    process.stdout.write(
      `${opts.arm} ${opts.flow} rep ${rep}: ${outcome.passed ? 'PASS' : 'FAIL'}` +
        ` cost ${cost} agent ${timings.agent ?? '-'}s first_green ${timings.first_green ?? '-'}s` +
        `${rec.budget_capped ? ' (budget capped)' : ''}${rec.aborted ? ` (aborted: ${rec.aborted})` : ''}\n`,
    );
    return state;
  };

  const resetProblem = resetBetweenReps(opts, prev);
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
    const prep = prepareProject({ cwd: r.project, env, glightDevice: opts.glightDevice });
    for (const [key, seconds] of Object.entries(prep.timings)) timings[key] = round1(seconds);
    if (prep.failed) {
      rec.aborted = `glight ${prep.failed.args.join(' ')} exited ${prep.failed.status}`;
      return done();
    }
    mcpConfigPath = path.join(r.project, '.mcp.json');
  } else if (opts.arm === 'maestro') {
    t0 = Date.now() / 1000;
    const install = installMaestro({ root: r.root });
    if (install.problem) {
      rec.aborted = install.problem;
      return done();
    }
    timings.install = round1(install.seconds);
    rec.maestro_version = install.version;
    const menv = maestroEnv({ env, maestroHome: install.home, root: r.root });
    if (menv.problem) {
      rec.aborted = menv.problem;
      return done();
    }
    env = menv.env;
    state.env = env;
    mcpConfigPath = path.join(r.root, 'maestro-mcp.json');
    // The server gets the workaround and the adb-free PATH named here, not
    // only through whatever Claude Code passes its MCP children.
    const serverEnv = { PATH: env.PATH, JAVA_OPTS: env.JAVA_OPTS, MAESTRO_CLI_NO_ANALYTICS: env.MAESTRO_CLI_NO_ANALYTICS };
    fs.writeFileSync(
      mcpConfigPath,
      JSON.stringify({ mcpServers: { maestro: { command: install.bin, args: ['mcp', '--working-dir', r.project], env: serverEnv } } }, null, 2),
    );
  } else {
    mcpConfigPath = path.join(r.root, 'raw-mcp.json');
    fs.writeFileSync(
      mcpConfigPath,
      JSON.stringify({ mcpServers: { 'mobile-mcp': { command: process.execPath, args: [MOBILE_MCP_ENTRY] } } }, null, 2),
    );
  }

  let parsed = { init: null, result: null };
  let timedEvents = [];
  if (opts.dryRun) {
    // No model call: the given flow stands in for the one the agent saves.
    const target = path.join(r.project, lib.maestroFlowPath(opts.flow));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(opts.dryRun, target);
  } else {
    const agent = await runAgent({
      args: lib.claudeArgs({ arm: opts.arm, prompt: opts.prompt, mcpConfigPath, projectDir: r.project }),
      cwd: r.project,
      env,
      streamPath: r.stream,
      arm: opts.arm,
    });
    timings.agent = round1(agent.seconds);
    const streamText = fs.readFileSync(r.stream, 'utf8');
    parsed = lib.parseStream(streamText);
    timedEvents = agent.lines.flatMap(({ t, line }) => lib.streamEvents(line).map((ev) => ({ t, ev })));
    rec.device_shell_commands = lib.deviceShellCommands(streamText);
    rec.agent = parsed.result;
    rec.isolation = parsed.init;
    rec.budget_capped = lib.budgetCapped(parsed.result);
    rec.aborted = agent.aborted;
    if (!parsed.result && !rec.aborted) rec.aborted = `no result event; claude stderr: ${agent.stderr.trim().slice(-500)}`;
  }

  if (opts.arm === 'glight') {
    replayingArmOutcome({ opts, r, rep, rec, t0 }, {
      // The shim logs every glight call, the agent's and the harness's replay.
      agentGreen: () => lib.firstGreenRun(readCalls(r)),
      // The scenario it was asked for, else the newest it saved.
      savedTest() {
        const wanted = path.join(r.project, lib.SAVED_TESTS.glight.projectPath(opts.flow));
        const dir = path.dirname(wanted);
        if (fs.existsSync(wanted)) return wanted;
        const newest = newestJson(dir);
        return newest ? path.join(dir, newest) : null;
      },
      replay(saved) {
        const res = sh('glight', ['run', path.relative(r.project, saved), '--device', opts.glightDevice], { cwd: r.project, env });
        return { ...res, green: lib.firstGreenRun(readCalls(r)) };
      },
    });
  } else if (opts.arm === 'maestro') {
    const flowRel = lib.SAVED_TESTS.maestro.projectPath(opts.flow);
    replayingArmOutcome({ opts, r, rep, rec, t0 }, {
      agentGreen: () => lib.firstGreenFlow(timedEvents, flowRel),
      savedTest: () => {
        const abs = path.join(r.project, flowRel);
        return fs.existsSync(abs) ? abs : null;
      },
      replay() {
        const res = maestroTest({ cwd: r.project, env, device: opts.device, flowPath: flowRel });
        return { ...res, green: Date.now() / 1000 };
      },
    });
  } else {
    outcome.verdict = lib.rawVerdict(parsed.result && parsed.result.result);
    outcome.passed = outcome.verdict === 'pass';
  }
  // On every arm, a run that hit the budget cap, was aborted or ran adb, xcrun
  // or uiautomator through a shell fails, whatever it produced. Only the
  // glight and maestro arms have a shell, so in practice the last applies to
  // them (user decision, 2026-12-11).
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
    stopGlight({ cwd: prev.root.project, env: prev.env });
    fs.rmSync(prev.root.root, { recursive: true, force: true });
  }
}

main().catch((err) => die(err.stack || String(err)));
