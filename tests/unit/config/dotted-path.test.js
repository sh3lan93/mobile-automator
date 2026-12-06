'use strict';

const { getPath, setPath, deletePath } = require('../../../src/config/dotted-path');
const { ForbiddenSegmentError } = require('../../../src/util/own-key');

// #342: the walker reads and writes own properties only, so an inherited
// member never answers a read and is never written through.
describe('getPath', () => {
  it('reads nested own values', () => {
    expect(getPath({ app: { android_package: 'com.x' } }, 'app.android_package')).toBe('com.x');
    expect(getPath({ mode: 'platform-aware' }, 'mode')).toBe('platform-aware');
  });

  it.each(['toString', 'hasOwnProperty', 'valueOf', 'app.toString', 'app.pkg.length'])(
    'returns undefined for the inherited name %s',
    (key) => {
      expect(getPath({ app: { pkg: 'com.x' } }, key)).toBeUndefined();
    }
  );

  it('does not read a value an object inherits from a non-Object prototype', () => {
    const cfg = Object.create({ secret: { a: 1 } });
    expect(getPath(cfg, 'secret')).toBeUndefined();
    expect(getPath(cfg, 'secret.a')).toBeUndefined();
  });

  it('still refuses a prototype segment', () => {
    expect(() => getPath({}, '__proto__')).toThrow(ForbiddenSegmentError);
  });
});

describe('setPath', () => {
  it('creates missing intermediates', () => {
    const cfg = {};
    setPath(cfg, 'app.android_package', 'com.x');
    expect(cfg).toEqual({ app: { android_package: 'com.x' } });
  });

  it('replaces an inherited intermediate with an own object', () => {
    const cfg = {};
    setPath(cfg, 'toString.x', 1);
    expect(Object.hasOwn(cfg, 'toString')).toBe(true);
    expect(cfg.toString).toEqual({ x: 1 });
    expect({}.toString).toBe(Object.prototype.toString);
  });

  it('never writes into an inherited object', () => {
    const proto = { shared: { a: 1 } };
    const cfg = Object.create(proto);
    setPath(cfg, 'shared.b', 2);
    expect(proto.shared).toEqual({ a: 1 });
    expect(Object.hasOwn(cfg, 'shared')).toBe(true);
    expect(cfg.shared).toEqual({ b: 2 });
  });

  it('replaces a non-object intermediate', () => {
    const cfg = { app: 'x' };
    setPath(cfg, 'app.pkg', 'y');
    expect(cfg).toEqual({ app: { pkg: 'y' } });
  });

  it.each(['__proto__', 'a.__proto__', 'constructor.prototype.x'])(
    'refuses %s without touching any prototype',
    (key) => {
      const cfg = {};
      expect(() => setPath(cfg, key, { polluted342: true })).toThrow(ForbiddenSegmentError);
      expect(Object.getPrototypeOf(cfg)).toBe(Object.prototype);
      expect({}.polluted342).toBeUndefined();
    }
  );
});

// #426: the walker behind `glight config unset`.
describe('deletePath', () => {
  it('removes a top-level key and keeps its siblings', () => {
    const cfg = { mode: 'platform-agnostic', project_name: 'Demo' };
    expect(deletePath(cfg, 'mode')).toBe(true);
    expect(cfg).toEqual({ project_name: 'Demo' });
  });

  it('removes a nested key and leaves its (possibly empty) parent in place', () => {
    const cfg = { run: { poll_ms: 500, default_timeout_ms: 9000 }, app: { pkg: 'x' } };
    expect(deletePath(cfg, 'run.poll_ms')).toBe(true);
    expect(cfg).toEqual({ run: { default_timeout_ms: 9000 }, app: { pkg: 'x' } });
    expect(deletePath(cfg, 'app.pkg')).toBe(true);
    expect(cfg).toEqual({ run: { default_timeout_ms: 9000 }, app: {} });
  });

  it('returns false for an absent key or intermediate', () => {
    const cfg = { run: { poll_ms: 500 } };
    expect(deletePath(cfg, 'mode')).toBe(false);
    expect(deletePath(cfg, 'run.scroll_max_swipes')).toBe(false);
    expect(deletePath(cfg, 'app.pkg')).toBe(false);
    expect(cfg).toEqual({ run: { poll_ms: 500 } });
  });

  it('returns false through a non-object intermediate', () => {
    const cfg = { app: 'x', nil: null };
    expect(deletePath(cfg, 'app.length')).toBe(false);
    expect(deletePath(cfg, 'nil.x')).toBe(false);
    expect(cfg).toEqual({ app: 'x', nil: null });
  });

  it.each(['toString', 'hasOwnProperty', 'app.toString'])(
    'returns false for the inherited name %s and deletes nothing',
    (key) => {
      const cfg = { app: { pkg: 'x' } };
      expect(deletePath(cfg, key)).toBe(false);
      expect(cfg).toEqual({ app: { pkg: 'x' } });
      expect(typeof {}.toString).toBe('function');
    }
  );

  it('never deletes from an inherited object', () => {
    const proto = { shared: { a: 1 } };
    const cfg = Object.create(proto);
    expect(deletePath(cfg, 'shared.a')).toBe(false);
    expect(proto.shared).toEqual({ a: 1 });
  });

  it.each(['__proto__', 'a.__proto__', 'constructor.prototype'])('refuses %s', (key) => {
    expect(() => deletePath({ a: {} }, key)).toThrow(ForbiddenSegmentError);
  });
});
