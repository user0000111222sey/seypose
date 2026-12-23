import * as THREE from 'three';
import {
  applyHandPoseWithPalmSpread,
  getFingerBoneCurlAxisLocal as getHandFingerCurlAxisLocal,
} from './handRigController';
import { ALL_MIXAMO_SLOTS, getMirrorSlot } from './rigSchema';
import type {
  CharacterData,
  CharacterRuntime,
  FingerName,
  HandPoseState,
  HandPreset,
  HandSide,
  IKLimb,
  PoseJSONV1,
} from './types';

export function createDefaultHandState(): HandPoseState {
  return {
    curl: { thumb: 0.12, index: 0.12, middle: 0.15, ring: 0.18, pinky: 0.22 },
    spread: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
  };
}

export const HAND_PRESETS: Record<HandPreset, HandPoseState> = {
  open: {
    curl: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
    spread: { thumb: 0.45, index: 0.35, middle: 0.05, ring: -0.25, pinky: -0.5 },
  },
  relaxed: {
    curl: { thumb: 0.18, index: 0.22, middle: 0.28, ring: 0.36, pinky: 0.44 },
    spread: { thumb: 0.15, index: 0.08, middle: 0, ring: -0.06, pinky: -0.14 },
  },
  fist: {
    curl: { thumb: 0.85, index: 0.96, middle: 0.98, ring: 0.98, pinky: 0.98 },
    spread: { thumb: -0.2, index: 0, middle: 0, ring: 0, pinky: 0 },
  },
  point: {
    curl: { thumb: 0.65, index: 0.04, middle: 0.92, ring: 0.95, pinky: 0.96 },
    spread: { thumb: 0, index: 0.08, middle: 0, ring: 0, pinky: 0 },
  },
};

const FINGER_CAPITALIZED: Record<FingerName, string> = {
  thumb: 'Thumb',
  index: 'Index',
  middle: 'Middle',
  ring: 'Ring',
  pinky: 'Pinky',
};

const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qCharDelta = new THREE.Quaternion();
const _euler = new THREE.Euler();

/**
 * Mirrors a bone's local delta rotation across the character's sagittal plane (YZ)
 * by transforming through stored world rest orientations, so Left <-> Right mirroring
 * works identically regardless of each rig's local bone-axis convention.
 */
function computeMirroredLocalQuaternion(
  srcBone: THREE.Bone,
  dstBone: THREE.Bone,
  runtime: CharacterRuntime
): THREE.Quaternion | null {
  const { rigAdapter, boneToSlot, restPose } = runtime.humanoidRig;
  const srcSlot = boneToSlot.get(srcBone.name);
  const dstSlot = boneToSlot.get(dstBone.name);
  if (rigAdapter && srcSlot && dstSlot) {
    const canonMirrored = rigAdapter.computeMirroredSlotLocalQuaternion(srcSlot, dstSlot, srcBone);
    if (canonMirrored) return canonMirrored;
  }

  const srcRest = restPose.get(srcBone.name);
  const dstRest = restPose.get(dstBone.name);
  if (!srcRest || !dstRest) return null;

  // Local delta from src rest pose
  const srcLocalDelta = _q1.copy(srcRest.localQuaternion).invert().multiply(srcBone.quaternion);
  // Express delta in character rest space: srcRestWorld * localDelta * srcRestWorld^-1
  _qCharDelta
    .copy(srcRest.worldQuaternion)
    .multiply(srcLocalDelta)
    .multiply(_q2.copy(srcRest.worldQuaternion).invert());

  // Reflect across sagittal plane (YZ): (x, -y, -z, w)
  _qCharDelta.set(_qCharDelta.x, -_qCharDelta.y, -_qCharDelta.z, _qCharDelta.w).normalize();

  // Express back in dstBone local rest axes
  const dstLocalDelta = _q1
    .copy(dstRest.worldQuaternion)
    .invert()
    .multiply(_qCharDelta)
    .multiply(dstRest.worldQuaternion);

  return dstRest.localQuaternion.clone().multiply(dstLocalDelta).normalize();
}

