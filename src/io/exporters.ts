import { faceKeypoints } from './openPoseFace';
import { poseProblem, sceneProblem } from './sceneValidation';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { warpNDCToFisheye } from '../shaders/fisheyeShader';
import type {
  CameraSettings,
  CharacterData,
  CharacterRuntime,
  PoseJSONV1,
  SceneProjectJSONV1,
} from '../core/types';

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadJSON(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  downloadBlob(blob, filename);
}

/**
 * Exports a posed character (without editor gizmos/handles) to binary GLB, placed as in
 * the scene. Held props are children of the hand bones; loose ones are passed in.
 */
export async function exportCharacterToGLB(
  runtime: CharacterRuntime,
  looseProps: THREE.Object3D[],
  propMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>,
  filename = 'character_pose.glb'
): Promise<void> {
  const exporter = new GLTFExporter();
  // View modes swap materials and hide meshes; export what the model really is.
  const originals = new Map([...runtime.originalMaterials, ...propMaterials]);
  const meshes = [...runtime.meshes, ...propMaterials.keys()];
  const shown = meshes.map((mesh) => ({ mesh, material: mesh.material, visible: mesh.visible }));
  for (const mesh of meshes) {
    mesh.material = originals.get(mesh) ?? mesh.material;
    mesh.visible = true;
  }
  let result: ArrayBuffer | object;
  try {
    // The exporter reads materials between awaits, so restore only once it has finished.
    result = await exporter.parseAsync([runtime.rootGroup, ...looseProps], { binary: true });
  } finally {
    for (const { mesh, material, visible } of shown) {
      mesh.material = material;
      mesh.visible = visible;
    }
  }
  const blob = new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' });
  downloadBlob(blob, filename);
}

/**
 * Standard OpenPose COCO-18 Keypoint indices & bone connections + colors
 * for ControlNet / AI reference workflows.
 */
const OPENPOSE_LIMBS: Array<{
  a: number;
  b: number;
  color: string;
}> = [
  { a: 1, b: 2, color: '#ff0000' }, // Neck -> RShoulder
  { a: 1, b: 5, color: '#ff5500' }, // Neck -> LShoulder
  { a: 2, b: 3, color: '#ffaa00' }, // RShoulder -> RElbow
  { a: 3, b: 4, color: '#ffff00' }, // RElbow -> RWrist
  { a: 5, b: 6, color: '#aaff00' }, // LShoulder -> LElbow
  { a: 6, b: 7, color: '#55ff00' }, // LElbow -> LWrist
  { a: 1, b: 8, color: '#00ff00' }, // Neck -> RHip
  { a: 8, b: 9, color: '#00ff55' }, // RHip -> RKnee
  { a: 9, b: 10, color: '#00ffaa' }, // RKnee -> RAnkle
  { a: 1, b: 11, color: '#00ffff' }, // Neck -> LHip
  { a: 11, b: 12, color: '#00aaff' }, // LHip -> LKnee
  { a: 12, b: 13, color: '#0055ff' }, // LKnee -> LAnkle
  { a: 1, b: 0, color: '#0000ff' }, // Neck -> Nose
  { a: 0, b: 14, color: '#5500ff' }, // Nose -> REye
  { a: 14, b: 16, color: '#aa00ff' }, // REye -> REar
  { a: 0, b: 15, color: '#ff00ff' }, // Nose -> LEye
  { a: 15, b: 17, color: '#ff00aa' }, // LEye -> LEar
];

const KEYPOINT_COLORS = [
  '#ff0000', '#ff5500', '#ffaa00', '#ffff00', '#aaff00', '#55ff00',
  '#00ff00', '#00ff55', '#00ffaa', '#00ffff', '#00aaff', '#0055ff',
  '#0000ff', '#5500ff', '#aa00ff', '#ff00ff', '#ff00aa', '#ff0055',
];

/**
 * Renders an OpenPose / COCO-18 colored stick-figure pass onto an offscreen canvas
 * matching the exact Render Camera projection and active Fisheye distortion.
 */
