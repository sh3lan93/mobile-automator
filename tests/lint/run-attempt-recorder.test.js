'use strict';

// The attempt recorder holds back every write the sub-step walk makes (#447).
//
// Why. A subscenario call runs its inner steps once per attempt, through a
// ctx whose `store` and `trace` (src/run/tree.js attemptRecorder) hold the
// writes back until the attempt that decided the call, so a retried call
// records each inner step's writes once. That recorder has only the writes in
// HELD_STORE_WRITES / HELD_TRACE_WRITES: a new write the walk starts making
// would be a TypeError on a call's attempt, found only when a scenario with a
// call reaches it.
//
// What fails the build: under src/run and src/assertion, a call
// `store.<m>(`, `<x>.store.<m>(`, `trace.<m>(` or `<x>.trace.<m>(` where
//   (a) <m> is a ResultStore write (derived from the class prototype, minus
//       READ_ONLY) or a trace stamp (derived from NO_TRACE) the recorder does
//       not hold, outside TOP_LEVEL below;
//   (b) <m> is no method of ResultStore / the trace at all;
//   (c) a held name, a READ_ONLY name or a TOP_LEVEL entry no longer matches
//       a real method or site.
// And, on the ctx the runner builds (src/run/runner.js runScenario, captured
// for real), which the recorder spreads into every attempt's ctx:
//   (d) a function-valued key in neither HELD_CTX_WRITES nor CTX_READS below
//       (a write callback added there would pass through an attempt live,
//       and a retried call would record every attempt's writes);
//   (e) a HELD_CTX_WRITES or CTX_READS name the ctx no longer carries as a
//       function, or a name in both.

const fs = require('fs');
const path = require('path');
const espree = require('espree');

const { REPO_ROOT } = require('./docs-corpus');
const { ResultStore } = require('../../src/result/store');
const { NO_TRACE } = require('../../src/run/trace');
const { HELD_STORE_WRITES, HELD_TRACE_WRITES, HELD_CTX_WRITES } = require('../../src/run/tree');

const DIRS = ['src/run', 'src/assertion'];

// ResultStore methods that write nothing.
const READ_ONLY = ['recorded'];

// Writes made outside any attempt: each sits in a function only the runner
// calls with its own ctx, never from the sub-step walk. Keyed by the function
// the call is in, so the same write anywhere else still fails.
const TOP_LEVEL = [
  {
    file: 'src/run/runner.js', fn: 'recordAbort', receiver: 'store', method: 'addStep',
    reason: 'the aborted top-level step, recorded as the error propagates out of the run',
  },
  {
    file: 'src/run/runner.js', fn: 'runScenario', receiver: 'trace', method: 'start',
    reason: 'run.start, stamped once before the first step',
  },
  {
    file: 'src/run/tree.js', fn: 'runStep', receiver: 'store', method: 'addStep',
    reason: 'runStep records a top-level step or precondition; the walk calls runNode, never runStep',
  },
];

// Function-valued keys of the runner's ctx that write nothing, so an attempt
// may call them live. Each reviewed: add a name here only when calling it
// records nothing in the result, the trace or the run's failures.
// (`observe`, added by src/run/step.js runOne, and `runSubSteps`, added by
// src/run/tree.js runNode, sit on the ctx an action gets, not on the one the
// recorder spreads: runNode builds each attempt from the ctx it was given.)
const CTX_READS = [
  // src/run/poll.js makePollUntil: waits on the screen through a probe and
  // returns the outcome; writes nothing.
  'pollUntil',
];

// The ctx runScenario builds, captured at its first runStep (the stand-in
// stops the run there).
async function runnerCtx() {
  let captured = null;
  let run;
  const stop = new Error('captured');
  jest.isolateModules(() => {
    const actual = jest.requireActual('../../src/run/tree');
    jest.doMock('../../src/run/tree', () => ({
      ...actual,
      runStep: async (_step, _perform, ctx) => { captured = ctx; throw stop; },
    }));
    const { runScenario } = require('../../src/run/runner');
    run = runScenario({
      scenario: { steps: [{ id: 's1', action: 'tap_element' }] },
      bridge: {},
      store: { addStep() {} },
      evaluator: {},
      catalog: {},
      projectRoot: '/nonexistent',
      runId: 'r',
      clock: { now: () => 0, sleep: async () => {} },
      settings: { defaultTimeoutMs: 1, pollMs: 1 },
    });
  });
  await expect(run).rejects.toBe(stop);
  return captured;
}

function jsFiles(dir) {
  const abs = path.join(REPO_ROOT, dir);
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) return jsFiles(rel);
    return e.name.endsWith('.js') ? [rel] : [];
  });
}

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

// The receiver a callee's object names: `store` / `trace` as a bare
// identifier (a parameter or destructured binding) or as a property.
function receiverOf(object) {
  if (object.type === 'Identifier') return object.name;
  if (object.type === 'MemberExpression' && !object.computed && object.property.type === 'Identifier') return object.property.name;
  return null;
}