/**
 * Returns the unit curl/flexion axis in a finger bone's own local rest frame.
 * Positive rotation around this axis curls the phalanx inward toward the palm.
 */
export function getFingerBoneCurlAxisLocal(
  runtime: CharacterRuntime,
  side: HandSide,
  finger: FingerName,
  phalanx: 1 | 2 | 3
): THREE.Vector3 | null {
  return getHandFingerCurlAxisLocal(runtime, side, finger, phalanx);
}

export function applyHandPoseToSkeleton(
  runtime: CharacterRuntime,
  side: HandSide,
  handState: HandPoseState
): void {
  applyHandPoseWithPalmSpread(runtime, side, handState);
}

/**
 * Applies the hand state to one finger only, leaving the others as posed.
 */
export function applySingleFingerPose(
  runtime: CharacterRuntime,
  side: HandSide,
  handState: HandPoseState,
  finger: FingerName
): void {
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const cap = finger[0].toUpperCase() + finger.slice(1);
  const keep: [THREE.Object3D, THREE.Quaternion][] = [];
  for (const [slot, bone] of Object.entries(runtime.humanoidRig.slots)) {
    if (bone && slot.startsWith(prefix) && slot !== prefix && !slot.startsWith(prefix + cap)) {
      keep.push([bone, bone.quaternion.clone()]);
    }
  }
  applyHandPoseToSkeleton(runtime, side, handState);
  for (const [bone, q] of keep) bone.quaternion.copy(q);
}

/**
 * Resets a character's bones to T-pose, A-pose, or original rest pose.
 */
export function resetCharacterPose(
  runtime: CharacterRuntime,
  mode: 'rest' | 'tpose' | 'apose'
): void {
  const { humanoidRig, bonesByName } = runtime;

  for (const [, bone] of bonesByName) {
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) continue;
    bone.quaternion.copy(rest.localQuaternion);
    bone.position.copy(rest.localPosition);
  }

  if (mode === 'apose') {
    const rotateInCharSpace = (slot: string, degZ: number) => {
      const bone = humanoidRig.getBone(slot);
      if (!bone) return;
      const rest = humanoidRig.restPose.get(bone.name);
      if (!rest) return;
      _qCharDelta.setFromEuler(_euler.set(0, 0, THREE.MathUtils.degToRad(degZ)));
      const localDelta = _q1
        .copy(rest.worldQuaternion)
        .invert()
        .multiply(_qCharDelta)
        .multiply(rest.worldQuaternion);
      bone.quaternion.copy(rest.localQuaternion).multiply(localDelta).normalize();
    };

    rotateInCharSpace('LeftArm', -42);
    rotateInCharSpace('RightArm', 42);
    rotateInCharSpace('LeftUpLeg', 6);
    rotateInCharSpace('RightUpLeg', -6);
  }

  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Resets a single bone or an entire limb back to rest pose.
 */
