'use strict';

const fs = require('fs');
const path = require('path');

const {
  MECHANICAL_TYPES,
  SCREEN_SIZE_TYPES,
  PREVIOUS_SCREEN_TYPES,
  evaluate,
  onScreenMatches,
  offScreenNote,
} = require('../../../src/assertion/evaluator');
const { normalize, parseElements } = require('../../../src/device/element-model');

// Agnostic element fixtures (shape produced by ElementModel.normalize).
function el(text, extra = {}) {
  return {
    text,
    accessibility_label: null,
    bounds: [0, 0, 10, 10],
    center: [5, 5],
    type: null,
    ...extra,
  };
}

describe('MECHANICAL_TYPES', () => {
  test('is the Tier-1 set from the executor SKILL', () => {
    expect(MECHANICAL_TYPES.has('element_exists')).toBe(true);
    expect(MECHANICAL_TYPES.has('element_not_exists')).toBe(true);
    expect(MECHANICAL_TYPES.has('element_visible')).toBe(true);
    expect(MECHANICAL_TYPES.has('element_text')).toBe(true);
    expect(MECHANICAL_TYPES.has('text_contains')).toBe(true);
    expect(MECHANICAL_TYPES.has('text_not_empty')).toBe(true);
    expect(MECHANICAL_TYPES.has('element_hint')).toBe(true);
    expect(MECHANICAL_TYPES.has('pattern_match')).toBe(true);
    expect(MECHANICAL_TYPES.has('element_count')).toBe(true);
    expect(MECHANICAL_TYPES.has('list_item_count')).toBe(true);
    expect(MECHANICAL_TYPES.has('list_is_empty')).toBe(true);
    expect(MECHANICAL_TYPES.has('content_description')).toBe(true);
    expect(MECHANICAL_TYPES.has('has_accessibility_label')).toBe(true);
    expect(MECHANICAL_TYPES.has('value_matches_variable')).toBe(true);
    expect(MECHANICAL_TYPES.has('text_changed')).toBe(true);
    // Promoted from the agent by R5a (#276).
    expect(MECHANICAL_TYPES.has('element_fully_visible')).toBe(true);
    expect(MECHANICAL_TYPES.has('screen_title')).toBe(true);
    expect(MECHANICAL_TYPES.has('permission_dialog_shown')).toBe(true);
    // Tier 2 must NOT be mechanical.
    expect(MECHANICAL_TYPES.has('screenshot_match')).toBe(false);
    expect(MECHANICAL_TYPES.has('alert_present')).toBe(false);
    expect(MECHANICAL_TYPES.has('alert_text')).toBe(false);
    expect(MECHANICAL_TYPES.has('color_style')).toBe(false);
  });

  test('PREVIOUS_SCREEN_TYPES are the mechanical types that compare against the screen before', () => {
    expect([...PREVIOUS_SCREEN_TYPES]).toEqual(['text_changed']);
    for (const t of PREVIOUS_SCREEN_TYPES) expect(MECHANICAL_TYPES.has(t)).toBe(true);
  });

  test('SCREEN_SIZE_TYPES are the mechanical types that need the screen size', () => {
    expect([...SCREEN_SIZE_TYPES].sort()).toEqual(['element_fully_visible', 'element_visible', 'screen_title']);
    for (const t of SCREEN_SIZE_TYPES) expect(MECHANICAL_TYPES.has(t)).toBe(true);
  });
});

