'use strict';

// The one additivity walker for every frozen JSON Schema (#372): scenario,
// result and config. Each guard compares the current schema against a byte
// copy of a released one (tests/fixtures/*_schema_v*.json) and fails when the
// current schema would reject data the released one accepted, or would stop
// producing data a reader is entitled to.
//
// It used to live inside result-schema-additive.test.js while the scenario
// guard ran its own enum-only walk, two walkers that had to agree on what
// "additive" means. Now both, and the config guard, consume this module.
//
// Pure functions only, no jest globals, the same convention as
// workflow-guard.js and docs-corpus.js.

// Walk both trees in lockstep, yielding one entry per OBJECT node the baseline
// defines. `cur` is undefined wherever the current schema has dropped that node
// — which every check below treats as a failure rather than as "nothing to
// compare", because a silently absent node is the whole thing being prevented.
//
// Inside a `properties` or `patternProperties` bag, the keys are FIELD NAMES,
// not schema keywords — so a field may legitimately be called `type`, `enum`,
// `required`, or anything else that means something different one level up.
// (`observations.items.properties.type` in the result schema is one: the
// observation's own `regression`/`flakiness`/`state_context` discriminator.)
// Yielding the bag itself as a checkable node would read that field's
// subschema as if it were THIS node's `type`/`enum`/`required` keyword and
// report a narrowing that never happened. So the bag is skipped as a node; its
// children — the real field subschemas — are not, and are checked as usual.
const PROPERTY_BAG_KEYS = new Set(['properties', 'patternProperties']);

//
// An array whose elements are schema objects (`oneOf`/`anyOf`/`allOf`, tuple
// `items`) is walked index by index: baseline[i] pairs with current[i] at
// `.../oneOf/0`, and a missing current element is a dropped node. Matching is
// positional, so reordering a combinator's branches reports as a change; that
// is accepted, since reordering a frozen schema's branches is not casual work.
// Arrays of non-objects (`enum`, `required`, a `type` list) are not walked;
// the checks below read them off their parent node.
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function* walk(base, cur, pointer = '', skip = false) {
  if (!isObject(base)) return;
  if (!skip) yield { pointer: pointer || '/', base, cur };
  for (const key of Object.keys(base)) {
    const child = base[key];
    const curChild = cur && typeof cur === 'object' ? cur[key] : undefined;
    if (Array.isArray(child)) {
      const curArray = Array.isArray(curChild) ? curChild : [];
      for (let i = 0; i < child.length; i++) {
        if (!isObject(child[i])) continue;
        yield* walk(child[i], curArray[i], `${pointer}/${key}/${i}`);
      }
      continue;
    }
    if (!isObject(child)) continue;
    yield* walk(child, curChild, `${pointer}/${key}`, PROPERTY_BAG_KEYS.has(key));
  }
}

// A JSON Schema `type` is a string or an array of strings. Normalize so
// "widened" and "narrowed" are set questions rather than two shapes.
function typeSet(node) {
  if (!node || node.type === undefined) return null;
  return new Set(Array.isArray(node.type) ? node.type : [node.type]);
}

function droppedNodes(nodes) {
  return nodes.filter((n) => n.cur === undefined).map((n) => n.pointer);
}

function removedEnumValues(nodes) {
  const removed = [];
  for (const { pointer, base, cur } of nodes) {
    if (!Array.isArray(base.enum) || !cur) continue;
    const current = Array.isArray(cur.enum) ? cur.enum : [];
    for (const value of base.enum) {
      if (!current.includes(value)) removed.push(`${pointer}/enum: ${value}`);
    }
  }
  return removed;
}

function narrowedTypes(nodes) {
  const narrowed = [];
  for (const { pointer, base, cur } of nodes) {
    const before = typeSet(base);
    if (!before || !cur) continue;
    const after = typeSet(cur) || new Set();
    for (const t of before) {
      if (!after.has(t)) narrowed.push(`${pointer}/type: ${t}`);
    }
  }
  return narrowed;
}

// A `const` pins one accepted value. Moving it, or replacing it with an enum
// that leaves the old value out, rejects every document carrying that value.
function changedConsts(nodes) {
  const changed = [];
  for (const { pointer, base, cur } of nodes) {
    if (base.const === undefined || !cur) continue;
    const accepted = cur.const !== undefined ? [cur.const] : Array.isArray(cur.enum) ? cur.enum : null;
    // Neither const nor enum: the keyword was dropped, which accepts more.
    if (accepted && !accepted.some((v) => JSON.stringify(v) === JSON.stringify(base.const))) {
      changed.push(`${pointer}/const: ${JSON.stringify(base.const)}`);
    }
  }
  return changed;
}

// A new `required` entry retroactively invalidates every document on disk that
// omits it, so growth always fails. Shrinking is a separate question: for an
// OUTPUT schema (result files) a reader is entitled to assume a required field
// is present, so `allowShrink: false` makes the list fixed. For an INPUT schema
// (scenario, config) dropping a requirement only accepts more, so callers pass
// `allowShrink: true`.
function changedRequired(nodes, { allowShrink = false } = {}) {
  const changed = [];
  for (const { pointer, base, cur } of nodes) {
    if (!cur) continue;
    const before = Array.isArray(base.required) ? base.required : [];
    const after = Array.isArray(cur.required) ? cur.required : [];
    const grew = after.filter((k) => !before.includes(k));
    const shrank = allowShrink ? [] : before.filter((k) => !after.includes(k));
    if (grew.length || shrank.length) {
      changed.push(
        `${pointer}/required: ${JSON.stringify([...before].sort())} -> ${JSON.stringify([...after].sort())}`
      );
    }
  }
  return changed;
}

// `additionalProperties: false` where the baseline allowed unknown keys (true,
// a subschema, or the keyword absent, which defaults to allowing them) rejects
// every document that carries one. The config schema relies on this: it is
// `additionalProperties: true` on purpose so a newer config still loads.
function closedObjects(nodes) {
  const closed = [];
  for (const { pointer, base, cur } of nodes) {
    if (!cur || base.additionalProperties === false) continue;
    if (cur.additionalProperties === false) closed.push(`${pointer}/additionalProperties`);
  }
  return closed;
}

// Every check, keyed by the name a guard reports it under. Each value is the
// list of violations; an additive schema has every list empty.
function additiveViolations(baseline, current, { allowRequiredShrink = false } = {}) {
  const nodes = [...walk(baseline, current)];
  return {
    'dropped nodes': droppedNodes(nodes),
    'removed enum values': removedEnumValues(nodes),
    'narrowed types': narrowedTypes(nodes),
    'changed const values': changedConsts(nodes),
    'changed required lists': changedRequired(nodes, { allowShrink: allowRequiredShrink }),
    'closed objects (additionalProperties: false)': closedObjects(nodes),
  };
}

// Only what a guard consumes. Every check is reached through
// additiveViolations(); narrowedTypes is exported alone for the result guard's
// properties-bag tests, which drive it with a hand-rolled walker.
module.exports = { walk, narrowedTypes, additiveViolations };
