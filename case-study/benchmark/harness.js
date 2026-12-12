'use strict';

// The I/O both benchmark scripts share (bench.mjs runs the agent, replay.mjs
// replays the saved scenarios and Maestro flows). One copy, so a measured run and a replay start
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
//   REPLAY_NPM_PREFIX       the temp-dir prefix replay.mjs installs glight-cli
//                           under.
//   killReplayLeftovers()   what a replay killed mid-run leaves behind, ended
//                           with no session to end it through: the Maestro JVM,
//                           a glight session daemon started from a
//                           REPLAY_NPM_PREFIX install, and the mobilecli host
//                           daemon. repeat-replay.mjs calls it after a hang.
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
//   installMaestro({root, pin})
//                           downloads the pinned Maestro zip (pin, default
//                           lib.MAESTRO) with curl into root, checks its
//                           sha256, unzips it into root/maestro. Returns
//                           { home, bin, version, seconds } (seconds: wall
//                           time of download, check and unzip), or { problem }.
//   maestroEnv({env, maestroHome, root, platform, arch})
//                           unzips this platform's JLine native library from
//                           maestroHome/lib/jline-native-*.jar into
//                           root/jline-native and returns { env }: env plus
//                           JAVA_OPTS -Dlibrary.jline.path=<that dir>
//                           (appended to any JAVA_OPTS), MAESTRO_CLI_NO_ANALYTICS=1
//                           and maestroHome/bin first on PATH; or { problem }.
//                           Why: on a macOS 27 host every Maestro 2.13.0
//                           command hangs in dlopen of the JLine library it
//                           extracts into $TMPDIR; a copy elsewhere loads. Pass
//                           an env built from baseEnv, so PATH stays adb-free.
//   maestroTest({cwd, env, device, flowPath})
//                           `maestro --device <serial> test <flowPath>` in cwd;
//                           sh's result.
//   keepAwake({platform, pid, spawn, run, warn})
//                           keeps the host from sleeping until stop() or until
//                           process pid (default this one) exits; returns
//                           stop(), which kills the holder and may be called
//                           more than once. darwin: `caffeinate -i -s -w <pid>`;
//                           linux: `systemd-inhibit --what=idle:sleep ... tail
//                           --pid=<pid> -f /dev/null` when `systemd-inhibit
//                           --version` runs, else a no-op and one warning;
//                           elsewhere a no-op. Why: a host sleep freezes the
//                           emulator, and a run or replay spanning it stalls
//                           and is corrupted (a replay during #528 stalled 19
//                           minutes across a 10-minute maintenance sleep).
//                           bench.mjs and replay.mjs hold it for their whole
//                           batch. All arguments default to the real ones;
//                           tests inject spawn, run and warn.

