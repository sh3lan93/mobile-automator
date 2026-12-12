#!/usr/bin/env node
// The #524 benchmark's agent-free replay: runs `glight run` on every scenario
// the glight arm saved for one flow (or `maestro test` on every flow the
// maestro arm saved, with --arm maestro), and writes one replay file per
// scenario or flow.
//
// THIS SPENDS NO MONEY. No model is called: `glight run` (`maestro test`)
// replays the saved steps on the device by itself. No API key is needed.
//
// Usage:
//   node case-study/benchmark/replay.mjs [--arm glight|maestro] --flow watchlist|notesnook
//     --device <adb serial> --glight-device <id> --out <results dir>
//
//   --arm defaults to glight. --device is the adb serial (emulator-5554);
//   --glight-device is the id `glight devices` lists for it (the AVD name),
//   as for bench.mjs, and is not needed with --arm maestro.
//   --out is a results directory bench.mjs wrote: its runs/ holds
//   glight-<flow>-<rep>.scenario.json beside glight-<flow>-<rep>.json, or
//   maestro-<flow>-<rep>.flow.yaml beside maestro-<flow>-<rep>.json.
//
// Needs:
//   - a booted Android emulator with the flow's app installed; its data is
//     cleared with `pm clear` before every replay, as before every measured run
//   - `adb` on PATH, and npm to install glight-cli (glight), or curl, unzip
//     and a Java runtime (maestro)
//
// Maestro: every run file must record lib.MAESTRO.version as its
// maestro_version (the version this harness pins). That Maestro is installed
// once into a temp root (harness.installMaestro, maestroEnv; not timed);
// then per flow, in rep order: harness.resetDevice, the flow copied into a
// fresh temp project at .maestro/<scenario id>.yaml, and `maestro test` on it
// is the timed part. Written to <out>/replays/maestro-<flow>-<rep>.json.
//
// glight, per scenario, in rep order: the glight-cli version its run file records is
// installed once into a temp npm prefix (reused by every rep that recorded
// the same version; not timed); harness.resetDevice ends any glight session,
// kills the mobilecli daemon and clears the app; a fresh temp project gets
// `glight init --agent claude`, `glight setup --mode agnostic` and
// `glight devices use` (not timed); the scenario is copied to
// .glight/scenarios/<scenario id>.json; then `glight run` on it is the timed
// part (wall seconds, 0.1 s). The session is ended and the temp dirs removed
// at the end.
//
// Replay file, schema 1 (<out>/replays/<lib.replayFileName>, lib.replayRecord),
// scrubbed of local paths; no other file is written:
//   { schema, kind: 'replay', arm, flow, rep, source_run, started_at,
//     glight_version, mobile_mcp_version, maestro_version, device: { serial,
//     glight_id, api_level, model }, replay_s, exit_code, envelope_ok,
//     run_status, passed }
//   envelope_ok and run_status are the glight run envelope's ok and
//   data.status (null when stdout is not the envelope, as for maestro test);
//   passed is exit_code === 0. The first glight replays were written before
//   arm and maestro_version existed; aggregate.js reads them as glight.
//
// Exit 64 on bad usage, 1 when a precondition is missing (no device, no saved
// scenario or flow, a run file without glight_version or with another
// maestro_version, an install or setup step that fails), else 0 (a failing
// replay is data).

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const lib = require('./lib.js');
const {
  sh, baseEnv, probeDevice, stopGlight, resetDevice, prepareProject, writeScrubbed, installMaestro, maestroEnv, maestroTest,
} = require('./harness.js');

const REPLAY_ARMS = ['glight', 'maestro'];

const USAGE = `usage: node replay.mjs [--arm ${REPLAY_ARMS.join('|')}] --flow ${Object.keys(lib.FLOWS).join('|')} --device <adb serial> --glight-device <id> --out <results dir>

Spends no money: replays the glight arm's saved scenarios with \`glight run\` (or the
maestro arm's saved flows with \`maestro test\`), no model. --glight-device is not
needed with --arm maestro.
Needs adb on PATH and a booted emulator with the app installed.
`;

const tmpRoots = [];

class Precondition extends Error {}