describe('evaluate — mechanical types', () => {
  test('element_exists passes when a matching element is present', () => {
    const r = evaluate(
      { type: 'element_exists', target: 'Login' },
      { elements: [el('Login'), el('Cancel')] }
    );
    expect(r.type).toBe('element_exists');
    expect(r.mechanical).toBe(true);
    expect(r.needs_agent).toBe(false);
    expect(r.pass).toBe(true);
  });

  test('element_exists fails when no element matches', () => {
    const r = evaluate(
      { type: 'element_exists', target: 'Login' },
      { elements: [el('Cancel')] }
    );
    expect(r.pass).toBe(false);
    expect(r.mechanical).toBe(true);
  });

  test('element_not_exists passes when absent, fails when present', () => {
    expect(
      evaluate({ type: 'element_not_exists', target: 'Login' }, { elements: [el('Cancel')] }).pass
    ).toBe(true);
    expect(
      evaluate({ type: 'element_not_exists', target: 'Login' }, { elements: [el('Login')] }).pass
    ).toBe(false);
  });

  test('element_visible honors expected flag', () => {
    const screenSize = { width: 100, height: 100 };
    expect(
      evaluate(
        { type: 'element_visible', target: 'Login', expected: 'false' },
        { elements: [el('Cancel')], screenSize }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'element_visible', target: 'Login' },
        { elements: [el('Login')], screenSize }
      ).pass
    ).toBe(true);
  });

  test('element_text exact match pass/fail (element located by accessibility label)', () => {
    expect(
      evaluate(
        { type: 'element_text', target: 'greeting', expected: 'Hello' },
        { elements: [el('Hello', { accessibility_label: 'greeting' })] }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'element_text', target: 'greeting', expected: 'Hello' },
        { elements: [el('Hello World', { accessibility_label: 'greeting' })] }
      ).pass
    ).toBe(false);
  });

  test('text_contains substring pass/fail', () => {
    expect(
      evaluate(
        { type: 'text_contains', expected: 'ello' },
        { elements: [el('Hello World')] }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'text_contains', expected: 'zzz' },
        { elements: [el('Hello World')] }
      ).pass
    ).toBe(false);
  });

  test('text_contains reads accessibility_label when text is null (agnostic apps)', () => {
    // Agnostic UIs (Flutter/RN/etc.) commonly expose visible content through
    // Semantics labels with no text node; content assertions must see it.
    const cartItem = el(null, { accessibility_label: 'Wireless Earbuds\nQty 1\n$59.99' });
    expect(
      evaluate(
        { type: 'text_contains', target: 'Wireless Earbuds', expected: 'Qty 1' },
        { elements: [cartItem] }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'text_contains', target: 'Wireless Earbuds', expected: 'Qty 9' },
        { elements: [cartItem] }
      ).pass
    ).toBe(false);
  });

  test('text_not_empty', () => {
    expect(
      evaluate({ type: 'text_not_empty', target: 'Hello' }, { elements: [el('Hello')] }).pass
    ).toBe(true);
    // An element whose only content is its accessibility label counts as
    // non-empty in agnostic mode (the label is the displayed content).
    expect(
      evaluate({ type: 'text_not_empty', target: 'X' }, { elements: [el('', { accessibility_label: 'X' })] }).pass
    ).toBe(true);
  });

  test('pattern_match against element text', () => {
    expect(
      evaluate(
        { type: 'pattern_match', pattern: '^\\d{3}-\\d{4}$' },
        { elements: [el('123-4567')] }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'pattern_match', pattern: '^\\d{3}-\\d{4}$' },
        { elements: [el('nope')] }
      ).pass
    ).toBe(false);
  });

  test('element_count with operator', () => {
    expect(
      evaluate(
        { type: 'element_count', target: 'Item', operator: '>=', count: 2 },
        { elements: [el('Item A'), el('Item B'), el('Other')] }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'element_count', target: 'Item', operator: '==', count: 5 },
        { elements: [el('Item A')] }
      ).pass
    ).toBe(false);
  });

  test('list_is_empty', () => {
    expect(
      evaluate({ type: 'list_is_empty', target: 'Row' }, { elements: [el('Header')] }).pass
    ).toBe(true);
    expect(
      evaluate({ type: 'list_is_empty', target: 'Row' }, { elements: [el('Row 1')] }).pass
    ).toBe(false);
  });

  test('has_accessibility_label', () => {
    expect(
      evaluate(
        { type: 'has_accessibility_label', target: 'icon' },
        { elements: [el('icon', { accessibility_label: 'Settings' })] }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'has_accessibility_label', target: 'icon' },
        { elements: [el('icon', { accessibility_label: null })] }
      ).pass
    ).toBe(false);
  });

  test('value_matches_variable compares captured variable to element text', () => {
    expect(
      evaluate(
        { type: 'value_matches_variable', target: 'order', variable_name: 'order_id' },
        { elements: [el('ORD-99', { accessibility_label: 'order' })], variables: { order_id: 'ORD-99' } }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'value_matches_variable', target: 'order', variable_name: 'order_id' },
        { elements: [el('ORD-00', { accessibility_label: 'order' })], variables: { order_id: 'ORD-99' } }
      ).pass
    ).toBe(false);
  });

  test('text_changed compares against previous snapshot', () => {
    expect(
      evaluate(
        { type: 'text_changed', target: 'counter' },
        { elements: [el('2', { accessibility_label: 'counter' })], previous: [el('1', { accessibility_label: 'counter' })] }
      ).pass
    ).toBe(true);
    expect(
      evaluate(
        { type: 'text_changed', target: 'counter' },
        { elements: [el('1', { accessibility_label: 'counter' })], previous: [el('1', { accessibility_label: 'counter' })] }
      ).pass
    ).toBe(false);
  });
});

