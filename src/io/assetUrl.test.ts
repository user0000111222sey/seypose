import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveAssetUrl } from './assetUrl';

describe('resolveAssetUrl', () => {
  it('prefixes bundled assets with the base path', () => {
    assert.equal(resolveAssetUrl('/assets/a.glb', '/app/'), '/app/assets/a.glb');
    assert.equal(resolveAssetUrl('/assets/a.glb', './'), './assets/a.glb');
    assert.equal(resolveAssetUrl('/assets/a.glb', '/'), '/assets/a.glb');
  });
  it('leaves other URLs alone', () => {
    for (const url of ['blob:abc', 'data:model/gltf-binary;base64,AA==', 'https://x.test/a.glb', './assets/a.glb']) {
      assert.equal(resolveAssetUrl(url, '/app/'), url);
    }
  });
});
