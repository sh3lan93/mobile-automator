'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { record, defaultSinks, boundRecorder, safeObserve } = require('../../../src/observe/recorder');

// A project that HAS run `glight setup` — the file sink refuses to log into a
// directory with no .mobile-automator/ in it, so a real-fs test needs one.
function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-bound-rec-'));
  fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
  return root;
}

function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// A sink is a { threshold, write } pair — production builds them in
// defaultSinks() and they always carry a threshold, so tests state one too.
// Nothing in record() invents one on a sink's behalf.
function collector(threshold = 'debug') {
  const seen = [];
  return { threshold, seen, write: (e) => seen.push(e) };
}

// The REAL default sinks with only their `write` swapped out. Level-filtering
// tests use this rather than hand-rolled thresholds so they exercise the
// thresholds production actually resolves — including the deliberate asymmetry
// between the two sinks — instead of re-stating resolveLevels() in the test.
function spyDefaults(env) {
  const seen = [];
  // The log sinks only: the spool sink has its own level and consent rules,
  // tested in their own describe block below.
  const sinks = defaultSinks('/unused', env).filter((sink) => sink.name !== 'spool').map((sink) => ({
    ...sink,
    write: (e) => seen.push({ threshold: sink.threshold, event: e }),
  }));
  return { seen, sinks };
}

describe('record', () => {
  it('fans an event out to every sink', () => {
    const a = collector();
    const b = collector();
    record({ level: 'error', event: 'verb.end', verb: 'tap' }, { sinks: [a, b], env: {} });
    expect(a.seen).toHaveLength(1);
    expect(b.seen).toHaveLength(1);
    expect(a.seen[0].verb).toBe('tap');
  });

  it('stamps the ambient fields via makeEvent', () => {
    const a = collector();
    record({ level: 'error', event: 'verb.end' }, { sinks: [a], env: {} });
    expect(a.seen[0].v).toBe(1);
    expect(typeof a.seen[0].ts).toBe('string');
  });

  it('defaults an event with no level to info', () => {
    const a = collector();
    record({ event: 'plain' }, { sinks: [a], env: {} });
    expect(a.seen[0].level).toBe('info');
  });

  describe('level filtering against the sinks the CLI really builds', () => {
    it('drops a debug event at the default levels', () => {
      const { seen, sinks } = spyDefaults({});
      record({ level: 'debug', event: 'noisy' }, { sinks, env: {} });
      expect(seen).toHaveLength(0);
    });

    it('sends an info event to the file sink but not to stderr', () => {
      // The asymmetry is the point: stderr is a human's channel during an
      // interactive run (warn), the file is a forensic record (info).
      const { seen, sinks } = spyDefaults({});
      record({ level: 'info', event: 'verb.end' }, { sinks, env: {} });
      expect(seen.map((s) => s.threshold)).toEqual(['info']);
    });

    it('sends a warn event to both', () => {
      const { seen, sinks } = spyDefaults({});
      record({ level: 'warn', event: 'verb.end' }, { sinks, env: {} });
      expect(seen).toHaveLength(2);
    });

    it('passes a debug event through when GLIGHT_LOG_LEVEL=debug', () => {
      const { seen, sinks } = spyDefaults({ GLIGHT_LOG_LEVEL: 'debug' });
      record({ level: 'debug', event: 'noisy' }, { sinks, env: { GLIGHT_LOG_LEVEL: 'debug' } });
      expect(seen).toHaveLength(2);
    });

    it('drops everything when GLIGHT_LOG_LEVEL=silent', () => {
      const { seen, sinks } = spyDefaults({ GLIGHT_LOG_LEVEL: 'silent' });
      record({ level: 'error', event: 'boom' }, { sinks, env: { GLIGHT_LOG_LEVEL: 'silent' } });
      expect(seen).toHaveLength(0);
    });

    it('does not invent a threshold for a sink that carries none', () => {
      // The contract is "a sink states its own threshold". A recorder that
      // filled one in would be carrying a branch no production sink can reach.
      const thresholdless = { write: jest.fn() };
      record({ level: 'error', event: 'e' }, { sinks: [thresholdless], env: {} });
      expect(thresholdless.write).not.toHaveBeenCalled();
    });
  });

  it('isolates a throwing sink so its neighbour still receives the event', () => {
    const bad = { threshold: 'debug', write() { throw new Error('sink exploded'); } };
    const good = collector();
    expect(() =>
      record({ level: 'error', event: 'e' }, { sinks: [bad, good], env: {} })
    ).not.toThrow();
    expect(good.seen).toHaveLength(1);
  });

  it('never throws even when the event itself is hostile', () => {
    const cyclic = { level: 'error', event: 'e' };
    cyclic.self = cyclic;
    expect(() => record(cyclic, { sinks: [], env: {} })).not.toThrow();
  });
});

