'use strict';

// #424: a config value spliced into the middle of a sentence breaks it. An
// empty `protected_directories` rendered "Modify app source code in none.", and
// a `business_domain` that is itself a sentence ("A rich-text editor.")
// rendered "Understands A rich-text editor. and …". These slots must only ever
// fill a label (`**Domain:** {{business_domain}}`) or end a line.

const fs = require('fs');
const path = require('path');
const { emitGuide } = require('../../../src/guide/emitter');
const { requireSection } = require('../../lint/markdown');

const CONTENT = path.join(__dirname, '../../../src/guide/content');
const SENTENCE_VALUED = ['business_domain', 'protected_directories'];
const DONT_LINE = '- Modify app source code, including the protected directories '
  + 'set as `protected_directories` in `.mobile-automator/config.json`.';

describe('the DON\'T line about app source reads the same in every guide (#424)', () => {
  for (const topic of ['generate', 'execute']) {
    for (const mode of ['platform-aware', 'platform-agnostic']) {
      it(`${topic} (${mode})`, () => {
        const out = emitGuide(topic, { mode });
        const dont = requireSection(out, '### DON\'T', `${topic} (${mode})`);
        const line = dont.split('\n').find((l) => /Modify app source code/.test(l));
        expect(line).toBe(DONT_LINE);
      });
    }
  }
});