function usage(msg) {
  if (msg) process.stderr.write(`replay: ${msg}\n`);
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
        arm: { type: 'string', default: 'glight' },
        flow: { type: 'string' },
        device: { type: 'string' },
        'glight-device': { type: 'string' },
        out: { type: 'string' },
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
  if (!REPLAY_ARMS.includes(values.arm)) usage(`unknown arm: ${values.arm}`);
  for (const k of ['flow', 'device', 'out']) if (!values[k]) usage(`--${k} is required`);
  if (values.arm === 'glight' && !values['glight-device']) usage('--glight-device is required');
  if (!lib.FLOWS[values.flow]) usage(`unknown flow: ${values.flow}`);
  return {
    arm: values.arm,
    flow: values.flow,
    device: values.device,
    glightDevice: values['glight-device'] ?? null,
    out: path.resolve(values.out),
  };
}

function preflight(opts) {
  const { device, problem } = probeDevice(opts.device, opts.glightDevice);
  if (problem) throw new Precondition(problem);
  return device;
}

function mkTmp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpRoots.push(dir);
  return dir;
}

// The installed glight-cli's own @mobilenext/mobile-mcp, wherever npm put it.
function installedMobileMcpVersion(prefix) {
  const pkgDir = path.join(prefix, 'lib', 'node_modules');
  for (const dir of [path.join(pkgDir, 'glight-cli', 'node_modules'), pkgDir]) {
    const file = path.join(dir, '@mobilenext', 'mobile-mcp', 'package.json');
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')).version || null;
  }
  return null;
}

// One npm prefix per glight-cli version, installed on first use.
function installer() {
  const installs = new Map();
  return (version) => {
    if (installs.has(version)) return installs.get(version);
    const prefix = mkTmp('glight-replay-npm-');
    const base = baseEnv();
    const res = sh('npm', ['i', '-g', '--prefix', prefix, `glight-cli@${version}`], { env: base });
    if (res.status !== 0) throw new Precondition(`npm install glight-cli@${version} exited ${res.status}: ${res.stderr.trim().slice(-500)}`);
    const env = { ...base, PATH: `${path.join(prefix, 'bin')}${path.delimiter}${base.PATH}` };
    const install = { prefix, env, mobileMcpVersion: installedMobileMcpVersion(prefix) };
    installs.set(version, install);
    return install;
  };
}

function replayRep(opts, device, install, version, rep, prev) {
  const flow = lib.FLOWS[opts.flow];
  const runsDir = path.join(opts.out, 'runs');
  const reset = resetDevice({ device: opts.device, flow: opts.flow, ...(prev || { cwd: os.tmpdir(), env: install.env }) });
  if (reset) throw new Precondition(`rep ${rep}: ${reset}`);
  const root = mkTmp('glight-replay-');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  const ctx = { cwd: project, env: install.env };
  const { failed } = prepareProject({ ...ctx, glightDevice: opts.glightDevice });
  if (failed) throw new Precondition(`rep ${rep}: glight ${failed.args.join(' ')} exited ${failed.status}: ${failed.output.trim().slice(-500)}`);
  const target = `.glight/scenarios/${flow.scenarioId}.json`;
  fs.mkdirSync(path.join(project, '.glight', 'scenarios'), { recursive: true });
  fs.copyFileSync(path.join(runsDir, lib.scenarioFileName({ arm: 'glight', flow: opts.flow, rep })), path.join(project, target));

  const startedAt = new Date().toISOString();
  const run = sh('glight', ['run', target, '--device', opts.glightDevice], ctx);
  const rec = lib.replayRecord({
    arm: 'glight',
    flow: opts.flow,
    rep,
    startedAt,
    glightVersion: version,
    mobileMcpVersion: install.mobileMcpVersion,
    device,
    seconds: run.seconds,
    exitCode: run.status,
    stdout: run.stdout,
  });
  writeScrubbed(path.join(opts.out, 'replays', lib.replayFileName({ arm: 'glight', flow: opts.flow, rep })), rec, root);
  process.stdout.write(
    `replay ${opts.flow} rep ${rep}: ${rec.passed ? 'PASS' : 'FAIL'} ${rec.replay_s}s exit ${rec.exit_code} status ${rec.run_status ?? '-'}\n`,
  );
  return ctx;
}

