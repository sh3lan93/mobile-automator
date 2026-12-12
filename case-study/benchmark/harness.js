'use strict';

// The I/O both benchmark scripts share (bench.mjs runs the agent, replay.mjs
// replays the saved scenarios). One copy, so a measured run and a replay start
// from the same device state and write files scrubbed the same way. lib.js
// stays pure; this module runs processes and writes files. Tested by
// tests/unit/case-study/benchmark-harness.test.js.
//
// Contract:
//   REPO                    this repo's root.
//   sh(cmd, args, opts)     spawnSync with wall time; never throws. Returns
//                           { status (null when it could not start), stdout,
//                           stderr, seconds }.
//   withoutAdb(PATH)        PATH minus every directory holding an `adb`.
//   baseEnv(env)            env (default process.env) minus CLAUDE* variables,
//                           with withoutAdb applied to PATH: no agent or glight
//                           child is handed the device shell.
//   probeDevice(serial, glightId)
//                           checks `adb devices` lists serial online and reads
//                           its API level and model. Returns { device:
//                           { serial, glight_id, api_level, model } } (a
//                           getprop with no output is null), or { problem }
//                           naming what is wrong.
//   stopGlight({cwd, env})  `glight session end` in cwd, then kill the detached
//                           mobilecli host daemon (it holds the device; see
//                           CLAUDE.md, Known rough edges).
//   resetDevice({device, flow, cwd, env})
//                           stopGlight, then `pm clear` the flow's app. Returns
//                           null, or the problem when pm clear did not report
//                           Success.
//   prepareProject({cwd, env, glightDevice})
//                           the project setup both scripts run, in order:
//                           `glight init --agent claude`, `glight setup --mode
//                           agnostic`, `glight devices use <glightDevice>`,
//                           stopping at the first that exits non-zero.
//                           Returns { timings: { init, setup, devices_use }
//                           (wall seconds, unrounded; null for a step not
//                           run), failed: null | { args, status, output } }
//                           (output is stdout + stderr).
//   localPaths(tmpRoot)     the replacement map for lib.scrubPaths: the temp
//                           root (and its real path) -> <tmp>, REPO -> <repo>,
//                           home -> ~.
//   writeScrubbed(file, value, tmpRoot)
//                           writes value with localPaths(tmpRoot) scrubbed: an
//                           object as pretty JSON plus newline, a string as is.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const lib = require('./lib');

const REPO = path.resolve(__dirname, '../..');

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

function withoutAdb(pathValue) {
  return pathValue
    .split(path.delimiter)
    .filter((dir) => dir && !fs.existsSync(path.join(dir, 'adb')))
    .join(path.delimiter);
}

function baseEnv(source = process.env) {
  const env = Object.fromEntries(Object.entries(source).filter(([k]) => !k.startsWith('CLAUDE')));
  env.PATH = withoutAdb(source.PATH || '');
  return env;
}

function probeDevice(serial, glightId, run = sh) {
  const adb = run('adb', ['devices']);
  if (adb.status !== 0) return { problem: 'adb is not on PATH or `adb devices` failed' };
  const online = adb.stdout
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((cols) => cols[1] === 'device')
    .map((cols) => cols[0]);
  if (!online.includes(serial)) return { problem: `device ${serial} is not in \`adb devices\` (online: ${online.join(', ') || 'none'})` };
  const prop = (name) => run('adb', ['-s', serial, 'shell', 'getprop', name]).stdout.trim() || null;
  const api = prop('ro.build.version.sdk');
  return { device: { serial, glight_id: glightId, api_level: api === null ? null : Number(api), model: prop('ro.product.model') } };
}

function stopGlight({ cwd, env }, run = sh) {
  run('glight', ['session', 'end'], { cwd, env });
  run('pkill', ['-f', 'mobilecli.* daemon']);
}

function resetDevice({ device, flow, cwd, env }, run = sh) {
  stopGlight({ cwd, env }, run);
  const clear = run('adb', ['-s', device, 'shell', 'pm', 'clear', lib.FLOWS[flow].package]);
  return clear.status === 0 && /Success/.test(clear.stdout) ? null : `pm clear failed: ${(clear.stdout + clear.stderr).trim()}`;
}

function prepareProject({ cwd, env, glightDevice }, run = sh) {
  const steps = [
    ['init', ['init', '--agent', 'claude']],
    ['setup', ['setup', '--mode', 'agnostic']],
    ['devices_use', ['devices', 'use', glightDevice]],
  ];
  const timings = { init: null, setup: null, devices_use: null };
  for (const [key, args] of steps) {
    const res = run('glight', args, { cwd, env });
    timings[key] = res.seconds;
    if (res.status !== 0) return { timings, failed: { args, status: res.status, output: res.stdout + res.stderr } };
  }
  return { timings, failed: null };
}

function localPaths(tmpRoot) {
  return {
    [tmpRoot]: '<tmp>',
    [fs.realpathSync(tmpRoot)]: '<tmp>',
    [REPO]: '<repo>',
    [os.homedir()]: '~',
  };
}

function writeScrubbed(file, value, tmpRoot) {
  const clean = lib.scrubPaths(value, localPaths(tmpRoot));
  fs.writeFileSync(file, typeof clean === 'string' ? clean : JSON.stringify(clean, null, 2) + '\n');
}

module.exports = { REPO, sh, withoutAdb, baseEnv, probeDevice, stopGlight, resetDevice, prepareProject, localPaths, writeScrubbed };
