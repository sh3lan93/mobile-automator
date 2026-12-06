'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleResultExport, buildProgram } = require('../../../src/cli');
const { workspaceDir } = require('../../../src/workspace/layout');
const { parseXml, findAll } = require('../../helpers/parse-xml');

const PASSED = require('../result/fixtures/passed.json');
const FAILED = require('../result/fixtures/failed.json');

function tmpRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-result-export-'));
  fs.mkdirSync(path.join(workspaceDir(root), 'results'), { recursive: true });
  return root;
}

const resultsDir = (root) => path.join(workspaceDir(root), 'results');

function writeResult(root, result, raw) {
  const file = path.join(resultsDir(root), `${result.run_id}.json`);
  fs.writeFileSync(file, raw === undefined ? JSON.stringify(result, null, 2) : raw);
  return file;
}

const exportWith = (root, opts) => handleResultExport({ projectRoot: root, cwd: root }, opts);

describe('handleResultExport', () => {
  test('without --out the XML is returned in data.xml', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    const r = exportWith(root, { runIds: [PASSED.run_id], format: 'junit' });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.ok).toBe(true);
    expect(r.envelope.data).toMatchObject({ format: 'junit', path: null, suites: 1, tests: 4, failures: 0 });
    const [suite] = findAll(parseXml(r.envelope.data.xml), 'testsuite');
    expect(suite.attrs.name).toBe('login_flow');
  });

  test('--out writes the XML, returns the absolute path and no inline xml', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    const r = exportWith(root, { runIds: [PASSED.run_id], format: 'junit', out: 'reports/nested/junit.xml' });
    const expected = path.join(root, 'reports', 'nested', 'junit.xml');
    expect(r.envelope.data).toEqual({ format: 'junit', path: expected, suites: 1, tests: 4, failures: 0, skipped: 0 });
    expect(parseXml(fs.readFileSync(expected, 'utf8')).name).toBe('testsuites');
  });

  test('several run ids render as several suites, in the order given', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    writeResult(root, FAILED);
    const r = exportWith(root, { runIds: [FAILED.run_id, PASSED.run_id], format: 'junit' });
    expect(r.envelope.data).toMatchObject({ suites: 2, tests: 10, failures: 3, skipped: 1 });
    const names = findAll(parseXml(r.envelope.data.xml), 'testsuite').map((s) => s.attrs.name);
    expect(names).toEqual(['checkout_flow', 'login_flow']);
  });

  // #436: what a real finalize wrote reaches the report, through the reader.
  test('a run recorded and finalized through the store exports its durations, evidence, file and tags', () => {
    const { ResultStore } = require('../../../src/result/store');
    const root = tmpRoot();
    const runId = 'run_20261205_100000';
    const store = new ResultStore({ runId, scenarioId: 'checkout', projectRoot: root });
    store.addStep({ step_id: 'launch', status: 'pass', step_duration_ms: 1500 });
    store.addStep({ step_id: 'tap_pay', status: 'fail', attempts: 3, screenshot: 'shots/tap_pay.png', error_message: 'not found', step_duration_ms: 250 });
    store.addStep({ step_id: 'rate_app', status: 'skipped' });
    store.addCrash({ crash_id: 'c1', process: 'com.example.app', step_id: 'tap_pay', excerpt: 'Fatal signal 11' });
    store.addAssertion({
      step_id: 'launch', assertion_id: 'looks', type: 'screenshot_match', pass: false, message: 'differs',
      reference_screenshot: 'refs/looks.png', actual_screenshot: 'shots/looks.png', similarity_score: 0.5,
    });
    store.finalize({
      tags: ['smoke', 'p0'],
      executor: { kind: 'runner', mauto_version: '0.0.0', scenario_path: 'scenarios/checkout.json', scenario_sha256: null },
    });

    const r = exportWith(root, { runIds: [runId], format: 'junit' });
    expect(r.envelope.data).toMatchObject({ suites: 1, tests: 4, failures: 2, skipped: 1 });
    const [suite] = findAll(parseXml(r.envelope.data.xml), 'testsuite');
    const byName = Object.fromEntries(suite.children.filter((c) => c.name === 'testcase').map((c) => [c.attrs.name, c]));
    const text = (node, name) => node.children.find((c) => c.name === name).text;
    expect(suite.attrs.file).toBe('scenarios/checkout.json');
    expect(findAll(suite.children[0], 'property').find((p) => p.attrs.name === 'tags').attrs.value).toBe('smoke,p0');
    expect(byName['step: launch'].attrs).toMatchObject({ time: '1.5', file: 'scenarios/checkout.json' });
    expect(findAll(byName['step: tap_pay'], 'property').map((p) => [p.attrs.name, p.attrs.value])).toEqual([
      ['retried', 'true'], ['retry_count', '2'],
    ]);
    expect(text(byName['step: tap_pay'], 'system-out')).toContain('[[ATTACHMENT|shots/tap_pay.png]]');
    expect(text(byName['step: tap_pay'], 'system-out')).toContain('Fatal signal 11');
    expect(text(byName.looks, 'system-out')).toBe('[[ATTACHMENT|shots/looks.png]]\n[[ATTACHMENT|refs/looks.png]]');
  });

  test('a run with failures still exports ok: export reports, it does not gate', () => {
    const root = tmpRoot();
    writeResult(root, FAILED);
    const r = exportWith(root, { runIds: [FAILED.run_id], format: 'junit' });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.failures).toBe(3);
  });

  // A file a pre-0.38.0 finalize wrote: no scenario id, an off-enum
  // upper-case status, and nothing failing recorded. It must export red.
  test('a pre-0.38.0 result (null scenario_id, status "FAILED", nothing failing) exports red', () => {
    const root = tmpRoot();
    const legacy = {
      ...PASSED,
      scenario_id: null,
      status: 'FAILED',
      steps_executed: [{ step_id: 's1', status: 'passed' }],
      assertion_results: [],
    };
    writeResult(root, legacy);
    const r = exportWith(root, { runIds: [legacy.run_id], format: 'junit' });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.failures).toBe(1);
    const [suite] = findAll(parseXml(r.envelope.data.xml), 'testsuite');
    expect(suite.attrs.name).toBe(legacy.run_id);
    const runStatus = findAll(suite, 'testcase').find((c) => c.attrs.name === 'run status');
    expect(runStatus).toBeDefined();
    expect(runStatus.attrs.classname).toBe(legacy.run_id);
  });

  describe('invalid_input', () => {
    const expectInvalid = (r, pattern) => {
      expect(r.exitKind).toBe('invalid_input');
      expect(r.envelope.ok).toBe(false);
      expect(r.envelope.error.kind).toBe('invalid_input');
      expect(`${r.envelope.error.message} ${r.envelope.hint}`).toMatch(pattern);
    };

    test('a missing format names the formats', () => {
      expectInvalid(exportWith(tmpRoot(), { runIds: [PASSED.run_id] }), /junit/);
    });

    test('an unknown format names the formats', () => {
      expectInvalid(exportWith(tmpRoot(), { runIds: [PASSED.run_id], format: 'sarif' }), /sarif[\s\S]*Formats: junit, html\./);
    });

    test('an inherited key is not a format', () => {
      expectInvalid(exportWith(tmpRoot(), { runIds: [PASSED.run_id], format: 'constructor' }), /unknown report format/);
    });

    test('no run id', () => {
      expectInvalid(exportWith(tmpRoot(), { runIds: [], format: 'junit' }), /--run-id/);
    });

    test.each(['../../etc/passwd', '../escape', 'a/b'])('a run id containing a path separator (%s)', (id) => {
      expectInvalid(exportWith(tmpRoot(), { runIds: [id], format: 'junit' }), /invalid run id[\s\S]*path separator/);
    });

    test('a ../ id is refused even when the file it would name exists', () => {
      const root = tmpRoot();
      // results/../escape.json is .mobile-automator/escape.json.
      fs.writeFileSync(path.join(workspaceDir(root), 'escape.json'), JSON.stringify({ ...PASSED, run_id: '../escape' }));
      expectInvalid(exportWith(root, { runIds: ['../escape'], format: 'junit' }), /invalid run id "\.\.\/escape"/);
    });

    test.each(['run_2026', 'run_20261027_100000.json', 'ci-build-42'])(
      'a run id outside the run_YYYYMMDD_HHMMSS form is looked up (%s)',
      (id) => {
        expectInvalid(exportWith(tmpRoot(), { runIds: [id], format: 'junit' }), /no result file/);
      }
    );

    test('a run with no result file', () => {
      expectInvalid(exportWith(tmpRoot(), { runIds: ['run_20990101_000000'], format: 'junit' }), /no result file/);
    });

    test('a result file that is not JSON is reported and left untouched', () => {
      const root = tmpRoot();
      const file = writeResult(root, PASSED, '{ not json');
      expectInvalid(exportWith(root, { runIds: [PASSED.run_id], format: 'junit' }), /not valid JSON/);
      expect(fs.readFileSync(file, 'utf8')).toBe('{ not json');
      expect(fs.readdirSync(resultsDir(root))).toEqual([`${PASSED.run_id}.json`]);
    });

    test('a run that was never finalized points at result finalize', () => {
      const root = tmpRoot();
      writeResult(root, { run_id: PASSED.run_id, scenario_id: 's', steps_executed: [], assertion_results: [], _in_progress: true });
      expectInvalid(
        exportWith(root, { runIds: [PASSED.run_id], format: 'junit' }),
        new RegExp(`not finalized[\\s\\S]*glight result finalize --run-id ${PASSED.run_id}`)
      );
    });

    test('one bad run id fails the whole export, writing nothing', () => {
      const root = tmpRoot();
      writeResult(root, PASSED);
      const r = exportWith(root, { runIds: [PASSED.run_id, 'run_20990101_000000'], format: 'junit', out: 'out.xml' });
      expect(r.exitKind).toBe('invalid_input');
      expect(fs.existsSync(path.join(root, 'out.xml'))).toBe(false);
    });
  });

  // Root reads a mode-000 file anyway, so there is nothing to observe as root.
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  (isRoot ? test.skip : test)('an unreadable result file fails environment', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    fs.chmodSync(path.join(resultsDir(root), `${PASSED.run_id}.json`), 0o000);
    const r = exportWith(root, { runIds: [PASSED.run_id], format: 'junit' });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.error).toEqual({ kind: 'environment', message: expect.stringMatching(/^could not read /) });
  });

  test('an unwritable --out fails environment', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-result-export-elsewhere-'));
    fs.writeFileSync(path.join(elsewhere, 'a-file'), '');
    const r = exportWith(root, { runIds: [PASSED.run_id], format: 'junit', out: path.join(elsewhere, 'a-file', 'junit.xml') });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.error.message).toMatch(/could not write/);
    fs.rmSync(elsewhere, { recursive: true, force: true });
  });

  // #362: in the project, the directory walk refuses a component that is not
  // a directory itself, a typed refusal for the envelope boundary.
  test('an --out in the project under a file is refused (not_directory)', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    fs.writeFileSync(path.join(root, 'a-file'), '');
    expect(() => exportWith(root, { runIds: [PASSED.run_id], format: 'junit', out: 'a-file/junit.xml' })).toThrow(
      expect.objectContaining({ code: 'EUNSAFEPATH', kind: 'environment', reason: 'not_directory', scope: 'path' })
    );
  });
});

