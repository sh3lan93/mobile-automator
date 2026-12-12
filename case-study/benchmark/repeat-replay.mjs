#!/usr/bin/env node
// The #528 repeat replays: replays the saved tests of a measured results
// directory many times, interleaved, each with a hard timeout, to see whether
// a replay ever hangs or fails. Every replay is one call of replay.mjs, so it
// installs, resets and times exactly as replay.mjs does; this script only
// orders the calls, kills one that runs past the timeout and files the record.
//
// THIS SPENDS NO MONEY. No model is called (replay.mjs calls none).
//
// Usage:
//   node case-study/benchmark/repeat-replay.mjs --results <results dir>
//     --device <adb serial> --glight-device <id> [--flow watchlist]
//     [--plan <plan>] [--timeout-s 180] [--scratch <dir>]
//
//   --results     a results directory bench.mjs wrote: its runs/ holds the
//                 run files and saved tests. The records go to
//                 <results>/repeat-replays/ (lib.REPEAT_REPLAYS_DIR).
//   --plan        the replays in order, as lib.parsePlan reads it; default
//                 lib.REPEAT_PLAN, the order the committed 2026-12-12 set ran
//                 in: 10x (maestro 2, glight 2), then 5x (maestro 1, glight 1,
//                 maestro 3, glight 3).
//   --timeout-s   the hard timeout per replay, in seconds (default 180).
//   --scratch     where each replay's scratch results dir goes (default a
//                 new temp dir, removed at the end).
//   --glight-device is needed only when the plan has a glight replay.
//
// Per replay n of the plan: a scratch dir <scratch>/<n>-<arm>-<rep>/runs/
// gets a copy of that rep's run file and saved test (lib.runFileName,
// lib.SAVED_TESTS[arm].fileName); replay.mjs --arm <arm> --flow <flow>
// --out <that dir> runs in its own process group; if it is still running at
// the timeout the whole group is killed (SIGKILL), any Maestro JVM and the
// glight session and mobilecli daemons it left are killed (its temp dirs
// stay in the OS temp dir), and a hang record is written
// (lib.hangRecord, <NN>-<arm>-<flow>-<rep>.hang.json). Otherwise the replay
// file replay.mjs wrote is copied byte for byte to
// <NN>-<arm>-<flow>-<rep>.json (lib.repeatReplayFileName). A replay.mjs that
// exits without a replay file (a precondition, exit 1) writes nothing; it is
// reported, and the script exits 1 at the end. replay.mjs's own output goes
// to <scratch dir>/replay.log. The batch holds harness.keepAwake, as each
// replay.mjs does.
//
// Numbering starts at 01 on every call, so give each batch its own results
// directory (or move the records first): a second call overwrites the first.
//
// Exit 64 on bad usage, 1 when a replay produced no record, else 0 (a failed
// or hung replay is data).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const lib = require('./lib.js');
const { sh, keepAwake } = require('./harness.js');

const REPLAY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'replay.mjs');

const USAGE = `usage: node repeat-replay.mjs --results <results dir> --device <adb serial> --glight-device <id>
  [--flow ${Object.keys(lib.FLOWS).join('|')}] [--plan <plan>] [--timeout-s 180] [--scratch <dir>]

Spends no money: calls replay.mjs once per replay, no model.
Default plan: ${lib.REPEAT_PLAN}
`;

function usage(msg) {
  if (msg) process.stderr.write(`repeat-replay: ${msg}\n`);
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
        results: { type: 'string' },
        device: { type: 'string' },
        'glight-device': { type: 'string' },
        flow: { type: 'string', default: 'watchlist' },
        plan: { type: 'string', default: lib.REPEAT_PLAN },
        'timeout-s': { type: 'string', default: '180' },
        scratch: { type: 'string' },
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
  for (const k of ['results', 'device']) if (!values[k]) usage(`--${k} is required`);
  if (!lib.FLOWS[values.flow]) usage(`unknown flow: ${values.flow}`);
  let plan;
  try {
    plan = lib.parsePlan(values.plan);
  } catch (err) {
    usage(err.message);
  }
  if (plan.some((p) => p.arm === 'glight') && !values['glight-device']) usage('--glight-device is required for a glight replay');
  const timeoutS = Number(values['timeout-s']);
  if (!Number.isFinite(timeoutS) || timeoutS <= 0) usage(`--timeout-s must be a positive number, got ${values['timeout-s']}`);
  const results = path.resolve(values.results);
  const runsDir = path.join(results, 'runs');
  for (const { arm, rep } of plan) {
    for (const f of [lib.runFileName({ arm, flow: values.flow, rep }), lib.SAVED_TESTS[arm].fileName({ arm, flow: values.flow, rep })]) {
      if (!fs.existsSync(path.join(runsDir, f))) usage(`${f} is not in ${runsDir}`);
    }
  }
  return {
    results,
    runsDir,
    device: values.device,
    glightDevice: values['glight-device'] ?? null,
    flow: values.flow,
    plan,
    timeoutS,
    scratch: values.scratch ? path.resolve(values.scratch) : null,
  };
}

