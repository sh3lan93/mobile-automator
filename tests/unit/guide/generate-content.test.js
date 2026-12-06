'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { emitGuide } = require('../../../src/guide/emitter');
const { SEMANTIC_ACTIONS } = require('../../../src/device/semantic-press');

function tmpProject(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-gen-'));
  if (config) {
    const dir = path.join(root, '.mobile-automator');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config, null, 2));
  }
  return root;
}

const MCP_TOOL = /\bmobile_[a-z_]+/;

describe('guide emitter — real generate content', () => {
  describe('aware mode', () => {
    let out;
    beforeAll(() => {
      out = emitGuide('generate', { mode: 'platform-aware' });
    });

    it('preserves the Mobile QA Recorder persona', () => {
      expect(out).toMatch(/Mobile QA Recorder/);
    });

    it('preserves the Observer Traits (Regression Spotter / State Detective / Platform-Aware)', () => {
      expect(out).toMatch(/Observer Traits/);
      expect(out).toMatch(/Regression Spotter/);
      expect(out).toMatch(/State Detective/);
      expect(out).toMatch(/Platform-Aware/);
    });

    it('uses the glight verb vocabulary', () => {
      expect(out).toMatch(/glight elements/);
      expect(out).toMatch(/glight tap/);
      expect(out).toMatch(/glight type/);
      expect(out).toMatch(/glight swipe/);
      expect(out).toMatch(/glight press/);
      expect(out).toMatch(/glight screenshot/);
      expect(out).toMatch(/glight devices/);
    });

    it('directs scenario assembly via `glight schema scenario`', () => {
      expect(out).toMatch(/glight schema scenario/);
    });

    it('contains no leaked mobile_* tool name', () => {
      expect(out).not.toMatch(MCP_TOOL);
    });

    it('contains no surviving {{ placeholder token (interpolation + fallback)', () => {
      expect(out).not.toContain('{{');
    });

    it('contains no leftover Gemini framing or ask_user tool', () => {
      expect(out).not.toMatch(/Gemini/);
      expect(out).not.toMatch(/ask_user/);
      expect(out).not.toMatch(/\.gemini\//);
      expect(out).not.toMatch(/GEMINI\.md/);
    });

    it('interpolates config values when a project config exists', () => {
      const root = tmpProject({
        mode: 'platform-aware',
        knowledge: { project_name: 'PaymentsApp' },
        app: { android_package: 'com.acme.payments' },
      });
      const withCfg = emitGuide('generate', { mode: 'platform-aware', projectRoot: root });
      expect(withCfg).toMatch(/PaymentsApp/);
      expect(withCfg).toMatch(/com\.acme\.payments/);
      expect(withCfg).not.toContain('{{');
    });
  });

  describe('agnostic mode', () => {
    let out;
    beforeAll(() => {
      out = emitGuide('generate', { mode: 'platform-agnostic' });
    });

    it('preserves the QA Recorder persona', () => {
      expect(out).toMatch(/QA Recorder/);
    });

    it('preserves Observer Traits (Regression Spotter / State Detective)', () => {
      expect(out).toMatch(/Observer Traits/);
      expect(out).toMatch(/Regression Spotter/);
      expect(out).toMatch(/State Detective/);
    });

    it('uses the glight verb vocabulary', () => {
      expect(out).toMatch(/glight elements/);
      expect(out).toMatch(/glight tap/);
      expect(out).toMatch(/glight schema scenario/);
    });

    it('names every semantic action', () => {
      for (const act of SEMANTIC_ACTIONS) {
        expect(out).toContain(act);
      }
    });

    it('names no OS / OS-specific tooling', () => {
      const FORBIDDEN = [
        /\bAndroid\b/i, /\biOS\b/i, /\badb\b/i, /\bxcrun\b/i, /\bresource[ -]?id\b/i,
        /\bFlutter\b/i, /\bReact[ -]?Native\b/i, /\bKotlin\b/i, /\bCompose\b/i,
        /\bxcode\b/i, /\bsimulator\b/i, /\bemulator\b/i,
      ];
      const violations = FORBIDDEN.filter((p) => p.test(out)).map((p) => p.toString());
      expect(violations).toEqual([]);
    });

    it('contains no leaked mobile_* tool name', () => {
      expect(out).not.toMatch(MCP_TOOL);
    });

    it('contains no surviving {{ placeholder token', () => {
      expect(out).not.toContain('{{');
    });

    it('contains no leftover Gemini framing', () => {
      expect(out).not.toMatch(/Gemini/);
      expect(out).not.toMatch(/ask_user/);
      expect(out).not.toMatch(/\.gemini\//);
    });
  });
});

describe('generate guide — hidden workspace', () => {
  for (const mode of ['platform-aware', 'platform-agnostic']) {
    it(`${mode} names .mobile-automator/ and never the bare name`, () => {
      const out = emitGuide('generate', { mode });
      expect(out).toContain('.mobile-automator/scenarios/');
      expect(out).not.toMatch(/(^|[^.\w])mobile-automator\//m);
    });
  }
});
