'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');

const { load, resolveMode, get, set, unset } = require('../../../src/config/manager');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-cfg-'));
}

function configPath(root) {
  return path.join(root, '.mobile-automator', 'config.json');
}

describe('config/manager', () => {
  describe('load', () => {
    it('returns null when no config file exists', () => {
      const root = tmpRoot();
      expect(load(root)).toBeNull();
    });

    it('returns the parsed config object when present', () => {
      const root = tmpRoot();
      fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
      fs.writeFileSync(configPath(root), JSON.stringify({ mode: 'platform-agnostic', app_package: 'com.x' }));
      expect(load(root)).toEqual({ mode: 'platform-agnostic', app_package: 'com.x' });
    });

    it('heals a legacy comma-joined list key on read (#136)', () => {
      const root = tmpRoot();
      fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
      fs.writeFileSync(
        configPath(root),
        JSON.stringify({ mode: 'platform-aware', environments: 'stagingDebug,productionRelease' })
      );
      expect(load(root).environments).toEqual(['stagingDebug', 'productionRelease']);
    });

    it('heals a nested legacy list key on read', () => {
      const root = tmpRoot();
      fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
      fs.writeFileSync(
        configPath(root),
        JSON.stringify({ knowledge: { business_critical_paths: 'login, checkout' } })
      );
      expect(load(root).knowledge.business_critical_paths).toEqual(['login', 'checkout']);
    });
  });

  // One source for the default mode: the schema's `default` (#426), which is
  // also what `glight config unset mode` reports.
  it('DEFAULT_MODE is the schema default for mode', () => {
    const { DEFAULT_MODE } = require('../../../src/config/manager');
    const { CONFIG_SCHEMA_PATH } = require('../../../src/config/schema');
    const schema = JSON.parse(fs.readFileSync(CONFIG_SCHEMA_PATH, 'utf8'));
    expect(schema.properties.mode.default).toBe('platform-aware');
    expect(DEFAULT_MODE).toBe(schema.properties.mode.default);
  });

  describe('resolveMode', () => {
    it('defaults to platform-aware for null/empty config', () => {
      expect(resolveMode(null)).toBe('platform-aware');
      expect(resolveMode({})).toBe('platform-aware');
      expect(resolveMode(undefined)).toBe('platform-aware');
    });

    it('returns the explicit mode when set', () => {
      expect(resolveMode({ mode: 'platform-agnostic' })).toBe('platform-agnostic');
      expect(resolveMode({ mode: 'platform-aware' })).toBe('platform-aware');
    });
  });

  describe('get', () => {
    it('returns undefined when config is absent', () => {
      const root = tmpRoot();
      expect(get(root, 'app_package')).toBeUndefined();
    });

    it('returns a top-level value', () => {
      const root = tmpRoot();
      set(root, 'app_package', 'com.example');
      expect(get(root, 'app_package')).toBe('com.example');
    });

    it('returns a dotted-path nested value', () => {
      const root = tmpRoot();
      set(root, 'project.business_critical_paths', ['checkout']);
      expect(get(root, 'project.business_critical_paths')).toEqual(['checkout']);
    });

    it('returns undefined for a missing dotted path', () => {
      const root = tmpRoot();
      set(root, 'a.b', 1);
      expect(get(root, 'a.c')).toBeUndefined();
      expect(get(root, 'x.y.z')).toBeUndefined();
    });
  });

  describe('set', () => {
    it('round-trips set then get', () => {
      const root = tmpRoot();
      set(root, 'mode', 'platform-agnostic');
      expect(get(root, 'mode')).toBe('platform-agnostic');
    });

    it('creates the mobile-automator directory when missing', () => {
      const root = tmpRoot();
      set(root, 'mode', 'platform-aware');
      expect(fs.existsSync(configPath(root))).toBe(true);
    });

    it('preserves sibling fields when setting another key', () => {
      const root = tmpRoot();
      set(root, 'mode', 'platform-agnostic');
      set(root, 'app_package', 'com.example.app');
      const cfg = load(root);
      expect(cfg.mode).toBe('platform-agnostic');
      expect(cfg.app_package).toBe('com.example.app');
    });

    it('preserves siblings when setting a nested dotted path', () => {
      const root = tmpRoot();
      set(root, 'project.name', 'Demo');
      set(root, 'project.domain', 'fintech');
      const cfg = load(root);
      expect(cfg.project).toEqual({ name: 'Demo', domain: 'fintech' });
    });

    it('writes pretty 2-space JSON', () => {
      const root = tmpRoot();
      set(root, 'mode', 'platform-aware');
      const raw = fs.readFileSync(configPath(root), 'utf8');
      expect(raw).toContain('\n  "mode"');
    });
  });

  // #426: `glight config unset`.
  describe('unset', () => {
    it('removes the key, keeps every other field, and returns true', () => {
      const root = tmpRoot();
      set(root, 'mode', 'platform-agnostic');
      set(root, 'run.poll_ms', 500);
      set(root, 'run.default_timeout_ms', 9000);
      expect(unset(root, 'run.poll_ms')).toBe(true);
      expect(load(root)).toEqual({ mode: 'platform-agnostic', run: { default_timeout_ms: 9000 } });
      expect(unset(root, 'mode')).toBe(true);
      expect(fs.readFileSync(configPath(root), 'utf8')).toBe(
        '{\n  "run": {\n    "default_timeout_ms": 9000\n  }\n}\n'
      );
    });

    it('returns false for an absent key and does not rewrite the file', () => {
      const root = tmpRoot();
      fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
      // Not the shape set() writes, so any rewrite would show in the bytes.
      const before = '{"mode":"platform-aware"}';
      fs.writeFileSync(configPath(root), before);
      const past = new Date('2020-01-01T00:00:00Z');
      fs.utimesSync(configPath(root), past, past);
      expect(unset(root, 'engine')).toBe(false);
      expect(unset(root, 'run.poll_ms')).toBe(false);
      expect(fs.readFileSync(configPath(root), 'utf8')).toBe(before);
      expect(fs.statSync(configPath(root)).mtimeMs).toBe(past.getTime());
    });

    it('returns false with no config and creates nothing', () => {
      const root = tmpRoot();
      expect(unset(root, 'mode')).toBe(false);
      expect(fs.existsSync(path.join(root, '.mobile-automator'))).toBe(false);
    });
  });

  describe('self-repair', () => {
    it('rewrites a legacy string list as an array on the next set', () => {
      const root = tmpRoot();
      fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
      fs.writeFileSync(configPath(root), JSON.stringify({ environments: 'a,b' }));
      set(root, 'project_name', 'Demo'); // touching an unrelated key is enough
      const raw = JSON.parse(fs.readFileSync(configPath(root), 'utf8'));
      expect(raw.environments).toEqual(['a', 'b']);
      expect(raw.project_name).toBe('Demo');
    });
  });
});

