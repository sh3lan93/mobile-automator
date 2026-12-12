'use strict';

// case-study/benchmark/harness.js holds the I/O both benchmark scripts need
// (bench.mjs, replay.mjs): the child process runner, the child environment
// without adb, the device reset between repetitions and the scrubbed write.
// One copy, so the measured runs and the replays reset the device the same way.

const fs = require('fs');
const os = require('os');
const path = require('path');

const harness = require(path.join(__dirname, '../../../case-study/benchmark/harness.js'));
const { DAEMON_NAME } = require(path.join(__dirname, '../../../src/brand.js'));

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-harness-'));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('sh', () => {
  test('captures exit code, output and seconds', () => {
    const r = harness.sh(process.execPath, ['-e', 'process.stdout.write("hi"); process.exit(3)']);
    expect(r.status).toBe(3);
    expect(r.stdout).toBe('hi');
    expect(typeof r.seconds).toBe('number');
  });
  test('a missing command never throws: status null, the error in stderr', () => {
    const r = harness.sh('definitely-not-a-command-524', []);
    expect(r.status).toBeNull();
    expect(r.stderr).toMatch(/ENOENT/);
  });
});

describe('withoutAdb and baseEnv', () => {
  test('drops every PATH directory that holds an adb, and empty entries', () => {
    const withAdb = path.join(tmp, 'sdk');
    const plain = path.join(tmp, 'bin');
    fs.mkdirSync(withAdb);
    fs.mkdirSync(plain);
    fs.writeFileSync(path.join(withAdb, 'adb'), '');
    const p = [withAdb, '', plain].join(path.delimiter);
    expect(harness.withoutAdb(p)).toBe(plain);
  });
  test('baseEnv has no CLAUDE* variable and no adb directory on PATH', () => {
    const withAdb = path.join(tmp, 'sdk');
    fs.mkdirSync(withAdb);
    fs.writeFileSync(path.join(withAdb, 'adb'), '');
    const env = harness.baseEnv({ CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/x', HOME: '/h', PATH: `${withAdb}${path.delimiter}/usr/bin` });
    expect(env).toEqual({ HOME: '/h', PATH: '/usr/bin' });
  });
});

describe('resetDevice', () => {
  const fake = (pmOut) => {
    const calls = [];
    const run = (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts && opts.cwd });
      if (cmd === 'adb') return { status: 0, stdout: pmOut, stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    return { calls, run };
  };

  test('ends the glight session, kills the mobilecli daemon, then clears the flow app', () => {
    const f = fake('Success\n');
    const problem = harness.resetDevice({ device: 'emulator-5554', flow: 'watchlist', cwd: '/p', env: {} }, f.run);
    expect(problem).toBeNull();
    expect(f.calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ['glight', 'session', 'end'],
      ['pkill', '-f', 'mobilecli.* daemon'],
      ['adb', '-s', 'emulator-5554', 'shell', 'pm', 'clear', 'io.github.sh3lan93.mobileautomator.showcase'],
    ]);
    expect(f.calls[0].cwd).toBe('/p');
  });

  test('a pm clear without Success is a problem naming its output', () => {
    const f = fake('Failed\n');
    expect(harness.resetDevice({ device: 'e', flow: 'notesnook', cwd: '/p', env: {} }, f.run)).toMatch(/pm clear failed: Failed/);
  });

  test('killReplayLeftovers ends the Maestro JVM, a session daemon from a replay install, and the mobilecli daemon', () => {
    const f = fake('');
    harness.killReplayLeftovers(f.run);
    expect(f.calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ['pkill', '-9', '-f', 'maestro.cli.AppKt'],
      ['pkill', '-f', `${harness.REPLAY_NPM_PREFIX}.*${DAEMON_NAME}`],
      ['pkill', '-f', 'mobilecli.* daemon'],
    ]);
    // The pattern finds the daemon of a glight-cli that replay.mjs installed
    // under the prefix, and not the user's own glight session daemon.
    const daemon = new RegExp(f.calls[1].args[1]);
    const installed = path.join(os.tmpdir(), `${harness.REPLAY_NPM_PREFIX}Ab12Cd`, 'lib/node_modules/glight-cli/bin', `${DAEMON_NAME}.js`);
    expect(daemon.test(`node ${installed}`)).toBe(true);
    expect(daemon.test(`node /usr/local/lib/node_modules/glight-cli/bin/${DAEMON_NAME}.js`)).toBe(false);
  });

  test('stopGlight is the first two steps alone', () => {
    const f = fake('');
    harness.stopGlight({ cwd: '/p', env: {} }, f.run);
    expect(f.calls.map((c) => c.cmd)).toEqual(['glight', 'pkill']);
  });
});