export function resetBoneOrLimb(
  runtime: CharacterRuntime,
  boneName?: string,
  limb?: IKLimb
): void {
  const { humanoidRig, bonesByName } = runtime;
  const slotsByLimb: Record<IKLimb, string[]> = {
    leftArm: ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand'],
    rightArm: ['RightShoulder', 'RightArm', 'RightForeArm', 'RightHand'],
    leftLeg: ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase'],
    rightLeg: ['RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'],
  };

  if (limb) {
    for (const slot of slotsByLimb[limb]) {
      const b = humanoidRig.getBone(slot);
      if (!b) continue;
      const rest = humanoidRig.restPose.get(b.name);
      if (rest) b.quaternion.copy(rest.localQuaternion);
    }
  } else if (boneName) {
    const b = bonesByName.get(boneName);
    if (b) {
      const rest = humanoidRig.restPose.get(b.name);
      if (rest) {
        b.quaternion.copy(rest.localQuaternion);
        b.position.copy(rest.localPosition);
      }
    }
  }
  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Mirrors a single bone rotation to its opposite side when mirror mode is live.
 */
export function mirrorBoneLive(runtime: CharacterRuntime, sourceBoneName: string): void {
  const { humanoidRig } = runtime;
  const sourceSlot = humanoidRig.boneToSlot.get(sourceBoneName);
  if (!sourceSlot) return;

  const srcBone = humanoidRig.getBone(sourceSlot);
  const dstBone = humanoidRig.getMirrorBone(sourceSlot);
  if (!srcBone || !dstBone) return;

  const mirroredQ = computeMirroredLocalQuaternion(srcBone, dstBone, runtime);
  if (mirroredQ) {
    dstBone.quaternion.copy(mirroredQ);
    runtime.rootGroup.updateMatrixWorld(true);
  }
}

/**
 * Copies pose from Left->Right, Right->Left, or Flips symmetrically across the sagittal plane.
 */
export function mirrorFullPose(
  runtime: CharacterRuntime,
  direction: 'LtoR' | 'RtoL' | 'flip'
): void {
  const { humanoidRig } = runtime;
  const targetQuats = new Map<string, THREE.Quaternion>();

  for (const slot of ALL_MIXAMO_SLOTS) {
    const dstBone = humanoidRig.getBone(slot);
    if (!dstBone) continue;

    if (direction === 'LtoR' && slot.startsWith('Right')) {
      const opp = getMirrorSlot(slot);
      const srcBone = opp ? humanoidRig.getBone(opp) : undefined;
      if (srcBone) {
        const q = computeMirroredLocalQuaternion(srcBone, dstBone, runtime);
        if (q) targetQuats.set(dstBone.name, q);
      }
    } else if (direction === 'RtoL' && slot.startsWith('Left')) {
      const opp = getMirrorSlot(slot);
      const srcBone = opp ? humanoidRig.getBone(opp) : undefined;
      if (srcBone) {
        const q = computeMirroredLocalQuaternion(srcBone, dstBone, runtime);
        if (q) targetQuats.set(dstBone.name, q);
      }
    } else if (direction === 'flip') {
      const opp = getMirrorSlot(slot);
      const srcBone = opp ? humanoidRig.getBone(opp) : dstBone;
      if (srcBone) {
        const q = computeMirroredLocalQuaternion(srcBone, dstBone, runtime);
        if (q) targetQuats.set(dstBone.name, q);
      }
    }
  }

  for (const [boneName, q] of targetQuats) {
    const bone = runtime.bonesByName.get(boneName);
    if (bone) bone.quaternion.copy(q);
  }

  runtime.rootGroup.updateMatrixWorld(true);
}

const FINGER_SLOT_SUFFIXES: string[] = [];
for (const cap of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
  for (const p of [1, 2, 3]) {
    FINGER_SLOT_SUFFIXES.push(`${cap}${p}`);
  }
}

export function isFingerSlot(slot: string): boolean {
  return /Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/i.test(slot);
}

/**
 * Serializes one hand's finger bone deltas in canonical character-rest space
 * keyed by side-neutral suffix (e.g. "Index1", "Thumb2") so poses transfer & mirror cleanly.
 */
export function serializeHandBoneDeltas(
  runtime: CharacterRuntime,
  side: HandSide
): Record<string, [number, number, number, number]> {
  const { humanoidRig } = runtime;
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const out: Record<string, [number, number, number, number]> = {};
  for (const suffix of FINGER_SLOT_SUFFIXES) {
    const bone = humanoidRig.getBone(`${prefix}${suffix}`);
    if (!bone) continue;
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) continue;
    const localDelta = _q1.copy(rest.localQuaternion).invert().multiply(bone.quaternion);
    const charDelta = _qCharDelta
      .copy(rest.worldQuaternion)
      .multiply(localDelta)
      .multiply(_q2.copy(rest.worldQuaternion).invert())
      .normalize();
    out[suffix] = [charDelta.x, charDelta.y, charDelta.z, charDelta.w];
  }
  return out;
}

