'use strict';

const { createGlight, GlightError } = require('../../../sample-app/scripts/lib/glight');

// A fake exec that records each invocation and answers with a canned process
// outcome: { stdout, stderr, code }.
function fakeExec(outcome) {
  const calls = [];
  const exec = (file, args, options) => {
    calls.push({ file, args, options });
    return Promise.resolve(typeof outcome === 'function' ? outcome(args) : outcome);
  };
  return { exec, calls };
}

const envelope = (body) => JSON.stringify({ schema_version: '1', ...body });

describe('createGlight().run', () => {
  test('returns data from an ok envelope and passes bin, args and cwd through', async () => {
    const { exec, calls } = fakeExec({ stdout: envelope({ ok: true, data: [{ text: 'x' }] }), stderr: '', code: 0 });
    const glight = createGlight({ bin: '/x/glight', cwd: '/proj', exec });
    await expect(glight.run(['elements'])).resolves.toEqual([{ text: 'x' }]);
    expect(calls[0].file).toBe('/x/glight');
    expect(calls[0].args).toEqual(['elements']);
    expect(calls[0].options.cwd).toBe('/proj');
  });

  test('always disables engine telemetry and merges per-call env', async () => {
    const { exec, calls } = fakeExec({ stdout: envelope({ ok: true, data: null }), stderr: '', code: 0 });
    const glight = createGlight({ bin: 'glight', cwd: '/p', env: { BASE: '1' }, exec });
    await glight.run(['launch', 'a.b'], { env: { GLIGHT_RUN_ID: 'run_20260101_000000' } });
    const env = calls[0].options.env;
    expect(env.MOBILEMCP_DISABLE_TELEMETRY).toBe('1');
    expect(env.BASE).toBe('1');
    expect(env.GLIGHT_RUN_ID).toBe('run_20260101_000000');
  });

  test('scrubs MOBILEMCP_LEGACY_ROBOT so the engine comes from the workspace config (#251)', async () => {
    const saved = process.env.MOBILEMCP_LEGACY_ROBOT;
    process.env.MOBILEMCP_LEGACY_ROBOT = '1';
    try {
      const { exec, calls } = fakeExec({ stdout: envelope({ ok: true, data: null }), stderr: '', code: 0 });
      const glight = createGlight({ bin: 'glight', cwd: '/p', env: { MOBILEMCP_LEGACY_ROBOT: '1' }, exec });
      await glight.run(['elements'], { env: { MOBILEMCP_LEGACY_ROBOT: '1' } });
      expect(Object.prototype.hasOwnProperty.call(calls[0].options.env, 'MOBILEMCP_LEGACY_ROBOT')).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.MOBILEMCP_LEGACY_ROBOT;
      else process.env.MOBILEMCP_LEGACY_ROBOT = saved;
    }
  });

  test('ok:false throws a GlightError naming the verb, error, hint and stderr tail', async () => {
    const { exec } = fakeExec({
      stdout: envelope({ ok: false, error: { kind: 'device', message: 'no device' }, hint: 'connect one' }),
      stderr: 'line1\nline2 daemon died',
      code: 4,
    });
    const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
    const err = await glight.run(['tap', '--at', '1,2']).catch((e) => e);
    expect(err).toBeInstanceOf(GlightError);
    expect(err.verb).toBe('tap');
    expect(err.message).toContain('glight tap');
    expect(err.message).toContain('no device');
    expect(err.message).toContain('connect one');
    expect(err.message).toContain('daemon died');
  });

  test('names the subcommand for nested verbs', async () => {
    const { exec } = fakeExec({ stdout: envelope({ ok: false, error: { kind: 'x', message: 'bad' } }), stderr: '', code: 2 });
    const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
    const err = await glight.run(['result', 'add-step', '--run-id', 'r']).catch((e) => e);
    expect(err.verb).toBe('result add-step');
  });

  test('unparseable stdout throws rather than returning undefined', async () => {
    const { exec } = fakeExec({ stdout: 'Segmentation fault', stderr: 'boom', code: 0 });
    const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
    const err = await glight.run(['elements']).catch((e) => e);
    expect(err).toBeInstanceOf(GlightError);
    expect(err.message).toMatch(/not a JSON envelope/);
    expect(err.message).toContain('Segmentation fault');
  });

  test('a non-zero exit with an ok envelope is still a failure', async () => {
    const { exec } = fakeExec({ stdout: envelope({ ok: true, data: [] }), stderr: '', code: 1 });
    const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
    await expect(glight.run(['elements'])).rejects.toThrow(/exited 1/);
  });

  // #273: a failed `glight assert` and the finalize of a failed run exit 6 with
  // `test_failed` and the verdict / result in data. That is the answer the
  // caller asked for, so a caller that opts in gets `{ data, code, kind }`
  // back: the data, the exit code and the accepted kind (null for ok).
  describe('acceptKinds', () => {
    const failedVerdict = { type: 'element_text', mechanical: true, pass: false, needs_agent: false, message: 'text is X' };
    const testFailed = (extra = {}) =>
      envelope({ ok: false, error: { kind: 'test_failed', message: 'assertion failed: text is X' }, hint: 'h', ...extra });

    test('an accepted kind with a non-zero exit and data returns { data, code, kind }', async () => {
      const { exec } = fakeExec({ stdout: testFailed({ data: failedVerdict }), stderr: '', code: 6 });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      await expect(glight.run(['assert', 'element_text'], { acceptKinds: ['test_failed'] }))
        .resolves.toEqual({ data: failedVerdict, code: 6, kind: 'test_failed' });
    });

    test('a kind not in acceptKinds still throws', async () => {
      const { exec } = fakeExec({
        stdout: envelope({ ok: false, error: { kind: 'device', message: 'no device' }, data: null }),
        stderr: '',
        code: 2,
      });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      const err = await glight.run(['assert', 'element_text'], { acceptKinds: ['test_failed'] }).catch((e) => e);
      expect(err).toBeInstanceOf(GlightError);
      expect(err.message).toContain('no device');
    });

    test('an accepted kind that exited 0 is a contract bug and throws', async () => {
      const { exec } = fakeExec({ stdout: testFailed({ data: failedVerdict }), stderr: '', code: 0 });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      const err = await glight.run(['assert', 'element_text'], { acceptKinds: ['test_failed'] }).catch((e) => e);
      expect(err).toBeInstanceOf(GlightError);
      expect(err.message).toMatch(/test_failed/);
      expect(err.message).toMatch(/exited 0/);
    });

    test('an accepted kind with no data key is a contract bug and throws', async () => {
      const { exec } = fakeExec({ stdout: testFailed(), stderr: '', code: 6 });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      const err = await glight.run(['result', 'finalize'], { acceptKinds: ['test_failed'] }).catch((e) => e);
      expect(err).toBeInstanceOf(GlightError);
      expect(err.verb).toBe('result finalize');
      expect(err.message).toMatch(/no data/);
    });

    // `glight run` (#278) answers an incomplete run — a step needed an agent —
    // with `incomplete`, exit 7, and the run summary in data.
    const runKinds = ['test_failed', 'incomplete'];
    const runSummary = { run_id: 'run_20261115_120000', status: 'incomplete', result_path: '.mobile-automator/results/r.json' };

    test('an accepted incomplete (exit 7) with data returns it with kind incomplete', async () => {
      const { exec } = fakeExec({
        stdout: envelope({ ok: false, error: { kind: 'incomplete', message: 'needs an agent' }, data: runSummary }),
        stderr: '',
        code: 7,
      });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      await expect(glight.run(['run', 's.json'], { acceptKinds: runKinds }))
        .resolves.toEqual({ data: runSummary, code: 7, kind: 'incomplete' });
    });

    test('an accepted incomplete that exited 0 throws', async () => {
      const { exec } = fakeExec({
        stdout: envelope({ ok: false, error: { kind: 'incomplete', message: 'needs an agent' }, data: runSummary }),
        stderr: '',
        code: 0,
      });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      const err = await glight.run(['run', 's.json'], { acceptKinds: runKinds }).catch((e) => e);
      expect(err).toBeInstanceOf(GlightError);
      expect(err.message).toMatch(/incomplete/);
      expect(err.message).toMatch(/exited 0/);
    });

    test('environment is not accepted even alongside test_failed and incomplete (a JUnit write failure)', async () => {
      const { exec } = fakeExec({
        stdout: envelope({ ok: false, error: { kind: 'environment', message: 'cannot write junit' }, data: runSummary }),
        stderr: '',
        code: 3,
      });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      const err = await glight.run(['run', 's.json'], { acceptKinds: runKinds }).catch((e) => e);
      expect(err).toBeInstanceOf(GlightError);
      expect(err.message).toContain('cannot write junit');
    });

    // `glight suite` (#465): the harness checks the exit code against the
    // install's own exit rule, so an ok answer to a call with acceptKinds has
    // the same shape as an accepted kind.
    test('an ok answer to a call with acceptKinds returns { data, code, kind } with kind null', async () => {
      const suiteData = { status: 'passed', scenarios: [] };
      const { exec } = fakeExec({ stdout: envelope({ ok: true, data: suiteData }), stderr: '', code: 0 });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      await expect(glight.run(['suite', 'a.json'], { acceptKinds: runKinds }))
        .resolves.toEqual({ data: suiteData, code: 0, kind: null });
    });

    test('without acceptKinds a test_failed envelope throws as before', async () => {
      const { exec } = fakeExec({ stdout: testFailed({ data: failedVerdict }), stderr: '', code: 6 });
      const glight = createGlight({ bin: 'glight', cwd: '/p', exec });
      const err = await glight.run(['assert', 'element_text']).catch((e) => e);
      expect(err).toBeInstanceOf(GlightError);
      expect(err.message).toContain('glight assert failed');
      expect(err.message).toContain('test_failed');
    });
  });

  test('logs each invocation', async () => {
    const lines = [];
    const { exec } = fakeExec({ stdout: envelope({ ok: true, data: 1 }), stderr: '', code: 0 });
    const glight = createGlight({ bin: 'glight', cwd: '/p', exec, log: (l) => lines.push(l) });
    await glight.run(['type', 'zzzz']);
    expect(lines.join('\n')).toContain('glight type zzzz');
  });
});
