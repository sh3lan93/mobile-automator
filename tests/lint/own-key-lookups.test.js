'use strict';

// Lookups keyed by outside input go through src/util/own-key.js (#342).
//
// Why. `TABLE[userValue]` on a plain object also finds inherited members:
// `mauto guide constructor` printed `function Object() { [native code] }` as a
// guide, `setup --mode constructor` wiped the stored mode, and
// `config set __proto__.mode x` walked a dotted path into Object.prototype and
// polluted it. ownValue and Object.hasOwn answer only from the table's own entries,
// and pathSegments refuses `__proto__`, `constructor` and `prototype`.
//
// What fails the build:
//   (a) A computed lookup `TABLE[expr]` on an UPPER_CASE table whose key is
//       not a literal, unless the table is in ALLOWLIST (keyed only by
//       compile-time or internal constants) or the lookup sits in the callback
//       of `Object.keys(TABLE).<method>(…)`, whose keys are the table's own.
//       Route anything a user, a file or a device can reach through ownValue.
//   (b) A dotted-path walk that bypasses pathSegments: the result of
//       `.split('.')`, or an element / loop variable / callback parameter over
//       it, used as a computed property (`obj[part]`, `obj[parts[i]]`).
//       Only src/util/own-key.js may split on '.' for a walk.
//   (c) An ALLOWLIST entry that no longer matches a real site.
//   (d) Any `hasOwnProperty` member access (`Object.prototype.hasOwnProperty
//       .call(x, k)`, `x.hasOwnProperty(k)`, `x['hasOwnProperty']`). One idiom
//       per check: ownValue for a value, Object.hasOwn for membership.

const fs = require('fs');
const path = require('path');
const espree = require('espree');

const { REPO_ROOT, repoFiles } = require('./docs-corpus');

const TABLE_NAME = /^[A-Z][A-Z0-9_]+$/;
const OWN_KEY_MODULE = 'src/util/own-key.js';

// Tables looked up only by keys mauto itself produces. Each entry was checked
// by reading every call path to the lookup; a table a user can reach does not
// belong here, it goes through ownValue.
const ALLOWLIST = [
  {
    file: 'src/device/host-support.js',
    table: 'HOST_NAMES',
    reason: 'iterated over the SUPPORTED_HOSTS constant',
  },
  {
    file: 'src/device/host-support.js',
    table: 'HOST_HINTS',
    reason: 'keyed by process.platform (the host gate in cli.js), never by user input',
  },
  {
    file: 'src/init/host-plan.js',
    table: 'SKILL_META',
    reason: 'keyed by the TOPICS constant (claudeCommandBody is called from a loop over it)',
  },
  {
    file: 'src/init/skill-renderer.js',
    table: 'SKILL_META',
    reason: 'renderSkill is called only with SKILL_TOPICS entries (host-plan skillFiles)',
  },
  {
    file: 'src/init/skill-renderer.js',
    table: 'TITLES',
    reason: 'renderSkill is called only with SKILL_TOPICS entries (host-plan skillFiles)',
  },
  {
    file: 'src/mcp/prompts.js',
    table: 'DESCRIPTIONS',
    reason: 'keyed by PROMPT_TOPICS entries; getPrompt checks PROMPT_TOPICS.includes(name) first',
  },
  {
    file: 'src/result/status-guard.js',
    table: 'SEVERITY',
    reason: 'a run status: the CLI checks --status against RUN_STATUSES, the derived one is internal',
  },
  {
    file: 'src/result/store.js',
    table: 'ALREADY_DECIDED_HINT',
    reason: "keyed by the literal 'assertion' or 'step' its callers in store.js pass",
  },
  {
    file: 'src/run/step.js',
    table: 'RECORDED_STATUS',
    reason: 'keyed by an outcome kind the runner itself produces',
  },
  {
    file: 'src/scenario/replayability.js',
    table: 'CODES',
    reason: 'keyed by finding codes replayability.js and the action catalog emit',
  },
  {
    file: 'src/setup/scaffold.js',
    table: 'GITIGNORE_BODIES',
    reason: 'an array indexed by its own length - 1',
  },
  {
    file: 'src/workspace/safe-fs.js',
    table: 'SCOPES',
    reason: "keyed by scope names safe-fs's own entry points pass ('workspace' | 'path')",
  },
  {
    file: 'src/workspace/safe-fs.js',
    table: 'REASONS',
    reason: 'keyed by a policy modeReason declared in safe-fs itself',
  },
];

