import type { CharacterData, CharacterRuntime } from './types';

type BoneRotations = CharacterData['boneRotations'];

/** A locked part keeps its stored local rotation, whatever tries to write a new one. */
export function keepLockedRotations(char: CharacterData, next: BoneRotations): BoneRotations {
  if (!char.lockedParts?.length) return next;
  const out = { ...next };
  for (const name of char.lockedParts) {
    const held = char.boneRotations[name];
    if (held) out[name] = held;
  }
  return out;
}

/** Puts locked bones back after a solver or pose action has moved them in the viewport. */
export function holdLockedParts(runtime: CharacterRuntime, char: CharacterData | undefined): void {
  for (const name of char?.lockedParts ?? []) {
    const held = char!.boneRotations[name];
    if (held) runtime.bonesByName.get(name)?.quaternion.fromArray(held);
  }
}
