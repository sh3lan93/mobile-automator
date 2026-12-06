'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { toJUnit } = require('../../../src/result/junit');
const { readFinalizedResult, resultFile } = require('../../../src/result/store');
const { workspaceDir } = require('../../../src/workspace/layout');
const { parseXml, findAll } = require('../../helpers/parse-xml');

const fixture = (name) => require(path.join(__dirname, 'fixtures', `${name}.json`));
const PASSED = fixture('passed');
const FAILED = fixture('failed');
const HOSTILE = fixture('hostile-strings');
const NOTHING_RECORDED = fixture('failed-nothing-recorded');
const INCOMPLETE = fixture('incomplete');
const RICH = fixture('rich');
const CALL = fixture('call');
const FIXTURES = { PASSED, FAILED, HOSTILE, NOTHING_RECORDED, INCOMPLETE, RICH, CALL };

const suitesOf = (xml) => findAll(parseXml(xml), 'testsuite');
const casesOf = (suite) => suite.children.filter((c) => c.name === 'testcase');
const caseNamed = (suite, name) => casesOf(suite).find((c) => c.attrs.name === name);
const child = (node, name) => node.children.find((c) => c.name === name);
// The <properties> of a suite or of a testcase: its own child, never a
// descendant's, since both levels carry one.
const propertiesOf = (node) => {
  const bag = child(node, 'properties');
  return bag ? Object.fromEntries(bag.children.map((p) => [p.attrs.name, p.attrs.value])) : {};
};
const outcomeOf = (testcase) => testcase.children.filter((c) => c.name === 'failure' || c.name === 'skipped').map((c) => c.name);
const systemOutLines = (node) => {
  const out = child(node, 'system-out');
  return out ? out.text.split('\n') : [];
};
const clone = (value) => JSON.parse(JSON.stringify(value));

describe('parse-xml helper rejects what it should', () => {
  test.each([
    ['unbalanced', '<a><b></a>'],
    ['unclosed', '<a>'],
    ['bare ampersand', '<a>x & y</a>'],
    ['raw < in attribute', '<a b="<"/>'],
    ['two roots', '<a/><b/>'],
    ['illegal control char', '<a>\u0001</a>'],
  ])('%s', (_label, xml) => {
    expect(() => parseXml(xml)).toThrow();
  });

  test('decodes entities in text and attributes', () => {
    const root = parseXml('<a b="&quot;&amp;&#10;">&lt;x&gt; &apos;</a>');
    expect(root.attrs.b).toBe('"&\n');
    expect(root.text).toBe("<x> '");
  });
});

// Every fixture is something the reader actually hands a renderer: a result
// valid against the shipped schema (schema-provenance.test.js validates each
// file in fixtures/ against it).
test.each(Object.entries(FIXTURES))('fixture %s is a finalized result readFinalizedResult accepts', (_name, result) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-junit-fixture-'));
  fs.mkdirSync(path.join(workspaceDir(root), 'results'), { recursive: true });
  fs.writeFileSync(resultFile(root, result.run_id), JSON.stringify(result));
  expect(readFinalizedResult(root, result.run_id)).toEqual({ result });
});

