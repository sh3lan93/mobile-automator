'use strict';

// #452: an agent replays the tree `glight run` executes, not the raw file. The
// execute guide loads the scenario through `glight validate --expanded` and says
// how to replay and record a subscenario call; the generate guide reads a
// subscenario the same way. Guide content has no include mechanism, so each
// variant carries the text; this holds both to it.

const { emitGuide } = require('../../src/guide/emitter');

const MODES = ['platform-aware', 'platform-agnostic'];

describe('guides replay the expanded scenario (#452)', () => {
  for (const mode of MODES) {
    describe(mode, () => {
      const execute = emitGuide('execute', { mode });
      const generate = emitGuide('generate', { mode });

      it('execute loads the scenario with validate --expanded and runs data.scenario', () => {
        expect(execute).toContain('`glight validate <path> --expanded`');
        expect(execute).toContain('Execute from `data.scenario`, not from the raw file');
        expect(execute).not.toMatch(/Read the (JSON scenario file|scenario JSON)/);
      });

      it('execute handles a failed validate right after loading, before reading any field of data.scenario', () => {
        // validate's schema already refuses a missing or unknown $schema_version;
        // a version step between the load and the ok:false check would halt on a
        // failed validate with a misleading error instead of validate's own.
        const load = execute.indexOf('`glight validate <path> --expanded`');
        const failed = execute.indexOf('If `validate` itself fails (`ok: false`)');
        expect(load).toBeGreaterThan(-1);
        expect(failed).toBeGreaterThan(load);
        expect(execute.slice(load, failed)).not.toContain('$schema_version');
      });

      it('execute says how to replay and record a subscenario call', () => {
        expect(execute).toContain('**4.4 Subscenario call (`run_scenario`)**');
        expect(execute).toContain('`glight result add-step --step-id <its expanded id>`');
        expect(execute).toContain('`glight result add-assertion --assertion-id <its expanded id> --step-id <its expanded after_step>`');
        expect(execute).toContain('`--capture <call id>.<name>=<value>`');
      });

      it('execute tells how to finish a call the runner left pending at a sub-step', () => {
        expect(execute).toContain('For a subscenario call the hint names that sub-step by its expanded id');
      });

      it('generate reads a subscenario through validate --expanded, not its raw file', () => {
        expect(generate).toContain('`glight validate <its file> --expanded` (`data.subscenario`');
        expect(generate).not.toContain("read the subscenario's `steps` from its `file`");
      });
    });
  }
});
