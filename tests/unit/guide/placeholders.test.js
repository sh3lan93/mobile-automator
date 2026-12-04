'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { interpolate, PLACEHOLDER_KEYS, FALLBACK } = require('../../../src/guide/placeholders');

function tmpProject(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-ph-'));
  if (config) {
    const dir = path.join(root, '.mobile-automator');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config, null, 2));
  }
  return root;
}

describe('guide/placeholders', () => {
  it('exports a placeholder -> config-key map for downstream slices', () => {
    expect(PLACEHOLDER_KEYS).toBeDefined();
    expect(typeof PLACEHOLDER_KEYS).toBe('object');
    // a few representative keys must be present
    for (const k of ['project_name', 'app_package', 'environments', 'protected_directories']) {
      expect(Object.prototype.hasOwnProperty.call(PLACEHOLDER_KEYS, k)).toBe(true);
    }
  });

  it('fills tokens from config (flat agnostic shape)', () => {
    const root = tmpProject({
      mode: 'platform-agnostic',
      project_name: 'Acme',
      business_domain: 'banking',
      business_critical_paths: ['login', 'transfer'],
      loading_indicators: 'a spinner',
      protected_directories: ['app/src'],
    });
    const out = interpolate('{{project_name}} / {{business_domain}}', { projectRoot: root, mode: 'platform-agnostic' });
    expect(out).toBe('Acme / banking');
  });

  it('joins array-valued config into a comma list', () => {
    const root = tmpProject({
      mode: 'platform-agnostic',
      business_critical_paths: ['login', 'transfer', 'logout'],
      protected_directories: ['a', 'b'],
    });
    expect(interpolate('{{business_critical_paths}}', { projectRoot: root, mode: 'platform-agnostic' }))
      .toBe('login, transfer, logout');
    expect(interpolate('{{protected_directories}}', { projectRoot: root, mode: 'platform-agnostic' }))
      .toBe('a, b');
  });

  it('app_package resolves from android_package or ios_bundle_id', () => {
    const androidRoot = tmpProject({ mode: 'platform-aware', android_package: 'com.x.android' });
    expect(interpolate('{{app_package}}', { projectRoot: androidRoot, mode: 'platform-aware' }))
      .toBe('com.x.android');

    const iosRoot = tmpProject({ mode: 'platform-aware', ios_bundle_id: 'com.x.ios' });
    expect(interpolate('{{app_package}}', { projectRoot: iosRoot, mode: 'platform-aware' }))
      .toBe('com.x.ios');
  });

  it('reads nested app.* / knowledge.* config shape (setup.toml shape)', () => {
    const root = tmpProject({
      mode: 'platform-aware',
      app: { android_package: 'com.nested.app' },
      knowledge: { project_name: 'NestedName' },
    });
    expect(interpolate('{{project_name}}', { projectRoot: root, mode: 'platform-aware' })).toBe('NestedName');
    expect(interpolate('{{app_package}}', { projectRoot: root, mode: 'platform-aware' })).toBe('com.nested.app');
  });

  it('uses the fallback for missing keys and leaves no {{ token behind', () => {
    const root = tmpProject(null); // no config at all
    const tpl = '{{project_name}} {{architecture}} {{build_command}} {{app_package}} {{additional_resources}}';
    const out = interpolate(tpl, { projectRoot: root, mode: 'platform-aware' });
    expect(out).not.toContain('{{');
    expect(out).toContain(FALLBACK);
  });

  // The unset rendering must carry no parentheses of its own — the prose
  // supplies them where they belong. A self-parenthesizing fallback rendered
  // `the app package ((not configured …))` at every appositive slot.
  it('renders an unset value slot without parentheses of its own', () => {
    const root = tmpProject({});
    const out = interpolate('the app package ({{app_package}})', {
      projectRoot: root,
      mode: 'platform-aware',
    });
    expect(out).not.toContain('((');
    expect(out).toBe('the app package (not configured — mauto config set android_package)');
  });

  // The old fallback said `mauto config set <key>` with `<key>` left literal,
  // so it never named the key that was actually missing.
  it('names the config key to set rather than a literal <key>', () => {
    const root = tmpProject({});
    const out = interpolate('{{build_command}}', { projectRoot: root, mode: 'platform-aware' });
    expect(out).toBe('not configured — mauto config set build_command');
    expect(out).not.toContain('<key>');
  });

  // Optional slots are additive prose: with nothing to add, the correct
  // rendering is nothing. Previously the note was jammed onto the prior word
  // (`the \`mauto\` CLI(not configured …).`).
  it('renders optional tails and sections as empty when unset', () => {
    const root = tmpProject({});
    const opts = { projectRoot: root, mode: 'platform-aware' };
    expect(interpolate('the `mauto` CLI{{automation_extras}}.', opts)).toBe('the `mauto` CLI.');
    expect(interpolate('{{additional_resources}}', opts)).toBe('');
  });

  it('still applies an optional value (with its prefix) when one IS configured', () => {
    const root = tmpProject({ automation_extras: ', plus adb', additional_resources: '- extra doc' });
    const opts = { projectRoot: root, mode: 'platform-aware' };
    expect(interpolate('the `mauto` CLI{{automation_extras}}.', opts)).toBe('the `mauto` CLI, plus adb.');
    expect(interpolate('{{additional_resources}}', opts)).toBe('\n- extra doc');
  });

  it('never leaves a {{ token for any known placeholder, even with empty config', () => {
    const root = tmpProject({});
    const tpl = Object.keys(PLACEHOLDER_KEYS).map((k) => `{{${k}}}`).join(' ');
    const out = interpolate(tpl, { projectRoot: root, mode: 'platform-aware' });
    expect(out).not.toContain('{{');
  });

  // #424: a config value that is itself a sentence ("A rich-text editor.")
  // dropped into prose that ends the sentence after the token rendered `..`.
  describe('sentence punctuation after a token (#424)', () => {
    const tpl = 'Understands the project\'s UI patterns and {{business_domain}}.';

    it('collapses the template period when the value already ends with a period', () => {
      const root = tmpProject({ business_domain: 'A rich-text editor.' });
      expect(interpolate(tpl, { projectRoot: root })).toBe(
        'Understands the project\'s UI patterns and A rich-text editor.',
      );
    });

    it('collapses the template period after a value ending with ? or !', () => {
      const q = tmpProject({ business_domain: 'banking?' });
      expect(interpolate('{{business_domain}}.', { projectRoot: q })).toBe('banking?');
      const e = tmpProject({ business_domain: 'banking!' });
      expect(interpolate('{{business_domain}}.', { projectRoot: e })).toBe('banking!');
    });

    it('keeps the template period when the value has no terminal punctuation', () => {
      const root = tmpProject({ business_domain: 'banking' });
      expect(interpolate(tpl, { projectRoot: root })).toBe(
        'Understands the project\'s UI patterns and banking.',
      );
    });

    it('leaves a value ending with a period alone when the template has none after it', () => {
      const root = tmpProject({ business_domain: 'A rich-text editor.' });
      expect(interpolate('{{business_domain}} and more', { projectRoot: root })).toBe(
        'A rich-text editor. and more',
      );
    });

    it('never consumes the template period after fallback text', () => {
      const root = tmpProject({});
      expect(interpolate('{{business_domain}}.', { projectRoot: root })).toBe(
        'not configured — mauto config set business_domain.',
      );
    });
  });

  // #424: a key set to [] is configured (the user said "none"), not unset.
  describe('empty list values (#424)', () => {
    it('renders a key set to an empty list as none', () => {
      const root = tmpProject({ protected_directories: [] });
      expect(interpolate('{{protected_directories}}', { projectRoot: root })).toBe('none');
    });

    it('keeps the fallback when the key is absent', () => {
      const root = tmpProject({});
      expect(interpolate('{{protected_directories}}', { projectRoot: root })).toBe(
        'not configured — mauto config set protected_directories',
      );
    });

    it('still treats an empty string as unset', () => {
      const root = tmpProject({ project_name: '' });
      expect(interpolate('{{project_name}}', { projectRoot: root })).toBe(
        'not configured — mauto config set project_name',
      );
    });

    it('renders an optional slot set to an empty list as nothing', () => {
      const root = tmpProject({ automation_extras: [] });
      expect(interpolate('the `mauto` CLI{{automation_extras}}.', { projectRoot: root })).toBe(
        'the `mauto` CLI.',
      );
    });

    it('comma-joins an array even for a slot not marked join', () => {
      const root = tmpProject({ loading_indicators: ['a spinner', 'a skeleton'] });
      expect(interpolate('{{loading_indicators}}', { projectRoot: root })).toBe('a spinner, a skeleton');
    });
  });

  it('replaces unknown {{tokens}} too so no token can survive', () => {
    const root = tmpProject({});
    const out = interpolate('{{totally_unknown_token}}', { projectRoot: root, mode: 'platform-aware' });
    expect(out).not.toContain('{{');
  });
});
