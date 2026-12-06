'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { suiteProblems, readReport } = require('../../../sample-app/scripts/lib/suite');
// The install's own rules, injected as run-e2e.mjs injects them from the
// install under test: never a second copy of the status or exit rule.
const { exitCodeFor } = require('../../../src/output/envelope');
const { suiteExitKind, scenarioOutcome, NOT_RUN } = require('../../../src/run/suite/summary');
const { toJUnit } = require('../../../src/result/junit');
const { toHtml } = require('../../../src/result/html');

const rules = { exitCodeFor, suiteExitKind, scenarioOutcome, NOT_RUN };

// One `glight suite` data.scenarios entry per outcome, as handleSuite writes it.
const entry = (id, outcome) => {
  const base = { scenario_id: id, file: `.mobile-automator/scenarios/${id}.json`, run_id: `run_${id}`, result_path: `.mobile-automator/results/run_${id}.json` };
  switch (outcome) {
    case 'passed': return { ...base, status: 'passed', error_kind: null };
    case 'failed': return { ...base, status: 'failed', error_kind: 'test_failed' };
    case 'incomplete': return { ...base, status: 'incomplete', error_kind: 'incomplete' };
    case 'no_verdict': return { ...base, status: 'error', error_kind: 'timeout' };
    case 'not_run': return { ...base, run_id: null, status: 'not_run', result_path: null, error_kind: null };
    default: throw new Error(outcome);
  }
};

const totalsFor = (scenarios) => {
  const totals = { scenarios: scenarios.length, passed: 0, failed: 0, incomplete: 0, no_verdict: 0, not_run: 0 };
  for (const s of scenarios) totals[scenarioOutcome(s)] += 1;
  return totals;
};

// A minimal finalized result per scenario that ran, rendered by the CLI's own
// report renderers, so the markup the checker reads is the real markup.
const resultFor = (s) => ({
  run_id: s.run_id,
  scenario_id: s.scenario_id,
  status: s.status,
  duration_seconds: 1,
  steps_executed: [],
  assertion_results: [],
});
const ranOf = (scenarios) => scenarios.filter((s) => s.status !== 'not_run');
const junitOf = (scenarios) => toJUnit(ranOf(scenarios).map(resultFor)).xml;
const htmlOf = (scenarios) => toHtml(ranOf(scenarios).map(resultFor), { images: new Map() }).html;

// A standalone `glight run` answer as the harness records it: its data.status
// and the envelope's exit kind (null for ok).
const run = (status, errorKind) => ({ status, error_kind: errorKind });
const standaloneFor = (s) => (s.status === 'not_run' ? null : run(s.status, s.error_kind));

// A consistent suite answer for `outcomes` (id -> outcome, in requested
// order), with the standalone runs agreeing.
function fixture(outcomes, overrides = {}) {
  const requested = Object.keys(outcomes);
  const scenarios = requested.map((id) => entry(id, outcomes[id]));
  const data = {
    status: 'x', duration_seconds: 2, totals: totalsFor(scenarios), scenarios,
    junit_path: '/tmp/suite.xml', html_path: '/tmp/suite.html',
  };
  const standalone = new Map(scenarios.map((s) => [s.scenario_id, standaloneFor(s)]));
  return {
    data,
    code: exitCodeFor(suiteExitKind(scenarios)),
    requested,
    standalone,
    junitXml: junitOf(scenarios),
    html: htmlOf(scenarios),
    ...rules,
    ...overrides,
  };
}

