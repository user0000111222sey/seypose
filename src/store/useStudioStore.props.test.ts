import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CharacterData, ScenePropInstance } from '../core/types';
import { useStudioStore } from './useStudioStore';

describe('removing a character', () => {
  it('leaves no prop attached to it', () => {
    useStudioStore.setState({
      characters: [{ id: 'a' }, { id: 'b' }] as unknown as CharacterData[],
      props: [
        { id: '1', attachment: { characterId: 'a', hand: 'right' } },
        { id: '2', attachment: { characterId: 'b', hand: 'left' } },
      ] as unknown as ScenePropInstance[],
    });
    useStudioStore.getState().removeCharacter('a');
    const [first, second] = useStudioStore.getState().props;
    assert.equal(first.attachment, null);
    assert.equal(second.attachment?.characterId, 'b');
  });
});