describe('probeDevice', () => {
  const fake = ({ devices = { status: 0, stdout: '' }, props = {} }) => {
    const calls = [];
    const run = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'devices') return { stderr: '', ...devices };
      return { status: 0, stdout: props[args[args.length - 1]] ?? '', stderr: '' };
    };
    return { calls, run };
  };
  const LISTING = 'List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\n\n';

  test('an online serial yields the device record with its API level and model', () => {
    const f = fake({ devices: { status: 0, stdout: LISTING }, props: { 'ro.build.version.sdk': '36\n', 'ro.product.model': 'sdk_gphone64\n' } });
    expect(harness.probeDevice('emulator-5554', 'Pixel_9', f.run)).toEqual({
      device: { serial: 'emulator-5554', glight_id: 'Pixel_9', api_level: 36, model: 'sdk_gphone64' },
    });
    expect(f.calls.slice(1)).toEqual([
      ['adb', '-s', 'emulator-5554', 'shell', 'getprop', 'ro.build.version.sdk'],
      ['adb', '-s', 'emulator-5554', 'shell', 'getprop', 'ro.product.model'],
    ]);
  });

  test('an empty getprop is null', () => {
    const f = fake({ devices: { status: 0, stdout: LISTING } });
    expect(harness.probeDevice('emulator-5554', 'x', f.run).device).toEqual({ serial: 'emulator-5554', glight_id: 'x', api_level: null, model: null });
  });

  test('a failing adb devices is a problem', () => {
    const f = fake({ devices: { status: null, stdout: '' } });
    expect(harness.probeDevice('emulator-5554', 'x', f.run)).toEqual({ problem: 'adb is not on PATH or `adb devices` failed' });
  });

  test('an offline or absent serial is a problem listing the online ones', () => {
    const f = fake({ devices: { status: 0, stdout: LISTING } });
    expect(harness.probeDevice('emulator-5556', 'x', f.run)).toEqual({ problem: 'device emulator-5556 is not in `adb devices` (online: emulator-5554)' });
    const none = fake({ devices: { status: 0, stdout: 'List of devices attached\n' } });
    expect(harness.probeDevice('e', 'x', none.run)).toEqual({ problem: 'device e is not in `adb devices` (online: none)' });
  });
});

describe('prepareProject', () => {
  const fake = (failAt) => {
    const calls = [];
    const run = (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      const failed = failAt !== undefined && calls.length - 1 === failAt;
      return { status: failed ? 2 : 0, stdout: failed ? 'out ' : '', stderr: failed ? 'err' : '', seconds: calls.length * 1.25 };
    };
    return { calls, run };
  };

  test('runs init, setup and devices use in order in the project, timing each', () => {
    const f = fake();
    const env = { PATH: '/x' };
    const res = harness.prepareProject({ cwd: '/p', env, glightDevice: 'Pixel_9' }, f.run);
    expect(f.calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ['glight', 'init', '--agent', 'claude'],
      ['glight', 'setup', '--mode', 'agnostic'],
      ['glight', 'devices', 'use', 'Pixel_9'],
    ]);
    for (const c of f.calls) expect(c.opts).toEqual({ cwd: '/p', env });
    expect(res).toEqual({ timings: { init: 1.25, setup: 2.5, devices_use: 3.75 }, failed: null });
  });

  test('stops at the first step that exits non-zero, naming it and its output', () => {
    const f = fake(1);
    const res = harness.prepareProject({ cwd: '/p', env: {}, glightDevice: 'd' }, f.run);
    expect(f.calls).toHaveLength(2);
    expect(res).toEqual({
      timings: { init: 1.25, setup: 2.5, devices_use: null },
      failed: { args: ['setup', '--mode', 'agnostic'], status: 2, output: 'out err' },
    });
  });
});

