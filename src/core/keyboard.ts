// Rules for which key presses the global shortcuts may act on.

interface TargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
}

const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Single-key shortcuts ignore chords the browser or OS owns. Ctrl with the numpad
 * is ours: it picks the opposite view.
 */
export function isModifiedKey(e: {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  code: string;
}): boolean {
  return e.altKey || e.metaKey || (e.ctrlKey && !e.code.startsWith('Numpad'));
}

/** True when key presses are text entry (or type-ahead in a select). */
export function isTypingTarget(target: TargetLike | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true;
  return target.tagName === 'INPUT' && !NON_TEXT_INPUTS.has(target.type ?? 'text');
}
