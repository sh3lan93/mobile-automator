'use strict';

// The HTML report (#437): what it shows, that it never reads green for a red
// run, that it is self-contained and inert, and that it counts exactly as the
// JUnit export does (both read src/result/report-context.js).

const path = require('path');

const { toHtml } = require('../../../src/result/html');
const { toJUnit } = require('../../../src/result/junit');
const { PREVIOUS } = require('../../../src/brand');

const fixture = (name) => require(path.join(__dirname, 'fixtures', `${name}.json`));
const PASSED = fixture('passed');
const FAILED = fixture('failed');
const HOSTILE = fixture('hostile-strings');
const NOTHING_RECORDED = fixture('failed-nothing-recorded');
const INCOMPLETE = fixture('incomplete');
const RICH = fixture('rich');
const CALL = fixture('call');
const ALL = [PASSED, FAILED, HOSTILE, NOTHING_RECORDED, INCOMPLETE, RICH];

const clone = (value) => JSON.parse(JSON.stringify(value));
const PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// The run sections, in order, and the cases (<li class="case …">) inside a
// chunk of the document: { cls, body }.
const runsOf = (html) => html.split('<section class="run"').slice(1);
const casesOf = (chunk) => [...chunk.matchAll(/<li class="case (st-[a-z]+)">([\s\S]*?)<\/li>/g)]
  .map(([, cls, body]) => ({ cls, body }));
const caseNamed = (chunk, name) => casesOf(chunk).find((c) => c.body.includes(`<code>${name}</code>`));
const badgeOf = (run) => run.match(/<h2><span class="badge (st-[a-z]+)">([^<]*)<\/span>/).slice(1);

