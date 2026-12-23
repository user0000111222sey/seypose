// Pure helpers for bringing the 3D scene back in line with a history snapshot.
import type { SelectionTarget } from '../store/useStudioStore';

/** Drop a selection that points at something the restored scene no longer has. */
export function sanitizeSelection(
  selection: SelectionTarget,
  scene: { characters: { id: string }[]; lights: { id: string }[]; props: { id: string }[] }
): SelectionTarget {
  if (!selection) return null;
  if ('characterId' in selection) {
    return scene.characters.some((c) => c.id === selection.characterId) ? selection : null;
  }
  if (selection.kind === 'light') {
    return scene.lights.some((l) => l.id === selection.lightId) ? selection : null;
  }
  if (selection.kind === 'prop') {
    return scene.props.some((p) => p.id === selection.propId) ? selection : null;
  }
  return selection;
}

/**
 * Morph weights to apply after undo/redo. A key that was set before the step but
 * is absent from the snapshot goes back to zero.
 */
export function shapeKeysForRestore(
  previous: Record<string, number> = {},
  restored: Record<string, number> = {}
): Record<string, number> {
  const zeroed = Object.fromEntries(Object.keys(previous).map((k) => [k, 0]));
  return { ...zeroed, ...restored };
}

/** Runtimes that exist in the viewport but not in the snapshot. */
export function staleRuntimeIds(runtimeIds: string[], characters: { id: string }[]): string[] {
  const wanted = new Set(characters.map((c) => c.id));
  return runtimeIds.filter((id) => !wanted.has(id));
}
