'use strict';

// #347, end to end through buildProgram: the verbs that write a file the
// caller named. A cloned repo can commit a link anywhere in
// .mobile-automator/, so a path that lands there gets the workspace rules and
// a refusal is one `environment` envelope with the refusal's own hint. A path
// elsewhere in the project gets the same walk in the path scope (#362); one
// outside the project keeps the verb's own rule.

const fs = require('fs');
const path = require('path');

const { CANARY, tmpDir, snapshot, fixture, runIn } = require('../helpers/workspace-safety');

const REPORT = 'FATAL EXCEPTION: main\n  at com.acme.Boom.run(Boom.java:1)';

// A device factory whose bridge records every crash id it is asked for.
function crashFactory() {
  const asked = [];
  const factory = async () => ({
    bridge: {
      getCrash: async (id) => {
        asked.push(id);
        return REPORT;
      },
    },
    close: async () => {},
  });
  return { asked, factory };
}

// `.mobile-automator/crash.txt` planted as a link to an outside file that
// already holds the canary.
function plantCrashLeaf(ws, outside) {
  fs.writeFileSync(path.join(outside, 'target.txt'), CANARY);
  fs.symlinkSync(path.join(outside, 'target.txt'), path.join(ws, 'crash.txt'));
}

function expectRefused({ calls, written }, refusedPath) {
  expect(calls).toHaveLength(1);
  const [r] = calls;
  expect(r.exitKind).toBe('environment');
  expect(r.envelope.ok).toBe(false);
  expect(r.envelope.error.kind).toBe('environment');
  expect(r.envelope.error.message).toMatch(/^Refusing to use workspace path /);
  expect(r.envelope.error.message).toContain(refusedPath);
  // The refusal's own hint, not the generic filesystem one.
  expect(r.envelope.hint).toMatch(/never follows links/);
  expect(JSON.stringify(calls)).not.toContain(CANARY);
  expect(written).not.toContain(CANARY);
}

describe('crash get --out confines a workspace destination (#347)', () => {
  test('--out .mobile-automator/crash.txt that links to an outside file fails environment, the file unchanged', async () => {
    const { root, ws, outside } = fixture(plantCrashLeaf);
    const before = snapshot(outside);
    const { factory } = crashFactory();

    const out = await runIn(root, ['crash', 'get', 'r1', '--out', '.mobile-automator/crash.txt'], {
      deviceBridgeFactory: factory,
    });

    expectRefused(out, path.join(ws, 'crash.txt'));
    expect(snapshot(outside)).toEqual(before);
  });

  test('the same plant reached through an alias of the project root is refused the same way', async () => {
    const { root, ws, outside } = fixture(plantCrashLeaf);
    const before = snapshot(outside);
    const alias = path.join(tmpDir('glight-cli-alias-'), 'project');
    fs.symlinkSync(root, alias);
    const { factory } = crashFactory();

    const out = await runIn(
      root,
      ['crash', 'get', 'r1', '--out', path.join(alias, '.mobile-automator', 'crash.txt')],
      { deviceBridgeFactory: factory }
    );

    expectRefused(out, path.join(ws, 'crash.txt'));
    expect(snapshot(outside)).toEqual(before);
  });

  test('a clean workspace destination is written whole', async () => {
    const { root, ws } = fixture(() => {});
    const { asked, factory } = crashFactory();

    const { calls } = await runIn(root, ['crash', 'get', 'r1', '--out', '.mobile-automator/crashes/r1.txt'], {
      deviceBridgeFactory: factory,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].exitKind).toBe('ok');
    expect(calls[0].envelope.data).toEqual({ crash_id: 'r1', path: '.mobile-automator/crashes/r1.txt', truncated: false });
    expect(asked).toEqual(['r1']);
    expect(fs.readFileSync(path.join(ws, 'crashes', 'r1.txt'), 'utf8')).toBe(REPORT);
  });
});

