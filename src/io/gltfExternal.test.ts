import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { externalGltfFiles } from './gltfExternal';

describe('externalGltfFiles', () => {
  it('lists external buffers and images, not embedded ones', () => {
    const doc = { buffers: [{ uri: 'body.bin' }, { uri: 'data:application/octet-stream;base64,AA==' }], images: [{ uri: 'skin.png' }, {}] };
    assert.deepEqual(externalGltfFiles(JSON.stringify(doc)), ['body.bin', 'skin.png']);
  });
  it('leaves unparsable input to the loader', () => {
    assert.deepEqual(externalGltfFiles('not json'), []);
  });
});