export function renderOpenPoseCanvas(
  width: number,
  height: number,
  camera: THREE.Camera,
  runtimes: CharacterRuntime[],
  cameraSettings: CameraSettings
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  camera.updateMatrixWorld(true);
  const aspect = width / Math.max(height, 1);

  const projectPoint = (worldPos: THREE.Vector3): [number, number] | null => {
    const p = worldPos.clone().project(camera);
    if (p.z < -1 || p.z > 1) return null;
    const warped = warpNDCToFisheye(
      p.x,
      p.y,
      aspect,
      cameraSettings.fisheyeMode,
      cameraSettings.fisheyeStrength
    );
    if (cameraSettings.fisheyeCircular && cameraSettings.fisheyeMode !== 'rectilinear') {
      const r = Math.hypot(warped.x * aspect, warped.y);
      if (r > 1.0) return null;
    }
    return [((warped.x + 1) * 0.5) * width, ((1 - warped.y) * 0.5) * height];
  };

  const boneWorld = (rt: CharacterRuntime, slot: string): THREE.Vector3 | null => {
    const b = rt.slotBones.get(slot);
    if (!b) return null;
    const v = new THREE.Vector3();
    b.getWorldPosition(v);
    return v;
  };

  for (const rt of runtimes) {
    if (!rt.rootGroup.visible) continue;
    rt.rootGroup.updateMatrixWorld(true);

    const neck = boneWorld(rt, 'Neck');
    const rSh = boneWorld(rt, 'RightArm') ?? boneWorld(rt, 'RightShoulder');
    const rEl = boneWorld(rt, 'RightForeArm');
    const rWr = boneWorld(rt, 'RightHand');
    const lSh = boneWorld(rt, 'LeftArm') ?? boneWorld(rt, 'LeftShoulder');
    const lEl = boneWorld(rt, 'LeftForeArm');
    const lWr = boneWorld(rt, 'LeftHand');
    const rHip = boneWorld(rt, 'RightUpLeg');
    const rKn = boneWorld(rt, 'RightLeg');
    const rAn = boneWorld(rt, 'RightFoot');
    const lHip = boneWorld(rt, 'LeftUpLeg');
    const lKn = boneWorld(rt, 'LeftLeg');
    const lAn = boneWorld(rt, 'LeftFoot');

    const face = faceKeypoints(rt);

    const worldKeypoints: (THREE.Vector3 | null)[] = [
      face?.nose ?? null, // 0 Nose
      neck, // 1 Neck
      rSh,  // 2 RShoulder
      rEl,  // 3 RElbow
      rWr,  // 4 RWrist
      lSh,  // 5 LShoulder
      lEl,  // 6 LElbow
      lWr,  // 7 LWrist
      rHip, // 8 RHip
      rKn,  // 9 RKnee
      rAn,  // 10 RAnkle
      lHip, // 11 LHip
      lKn,  // 12 LKnee
      lAn,  // 13 LAnkle
      face?.rEye ?? null, // 14 REye
      face?.lEye ?? null, // 15 LEye
      face?.rEar ?? null, // 16 REar
      face?.lEar ?? null, // 17 LEar
    ];

    const pts2d = worldKeypoints.map((kp) => (kp ? projectPoint(kp) : null));
    const strokeW = Math.max(3, Math.round(Math.min(width, height) * 0.0085));

    ctx.lineCap = 'round';
    ctx.lineWidth = strokeW;
    ctx.globalAlpha = 0.88;

    for (const limb of OPENPOSE_LIMBS) {
      const pa = pts2d[limb.a];
      const pb = pts2d[limb.b];
      if (!pa || !pb) continue;
      ctx.strokeStyle = limb.color;
      ctx.beginPath();
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pb[0], pb[1]);
      ctx.stroke();
    }

    ctx.globalAlpha = 1.0;
    const dotR = Math.max(3, strokeW * 0.68);
    pts2d.forEach((pt, idx) => {
      if (!pt) return;
      ctx.fillStyle = KEYPOINT_COLORS[idx] ?? '#ffffff';
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], dotR, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  return canvas;
}

export const AUTOSAVE_STORAGE_KEY = 'figurestudio_autosave_v1';

/** Returns false when the browser refused the write (storage full or blocked). */
export function saveProjectToLocalStorage(project: SceneProjectJSONV1): boolean {
  try {
    localStorage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(project));
    return true;
  } catch {
    return false;
  }
}

export const AUTOSAVE_BACKUP_KEY = `${AUTOSAVE_STORAGE_KEY}_backup`;

export function readRawAutosave(): string | null {
  try {
    return localStorage.getItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Keeps a copy of an autosave that could not be restored. */
export function backupAutosave(raw: string): boolean {
  try {
    localStorage.setItem(AUTOSAVE_BACKUP_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

/** Null when there is no autosave or it is not a valid scene. */
export function loadProjectFromLocalStorage(): SceneProjectJSONV1 | null {
  try {
    const raw = readRawAutosave();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SceneProjectJSONV1;
    if (validateSceneJSON(parsed)) {
      return {
        ...parsed,
        anatomicalLimits: parsed.anatomicalLimits ?? false,
        snapIKOnRelease: parsed.snapIKOnRelease ?? true,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function validatePoseJSON(data: unknown): data is PoseJSONV1 {
  return poseProblem(data) === null;
}

export function validateSceneJSON(data: unknown): data is SceneProjectJSONV1 {
  return sceneProblem(data) === null;
}

export function buildSceneProjectJSON(params: {
  characters: CharacterData[];
  activeCharacterId: string | null;
  camera: CameraSettings;
  viewportCamera: { position: [number, number, number]; target: [number, number, number]; zoom?: number };
  lights: SceneProjectJSONV1['lights'];
  environment: SceneProjectJSONV1['environment'];
  display: SceneProjectJSONV1['display'];
  anatomicalLimits: boolean;
  mirrorMode: boolean;
  snapIKOnRelease?: boolean;
  autopose?: SceneProjectJSONV1['autopose'];
  props?: SceneProjectJSONV1['props'];
  propDataMap?: SceneProjectJSONV1['propDataMap'];
}): SceneProjectJSONV1 {
  return {
    schema: 'figurestudio.scene',
    version: 1,
    createdAt: new Date().toISOString(),
    ...params,
  };
}