/**
 * Applies canonical finger bone deltas onto a target hand, automatically mirroring
 * across the sagittal plane (YZ) when sourceSide !== targetSide.
 */
export function applyHandBoneDeltas(
  runtime: CharacterRuntime,
  sourceSide: HandSide,
  targetSide: HandSide,
  deltas: Record<string, [number, number, number, number]>,
  strength = 1
): void {
  const { humanoidRig } = runtime;
  const prefix = targetSide === 'left' ? 'LeftHand' : 'RightHand';
  const shouldMirror = sourceSide !== targetSide;
  const t = THREE.MathUtils.clamp(strength, 0, 1);

  for (const [suffix, qArr] of Object.entries(deltas)) {
    const bone = humanoidRig.getBone(`${prefix}${suffix}`);
    if (!bone) continue;
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) continue;

    _qCharDelta.set(qArr[0], qArr[1], qArr[2], qArr[3]).normalize();
    if (shouldMirror) {
      // Reflect across sagittal YZ plane: (x, -y, -z, w)
      _qCharDelta.set(_qCharDelta.x, -_qCharDelta.y, -_qCharDelta.z, _qCharDelta.w).normalize();
    }
    const localDelta = _q1
      .copy(rest.worldQuaternion)
      .invert()
      .multiply(_qCharDelta)
      .multiply(rest.worldQuaternion);
    const targetQuat = _q2.copy(rest.localQuaternion).multiply(localDelta).normalize();
    if (t >= 0.999) {
      bone.quaternion.copy(targetQuat);
    } else {
      bone.quaternion.slerp(targetQuat, t).normalize();
    }
  }
  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Extracts a model-independent PoseJSONV1 from a CharacterRuntime & CharacterData.
 * Stores rotations as deltas relative to stored rest pose in character-rest space.
 */
export function serializeCharacterPose(
  runtime: CharacterRuntime,
  char: CharacterData,
  poseName = 'Custom Pose',
  options?: { includeHands?: boolean }
): PoseJSONV1 {
  const includeHands = options?.includeHands ?? true;
  const { humanoidRig } = runtime;
  const bones: Record<string, [number, number, number, number]> = {};

  for (const slot of ALL_MIXAMO_SLOTS) {
    if (!includeHands && isFingerSlot(slot)) continue;
    const bone = humanoidRig.getBone(slot);
    if (!bone) continue;
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) continue;

    const localDelta = _q1.copy(rest.localQuaternion).invert().multiply(bone.quaternion);
    const charDelta = _qCharDelta
      .copy(rest.worldQuaternion)
      .multiply(localDelta)
      .multiply(_q2.copy(rest.worldQuaternion).invert())
      .normalize();
    bones[slot] = [charDelta.x, charDelta.y, charDelta.z, charDelta.w];
  }

  const hipsBone = humanoidRig.getBone('Hips');
  const hipsRest = hipsBone ? humanoidRig.restPose.get(hipsBone.name) : undefined;
  const hipsOffset: [number, number, number] =
    hipsBone && hipsRest
      ? [
          hipsBone.position.x - hipsRest.localPosition.x,
          hipsBone.position.y - hipsRest.localPosition.y,
          hipsBone.position.z - hipsRest.localPosition.z,
        ]
      : [0, 0, 0];

  return {
    schema: 'figurestudio.pose',
    version: 1,
    createdAt: new Date().toISOString(),
    name: poseName,
    locked: Boolean(char.locked),
    hipsPosition: hipsOffset,
    rootPosition: [...char.rootPosition],
    rootRotation: [...char.rootRotation],
    bones,
    proportions: { ...char.proportions },
    ik: JSON.parse(JSON.stringify(char.ik)),
    hands: includeHands
      ? JSON.parse(JSON.stringify(char.hands))
      : {
          left: createDefaultHandState(),
          right: createDefaultHandState(),
        },
  };
}

