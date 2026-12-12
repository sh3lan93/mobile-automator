#!/usr/bin/env node
// The #524 benchmark's agent-free replay: runs `glight run` on every scenario
// the glight arm saved for one flow, and writes one replay file per scenario.
//
// THIS SPENDS NO MONEY. No model is called: `glight run` replays the saved
// steps on the device by itself. No API key is needed.
//
// Usage:
//   node case-study/benchmark/replay.mjs --flow watchlist|notesnook
//     --device <adb serial> --glight-device <id> --out <results dir>
//
//   --device is the adb serial (emulator-5554); --glight-device is the id
//   `glight devices` lists for it (the AVD name), as for bench.mjs.
//   --out is a results directory bench.mjs wrote: its runs/ holds
//   glight-<flow>-<rep>.scenario.json beside glight-<flow>-<rep>.json.
//
// Needs:
//   - a booted Android emulator with the flow's app installed; its data is
//     cleared with `pm clear` before every replay, as before every measured run
//   - `adb` on PATH, and npm to install glight-cli
//
// Per scenario, in rep order: the glight-cli version its run file records is
// installed once into a temp npm prefix (reused by every rep that recorded
// the same version; not timed); harness.resetDevice ends any glight session,
// kills the mobilecli daemon and clears the app; a fresh temp project gets
// `glight init --agent claude`, `glight setup --mode agnostic` and
// `glight devices use` (not timed); the scenario is copied to
// .glight/scenarios/<scenario id>.json; then `glight run` on it is the timed
// part (wall seconds, 0.1 s). The session is ended and the temp dirs removed
// at the end.
//
// Replay file, schema 1 (<out>/replays/<flow>-<rep>.json, lib.replayRecord),
// scrubbed of local paths; no other file is written:
//   { schema, kind: 'replay', flow, rep, source_run, started_at,
//     glight_version, mobile_mcp_version, device: { serial, glight_id,
//     api_level, model }, replay_s, exit_code, envelope_ok, run_status,
//     passed }
//   envelope_ok and run_status are the run envelope's ok and data.status
//   (null when stdout is not the envelope); passed is exit_code === 0.
//
// Exit 64 on bad usage, 1 when a precondition is missing (no device, no saved
// scenario, a run file without glight_version, an install or setup step that
// fails), else 0 (a failing replay is data).

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const lib = require('./lib.js');
const { sh, baseEnv, stopGlight, resetDevice, writeScrubbed } = require('./harness.js');

const USAGE = `usage: node replay.mjs --flow ${Object.keys(lib.FLOWS).join('|')} --device <adb serial> --glight-device <id> --out <results dir>

Spends no money: replays the glight arm's saved scenarios with \`glight run\`, no model.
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
  for (const k of ['flow', 'device', 'glight-device', 'out']) if (!values[k]) usage(`--${k} is required`);
  if (!lib.FLOWS[values.flow]) usage(`unknown flow: ${values.flow}`);
  return { flow: values.flow, device: values.device, glightDevice: values['glight-device'], out: path.resolve(values.out) };
}

function preflight(opts) {
  const adb = sh('adb', ['devices']);
  if (adb.status !== 0) throw new Precondition('adb is not on PATH or `adb devices` failed');
  const online = adb.stdout
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((cols) => cols[1] === 'device')
    .map((cols) => cols[0]);
  if (!online.includes(opts.device)) throw new Precondition(`device ${opts.device} is not in \`adb devices\` (online: ${online.join(', ') || 'none'})`);
  const prop = (name) => sh('adb', ['-s', opts.device, 'shell', 'getprop', name]).stdout.trim() || null;
  const api = prop('ro.build.version.sdk');
  return { serial: opts.device, glight_id: opts.glightDevice, api_level: api === null ? null : Number(api), model: prop('ro.product.model') };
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
    const res = sh('npm', ['i', '-g', '--prefix', prefix, `glight-cli@${version}`], { env: baseEnv() });
    if (res.status !== 0) throw new Precondition(`npm install glight-cli@${version} exited ${res.status}: ${res.stderr.trim().slice(-500)}`);
    const env = { ...baseEnv(), PATH: `${path.join(prefix, 'bin')}${path.delimiter}${baseEnv().PATH}` };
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
  const steps = [
    ['init', '--agent', 'claude'],
    ['setup', '--mode', 'agnostic'],
    ['devices', 'use', opts.glightDevice],
  ];
  for (const args of steps) {
    const res = sh('glight', args, ctx);
    if (res.status !== 0) throw new Precondition(`rep ${rep}: glight ${args.join(' ')} exited ${res.status}: ${(res.stdout + res.stderr).trim().slice(-500)}`);
  }
  const target = `.glight/scenarios/${flow.scenarioId}.json`;
  fs.mkdirSync(path.join(project, '.glight', 'scenarios'), { recursive: true });
  fs.copyFileSync(path.join(runsDir, `glight-${opts.flow}-${rep}.scenario.json`), path.join(project, target));

  const startedAt = new Date().toISOString();
  const run = sh('glight', ['run', target, '--device', opts.glightDevice], ctx);
  const rec = lib.replayRecord({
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
  writeScrubbed(path.join(opts.out, 'replays', lib.replayFileName({ flow: opts.flow, rep })), rec, root);
  process.stdout.write(
    `replay ${opts.flow} rep ${rep}: ${rec.passed ? 'PASS' : 'FAIL'} ${rec.replay_s}s exit ${rec.exit_code} status ${rec.run_status ?? '-'}\n`,
  );
  return ctx;
}

function main() {
  const opts = parseOptions(process.argv.slice(2));
  let last = null;
  try {
    const device = preflight(opts);
    const runsDir = path.join(opts.out, 'runs');
    const reps = fs.existsSync(runsDir) ? lib.scenarioReps(fs.readdirSync(runsDir), opts.flow) : [];
    if (!reps.length) throw new Precondition(`no glight-${opts.flow}-<rep>.scenario.json in ${runsDir}`);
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
