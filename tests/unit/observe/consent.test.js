'use strict';

const path = require('path');

const consent = require('../../../src/observe/consent');

describe('consentPath', () => {
  const homedir = () => '/home/dev';

  it('uses XDG_CONFIG_HOME when it is absolute', () => {
    expect(consent.consentPath({ env: { XDG_CONFIG_HOME: '/xdg/config' }, homedir }))
      .toBe(path.join('/xdg/config', 'glight', 'telemetry-consent.json'));
  });

  it('ignores a relative XDG_CONFIG_HOME, as the XDG spec requires', () => {
    expect(consent.consentPath({ env: { XDG_CONFIG_HOME: 'relative/config' }, homedir }))
      .toBe(path.join('/home/dev', '.config', 'glight', 'telemetry-consent.json'));
  });

  it('falls back to ~/.config under the injected home directory', () => {
    expect(consent.consentPath({ env: {}, homedir }))
      .toBe(path.join('/home/dev', '.config', 'glight', 'telemetry-consent.json'));
    expect(consent.consentPath({ env: { XDG_CONFIG_HOME: '' }, homedir }))
      .toBe(path.join('/home/dev', '.config', 'glight', 'telemetry-consent.json'));
  });
});

// #485: where 1.x kept the record. Exported for the migrate verb; nothing
// reads consent from it.
describe('previousConsentPath', () => {
  const homedir = () => '/home/dev';

  it('is the same file under the 1.x per-user directory', () => {
    expect(consent.previousConsentPath({ env: { XDG_CONFIG_HOME: '/xdg/config' }, homedir }))
      .toBe(path.join('/xdg/config', 'mauto', 'telemetry-consent.json'));
    expect(consent.previousConsentPath({ env: {}, homedir }))
      .toBe(path.join('/home/dev', '.config', 'mauto', 'telemetry-consent.json'));
    expect(consent.previousConsentPath({ env: { XDG_CONFIG_HOME: 'relative/config' }, homedir }))
      .toBe(path.join('/home/dev', '.config', 'mauto', 'telemetry-consent.json'));
  });
});