describe('localPaths and writeScrubbed', () => {
  test('the temp root (and its real path), the repo and home are replaced', () => {
    const map = harness.localPaths(tmp);
    expect(map[tmp]).toBe('<tmp>');
    expect(map[fs.realpathSync(tmp)]).toBe('<tmp>');
    expect(map[harness.REPO]).toBe('<repo>');
    expect(map[os.homedir()]).toBe('~');
  });

  test('writeScrubbed writes JSON (objects) or text (strings) with no local path', () => {
    const json = path.join(tmp, 'a.json');
    harness.writeScrubbed(json, { p: `${tmp}/project/x`, r: `${harness.REPO}/y` }, tmp);
    expect(JSON.parse(fs.readFileSync(json, 'utf8'))).toEqual({ p: '<tmp>/project/x', r: '<repo>/y' });
    expect(fs.readFileSync(json, 'utf8').endsWith('}\n')).toBe(true);
    const text = path.join(tmp, 'b.json');
    harness.writeScrubbed(text, `{"f":"${tmp}/s"}`, tmp);
    expect(fs.readFileSync(text, 'utf8')).toBe('{"f":"<tmp>/s"}');
  });
});

describe('installMaestro', () => {
  const crypto = require('crypto');
  const ZIP = 'not really a zip';
  const pin = { version: '9.9.9', url: 'https://example.invalid/maestro.zip', sha256: crypto.createHash('sha256').update(ZIP).digest('hex') };

  // curl writes the body to its -o path; unzip lays out maestro/bin/maestro.
  const fake = ({ curl = 0, body = ZIP, unzip = 0, layout = true } = {}) => {
    const calls = [];
    const run = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === 'curl') {
        if (curl === 0) fs.writeFileSync(args[args.indexOf('-o') + 1], body);
        return { status: curl, stdout: '', stderr: curl ? 'curl: (22) 404' : '' };
      }
      if (cmd === 'unzip' && unzip === 0 && layout) {
        const dest = args[args.indexOf('-d') + 1];
        fs.mkdirSync(path.join(dest, 'maestro', 'bin'), { recursive: true });
        fs.writeFileSync(path.join(dest, 'maestro', 'bin', 'maestro'), '');
      }
      return { status: unzip, stdout: '', stderr: unzip ? 'bad zip' : '' };
    };
    return { calls, run };
  };

  test('downloads the pinned zip into the root, checks its sha256, unzips it there', () => {
    const f = fake();
    const res = harness.installMaestro({ root: tmp, pin }, f.run);
    const zip = path.join(tmp, 'maestro.zip');
    expect(f.calls).toEqual([
      ['curl', '-fsSL', '-o', zip, pin.url],
      ['unzip', '-q', '-o', zip, '-d', tmp],
    ]);
    expect(res).toEqual({
      home: path.join(tmp, 'maestro'),
      bin: path.join(tmp, 'maestro', 'bin', 'maestro'),
      version: '9.9.9',
      seconds: expect.any(Number),
    });
  });

  test('defaults to lib.MAESTRO', () => {
    const f = fake();
    const res = harness.installMaestro({ root: tmp }, f.run);
    expect(f.calls[0]).toContain(require(path.join(__dirname, '../../../case-study/benchmark/lib.js')).MAESTRO.url);
    expect(res.problem).toMatch(/sha256/);
  });

  test('a checksum mismatch is a problem and nothing is unzipped', () => {
    const f = fake({ body: 'tampered' });
    const res = harness.installMaestro({ root: tmp, pin }, f.run);
    expect(res.problem).toMatch(new RegExp(`sha256 .*expected ${pin.sha256}`));
    expect(f.calls.map((c) => c[0])).toEqual(['curl']);
  });

  test('a failed download, a failed unzip or a zip without bin/maestro is a problem', () => {
    expect(harness.installMaestro({ root: tmp, pin }, fake({ curl: 22 }).run).problem).toMatch(/download.*22.*404/);
    expect(harness.installMaestro({ root: tmp, pin }, fake({ unzip: 9 }).run).problem).toMatch(/unzip.*9/);
    expect(harness.installMaestro({ root: tmp, pin }, fake({ layout: false }).run).problem).toMatch(/bin\/maestro/);
  });
});

