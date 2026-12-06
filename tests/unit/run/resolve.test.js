'use strict';

// The resolver is tested with the REAL evaluator injected: the point of the
// runner is that it resolves targets exactly as `glight assert` does.
const evaluator = require('../../../src/assertion/evaluator');
const { resolveTarget, TargetNotFoundError } = require('../../../src/run/resolve');
const { homeElements, moreElements, moreLegacyElements, el } = require('../e2e-harness/fixtures');

// The screen the sample-app probe fixtures were captured on. A run always
// passes the screen size, so every resolution here does too.
const SIZE = { width: 1280, height: 2856 };

describe('resolveTarget', () => {
  test('resolves a bottom-nav label on the real Home screen to its center', () => {
    const r = resolveTarget(homeElements(), 'More', evaluator, { screenSize: SIZE });
    expect(r.element.accessibility_label).toMatch(/^More\nTab 3 of 3/);
    expect(r.center).toEqual(r.element.center);
  });

  test('is case-insensitive', () => {
    const r = resolveTarget([el('Sample Shop')], 'sample shop', evaluator, { screenSize: SIZE });
    expect(r.element.text).toBe('Sample Shop');
  });

  test('falls back to the accessibility label when text is absent', () => {
    const r = resolveTarget([el(null, { accessibility_label: 'Categories\nTab 2 of 3', center: [9, 9] })], 'categories', evaluator, { screenSize: SIZE });
    expect(r.center).toEqual([9, 9]);
  });

  test('reports every match, first match wins (header before nav item)', () => {
    const header = el('More', { center: [1, 1] });
    const nav = el(null, { accessibility_label: 'More\nTab 3 of 3', center: [2, 2] });
    const r = resolveTarget([header, nav], 'More', evaluator, { screenSize: SIZE });
    expect(r.element).toBe(header);
    expect(r.matches).toEqual([header, nav]);
  });

  test('a miss throws TargetNotFoundError listing what was perceivable', () => {
    const err = (() => {
      try {
        resolveTarget([el('Sample Shop'), el(null, { accessibility_label: 'Home\nTab 1 of 3' })], 'Checkout', evaluator, { screenSize: SIZE });
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(err).toBeInstanceOf(TargetNotFoundError);
    expect(err.target).toBe('"Checkout"');
    expect(err.message).toBe('no element matches target "Checkout"; on screen: "Sample Shop", "Home\\nTab 1 of 3"');
    expect(err.seen).toEqual(['Sample Shop', 'Home\nTab 1 of 3']);
    expect(err.message).toContain('Checkout');
    expect(err.message).toContain('Sample Shop');
  });

  test('caps the listed strings at 20 and de-duplicates them', () => {
    const many = Array.from({ length: 30 }, (_, i) => el(`item ${i}`)).concat([el('item 0')]);
    const err = (() => {
      try { resolveTarget(many, 'nope', evaluator, { screenSize: SIZE }); } catch (e) { return e; }
      return null;
    })();
    expect(err.seen).toHaveLength(20);
    expect(new Set(err.seen).size).toBe(20);
  });

  test('#251: "Search products" is not findable on the default engine, but is on the legacy robot', () => {
    expect(() => resolveTarget(moreElements(), 'Search products', evaluator, { screenSize: SIZE })).toThrow(TargetNotFoundError);
    expect(resolveTarget(moreLegacyElements(), 'Search products', evaluator, { screenSize: SIZE }).element).toBeTruthy();
  });

  test('an empty target is rejected instead of matching everything', () => {
    expect(() => resolveTarget([el('a')], '', evaluator, { screenSize: SIZE })).toThrow(/target/);
  });

  test('uses the injected onScreenMatches and offScreenNote, not private copies', () => {
    const calls = [];
    const fake = {
      onScreenMatches: (els, size, opts) => {
        calls.push([size, opts]);
        return opts ? { shown: els.filter((e) => e.text === 'b'), offScreen: [] } : { shown: els, offScreen: [] };
      },
      offScreenNote: () => '',
    };
    const r = resolveTarget([el('a'), el('b')], 'anything', fake, { screenSize: SIZE });
    expect(r.element.text).toBe('b');
    expect(calls[0]).toEqual([SIZE, { target: 'anything', pattern: undefined }]);
    const noted = { onScreenMatches: () => ({ shown: [], offScreen: [el('x'), el('y')] }), offScreenNote: (n) => ` [note ${n}]` };
    expect(() => resolveTarget([el('a')], 'a', noted, { screenSize: SIZE })).toThrow('no element matches target "a" [note 2]; on screen: <nothing perceivable>');
  });

  test('an evaluator without onScreenMatches is a programming error', () => {
    expect(() => resolveTarget([el('a')], 'a', { matches: () => true }, { screenSize: SIZE })).toThrow(/onScreenMatches/);
  });

  describe('target_pattern', () => {
    test('resolves a label by regex when there is no target', () => {
      const r = resolveTarget([el('Home'), el('12 points', { center: [9, 9] })], undefined, evaluator, { screenSize: SIZE, pattern: '\\d+ points' });
      expect(r.center).toEqual([9, 9]);
    });

    test('a target narrows first, the pattern filters the matches', () => {
      const els = [el('Tab 1', { center: [1, 1] }), el('Tab 22', { center: [2, 2] })];
      const r = resolveTarget(els, 'Tab', evaluator, { screenSize: SIZE, pattern: '\\d{2}$' });
      expect(r.center).toEqual([2, 2]);
      expect(r.matches).toHaveLength(1);
    });

    test('the label fallback is matched too', () => {
      const r = resolveTarget([el(null, { accessibility_label: '7 points', center: [3, 3] })], undefined, evaluator, { screenSize: SIZE, pattern: '^\\d+ points$' });
      expect(r.center).toEqual([3, 3]);
    });

    test('a miss is a TargetNotFoundError naming the pattern', () => {
      const err = (() => { try { resolveTarget([el('Home')], undefined, evaluator, { screenSize: SIZE, pattern: '^zzz' }); } catch (e) { return e; } return null; })();
      expect(err).toBeInstanceOf(TargetNotFoundError);
      expect(err.message).toBe('no element matches target pattern /^zzz/; on screen: "Home"');
    });

    test('neither target nor pattern is rejected', () => {
      expect(() => resolveTarget([el('a')], undefined, evaluator, { screenSize: SIZE })).toThrow(/target/);
    });
  });
  // #421: the default engine lists off-screen copies (a search screen's
  // results parked right of the screen, listed first). A run taps only what
  // element_visible would call visible: bounds intersecting the screen.
  describe('screenSize: only on-screen elements are candidates', () => {
    const screenSize = { width: 1280, height: 2856 };
    const off = el('Notes', { bounds: [1328, 561, 2513, 621], center: [1920, 591] });
    const on = el('Notes', { bounds: [40, 561, 1240, 621], center: [640, 591] });

    test('an off-screen first match is skipped', () => {
      const r = resolveTarget([off, on], 'Notes', evaluator, { screenSize });
      expect(r.element).toBe(on);
      expect(r.center).toEqual([640, 591]);
      expect(r.matches).toEqual([on]);
    });

    test('only off-screen matches is a miss that says how many were ignored', () => {
      const other = el('Home', { bounds: [0, 0, 100, 100] });
      const hidden = el('Hidden', { bounds: [1400, 0, 1500, 100] });
      const err = (() => { try { resolveTarget([off, hidden, other], 'Notes', evaluator, { screenSize }); } catch (e) { return e; } return null; })();
      expect(err).toBeInstanceOf(TargetNotFoundError);
      expect(err.message).toBe('no element matches target "Notes" (1 off-screen match ignored); on screen: "Home"');
      expect(err.seen).toEqual(['Home']);
    });

    test('a partly clipped element is a candidate', () => {
      const clipped = el('Notes', { bounds: [1200, 561, 2400, 621], center: [1240, 591] });
      expect(resolveTarget([clipped], 'Notes', evaluator, { screenSize }).element).toBe(clipped);
    });

    test('a missing screenSize is a programming error, not a miss', () => {
      expect(() => resolveTarget([off, on], 'Notes', evaluator)).toThrow(/screenSize/);
      expect(() => resolveTarget([off, on], 'Notes', evaluator, { screenSize: null })).toThrow(/screenSize/);
    });
  });
});