describe('evaluate — non-mechanical (needs agent)', () => {
  test('screenshot_match returns needs_agent with null pass', () => {
    const r = evaluate({ type: 'screenshot_match' }, { elements: [] });
    expect(r.mechanical).toBe(false);
    expect(r.needs_agent).toBe(true);
    expect(r.pass).toBeNull();
    expect(r.message).toMatch(/agent/i);
  });

  test('alert_present and alert_text still need the agent', () => {
    for (const type of ['alert_present', 'alert_text']) {
      const r = evaluate({ type, target: 'x' }, { elements: [el('x')] });
      expect(r.needs_agent).toBe(true);
      expect(r.pass).toBeNull();
    }
  });

  test('an unknown/visual type is treated as needs_agent rather than crashing', () => {
    const r = evaluate({ type: 'color_style', target: 'x' }, { elements: [el('x')] });
    expect(r.needs_agent).toBe(true);
    expect(r.mechanical).toBe(false);
  });
});

// `glight run`'s resolver (src/run/resolve.js; the E2E harness's copy was
// retired in replay R7, #283) resolves tap targets through the CLI's OWN
// matcher rather than a copy of it, so a change to how `assert` matches is a
// change to how a run taps. Pin the export.
describe('matcher exports (consumed by the glight run resolver, #94)', () => {
  const evaluator = require('../../../src/assertion/evaluator');

  test('matches and findFirst are exported functions', () => {
    expect(typeof evaluator.matches).toBe('function');
    expect(typeof evaluator.findFirst).toBe('function');
  });

  test('matches is a case-insensitive substring over text', () => {
    expect(evaluator.matches(el('Sample Shop'), 'sample shop')).toBe(true);
    expect(evaluator.matches(el('Sample Shop'), 'SHOP')).toBe(true);
    expect(evaluator.matches(el('Sample Shop'), 'Cart')).toBe(false);
  });

  test('matches falls back to the accessibility label when text is absent', () => {
    const nav = el(null, { accessibility_label: 'More\nTab 3 of 3' });
    expect(evaluator.matches(nav, 'more')).toBe(true);
    expect(evaluator.matches(nav, 'tab 3')).toBe(true);
  });

  test('findFirst returns the first match in list order, or null', () => {
    const header = el('More');
    const nav = el(null, { accessibility_label: 'More\nTab 3 of 3' });
    expect(evaluator.findFirst([header, nav], 'more')).toBe(header);
    expect(evaluator.findFirst([nav, header], 'more')).toBe(nav);
    expect(evaluator.findFirst([header, nav], 'Settings')).toBeNull();
  });
});

// R5a (#276): three types decided over the element list (+ the screen size).
const FIXTURES = path.join(__dirname, '..', '..', 'fixtures', 'device');
function engineElements(name) {
  return normalize(parseElements(fs.readFileSync(path.join(FIXTURES, 'mobile-mcp-1.0.13', name), 'utf8')));
}
function probeElements(name) {
  return normalize(JSON.parse(fs.readFileSync(path.join(FIXTURES, 'sample-app-probe', name), 'utf8')));
}
// android-default.screen.txt / ios-sim.screen.txt
const ANDROID_SCREEN = { width: 1280, height: 2856 };
const IOS_SCREEN = { width: 393, height: 852 };
const at = (text, bounds, extra = {}) => el(text, { bounds, ...extra });

