import * as THREE from 'three';
import { resolveAssetUrl } from './assetUrl';
import { externalGltfFiles } from './gltfExternal';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { createProceduralMannequin } from '../core/mannequin';
import type { AnimationClipSummary, RigDebugInfo } from '../core/types';

export interface LoadedModelResult {
  /** Wrapper group named 'characterRoot' holding normalized scale & ground offset */
  object: THREE.Group;
  sourceType: 'procedural' | 'glb' | 'fbx';
  name: string;
  bones: THREE.Bone[];
  debugInfo: Omit<RigDebugInfo, 'hipsWorldPos'>;
}

const TARGET_CHARACTER_HEIGHT = 1.75;

/**
 * Extracts all unique THREE.Bone objects in an object hierarchy,
 * prioritizing actual `SkinnedMesh.skeleton.bones` instances first so any duplicate
 * non-skinned helper bones with the same name never shadow real skinned bones.
 */
export function extractBones(root: THREE.Object3D): THREE.Bone[] {
  const seen = new Set<THREE.Bone>();
  const all: THREE.Bone[] = [];

  // Pass 1: Actual skeleton-bound bones (authoritative for deformation)
  root.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      const skel = (obj as THREE.SkinnedMesh).skeleton;
      if (skel) {
        for (const b of skel.bones) {
          if (b && !seen.has(b)) {
            seen.add(b);
            all.push(b);
          }
        }
      }
    }
  });

  // Pass 2: Any remaining loose/unweighted Bone objects in the scene hierarchy
  root.traverse((obj) => {
    if ((obj as THREE.Bone).isBone && !seen.has(obj as THREE.Bone)) {
      seen.add(obj as THREE.Bone);
      all.push(obj as THREE.Bone);
    }
  });

  // Pass 3: De-duplicate by name.
  // Mixamo FBX files (e.g. X Bot with a separate "Joints" mesh) contain a second skeleton whose bones
  // are same-named, zero-transform children of the real bones. Everything in the app (rest pose,
  // IK, FK, pose export) is keyed by name, so exactly ONE bone per name must be exposed: the real one.
  // The shadow copies are never written to, so they keep following their parent (identity local transform)
  // and the meshes skinned to them still deform correctly.
  const score = (b: THREE.Bone): number => {
    let sc = 0;
    if (!b.parent || !(b.parent as THREE.Bone).isBone || b.parent.name !== b.name) sc += 100; // not a same-name shadow child
    sc += b.children.filter((c) => (c as THREE.Bone).isBone).length * 2;
    if (b.position.lengthSq() > 1e-12) sc += 5;
    return sc;
  };
  const best = new Map<string, THREE.Bone>();
  for (const b of all) {
    const cur = best.get(b.name);
    if (!cur || score(b) > score(cur)) best.set(b.name, b);
  }
  return all.filter((b) => best.get(b.name) === b);
}

function summarizeClips(clips?: THREE.AnimationClip[]): AnimationClipSummary[] {
  if (!clips || clips.length === 0) return [];
  return clips.map((c) => ({
    name: c.name || '(unnamed)',
    duration: Number(c.duration.toFixed(4)),
    tracksCount: c.tracks?.length ?? 0,
  }));
}

/**
 * Collects SkinnedMesh count, unique Skeleton count, and armature scale
 * without mutating any bone or armature local scales.
 */
export function collectModelDebugStats(
  characterRoot: THREE.Object3D,
  rawModelHeight: number,
  characterRootScale: number,
  meta?: {
    sourceFileName: string;
    loaderUsed: RigDebugInfo['loaderUsed'];
    animationClipsFound: AnimationClipSummary[];
  }
): Omit<RigDebugInfo, 'hipsWorldPos'> {
  let skinnedMeshCount = 0;
  const skeletons = new Set<THREE.Skeleton>();
  let armatureScale: [number, number, number] = [1, 1, 1];
  let foundArmature = false;

  characterRoot.traverse((child) => {
    if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
      const sm = child as THREE.SkinnedMesh;
      skinnedMeshCount++;
      if (sm.skeleton) {
        skeletons.add(sm.skeleton);
      }
    }
    if (!foundArmature && child !== characterRoot) {
      const isArmature =
        /armature|mixamo|rig|skeleton|root/i.test(child.name) ||
        child.children.some((c) => (c as THREE.Bone).isBone);
      if (isArmature) {
        armatureScale = [child.scale.x, child.scale.y, child.scale.z];
        foundArmature = true;
      }
    }
  });

  return {
    sourceFileName: meta?.sourceFileName ?? 'ProceduralMannequin',
    loaderUsed: meta?.loaderUsed ?? 'Procedural',
    skinnedMeshCount,
    skeletonCount: skeletons.size,
    armatureScale,
    characterRootScale,
    rawModelHeight,
    animationClipsFound: meta?.animationClipsFound ?? [],
  };
}