describe('config/manager refuses a symlinked config.json (#345)', () => {
  const { UnsafePathError } = require('../../../src/workspace/safe-fs');

  function planted() {
    const root = fs.realpathSync(tmpRoot());
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, JSON.stringify({ mode: 'SECRET-CANARY' }));
    fs.mkdirSync(path.join(root, '.mobile-automator'));
    fs.symlinkSync(outside, configPath(root));
    return { root, outside };
  }

  it('load throws UnsafePathError instead of following the link', () => {
    const { root } = planted();
    expect(() => load(root)).toThrow(UnsafePathError);
  });

  it('set throws and leaves the outside file byte-identical', () => {
    const { root, outside } = planted();
    const before = fs.readFileSync(outside, 'utf8');
    expect(() => set(root, 'mode', 'platform-aware')).toThrow(UnsafePathError);
    expect(fs.readFileSync(outside, 'utf8')).toBe(before);
  });

  it('set writes pretty JSON plus a newline, with no temp file left behind', () => {
    const root = tmpRoot();
    set(root, 'mode', 'platform-agnostic');
    expect(fs.readFileSync(configPath(root), 'utf8')).toBe('{\n  "mode": "platform-agnostic"\n}\n');
    expect(fs.readdirSync(path.dirname(configPath(root)))).toEqual(['config.json']);
  });

  // #342: the walker never reaches a prototype, whoever calls it.
  describe('prototype segments', () => {
    const { ForbiddenSegmentError } = require('../../../src/util/own-key');

    it.each(['__proto__.polluted342', 'constructor.prototype.polluted342', 'prototype'])(
      'set(%s) throws ForbiddenSegmentError and pollutes nothing',
      (key) => {
        const root = tmpRoot();
        expect(() => set(root, key, 'x')).toThrow(ForbiddenSegmentError);
        expect({}.polluted342).toBeUndefined();
        expect(fs.existsSync(configPath(root))).toBe(false);
      }
    );

    it('unset(__proto__) throws ForbiddenSegmentError and leaves the file alone', () => {
      const root = tmpRoot();
      set(root, 'mode', 'platform-aware');
      const before = fs.readFileSync(configPath(root), 'utf8');
      expect(() => unset(root, '__proto__')).toThrow(ForbiddenSegmentError);
      expect(fs.readFileSync(configPath(root), 'utf8')).toBe(before);
    });

    it('get(__proto__) throws ForbiddenSegmentError', () => {
      const root = tmpRoot();
      set(root, 'mode', 'platform-aware');
      expect(() => get(root, '__proto__')).toThrow(ForbiddenSegmentError);
    });
  });
});