const { spawn: spawnChild, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const lib = require('./lib');
const { DAEMON_NAME } = require('../../src/brand');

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

// The detached mobilecli host daemon that holds the device (CLAUDE.md, Known
// rough edges), as pkill -f matches it.
const MOBILECLI_DAEMON = 'mobilecli.* daemon';
// The temp npm prefix replay.mjs installs glight-cli under. A glight session
// daemon started from it carries the prefix in its path, which is how
// killReplayLeftovers finds one a killed replay left behind.
const REPLAY_NPM_PREFIX = 'glight-replay-npm-';

function stopGlight({ cwd, env }, run = sh) {
  run('glight', ['session', 'end'], { cwd, env });
  run('pkill', ['-f', MOBILECLI_DAEMON]);
}

function killReplayLeftovers(run = sh) {
  run('pkill', ['-9', '-f', 'maestro.cli.AppKt']);
  run('pkill', ['-f', `${REPLAY_NPM_PREFIX}.*${DAEMON_NAME}`]);
  run('pkill', ['-f', MOBILECLI_DAEMON]);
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

// sha256 of a file, read in chunks (the Maestro zip is about 350 MB).
function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

const output = (res) => (res.stdout + res.stderr).trim().slice(-500);

function installMaestro({ root, pin = lib.MAESTRO }, run = sh) {
  const t = Date.now();
  const zip = path.join(root, 'maestro.zip');
  const dl = run('curl', ['-fsSL', '-o', zip, pin.url]);
  if (dl.status !== 0) return { problem: `Maestro download exited ${dl.status}: ${output(dl)}` };
  const sum = sha256File(zip);
  if (sum !== pin.sha256) return { problem: `Maestro zip sha256 ${sum}, expected ${pin.sha256}` };
  const unzip = run('unzip', ['-q', '-o', zip, '-d', root]);
  if (unzip.status !== 0) return { problem: `unzip of the Maestro zip exited ${unzip.status}: ${output(unzip)}` };
  fs.rmSync(zip, { force: true });
  const home = path.join(root, 'maestro');
  const bin = path.join(home, 'bin', 'maestro');
  if (!fs.existsSync(bin)) return { problem: 'the Maestro zip has no maestro/bin/maestro' };
  return { home, bin, version: pin.version, seconds: (Date.now() - t) / 1000 };
}

// JLine's own names for the directories in jline-native-*.jar.
const JLINE_OS = { darwin: 'Mac', linux: 'Linux' };
const JLINE_ARCH = { arm64: 'arm64', x64: 'x86_64' };

function maestroEnv({ env, maestroHome, root, platform = process.platform, arch = process.arch }, run = sh) {
  if (!JLINE_OS[platform] || !JLINE_ARCH[arch]) return { problem: `no JLine native library known for ${platform}/${arch}` };
  const nativeDir = `org/jline/nativ/${JLINE_OS[platform]}/${JLINE_ARCH[arch]}`;
  const libDir = path.join(maestroHome, 'lib');
  const jar = fs.existsSync(libDir) ? fs.readdirSync(libDir).find((f) => /^jline-native-.*\.jar$/.test(f)) : undefined;
  if (!jar) return { problem: `no jline-native-*.jar in ${libDir}` };
  const dest = path.join(root, 'jline-native');
  const unzip = run('unzip', ['-q', '-o', path.join(libDir, jar), `${nativeDir}/*`, '-d', dest]);
  if (unzip.status !== 0) return { problem: `unzip of ${nativeDir} from ${jar} exited ${unzip.status}: ${output(unzip)}` };
  const libPath = path.join(dest, nativeDir);
  if (!fs.existsSync(libPath) || !fs.readdirSync(libPath).some((f) => f.startsWith('libjlinenative'))) {
    return { problem: `no libjlinenative in ${nativeDir} of ${jar}` };
  }
  const flag = `-Dlibrary.jline.path=${libPath}`;
  return {
    env: {
      ...env,
      PATH: [path.join(maestroHome, 'bin'), env.PATH].filter(Boolean).join(path.delimiter),
      JAVA_OPTS: env.JAVA_OPTS ? `${env.JAVA_OPTS} ${flag}` : flag,
      MAESTRO_CLI_NO_ANALYTICS: '1',
    },
  };
}

function maestroTest({ cwd, env, device, flowPath }, run = sh) {
  return run('maestro', ['--device', device, 'test', flowPath], { cwd, env });
}

// The holder command per platform; linux needs systemd-inhibit.
function keepAwakeCommand(platform, pid) {
  if (platform === 'darwin') return ['caffeinate', ['-i', '-s', '-w', String(pid)]];
  if (platform === 'linux') {
    return ['systemd-inhibit', [
      '--what=idle:sleep', '--who=glight-benchmark', '--why=benchmark run on an emulator', '--mode=block',
      'tail', `--pid=${pid}`, '-f', '/dev/null',
    ]];
  }
  return null;
}

function keepAwake({
  platform = process.platform,
  pid = process.pid,
  spawn = spawnChild,
  run = sh,
  warn = (msg) => process.stderr.write(`${msg}\n`),
} = {}) {
  const noop = () => {};
  const command = keepAwakeCommand(platform, pid);
  if (!command) return noop;
  if (platform === 'linux' && run('systemd-inhibit', ['--version']).status !== 0) {
    warn('keepAwake: systemd-inhibit not found; the host may sleep during the batch and freeze the emulator');
    return noop;
  }
  const child = spawn(command[0], command[1], { stdio: 'ignore' });
  child.on('error', (err) => warn(`keepAwake: ${command[0]} failed: ${err.message}; the host may sleep during the batch`));
  if (typeof child.unref === 'function') child.unref();
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    child.kill();
  };
}

module.exports = {
  REPO,
  sh,
  withoutAdb,
  baseEnv,
  probeDevice,
  stopGlight,
  REPLAY_NPM_PREFIX,
  killReplayLeftovers,
  resetDevice,
  prepareProject,
  localPaths,
  writeScrubbed,
  installMaestro,
  maestroEnv,
  maestroTest,
  keepAwake,
};