function parse(src) {
  return espree.parse(src, { ecmaVersion: 'latest', sourceType: 'commonjs', loc: true, range: true });
}

// Every child node of `node`, in source order.
function children(node) {
  const out = [];
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'range') continue;
    const v = node[key];
    if (Array.isArray(v)) {
      for (const c of v) if (c && typeof c.type === 'string') out.push(c);
    } else if (v && typeof v.type === 'string') {
      out.push(v);
    }
  }
  return out;
}

const isFunction = (n) => n && /^(ArrowFunctionExpression|FunctionExpression)$/.test(n.type);

// `Object.keys(TABLE)` -> 'TABLE', else null.
function objectKeysOf(node) {
  if (!node || node.type !== 'CallExpression') return null;
  const c = node.callee;
  if (c.type !== 'MemberExpression' || c.computed) return null;
  if (c.object.type !== 'Identifier' || c.object.name !== 'Object' || c.property.name !== 'keys') return null;
  const arg = node.arguments[0];
  return arg && arg.type === 'Identifier' ? arg.name : null;
}

// The element parameter of an array-method callback: reduce's is the second.
function elementParam(methodName, fn) {
  const p = fn.params[methodName === 'reduce' || methodName === 'reduceRight' ? 1 : 0];
  return p && p.type === 'Identifier' ? p.name : null;
}

// (a) Bare table lookups, as `{ table, line }`.
function tableLookups(ast) {
  const out = [];
  const visit = (node, safe) => {
    if (node.type === 'MemberExpression' && node.computed && node.object.type === 'Identifier'
      && TABLE_NAME.test(node.object.name) && node.property.type !== 'Literal') {
      const table = node.object.name;
      const ownKey = node.property.type === 'Identifier' && safe.some((s) => s.table === table && s.name === node.property.name);
      if (!ownKey) out.push({ table, line: node.loc.start.line });
    }
    // Object.keys(TABLE).filter((k) => TABLE[k] …): k is one of TABLE's own keys.
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && !node.callee.computed) {
      const table = objectKeysOf(node.callee.object);
      const fn = node.arguments[0];
      if (table && isFunction(fn)) {
        const name = elementParam(node.callee.property.name, fn);
        if (name) {
          visit(node.callee, safe);
          for (const arg of node.arguments) visit(arg, [...safe, { table, name }]);
          return;
        }
      }
    }
    for (const c of children(node)) visit(c, safe);
  };
  visit(ast, []);
  return out;
}

const SPLIT_DERIVING = new Set(['slice', 'filter', 'pop', 'shift', 'at', 'reverse', 'concat']);
const ELEMENT_CALLBACKS = new Set(['forEach', 'map', 'reduce', 'reduceRight', 'every', 'some', 'find', 'filter', 'flatMap']);