describe('maestroEnv', () => {
  let home;
  beforeEach(() => {
    home = path.join(tmp, 'maestro');
    fs.mkdirSync(path.join(home, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(home, 'lib', 'jline-native-3.30.6.jar'), '');
    fs.writeFileSync(path.join(home, 'lib', 'jline-3.30.6.jar'), '');
  });

  // unzip extracts the one native dir named by its pattern under -d.
  const fake = ({ status = 0, file = 'libjlinenative.jnilib' } = {}) => {
    const calls = [];
    const run = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (status === 0) {
        const dir = path.join(args[args.indexOf('-d') + 1], args[args.indexOf('-d') - 1].replace(/\/\*$/, ''));
        fs.mkdirSync(dir, { recursive: true });
        if (file) fs.writeFileSync(path.join(dir, file), '');
      }
      return { status, stdout: '', stderr: status ? 'caution: filename not matched' : '' };
    };
    return { calls, run };
  };

  test('unzips the platform\'s JLine native library and points JAVA_OPTS at it', () => {
    const f = fake();
    const env = { HOME: '/h', PATH: '/usr/bin', JAVA_OPTS: '-Xmx1g' };
    const res = harness.maestroEnv({ env, maestroHome: home, root: tmp, platform: 'darwin', arch: 'arm64' }, f.run);
    const dest = path.join(tmp, 'jline-native');
    expect(f.calls).toEqual([
      ['unzip', '-q', '-o', path.join(home, 'lib', 'jline-native-3.30.6.jar'), 'org/jline/nativ/Mac/arm64/*', '-d', dest],
    ]);
    expect(res).toEqual({
      env: {
        HOME: '/h',
        PATH: `${path.join(home, 'bin')}${path.delimiter}/usr/bin`,
        JAVA_OPTS: `-Xmx1g -Dlibrary.jline.path=${path.join(dest, 'org/jline/nativ/Mac/arm64')}`,
        MAESTRO_CLI_NO_ANALYTICS: '1',
      },
    });
    expect(env.JAVA_OPTS).toBe('-Xmx1g');
  });

  test('the native dir follows platform and arch; no JAVA_OPTS before is just the flag', () => {
    const dir = (platform, arch) => {
      const f = fake({ file: 'libjlinenative.so' });
      const res = harness.maestroEnv({ env: { PATH: '' }, maestroHome: home, root: tmp, platform, arch }, f.run);
      expect(res.env.PATH).toBe(path.join(home, 'bin'));
      return res.env.JAVA_OPTS;
    };
    expect(dir('darwin', 'x64')).toBe(`-Dlibrary.jline.path=${path.join(tmp, 'jline-native', 'org/jline/nativ/Mac/x86_64')}`);
    expect(dir('linux', 'x64')).toMatch(/Linux\/x86_64$/);
    expect(dir('linux', 'arm64')).toMatch(/Linux\/arm64$/);
  });

  test('an unknown platform, a missing jar, a failed unzip or no library is a problem', () => {
    const args = (over) => ({ env: { PATH: '' }, maestroHome: home, root: tmp, platform: 'darwin', arch: 'arm64', ...over });
    expect(harness.maestroEnv(args({ platform: 'win32', arch: 'x64' }), fake().run).problem).toMatch(/win32\/x64/);
    expect(harness.maestroEnv(args({ maestroHome: path.join(tmp, 'none') }), fake().run).problem).toMatch(/jline-native/);
    expect(harness.maestroEnv(args(), fake({ status: 11 }).run).problem).toMatch(/unzip.*11/);
    expect(harness.maestroEnv(args(), fake({ file: null }).run).problem).toMatch(/libjlinenative/);
  });
});