/**
 * Strips any embedded animations, wraps the imported model in a `characterRoot` Group,
 * and applies height normalization (~1.75 units) and ground alignment ONLY to `characterRoot`.
 * Never modifies bone local scales or recomputes bind poses.
 */
export function normalizeImportedModel(
  object: THREE.Object3D,
  meta?: {
    sourceFileName: string;
    loaderUsed: RigDebugInfo['loaderUsed'];
    extraClips?: THREE.AnimationClip[];
  }
): {
  characterRoot: THREE.Group;
  debugInfo: Omit<RigDebugInfo, 'hipsWorldPos'>;
} {
  const seenClips = new Set<THREE.AnimationClip>();
  const collectedClips: THREE.AnimationClip[] = [];
  const pushClips = (list?: THREE.AnimationClip[]) => {
    if (!list) return;
    for (const c of list) {
      if (!seenClips.has(c)) {
        seenClips.add(c);
        collectedClips.push(c);
      }
    }
  };
  pushClips(meta?.extraClips);
  pushClips(object.animations);

  // Discard any embedded animations so rig starts cleanly in rest/T-pose
  object.animations = [];
  object.traverse((child) => {
    pushClips(child.animations);
    child.animations = [];
    if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
      const sm = child as THREE.SkinnedMesh;
      sm.frustumCulled = false;
      sm.castShadow = true;
      sm.receiveShadow = true;
    } else if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
    }
  });

  const characterRoot = new THREE.Group();
  characterRoot.name = 'characterRoot';
  characterRoot.add(object);

  characterRoot.updateMatrixWorld(true);
  characterRoot.traverse((child) => {
    if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
      (child as THREE.SkinnedMesh).skeleton?.update();
    }
  });

  const box = new THREE.Box3().setFromObject(characterRoot);
  const size = new THREE.Vector3();
  box.getSize(size);

  if (size.y <= 1e-4 || !Number.isFinite(size.y)) {
    const boneBox = new THREE.Box3();
    const tmp = new THREE.Vector3();
    for (const b of extractBones(characterRoot)) {
      b.getWorldPosition(tmp);
      boneBox.expandByPoint(tmp);
    }
    boneBox.getSize(size);
  }

  let scaleFactor = 1;
  if (size.y > 1e-4 && Number.isFinite(size.y)) {
    scaleFactor = TARGET_CHARACTER_HEIGHT / size.y;
    characterRoot.scale.setScalar(scaleFactor);
  }

  characterRoot.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(characterRoot);
  const center2 = new THREE.Vector3();
  box2.getCenter(center2);

  if (Number.isFinite(center2.x) && Number.isFinite(box2.min.y) && Number.isFinite(center2.z)) {
    characterRoot.position.set(-center2.x, -box2.min.y, -center2.z);
  }

  characterRoot.updateMatrixWorld(true);
  const debugInfo = collectModelDebugStats(characterRoot, size.y, scaleFactor, {
    sourceFileName: meta?.sourceFileName ?? (object.name || 'ImportedModel'),
    loaderUsed: meta?.loaderUsed ?? 'GLTFLoader',
    animationClipsFound: summarizeClips(collectedClips),
  });
  return { characterRoot, debugInfo };
}

function createGLTFLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  try {
    const dracoLoader = new DRACOLoader();
    // No decoder path: three's own copy is bundled with the app, so this works offline.
    loader.setDRACOLoader(dracoLoader);
  } catch {
    // Draco optional
  }
  return loader;
}

let cachedDefaultFbxBuffer: ArrayBuffer | null = null;
let cachedDefaultGlbBuffer: ArrayBuffer | null = null;

function looksLikeFBX(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 32) return false;
  const head = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(32, buffer.byteLength)));
  return head.startsWith('Kaydara FBX Binary') || head.trimStart().startsWith('; FBX');
}

function looksLikeGLB(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new Uint8Array(buffer, 0, 4);
  return view[0] === 0x67 && view[1] === 0x6c && view[2] === 0x54 && view[3] === 0x46; // 'glTF'
}