describe('evaluate — element_fully_visible', () => {
  const screenSize = { width: 1000, height: 2000 };
  const ev = (elements, ss = screenSize) => evaluate({ type: 'element_fully_visible', target: 'Buy' }, { elements, screenSize: ss });

  test('passes when the element lies inside the screen', () => {
    const r = ev([at('Buy', [100, 100, 900, 200])]);
    expect(r.mechanical).toBe(true);
    expect(r.pass).toBe(true);
  });

  test('passes when the element touches the screen edges exactly', () => {
    expect(ev([at('Buy', [0, 0, 1000, 2000])]).pass).toBe(true);
  });

  test('fails when clipped by the right edge, naming bounds and screen size', () => {
    const r = ev([at('Buy', [800, 100, 1100, 200])]);
    expect(r.mechanical).toBe(true);
    expect(r.pass).toBe(false);
    expect(r.message).toContain('800,100,1100,200');
    expect(r.message).toContain('1000x2000');
  });

  test('fails when clipped by the bottom edge', () => {
    expect(ev([at('Buy', [100, 1900, 900, 2100])]).pass).toBe(false);
  });

  test('fails on negative coordinates (clipped by the top or left edge)', () => {
    expect(ev([at('Buy', [100, -40, 900, 60])]).pass).toBe(false);
    expect(ev([at('Buy', [-10, 100, 900, 200])]).pass).toBe(false);
  });

  // #421: the engine can list an off-screen copy before the visible one.
  test('checks the first on-screen match: an off-screen copy listed first is skipped', () => {
    const r = ev([at('Buy', [1100, 100, 1900, 200]), at('Buy', [100, 100, 900, 200])]);
    expect(r.pass).toBe(true);
    expect(r.message).toContain('100,100,900,200');
  });

  test('fails when every match is off-screen, without calling it clipped', () => {
    const r = ev([at('Buy', [1100, 100, 1900, 200]), at('Buy', [100, 2100, 900, 2200])]);
    expect(r.pass).toBe(false);
    expect(r.message).toBe("No element matching 'Buy' on the 1000x2000 screen (2 off-screen matches ignored).");
  });

  test('a partly clipped first on-screen match still fails, counting only the off-screen copies as ignored', () => {
    const r = ev([at('Buy', [1100, 100, 1900, 200]), at('Buy', [800, 100, 1100, 200])]);
    expect(r.pass).toBe(false);
    expect(r.message).toBe("Element 'Buy' at [800,100,1100,200] is clipped by the edges of the 1000x2000 screen (1 off-screen match ignored).");
  });

  test('a clipped match with no off-screen copies carries no note', () => {
    expect(ev([at('Buy', [800, 100, 1100, 200])]).message).toBe("Element 'Buy' at [800,100,1100,200] is clipped by the edges of the 1000x2000 screen.");
  });

  test('fails when no element matches the target', () => {
    const r = ev([at('Cancel', [0, 0, 10, 10])]);
    expect(r.pass).toBe(false);
    expect(r.message).toMatch(/No element matching 'Buy'/);
  });

  test('fails mechanically when the screen size is unknown', () => {
    const r = ev([at('Buy', [100, 100, 900, 200])], null);
    expect(r.mechanical).toBe(true);
    expect(r.needs_agent).toBe(false);
    expect(r.pass).toBe(false);
    expect(r.message).toMatch(/screen size/i);
  });

  test('real sample-app Home screen: a visible category passes, an offstage page fails', () => {
    const elements = probeElements('home.mobilecli.raw.json');
    const visible = evaluate({ type: 'element_fully_visible', target: 'Electronics' }, { elements, screenSize: ANDROID_SCREEN });
    expect(visible.pass).toBe(true);
    // The probe's banner carousel page at [1260,324,1680,804] runs off the right edge.
    const offstage = elements.find((e) => e.bounds[0] === 1260 && e.bounds[2] === 1680);
    const clipped = evaluate(
      { type: 'element_fully_visible', target: 'Offstage page' },
      { elements: [{ ...offstage, accessibility_label: 'Offstage page' }], screenSize: ANDROID_SCREEN }
    );
    expect(clipped.pass).toBe(false);
  });
});

