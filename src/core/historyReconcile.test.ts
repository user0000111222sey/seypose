import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sanitizeSelection, shapeKeysForRestore, staleRuntimeIds } from './historyReconcile';

describe('history reconcile', () => {
  it('zeroes shape keys that the snapshot does not have', () => {
    assert.deepEqual(shapeKeysForRestore({ smile: 1 }, undefined), { smile: 0 });
    assert.deepEqual(shapeKeysForRestore({ smile: 1 }, { blink: 0.5 }), { smile: 0, blink: 0.5 });
  });

  it('clears a selection whose target is gone', () => {
    const scene = { characters: [{ id: 'a' }], lights: [], props: [{ id: 'p' }] };
    assert.equal(sanitizeSelection({ kind: 'characterRoot', characterId: 'b' }, scene), null);
    assert.equal(sanitizeSelection({ kind: 'light', lightId: 'l' }, scene), null);
    assert.deepEqual(sanitizeSelection({ kind: 'prop', propId: 'p' }, scene), { kind: 'prop', propId: 'p' });
    assert.deepEqual(sanitizeSelection({ kind: 'renderCamera' }, scene), { kind: 'renderCamera' });
  });

  it('drops runtimes that the snapshot does not contain', () => {
    assert.deepEqual(staleRuntimeIds(['a', 'b'], [{ id: 'a' }]), ['b']);
    assert.deepEqual(staleRuntimeIds(['a'], [{ id: 'a' }, { id: 'b' }]), []);
  });
});
