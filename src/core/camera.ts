import * as THREE from 'three';
import type { CameraBookmark, CameraSettings } from './types';

export type CameraViewPreset =
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'threeQuarter';

/**
 * Converts vertical FOV (degrees) to equivalent focal length (mm) for a given sensor width (mm)
 * assuming 16:9 or current aspect ratio. Uses standard horizontal/35mm-equivalent conversion.
 */
export function fovToFocalLengthMm(
  fovDeg: number,
  sensorWidthMm = 36,
  aspect = 16 / 9
): number {
  const sensorHeightMm = sensorWidthMm / Math.max(aspect, 0.1);
  const rad = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(fovDeg, 8, 150));
  return sensorHeightMm / (2 * Math.tan(rad * 0.5));
}

export function focalLengthMmToFov(
  focalMm: number,
  sensorWidthMm = 36,
  aspect = 16 / 9
): number {
  const sensorHeightMm = sensorWidthMm / Math.max(aspect, 0.1);
  const rad = 2 * Math.atan(sensorHeightMm / (2 * Math.max(focalMm, 1)));
  return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(rad), 8, 150);
}

/**
 * Computes new camera position during Dolly Zoom (Vertigo effect) so the subject
 * at `target` maintains constant apparent size as FOV changes.
 */
export function computeDollyZoomPosition(
  currentPos: THREE.Vector3,
  target: THREE.Vector3,
  refDistance: number,
  refFovDeg: number,
  newFovDeg: number
): THREE.Vector3 {
  const refHalf = Math.tan(THREE.MathUtils.degToRad(refFovDeg) * 0.5);
  const newHalf = Math.tan(THREE.MathUtils.degToRad(newFovDeg) * 0.5);
  const newDist = THREE.MathUtils.clamp(
    refDistance * (refHalf / Math.max(newHalf, 0.02)),
    0.45,
    45
  );
  const dir = currentPos.clone().sub(target);
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
  dir.normalize();
  return target.clone().addScaledVector(dir, newDist);
}

export function getPresetCameraTransform(
  preset: CameraViewPreset,
  target = new THREE.Vector3(0, 0.92, 0),
  distance = 3.2
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const t = target.clone();
  const offset = new THREE.Vector3();
  switch (preset) {
    case 'front':
      offset.set(0, 0.08, distance);
      break;
    case 'back':
      offset.set(0, 0.08, -distance);
      break;
    case 'left':
      offset.set(distance, 0.08, 0);
      break;
    case 'right':
      offset.set(-distance, 0.08, 0);
      break;
    case 'top':
      offset.set(0, distance, 0.001);
      break;
    case 'bottom':
      offset.set(0, -distance, 0.001);
      break;
    case 'threeQuarter':
    default:
      offset.set(distance * 0.58, distance * 0.24, distance * 0.78);
      break;
  }
  return { position: t.clone().add(offset), target: t };
}

export function createDefaultCameraSettings(): CameraSettings {
  const bookmarks: (CameraBookmark | null)[] = [
    {
      name: '3/4 Hero',
      position: [1.85, 1.45, 2.55],
      target: [0, 0.92, 0],
      fov: 40,
      roll: 0,
      orthographic: false,
    },
    {
      name: 'Front Full',
      position: [0, 1.0, 3.1],
      target: [0, 0.92, 0],
      fov: 38,
      roll: 0,
      orthographic: false,
    },
    {
      name: 'Low Dynamic',
      position: [1.1, 0.35, 1.9],
      target: [0, 1.05, 0],
      fov: 68,
      roll: -6,
      orthographic: false,
    },
    null,
    null,
  ];

  return {
    orthographic: false,
    fov: 40,
    sensorWidthMm: 36,
    dollyZoomEnabled: false,
    dollyReferenceDistance: 3.1,
    dollyReferenceFov: 40,
    roll: 0,
    fisheyeMode: 'rectilinear',
    fisheyeStrength: 0.65,
    fisheyeCircular: false,
    useRenderCamera: false,
    renderCameraState: {
      position: [1.85, 1.45, 2.55],
      target: [0, 0.92, 0],
      fov: 40,
      roll: 0,
      orthographic: false,
    },
    bookmarks,
    overlays: {
      ruleOfThirds: false,
      goldenRatio: false,
      centerCross: false,
      safeFrame: false,
      horizonLine: false,
      aspectPreset: 'free',
      customAspectW: 16,
      customAspectH: 9,
    },
  };
}

/** A stored orthographic zoom, or 1 for older saves and unusable values. */
export function safeZoom(zoom: unknown): number {
  return typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}
