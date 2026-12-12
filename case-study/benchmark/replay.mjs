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
// One loop for both arms, driven by lib.SAVED_TESTS and REPLAY_ARMS. Every
// run file is read first: it must record the version to install (glight: a
// glight_version; maestro: lib.MAESTRO.version, the version this harness
// pins). Then per saved test, in rep order: that version is installed once
// (not timed; glight-cli into a temp npm prefix, reused by every rep that
// recorded the same version; Maestro with harness.installMaestro and
// maestroEnv); harness.resetDevice ends any glight session, kills the
// mobilecli daemon and clears the app; a fresh temp project is prepared (not
// timed; glight: `glight init --agent claude`, `glight setup --mode agnostic`
// and `glight devices use`; maestro: nothing); the saved test is copied to
// its project path (.glight/scenarios/<scenario id>.json,
// .maestro/<scenario id>.yaml); then `glight run` (`maestro test`) on it is
// the timed part (wall seconds, 0.1 s). The session is ended and the temp
// dirs removed at the end. The whole batch holds harness.keepAwake, so the
// host cannot sleep and freeze the emulator mid-replay.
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
  sh, baseEnv, probeDevice, stopGlight, resetDevice, prepareProject, writeScrubbed, installMaestro, maestroEnv, maestroTest, keepAwake,
  REPLAY_NPM_PREFIX,
} = require('./harness.js');

// The arms that save a test: lib.SAVED_TESTS says where it lives and which
// version each run file asks for; REPLAY_ARMS below adds the I/O.
const REPLAY_ARM_NAMES = Object.keys(lib.SAVED_TESTS);

