import * as THREE from 'three';
import type { CharacterRuntime } from '../core/types';

/** Rest distance from hips to head on the X Bot, which the offsets below were measured on. */
const REFERENCE_HIPS_TO_HEAD = 0.64;

/** [left, up, forward] in metres from the head joint of a reference-sized character. */
const FACE_OFFSETS = {
  nose: [0, 0.08, 0.095],
  rEye: [-0.032, 0.11, 0.08],
  lEye: [0.032, 0.11, 0.08],
  rEar: [-0.075, 0.09, 0],
  lEar: [0.075, 0.09, 0],
} as const;

export type FaceKeypoints = Record<keyof typeof FACE_OFFSETS, THREE.Vector3>;

/**
 * Places the face keypoints from the rig's rest pose, so they follow the head
 * whatever its local axes are, and scale with body height and head size.
 */
export function faceKeypoints(runtime: CharacterRuntime): FaceKeypoints | null {
  const { humanoidRig, rootGroup } = runtime;
  const head = humanoidRig.getBone('Head');
  const hips = humanoidRig.getBone('Hips');
  const headRest = head && humanoidRig.restPose.get(head.name);
  const hipsRest = hips && humanoidRig.restPose.get(hips.name);
  if (!head || !headRest || !hipsRest) return null;

  rootGroup.updateMatrixWorld(true);
  const origin = head.getWorldPosition(new THREE.Vector3());
  // How far the head has turned from its rest orientation, in world space.
  const turn = head
    .getWorldQuaternion(new THREE.Quaternion())
    .multiply(headRest.worldQuaternion.clone().invert());

  const up = new THREE.Vector3(0, 1, 0);
  const forward = humanoidRig.restForwardWorld.clone().normalize();
  const left = new THREE.Vector3().crossVectors(up, forward).normalize();
  const scale =
    (hipsRest.worldPosition.distanceTo(headRest.worldPosition) / REFERENCE_HIPS_TO_HEAD) *
    rootGroup.scale.y *
    (head.scale.x / (headRest.localScale.x || 1));

  const out = {} as FaceKeypoints;
  for (const [key, [l, u, f]] of Object.entries(FACE_OFFSETS)) {
    out[key as keyof FaceKeypoints] = new THREE.Vector3()
      .addScaledVector(left, l)
      .addScaledVector(up, u)
      .addScaledVector(forward, f)
      .multiplyScalar(scale)
      .applyQuaternion(turn)
      .add(origin);
  }
  return out;
}