// One replay.mjs call in its own process group, killed whole at the timeout.
// Resolves { hung, code }.
function replayOnce(opts, { arm, rep }, dir) {
  const args = [REPLAY, '--arm', arm, '--flow', opts.flow, '--device', opts.device, '--out', dir];
  if (arm === 'glight') args.push('--glight-device', opts.glightDevice);
  const log = fs.openSync(path.join(dir, 'replay.log'), 'w');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', log, log] });
    let hung = false;
    const timer = setTimeout(() => {
      hung = true;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }, opts.timeoutS * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.closeSync(log);
      if (hung) {
        // A killed replay leaves the Maestro JVM, or the glight session
        // daemon (run from replay.mjs's temp npm prefix) and its mobilecli
        // daemon, behind; clear them so the next replay starts clean.
        sh('pkill', ['-9', '-f', 'maestro.cli.AppKt']);
        sh('pkill', ['-f', 'glight-replay-npm-.*glight-session-daemon']);
        sh('pkill', ['-f', 'mobilecli.* daemon']);
      }
      resolve({ hung, code });
    });
  });
}

async function main() {
  const opts = parseOptions(process.argv.slice(2));
  const outDir = path.join(opts.results, lib.REPEAT_REPLAYS_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  const scratch = opts.scratch || fs.mkdtempSync(path.join(os.tmpdir(), 'glight-repeat-replay-'));
  const stopKeepAwake = keepAwake();
  const total = opts.plan.length;
  let missing = 0;
  try {
    for (const [i, step] of opts.plan.entries()) {
      const n = i + 1;
      const { arm, rep } = step;
      const flow = opts.flow;
      const dir = path.join(scratch, `${n}-${arm}-${rep}`);
      fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
      for (const f of [lib.runFileName({ arm, flow, rep }), lib.SAVED_TESTS[arm].fileName({ arm, flow, rep })]) {
        fs.copyFileSync(path.join(opts.runsDir, f), path.join(dir, 'runs', f));
      }
      const startedAt = new Date().toISOString();
      const { hung, code } = await replayOnce(opts, step, dir);
      let line;
      if (hung) {
        const name = lib.repeatReplayFileName({ n, total, arm, flow, rep, hang: true });
        fs.writeFileSync(path.join(outDir, name), JSON.stringify(lib.hangRecord({ arm, flow, rep, timeoutS: opts.timeoutS, startedAt }), null, 2) + '\n');
        line = `HANG (killed at ${opts.timeoutS} s) -> ${name}`;
      } else {
        const written = path.join(dir, 'replays', lib.replayFileName({ arm, flow, rep }));
        if (fs.existsSync(written)) {
          const name = lib.repeatReplayFileName({ n, total, arm, flow, rep });
          fs.copyFileSync(written, path.join(outDir, name));
          const r = JSON.parse(fs.readFileSync(written, 'utf8'));
          line = `${r.passed ? 'PASS' : 'FAIL'} ${r.replay_s}s -> ${name}`;
        } else {
          missing += 1;
          line = `NO RECORD (replay.mjs exited ${code}; see ${path.join(dir, 'replay.log')})`;
        }
      }
      process.stdout.write(`${n}/${total} ${arm} ${flow} rep ${rep}: ${line}\n`);
    }
  } finally {
    stopKeepAwake();
    if (!opts.scratch && !missing) fs.rmSync(scratch, { recursive: true, force: true });
  }
  return missing ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`repeat-replay: ${err.stack || String(err)}\n`);
    process.exitCode = 1;
  },
);