describe('the per-user consent record (#348)', () => {
  const fs = require('fs');
  const os = require('os');
  const { userConfigEnv } = require('../../helpers/user-config');

  const project = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glight-consent-'));
  const readRecord = (env) => JSON.parse(fs.readFileSync(consent.consentPath({ env }), 'utf8'));
  const plant = (env, text) => {
    const file = consent.consentPath({ env });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  it('round-trips a grant, keyed by the realpath, as pretty JSON with a trailing newline', () => {
    const env = userConfigEnv();
    const root = project();
    expect(consent.hasLocalConsent(root, { env })).toBe(false);
    consent.setLocalConsent(root, true, { env });
    expect(consent.hasLocalConsent(root, { env })).toBe(true);
    const expected = { projects: { [fs.realpathSync(root)]: true } };
    expect(fs.readFileSync(consent.consentPath({ env }), 'utf8')).toBe(`${JSON.stringify(expected, null, 2)}\n`);
  });

  it('gives a project reached through a symlink the same key as its realpath', () => {
    const env = userConfigEnv();
    const root = project();
    const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-consent-link-')), 'checkout');
    fs.symlinkSync(root, link);
    consent.setLocalConsent(link, true, { env });
    expect(Object.keys(readRecord(env).projects)).toEqual([fs.realpathSync(root)]);
    expect(consent.hasLocalConsent(root, { env })).toBe(true);
    expect(consent.hasLocalConsent(link, { env })).toBe(true);
  });

  it('withdraws only that project, keeping every other project\'s record', () => {
    const env = userConfigEnv();
    const a = project();
    const b = project();
    consent.setLocalConsent(a, true, { env });
    consent.setLocalConsent(b, true, { env });
    consent.setLocalConsent(a, false, { env });
    expect(consent.hasLocalConsent(a, { env })).toBe(false);
    expect(consent.hasLocalConsent(b, { env })).toBe(true);
    expect(readRecord(env).projects).toEqual({ [fs.realpathSync(b)]: true });
  });

  // #485: no fallback. A record 1.x left under the previous per-user
  // directory is not consent here; `migrate` copies it, nothing reads it.
  it('does not read a record under the previous per-user directory', () => {
    const env = userConfigEnv();
    const root = project();
    const previous = consent.previousConsentPath({ env });
    fs.mkdirSync(path.dirname(previous), { recursive: true, mode: 0o700 });
    fs.writeFileSync(previous, JSON.stringify({ projects: { [fs.realpathSync(root)]: true } }), { mode: 0o600 });
    expect(consent.hasLocalConsent(root, { env })).toBe(false);
  });

  it('never creates a file just to record "no"', () => {
    const env = userConfigEnv();
    consent.setLocalConsent(project(), false, { env });
    expect(fs.existsSync(path.join(env.XDG_CONFIG_HOME, 'glight'))).toBe(false);
  });

  it.each([
    ['a corrupt file', '{ not json'],
    ['a top-level array', '[]'],
    ['projects that is an array', '{"projects": []}'],
    ['projects that is null', '{"projects": null}'],
    ['no projects at all', '{}'],
  ])('fails closed on %s', (_label, text) => {
    const env = userConfigEnv();
    const root = project();
    plant(env, text);
    expect(consent.hasLocalConsent(root, { env })).toBe(false);
  });

  it.each([['the string "true"', 'true'], ['the number 1', 1], ['an object', {}]])(
    'reads %s as no consent: only a literal true counts',
    (_label, value) => {
      const env = userConfigEnv();
      const root = project();
      plant(env, JSON.stringify({ projects: { [fs.realpathSync(root)]: value } }));
      expect(consent.hasLocalConsent(root, { env })).toBe(false);
    }
  );

  it.each([
    ['a corrupt file', '{ not json'],
    ['a top-level array', '[]'],
    // The quiet one: an array accepts the key, and JSON.stringify then drops it.
    ['projects that is an array', '{"projects": []}'],
    ['projects that is null', '{"projects": null}'],
    ['no projects at all', '{}'],
  ])('replaces %s when consent is granted', (_label, text) => {
    const env = userConfigEnv();
    const root = project();
    plant(env, text);
    consent.setLocalConsent(root, true, { env });
    expect(readRecord(env)).toEqual({ projects: { [fs.realpathSync(root)]: true } });
    expect(consent.hasLocalConsent(root, { env })).toBe(true);
  });

  it('never throws from hasLocalConsent, even when the home directory cannot be found', () => {
    const homedir = () => {
      throw new Error('no home');
    };
    expect(consent.hasLocalConsent(project(), { env: {}, homedir })).toBe(false);
  });

  it('leaves the per-user dir 0700 and the file 0600, without touching the parent dir', () => {
    const env = userConfigEnv();
    fs.chmodSync(env.XDG_CONFIG_HOME, 0o755);
    // An existing, looser glight dir is tightened, not just a new one created.
    fs.mkdirSync(path.join(env.XDG_CONFIG_HOME, 'glight'), { mode: 0o755 });
    fs.chmodSync(path.join(env.XDG_CONFIG_HOME, 'glight'), 0o755);
    consent.setLocalConsent(project(), true, { env });
    const mode = (p) => fs.statSync(p).mode & 0o777;
    expect(mode(path.join(env.XDG_CONFIG_HOME, 'glight'))).toBe(0o700);
    expect(mode(consent.consentPath({ env }))).toBe(0o600);
    expect(mode(env.XDG_CONFIG_HOME)).toBe(0o755);
  });

  it('lets a write failure propagate, so the verb fails visibly', () => {
    // XDG_CONFIG_HOME names a regular file: the glight dir cannot be created.
    const blocker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-consent-blk-')), 'not-a-dir');
    fs.writeFileSync(blocker, '');
    expect(() => consent.setLocalConsent(project(), true, { env: { XDG_CONFIG_HOME: blocker } }))
      .toThrow(expect.objectContaining({ code: 'ENOTDIR' }));
  });

  // Outside every project, both sides use safe-fs's user-leaf rule (#348):
  // O_NOFOLLOW, a regular file owned by this user, a capped read.
  describe('the user-leaf rule', () => {
    const granted = (root) => JSON.stringify({ projects: { [fs.realpathSync(root)]: true } });
    const elsewhere = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glight-consent-out-'));

    it('reads a regular record, so every refusal below is a refusal and not a broken reader', () => {
      const env = userConfigEnv();
      const root = project();
      plant(env, granted(root));
      expect(consent.hasLocalConsent(root, { env })).toBe(true);
    });

    it('reads a consent file that is a symlink as no consent, even to a granting record', () => {
      const env = userConfigEnv();
      const root = project();
      const outside = path.join(elsewhere(), 'record.json');
      fs.writeFileSync(outside, granted(root));
      const file = consent.consentPath({ env });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.symlinkSync(outside, file);
      expect(consent.hasLocalConsent(root, { env })).toBe(false);
    });

    it('reads a file past CONSENT_MAX_BYTES as no consent', () => {
      const env = userConfigEnv();
      const root = project();
      const record = granted(root);
      plant(env, record + ' '.repeat(consent.CONSENT_MAX_BYTES - record.length + 1));
      expect(consent.hasLocalConsent(root, { env })).toBe(false);
      // The control: at the cap exactly it still reads.
      plant(env, record + ' '.repeat(consent.CONSENT_MAX_BYTES - record.length));
      expect(consent.hasLocalConsent(root, { env })).toBe(true);
    });

    it("reads another user's file as no consent", () => {
      const env = userConfigEnv();
      const root = project();
      plant(env, granted(root));
      expect(consent.hasLocalConsent(root, { env, getuid: () => process.getuid() + 1 })).toBe(false);
    });

    it('replaces a symlink planted at the record on a write, leaving its target untouched', () => {
      const env = userConfigEnv();
      const root = project();
      const outside = path.join(elsewhere(), 'secret.txt');
      fs.writeFileSync(outside, 'SECRET-CANARY');
      const file = consent.consentPath({ env });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.symlinkSync(outside, file);

      consent.setLocalConsent(root, true, { env });

      expect(fs.readFileSync(outside, 'utf8')).toBe('SECRET-CANARY');
      expect(fs.lstatSync(file).isSymbolicLink()).toBe(false);
      expect(readRecord(env)).toEqual({ projects: { [fs.realpathSync(root)]: true } });
    });
  });

  it('never consults a consent-shaped file planted inside the repository', () => {
    const env = userConfigEnv();
    const root = project();
    const record = JSON.stringify({ projects: { [fs.realpathSync(root)]: true } });
    for (const rel of [['.session', 'telemetry-consent.json'], ['telemetry-consent.json']]) {
      const file = path.join(root, '.glight', ...rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, record);
    }
    expect(consent.hasLocalConsent(root, { env })).toBe(false);
  });
});

// #488: `glight migrate` carries a project's recorded consent over from the
// 1.x per-user file. Only this project's entry, and never over an entry the
// new file already has.
describe('copyLocalConsent (#488)', () => {
  const fs = require('fs');
  const os = require('os');
  const { userConfigEnv } = require('../../helpers/user-config');

  const project = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-consent-copy-')));
  const plantAt = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const plantPrevious = (env, projects) =>
    plantAt(consent.previousConsentPath({ env }), JSON.stringify({ projects }));
  const current = (env) => JSON.parse(fs.readFileSync(consent.consentPath({ env }), 'utf8'));

  it("copies this project's entry and no other project's", () => {
    const env = userConfigEnv();
    const root = project();
    const other = project();
    plantPrevious(env, { [root]: true, [other]: true });

    expect(consent.copyLocalConsent(root, { env })).toBe('copied');

    expect(current(env)).toEqual({ projects: { [root]: true } });
    expect(consent.hasLocalConsent(root, { env })).toBe(true);
    expect(consent.hasLocalConsent(other, { env })).toBe(false);
  });

  it('keeps the entries the new file already has for other projects', () => {
    const env = userConfigEnv();
    const root = project();
    const other = project();
    consent.setLocalConsent(other, true, { env });
    plantPrevious(env, { [root]: true });

    expect(consent.copyLocalConsent(root, { env })).toBe('copied');
    expect(current(env)).toEqual({ projects: { [other]: true, [root]: true } });
  });

  it('never deletes or rewrites the previous file', () => {
    const env = userConfigEnv();
    const root = project();
    plantPrevious(env, { [root]: true });
    const before = fs.readFileSync(consent.previousConsentPath({ env }), 'utf8');

    consent.copyLocalConsent(root, { env });

    expect(fs.readFileSync(consent.previousConsentPath({ env }), 'utf8')).toBe(before);
  });

  it('is absent when the previous file has no entry for this project, and creates nothing', () => {
    const env = userConfigEnv();
    const root = project();
    expect(consent.copyLocalConsent(root, { env })).toBe('absent');

    plantPrevious(env, { [project()]: true });
    expect(consent.copyLocalConsent(root, { env })).toBe('absent');
    expect(fs.existsSync(consent.consentPath({ env }))).toBe(false);
  });

  it('copies only an own `true`: a hand-edited truthy value is not consent', () => {
    const env = userConfigEnv();
    const root = project();
    plantPrevious(env, { [root]: 'true' });
    expect(consent.copyLocalConsent(root, { env })).toBe('absent');
    expect(fs.existsSync(consent.consentPath({ env }))).toBe(false);
  });

  it('is already_present when the new file has the entry, and leaves the file byte for byte', () => {
    const env = userConfigEnv();
    const root = project();
    plantPrevious(env, { [root]: true });
    // Not the layout setLocalConsent writes, so any rewrite would show.
    const compact = JSON.stringify({ projects: { [root]: true } });
    plantAt(consent.consentPath({ env }), compact);

    expect(consent.copyLocalConsent(root, { env })).toBe('already_present');
    expect(fs.readFileSync(consent.consentPath({ env }), 'utf8')).toBe(compact);
  });

  it('never overwrites an entry of another value already in the new file', () => {
    const env = userConfigEnv();
    const root = project();
    plantPrevious(env, { [root]: true });
    const edited = JSON.stringify({ projects: { [root]: false } });
    plantAt(consent.consentPath({ env }), edited);

    expect(consent.copyLocalConsent(root, { env })).toBe('already_present');
    expect(fs.readFileSync(consent.consentPath({ env }), 'utf8')).toBe(edited);
    expect(consent.hasLocalConsent(root, { env })).toBe(false);
  });

  it('is already_present with no previous file at all', () => {
    const env = userConfigEnv();
    const root = project();
    consent.setLocalConsent(root, true, { env });
    expect(consent.copyLocalConsent(root, { env })).toBe('already_present');
  });

  it('reads the previous file under the same leaf rule: a link or an oversized file is no entry', () => {
    const env = userConfigEnv();
    const root = project();
    const real = path.join(env.XDG_CONFIG_HOME, 'elsewhere.json');
    plantAt(real, JSON.stringify({ projects: { [root]: true } }));
    fs.mkdirSync(path.dirname(consent.previousConsentPath({ env })), { recursive: true });
    fs.symlinkSync(real, consent.previousConsentPath({ env }));
    expect(consent.copyLocalConsent(root, { env })).toBe('absent');

    fs.unlinkSync(consent.previousConsentPath({ env }));
    plantAt(
      consent.previousConsentPath({ env }),
      JSON.stringify({ projects: { [root]: true }, pad: 'x'.repeat(consent.CONSENT_MAX_BYTES) })
    );
    expect(consent.copyLocalConsent(root, { env })).toBe('absent');
  });
});