/** Fetches a static asset, rejecting SPA HTML fallbacks while tolerating blank Content-Type headers. */
async function fetchAssetBuffer(
  urls: string[],
  validator?: (buf: ArrayBuffer) => boolean
): Promise<ArrayBuffer | null> {
  for (const url of urls) {
    try {
      const response = await fetch(resolveAssetUrl(url), { credentials: 'same-origin' });
      if (!response.ok) {
        console.warn(`[FigureStudio] Asset fetch ${url} returned HTTP ${response.status}`);
        continue;
      }
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        console.warn(`[FigureStudio] Asset fetch ${url} returned HTML fallback`);
        continue;
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength <= 1024) continue;
      if (validator && !validator(buffer)) {
        console.warn(`[FigureStudio] Asset fetch ${url} failed magic-header validation (${buffer.byteLength} bytes)`);
        continue;
      }
      return buffer;
    } catch (err) {
      console.warn(`[FigureStudio] Asset fetch ${url} threw:`, err);
    }
  }
  return null;
}

/**
 * Loads the default character. Order of preference:
 *   1. /assets/default_model.fbx  (Mixamo X Bot shipped with the app)
 *   2. /assets/default_model.glb
 *   3. Procedural Mixamo-named mannequin (emergency fallback only)
 */
export async function loadDefaultOrFallbackCharacter(): Promise<LoadedModelResult> {
  // 1. Default FBX (X Bot)
  try {
    if (!cachedDefaultFbxBuffer) {
      const candidates = ['/assets/default_model.fbx', './assets/default_model.fbx'];
      if (typeof document !== 'undefined' && document.baseURI) {
        candidates.push(new URL('assets/default_model.fbx', document.baseURI).href);
      }
      cachedDefaultFbxBuffer = await fetchAssetBuffer(candidates, looksLikeFBX);
    }
    if (cachedDefaultFbxBuffer) {
      // Clone buffer slice so FBXLoader never mutates or detaches our cached copy
      const fbx = new FBXLoader().parse(cachedDefaultFbxBuffer.slice(0), '');
      const clips = fbx.animations ? [...fbx.animations] : [];
      fbx.animations = [];
      const { characterRoot, debugInfo } = normalizeImportedModel(fbx, {
        sourceFileName: 'default_model.fbx',
        loaderUsed: 'FBXLoader',
        extraClips: clips,
      });
      const bones = extractBones(characterRoot);
      if (bones.length > 0) {
        return {
          object: characterRoot,
          sourceType: 'fbx',
          name: 'X Bot',
          bones,
          debugInfo,
        };
      }
    }
  } catch (err) {
    cachedDefaultFbxBuffer = null;
    console.warn('[FigureStudio] Default FBX failed to load, trying GLB fallback:', err);
  }

  // 2. Default GLB
  try {
    if (!cachedDefaultGlbBuffer) {
      cachedDefaultGlbBuffer = await fetchAssetBuffer(
        ['/assets/default_model.glb', './assets/default_model.glb'],
        looksLikeGLB
      );
    }
    const glbBuffer = cachedDefaultGlbBuffer ? cachedDefaultGlbBuffer.slice(0) : null;
    if (glbBuffer) {
      const gltfLoader = createGLTFLoader();
      const gltf = await new Promise<{ scene: THREE.Group; animations?: THREE.AnimationClip[] }>(
        (resolve, reject) => {
          gltfLoader.parse(
            glbBuffer,
            '',
            (res) => resolve(res as { scene: THREE.Group; animations?: THREE.AnimationClip[] }),
            (err) => reject(err)
          );
        }
      );
      const clips = gltf.animations ? [...gltf.animations] : [];
      gltf.animations = [];
      const { characterRoot, debugInfo } = normalizeImportedModel(gltf.scene, {
        sourceFileName: 'default_model.glb',
        loaderUsed: 'GLTFLoader',
        extraClips: clips,
      });
      const bones = extractBones(characterRoot);
      if (bones.length > 0) {
        return {
          object: characterRoot,
          sourceType: 'glb',
          name: 'Default Character',
          bones,
          debugInfo,
        };
      }
    }
  } catch (err) {
    console.warn('[FigureStudio] Default GLB failed to load, using procedural mannequin:', err);
  }

  // 3. Procedural mannequin
  const mannequin = createProceduralMannequin();
  const characterRoot = new THREE.Group();
  characterRoot.name = 'characterRoot';
  characterRoot.add(mannequin);
  characterRoot.updateMatrixWorld(true);
  const debugInfo = collectModelDebugStats(characterRoot, 1.75, 1, {
    sourceFileName: 'ProceduralMannequin',
    loaderUsed: 'Procedural',
    animationClipsFound: [],
  });

  return {
    object: characterRoot,
    sourceType: 'procedural',
    name: 'Studio Mannequin',
    bones: extractBones(characterRoot),
    debugInfo,
  };
}

