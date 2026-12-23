// Which saved characters are meant to be the bundled default model.
import type { CharacterData } from './types';

export const DEFAULT_MODEL_ID = 'char_default_xbot';

/**
 * False means the character came from a model that must be found in the library,
 * so showing the default rig instead is a fallback the user should hear about.
 */
export function usesDefaultModel(
  char: Pick<CharacterData, 'name' | 'sourceType' | 'libraryCharacterId'>
): boolean {
  if (char.libraryCharacterId) return char.libraryCharacterId === DEFAULT_MODEL_ID;
  // Saves made before the default model was recorded carry no reference at all.
  return char.sourceType === 'procedural' || /^X Bot( \d+)?$/.test(char.name);
}
