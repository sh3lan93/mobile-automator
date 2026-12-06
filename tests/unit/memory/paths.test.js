'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { memoryDir, memoryFile, sessionDir, lockPath, FILES } = require('../../../src/memory/paths');
const { scaffold } = require('../../../src/setup/scaffold');

describe('memory/paths', () => {
  const root = '/tmp/proj';

  test('memoryDir is under the workspace', () => {
    expect(memoryDir(root)).toBe(path.join(root, '.glight', 'memory'));
  });

  test('memoryFile resolves each known file', () => {
    expect(memoryFile(root, 'run-history')).toBe(
      path.join(root, '.glight', 'memory', 'run-history.md')
    );
    expect(FILES['app-knowledge']).toBe('app-knowledge.md');
    expect(FILES['preferences']).toBe('preferences.md');
  });

  test('lockPath lives in the gitignored .session dir', () => {
    expect(lockPath(root)).toBe(
      path.join(root, '.glight', '.session', 'memory.lock')
    );
    expect(sessionDir(root)).toBe(path.join(root, '.glight', '.session'));
  });

  test('scaffold creates .glight/memory/', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-scaffold-'));
    scaffold(tmpRoot, { mode: 'platform-aware' });
    expect(fs.existsSync(path.join(tmpRoot, '.glight', 'memory'))).toBe(true);
  });
});
