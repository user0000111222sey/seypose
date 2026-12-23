import * as THREE from 'three';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { normalizeImportedModel, extractBones } from '../src/io/modelLoader';
import { validateRigBones, buildHumanoidRig } from '../src/core/rigSchema';
import {
  captureIKTargetsFromSkeleton, captureEffectorRotationsFromSkeleton,
  runRigHoldAndProgressiveVerification,
} from '../src/core/ik';
import type { CharacterRuntime, CharacterData } from '../src/core/types';

const DEFAULT_MODEL = fileURLToPath(new URL('../public/assets/default_model.fbx', import.meta.url));

export function loadXBot(path = DEFAULT_MODEL) {
  const buf = fs.readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const fbx = new FBXLoader().parse(ab as ArrayBuffer, '');
  const { characterRoot, debugInfo } = normalizeImportedModel(fbx, { sourceFileName: 'X_Bot.fbx', loaderUsed: 'FBXLoader' });
  const rootGroup = new THREE.Group();
  rootGroup.add(characterRoot);
  rootGroup.updateMatrixWorld(true);
  const bones = extractBones(characterRoot);
  const rig = validateRigBones(bones);
  const humanoidRig = buildHumanoidRig(characterRoot, bones, rig.slotToBoneName);
  const bonesByName = new Map<string, THREE.Bone>();
  for (const b of bones) if (!bonesByName.has(b.name)) bonesByName.set(b.name, b);
  const wy = (s: string, f: number) => humanoidRig.getBone(s)?.getWorldPosition(new THREE.Vector3()).y ?? f;
  const runtime = {
    id: 'xbot', rootGroup, characterRoot, modelRoot: characterRoot, bonesByName,
    slotBones: new Map(Object.entries(humanoidRig.slots)), humanoidRig, debugInfo,
    restPose: new Map(), originalMaterials: new Map(), meshes: [],
    restFootClearance: { leftAnkleY: Math.max(0, wy('LeftFoot', .06)), leftToeY: Math.max(0, wy('LeftToeBase', .02)), rightAnkleY: Math.max(0, wy('RightFoot', .06)), rightToeY: Math.max(0, wy('RightToeBase', .02)) },
  } as unknown as CharacterRuntime;
  const targets = captureIKTargetsFromSkeleton(runtime);
  const eff = captureEffectorRotationsFromSkeleton(runtime);
  const charData = {
    id: 'xbot', name: 'X Bot', sourceType: 'fbx', rig,
    ik: { enabled: true, limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
      pinned: { leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
      targets, effectorRotations: eff, spineAdjust: { bend: 0, twist: 0, lean: 0 }, spineStiffness: .35, hipsFollow: .5, floorContact: true },
    proportions: { height: 1, headSize: 1, shoulderWidth: 1, armLength: 1, legLength: 1, torsoLength: 1 },
  } as unknown as CharacterData;
  return { runtime, charData, rig, bones, humanoidRig };
}

if (process.argv[1].endsWith('harness.ts')) {
  const { runtime, charData, rig, bones, humanoidRig } = loadXBot();
  console.log('status', rig.status, rig.requiredMatched + '/' + rig.requiredTotal, 'missing', rig.missingRequiredBones);
  console.log('bones', bones.length, 'scale', runtime.characterRoot.scale.x.toFixed(4));
  console.log('limb lengths', JSON.stringify(humanoidRig.activeLimbLengths));
  const res = runRigHoldAndProgressiveVerification(runtime, charData, 'REAL X Bot', 60);
  console.log('allHoldPassed', res.allHoldPassed, 'maxRotDelta', res.maxPerFrameRotDeltaDeg, 'reachErrCm', res.maxReachErrorCm, 'drift', res.maxLengthDriftPct);
  for (const i of res.holdItems.filter(i => !i.passed)) console.log('FAIL', JSON.stringify(i));
  for (const l of res.progressiveLayers) console.log(JSON.stringify(l));
}
