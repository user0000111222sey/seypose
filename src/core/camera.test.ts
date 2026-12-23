import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { safeZoom } from './camera';

describe('safeZoom', () => {
  it('keeps a usable zoom and defaults everything else to 1', () => {
    assert.equal(safeZoom(2.5), 2.5);
    for (const bad of [undefined, null, 0, -1, NaN, Infinity, '2']) assert.equal(safeZoom(bad), 1);
  });
});
