'use strict';

// #424: the generate guide must steer an author toward scenarios that replay
// under `mauto run` without an agent.

const { emitGuide } = require('../../../src/guide/emitter');
const { requireSection } = require('../../lint/markdown');

const MODES = ['platform-aware', 'platform-agnostic'];

describe('generate guide — guidance for unattended replay (#424)', () => {
  for (const mode of MODES) {
    describe(mode, () => {
      let out;
      beforeAll(() => {
        out = emitGuide('generate', { mode });
      });

      describe('Auto-Assertion Rule', () => {
        let rule;
        beforeAll(() => {
          rule = requireSection(out, '#### Auto-Assertion Rule', `generate (${mode})`);
        });

        it('does not offer visual_state "loaded" as an auto-assertion', () => {
          expect(rule).not.toMatch(/visual_state:\s*"loaded"/);
          expect(rule).not.toMatch(/"expected_visual_state":\s*"loaded"/);
        });

        it('auto-adds mechanical assertions such as element_exists', () => {
          expect(rule).toContain('element_exists');
          expect(rule).toContain('[auto-generated]');
        });

        it('says visual_state leaves a `mauto run` incomplete (exit 7)', () => {
          expect(rule).toMatch(/visual_state/);
          expect(rule).toMatch(/incomplete/);
          expect(rule).toMatch(/exit 7/);
        });
      });

      describe('Scenarios that replay unattended', () => {
        let body;
        beforeAll(() => {
          body = requireSection(out, '### Scenarios that replay unattended', `generate (${mode})`);
        });

        it('covers fresh and used installs with a conditional step and sub_steps', () => {
          expect(body).toContain('sub_steps');
          expect(body).toContain('element_visible');
          expect(body).toContain('fresh_install');
        });

        it('covers cleanup of created data', () => {
          expect(body).toMatch(/clean up/i);
        });

        it('records a wait_for_element before a type', () => {
          const wait = body.indexOf('wait_for_element');
          expect(wait).toBeGreaterThan(-1);
          expect(body.indexOf('`type`', wait)).toBeGreaterThan(wait);
        });

        it('explains case-insensitive substring target matching and an anchored target_pattern', () => {
          expect(body).toMatch(/case-insensitive/);
          expect(body).toMatch(/contains/);
          expect(body).toContain('target_pattern');
          expect(body).toContain('^Pin$');
        });
      });

      it('the DON\'T line about app source carries no placeholder value', () => {
        const dont = requireSection(out, '### DON\'T', `generate (${mode})`);
        const line = dont.split('\n').find((l) => /Modify app source code/.test(l));
        expect(line).toBe('- Modify app source code, including the protected directories '
          + (mode === 'platform-agnostic'
            ? 'listed under Project Context.'
            : 'set as `protected_directories` in `.mobile-automator/config.json`.'));
      });

      it('places the new section before Save Scenario', () => {
        const section = out.indexOf('### Scenarios that replay unattended');
        const save = out.search(/### \d+\. Save Scenario/);
        expect(section).toBeGreaterThan(-1);
        expect(save).toBeGreaterThan(section);
      });
    });
  }
});