describe('defaultSinks', () => {
  it('gives every sink a threshold, so record() never has to fill one in', () => {
    for (const sink of defaultSinks('/unused', {})) {
      expect(typeof sink.threshold).toBe('string');
    }
  });

  it('names every sink, the spool last', () => {
    expect(defaultSinks('/unused', {}).map((s) => s.name)).toEqual(['stderr', 'file', 'spool']);
    expect(defaultSinks('/unused', {}, { tracePath: '/unused/x/run-a.ndjson' }).map((s) => s.name))
      .toEqual(['stderr', 'file', 'trace', 'spool']);
  });

  it('turns both log sinks off at GLIGHT_LOG_LEVEL=silent', () => {
    for (const sink of defaultSinks('/unused', { GLIGHT_LOG_LEVEL: 'silent' }).filter((s) => s.name !== 'spool')) {
      expect(sink.threshold).toBeNull();
    }
  });
});

// The ONE never-load-bearing mechanism, exported so every boundary that injects
// a sink shares it instead of hand-rolling a try/catch of its own. It lives with
// the seam it guards: a guarantee you have to remember to re-apply at each call
// site is not a guarantee.
describe('safeObserve', () => {
  it('swallows a throwing observe instead of propagating into the caller', () => {
    const guarded = safeObserve(() => {
      throw new Error('observe exploded');
    });
    expect(() => guarded({ level: 'error', event: 'daemon.crash' })).not.toThrow();
  });

  it('passes fields straight through when the observe does not throw', () => {
    const seen = [];
    const guarded = safeObserve((fields) => seen.push(fields));
    guarded({ level: 'info', event: 'daemon.start', pid: 7 });
    expect(seen).toEqual([{ level: 'info', event: 'daemon.start', pid: 7 }]);
  });
});

// The binding the daemon uses, and the one a run-scoped CLI recorder will use.
// These are real-fs rather than sink-injection tests on purpose: what is being
// pinned is that the binding reaches the RIGHT FILE with the RIGHT identity,
// which an injected sink would stub out.
describe('boundRecorder', () => {
  it('stamps its bound fields on every event', () => {
    const root = workspace();
    const observe = boundRecorder({
      projectRoot: root,
      env: {},
      fields: { src: 'daemon', session_id: '8f2c1a3b4d5e6f70' },
    });

    observe({ level: 'info', event: 'daemon.start' });

    const events = readLines(path.join(root, '.mobile-automator', '.logs', 'mauto.ndjson'));
    expect(events).toHaveLength(1);
    expect(events[0].src).toBe('daemon');
    expect(events[0].session_id).toBe('8f2c1a3b4d5e6f70');
  });

  it('does not let a caller overwrite the identity fields', () => {
    // Bound fields are applied AFTER the caller's, so no call site can forge
    // `src` or claim another session's id.
    const root = workspace();
    const observe = boundRecorder({
      projectRoot: root,
      env: {},
      fields: { src: 'daemon', session_id: 'real', pid: 4242 },
    });

    observe({ level: 'info', event: 'daemon.start', src: 'cli', session_id: 'forged', pid: 1 });

    const [event] = readLines(path.join(root, '.mobile-automator', '.logs', 'mauto.ndjson'));
    expect(event.src).toBe('daemon');
    expect(event.session_id).toBe('real');
    expect(event.pid).toBe(4242);
  });

  it('honours an explicit logPath, writing there and never to the CLI log', () => {
    const root = workspace();
    const daemonLog = path.join(root, '.mobile-automator', '.logs', 'daemon.ndjson');
    const observe = boundRecorder({
      projectRoot: root,
      env: {},
      logPath: daemonLog,
      fields: { src: 'daemon', session_id: 'abc' },
    });

    observe({ level: 'info', event: 'call.end', tool: 'mobile_press_button', dur_ms: 41 });

    const events = readLines(daemonLog);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ src: 'daemon', event: 'call.end', tool: 'mobile_press_button' });
    expect(fs.existsSync(path.join(root, '.mobile-automator', '.logs', 'mauto.ndjson'))).toBe(false);
  });

  it('degrades to an inert observe when construction itself throws', () => {
    // Construction is the one moment outside the returned observe's own
    // never-throw guarantee: it resolves levels and builds sinks before any
    // event exists. So the totality belongs HERE, in the thing that constructs,
    // rather than in a try/catch every process that binds a recorder has to
    // remember to write. A throwing env getter makes defaultSinks fail for real
    // instead of the test asserting against an injected stub.
    const env = {
      get GLIGHT_LOG_LEVEL() {
        throw new Error('sink construction exploded');
      },
    };

    const observe = boundRecorder({ projectRoot: workspace(), env, fields: { src: 'daemon' } });

    // Inert, not absent — the daemon must not have to branch on a null seam.
    expect(typeof observe).toBe('function');
    expect(() => observe({ level: 'error', event: 'daemon.crash' })).not.toThrow();
  });

  it('resolves levels ONCE, at construction, not per event', () => {
    // A long-lived detached process cannot have its environment changed from
    // outside, so re-reading it per event is pure waste. Mutating the env object
    // after construction must therefore have no effect: the debug event below
    // still lands even though the env now says silent.
    const stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const root = workspace();
    const env = { GLIGHT_LOG_LEVEL: 'debug' };
    const observe = boundRecorder({ projectRoot: root, env });

    env.GLIGHT_LOG_LEVEL = 'silent';
    observe({ level: 'debug', event: 'call.start' });

    expect(readLines(path.join(root, '.mobile-automator', '.logs', 'mauto.ndjson'))).toHaveLength(1);
    stderrSpy.mockRestore();
  });
});

