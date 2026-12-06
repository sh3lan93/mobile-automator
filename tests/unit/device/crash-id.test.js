'use strict';

// #371: `glight crash get <id>` forwards the id to the engine, which reads an
// iOS-simulator report from a directory by that name. crashIdRefusal accepts
// only a single path segment the engine could have listed itself.

const fs = require('fs');
const path = require('path');

const { crashIdRefusal } = require('../../../src/device/crash-model');

const FIXTURE = path.join(
  __dirname,
  '../../fixtures/device/mobile-mcp-1.0.13/android-default.crashes.txt'
);

describe('crashIdRefusal rejects', () => {
  const cases = [
    ['a forward slash', 'a/b', /separator/],
    ['a backslash with dot-dot', '..\\x', /separator/],
    ['an absolute path', '/abs', /separator/],
    ['a lone dot', '.', /dot/],
    ['a dot-dot', '..', /dot/],
    ['an empty string', '', /empty/],
    ['a NUL', 'a\u0000b', /control/],
    ['a newline', 'a\nb', /control/],
    ['a DEL', 'a\u007fb', /control/],
    ['a C1 control', 'a\u0085b', /control/],
    ['a leading dash', '-x', /dash/],
    ['a flag-shaped id', '--help', /dash/],
    ['256 ASCII bytes', 'a'.repeat(256), /255 bytes/],
    // 128 chars, 256 bytes: counted in bytes, not characters.
    ['under 255 characters but over 255 bytes', 'é'.repeat(128), /255 bytes/],
  ];

  it.each(cases)('%s', (_name, id, reason) => {
    const r = crashIdRefusal(id);
    expect(typeof r).toBe('string');
    expect(r).toMatch(reason);
  });

  it.each([[undefined], [null], [42], [{}], [['a']]])('a non-string (%p)', (id) => {
    expect(crashIdRefusal(id)).toMatch(/string|empty/);
  });
});

describe('crashIdRefusal accepts', () => {
  const fixtureIds = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')).map((c) => c.id);

  it('the fixture holds ids to check', () => {
    expect(fixtureIds.length).toBeGreaterThan(0);
  });

  it.each(fixtureIds.map((id) => [id]))('the Android engine id %s', (id) => {
    expect(crashIdRefusal(id)).toBeNull();
  });

  it.each([
    ['MyApp-2026-10-25-175748.ips'],
    ['My App-2026-10-25-175748.ips'],
    ['ExcUserFault_MyApp-2026-10-25-175748.ips'],
    ['JetsamEvent-2026-10-25-175748.ips'],
    ['a..b.ips'],
    ['Ünïcødé-app-2026.ips'],
    ['a'.repeat(255)],
  ])('the report name %s', (id) => {
    expect(crashIdRefusal(id)).toBeNull();
  });

  it('exactly 255 bytes with multibyte characters', () => {
    const id = 'é'.repeat(127) + 'a';
    expect(Buffer.byteLength(id, 'utf8')).toBe(255);
    expect(crashIdRefusal(id)).toBeNull();
  });
});
