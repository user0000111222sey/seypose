import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { createSyntheticMixamoXBotRuntime } from '../core/rigDiagnostics';
import { faceKeypoints } from './openPoseFace';

function noseFromHead(setup: (rt: ReturnType<typeof createSyntheticMixamoXBotRuntime>['runtime']) => void) {
  const { runtime } = createSyntheticMixamoXBotRuntime();
  setup(runtime);
  const nose = faceKeypoints(runtime)!.nose;
  return nose.sub(runtime.humanoidRig.getBone('Head')!.getWorldPosition(new THREE.Vector3()));
}

describe('OpenPose face keypoints', () => {
  const rest = noseFromHead(() => {});

  it('puts the nose in front of and above the head joint', () => {
    assert.ok(rest.z > 0.08 && rest.y > 0.06, rest.toArray().join());
  });

  it('turns with the character', () => {
    const turned = noseFromHead((rt) => rt.rootGroup.rotation.set(0, Math.PI, 0));
    assert.ok(Math.abs(turned.z + rest.z) < 1e-6);
  });

  it('scales with body height and head size', () => {
    const tall = noseFromHead((rt) => rt.rootGroup.scale.setScalar(1.3));
    assert.ok(Math.abs(tall.length() - rest.length() * 1.3) < 1e-6);
    const bigHead = noseFromHead((rt) => rt.humanoidRig.getBone('Head')!.scale.multiplyScalar(1.8));
    assert.ok(Math.abs(bigHead.length() - rest.length() * 1.8) < 1e-6);
  });
});