describe('toJUnit', () => {
  test('emits a well-formed document with an XML declaration', () => {
    const { xml } = toJUnit([PASSED, FAILED, HOSTILE, NOTHING_RECORDED]);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
    const root = parseXml(xml);
    expect(root.name).toBe('testsuites');
  });

  test('one testsuite per result, in input order, named by scenario', () => {
    const suites = suitesOf(toJUnit([FAILED, PASSED]).xml);
    expect(suites.map((s) => s.attrs.name)).toEqual(['checkout_flow', 'login_flow']);
    expect(suites[1].attrs.timestamp).toBe('2026-10-27T10:00:00.000Z');
    expect(suites[1].attrs.time).toBe('12.5');
  });

  // #436, decision 1: every step is a test case, so a green run shows its
  // steps as well as its assertions.
  test('a passed result: a passing testcase per assertion, then one per step', () => {
    const [suite] = suitesOf(toJUnit([PASSED]).xml);
    expect(casesOf(suite).map((c) => c.attrs.name)).toEqual([
      'assert_home_visible', 'assert_greeting', 'step: launch', 'step: tap_login',
    ]);
    for (const c of casesOf(suite)) {
      expect(c.attrs.classname).toBe('login_flow');
      expect(outcomeOf(c)).toEqual([]);
    }
    expect(caseNamed(suite, 'assert_home_visible').children).toEqual([]);
    expect(suite.attrs).toMatchObject({ tests: '4', failures: '0', errors: '0', skipped: '0' });
  });

  test('a failed assertion carries a <failure> with message, expected and actual', () => {
    const [suite] = suitesOf(toJUnit([FAILED]).xml);
    const failure = child(caseNamed(suite, 'assert_total'), 'failure');
    expect(failure.attrs.message).toBe('Total mismatch');
    expect(failure.attrs.type).toBe('assertion_failed');
    expect(failure.text).toContain('expected: $20.00');
    expect(failure.text).toContain('actual: $25.00');
    expect(caseNamed(suite, 'assert_cart_count').children).toEqual([]);
  });

  test('failed and errored steps are failing testcases, a passed step passes, a skipped step is <skipped>', () => {
    const [suite] = suitesOf(toJUnit([FAILED]).xml);
    const failedStep = child(caseNamed(suite, 'step: tap_pay'), 'failure');
    expect(failedStep.attrs).toMatchObject({ type: 'step_failed', message: 'Pay button not found' });
    expect(failedStep.text).toContain('shots/tap_pay.png');
    expect(child(caseNamed(suite, 'step: read_receipt'), 'failure').attrs.type).toBe('step_error');
    expect(outcomeOf(caseNamed(suite, 'step: open_cart'))).toEqual([]);
    expect(outcomeOf(caseNamed(suite, 'step: rate_app'))).toEqual(['skipped']);
    expect(child(caseNamed(suite, 'step: rate_app'), 'skipped').attrs.message).toBe('step rate_app was skipped');
    expect(suite.attrs).toMatchObject({ tests: '6', failures: '3', skipped: '1' });
  });

  test('properties carry run id, status and metadata', () => {
    const [suite] = suitesOf(toJUnit([PASSED]).xml);
    expect(propertiesOf(suite)).toEqual({
      run_id: 'run_20261027_100000',
      status: 'passed',
      'metadata.app_version': '1.4.0',
      'metadata.device_model': 'Pixel 8',
      'metadata.api_level': '36',
      'metadata.environment': 'staging',
      'metadata.timestamp': '2026-10-27T10:00:00.000Z',
    });
  });

  test('a failed/error result with nothing failing recorded gets a synthetic "run status" failure', () => {
    const [suite] = suitesOf(toJUnit([NOTHING_RECORDED]).xml);
    const failure = child(caseNamed(suite, 'run status'), 'failure');
    expect(failure.attrs.type).toBe('run_status');
    expect(failure.attrs.message).toMatch(/status is error/);
    expect(outcomeOf(caseNamed(suite, 'step: launch'))).toEqual([]);
    expect(suite.attrs).toMatchObject({ tests: '2', failures: '1' });
  });

  // #275, plan decision 6: pending is skipped, not failed. CI gates on the
  // exit code (7); the report shows what is pending.
  describe('needs_agent (#275)', () => {
    test('pending assertions and pending steps render as <skipped>', () => {
      const [suite] = suitesOf(toJUnit([INCOMPLETE]).xml);
      const avatar = child(caseNamed(suite, 'assert_avatar_looks_right'), 'skipped');
      expect(avatar.attrs.message).toBe('assert_avatar_looks_right needs agent judgment (visual_state)');
      expect(child(caseNamed(suite, 'assert_dark_mode'), 'skipped')).toBeDefined();
      expect(child(caseNamed(suite, 'step: toggle_theme'), 'skipped').attrs.message).toBe('step toggle_theme needs agent judgment');
      expect(outcomeOf(caseNamed(suite, 'assert_profile_visible'))).toEqual([]);
      expect(outcomeOf(caseNamed(suite, 'step: open_profile'))).toEqual([]);
      expect(suite.attrs).toMatchObject({ tests: '5', failures: '0', skipped: '3' });
    });

    test('an incomplete run gets no synthetic run-status failure', () => {
      const report = toJUnit([INCOMPLETE]);
      expect(caseNamed(suitesOf(report.xml)[0], 'run status')).toBeUndefined();
      expect(report).toMatchObject({ tests: 5, failures: 0, skipped: 3 });
      expect(parseXml(report.xml).attrs).toMatchObject({ tests: '5', failures: '0', skipped: '3' });
    });

    test('an incomplete run with nothing pending recorded gets a synthetic skipped run status, never a green report', () => {
      const bare = { ...INCOMPLETE, steps_executed: [], assertion_results: [] };
      const [suite] = suitesOf(toJUnit([bare]).xml);
      const skipped = child(caseNamed(suite, 'run status'), 'skipped');
      expect(skipped.attrs.message).toMatch(/status is incomplete/);
      expect(suite.attrs).toMatchObject({ tests: '1', failures: '0', skipped: '1' });
    });

    // #436: a skipped step is a <skipped> case too, but it is not pending, so
    // it must not stand in for the run status.
    test('an incomplete run whose only skipped cases are skipped steps still gets the synthetic run status', () => {
      const result = {
        ...INCOMPLETE,
        steps_executed: [
          { step_id: 'open_profile', status: 'passed' },
          { step_id: 'rate_app', status: 'skipped' },
        ],
        assertion_results: [],
      };
      const [suite] = suitesOf(toJUnit([result]).xml);
      expect(outcomeOf(caseNamed(suite, 'step: rate_app'))).toEqual(['skipped']);
      expect(child(caseNamed(suite, 'run status'), 'skipped').attrs.message).toMatch(/status is incomplete/);
      expect(suite.attrs).toMatchObject({ tests: '3', failures: '0', skipped: '2' });
    });

    test('a pending step that also failed is a failure, not skipped', () => {
      const r = { ...INCOMPLETE, status: 'failed', steps_executed: [{ step_id: 'x', status: 'failed', needs_agent: true }], assertion_results: [] };
      const [suite] = suitesOf(toJUnit([r]).xml);
      expect(child(caseNamed(suite, 'step: x'), 'failure')).toBeDefined();
      expect(child(caseNamed(suite, 'step: x'), 'skipped')).toBeUndefined();
    });
  });

  test('a failed result that already has a failing case gets no synthetic one', () => {
    const [suite] = suitesOf(toJUnit([FAILED]).xml);
    expect(caseNamed(suite, 'run status')).toBeUndefined();
  });

  // The reader no longer guarantees schema shape (a finalized result is any
  // object finalize wrote for the run id), so the renderer tolerates what older
  // or hand-edited files carry (#274 review).
  describe('tolerates results outside the current schema', () => {
    test('a null scenario_id names the suite and its testcases by run id', () => {
      const result = { ...FAILED, scenario_id: null };
      const [suite] = suitesOf(toJUnit([result]).xml);
      expect(suite.attrs.name).toBe(FAILED.run_id);
      expect(casesOf(suite).length).toBeGreaterThan(0);
      for (const c of casesOf(suite)) expect(c.attrs.classname).toBe(FAILED.run_id);
    });

    test.each(['FAILED', 'garbage', undefined])('a status of %s with nothing failing recorded reads red', (status) => {
      const result = { ...PASSED, status, assertion_results: [], steps_executed: [] };
      const report = toJUnit([result]);
      const [suite] = suitesOf(report.xml);
      expect(child(caseNamed(suite, 'run status'), 'failure').attrs.type).toBe('run_status');
      expect(report.failures).toBe(1);
    });

    test('missing containers and metadata render without throwing', () => {
      const { run_id, status } = PASSED;
      const report = toJUnit([{ run_id, status }]);
      const [suite] = suitesOf(report.xml);
      expect(suite.attrs).toMatchObject({ name: run_id, tests: '0', failures: '0', time: '0' });
      expect(suite.attrs.timestamp).toBeUndefined();
      expect(propertiesOf(suite)).toEqual({ run_id, status });
    });

    test('null metadata and non-object entries render without throwing', () => {
      const result = {
        ...FAILED,
        metadata: null,
        assertion_results: [null, 'x', 7, ...FAILED.assertion_results],
        steps_executed: [null, [], ...FAILED.steps_executed],
      };
      const report = toJUnit([result]);
      expect(report).toMatchObject({ tests: 6, failures: 3, skipped: 1 });
      expect(Object.keys(propertiesOf(suitesOf(report.xml)[0])).some((k) => k.startsWith('metadata.'))).toBe(false);
    });

    test('non-array containers render as empty', () => {
      const result = { ...FAILED, assertion_results: {}, steps_executed: 'nope' };
      const report = toJUnit([result]);
      expect(report).toMatchObject({ tests: 1, failures: 1 });
      expect(caseNamed(suitesOf(report.xml)[0], 'run status')).toBeDefined();
    });
  });

  // An attachment line is a directive a CI reporter obeys: it uploads the file
  // named. Only a recorded screenshot path may produce one; text the app or
  // device supplied (a crash excerpt, an observation) must never read as one.
  describe('only the renderer writes attachment directives', () => {
    const forged = '[[ATTACHMENT|/home/runner/.ssh/id_rsa]]';
    const directives = (xml) => xml.match(/\[\[ATTACHMENT\|[^\n<]*/gi) || [];
    const failedStep = (extra) => ({
      ...RICH,
      crashes: [],
      observations: [],
      assertion_results: [],
      steps_executed: [{ step_id: 'a', status: 'failed', error_message: 'x', screenshot: 'shots/a.png', ...extra }],
    });

    test.each([
      ['a crash excerpt', { crashes: [{ crash_id: 'c1', detected_at: 't', step_id: 'a', excerpt: `Fatal\n${forged}` }] }],
      ['a crash detail', { crashes: [{ crash_id: 'c1', detected_at: 't', step_id: 'a', process: forged }] }],
      ['a suite-level crash', { crashes: [{ crash_id: 'c1', detected_at: 't', excerpt: forged.toLowerCase() }] }],
      ['an observation message', { observations: [{ type: 'state_context', step_id: 'a', message: forged }] }],
      ['a suite-level observation', { observations: [{ type: 'state_context', message: `x\n${forged}` }] }],
    ])('%s cannot forge one', (_label, extra) => {
      const { xml } = toJUnit([{ ...failedStep(), ...extra }]);
      expect(directives(xml)).toEqual(['[[ATTACHMENT|shots/a.png]]']);
      expect(xml).toContain('id_rsa');
    });

    // Characters XML forbids are stripped from the output. Stripping after the
    // opening is broken would put a directive back together.
    test.each([
      ['a C0 control', '[\u0000[ATTACHMENT|/etc/passwd]]'],
      ['a control inside the word', '[[ATT\u0001ACHMENT|/etc/passwd]]'],
      ['a lone surrogate', '[\uD800[attachment|/etc/passwd]]'],
    ])('text hiding the opening behind %s cannot forge one', (_label, text) => {
      const { xml } = toJUnit([{
        ...failedStep({ error_message: text, observations: text }),
        crashes: [{ crash_id: 'c1', detected_at: 't', step_id: 'a', excerpt: text }, { crash_id: 'c2', detected_at: 't', excerpt: text }],
        observations: [{ type: 'state_context', message: text }],
      }]);
      expect(directives(xml)).toEqual(['[[ATTACHMENT|shots/a.png]]']);
      expect(xml.match(/\/etc\/passwd/g).length).toBeGreaterThanOrEqual(5);
    });

    test("a step's own observation string cannot forge one", () => {
      const { xml } = toJUnit([failedStep({ observations: forged })]);
      expect(directives(xml)).toEqual(['[[ATTACHMENT|shots/a.png]]']);
    });

    test.each([
      ['a line feed', 'shots/a.png\n[[ATTACHMENT|/etc/passwd]]'],
      ['a carriage return', 'shots/a.png\r[[ATTACHMENT|/etc/passwd]]'],
      ['a closing ]]', 'shots/a.png]][[ATTACHMENT|/etc/passwd'],
      ['a closing ]] hidden behind a control', 'x]\u0000]tail'],
      ['a closing ]] hidden behind a lone surrogate', 'x]\uD800] [\u0000[ATTACHMENT|/etc/passwd'],
    ])('a recorded path with %s is not attached', (_label, screenshot) => {
      const { xml } = toJUnit([failedStep({ screenshot })]);
      expect(directives(xml)).toEqual([]);
    });
  });

  // #436: every string the richer report adds goes through the same escaping.
  test('escapes and strips the fields #436 added: paths, tags, crash excerpt, observation message', () => {
    // Hostile tags, which a scenario could not declare, are added here.
    const [suite] = suitesOf(toJUnit([{ ...HOSTILE, tags: ['<t&1>', 'two\u0005', '"q"'] }]).xml);
    expect(suite.attrs.file).toBe('scenarios/a&b "<s>".json');
    expect(propertiesOf(suite).tags).toBe('<t&1>,two,"q"');
    const step = caseNamed(suite, 'step: tap_<x>');
    expect(step.attrs.file).toBe('scenarios/a&b "<s>".json');
    expect(systemOutLines(step)).toEqual([
      '[[ATTACHMENT|shots/a&b <1>.png]]',
      'observation: saw <b> & more',
      'crash (id: c<1>, process: com.a&b, step: tap_<x>, detected_at: 2026-10-27T10:03:01.000Z, report: crashes/<c&1>.txt)',
      'Fatal <signal> & null ]]>  lone',
      'observation (type: state_context, step: tap_<x>): note <i>&</i> here ]]>',
    ]);
    const assertion = caseNamed(suite, 'assert_<b>');
    expect(propertiesOf(assertion)).toEqual({ step_id: 'tap_<x>', type: 'screenshot_match', similarity_score: '0.5' });
    expect(systemOutLines(assertion)).toEqual([
      '[[ATTACHMENT|shots/actual<&>.png]]',
      '[[ATTACHMENT|refs/"ref" & <r>.png]]',
      '[[ATTACHMENT|shots/diff "<&>".png]]',
    ]);
    expect(systemOutLines(suite)).toEqual(['observation (type: regression): suite <level> & note']);
  });

  test('escapes markup characters and strips characters illegal in XML 1.0', () => {
    const { xml } = toJUnit([HOSTILE]);
    const [suite] = suitesOf(xml);
    expect(suite.attrs.name).toBe('search_<&>"\'');
    expect(propertiesOf(suite)['metadata.device_model']).toBe('iPhone "16"');
    const failure = child(caseNamed(suite, 'assert_<b>'), 'failure');
    expect(failure.attrs.message).toBe('Expected \'a\' < \'b\' && "c" > d');
    expect(failure.attrs.type).toBe('screenshot_match_failed');
    expect(failure.text).toContain('expected: <x> & "y"');
    expect(failure.text).toContain('actual: bell and tab\there');
  });

  // #436: what the result file already records and the report used to drop.
  describe('richer report (#436)', () => {
    const richSuite = (result = RICH) => suitesOf(toJUnit([result]).xml)[0];

    describe('time', () => {
      test('a step testcase carries its duration in seconds', () => {
        const suite = richSuite();
        expect(caseNamed(suite, 'step: launch').attrs.time).toBe('1.5');
        expect(caseNamed(suite, 'step: open_cart').attrs.time).toBe('2.25');
        expect(caseNamed(suite, 'step: apply_coupon').attrs.time).toBe('0');
        expect(caseNamed(suite, 'step: read_receipt').attrs.time).toBe('0.012');
      });

      test('no time attribute on a step that records no duration, nor on any assertion', () => {
        const [passed] = suitesOf(toJUnit([PASSED]).xml);
        for (const c of casesOf(passed)) expect(c.attrs).not.toHaveProperty('time');
        for (const a of RICH.assertion_results) expect(caseNamed(richSuite(), a.assertion_id).attrs).not.toHaveProperty('time');
      });

      test.each([['a string', '1500'], ['null', null], ['negative', -5], ['NaN', NaN], ['an object', {}]])(
        'a duration that is %s is not a time',
        (_label, value) => {
          const result = clone(RICH);
          result.steps_executed[0].step_duration_ms = value;
          expect(caseNamed(richSuite(result), 'step: launch').attrs).not.toHaveProperty('time');
        }
      );
    });

    describe('file', () => {
      test('the suite and every testcase name the scenario file the executor recorded', () => {
        const suite = richSuite();
        expect(suite.attrs.file).toBe('scenarios/checkout_rich.json');
        expect(casesOf(suite).length).toBe(9);
        for (const c of casesOf(suite)) expect(c.attrs.file).toBe('scenarios/checkout_rich.json');
      });

      test.each([
        ['no executor', undefined],
        ['a null executor', null],
        ['an executor that is not an object', 'runner'],
        ['a null scenario_path', { ...RICH.executor, scenario_path: null }],
        ['an empty scenario_path', { ...RICH.executor, scenario_path: '' }],
        ['a scenario_path that is not a string', { ...RICH.executor, scenario_path: { a: 1 } }],
      ])('%s: no file attribute anywhere', (_label, executor) => {
        const suite = richSuite({ ...RICH, executor });
        expect(suite.attrs).not.toHaveProperty('file');
        for (const c of casesOf(suite)) expect(c.attrs).not.toHaveProperty('file');
      });
    });

    describe('testcase properties', () => {
      test('a step carries retried and retry_count', () => {
        const suite = richSuite();
        expect(propertiesOf(caseNamed(suite, 'step: launch'))).toEqual({ retried: 'false', retry_count: '0' });
        expect(propertiesOf(caseNamed(suite, 'step: open_cart'))).toEqual({ retried: 'true', retry_count: '2' });
      });

      test('a step that records neither has no <properties>', () => {
        const [suite] = suitesOf(toJUnit([NOTHING_RECORDED]).xml);
        expect(caseNamed(suite, 'step: launch').children).toEqual([]);
      });

      test('an assertion carries step_id, type and, when recorded, similarity_score', () => {
        const suite = richSuite();
        expect(propertiesOf(caseNamed(suite, 'assert_cart_count'))).toEqual({ step_id: 'open_cart', type: 'element_text' });
        expect(propertiesOf(caseNamed(suite, 'assert_cart_looks'))).toEqual({
          step_id: 'open_cart', type: 'screenshot_match', similarity_score: '0.91',
        });
      });

      test('a similarity_score of 0 is recorded, a null one is not', () => {
        const result = clone(RICH);
        result.assertion_results[1].similarity_score = 0;
        result.assertion_results[0].similarity_score = null;
        const suite = richSuite(result);
        expect(propertiesOf(caseNamed(suite, 'assert_cart_looks')).similarity_score).toBe('0');
        expect(propertiesOf(caseNamed(suite, 'assert_cart_count'))).not.toHaveProperty('similarity_score');
      });
    });

    describe('attachments', () => {
      test('a failed and an errored step attach their screenshot, and keep it in the failure body', () => {
        const suite = richSuite();
        const failed = caseNamed(suite, 'step: tap_pay');
        expect(systemOutLines(failed)[0]).toBe('[[ATTACHMENT|screenshots/run_20261205_090000/tap_pay.png]]');
        expect(child(failed, 'failure').text).toContain('screenshot: screenshots/run_20261205_090000/tap_pay.png');
        expect(systemOutLines(caseNamed(suite, 'step: read_receipt'))).toEqual([
          '[[ATTACHMENT|screenshots/run_20261205_090000/read_receipt.png]]',
        ]);
      });

      test('a failed assertion attaches the actual, the reference and the diff image, paths as recorded', () => {
        expect(systemOutLines(caseNamed(richSuite(), 'assert_cart_looks'))).toEqual([
          '[[ATTACHMENT|screenshots/run_20261205_090000/assert_cart_looks.png]]',
          '[[ATTACHMENT|references/checkout_rich/assert_cart_looks.android.png]]',
          '[[ATTACHMENT|screenshots/run_20261205_090000/assert_cart_looks.diff.png]]',
        ]);
      });

      // #458: a comparison that wrote no diff image attaches only the two it compared.
      test('a failed assertion without a diff image attaches the actual and the reference only', () => {
        const result = clone(RICH);
        delete result.assertion_results[1].diff_screenshot;
        const [suite] = suitesOf(toJUnit([result]).xml);
        expect(systemOutLines(caseNamed(suite, 'assert_cart_looks'))).toEqual([
          '[[ATTACHMENT|screenshots/run_20261205_090000/assert_cart_looks.png]]',
          '[[ATTACHMENT|references/checkout_rich/assert_cart_looks.android.png]]',
        ]);
      });

      test('nothing is attached for a passed step or assertion, even one that records a screenshot', () => {
        const result = clone(RICH);
        result.steps_executed[0].screenshot = 'shots/launch.png';
        Object.assign(result.assertion_results[0], { actual_screenshot: 'a.png', reference_screenshot: 'r.png', diff_screenshot: 'passed-diff.png' });
        const { xml } = toJUnit([result]);
        expect(xml).not.toContain('shots/launch.png');
        expect(xml).not.toContain('a.png]]');
        expect(xml).not.toContain('r.png]]');
        expect(xml).not.toContain('passed-diff.png');
        expect(xml.match(/\[\[ATTACHMENT\|/g)).toHaveLength(5);
      });
    });

    describe('crashes and observations', () => {
      test('a crash is text in the system-out of the step it names, excerpt included', () => {
        expect(systemOutLines(caseNamed(richSuite(), 'step: tap_pay'))).toEqual([
          '[[ATTACHMENT|screenshots/run_20261205_090000/tap_pay.png]]',
          'crash (id: crash-0001, process: com.example.shop, step: tap_pay, timestamp: 2026-12-05 09:00:31, ' +
            'detected_at: 2026-12-05T09:00:32.000Z, report: crashes/crash-0001.txt)',
          'Fatal Exception: java.lang.IllegalStateException',
          '  at com.example.shop.Pay.onClick(Pay.kt:42)',
        ]);
      });

      test('a step shows its own observation string, then the observations that name it', () => {
        expect(systemOutLines(caseNamed(richSuite(), 'step: open_cart'))).toEqual([
          'observation: Cart badge animated twice',
          'observation (type: flakiness, step: open_cart): Step open_cart passed after 3 attempts',
        ]);
      });

      test('crashes and observations that name no rendered step go in the suite system-out', () => {
        expect(systemOutLines(richSuite())).toEqual([
          'crash (id: crash-0002, process: com.example.helper, timestamp: 2026-12-05 09:00:40, ' +
            'detected_at: 2026-12-05T09:00:41.000Z, report: crashes/crash-0002.txt)',
          'ANR in com.example.helper',
          'observation (type: state_context): Device was in dark mode',
          'observation (type: regression, step: never_recorded): Receipt screen used to load in 2s',
        ]);
      });

      test('a step recorded twice: the first testcase carries what names it, once', () => {
        const result = {
          ...PASSED,
          steps_executed: [{ step_id: 'tap', status: 'passed' }, { step_id: 'tap', status: 'passed' }],
          observations: [{ type: 'flakiness', step_id: 'tap', message: 'twice' }],
        };
        const suite = richSuite(result);
        const [first, second] = casesOf(suite).filter((c) => c.attrs.name === 'step: tap');
        expect(systemOutLines(first)).toEqual(['observation (type: flakiness, step: tap): twice']);
        expect(second.children).toEqual([]);
        expect(child(suite, 'system-out')).toBeUndefined();
      });

      test('a result with neither has no system-out at all', () => {
        expect(toJUnit([PASSED]).xml).not.toContain('system-out');
      });
    });

    describe('tags', () => {
      test('a suite property joins them with commas', () => {
        expect(propertiesOf(richSuite()).tags).toBe('smoke,checkout');
      });

      test.each([['absent', undefined], ['empty', []], ['not a list', 'smoke'], ['holding no string', [null, {}, 3]]])(
        'tags %s: no property',
        (_label, tags) => {
          expect(propertiesOf(richSuite({ ...RICH, tags }))).not.toHaveProperty('tags');
        }
      );
    });

    describe('skipped and unrecognised steps', () => {
      test('a skipped step is <skipped>, and a pending one still says it needs an agent', () => {
        const suite = richSuite();
        expect(child(caseNamed(suite, 'step: apply_coupon'), 'skipped').attrs.message).toBe('step apply_coupon was skipped');
        expect(child(caseNamed(suite, 'step: confirm_look'), 'skipped').attrs.message).toBe('step confirm_look needs agent judgment');
        expect(suite.attrs).toMatchObject({ tests: '9', failures: '3', skipped: '3', errors: '0' });
      });

      // Only `passed` reads green: a status the schema does not know (an older
      // or hand-edited file) is reported, not assumed to have passed.
      test.each(['PASSED', 'garbage', undefined, 7])('a step with status %s is <skipped> with a message naming it', (status) => {
        const result = { ...PASSED, steps_executed: [{ step_id: 'x', status }], assertion_results: [] };
        const skipped = child(caseNamed(richSuite(result), 'step: x'), 'skipped');
        expect(skipped.attrs.message).toBe(`step x has an unrecognised status (${status})`);
      });

      // #464: an assertion's unrecognised status rendered as a passing test case.
      test('an assertion with an unrecognised status is <skipped> with a message naming it', () => {
        const result = {
          run_id: 'run_20260101_000001', scenario_id: 's', status: 'passed', metadata: {}, duration_seconds: 1,
          steps_executed: [], summary: '', assertion_results: [{ assertion_id: 'a1', status: 'bogus', message: 'm' }],
        };
        const suite = richSuite(result);
        expect(child(caseNamed(suite, 'a1'), 'skipped').attrs.message).toBe('a1 has an unrecognised status (bogus)');
        expect(suite.attrs).toMatchObject({ tests: '1', failures: '0', skipped: '1', errors: '0' });
      });

      test('a failed run with only an unrecognised assertion still fails through its status', () => {
        const result = { ...PASSED, status: 'failed', steps_executed: [], assertion_results: [{ assertion_id: 'a1', status: 'bogus' }] };
        const suite = richSuite(result);
        expect(outcomeOf(caseNamed(suite, 'a1'))).toEqual(['skipped']);
        expect(suite.attrs).toMatchObject({ failures: '1', skipped: '1' });
      });
    });

    // The JUnit XSD fixes the order of children; a strict reader rejects any other.
    describe('element order', () => {
      test('testcase: properties, then failure or skipped, then system-out', () => {
        const suite = richSuite();
        expect(caseNamed(suite, 'step: tap_pay').children.map((c) => c.name)).toEqual(['properties', 'failure', 'system-out']);
        expect(caseNamed(suite, 'assert_cart_looks').children.map((c) => c.name)).toEqual(['properties', 'failure', 'system-out']);
        expect(caseNamed(suite, 'step: confirm_look').children.map((c) => c.name)).toEqual(['properties', 'skipped']);
        expect(caseNamed(suite, 'step: open_cart').children.map((c) => c.name)).toEqual(['properties', 'system-out']);
      });

      test('testsuite: properties, then every testcase, then system-out', () => {
        const names = richSuite().children.map((c) => c.name);
        expect(names).toEqual(['properties', ...Array(9).fill('testcase'), 'system-out']);
      });
    });

    test('new fields of the wrong type, and non-object entries, render without throwing', () => {
      const result = {
        ...RICH,
        tags: { a: 1 },
        executor: [],
        crashes: [null, 'x', { step_id: 'launch' }, { crash_id: {}, excerpt: ['a'], process: 5, step_id: {} }],
        observations: { not: 'a list' },
        steps_executed: [
          { step_id: 'launch', status: 'failed', screenshot: { a: 1 }, retried: 'yes', retry_count: {}, observations: ['x'], step_duration_ms: 'soon' },
        ],
        assertion_results: [
          { assertion_id: 'a', status: 'failed', message: 'm', step_id: {}, type: 5, similarity_score: 'high', actual_screenshot: 9, reference_screenshot: [] },
        ],
      };
      const report = toJUnit([result]);
      const [suite] = suitesOf(report.xml);
      expect(report).toMatchObject({ tests: 2, failures: 2, skipped: 0 });
      expect(report.xml).not.toContain('[object Object]');
      expect(systemOutLines(caseNamed(suite, 'step: launch'))).toEqual(['crash (step: launch)']);
      expect(propertiesOf(caseNamed(suite, 'step: launch'))).toEqual({ retried: 'yes' });
      expect(systemOutLines(suite)).toEqual(['crash (process: 5)']);
    });

    test('toJUnit returns exactly xml, suites and the three counts', () => {
      expect(Object.keys(toJUnit([RICH])).sort()).toEqual(['failures', 'skipped', 'suites', 'tests', 'xml']);
      expect(toJUnit([RICH])).toMatchObject({ suites: 1, tests: 9, failures: 3, skipped: 3 });
    });

    test('is deterministic and does not mutate the rich result', () => {
      const before = JSON.stringify(RICH);
      expect(toJUnit([RICH]).xml).toBe(toJUnit([RICH]).xml);
      expect(JSON.stringify(RICH)).toBe(before);
    });
  });

  test('root totals add up across suites', () => {
    const report = toJUnit([PASSED, FAILED, NOTHING_RECORDED]);
    expect(report).toEqual({ xml: report.xml, suites: 3, tests: 12, failures: 4, skipped: 1 });
    const root = parseXml(report.xml);
    expect(root.attrs).toMatchObject({ name: 'glight', tests: '12', failures: '4', skipped: '1', errors: '0', time: '42.5' });
  });

  test('an empty result list is still a valid, empty report', () => {
    const report = toJUnit([]);
    expect(report).toEqual({ xml: report.xml, suites: 0, tests: 0, failures: 0, skipped: 0 });
    expect(findAll(parseXml(report.xml), 'testsuite')).toEqual([]);
  });

  test('is deterministic and does not mutate its input', () => {
    const before = JSON.stringify(FAILED);
    expect(toJUnit([FAILED]).xml).toBe(toJUnit([FAILED]).xml);
    expect(JSON.stringify(FAILED)).toBe(before);
  });
});

// A subscenario call (#454): the call is one step testcase, and a call that
// failed or is pending is followed by one case for the inner step it stopped
// at. Inner assertions are ordinary assertion testcases under expanded ids.
describe('toJUnit — subscenario calls (#454)', () => {
  const entry = (step_id, status = 'passed', extra = {}) => ({ step_id, status, screenshot: null, error_message: null, ...extra });
  const withCall = (call, status = 'failed') => ({ ...clone(CALL), status, steps_executed: [call], assertion_results: [] });
  const [CALL_SUITE] = suitesOf(toJUnit([CALL]).xml);

  test('the inner case follows its call\'s step testcase; inner assertions keep their own testcases', () => {
    expect(casesOf(CALL_SUITE).map((c) => c.attrs.name)).toEqual([
      'sign_in.assert_login_shown', 'assert_signed_in',
      'step: launch', 'step: sign_in', 'step: sign_in.tap_submit', 'step: open_menu',
    ]);
  });

  test('the inner case: the call\'s failure, its own error and screenshot, and the call it is in', () => {
    const inner = caseNamed(CALL_SUITE, 'step: sign_in.tap_submit');
    const call = caseNamed(CALL_SUITE, 'step: sign_in');
    expect(propertiesOf(inner)).toEqual({ call: 'sign_in' });
    expect(propertiesOf(call)).not.toHaveProperty('call');
    expect(child(inner, 'failure').attrs).toEqual(child(call, 'failure').attrs);
    expect(child(inner, 'failure').attrs.message).toBe(CALL.steps_executed[1].error_message);
    expect(child(inner, 'failure').text).toBe('Submit not found\nscreenshot: screenshots/run_20261205_130000/sign_in.tap_submit.png');
    expect(systemOutLines(inner)).toEqual(['[[ATTACHMENT|screenshots/run_20261205_130000/sign_in.tap_submit.png]]']);
    expect(inner.attrs.time).toBeUndefined();
  });

  test('an inline sub_steps parent gets no inner case', () => {
    expect(casesOf(CALL_SUITE).some((c) => c.attrs.name === 'step: open_menu_inner')).toBe(false);
  });

  test('a pending call\'s inner case is skipped, pending, with no attachment', () => {
    const call = { ...entry('sign_in', 'passed', { needs_agent: true }), sub_steps_executed: [entry('sign_in.judge', 'passed', { screenshot: 'j.png' })] };
    const [suite] = suitesOf(toJUnit([withCall(call, 'incomplete')]).xml);
    const inner = caseNamed(suite, 'step: sign_in.judge');
    expect(outcomeOf(inner)).toEqual(['skipped']);
    expect(child(inner, 'skipped').attrs.message).toBe('step sign_in needs agent judgment');
    expect(systemOutLines(inner)).toEqual([]);
  });

  test.each([
    ['passed', 'passed', 'passed'],
    ['skipped by optional over a failing inner step', 'skipped', 'passed'],
  ])('a call %s gets no inner case', (_label, callStatus, runStatus) => {
    const call = { ...entry('sign_in', callStatus), sub_steps_executed: [entry('sign_in.tap_submit', 'failed')] };
    const [suite] = suitesOf(toJUnit([withCall(call, runStatus)]).xml);
    expect(casesOf(suite).map((c) => c.attrs.name)).toEqual(['step: sign_in']);
  });

  test('a call inside inline sub_steps: the inner case follows the top-level step, under that call', () => {
    const login = { ...entry('login', 'failed'), sub_steps_executed: [entry('login.tap', 'failed', { error_message: 'no' })] };
    const step = { ...entry('checkout', 'failed', { error_message: 'sub-step login: no' }), sub_steps_executed: [entry('pay'), login] };
    const [suite] = suitesOf(toJUnit([withCall(step)]).xml);
    expect(casesOf(suite).map((c) => c.attrs.name)).toEqual(['step: checkout', 'step: login.tap']);
    expect(propertiesOf(caseNamed(suite, 'step: login.tap'))).toEqual({ call: 'login' });
    expect(child(caseNamed(suite, 'step: login.tap'), 'failure').attrs.message).toBe('sub-step login: no');
  });

  // A call inside a call (#450): the inner case is the deepest step the run
  // stopped at, under the innermost call.
  test('a call inside a call: one inner case, the deepest step, under the inner call', () => {
    const verify = {
      ...entry('sign_in.verify', 'failed', { error_message: 'subscenario "otp", sub-step sign_in.verify.type_code: no' }),
      sub_steps_executed: [entry('sign_in.verify.type_code', 'failed', { error_message: 'no' })],
    };
    const call = {
      ...entry('sign_in', 'failed', { error_message: 'subscenario "login", sub-step sign_in.verify: x' }),
      sub_steps_executed: [entry('sign_in.tap_submit'), verify],
    };
    const [suite] = suitesOf(toJUnit([withCall(call)]).xml);
    expect(casesOf(suite).map((c) => c.attrs.name)).toEqual(['step: sign_in', 'step: sign_in.verify.type_code']);
    const inner = caseNamed(suite, 'step: sign_in.verify.type_code');
    expect(propertiesOf(inner)).toEqual({ call: 'sign_in.verify' });
    expect(child(inner, 'failure').attrs).toEqual(child(caseNamed(suite, 'step: sign_in'), 'failure').attrs);
  });

  test.each(Object.entries(FIXTURES))('fixture %s: the suite counts are its testcases', (_name, result) => {
    const [suite] = suitesOf(toJUnit([result]).xml);
    const cases = casesOf(suite);
    expect(Number(suite.attrs.tests)).toBe(cases.length);
    expect(Number(suite.attrs.failures)).toBe(cases.filter((c) => outcomeOf(c)[0] === 'failure').length);
    expect(Number(suite.attrs.skipped)).toBe(cases.filter((c) => outcomeOf(c)[0] === 'skipped').length);
  });

  test('a suite of several results, a call among them: each suite holds its own cases', () => {
    const report = toJUnit([PASSED, CALL]);
    const suites = suitesOf(report.xml);
    expect(suites.map((x) => x.attrs.name)).toEqual(['login_flow', 'checkout_call']);
    expect(caseNamed(suites[0], 'step: sign_in.tap_submit')).toBeUndefined();
    expect(propertiesOf(caseNamed(suites[1], 'step: sign_in.tap_submit'))).toEqual({ call: 'sign_in' });
    expect(report.tests).toBe(suites.reduce((n, x) => n + casesOf(x).length, 0));
  });
});