describe('toHtml — document', () => {
  test('a self-contained, inert document: doctype, charset, CSP, inline style, no script', () => {
    const { html } = toHtml([RICH]);
    expect(html.startsWith('<!doctype html>\n')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`
    );
    expect(html).toMatch(/<style>[\s\S]*<\/style>/);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:|\/\//);
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
  });

  test('deterministic: the same results render to the same bytes', () => {
    const images = new Map([[RICH.steps_executed[4].screenshot, { dataUri: PNG_URI }]]);
    expect(toHtml(ALL, { images }).html).toBe(toHtml(clone(ALL), { images: new Map(images) }).html);
  });

  test('does not mutate its input', () => {
    const input = clone(ALL);
    toHtml(input);
    expect(input).toEqual(ALL);
  });

  test.each([
    ['each fixture alone', [...ALL, CALL].map((r) => [r])],
    ['all fixtures together', [[...ALL, CALL]]],
  ])('counts equal toJUnit\'s for the same results (%s)', (_label, inputs) => {
    for (const results of inputs) {
      const { html, ...counts } = toHtml(results);
      const { xml, ...junit } = toJUnit(results);
      expect(counts).toEqual(junit);
      expect(html).toEqual(expect.any(String));
      expect(xml).toEqual(expect.any(String));
    }
  });
});

describe('toHtml — a run', () => {
  test('a passed run: green badge, every step and assertion passed', () => {
    const [run] = runsOf(toHtml([PASSED]).html);
    expect(badgeOf(run)).toEqual(['st-passed', 'passed']);
    expect(run).toContain('login_flow');
    expect(run).toContain(PASSED.run_id);
    expect(run).toContain('12.5 s');
    expect(casesOf(run).every((c) => c.cls === 'st-passed')).toBe(true);
  });

  test('a failed run: red badge, failed and error steps with their messages, the failed assertion with expected/actual', () => {
    const [run] = runsOf(toHtml([FAILED]).html);
    expect(badgeOf(run)).toEqual(['st-failed', 'failed']);
    expect(caseNamed(run, 'tap_pay')).toMatchObject({ cls: 'st-failed' });
    expect(caseNamed(run, 'tap_pay').body).toContain('Pay button not found');
    expect(caseNamed(run, 'read_receipt').cls).toBe('st-failed');
    expect(caseNamed(run, 'read_receipt').body).toContain('>error<');
    expect(caseNamed(run, 'rate_app').cls).toBe('st-skipped');
    const total = caseNamed(run, 'assert_total');
    expect(total.cls).toBe('st-failed');
    expect(total.body).toContain('$20.00');
    expect(total.body).toContain('$25.00');
    expect(total.body).toContain('Total mismatch');
  });

  test('the executor version fact is labelled with the current command name, and still read from the frozen `mauto_version` field', () => {
    const result = clone(PASSED);
    result.executor = { ...(result.executor || {}), kind: 'cli', mauto_version: '9.8.7-label' };
    const [run] = runsOf(toHtml([result]).html);
    expect(run).toContain('<dt>executor glight version</dt><dd>9.8.7-label</dd>');
    expect(run).not.toContain(`${PREVIOUS.CLI_NAME} version`);
    expect(run).toContain('<dt>executor kind</dt><dd>cli</dd>');
  });

  test('incomplete: needs_agent steps and assertions are pending, never passed or failed', () => {
    const [run] = runsOf(toHtml([INCOMPLETE]).html);
    expect(badgeOf(run)).toEqual(['st-pending', 'incomplete']);
    for (const name of ['toggle_theme', 'assert_avatar_looks_right', 'assert_dark_mode']) {
      expect(caseNamed(run, name).cls).toBe('st-pending');
      expect(caseNamed(run, name).body).toContain('>pending<');
    }
  });

  test('rich: header facts, durations, retries, tags, metadata, executor, judge, score', () => {
    const [run] = runsOf(toHtml([RICH]).html);
    for (const text of [
      'checkout_rich', 'run_20261205_090000', '42.25 s', 'smoke', 'checkout', 'Pixel 9', 'staging', '2.3.0', '36',
      'scenarios/checkout_rich.json', 'emulator-5554', 'mobilecli', 'platform-agnostic', RICH.summary,
    ]) expect(run).toContain(text);
    const openCart = caseNamed(run, 'open_cart').body;
    expect(openCart).toContain('2.25 s');
    expect(openCart).toMatch(/retried[\s\S]*yes/);
    expect(openCart).toMatch(/retry count[\s\S]*2/);
    expect(openCart).toContain('Cart badge animated twice');
    expect(openCart).toContain('Step open_cart passed after 3 attempts');
    const looks = caseNamed(run, 'assert_cart_looks').body;
    expect(looks).toContain('screenshot_match');
    expect(looks).toContain('reference_screenshot');
    expect(looks).toContain('pixelmatch');
    expect(looks).toContain('0.91');
    expect(caseNamed(run, 'confirm_look').cls).toBe('st-pending');
    expect(caseNamed(run, 'apply_coupon').cls).toBe('st-skipped');
  });

  // #451: one fact row, each subscenario with its hash.
  test('the executor\'s subscenarios are one row; malformed entries are left out, no list shows no row', () => {
    const subs = RICH.executor.subscenarios;
    const [run] = runsOf(toHtml([RICH]).html);
    expect(run).toContain(
      `<dt>executor subscenarios</dt><dd>${subs.map((s) => `${s.subscenario_id} ${s.sha256}`).join(', ')}</dd>`
    );

    const malformed = clone(RICH);
    malformed.executor.subscenarios = [null, 'login', { subscenario_id: 'x' }, { subscenario_id: 1, sha256: 'y' }, subs[1], ['z']];
    expect(runsOf(toHtml([malformed]).html)[0]).toContain(`<dt>executor subscenarios</dt><dd>cart ${subs[1].sha256}</dd>`);

    for (const value of [undefined, 'login', {}, [], [{ subscenario_id: 'x' }]]) {
      const other = clone(RICH);
      other.executor.subscenarios = value;
      expect(runsOf(toHtml([other]).html)[0]).not.toContain('executor subscenarios');
    }

    const hostile = clone(RICH);
    hostile.executor.subscenarios = [{ subscenario_id: '<img src=x>', sha256: '"' }];
    expect(runsOf(toHtml([hostile]).html)[0]).toContain('<dd>&lt;img src=x&gt; &quot;</dd>');
  });

  test('crashes and observations: a step\'s own beside it, the rest in their own sections', () => {
    const [run] = runsOf(toHtml([RICH]).html);
    const tapPay = caseNamed(run, 'tap_pay').body;
    expect(tapPay).toContain('crash-0001');
    expect(tapPay).toMatch(/<pre>Fatal Exception: java.lang.IllegalStateException\n {2}at com.example.shop.Pay.onClick\(Pay.kt:42\)<\/pre>/);
    const unclaimed = run.slice(run.lastIndexOf('</ol>'));
    expect(unclaimed).toContain('crash-0002');
    expect(unclaimed).toContain('<pre>ANR in com.example.helper</pre>');
    expect(unclaimed).toContain('Device was in dark mode');
    expect(unclaimed).toContain('Receipt screen used to load in 2s');
    expect(unclaimed).not.toContain('crash-0001');
  });

  test('screenshot_match with every image present embeds them as data URIs', () => {
    const looks = RICH.assertion_results[1];
    const images = new Map([
      [looks.reference_screenshot, { dataUri: PNG_URI }],
      [looks.actual_screenshot, { dataUri: PNG_URI }],
      [looks.diff_screenshot, { dataUri: PNG_URI }],
    ]);
    const body = caseNamed(runsOf(toHtml([RICH], { images }).html)[0], 'assert_cart_looks').body;
    expect(body.match(/<img src="data:image\/png;base64,[^"]+" alt="[^"]*">/g)).toHaveLength(3);
    expect(body).toMatch(/reference[\s\S]*actual/);
  });

  // #458: the diff image the comparison wrote is shown last, captioned diff.
  test('screenshot_match shows its diff image after the actual and the reference', () => {
    const looks = RICH.assertion_results[1];
    const images = new Map([[looks.diff_screenshot, { dataUri: PNG_URI }]]);
    const body = caseNamed(runsOf(toHtml([RICH], { images }).html)[0], 'assert_cart_looks').body;
    expect(body.match(/<img /g)).toHaveLength(1);
    expect(body.indexOf(looks.diff_screenshot)).toBeGreaterThan(body.indexOf(looks.reference_screenshot));
    expect(body.indexOf(looks.reference_screenshot)).toBeGreaterThan(body.indexOf(looks.actual_screenshot));
    const noDiff = clone(RICH);
    delete noDiff.assertion_results[1].diff_screenshot;
    expect(caseNamed(runsOf(toHtml([noDiff], { images }).html)[0], 'assert_cart_looks').body).not.toContain('<img');
  });

  test('an unavailable or missing image is a note naming the path and the reason', () => {
    const looks = RICH.assertion_results[1];
    const images = new Map([
      [looks.reference_screenshot, { dataUri: PNG_URI }],
      [looks.actual_screenshot, { unavailable: 'not found' }],
    ]);
    const body = caseNamed(runsOf(toHtml([RICH], { images }).html)[0], 'assert_cart_looks').body;
    expect(body.match(/<img /g)).toHaveLength(1);
    expect(body).toContain(`${looks.actual_screenshot}`);
    expect(body).toContain('not found');
    // Not in the map at all: still a note, never a broken <img>.
    const step = caseNamed(runsOf(toHtml([RICH]).html)[0], 'tap_pay').body;
    expect(step).not.toContain('<img');
    expect(step).toContain(RICH.steps_executed[4].screenshot);
  });

  test('an image the map holds that is not a PNG data URI is never embedded', () => {
    const shot = RICH.steps_executed[4].screenshot;
    for (const dataUri of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,"><script>', 42]) {
      const body = caseNamed(runsOf(toHtml([RICH], { images: new Map([[shot, { dataUri }]]) }).html)[0], 'tap_pay').body;
      expect(body).not.toContain('<img');
      expect(body).not.toContain('javascript:');
      expect(body).not.toContain('<script');
    }
  });

  test('a red status with nothing failing: red badge and a failing run status row, never green', () => {
    const { html, failures } = toHtml([NOTHING_RECORDED]);
    const [run] = runsOf(html);
    expect(badgeOf(run)[0]).toBe('st-failed');
    expect(failures).toBeGreaterThan(0);
    const row = caseNamed(run, 'run status');
    expect(row.cls).toBe('st-failed');
    expect(row.body).toContain('no failed step or assertion was recorded');
    // Only the step that did pass is green; nothing at run level is.
    expect(run.slice(0, run.indexOf('<h3>'))).not.toContain('st-passed');
  });

  test('an unknown run status is never green', () => {
    const [run] = runsOf(toHtml([{ ...PASSED, status: 'PASSED' }]).html);
    expect(badgeOf(run)).toEqual(['st-unknown', 'PASSED']);
    expect(caseNamed(run, 'run status').cls).toBe('st-failed');
  });

  test('a passed status over a failing step does not get a green badge', () => {
    const [run] = runsOf(toHtml([{ ...FAILED, status: 'passed' }]).html);
    expect(badgeOf(run)[0]).not.toBe('st-passed');
  });

  test('incomplete with nothing pending: a pending run status row', () => {
    const [run] = runsOf(toHtml([{ ...PASSED, status: 'incomplete' }]).html);
    expect(caseNamed(run, 'run status').cls).toBe('st-pending');
  });

  test('an unrecognised step or assertion status is not green', () => {
    const result = clone(PASSED);
    result.steps_executed[0].status = 'PASSED';
    result.assertion_results = [{ assertion_id: 'odd_one', status: 'ok' }];
    const [run] = runsOf(toHtml([result]).html);
    for (const name of [result.steps_executed[0].step_id, 'odd_one']) {
      expect(caseNamed(run, name).cls).toBe('st-unknown');
      expect(caseNamed(run, name).body).toContain('unrecognised');
    }
  });

  // #464: JUnit rendered an unrecognised assertion as a passing case; both
  // reports now count it skipped, and agree.
  test.each([['passed'], ['failed']])('a %s run with an unrecognised assertion counts the same as junit', (status) => {
    const result = { ...clone(PASSED), status, steps_executed: [], assertion_results: [{ assertion_id: 'odd_one', status: 'bogus' }] };
    const { tests, failures, skipped } = toHtml([result]);
    expect({ tests, failures, skipped }).toEqual({ tests: toJUnit([result]).tests, failures: toJUnit([result]).failures, skipped: toJUnit([result]).skipped });
    expect(skipped).toBe(1);
    expect(failures).toBe(status === 'failed' ? 1 : 0);
  });

  test('tolerates a malformed result as junit does', () => {
    const { html, tests } = toHtml([{ run_id: 'r', scenario_id: null, status: 'failed', steps_executed: 'x', crashes: [null, 1], tags: {} }]);
    expect(tests).toBe(1);
    expect(runsOf(html)[0]).toContain('>r<');
  });
});

describe('toHtml — several runs', () => {
  test('a summary table links each run by its index, never an id from the result', () => {
    const { html, suites } = toHtml([PASSED, FAILED, HOSTILE]);
    expect(suites).toBe(3);
    const summary = html.slice(html.indexOf('<table class="summary">'), html.indexOf('</table>') + 8);
    expect(summary.match(/<a href="#run-\d+">/g)).toEqual(['<a href="#run-0">', '<a href="#run-1">', '<a href="#run-2">']);
    for (const r of [PASSED, FAILED]) expect(summary).toContain(r.run_id);
    expect(summary).toContain('st-passed');
    expect(summary).toContain('st-failed');
    expect(runsOf(html).map((r) => r.match(/^ id="([^"]+)"/)[1])).toEqual(['run-0', 'run-1', 'run-2']);
    expect([...html.matchAll(/ (?:id|href)="([^"]*)"/g)].map((m) => m[1]).every((v) => /^#?run-\d+$/.test(v))).toBe(true);
  });

  test('a single run has no summary table', () => {
    expect(toHtml([PASSED]).html).not.toContain('<table class="summary">');
  });
});

describe('toHtml — escaping (hostile-strings fixture)', () => {
  // The fixture's strings, plus markup no fixture carries. No URL or
  // `javascript:` is planted as text: the assertions below hold the whole
  // document to having none, and the image test above covers both as a src.
  const hostile = clone(HOSTILE);
  hostile.summary = '<script>alert(1)</script>';
  hostile.tags = ['<img src=x onerror=alert(1)>', '" onmouseover="alert(1)'];
  hostile.metadata.environment = '<a href="x">x</a>';
  hostile.executor.engine = "' onload='alert(1)";
  hostile.steps_executed[0].error_message = '<iframe src="x"></iframe>';
  const { html } = toHtml([hostile, hostile]);

  // Every string the result carries, wherever it sits.
  const strings = (value) => {
    if (typeof value === 'string') return [value];
    if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
    return [];
  };

  test('no markup from input: no script, no javascript:, no event handler, no URL', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<(img|iframe)\s/i);
    // The only links are the summary table's own, to a run's index.
    expect(html).not.toMatch(/<a (?!href="#run-\d+">)/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<[^>]*\son[a-z]+=/i);
    expect(html).not.toMatch(/https?:|\/\//);
  });

  test('no raw < or " of any input string reaches the output', () => {
    for (const s of strings(hostile).filter((v) => /[<"]/.test(v))) {
      expect(html).not.toContain(s);
    }
    expect(html).toContain('search_&lt;&amp;&gt;&quot;&#39;');
  });

  test('control characters are stripped', () => {
    // eslint-disable-next-line no-control-regex
    expect(html).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expect(html).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  test('the CSP meta is present', () => {
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`);
  });

  test('every class in the document is one of the fixed ones', () => {
    const classes = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(' ')));
    for (const cls of classes) expect(cls).toMatch(/^[a-z][a-z-]*$/);
    expect([...classes].some((c) => c.includes('script') || c.includes('onerror'))).toBe(false);
  });
});