describe('suiteProblems', () => {
  test('a consistent suite has no problems', () => {
    expect(suiteProblems(fixture({ smoke_nav: 'passed', golden_search_empty: 'failed' }))).toEqual([]);
  });

  test('an all-pass suite with exit 0 has no problems', () => {
    expect(suiteProblems(fixture({ a: 'passed', b: 'passed' }))).toEqual([]);
  });

  test('an incomplete scenario is consistent with exit 7', () => {
    expect(suiteProblems(fixture({ a: 'passed', b: 'incomplete' }))).toEqual([]);
  });

  test('an exit code the install would not give is a problem', () => {
    const problems = suiteProblems(fixture({ a: 'passed', b: 'failed' }, { code: 0 }));
    expect(problems).toEqual([expect.stringMatching(/exit code 0.*expected 6/)]);
  });

  test('missing data is a problem, not a crash', () => {
    expect(suiteProblems({ ...fixture({ a: 'passed' }), data: null })).toEqual([expect.stringMatching(/no data/)]);
  });

  test('totals.scenarios that is not the requested count is a problem', () => {
    const f = fixture({ a: 'passed', b: 'passed' });
    f.data.totals.scenarios = 3;
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/totals\.scenarios is 3, expected 2/)]);
  });

  test('a per-outcome total that disagrees with the entries is a problem', () => {
    const f = fixture({ a: 'passed', b: 'failed' });
    f.data.totals.passed = 2;
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/totals\.passed is 2, but 1 scenario/)]);
  });

  test('a requested scenario missing from data.scenarios is a problem', () => {
    const f = fixture({ a: 'passed', b: 'passed' });
    f.data.scenarios = f.data.scenarios.slice(0, 1);
    f.data.totals = totalsFor(f.data.scenarios);
    f.data.totals.scenarios = 2;
    f.junitXml = junitOf(f.data.scenarios);
    f.html = htmlOf(f.data.scenarios);
    const problems = suiteProblems(f);
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/scenarios are \[a\], expected \[a, b\]/)]));
  });

  test('scenarios out of requested order is a problem', () => {
    const f = fixture({ a: 'passed', b: 'passed' });
    f.data.scenarios = [...f.data.scenarios].reverse();
    f.junitXml = junitOf(f.data.scenarios);
    f.html = htmlOf(f.data.scenarios);
    expect(suiteProblems(f)).toEqual(expect.arrayContaining([expect.stringMatching(/scenarios are \[b, a\], expected \[a, b\]/)]));
  });

  test('a suite outcome that disagrees with the standalone run is a problem', () => {
    const f = fixture({ a: 'passed', b: 'passed' });
    f.standalone.set('b', run('failed', 'test_failed'));
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/b: suite passed, standalone run failed/)]);
  });

  test('a standalone incomplete run that the suite reports passed is a problem', () => {
    const f = fixture({ a: 'passed', b: 'passed' });
    f.standalone.set('b', run('incomplete', 'incomplete'));
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/b: suite passed, standalone run incomplete/)]);
  });

  test('the standalone outcome is the injected install rule, applied to the standalone run', () => {
    const f = fixture({ a: 'passed', b: 'failed' });
    const seen = [];
    const spy = (s) => {
      seen.push(s);
      return scenarioOutcome(s);
    };
    expect(suiteProblems({ ...f, scenarioOutcome: spy })).toEqual([]);
    expect(seen).toEqual(expect.arrayContaining([run('passed', null), run('failed', 'test_failed')]));
  });

  test('the exit kind decides the standalone outcome, never the status alone (#387)', () => {
    // A run recorded `error` with an engine timeout has no verdict; it is
    // consistent with a no_verdict suite entry, not a failed one.
    const f = fixture({ a: 'passed', b: 'no_verdict' }, { code: 2 });
    f.standalone.set('b', run('error', 'timeout'));
    expect(suiteProblems(f)).toEqual([]);
  });

  test('a scenario whose standalone run hit a harness error (null) is not compared', () => {
    const f = fixture({ a: 'passed', b: 'failed' });
    f.standalone.set('b', null);
    expect(suiteProblems(f)).toEqual([]);
    f.standalone.delete('b');
    expect(suiteProblems(f)).toEqual([]);
  });

  test('a not_run scenario that answered standalone is a problem', () => {
    const f = fixture({ a: 'failed', b: 'not_run' });
    f.standalone.set('b', run('passed', null));
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/b: suite not_run, standalone run passed/)]);
  });

  test('a no_verdict scenario that answered standalone is a problem', () => {
    const f = fixture({ a: 'passed', b: 'no_verdict' }, { code: 2 });
    f.standalone.set('b', run('passed', null));
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/b: suite no_verdict, standalone run passed/)]);
  });

  test('a missing merged JUnit report is a problem', () => {
    const problems = suiteProblems(fixture({ a: 'passed' }, { junitXml: null }));
    expect(problems).toEqual([expect.stringMatching(/JUnit report .*\/tmp\/suite\.xml.* missing/)]);
  });

  test('a JUnit report missing a scenario\'s testsuite is a problem', () => {
    const f = fixture({ a: 'passed', b: 'failed' });
    f.junitXml = junitOf(f.data.scenarios.slice(0, 1));
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/JUnit testsuites are \[a\], expected \[a, b\]/)]);
  });

  test('a JUnit report with an extra testsuite is a problem', () => {
    const f = fixture({ a: 'passed', b: 'failed' });
    f.junitXml = junitOf([...f.data.scenarios, entry('c', 'passed')]);
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/JUnit testsuites are \[a, b, c\], expected \[a, b\]/)]);
  });

  test('a JUnit report with the right count but another scenario\'s testsuite is a problem', () => {
    const f = fixture({ a: 'passed', b: 'failed' });
    f.junitXml = junitOf([f.data.scenarios[0], entry('c', 'failed')]);
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/JUnit testsuites are \[a, c\], expected \[a, b\]/)]);
  });

  test('a testsuite whose name the reader cannot see still counts against the report', () => {
    const f = fixture({ a: 'passed' });
    f.junitXml = f.junitXml.replace('</testsuites>', '  <testsuite tests="0"></testsuite>\n</testsuites>');
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/JUnit testsuites are \[a\], expected \[a\]/)]);
  });

  test('a missing merged HTML report is a problem', () => {
    const problems = suiteProblems(fixture({ a: 'passed' }, { html: null }));
    expect(problems).toEqual([expect.stringMatching(/HTML report .*\/tmp\/suite\.html.* missing/)]);
  });

  test('an HTML report with the wrong number of run sections is a problem', () => {
    const f = fixture({ a: 'passed', b: 'failed' });
    f.html = htmlOf([...f.data.scenarios, entry('c', 'passed')]);
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/HTML report has 3 run sections, expected 2/)]);
  });

  test('an HTML report that never names a scenario that ran is a problem', () => {
    // Ids long enough not to occur in the report's own markup.
    const f = fixture({ smoke_nav: 'passed', golden_search_empty: 'failed' });
    f.html = htmlOf([f.data.scenarios[0], entry('other_scenario', 'failed')]);
    expect(suiteProblems(f)).toEqual([expect.stringMatching(/HTML report does not name golden_search_empty/)]);
  });

  test('not_run scenarios are left out of both reports\' expected counts', () => {
    const f = fixture({ a: 'failed', b: 'not_run' });
    expect(suiteProblems(f)).toEqual([]);
    // A report that rendered the not_run scenario anyway is wrong.
    const g = fixture({ a: 'failed', b: 'not_run' });
    g.junitXml = toJUnit([resultFor(entry('a', 'failed')), resultFor({ ...entry('b', 'passed') })]).xml;
    expect(suiteProblems(g)).toEqual([expect.stringMatching(/JUnit testsuites are \[a, b\], expected \[a\]/)]);
  });

  test('which scenarios ran is read off the injected NOT_RUN, never a local copy', () => {
    // With another not-run value injected, the not_run entry counts as having
    // run, so the reports that left it out no longer match.
    const f = fixture({ a: 'failed', b: 'not_run' }, { NOT_RUN: 'not_run_elsewhere' });
    expect(suiteProblems(f)).toEqual(expect.arrayContaining([
      expect.stringMatching(/JUnit testsuites are \[a\], expected \[a, b\]/),
      expect.stringMatching(/HTML report has 1 run sections, expected 2/),
    ]));
  });
});

describe('readReport', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-suite-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('reads an absolute path', () => {
    const file = path.join(dir, 'r.xml');
    fs.writeFileSync(file, '<x/>');
    expect(readReport('/elsewhere', file)).toBe('<x/>');
  });

  test('resolves a relative path against the project root', () => {
    fs.writeFileSync(path.join(dir, 'r.html'), '<html/>');
    expect(readReport(dir, 'r.html')).toBe('<html/>');
  });

  test('a null path or a missing file reads as null', () => {
    expect(readReport(dir, null)).toBeNull();
    expect(readReport(dir, 'nope.xml')).toBeNull();
  });
});