// The name of a function node: declared, or the variable it is assigned to.
function fnName(node, parent) {
  if (node.id && node.id.name) return node.id.name;
  if (parent && parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier') return parent.id.name;
  return '<anonymous>';
}

// Every `store.<m>(` / `trace.<m>(` call in `src`, as { receiver, method, fn, line }.
function writeCalls(src) {
  const ast = espree.parse(src, { ecmaVersion: 'latest', sourceType: 'commonjs', loc: true });
  const out = [];
  const visit = (node, parent, fns) => {
    const isFn = /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type);
    // A call is attributed to its outermost named function, the one a
    // reader sees as its home.
    const here = isFn && fns.length === 0 ? [fnName(node, parent)] : fns;
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && !node.callee.computed) {
      const receiver = receiverOf(node.callee.object);
      if (receiver === 'store' || receiver === 'trace') {
        out.push({ receiver, method: node.callee.property.name, fn: here[0] || '<module>', line: node.loc.start.line });
      }
    }
    for (const c of children(node)) visit(c, node, here);
  };
  visit(ast, null, []);
  return out;
}

const storeMethods = Object.getOwnPropertyNames(ResultStore.prototype)
  .filter((m) => m !== 'constructor' && !m.startsWith('_') && typeof ResultStore.prototype[m] === 'function');
const WRITES = {
  store: { all: storeMethods, held: HELD_STORE_WRITES, writes: storeMethods.filter((m) => !READ_ONLY.includes(m)) },
  trace: { all: Object.keys(NO_TRACE), held: HELD_TRACE_WRITES, writes: Object.keys(NO_TRACE) },
};

const sites = DIRS.flatMap(jsFiles).flatMap((file) => writeCalls(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'))
  .map((call) => ({ file, ...call })));

describe('the attempt recorder holds every write the sub-step walk reaches', () => {
  test('the scan finds the walk\'s writes (a scan that finds nothing proves nothing)', () => {
    const found = new Set(sites.map((s) => `${s.receiver}.${s.method}`));
    for (const name of HELD_STORE_WRITES) expect(found).toContain(`store.${name}`);
    for (const name of HELD_TRACE_WRITES) expect(found).toContain(`trace.${name}`);
  });

  test('(a)(b) every store / trace call is a held write, a read, or a listed top-level write', () => {
    const bad = [];
    for (const s of sites) {
      const { all, held, writes } = WRITES[s.receiver];
      const where = `${s.file}:${s.line} (${s.fn}) ${s.receiver}.${s.method}(`;
      if (!all.includes(s.method)) {
        bad.push(`${where}: not a method of the ${s.receiver}`);
      } else if (writes.includes(s.method) && !held.includes(s.method)
        && !TOP_LEVEL.some((t) => t.file === s.file && t.fn === s.fn && t.receiver === s.receiver && t.method === s.method)) {
        bad.push(`${where}: a write the attempt recorder (src/run/tree.js HELD_${s.receiver.toUpperCase()}_WRITES) does not hold`);
      }
    }
    expect(bad).toEqual([]);
  });

  test('(c) every held name is a write of its receiver', () => {
    for (const receiver of Object.keys(WRITES)) {
      const { held, writes } = WRITES[receiver];
      expect(held.filter((m) => !writes.includes(m))).toEqual([]);
    }
  });

  test('(c) every READ_ONLY name is a ResultStore method', () => {
    expect(READ_ONLY.filter((m) => !storeMethods.includes(m))).toEqual([]);
  });

  test.each(TOP_LEVEL.map((t) => [`${t.file} ${t.fn} ${t.receiver}.${t.method}`, t]))('(c) TOP_LEVEL entry matches a site: %s', (_name, t) => {
    expect(sites.some((s) => s.file === t.file && s.fn === t.fn && s.receiver === t.receiver && s.method === t.method)).toBe(true);
  });

  describe('the runner\'s ctx', () => {
    let ctx;
    beforeAll(async () => {
      ctx = await runnerCtx();
      expect(ctx).not.toBeNull();
    });
    const fnKeys = () => Object.keys(ctx).filter((k) => typeof ctx[k] === 'function');

    test('(d) every function on it is a held write or a reviewed read', () => {
      expect(fnKeys().filter((k) => !HELD_CTX_WRITES.includes(k) && !CTX_READS.includes(k))
        .map((k) => `ctx.${k}: a callback the attempt recorder (src/run/tree.js HELD_CTX_WRITES) does not hold and CTX_READS does not list`))
        .toEqual([]);
    });

    test('(e) every HELD_CTX_WRITES and CTX_READS name is a function on it, in one list only', () => {
      const keys = fnKeys();
      expect([...HELD_CTX_WRITES, ...CTX_READS].filter((k) => !keys.includes(k))).toEqual([]);
      expect(HELD_CTX_WRITES.filter((k) => CTX_READS.includes(k))).toEqual([]);
    });
  });
});
