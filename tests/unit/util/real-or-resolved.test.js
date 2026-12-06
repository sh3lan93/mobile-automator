'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { realpathOrNull, realOrResolved } = require('../../../src/util/real-or-resolved');

describe('realOrResolved', () => {
  it('returns the realpath of an existing path reached through a link', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-ror-')));
    const real = path.join(dir, 'real');
    fs.mkdirSync(real);
    const link = path.join(dir, 'link');
    fs.symlinkSync(real, link);
    expect(realOrResolved(link)).toBe(real);
  });

  it('falls back to the absolute path when the path does not exist', () => {
    expect(realOrResolved('no/such/dir-glight')).toBe(path.resolve('no/such/dir-glight'));
  });
});

describe('realpathOrNull', () => {
  it('returns the realpath of an existing path reached through a link', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-rpn-')));
    const real = path.join(dir, 'real');
    fs.mkdirSync(real);
    const link = path.join(dir, 'link');
    fs.symlinkSync(real, link);
    expect(realpathOrNull(link)).toBe(real);
  });

  it('is null when the path does not exist', () => {
    expect(realpathOrNull('no/such/dir-glight')).toBeNull();
  });

  it('is null for a dangling link', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-rpn-'));
    const link = path.join(dir, 'dangling');
    fs.symlinkSync(path.join(dir, 'missing'), link);
    expect(realpathOrNull(link)).toBeNull();
  });
});
