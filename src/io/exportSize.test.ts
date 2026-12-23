import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clampExportSize } from './exportSize';

describe('clampExportSize', () => {
  it('leaves sizes within the limit alone', () => {
    assert.deepEqual(clampExportSize(1920, 1080, 8192), { width: 1920, height: 1080 });
  });
  it('scales down keeping the aspect ratio', () => {
    assert.deepEqual(clampExportSize(40000, 20000, 8192), { width: 8192, height: 4096 });
  });
  it('never returns an empty or invalid size', () => {
    assert.deepEqual(clampExportSize(0, NaN, 8192), { width: 1, height: 1 });
  });
});