// The maestro arm's replays: one pinned Maestro install, then per flow a
// device reset and a timed `maestro test` in a fresh project. Returns the
// last replay's { cwd, env } for the final stopGlight.
function replayMaestro(opts, device) {
  const runsDir = path.join(opts.out, 'runs');
  const reps = fs.existsSync(runsDir) ? lib.flowReps(fs.readdirSync(runsDir), opts.flow) : [];
  if (!reps.length) throw new Precondition(`no ${lib.flowFileName({ arm: 'maestro', flow: opts.flow, rep: '<rep>' })} in ${runsDir}`);
  // Read every run file first, so a bad one stops the batch before any replay.
  for (const rep of reps) {
    const file = path.join(runsDir, lib.runFileName({ arm: 'maestro', flow: opts.flow, rep }));
    if (!fs.existsSync(file)) throw new Precondition(`${path.basename(file)} is missing`);
    const v = JSON.parse(fs.readFileSync(file, 'utf8')).maestro_version;
    if (v !== lib.MAESTRO.version) {
      throw new Precondition(`${path.basename(file)} records maestro_version ${v ?? 'none'}; this harness pins ${lib.MAESTRO.version}`);
    }
  }
  fs.mkdirSync(path.join(opts.out, 'replays'), { recursive: true });
  const installRoot = mkTmp('glight-replay-maestro-');
  const install = installMaestro({ root: installRoot });
  if (install.problem) throw new Precondition(install.problem);
  const menv = maestroEnv({ env: baseEnv(), maestroHome: install.home, root: installRoot });
  if (menv.problem) throw new Precondition(menv.problem);
  const target = lib.maestroFlowPath(opts.flow);
  let prev = null;
  for (const rep of reps) {
    const reset = resetDevice({ device: opts.device, flow: opts.flow, ...(prev || { cwd: os.tmpdir(), env: menv.env }) });
    if (reset) throw new Precondition(`rep ${rep}: ${reset}`);
    const root = mkTmp('glight-replay-');
    const project = path.join(root, 'project');
    fs.mkdirSync(path.join(project, path.dirname(target)), { recursive: true });
    fs.copyFileSync(path.join(runsDir, lib.flowFileName({ arm: 'maestro', flow: opts.flow, rep })), path.join(project, target));
    const ctx = { cwd: project, env: menv.env };

    const startedAt = new Date().toISOString();
    const run = maestroTest({ ...ctx, device: opts.device, flowPath: target });
    const rec = lib.replayRecord({
      arm: 'maestro',
      flow: opts.flow,
      rep,
      startedAt,
      glightVersion: null,
      mobileMcpVersion: null,
      maestroVersion: install.version,
      device,
      seconds: run.seconds,
      exitCode: run.status,
      stdout: run.stdout,
    });
    writeScrubbed(path.join(opts.out, 'replays', lib.replayFileName({ arm: 'maestro', flow: opts.flow, rep })), rec, root);
    process.stdout.write(`replay maestro ${opts.flow} rep ${rep}: ${rec.passed ? 'PASS' : 'FAIL'} ${rec.replay_s}s exit ${rec.exit_code}\n`);
    prev = ctx;
  }
  return prev;
}

function main() {
  const opts = parseOptions(process.argv.slice(2));
  let last = null;
  try {
    const device = preflight(opts);
    if (opts.arm === 'maestro') {
      last = replayMaestro(opts, device);
      return 0;
    }
    const runsDir = path.join(opts.out, 'runs');
    const reps = fs.existsSync(runsDir) ? lib.scenarioReps(fs.readdirSync(runsDir), opts.flow) : [];
    if (!reps.length) throw new Precondition(`no ${lib.scenarioFileName({ arm: 'glight', flow: opts.flow, rep: '<rep>' })} in ${runsDir}`);
    // Read every run file first, so a bad one stops the batch before any replay.
    const versions = reps.map((rep) => {
      const file = path.join(runsDir, lib.runFileName({ arm: 'glight', flow: opts.flow, rep }));
      if (!fs.existsSync(file)) throw new Precondition(`${path.basename(file)} is missing`);
      const v = JSON.parse(fs.readFileSync(file, 'utf8')).glight_version;
      if (!v) throw new Precondition(`${path.basename(file)} records no glight_version`);
      return v;
    });
    fs.mkdirSync(path.join(opts.out, 'replays'), { recursive: true });
    const install = installer();
    reps.forEach((rep, i) => {
      const inst = install(versions[i]);
      last = replayRep(opts, device, inst, versions[i], rep, last);
    });
    return 0;
  } catch (err) {
    process.stderr.write(`replay: ${err instanceof Precondition ? err.message : err.stack || String(err)}\n`);
    return 1;
  } finally {
    if (last) stopGlight(last);
    for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
  }
}

process.exitCode = main();