// A subscenario call (#454): its step row holds the call's inner steps as a
// <details> group, open when the call failed or is pending.
describe('toHtml — subscenario calls (#454)', () => {
  const entry = (step_id, status = 'passed', extra = {}) => ({ step_id, status, screenshot: null, error_message: null, ...extra });
  const withCall = (call, status = 'failed') => ({ ...clone(CALL), status, steps_executed: [call], assertion_results: [] });
  // The <details> groups of a document, outermost first, each to its end.
  const groupsOf = (html) => [...html.matchAll(/<details( open)?>/g)].map((m) => ({ open: Boolean(m[1]), body: html.slice(m.index) }));
  const SHOT = 'screenshots/run_20261205_130000/sign_in.tap_submit.png';

  test('a failed call: an open group of its inner steps, each with its status, error and screenshot', () => {
    const { html } = toHtml([CALL], { images: new Map([[SHOT, { dataUri: PNG_URI }]]) });
    const groups = groupsOf(html);
    expect(groups).toHaveLength(1);
    expect(groups[0].open).toBe(true);
    const group = groups[0].body.slice(0, groups[0].body.indexOf('</details>'));
    expect(casesOf(group).map((c) => [c.cls, c.body.match(/<code>([^<]*)<\/code>/)[1]])).toEqual([
      ['st-passed', 'sign_in.open_login'], ['st-failed', 'sign_in.tap_submit'],
    ]);
    expect(group).toContain('<span class="badge st-failed">failed</span> <code>sign_in.tap_submit</code>');
    expect(group).toContain('Submit not found');
    expect(group).toContain(`<img src="${PNG_URI}" alt="screenshot: ${SHOT}">`);
    // The group sits in the call's row, before the next step's.
    expect(html.indexOf('<code>sign_in</code>')).toBeLessThan(html.indexOf('<details'));
    expect(html.indexOf('</details>')).toBeLessThan(html.indexOf('<code>open_menu</code>'));
  });

  test('an inline sub_steps parent gets no group', () => {
    expect(toHtml([CALL]).html).not.toContain('open_menu_inner');
  });

  test.each([
    ['pending', { ...entry('sign_in', 'passed', { needs_agent: true }), sub_steps_executed: [entry('sign_in.judge')] }, 'incomplete', true],
    ['error', { ...entry('sign_in', 'error'), sub_steps_executed: [entry('sign_in.tap', 'error')] }, 'error', true],
    ['passed', { ...entry('sign_in'), sub_steps_executed: [entry('sign_in.tap')] }, 'passed', false],
    ['skipped by optional', { ...entry('sign_in', 'skipped'), sub_steps_executed: [entry('sign_in.tap', 'failed')] }, 'passed', false],
  ])('call %s: the group is open only when the call failed or is pending', (_label, call, status, open) => {
    const groups = groupsOf(toHtml([withCall(call, status)]).html);
    expect(groups.map((g) => g.open)).toEqual([open]);
  });

  test('a call inside a call: a group inside the group', () => {
    const call = {
      ...entry('sign_in', 'failed'),
      sub_steps_executed: [{ ...entry('sign_in.otp', 'failed'), sub_steps_executed: [entry('sign_in.otp.type_code', 'failed')] }],
    };
    const { html } = toHtml([withCall(call)]);
    expect(groupsOf(html)).toHaveLength(2);
    expect(html.indexOf('<code>sign_in.otp</code>')).toBeLessThan(html.lastIndexOf('<details'));
    expect(html).toContain('<code>sign_in.otp.type_code</code>');
  });

  test('inner ids, errors and statuses are escaped; an unknown inner status is never green', () => {
    const call = {
      ...entry('x', 'failed'),
      sub_steps_executed: [entry('x.<img src=y onerror=alert(1)>', '<b>', { error_message: '<script>alert(1)</script>' })],
    };
    const { html } = toHtml([withCall(call)]);
    expect(html).not.toMatch(/<(img|script|b)[\s>]/i);
    expect(html).toContain('<code>x.&lt;img src=y onerror=alert(1)&gt;</code>');
    expect(html).toContain('<span class="badge st-unknown">unrecognised: &lt;b&gt;</span>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  test('a call inside inline sub_steps: its group sits in the top-level step\'s row, named by the call', () => {
    const login = { ...entry('login', 'failed'), sub_steps_executed: [entry('login.open'), entry('login.tap', 'failed', { screenshot: 'login.png' })] };
    const step = { ...entry('checkout', 'failed'), sub_steps_executed: [entry('pay'), { ...entry('confirm', 'failed'), sub_steps_executed: [login] }] };
    const { html } = toHtml([withCall(step)], { images: new Map([['login.png', { dataUri: PNG_URI }]]) });
    const groups = groupsOf(html);
    expect(groups.map((g) => g.open)).toEqual([true]);
    expect(html).toContain('<details open><summary>login: inner steps (2)</summary>');
    expect(html).toContain('<code>login.tap</code>');
    expect(html).toContain(`<img src="${PNG_URI}" alt="screenshot: login.png">`);
    // The inline entries around the call are not listed.
    expect(html).not.toContain('<code>pay</code>');
    expect(html).not.toContain('<code>confirm</code>');
    expect(html.indexOf('<code>checkout</code>')).toBeLessThan(html.indexOf('<details'));
  });

  test('an inner step is coloured and labelled by its outcome, as a top-level step is (#464)', () => {
    const call = {
      ...entry('x', 'failed'),
      sub_steps_executed: [entry('x.a', 'PASSED'), { step_id: 'x.b' }, entry('x.d', 'passed', { needs_agent: true }), entry('x.c', 'error')],
    };
    const { html } = toHtml([withCall(call)]);
    expect(html).toContain('<span class="badge st-unknown">unrecognised: PASSED</span> <code>x.a</code>');
    expect(html).toContain('<span class="badge st-unknown">unrecognised: undefined</span> <code>x.b</code>');
    expect(html).toContain('<span class="badge st-pending">pending</span> <code>x.d</code>');
    expect(html).toContain('<span class="badge st-failed">error</span> <code>x.c</code>');
    expect(html).not.toContain('<span class="badge st-passed">');
  });

  // The review repro: a failed call c whose call c.d passed and whose step
  // c.e failed. c's group is open; c.d's, inside it, is closed and named.
  test('a passed call inside a failed call: its own group is closed, named like any call not the step', () => {
    const cd = { ...entry('c.d'), sub_steps_executed: [entry('c.d.x')] };
    const call = { ...entry('c', 'failed'), sub_steps_executed: [cd, entry('c.e', 'failed')] };
    const { html } = toHtml([withCall(call)]);
    expect(groupsOf(html).map((g) => g.open)).toEqual([true, false]);
    expect(html).toContain('<details open><summary>inner steps (2)</summary>');
    expect(html).toContain('<details><summary>c.d: inner steps (1)</summary>');
  });

  test('a failed call inside a failed call: both groups open, the inner one named', () => {
    const cd = { ...entry('c.d', 'failed'), sub_steps_executed: [entry('c.d.x', 'failed')] };
    const { html } = toHtml([withCall({ ...entry('c', 'failed'), sub_steps_executed: [entry('c.a'), cd] })]);
    expect(groupsOf(html).map((g) => g.open)).toEqual([true, true]);
    expect(html).toContain('<details open><summary>c.d: inner steps (1)</summary>');
  });

  test('a call inside inline sub_steps that the step did not stop in: a closed group', () => {
    const login = { ...entry('login'), sub_steps_executed: [entry('login.open')] };
    const step = { ...entry('checkout', 'failed'), sub_steps_executed: [login, entry('pay', 'failed')] };
    expect(groupsOf(toHtml([withCall(step)]).html).map((g) => g.open)).toEqual([false]);
  });

  test('the document stays inert: no script, the same CSP', () => {
    const { html } = toHtml([CALL]);
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`);
  });
});
