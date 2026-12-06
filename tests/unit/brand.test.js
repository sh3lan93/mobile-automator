'use strict';

const brand = require('../../src/brand');

describe('brand', () => {
  test('the current names', () => {
    expect(brand.PACKAGE_NAME).toBe('glight-cli');
    expect(brand.CLI_NAME).toBe('glight');
    expect(brand.DAEMON_NAME).toBe('glight-session-daemon');
    expect(brand.USER_DIRNAME).toBe('glight');
    expect(brand.ENV_PREFIX).toBe('GLIGHT_');
  });

  test('envName prefixes the suffix', () => {
    expect(brand.envName('TIMEOUT_SCALE')).toBe('GLIGHT_TIMEOUT_SCALE');
  });

  test('readEnv reads only the new name', () => {
    expect(brand.readEnv('LOG_LEVEL', { GLIGHT_LOG_LEVEL: 'debug' })).toBe('debug');
    expect(brand.readEnv('LOG_LEVEL', { MAUTO_LOG_LEVEL: 'debug' })).toBeUndefined();
  });

  test('readEnv defaults to process.env and tolerates a missing env', () => {
    const name = brand.envName('BRAND_TEST_PROBE');
    process.env[name] = 'x';
    try {
      expect(brand.readEnv('BRAND_TEST_PROBE')).toBe('x');
    } finally {
      delete process.env[name];
    }
    expect(brand.readEnv('LOG_LEVEL', null)).toBeUndefined();
  });

  test('previousEnvNamesSet lists old-named variables, sorted', () => {
    expect(brand.previousEnvNamesSet({ MAUTO_RUN_ID: '1', MAUTO_LOG_DIR: '/x', PATH: '/bin' }))
      .toEqual(['MAUTO_LOG_DIR', 'MAUTO_RUN_ID']);
    expect(brand.previousEnvNamesSet({ GLIGHT_RUN_ID: '1' })).toEqual([]);
  });

  test('currentEnvName gives an old-named variable its current name', () => {
    expect(brand.currentEnvName('MAUTO_TIMEOUT_SCALE')).toBe('GLIGHT_TIMEOUT_SCALE');
    expect(brand.currentEnvName('MAUTO_SESSION_PROJECT_ROOT')).toBe('GLIGHT_SESSION_PROJECT_ROOT');
  });

  test('PREVIOUS is frozen and holds the 1.x names', () => {
    expect(Object.isFrozen(brand.PREVIOUS)).toBe(true);
    expect(brand.PREVIOUS).toEqual({
      PACKAGE_NAME: 'mobile-automator',
      CLI_NAME: 'mauto',
      DAEMON_NAME: 'mauto-session-daemon',
      USER_DIRNAME: 'mauto',
      ENV_PREFIX: 'MAUTO_',
    });
  });

  // #486, #487: the package and its commands carry the brand names, and
  // nothing else. An extra bin (an alias for a 1.x command) fails here. The
  // command named after the package exists so `npx glight-cli <verb>` works
  // (npx only picks a command by itself when one has the package's name); it
  // runs the same file as `glight`.
  test('package.json is named after the brand and ships exactly the three commands', () => {
    const pkg = require('../../package.json');
    expect(pkg.name).toBe(brand.PACKAGE_NAME);
    expect(pkg.bin).toEqual({
      glight: 'bin/glight.js',
      'glight-cli': 'bin/glight.js',
      'glight-session-daemon': 'bin/glight-session-daemon.js',
    });
    expect(Object.keys(pkg.bin)).toEqual([brand.CLI_NAME, brand.PACKAGE_NAME, brand.DAEMON_NAME]);
    expect(pkg.bin[brand.PACKAGE_NAME]).toBe(pkg.bin[brand.CLI_NAME]);
    for (const file of Object.values(pkg.bin)) {
      expect(require('fs').existsSync(require('path').join(__dirname, '..', '..', file))).toBe(true);
    }
  });

  test('the lockfile lists the same commands as package.json', () => {
    const pkg = require('../../package.json');
    const lock = require('../../package-lock.json');
    expect(lock.packages[''].bin).toEqual(pkg.bin);
  });

  test('the module is a leaf: it requires nothing', () => {
    const source = require('fs').readFileSync(require.resolve('../../src/brand'), 'utf8');
    expect(source).not.toMatch(/\brequire\s*\(/);
  });
});
