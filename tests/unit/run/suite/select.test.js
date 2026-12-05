'use strict';

// selectScenarios (#438): the paths and tag filters of `mauto suite`, resolved
// to the ordered list of scenarios it runs, every one loaded strict before any
// device work.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { ScenarioValidator } = require('../../../../src/scenario/validator');
const { selectScenarios } = require('../../../../src/run/suite/select');

const validator = new ScenarioValidator();

function scenario(id, tags) {
  return {
    $schema_version: '2.1',
    scenario_id: id,
    name: id,
    description: 'd',
    platform: 'android',
    app_package: 'com.example.app',
    mode: 'platform-agnostic',
    metadata: { app_version: 'debug', environment: 'ci' },
    steps: [{ id: 'launch', action: 'launch_app', description: 'Launch' }],
    assertions: [],
    ...(tags ? { tags } : {}),
  };
}

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-suite-select-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function write(rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}

const select = (paths, opts = {}) => selectScenarios({ validator, projectRoot: root, cwd: root, paths, ...opts });
const ids = (r) => r.selected.map((s) => s.scenario.scenario_id);

test('a file is selected with its scenario, path and hash', () => {
  const file = write('a.json', scenario('a'));
  const r = select(['a.json']);
  expect(r.selected).toEqual([{ scenario: scenario('a'), file, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
});

test('a directory contributes its top-level *.json files sorted by name, not its subdirectories', () => {
  write('flows/b.json', scenario('b'));
  write('flows/a.json', scenario('a'));
  write('flows/notes.md', 'not a scenario');
  write('flows/subscenarios/c.json', scenario('c'));
  expect(ids(select(['flows']))).toEqual(['a', 'b']);
});

test('inputs keep the order given; a file named twice runs once, at its first place', () => {
  write('flows/a.json', scenario('a'));
  write('flows/b.json', scenario('b'));
  write('z.json', scenario('z'));
  expect(ids(select(['z.json', 'flows', './flows/a.json', path.join(root, 'z.json')]))).toEqual(['z', 'a', 'b']);
});

test('--include-tags keeps scenarios carrying any listed tag', () => {
  write('f/a.json', scenario('a', ['smoke']));
  write('f/b.json', scenario('b', ['regression']));
  write('f/c.json', scenario('c'));
  write('f/d.json', scenario('d', ['p0', 'regression']));
  expect(ids(select(['f'], { includeTags: 'smoke, p0' }))).toEqual(['a', 'd']);
});

test('--exclude-tags drops scenarios carrying any listed tag, and wins over include', () => {
  write('f/a.json', scenario('a', ['smoke']));
  write('f/b.json', scenario('b', ['smoke', 'slow']));
  write('f/c.json', scenario('c'));
  expect(ids(select(['f'], { excludeTags: 'slow' }))).toEqual(['a', 'c']);
  expect(ids(select(['f'], { includeTags: 'smoke', excludeTags: 'slow' }))).toEqual(['a']);
});

test('nothing left after the filter is invalid_input', () => {
  write('f/a.json', scenario('a', ['smoke']));
  const r = select(['f'], { includeTags: 'nightly' });
  expect(r.failure.exitKind).toBe('invalid_input');
  expect(r.failure.envelope.error.message).toBe('no scenario selected');
  expect(r.failure.envelope.hint).toMatch(/--include-tags/);
});

test('a directory with no scenario is invalid_input', () => {
  fs.mkdirSync(path.join(root, 'empty'));
  expect(select(['empty']).failure.envelope.error.message).toBe('no scenario selected');
});

test('any scenario that fails a strict load refuses the whole selection, even one a filter would drop', () => {
  write('f/a.json', scenario('a', ['smoke']));
  write('f/b.json', '{ not json');
  const r = select(['f'], { includeTags: 'smoke' });
  expect(r.failure.exitKind).toBe('invalid_input');
  expect(r.failure.envelope.error.message).toMatch(/not valid JSON/);
});

test('a missing path is the load\'s invalid_input', () => {
  expect(select(['missing.json']).failure.envelope.error.message).toMatch(/cannot read file/);
});