describe('handleResultExport --format html (#437)', () => {
  const { toHtml } = require('../../../src/result/html');
  const { toJUnit } = require('../../../src/result/junit');
  const { solidPng } = require('../../helpers/png');
  const PNG = solidPng(2, 2, [255, 0, 0]);

  test('without --out the document is returned in data.html, with the same counts as junit', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    writeResult(root, FAILED);
    const r = exportWith(root, { runIds: [FAILED.run_id, PASSED.run_id], format: 'html' });
    expect(r.exitKind).toBe('ok');
    const { xml, ...junitCounts } = toJUnit([FAILED, PASSED]);
    expect(xml).toEqual(expect.any(String));
    const images = new Map([['shots/tap_pay.png', { unavailable: 'not found' }]]);
    expect(r.envelope.data).toEqual({ format: 'html', path: null, ...junitCounts, html: toHtml([FAILED, PASSED], { images }).html });
    expect(r.envelope.data).not.toHaveProperty('xml');
  });

  test('embeds a screenshot the result names, read relative to the project root', () => {
    const root = tmpRoot();
    fs.mkdirSync(path.join(root, 'shots'));
    fs.writeFileSync(path.join(root, 'shots', 'tap_pay.png'), PNG);
    writeResult(root, FAILED);
    const r = exportWith(root, { runIds: [FAILED.run_id], format: 'html' });
    expect(r.envelope.data.html).toContain(`<img src="data:image/png;base64,${PNG.toString('base64')}"`);
  });

  test('--out writes the document, returns the absolute path and no inline html', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    const r = exportWith(root, { runIds: [PASSED.run_id], format: 'html', out: 'reports/report.html' });
    const expected = path.join(root, 'reports', 'report.html');
    expect(r.envelope.data).toEqual({ format: 'html', path: expected, suites: 1, tests: 4, failures: 0, skipped: 0 });
    expect(fs.readFileSync(expected, 'utf8')).toBe(toHtml([PASSED]).html);
  });

  test('an --out in the project under a file is refused, as junit\'s is', () => {
    const root = tmpRoot();
    writeResult(root, PASSED);
    fs.writeFileSync(path.join(root, 'a-file'), '');
    expect(() => exportWith(root, { runIds: [PASSED.run_id], format: 'html', out: 'a-file/r.html' })).toThrow(
      expect.objectContaining({ code: 'EUNSAFEPATH', reason: 'not_directory' })
    );
  });
});

describe('`result export` registration', () => {
  const exportCmd = buildProgram()
    .commands.find((c) => c.name() === 'result')
    .commands.find((c) => c.name() === 'export');

  test('is registered with --run-id, --format and --out', () => {
    expect(exportCmd).toBeDefined();
    expect(exportCmd.options.map((o) => o.long).sort()).toEqual(['--format', '--out', '--run-id']);
  });
});
