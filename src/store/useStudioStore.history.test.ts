import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { useStudioStore } from './useStudioStore';

describe('store history', () => {
  it('forgets undo and redo when the scene is replaced', () => {
    const st = useStudioStore.getState();
    st.pushHistory('one');
    st.pushHistory('two');
    st.undo();
    assert.equal(useStudioStore.getState().canUndo, true);
    assert.equal(useStudioStore.getState().canRedo, true);
    st.clearHistory();
    assert.equal(useStudioStore.getState().canUndo, false);
    assert.equal(useStudioStore.getState().canRedo, false);
    assert.equal(st.undo(), null);
  });
});
