import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { useStudioStore } from '../store/useStudioStore';
import { holdLockedParts } from './partLocks';
import { createSyntheticMixamoXBotRuntime } from './rigDiagnostics';
import type { CharacterData } from './types';

describe('part locks', () => {
  const { runtime } = createSyntheticMixamoXBotRuntime();
  const bone = runtime.humanoidRig.getBone('LeftForeArm')!;
  const held = bone.quaternion.toArray() as [number, number, number, number];
  const locked = { id: 'c', lockedParts: [bone.name], boneRotations: { [bone.name]: held } } as unknown as CharacterData;

  it('the store keeps a locked rotation when a pose is written', () => {
    useStudioStore.setState({ characters: [locked] });
    useStudioStore.getState().updateCharacter('c', { boneRotations: { [bone.name]: [1, 0, 0, 0], other: [1, 0, 0, 0] } });
    const stored = useStudioStore.getState().characters[0].boneRotations;
    assert.deepEqual(stored[bone.name], held);
    assert.deepEqual(stored.other, [1, 0, 0, 0]);
  });

  it('puts a moved bone back', () => {
    bone.rotateX(1);
    holdLockedParts(runtime, locked);
    assert.deepEqual(bone.quaternion.toArray(), held);
  });
});
