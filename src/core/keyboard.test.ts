import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isModifiedKey, isTypingTarget } from './keyboard';

describe('keyboard rules', () => {
  it('spots modified keys but leaves Ctrl+numpad alone', () => {
    const base = { ctrlKey: false, metaKey: false, altKey: false, code: 'KeyA' };
    assert.equal(isModifiedKey(base), false);
    assert.equal(isModifiedKey({ ...base, ctrlKey: true }), true);
    assert.equal(isModifiedKey({ ...base, metaKey: true }), true);
    assert.equal(isModifiedKey({ ...base, altKey: true }), true);
    assert.equal(isModifiedKey({ ...base, ctrlKey: true, code: 'Numpad1' }), false);
  });

  it('treats only text-like fields as typing', () => {
    assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'text' }), true);
    assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'number' }), true);
    assert.equal(isTypingTarget({ tagName: 'TEXTAREA' }), true);
    assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'range' }), false);
    assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
    assert.equal(isTypingTarget({ tagName: 'BUTTON' }), false);
  });
});