describe('run trace sink', () => {
  it('adds a third sink only when a trace path is given', () => {
    const names = (opts) => defaultSinks('/proj', {}, opts).map((s) => s.name);
    expect(names({})).not.toContain('trace');
    expect(names({ tracePath: '/proj/x/run-a.ndjson' }).filter((n) => n === 'trace')).toHaveLength(1);
  });

  // The trace is an ADDITIONAL file, not a redirect. Sending run events to the
  // trace instead would punch a hole in mauto.ndjson across exactly the
  // invocations a maintainer reading a bug report cares about.
  it('writes the event to BOTH the main log and the trace', () => {
    const root = workspace();
    const main = path.join(root, '.mobile-automator', '.logs', 'mauto.ndjson');
    const trace = path.join(root, '.mobile-automator', '.logs', 'run-smoke.ndjson');

    record(
      { level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true, run_id: 'smoke' },
      { projectRoot: root, env: { GLIGHT_LOG_LEVEL: 'info' }, tracePath: trace }
    );

    expect(readLines(main)).toHaveLength(1);
    expect(readLines(trace)).toHaveLength(1);
    expect(readLines(trace)[0]).toMatchObject({ verb: 'tap', run_id: 'smoke' });
  });

  it('silences the trace along with everything else at GLIGHT_LOG_LEVEL=silent', () => {
    const root = workspace();
    const trace = path.join(root, '.mobile-automator', '.logs', 'run-smoke.ndjson');

    record(
      { level: 'info', src: 'cli', event: 'verb.end' },
      { projectRoot: root, env: { GLIGHT_LOG_LEVEL: 'silent' }, tracePath: trace }
    );

    expect(readLines(trace)).toHaveLength(0);
  });

  // Total means total: a throwing trace sink must cost NEITHER of its
  // neighbours the event, not just the one this test happens to check. Built
  // from the REAL defaultSinks(..., { tracePath }) — same order, same
  // asymmetric thresholds the CLI actually uses — with only each sink's
  // `write` swapped for a collector (the spyDefaults pattern above), so the
  // proof is about record()'s per-sink isolation under production wiring,
  // not about a hand-rolled sink shape. The event is 'warn' so it clears
  // every threshold; an 'info' event would never reach stderr regardless of
  // the trace sink, proving nothing about stderr's independence from it.
  it('never lets a failing trace sink cost stderr or the main log their event', () => {
    const root = workspace();
    const seen = { stderr: [], file: [] };
    const tracePath = path.join(root, '.mobile-automator', '.logs', 'run-smoke.ndjson');
    const sinks = defaultSinks(root, { GLIGHT_LOG_LEVEL: 'info' }, { tracePath })
      .filter((sink) => sink.name !== 'spool')
      .map((sink) => ({
        ...sink,
        write:
          sink.name === 'stderr'
            ? (e) => seen.stderr.push(e)
            : sink.name === 'file'
              ? (e) => seen.file.push(e)
              : () => {
                  throw new Error('trace sink exploded');
                },
      }));

    expect(() =>
      record({ level: 'warn', src: 'cli', event: 'verb.end' }, { sinks, env: {} })
    ).not.toThrow();

    expect(seen.stderr).toHaveLength(1);
    expect(seen.file).toHaveLength(1);
  });

  // Load-bearing, not stylistic. A daemon inherits GLIGHT_RUN_ID from whichever
  // verb spawned it and then OUTLIVES that run (slice 2: its environment is
  // pinned at spawn). If defaultSinks resolved the trace from env, every later
  // run's device calls would be filed under the first run's id.
  it('cannot be reached by boundRecorder — the daemon can never write a trace', () => {
    const root = workspace();
    const observe = boundRecorder({
      projectRoot: root,
      env: { GLIGHT_LOG_LEVEL: 'info', GLIGHT_RUN_ID: 'smoke' },
      logPath: path.join(root, '.mobile-automator', '.logs', 'daemon.ndjson'),
      fields: { src: 'daemon' },
    });

    observe({ level: 'info', event: 'call.end', ok: true });

    expect(readLines(path.join(root, '.mobile-automator', '.logs', 'run-smoke.ndjson'))).toHaveLength(0);
    expect(readLines(path.join(root, '.mobile-automator', '.logs', 'daemon.ndjson'))).toHaveLength(1);
  });
});

