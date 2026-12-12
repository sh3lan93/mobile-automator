'use strict';

// case-study/benchmark/harness.js holds the I/O both benchmark scripts need
// (bench.mjs, replay.mjs): the child process runner, the child environment
// without adb, the device reset between repetitions and the scrubbed write.
// One copy, so the measured runs and the replays reset the device the same way.

const fs = require('fs');
const os = require('os');
const path = require('path');

const harness = require(path.join(__dirname, '../../../case-study/benchmark/harness.js'));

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

  test('stopGlight is the first two steps alone', () => {
    const f = fake('');
    harness.stopGlight({ cwd: '/p', env: {} }, f.run);
    expect(f.calls.map((c) => c.cmd)).toEqual(['glight', 'pkill']);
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
