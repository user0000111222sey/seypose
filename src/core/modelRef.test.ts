import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { usesDefaultModel } from './modelRef';

describe('model reference', () => {
  it('recognises the default model, including old saves without a reference', () => {
    assert.equal(usesDefaultModel({ name: 'Hero', sourceType: 'fbx', libraryCharacterId: 'char_default_xbot' }), true);
    assert.equal(usesDefaultModel({ name: 'X Bot 2', sourceType: 'fbx' }), true);
    assert.equal(usesDefaultModel({ name: 'Mannequin', sourceType: 'procedural' }), true);
  });

  it('treats everything else as a model that can go missing', () => {
    assert.equal(usesDefaultModel({ name: 'X Bot', sourceType: 'fbx', libraryCharacterId: 'char_abc' }), false);
    assert.equal(usesDefaultModel({ name: 'my_hero', sourceType: 'glb' }), false);
  });
});