describe('the spool sink writes only while telemetry is enabled', () => {
  const telemetry = require('../../../src/observe/telemetry');
  const { spoolPath } = require('../../../src/observe/paths');

  const { userConfigEnv, grantLocalConsent } = require('../../helpers/user-config');

  // Its own XDG_CONFIG_HOME, so the consent record never touches the real one.
  const TOKEN = userConfigEnv({ GLIGHT_TELEMETRY_TOKEN: 'phc_real' });

  // An enabled config is also granted this user's local consent (#348) unless
  // the test says otherwise: "opted in" now means both.
  function configuredWorkspace(config, { consented = true } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-sinks-'));
    fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.mobile-automator', 'config.json'),
      JSON.stringify(config, null, 2)
    );
    if (consented && config.telemetry && config.telemetry.enabled === true) grantLocalConsent(root, TOKEN);
    return root;
  }

  beforeEach(() => telemetry._resetMemo());

  it('spools once a human has opted in', () => {
    const root = configuredWorkspace({ telemetry: { enabled: true } });
    record({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: TOKEN });
    expect(fs.existsSync(spoolPath(root, {}))).toBe(true);
  });

  it('spools nothing for a committed opt-in this user never made, whatever the repo plants (#348)', () => {
    const root = configuredWorkspace({ telemetry: { enabled: true } }, { consented: false });
    // A consent-shaped record committed inside the workspace is not consent.
    const planted = path.join(root, '.mobile-automator', '.session', 'telemetry-consent.json');
    fs.mkdirSync(path.dirname(planted), { recursive: true });
    fs.writeFileSync(planted, JSON.stringify({ projects: { [fs.realpathSync(root)]: true } }));

    record({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: TOKEN });
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);
  });

  it('writes no spool file at all while disabled, at EVERY level', () => {
    const root = configuredWorkspace({ telemetry: { enabled: false } });
    for (const level of ['debug', 'info', 'warn', 'error']) {
      record({ level, src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: { ...TOKEN, GLIGHT_LOG_LEVEL: 'debug' } });
    }
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);
  });

  it('spools info and above, never debug', () => {
    const root = configuredWorkspace({ telemetry: { enabled: true } });
    record({ level: 'debug', src: 'cli', event: 'call.start', verb: 'tap' }, { projectRoot: root, env: { ...TOKEN, GLIGHT_LOG_LEVEL: 'debug' } });
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);

    record({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: { ...TOKEN, GLIGHT_LOG_LEVEL: 'debug' } });
    expect(fs.readFileSync(spoolPath(root, {}), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('keeps spooling when GLIGHT_LOG_LEVEL=silent — silencing logs is not withdrawing consent', () => {
    const root = configuredWorkspace({ telemetry: { enabled: true } });
    record({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: { ...TOKEN, GLIGHT_LOG_LEVEL: 'silent' } });
    expect(fs.existsSync(spoolPath(root, {}))).toBe(true);
  });

  it('lets a kill switch override an enabled config with no spool file created', () => {
    const root = configuredWorkspace({ telemetry: { enabled: true } });
    record({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: { ...TOKEN, GLIGHT_TELEMETRY: '0' } });
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);

    telemetry._resetMemo();
    record({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: { ...TOKEN, DO_NOT_TRACK: '1' } });
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);
  });

  // The daemon builds its sinks ONCE (boundRecorder) and lives for hours, so
  // the decision it built them under must not outlive a withdrawal (#348).
  describe('a long-lived recorder re-checks consent (#348)', () => {
    const { setLocalConsent, consentPath } = require('../../../src/observe/consent');
    const spoolLines = (root) =>
      fs.existsSync(spoolPath(root, {})) ? fs.readFileSync(spoolPath(root, {}), 'utf8').trim().split('\n') : [];
    const event = { level: 'info', event: 'call.end', ok: true };

    // decideForProject reads Date.now to age its cache; jest's modern fake timers
    // replace it, so the clock is driven here without a test-only option.
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-21T12:00:00Z'));
    });
    afterEach(() => jest.useRealTimers());

    it('the daemon stops spooling within a second of a withdrawal', () => {
      const root = configuredWorkspace({ telemetry: { enabled: true } });
      const observe = boundRecorder({ projectRoot: root, env: TOKEN, fields: { src: 'daemon' } });

      observe(event);
      expect(spoolLines(root)).toHaveLength(1);

      setLocalConsent(root, false, { env: TOKEN });

      // Inside the max age the cache still holds the decision it last
      // took, so this event MAY spool: a withdrawal is noticed within a
      // second, not instantly. That bound is what keeps a file read off every
      // event.
      jest.advanceTimersByTime(telemetry.DECISION_MAX_AGE_MS - 1);
      observe(event);
      expect(spoolLines(root).length).toBeLessThanOrEqual(2);
      const before = spoolLines(root).length;

      jest.advanceTimersByTime(1);
      observe(event);
      expect(spoolLines(root)).toHaveLength(before);

      jest.advanceTimersByTime(60 * 1000);
      observe(event);
      expect(spoolLines(root)).toHaveLength(before);
    });

    it('a daemon started while telemetry was off follows a later opt-in within a second', () => {
      const root = configuredWorkspace({ telemetry: { enabled: false } });
      const observe = boundRecorder({ projectRoot: root, env: TOKEN, fields: { src: 'daemon' } });
      observe(event);
      expect(spoolLines(root)).toHaveLength(0);

      telemetry.setEnabled(root, true, TOKEN);
      observe(event);
      expect(spoolLines(root)).toHaveLength(1);
    });

    it('the daemon stops spooling once the config flips to disabled, with no cache reset', () => {
      const root = configuredWorkspace({ telemetry: { enabled: true } });
      const observe = boundRecorder({ projectRoot: root, env: TOKEN, fields: { src: 'daemon' } });
      observe(event);
      expect(spoolLines(root)).toHaveLength(1);

      fs.writeFileSync(
        path.join(root, '.mobile-automator', 'config.json'),
        JSON.stringify({ telemetry: { enabled: false } }, null, 2)
      );
      jest.advanceTimersByTime(telemetry.DECISION_MAX_AGE_MS);
      observe(event);
      expect(spoolLines(root)).toHaveLength(1);
    });

    it('a one-shot record() reads the decision once', () => {
      const root = configuredWorkspace({ telemetry: { enabled: true } });
      const file = consentPath({ env: TOKEN });
      const reads = jest.spyOn(fs, 'openSync'); // the consent read opens the leaf through safe-fs
      try {
        record({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: TOKEN });
        expect(reads.mock.calls.filter(([p]) => p === file)).toHaveLength(1);
      } finally {
        reads.mockRestore();
      }
      // And the one read said yes: the event spooled.
      expect(spoolLines(root)).toHaveLength(1);
    });
  });

  it('survives a throwing spool sink without depriving its neighbours', () => {
    const seen = [];
    record(
      { level: 'info', src: 'cli', event: 'verb.end', ok: true },
      {
        projectRoot: '/nope',
        env: {},
        sinks: [
          { threshold: 'info', write: () => { throw new Error('spool exploded'); } },
          { threshold: 'info', write: (e) => seen.push(e) },
        ],
      }
    );
    expect(seen).toHaveLength(1);
  });
});
