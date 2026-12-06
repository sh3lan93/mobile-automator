'use strict';

// Target resolution for `glight run`. It began as the real-device E2E
// harness's resolver; the harness copy was retired in replay R7 (#283), and
// the harness now runs every scenario through `glight run`, so this is the one
// resolver.
//
// A scenario target is an on-screen string ("More", "Sample Shop"), never an
// OS element id: that is a locked invariant of agnostic mode, and the old
// harness broke it. The string is resolved by the CLI's OWN evaluator
// (src/assertion/evaluator.js), INJECTED by the caller: its `onScreenMatches`
// applies the evaluator's `matches` to the target (and `target_pattern`) and
// keeps only the elements whose bounds intersect the screen, the rule of the
// `element_visible` assertion (#421) — the default engine lists off-screen
// elements too, such as a search screen's results parked right of the screen
// ahead of the visible copy. A miss says what it left out with the injected
// `offScreenNote`. So a run and `glight assert` cannot disagree about what a
// target means or whether it is on screen. There is deliberately no fallback
// matcher or on-screen rule in this file, and the screen size is required: a
// resolver that could run without it would silently tap off-screen copies
// again.

// How many perceivable strings a miss lists. Enough to see what screen the
// device is on; not a full dump.
const MAX_SEEN = 20;

class TargetNotFoundError extends Error {
  // `described` is what was looked for, already rendered by describeTarget;
  // `note` the evaluator's offScreenNote for the matches left out as
  // off-screen ('' for none).
  constructor(described, seen, note = '') {
    const listed = seen.length ? seen.map((s) => JSON.stringify(s)).join(', ') : '<nothing perceivable>';
    super(`no element matches target ${described}${note}; on screen: ${listed}`);
    this.name = 'TargetNotFoundError';
    this.target = described;
    this.seen = seen;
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
 * @param {object[]} elements  the `data` of `glight elements`
 * @param {string} target      on-screen string from the scenario (may be absent when a pattern is given)
 * @param {{onScreenMatches: Function, offScreenNote: Function}} matcher  the CLI's evaluator
 * @param {{pattern?: string, screenSize: {width: number, height: number}}} options  `pattern`: a regex
 *   the element's text must match, for a label that cannot be a static string; with a target, the target
 *   narrows first and the pattern filters. `screenSize` (required): only elements on that screen are
 *   candidates, as `onScreenMatches` decides (#421)
 * @returns {{element: object, center: number[], matches: object[]}}
 */
function resolveTarget(elements, target, { onScreenMatches, offScreenNote }, { pattern, screenSize } = {}) {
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
  if (typeof onScreenMatches !== 'function' || typeof offScreenNote !== 'function') {
    throw new Error('resolveTarget needs the evaluator\'s onScreenMatches and offScreenNote');
  }
  // One pipeline: the target narrows, then the pattern filters, over the
  // on-screen elements only; the first survivor is the element and every
  // survivor a candidate.
  const { shown: candidates, offScreen } = onScreenMatches(elements, screenSize, {
    target: hasTarget ? target : undefined,
    pattern: hasPattern ? pattern : undefined,
  });
  const element = candidates[0];
  if (!element) {
    const onScreenNow = onScreenMatches(elements, screenSize).shown;
    throw new TargetNotFoundError(describeTarget(target, pattern), perceivable(onScreenNow), offScreenNote(offScreen.length));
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
