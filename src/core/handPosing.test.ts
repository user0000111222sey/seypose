import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { useStudioStore } from '../store/useStudioStore';
import { createDefaultHandState } from './poseService';
import type { CharacterData } from './types';

describe('hand posing', () => {
  it('one finger slider keeps a hand custom posed', () => {
    const hand = { ...createDefaultHandState(), customDriven: true };
    useStudioStore.setState({
      characters: [{ id: 'c', hands: { left: hand, right: createDefaultHandState() } } as unknown as CharacterData],
    });
    useStudioStore.getState().updateCharacterHand('c', 'left', 'ring', 'curl', 0.5);
    assert.equal(useStudioStore.getState().characters[0].hands.left.customDriven, true);
    useStudioStore.getState().updateCharacterHand('c', 'left', 'all', 'curl', 0.5);
    assert.equal(useStudioStore.getState().characters[0].hands.left.customDriven, false);
  });
});