/**
 * Applies a PoseJSONV1 onto any matching HumanoidRig character relative to its rest pose.
 */
export function applyPoseJSONToRuntime(
  runtime: CharacterRuntime,
  pose: PoseJSONV1,
  options?: { mirrored?: boolean; strength?: number; includeHands?: boolean }
): void {
  const { humanoidRig } = runtime;
  const mirrored = Boolean(options?.mirrored);
  const strength = THREE.MathUtils.clamp(options?.strength ?? 1, 0, 1);
  const includeHands = options?.includeHands ?? true;
  const charDelta = new THREE.Quaternion();

  for (const [rawSlot, qArr] of Object.entries(pose.bones)) {
    if (!includeHands && isFingerSlot(rawSlot)) continue;
    const dstSlot = mirrored ? (getMirrorSlot(rawSlot) ?? rawSlot) : rawSlot;
    const bone = humanoidRig.getBone(dstSlot);
    if (!bone) continue;
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) continue;

    charDelta.set(qArr[0], qArr[1], qArr[2], qArr[3]).normalize();
    if (mirrored) {
      charDelta.set(charDelta.x, -charDelta.y, -charDelta.z, charDelta.w).normalize();
    }
    const localDelta = _q1
      .copy(rest.worldQuaternion)
      .invert()
      .multiply(charDelta)
      .multiply(rest.worldQuaternion);
    const targetQ = _q2.copy(rest.localQuaternion).multiply(localDelta).normalize();
    if (strength >= 0.999) {
      bone.quaternion.copy(targetQ);
    } else {
      bone.quaternion.slerp(targetQ, strength).normalize();
    }
  }

  const hipsBone = humanoidRig.getBone('Hips');
  const hipsRest = hipsBone ? humanoidRig.restPose.get(hipsBone.name) : undefined;
  if (hipsBone && hipsRest && pose.hipsPosition) {
    const tx = hipsRest.localPosition.x + (mirrored ? -pose.hipsPosition[0] : pose.hipsPosition[0]);
    const ty = hipsRest.localPosition.y + pose.hipsPosition[1];
    const tz = hipsRest.localPosition.z + pose.hipsPosition[2];
    if (strength >= 0.999) {
      hipsBone.position.set(tx, ty, tz);
    } else {
      hipsBone.position.lerp(new THREE.Vector3(tx, ty, tz), strength);
    }
  }

  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Syncs live Three.js bone rotations into a flat dictionary for state snapshots.
 */
export function snapshotBoneTransforms(runtime: CharacterRuntime): {
  boneRotations: Record<string, [number, number, number, number]>;
  hipsPosition: [number, number, number];
} {
  const boneRotations: Record<string, [number, number, number, number]> = {};
  for (const [name, bone] of runtime.bonesByName) {
    boneRotations[name] = [
      bone.quaternion.x,
      bone.quaternion.y,
      bone.quaternion.z,
      bone.quaternion.w,
    ];
  }
  const hips = runtime.humanoidRig.getBone('Hips');
  const hipsPosition: [number, number, number] = hips
    ? [hips.position.x, hips.position.y, hips.position.z]
    : [0, 0.96, 0];
  return { boneRotations, hipsPosition };
}

export function restoreBoneTransforms(
  runtime: CharacterRuntime,
  boneRotations: Record<string, [number, number, number, number]>,
  hipsPosition?: [number, number, number]
): void {
  for (const [name, q] of Object.entries(boneRotations)) {
    const bone = runtime.bonesByName.get(name);
    if (bone) {
      bone.quaternion.set(q[0], q[1], q[2], q[3]);
    }
  }
  const hips = runtime.humanoidRig.getBone('Hips');
  if (hips && hipsPosition) {
    hips.position.set(hipsPosition[0], hipsPosition[1], hipsPosition[2]);
  }
  runtime.rootGroup.updateMatrixWorld(true);
}