describe('result export --out confines a workspace destination (#347)', () => {
  const PASSED = require('./result/fixtures/passed.json');

  // A finalized result to export, plus `.mobile-automator/reports` planted as
  // a link to the outside dir, which already holds the canary.
  function withResult(plant = () => {}) {
    return fixture((ws, outside) => {
      fs.mkdirSync(path.join(ws, 'results'));
      fs.writeFileSync(path.join(ws, 'results', `${PASSED.run_id}.json`), JSON.stringify(PASSED, null, 2));
      plant(ws, outside);
    });
  }
  const exportArgv = (out) => ['result', 'export', '--run-id', PASSED.run_id, '--format', 'junit', '--out', out];

  test('--out .mobile-automator/reports/r.xml with reports -> outside fails environment, the outside unchanged', async () => {
    const { root, ws, outside } = withResult((w, o) => {
      fs.writeFileSync(path.join(o, 'r.xml'), CANARY);
      fs.symlinkSync(o, path.join(w, 'reports'));
    });
    const before = snapshot(outside);

    const out = await runIn(root, exportArgv('.mobile-automator/reports/r.xml'));

    expectRefused(out, path.join(ws, 'reports'));
    expect(snapshot(outside)).toEqual(before);
  });

  test('an explicit path outside the project is written as before', async () => {
    const { root } = withResult();
    const dest = path.join(tmpDir('glight-cli-export-elsewhere-'), 'r.xml');

    const { calls } = await runIn(root, exportArgv(dest));

    expect(calls).toHaveLength(1);
    expect(calls[0].exitKind).toBe('ok');
    expect(calls[0].envelope.data.path).toBe(dest);
    expect(fs.readFileSync(dest, 'utf8')).toMatch(/^<\?xml/);
  });
});

// #362: a path inside the project but outside the workspace, through a
// committed `reports` link to an outside directory. The refusal is the path
// scope's; the outside directory stays empty. A plain reports/ and an explicit
// path outside the project still work.
function expectProjectRefused({ calls, written }, refusedPath, outsideDir) {
  expect(calls).toHaveLength(1);
  const [r] = calls;
  expect(r.exitKind).toBe('environment');
  expect(r.envelope.ok).toBe(false);
  expect(r.envelope.error.kind).toBe('environment');
  expect(r.envelope.error.message).toMatch(/^Refusing to use path /);
  expect(r.envelope.error.message).toContain(refusedPath);
  expect(r.envelope.error.message).not.toContain(outsideDir);
  expect(r.envelope.hint).toMatch(/never writes through a symbolic link/);
  expect(written).not.toContain(CANARY);
}

describe('report writers refuse a linked project directory outside the workspace (#362)', () => {
  const PASSED = require('./result/fixtures/passed.json');
  const exportArgv = (out) => ['result', 'export', '--run-id', PASSED.run_id, '--format', 'junit', '--out', out];

  // A finalized result, plus `reports` (in the project, not the workspace)
  // planted by `plant(root)`.
  function project(plant = () => {}) {
    const elsewhere = tmpDir('glight-cli-362-outside-');
    const fx = fixture((ws) => {
      fs.mkdirSync(path.join(ws, 'results'));
      fs.writeFileSync(path.join(ws, 'results', `${PASSED.run_id}.json`), JSON.stringify(PASSED, null, 2));
    });
    plant(fx.root, elsewhere);
    return { ...fx, elsewhere };
  }
  const linkReports = (root, elsewhere) => fs.symlinkSync(elsewhere, path.join(root, 'reports'));

  test('export --out reports/r.xml with reports -> outside fails environment, the outside dir empty', async () => {
    const { root, elsewhere } = project(linkReports);
    const out = await runIn(root, exportArgv('reports/r.xml'));
    expectProjectRefused(out, path.join(root, 'reports'), elsewhere);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  test('export --out reports/r.xml into a plain reports/ is written', async () => {
    const { root } = project((r) => fs.mkdirSync(path.join(r, 'reports')));
    const { calls } = await runIn(root, exportArgv('reports/r.xml'));
    expect(calls[0].exitKind).toBe('ok');
    expect(fs.readFileSync(path.join(root, 'reports', 'r.xml'), 'utf8')).toMatch(/^<\?xml/);
  });

  test('crash get --out reports/c.txt with reports -> outside fails environment before the device is asked', async () => {
    const { root, elsewhere } = project(linkReports);
    const { asked, factory } = crashFactory();
    const out = await runIn(root, ['crash', 'get', 'r1', '--out', 'reports/c.txt'], { deviceBridgeFactory: factory });
    expectProjectRefused(out, path.join(root, 'reports'), elsewhere);
    expect(asked).toEqual([]);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  test('crash get --out reports/c.txt into a plain reports/ is written whole', async () => {
    const { root } = project((r) => fs.mkdirSync(path.join(r, 'reports')));
    const { asked, factory } = crashFactory();
    const { calls } = await runIn(root, ['crash', 'get', 'r1', '--out', 'reports/c.txt'], { deviceBridgeFactory: factory });
    expect(calls[0].exitKind).toBe('ok');
    expect(asked).toEqual(['r1']);
    expect(fs.readFileSync(path.join(root, 'reports', 'c.txt'), 'utf8')).toBe(REPORT);
  });
});