// (b) Dotted-path walks that split on '.' themselves, as line numbers.
function splitWalks(ast) {
  const all = [];
  (function collect(n) {
    all.push(n);
    children(n).forEach(collect);
  })(ast);

  const isSplitDot = (n) => n && n.type === 'CallExpression' && n.callee.type === 'MemberExpression'
    && !n.callee.computed && n.callee.property.name === 'split'
    && n.arguments[0] && n.arguments[0].type === 'Literal' && n.arguments[0].value === '.';

  // Names bound to the segments or to one segment. Grown to a fixpoint, so
  // `const parts = k.split('.'); for (const part of parts)` taints both.
  const tainted = new Set();
  const isTainted = (n) => {
    if (!n) return false;
    if (isSplitDot(n)) return true;
    if (n.type === 'Identifier') return tainted.has(n.name);
    if (n.type === 'MemberExpression' && n.computed) return isTainted(n.object); // parts[i]
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed
      && SPLIT_DERIVING.has(n.callee.property.name)) return isTainted(n.callee.object); // parts.slice(…)
    return false;
  };
  const bindName = (target) => {
    if (target && target.type === 'VariableDeclaration') target = target.declarations[0].id;
    if (target && target.type === 'Identifier' && !tainted.has(target.name)) {
      tainted.add(target.name);
      return true;
    }
    return false;
  };

  let grew = true;
  while (grew) {
    grew = false;
    for (const n of all) {
      if (n.type === 'VariableDeclarator' && isTainted(n.init)) grew = bindName(n.id) || grew;
      if (n.type === 'AssignmentExpression' && isTainted(n.right)) grew = bindName(n.left) || grew;
      if ((n.type === 'ForOfStatement') && isTainted(n.right)) grew = bindName(n.left) || grew;
      if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed
        && ELEMENT_CALLBACKS.has(n.callee.property.name) && isTainted(n.callee.object) && isFunction(n.arguments[0])) {
        const name = elementParam(n.callee.property.name, n.arguments[0]);
        if (name && !tainted.has(name)) {
          tainted.add(name);
          grew = true;
        }
      }
    }
  }

  const lines = new Set();
  for (const n of all) {
    if (n.type !== 'MemberExpression' || !n.computed) continue;
    if (isTainted(n.property)) lines.add(n.loc.start.line);
  }
  return [...lines].sort((a, b) => a - b);
}

// (d) `hasOwnProperty` member accesses, as line numbers.
function hasOwnPropertyUses(ast) {
  const lines = new Set();
  (function visit(n) {
    if (n.type === 'MemberExpression') {
      const p = n.property;
      const named = n.computed
        ? p.type === 'Literal' && p.value === 'hasOwnProperty'
        : p.name === 'hasOwnProperty';
      if (named) lines.add(n.loc.start.line);
    }
    children(n).forEach(visit);
  })(ast);
  return [...lines].sort((a, b) => a - b);
}

const files = repoFiles('src')
  .filter((f) => f.endsWith('.js'))
  .filter((f) => fs.existsSync(path.join(REPO_ROOT, f)));

