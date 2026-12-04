'use strict';

// Target resolution for `mauto run`. It began as the real-device E2E
// harness's resolver; the harness copy was retired in replay R7 (#283), and
// the harness now runs every scenario through `mauto run`, so this is the one
// resolver.
//
// A scenario target is an on-screen string ("More", "Sample Shop"), never an
// OS element id: that is a locked invariant of agnostic mode, and the old
// harness broke it. The string is resolved with the CLI's OWN matcher —
// `findFirst`/`matches` from src/assertion/evaluator.js, INJECTED by the
// caller — so a run and `mauto assert` cannot disagree about what a target
// means. There is deliberately no fallback matcher in this file.
//
// The same goes for what counts as on screen (#421): the default engine keeps
// off-screen elements in the list (a search screen's results parked right of
// the screen, listed before the visible copy), so given a `screenSize` the
// candidates are only the elements the INJECTED `onScreen` keeps — the rule
// `element_visible` uses. The screen size is required: a resolver that could
// run without it would silently tap off-screen copies again.

// How many perceivable strings a miss lists. Enough to see what screen the
// device is on; not a full dump.
const MAX_SEEN = 20;

class TargetNotFoundError extends Error {
  // `described` is what was looked for, already rendered by describeTarget;
  // `ignored` how many matches were dropped as off-screen.
  constructor(described, seen, ignored = 0) {
    const listed = seen.length ? seen.map((s) => JSON.stringify(s)).join(', ') : '<nothing perceivable>';
    const note = ignored > 0 ? ` (${ignored} off-screen match${ignored === 1 ? '' : 'es'} ignored)` : '';
    super(`no element matches target ${described}${note}; on screen: ${listed}`);
    this.name = 'TargetNotFoundError';
    this.target = described;
    this.seen = seen;
    this.ignored = ignored;
  }
}

// The distinct non-blank text / accessibility-label strings on screen, in
// list order, capped at MAX_SEEN.
function perceivable(elements) {
  const seen = [];
  for (const e of elements) {
    for (const s of [e && e.text, e && e.accessibility_label]) {
      if (typeof s !== 'string' || s.trim() === '' || seen.includes(s)) continue;
      seen.push(s);
      if (seen.length === MAX_SEEN) return seen;
    }
  }
  return seen;
}

function centerOf(element) {
  if (Array.isArray(element.center)) return element.center;
  const [x1, y1, x2, y2] = element.bounds;
  return [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)];
}

// How a miss names what it looked for: the target string, the pattern, or both.
function describeTarget(target, pattern) {
  const parts = [];
  if (typeof target === 'string' && target.trim() !== '') parts.push(JSON.stringify(target));
  if (typeof pattern === 'string' && pattern !== '') parts.push(`pattern /${pattern}/`);
  return parts.join(' ');
}

/**
 * @param {object[]} elements  the `data` of `mauto elements`
 * @param {string} target      on-screen string from the scenario (may be absent when a pattern is given)
 * @param {{matches: Function, textOf?: Function, onScreen?: Function}} matcher  the CLI's evaluator
 * @param {{pattern?: string, screenSize?: {width: number, height: number}}} [options]  `pattern`: a regex
 *   the element's text must match, for a label that cannot be a static string; with a target, the target
 *   narrows first and the pattern filters. `screenSize`: keep only elements `onScreen` keeps (#421)
 * @returns {{element: object, center: number[], matches: object[]}}
 */
function resolveTarget(elements, target, { matches, textOf, onScreen }, { pattern, screenSize } = {}) {
  const hasTarget = typeof target === 'string' && target.trim() !== '';
  const hasPattern = typeof pattern === 'string' && pattern !== '';
  // The CLI matcher treats an empty target as "matches everything", which is
  // right for an assertion scope and wrong for a tap.
  if (!hasTarget && !hasPattern) {
    throw new Error('step has no target to resolve');
  }
  if (!screenSize || typeof screenSize !== 'object') {
    throw new Error('resolveTarget needs the screenSize to tell on-screen elements from off-screen ones');
  }
  if (typeof onScreen !== 'function') {
    throw new Error('resolveTarget needs the evaluator\'s onScreen');
  }
  const all = Array.isArray(elements) ? elements : [];
  const list = all.filter((e) => onScreen(e, screenSize));
  // One pipeline: the target narrows, then the pattern filters; the first
  // survivor is the element and every survivor a candidate.
  const narrow = (from) => {
    let found = hasTarget ? from.filter((e) => matches(e, target)) : from;
    if (hasPattern) {
      const re = new RegExp(pattern);
      found = found.filter((e) => re.test(textOf(e)));
    }
    return found;
  };
  const candidates = narrow(list);
  const element = candidates[0];
  if (!element) {
    const ignored = narrow(all).length;
    throw new TargetNotFoundError(describeTarget(target, pattern), perceivable(list), ignored);
  }
  return {
    element,
    center: centerOf(element),
    // Every candidate, so a caller can warn when the first-match rule had a
    // choice to make (a header and a nav item sharing a label, say).
    matches: candidates,
  };
}

module.exports = { resolveTarget, describeTarget, TargetNotFoundError, MAX_SEEN };