describe('evaluate — screen_title', () => {
  const screenSize = { width: 1000, height: 2000 };
  const ev = (expected, elements, ss = screenSize) => evaluate({ type: 'screen_title', expected }, { elements, screenSize: ss });

  test('passes when an element in the top quarter carries exactly the text', () => {
    const r = ev('Settings', [at('Settings', [40, 100, 400, 180])]);
    expect(r.mechanical).toBe(true);
    expect(r.pass).toBe(true);
  });

  test('fails when the same text sits lower on screen, saying where it was found', () => {
    const r = ev('Settings', [at('Settings', [40, 1500, 400, 1580])]);
    expect(r.pass).toBe(false);
    expect(r.message).toContain('1500');
  });

  test('the top edge must be above a quarter of the screen height', () => {
    expect(ev('Settings', [at('Settings', [0, 499, 10, 560])]).pass).toBe(true);
    expect(ev('Settings', [at('Settings', [0, 500, 10, 560])]).pass).toBe(false);
  });

  test('matches trimmed and case-insensitively, but not as a substring', () => {
    expect(ev('  settings ', [at('SETTINGS', [0, 10, 10, 20])]).pass).toBe(true);
    expect(ev('Settings', [at('Account Settings', [0, 10, 10, 20])]).pass).toBe(false);
  });

  test('matches an element that carries only an accessibility label', () => {
    expect(ev('Cart', [at(null, [0, 10, 10, 20], { accessibility_label: 'Cart' })]).pass).toBe(true);
  });

  test('fails naming the absence when nothing carries the text', () => {
    const r = ev('Settings', [at('Home', [0, 10, 10, 20])]);
    expect(r.pass).toBe(false);
    expect(r.message).toMatch(/no element/i);
  });

  test('fails mechanically when the screen size is unknown', () => {
    const r = ev('Settings', [at('Settings', [0, 10, 10, 20])], null);
    expect(r.mechanical).toBe(true);
    expect(r.pass).toBe(false);
    expect(r.message).toMatch(/screen size/i);
  });

  test('real engine output: the iOS Settings title (label-only) and the sample-app header pass', () => {
    expect(evaluate({ type: 'screen_title', expected: 'Settings' },
      { elements: engineElements('ios-sim.elements.txt'), screenSize: IOS_SCREEN }).pass).toBe(true);
    const home = probeElements('home.mobilecli.raw.json');
    expect(evaluate({ type: 'screen_title', expected: 'Sample Shop' }, { elements: home, screenSize: ANDROID_SCREEN }).pass).toBe(true);
    // Exact match only: a fragment of the title is not the title.
    expect(evaluate({ type: 'screen_title', expected: 'Sample' }, { elements: home, screenSize: ANDROID_SCREEN }).pass).toBe(false);
  });
});

describe('evaluate — permission_dialog_shown', () => {
  const ev = (elements, permission_name) => evaluate({ type: 'permission_dialog_shown', permission_name }, { elements });
  const dialog = (allow, deny, body = 'Allow Sample Shop to access your camera?') => [at(body, [0, 0, 1, 1]), at(allow, [0, 0, 1, 1]), at(deny, [0, 0, 1, 1])];

  test('passes when an allow and a deny button are both present', () => {
    const r = ev(dialog('While using the app', 'Deny'));
    expect(r.mechanical).toBe(true);
    expect(r.pass).toBe(true);
  });

  test('fails when only an allow button is present', () => {
    const r = ev([at('Allow', [0, 0, 1, 1])]);
    expect(r.pass).toBe(false);
    expect(r.message).toMatch(/deny/i);
  });

  test('matches the curly-apostrophe deny label', () => {
    expect(ev(dialog('Allow', 'Don’t Allow')).pass).toBe(true);
  });

  test('a button carrying only an accessibility label counts', () => {
    expect(ev([at(null, [0, 0, 1, 1], { accessibility_label: 'Allow Once' }), at("Don't Allow", [0, 0, 1, 1])]).pass).toBe(true);
  });

  test('with permission_name, some element must name the permission', () => {
    expect(ev(dialog('Allow', 'Deny'), 'Camera').pass).toBe(true);
    const r = ev(dialog('Allow', 'Deny'), 'location');
    expect(r.pass).toBe(false);
    expect(r.message).toContain('location');
  });

  test('needs no screen size', () => {
    expect(SCREEN_SIZE_TYPES.has('permission_dialog_shown')).toBe(false);
  });
});