const USAGE = `usage: node replay.mjs [--arm ${REPLAY_ARM_NAMES.join('|')}] --flow ${Object.keys(lib.FLOWS).join('|')} --device <adb serial> --glight-device <id> --out <results dir>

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
  if (!REPLAY_ARM_NAMES.includes(values.arm)) usage(`unknown arm: ${values.arm}`);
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

// glight-cli <version> into a temp npm prefix.
function installGlight(version) {
  const prefix = mkTmp(REPLAY_NPM_PREFIX);
  const base = baseEnv();
  const res = sh('npm', ['i', '-g', '--prefix', prefix, `glight-cli@${version}`], { env: base });
  if (res.status !== 0) throw new Precondition(`npm install glight-cli@${version} exited ${res.status}: ${res.stderr.trim().slice(-500)}`);
  const env = { ...base, PATH: `${path.join(prefix, 'bin')}${path.delimiter}${base.PATH}` };
  return { env, glightVersion: version, mobileMcpVersion: installedMobileMcpVersion(prefix), maestroVersion: null };
}

// The pinned Maestro (versionOf has checked every run file asks for it) into
// a temp root, with maestroEnv's workaround.
function installPinnedMaestro() {
  const root = mkTmp('glight-replay-maestro-');
  const install = installMaestro({ root });
  if (install.problem) throw new Precondition(install.problem);
  const menv = maestroEnv({ env: baseEnv(), maestroHome: install.home, root });
  if (menv.problem) throw new Precondition(menv.problem);
  return { env: menv.env, glightVersion: null, mobileMcpVersion: null, maestroVersion: install.version };
}

// Per replaying arm: install(version) -> { env, glightVersion,
// mobileMcpVersion, maestroVersion } (not timed, once per version); prepare
// the fresh project (not timed); command, the timed replay of target.
const REPLAY_ARMS = {
  glight: {
    install: installGlight,
    prepare(ctx, opts, rep) {
      const { failed } = prepareProject({ ...ctx, glightDevice: opts.glightDevice });
      if (failed) throw new Precondition(`rep ${rep}: glight ${failed.args.join(' ')} exited ${failed.status}: ${failed.output.trim().slice(-500)}`);
    },
    command: (ctx, opts, target) => sh('glight', ['run', target, '--device', opts.glightDevice], ctx),
  },
  maestro: {
    install: installPinnedMaestro,
    prepare() {},
    command: (ctx, opts, target) => maestroTest({ ...ctx, device: opts.device, flowPath: target }),
  },
};

// The arm's saved tests in rep order, each with the version its run file
// records. Reads every run file first, so a bad one stops the batch before
// any replay.
function savedReps(opts) {
  const saved = lib.SAVED_TESTS[opts.arm];
  const runsDir = path.join(opts.out, 'runs');
  const reps = fs.existsSync(runsDir) ? saved.reps(fs.readdirSync(runsDir), opts.flow) : [];
  if (!reps.length) throw new Precondition(`no ${saved.fileName({ arm: opts.arm, flow: opts.flow, rep: '<rep>' })} in ${runsDir}`);
  return reps.map((rep) => {
    const file = path.join(runsDir, lib.runFileName({ arm: opts.arm, flow: opts.flow, rep }));
    if (!fs.existsSync(file)) throw new Precondition(`${path.basename(file)} is missing`);
    const { version, problem } = saved.versionOf(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (problem) throw new Precondition(`${path.basename(file)} ${problem}`);
    return { rep, version, savedFile: path.join(runsDir, saved.fileName({ arm: opts.arm, flow: opts.flow, rep })) };
  });
}

// One replay: device reset, a fresh prepared project with the saved test at
// its project path, the timed command, the replay file. Returns { cwd, env }
// for the next reset.
function replayRep(opts, device, arm, install, { rep, savedFile }, prev) {
  const reset = resetDevice({ device: opts.device, flow: opts.flow, ...(prev || { cwd: os.tmpdir(), env: install.env }) });
  if (reset) throw new Precondition(`rep ${rep}: ${reset}`);
  const root = mkTmp('glight-replay-');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  const ctx = { cwd: project, env: install.env };
  arm.prepare(ctx, opts, rep);
  const target = lib.SAVED_TESTS[opts.arm].projectPath(opts.flow);
  fs.mkdirSync(path.join(project, path.dirname(target)), { recursive: true });
  fs.copyFileSync(savedFile, path.join(project, target));

  const startedAt = new Date().toISOString();
  const run = arm.command(ctx, opts, target);
  const rec = lib.replayRecord({
    arm: opts.arm,
    flow: opts.flow,
    rep,
    startedAt,
    glightVersion: install.glightVersion,
    mobileMcpVersion: install.mobileMcpVersion,
    maestroVersion: install.maestroVersion,
    device,
    seconds: run.seconds,
    exitCode: run.status,
    stdout: run.stdout,
  });
  writeScrubbed(path.join(opts.out, 'replays', lib.replayFileName({ arm: opts.arm, flow: opts.flow, rep })), rec, root);
  process.stdout.write(
    `replay ${opts.arm} ${opts.flow} rep ${rep}: ${rec.passed ? 'PASS' : 'FAIL'} ${rec.replay_s}s exit ${rec.exit_code} status ${rec.run_status ?? '-'}\n`,
  );
  return ctx;
}

function main() {
  const opts = parseOptions(process.argv.slice(2));
  // The host stays awake for the whole batch: a sleep freezes the emulator.
  const stopKeepAwake = keepAwake();
  let last = null;
  try {
    const device = preflight(opts);
    const reps = savedReps(opts);
    fs.mkdirSync(path.join(opts.out, 'replays'), { recursive: true });
    const arm = REPLAY_ARMS[opts.arm];
    const installs = new Map();
    for (const saved of reps) {
      if (!installs.has(saved.version)) installs.set(saved.version, arm.install(saved.version));
      last = replayRep(opts, device, arm, installs.get(saved.version), saved, last);
    }
    return 0;
  } catch (err) {
    process.stderr.write(`replay: ${err instanceof Precondition ? err.message : err.stack || String(err)}\n`);
    return 1;
  } finally {
    if (last) stopGlight(last);
    for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
    stopKeepAwake();
  }
}

process.exitCode = main();
