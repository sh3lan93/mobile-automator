'use strict';

// #379: the aware setup guide told the agent to set `engine: legacy` for a
// whole class of apps without looking at the element list first. Both variants
// now give the same check. Guide content has no include mechanism, so the check
// is written twice; this holds the copies together.

const { emitGuide } = require('../../src/guide/emitter');
const { headings, requireSection } = require('./markdown');

const MODES = ['platform-aware', 'platform-agnostic'];
const HEADING = 'Device engine (check once a device is connected)';
const SWITCH = 'glight config set engine legacy';
const SWITCH_BLOCK = `\`\`\`\n${SWITCH}\n\`\`\``;

// The section number differs between the variants, so find it by its title.
function engineSection(mode) {
  const out = emitGuide('setup', { mode });
  // A second switch command anywhere in the guide could bypass the check.
  if (out.split(SWITCH).length !== 2) {
    throw new Error(`setup (${mode}): expected exactly one \`${SWITCH}\``);
  }
  const found = headings(out).find((h) => h.text.replace(/^\d+\. /, '') === HEADING);
  return requireSection(out, found ? `## ${found.text}` : `## ${HEADING}`, `setup (${mode})`);
}

// Everything before the switch command: what the agent does before it decides.
const beforeSwitch = (section) => section.split(SWITCH_BLOCK)[0].trim();

// The shared check is the last paragraph before the command; the aware variant
// puts its Android limit in front of it.
const checkText = (section) => beforeSwitch(section).split('\n\n').pop();

// The first two sentences after the switch command: verify it helped, and
// switch back when it did not.
const recheckText = (section) => section.split(SWITCH_BLOCK)[1].trim().split('. ').slice(0, 2).join('. ');

describe('setup guide — check the element list before switching the engine', () => {
  for (const mode of MODES) {
    it(`${mode} keeps the default and runs the check before the only switch command`, () => {
      const check = checkText(engineSection(mode));
      expect(check).toMatch(/^Leave `engine` at its default unless/);
      expect(check).toContain('`glight elements`');
    });

    it(`${mode} re-runs the check after switching, and switches back when nothing improved`, () => {
      const recheck = recheckText(engineSection(mode));
      expect(recheck).toContain('then run `glight elements` again');
      expect(recheck).toMatch(/If nothing improved, switch back with `glight config set engine mobilecli`/);
    });
  }

  it('both variants give the same check and the same re-check', () => {
    const [aware, agnostic] = MODES.map(engineSection);
    expect(checkText(aware)).toBe(checkText(agnostic));
    expect(recheckText(aware)).toBe(recheckText(agnostic));
  });

  it('platform-aware limits the check to Android before the switch command', () => {
    const [limit] = beforeSwitch(engineSection('platform-aware')).split('\n\n');
    expect(limit).toMatch(/on Android only/);
  });

  it('platform-agnostic has nothing but the check before the switch command', () => {
    const section = engineSection('platform-agnostic');
    expect(beforeSwitch(section)).toBe(checkText(section));
  });

  it('platform-aware does not list Compose as needing the legacy engine', () => {
    expect(engineSection('platform-aware')).not.toMatch(/\bCompose\b/i);
  });
});
