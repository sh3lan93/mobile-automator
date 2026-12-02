'use strict';

// Structural guard: the workspace layout is frozen at 1.0 (#372).
//
// Users commit the workspace: scenarios, reference screenshots, results their
// CI keeps, memory files they hand-edit, and config.json. Renaming or dropping
// any of these paths strands data nobody can regenerate. The directory NAME has
// its own guard (workspace-dirname-single-source.test.js), so every path here
// is built from workspaceDir() and never spells it.
//
// Behavioural on purpose: it runs the real scaffold and the real memory store
// into a temp dir and checks what lands on disk, so a constant that still says
// the right thing while the code writes elsewhere cannot pass.
//
// Adding a path is a minor (extend the lists below). Removing or renaming one
// is a major, and needs the deprecation path in docs/reference/stability.md.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { scaffold } = require('../../src/setup/scaffold');
const { MemoryStore } = require('../../src/memory/store');
const { workspaceDir } = require('../../src/workspace/layout');

const FROZEN_SUBDIRS = ['scenarios', 'screenshots', 'results', 'memory'];
const FROZEN_CONFIG_FILE = 'config.json';
const FROZEN_MEMORY_FILES = ['run-history.md', 'app-knowledge.md', 'preferences.md'];

describe('workspace layout is frozen', () => {
  let root;
  let ws;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-layout-'));
    ws = workspaceDir(root);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('scaffold creates every frozen subdirectory', () => {
    scaffold(root, { mode: 'platform-aware' });
    const missing = FROZEN_SUBDIRS.filter((d) => {
      const p = path.join(ws, d);
      return !fs.existsSync(p) || !fs.lstatSync(p).isDirectory();
    });
    expect(missing).toEqual([]);
  });

  it(`scaffold writes ${FROZEN_CONFIG_FILE} at the workspace root`, () => {
    scaffold(root, { mode: 'platform-aware' });
    const config = JSON.parse(fs.readFileSync(path.join(ws, FROZEN_CONFIG_FILE), 'utf8'));
    expect(config.mode).toBe('platform-aware');
  });

  it('the memory store writes each kind to its frozen file name under memory/', () => {
    scaffold(root, { mode: 'platform-aware' });
    const store = new MemoryStore({ projectRoot: root });
    store.recordRun({ scenario_id: 'layout_probe', status: 'passed', observations: [] });
    store.add('app-knowledge', 'layout probe fact');
    store.add('preferences', 'layout probe preference');

    const written = fs.readdirSync(path.join(ws, 'memory')).sort();
    expect(written).toEqual([...FROZEN_MEMORY_FILES].sort());
    expect(fs.readFileSync(path.join(ws, 'memory', 'app-knowledge.md'), 'utf8')).toContain('layout probe fact');
    expect(fs.readFileSync(path.join(ws, 'memory', 'preferences.md'), 'utf8')).toContain('layout probe preference');
    expect(fs.readFileSync(path.join(ws, 'memory', 'run-history.md'), 'utf8')).toContain('layout_probe');
  });
});
