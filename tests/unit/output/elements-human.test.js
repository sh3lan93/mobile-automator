'use strict';

// renderElementsHuman: `glight elements --human` (#425). The element list reads
// one element per line instead of collapsing to a count. Only handleElements'
// success envelope reaches it (src/cli.js attaches it there); a failure takes
// the generic render.

const { ok } = require('../../../src/output/envelope');
const { renderElementsHuman } = require('../../../src/output/elements-human');

function el(over = {}) {
  return {
    text: null,
    accessibility_label: null,
    bounds: [40, 120, 360, 168],
    center: [200, 144],
    type: 'android.widget.TextView',
    ...over,
  };
}

test('text and label: both shown, with type, bounds and center', () => {
  const out = renderElementsHuman(
    ok([el({ text: 'Go', accessibility_label: 'Submit form', type: 'android.widget.Button', bounds: [40, 300, 680, 360], center: [360, 330] })])
  );
  expect(out).toBe(
    ['ok: 1 element(s)', '  1. android.widget.Button "Go" label="Submit form" bounds=[40,300,680,360] center=360,330'].join('\n')
  );
});

test('text only: the label piece is omitted', () => {
  expect(renderElementsHuman(ok([el({ text: 'Sign in' })]))).toBe(
    ['ok: 1 element(s)', '  1. android.widget.TextView "Sign in" bounds=[40,120,360,168] center=200,144'].join('\n')
  );
});

test('label only: the text piece is omitted', () => {
  expect(renderElementsHuman(ok([el({ accessibility_label: 'Email', type: 'android.widget.EditText' })]))).toBe(
    ['ok: 1 element(s)', '  1. android.widget.EditText label="Email" bounds=[40,120,360,168] center=200,144'].join('\n')
  );
});

test('neither text nor label, and a null type: type prints as -', () => {
  expect(renderElementsHuman(ok([el({ type: null })]))).toBe(
    ['ok: 1 element(s)', '  1. - bounds=[40,120,360,168] center=200,144'].join('\n')
  );
});

test('several elements are numbered in order', () => {
  const out = renderElementsHuman(ok([el({ text: 'A' }), el({ text: 'B' })]));
  expect(out.split('\n')).toEqual([
    'ok: 2 element(s)',
    '  1. android.widget.TextView "A" bounds=[40,120,360,168] center=200,144',
    '  2. android.widget.TextView "B" bounds=[40,120,360,168] center=200,144',
  ]);
});

test('an empty list prints only the header', () => {
  expect(renderElementsHuman(ok([]))).toBe('ok: 0 element(s)');
});

test('a newline or quote inside text is escaped, so each element stays on one line', () => {
  const out = renderElementsHuman(ok([el({ text: 'Home\nTab 1 of 3', accessibility_label: 'say "hi"' })]));
  const lines = out.split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[1]).toBe(
    '  1. android.widget.TextView "Home\\nTab 1 of 3" label="say \\"hi\\"" bounds=[40,120,360,168] center=200,144'
  );
});

test('a newline inside the type is escaped too, so the element stays on one line', () => {
  const out = renderElementsHuman(ok([el({ type: 'Odd\nType' })]));
  const lines = out.split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[1]).toMatch(/^ {2}1\. Odd\\x0AType /);
});

test('a C1 control (U+009B CSI) in a label is neutralised (#349)', () => {
  const out = renderElementsHuman(ok([el({ accessibility_label: 'x\u009b2Jy' })]));
  expect(out).not.toContain('\u009b');
  expect(out).toContain('label="x\\u009B2Jy"');
});

test('a hint is kept as a trailing line', () => {
  expect(renderElementsHuman(ok([], 'Scroll to reveal more.'))).toBe(
    ['ok: 0 element(s)', 'hint: Scroll to reveal more.'].join('\n')
  );
});
