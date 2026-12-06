'use strict';

const { emitGuide, emitSchema, emitBootstrap } = require('../../../src/guide/emitter');
const { SEMANTIC_ACTIONS } = require('../../../src/device/semantic-press');
const { EXIT } = require('../../../src/output/envelope');

const TOPICS = ['generate', 'execute', 'setup'];
const MODES = ['platform-aware', 'platform-agnostic'];

describe('guide/emitter', () => {
  describe('emitGuide', () => {
    for (const topic of TOPICS) {
      for (const mode of MODES) {
        it(`returns non-empty markdown for ${topic} (${mode})`, () => {
          const out = emitGuide(topic, { mode });
          expect(typeof out).toBe('string');
          expect(out.trim().length).toBeGreaterThan(0);
          expect(out).toContain('glight');
          expect(out).toContain(topic);
        });
      }
    }

    it('defaults mode to platform-aware', () => {
      expect(emitGuide('setup')).toContain('glight');
    });

    it('contains no placeholder tokens', () => {
      for (const topic of TOPICS) {
        for (const mode of MODES) {
          expect(emitGuide(topic, { mode })).not.toContain('{{');
        }
      }
    });

    it('every topic is now fully ported — no "later slice" stub remains', () => {
      for (const topic of TOPICS) {
        for (const mode of MODES) {
          expect(emitGuide(topic, { mode }).toLowerCase()).not.toContain('later slice');
        }
      }
    });

    it('agnostic guides mention every semantic action', () => {
      for (const topic of TOPICS) {
        const out = emitGuide(topic, { mode: 'platform-agnostic' });
        for (const act of SEMANTIC_ACTIONS) {
          expect(out).toContain(act);
        }
      }
    });

    it.each(['nope', 'constructor', '__proto__', 'toString'])('throws on an unknown topic %j', (topic) => {
      expect(() => emitGuide(topic, { mode: 'platform-aware' })).toThrow(/unknown guide topic/);
    });
  });

  describe('emitSchema', () => {
    it('emitSchema(scenario) parses as JSON', () => {
      const s = emitSchema('scenario');
      expect(() => JSON.parse(s)).not.toThrow();
    });

    it('emitSchema(result) parses as JSON', () => {
      const s = emitSchema('result');
      expect(() => JSON.parse(s)).not.toThrow();
    });

    it('emitSchema(subscenario) parses as JSON and names the scenario schema it $refs', () => {
      const s = emitSchema('subscenario');
      const parsed = JSON.parse(s);
      expect(parsed.properties.steps.$ref).toBe('scenario_schema.json#/properties/steps');
    });

    it.each(['bogus', 'constructor', '__proto__', 'toString'])('throws on an unknown schema name %j', (name) => {
      expect(() => emitSchema(name)).toThrow(/unknown schema name/);
    });
  });

  describe('emitBootstrap', () => {
    it('contains the verb list', () => {
      const out = emitBootstrap();
      for (const verb of [
        'elements', 'tap', 'long-press', 'double-tap', 'type', 'swipe', 'press',
        'launch', 'install', 'uninstall', 'open-url', 'orientation', 'screenshot',
        'assert', 'validate', 'result', 'setup', 'config', 'guide', 'schema',
      ]) {
        expect(out).toContain(verb);
      }
    });

    // `glight run` is where execution starts (#284); a verb missing from the
    // map is undiscoverable by an agent that reads only the bootstrap.
    it('lists the unattended runner with its four outcome exit codes', () => {
      const line = emitBootstrap().split('\n').find((l) => l.startsWith('- `glight run` — '));
      expect(line).toBeDefined();
      expect(line).toContain(`exit ${EXIT.OK} passed, ${EXIT.TEST_FAILED} test_failed, ${EXIT.INCOMPLETE} incomplete, ${EXIT.DEVICE} no verdict: an engine timeout or a device failure)`);
    });

    it('states the invariants', () => {
      const out = emitBootstrap().toLowerCase();
      expect(out).toContain('glight guide');
      expect(out).toContain('envelope');
    });

    it('contains no placeholder tokens or leaked mcp tool names', () => {
      const out = emitBootstrap();
      expect(out).not.toContain('{{');
      expect(out).not.toMatch(/\bmobile_[a-z_]+/);
    });
  });
});