describe('maestroTest', () => {
  test('runs maestro --device <serial> test <flow> in the project and returns the result', () => {
    const calls = [];
    const result = { status: 0, stdout: 'Flow passed', stderr: '', seconds: 7.7 };
    const run = (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return result;
    };
    const env = { PATH: '/m/bin' };
    expect(harness.maestroTest({ cwd: '/p', env, device: 'emulator-5554', flowPath: '.maestro/f.yaml' }, run)).toBe(result);
    expect(calls).toEqual([{ cmd: 'maestro', args: ['--device', 'emulator-5554', 'test', '.maestro/f.yaml'], opts: { cwd: '/p', env } }]);
  });
});

describe('keepAwake', () => {
  const fakeSpawn = () => {
    const calls = [];
    const children = [];
    const spawn = (cmd, args, opts) => {
      const child = { killed: 0, handlers: {}, unrefd: false };
      child.on = (ev, fn) => { child.handlers[ev] = fn; return child; };
      child.kill = () => { child.killed += 1; return true; };
      child.unref = () => { child.unrefd = true; };
      calls.push({ cmd, args, opts });
      children.push(child);
      return child;
    };
    return { calls, children, spawn };
  };
  const runWith = (status) => (cmd, args) => ({ status, stdout: '', stderr: '', cmd, args });

  test('darwin: caffeinate -i -s -w <pid>, detached from the event loop; stop() kills it once', () => {
    const f = fakeSpawn();
    const warn = jest.fn();
    const stop = harness.keepAwake({ platform: 'darwin', pid: 4242, spawn: f.spawn, run: runWith(1), warn });
    expect(f.calls.map((c) => [c.cmd, ...c.args])).toEqual([['caffeinate', '-i', '-s', '-w', '4242']]);
    expect(f.calls[0].opts).toEqual({ stdio: 'ignore' });
    expect(f.children[0].unrefd).toBe(true);
    expect(f.children[0].killed).toBe(0);
    stop();
    stop();
    expect(f.children[0].killed).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  test('linux with systemd-inhibit: an idle and sleep inhibitor held until pid exits', () => {
    const f = fakeSpawn();
    const checked = [];
    const run = (cmd, args) => { checked.push([cmd, ...args]); return { status: 0, stdout: '', stderr: '' }; };
    const stop = harness.keepAwake({ platform: 'linux', pid: 7, spawn: f.spawn, run, warn: jest.fn() });
    expect(checked).toEqual([['systemd-inhibit', '--version']]);
    expect(f.calls).toHaveLength(1);
    const [cmd, ...args] = [f.calls[0].cmd, ...f.calls[0].args];
    expect(cmd).toBe('systemd-inhibit');
    expect(args).toContain('--what=idle:sleep');
    expect(args.slice(-4)).toEqual(['tail', '--pid=7', '-f', '/dev/null']);
    stop();
    expect(f.children[0].killed).toBe(1);
  });

  test('linux without systemd-inhibit: no-op and one warning', () => {
    const f = fakeSpawn();
    const warn = jest.fn();
    const stop = harness.keepAwake({ platform: 'linux', pid: 7, spawn: f.spawn, run: runWith(null), warn });
    expect(f.calls).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/systemd-inhibit/);
    expect(() => stop()).not.toThrow();
  });

  test('another platform: no-op, no warning, nothing spawned', () => {
    const f = fakeSpawn();
    const warn = jest.fn();
    const stop = harness.keepAwake({ platform: 'win32', pid: 7, spawn: f.spawn, run: runWith(0), warn });
    expect(f.calls).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
  });

  test('a holder that fails to start warns instead of throwing', () => {
    const f = fakeSpawn();
    const warn = jest.fn();
    harness.keepAwake({ platform: 'darwin', pid: 1, spawn: f.spawn, run: runWith(0), warn });
    f.children[0].handlers.error(new Error('spawn caffeinate ENOENT'));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/caffeinate failed: spawn caffeinate ENOENT/));
  });
});