const parsed = files.map((file) => ({ file, ast: parse(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')) }));

const allowed = (file, table) => ALLOWLIST.some((a) => a.file === file && a.table === table);

describe('lookups keyed by outside input use own keys only (#342)', () => {
  test('the scan covers src/, including the modules #342 fixed', () => {
    expect(files.length).toBeGreaterThan(30);
    expect(files).toEqual(expect.arrayContaining([
      'src/cli.js', 'src/guide/emitter.js', 'src/config/dotted-path.js', OWN_KEY_MODULE,
    ]));
  });

  describe('the scanner catches what it forbids and passes what it allows', () => {
    test.each([
      ['a bare table lookup', 'function f(t) { return TOPICS[t]; }', [{ table: 'TOPICS', line: 1 }]],
      ['a lookup keyed by an expression', 'const m = MODE_ALIASES[String(x)];', [{ table: 'MODE_ALIASES', line: 1 }]],
      ['a lookup over another table\'s keys', 'Object.keys(A_TABLE).map((k) => B_TABLE[k]);', [{ table: 'B_TABLE', line: 1 }]],
      ['a literal key', 'const v = TOPICS["setup"] + TOPICS[0];', []],
      ['ownValue', 'const v = ownValue(TOPICS, t);', []],
      ['a lowercase object', 'const v = topics[t];', []],
      ['Object.keys(T).filter over T', 'Object.keys(EVENT_FIELDS).filter((k) => EVENT_FIELDS[k].sends);', []],
      ['Object.keys(T).reduce over T', 'Object.keys(T_X).reduce((acc, k) => acc + T_X[k], 0);', []],
    ])('%s', (_, src, expected) => {
      expect(tableLookups(parse(src))).toEqual(expected);
    });

    test.each([
      ['for-of over the parts', "const parts = k.split('.'); let c = o; for (const p of parts) c = c[p];", [1]],
      ['an index into the parts', "const parts = String(k).split('.');\nfor (let i = 0; i < parts.length; i++) o = o[parts[i]];", [2]],
      ['an element bound from the parts', "const parts = k.split('.');\nconst last = parts[parts.length - 1];\no[last] = v;", [3]],
      ['a popped segment', "const parts = k.split('.');\nconst last = parts.pop();\no[last] = v;", [3]],
      ['an inline reduce', "const v = k.split('.').reduce((o, s) => o[s], cfg);", [1]],
      ['an inline for-of', "for (const s of k.split('.')) cur = cur[s];", [1]],
      ['a split on another separator', "const parts = r.split('/'); for (const p of parts) t = t[p];", []],
      ['a split that is not walked', "const [major] = v.split('.'); const n = Number(major);", []],
      ['a walk over pathSegments', 'for (const p of pathSegments(k)) cur = cur[p];', []],
    ])('%s', (_, src, expected) => {
      expect(splitWalks(parse(src))).toEqual(expected);
    });

    test.each([
      ['Object.prototype.hasOwnProperty.call', 'if (Object.prototype.hasOwnProperty.call(o, k)) f();', [1]],
      ['a method call', 'const has = o.hasOwnProperty(k);', [1]],
      ['{}.hasOwnProperty.call', 'const has = {}.hasOwnProperty.call(o, k);', [1]],
      ['a computed string key', "const has = o['hasOwnProperty'](k);", [1]],
      ['on a later line', 'const a = 1;\nconst b = Object.prototype.hasOwnProperty.call(o, k);', [2]],
      ['Object.hasOwn', 'const has = Object.hasOwn(o, k);', []],
      ['ownValue', 'const v = ownValue(o, k);', []],
      ['the word in a comment or string', "// hasOwnProperty.call\nconst s = 'x.hasOwnProperty(k)';", []],
    ])('%s', (_, src, expected) => {
      expect(hasOwnPropertyUses(parse(src))).toEqual(expected);
    });
  });

  test('(a) no bare UPPER_CASE table lookup outside the allowlist', () => {
    const offenders = [];
    for (const { file, ast } of parsed) {
      for (const { table, line } of tableLookups(ast)) {
        if (!allowed(file, table)) offenders.push(`${file}:${line} ${table}[…]`);
      }
    }
    // A table a user, a file or a device can key goes through ownValue
    // (src/util/own-key.js), or Object.hasOwn for membership. Allowlist only a
    // table keyed by mauto's own constants, with the reason.
    expect(offenders).toEqual([]);
  });

  test('(b) no dotted-path walk splits on "." outside src/util/own-key.js', () => {
    const offenders = [];
    for (const { file, ast } of parsed) {
      if (file === OWN_KEY_MODULE) continue;
      for (const line of splitWalks(ast)) offenders.push(`${file}:${line}`);
    }
    // Split a dotted key with pathSegments (src/util/own-key.js), which
    // refuses __proto__, constructor and prototype.
    expect(offenders).toEqual([]);
  });

  test('(d) no hasOwnProperty in src/: Object.hasOwn or ownValue instead', () => {
    const offenders = [];
    for (const { file, ast } of parsed) {
      for (const line of hasOwnPropertyUses(ast)) offenders.push(`${file}:${line}`);
    }
    // Membership is Object.hasOwn(x, k); a value lookup is ownValue(x, k).
    expect(offenders).toEqual([]);
  });

  test('(c) every allowlist entry still matches a real lookup, and has a reason', () => {
    const sites = new Set();
    for (const { file, ast } of parsed) for (const { table } of tableLookups(ast)) sites.add(`${file} ${table}`);
    const stale = ALLOWLIST.filter((a) => !sites.has(`${a.file} ${a.table}`)).map((a) => `${a.file} ${a.table}`);
    expect(stale).toEqual([]);
    for (const a of ALLOWLIST) expect(a.reason).toMatch(/\S/);
  });
});