// #421: the default engine keeps off-screen elements in the list (Notesnook's
// closed editor sits at [1328,561,2513,621] on a 1280x2856 screen), so
// "visible" means the bounds intersect the screen rect.
// The on-screen rule's edges, through the one helper that applies it.
describe('onScreenMatches: what counts as on screen', () => {
  const screen = { width: 1000, height: 2000 };
  const onScreen = (e) => onScreenMatches([e], screen).shown.length === 1;
  test.each([
    [[100, 100, 900, 200], true],
    [[900, 100, 1100, 200], true], // clipped by the right edge
    [[-50, -50, 10, 10], true], // clipped by the top-left corner
    [[1000, 100, 1100, 200], false], // starts exactly at the right edge
    [[-100, 100, 0, 200], false], // ends exactly at the left edge
    [[100, 2000, 200, 2100], false], // starts exactly at the bottom edge
    [[100, -100, 200, 0], false], // ends exactly at the top edge
    [[1328, 561, 2513, 621], false],
  ])('%j -> %s', (bounds, expected) => {
    expect(onScreen(el('x', { bounds }))).toBe(expected);
  });

  test('an element with non-finite or missing bounds counts as on screen (cannot prove off-screen)', () => {
    expect(onScreen(el('x', { bounds: [NaN, 0, 10, 10] }))).toBe(true);
    expect(onScreen(el('x', { bounds: null }))).toBe(true);
  });
});

describe('evaluate — element_visible (on screen, #421)', () => {
  const ev = (elements, extra = {}, screenSize = ANDROID_SCREEN) =>
    evaluate({ type: 'element_visible', target: 'Start writing your note', ...extra }, { elements, screenSize });
  const NOTE = 'Start writing your note';

  test('is a screen-size type', () => {
    expect(SCREEN_SIZE_TYPES.has('element_visible')).toBe(true);
  });

  test('fails for an element listed off-screen to the right (Notesnook closed editor), saying it was ignored', () => {
    const r = ev([at(NOTE, [1328, 561, 2513, 621])]);
    expect(r.mechanical).toBe(true);
    expect(r.pass).toBe(false);
    expect(r.message).toContain('1 off-screen match ignored');
  });

  test('passes for a partly clipped element', () => {
    expect(ev([at(NOTE, [1200, 561, 2513, 621])]).pass).toBe(true);
  });

  test('expected=false passes when the only match is off-screen', () => {
    expect(ev([at(NOTE, [1328, 561, 2513, 621])], { expected: 'false' }).pass).toBe(true);
  });

  test('passes when an off-screen copy is listed before an on-screen one', () => {
    expect(ev([at(NOTE, [1328, 561, 2513, 621]), at(NOTE, [40, 561, 1240, 621])]).pass).toBe(true);
  });

  test('an element with non-finite bounds counts as visible', () => {
    expect(ev([at(NOTE, [NaN, NaN, NaN, NaN])]).pass).toBe(true);
  });

  test('fails mechanically when the screen size is unknown', () => {
    const r = ev([at(NOTE, [40, 561, 1240, 621])], {}, null);
    expect(r.mechanical).toBe(true);
    expect(r.pass).toBe(false);
    expect(r.message).toMatch(/No screen size/);
  });

  test('element_exists is unchanged: an off-screen-only element still exists', () => {
    expect(evaluate({ type: 'element_exists', target: NOTE }, { elements: [at(NOTE, [1328, 561, 2513, 621])] }).pass).toBe(true);
  });
});

// The one place on-screen matches and the ignored count are computed; the
// element_visible assertion, the run condition and run target resolution all
// call it (#421).
describe('onScreenMatches', () => {
  test('is the only on-screen export: onScreen itself stays private', () => {
    expect(require('../../../src/assertion/evaluator').onScreen).toBeUndefined();
  });

  const screen = { width: 1000, height: 2000 };
  const off = el('Notes', { bounds: [1100, 0, 1200, 10] });
  const on = el('Notes 12', { bounds: [0, 0, 10, 10] });
  const other = el('Home', { bounds: [0, 0, 10, 10] });

  test('splits the target matches into on-screen ones and off-screen ones', () => {
    expect(onScreenMatches([off, other, on], screen, { target: 'notes' })).toEqual({ shown: [on], offScreen: [off] });
  });

  test('a pattern filters the target matches by text', () => {
    const on2 = el('Notes', { bounds: [0, 0, 10, 10] });
    expect(onScreenMatches([off, on, on2], screen, { target: 'Notes', pattern: '\\d+$' })).toEqual({ shown: [on], offScreen: [] });
  });

  test('with no target or pattern every element is a match', () => {
    expect(onScreenMatches([off, other], screen)).toEqual({ shown: [other], offScreen: [off] });
  });
});

describe('offScreenNote', () => {
  test.each([[0, ''], [1, ' (1 off-screen match ignored)'], [3, ' (3 off-screen matches ignored)']])('%s -> %j', (n, note) => {
    expect(offScreenNote(n)).toBe(note);
  });
});