/**
 * Returns a fresh copy of the bundled default model buffer (FBX preferred, GLB fallback).
 */
export async function getDefaultModelAsset(): Promise<{
  buffer: ArrayBuffer;
  fileName: string;
  format: 'fbx' | 'glb';
} | null> {
  if (!cachedDefaultFbxBuffer) {
    const candidates = ['/assets/default_model.fbx', './assets/default_model.fbx'];
    if (typeof document !== 'undefined' && document.baseURI) {
      candidates.push(new URL('assets/default_model.fbx', document.baseURI).href);
    }
    cachedDefaultFbxBuffer = await fetchAssetBuffer(candidates, looksLikeFBX);
  }
  if (cachedDefaultFbxBuffer) {
    return {
      buffer: cachedDefaultFbxBuffer.slice(0),
      fileName: 'default_model.fbx',
      format: 'fbx',
    };
  }
  if (!cachedDefaultGlbBuffer) {
    cachedDefaultGlbBuffer = await fetchAssetBuffer(
      ['/assets/default_model.glb', './assets/default_model.glb'],
      looksLikeGLB
    );
  }
  if (cachedDefaultGlbBuffer) {
    return {
      buffer: cachedDefaultGlbBuffer.slice(0),
      fileName: 'default_model.glb',
      format: 'glb',
    };
  }
  return null;
}

/**
 * Parses an ArrayBuffer (.glb, .gltf, .fbx, .vrm) using the exact same pipeline as file import.
 */
export async function loadModelFromBuffer(
  buffer: ArrayBuffer,
  fileName: string
): Promise<LoadedModelResult> {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  const baseName = fileName.replace(/\.[^/.]+$/, '');
  const clonedBuffer = buffer.slice(0);

  if (ext === 'gltf') {
    const missing = externalGltfFiles(new TextDecoder().decode(buffer));
    if (missing.length > 0) {
      throw new Error(
        `"${fileName}" needs other files (${missing.slice(0, 3).join(', ')}). Import a single .glb, or a .gltf with everything embedded.`
      );
    }
  }

  if (ext === 'glb' || ext === 'gltf' || ext === 'vrm') {
    const loader = createGLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group; animations?: THREE.AnimationClip[] }>(
      (resolve, reject) => {
        loader.parse(
          clonedBuffer,
          '',
          (res) => resolve(res as { scene: THREE.Group; animations?: THREE.AnimationClip[] }),
          (err) => reject(err)
        );
      }
    );
    const clips = gltf.animations ? [...gltf.animations] : [];
    gltf.animations = [];
    const { characterRoot, debugInfo } = normalizeImportedModel(gltf.scene, {
      sourceFileName: fileName,
      loaderUsed: 'GLTFLoader',
      extraClips: clips,
    });
    const bones = extractBones(characterRoot);
    return {
      object: characterRoot,
      sourceType: 'glb',
      name: baseName,
      bones,
      debugInfo,
    };
  }

  if (ext === 'fbx') {
    const loader = new FBXLoader();
    const fbx = loader.parse(clonedBuffer, '');
    const clips = fbx.animations ? [...fbx.animations] : [];
    fbx.animations = [];
    const { characterRoot, debugInfo } = normalizeImportedModel(fbx, {
      sourceFileName: fileName,
      loaderUsed: 'FBXLoader',
      extraClips: clips,
    });
    const bones = extractBones(characterRoot);
    return {
      object: characterRoot,
      sourceType: 'fbx',
      name: baseName,
      bones,
      debugInfo,
    };
  }

  throw new Error(
    `Unsupported file format ".${ext}". Please import a .glb, .gltf, .fbx, or .vrm file.`
  );
}

/**
 * Parses an imported File (.glb, .gltf, .fbx, .vrm) client-side via ArrayBuffer.
 */
export async function loadModelFromFile(file: File): Promise<LoadedModelResult> {
  const buffer = await file.arrayBuffer();
  return loadModelFromBuffer(buffer, file.name);
}
