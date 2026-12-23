import { create } from 'zustand';
import { createDefaultCameraSettings } from '../core/camera';
import { sanitizeSelection } from '../core/historyReconcile';
import { historyManager, type HistorySnapshot } from '../core/history';
import { keepLockedRotations } from '../core/partLocks';
import { createDefaultEnvironment, createLightPreset } from '../core/lights';
import { createDefaultHandState } from '../core/poseService';
import { DEFAULT_PROPORTIONS } from '../core/rigSchema';
import type {
  AngleSnap,
  AutoposeRegionStiffness,
  AutoposeSettings,
  AutoposeStiffnessPreset,
  CameraBookmark,
  CameraSettings,
  CharacterData,
  CharacterProportions,
  DisplaySettings,
  EnvironmentSettings,
  FingerName,
  HandPoseState,
  HandSide,
  IKLimb,
  IKTargetKey,
  LightPresetId,
  LiveFKTestReport,
  ReferenceImageSettings,
  RigDebugInfo,
  RigValidationInfo,
  SceneLightData,
  ScenePropInstance,
  ScenePropMaterialParams,
  SelfTestReport,
  SharedPropData,
  TransformSpace,
  TransformTool,
  ViewModeParameters,
} from '../core/types';

export const AUTOPOSE_STIFFNESS_PRESETS: Record<
  Exclude<AutoposeStiffnessPreset, 'custom'>,
  AutoposeRegionStiffness
> = {
  loose: {
    hips: 0.52,
    spine: 0.46,
    shoulders: 0.32,
    neckHead: 0.35,
    arms: 0.14,
    legs: 0.24,
  },
  natural: {
    hips: 0.72,
    spine: 0.68,
    shoulders: 0.45,
    neckHead: 0.48,
    arms: 0.22,
    legs: 0.35,
  },
  stiff: {
    hips: 0.9,
    spine: 0.88,
    shoulders: 0.72,
    neckHead: 0.75,
    arms: 0.45,
    legs: 0.65,
  },
};

export const DEFAULT_AUTOPOSE_SETTINGS: AutoposeSettings = {
  bodyFollow: 70,
  stiffnessPreset: 'natural',
  regionStiffness: { ...AUTOPOSE_STIFFNESS_PRESETS.natural },
  plantFeet: true,
  allowStepping: false,
  balanceAssist: true,
  balanceStrength: 75,
  floorContact: true,
  naturalBias: 40,
  lookAtDraggedHand: false,
  mirrorDrag: false,
  stayCloseTo: 'start',
  showGhost: false,
  selfCollision: false,
  reachRange: false,
};

export const DEFAULT_VIEW_PARAMS: ViewModeParameters = {
  shaded: {
    exposure: 1.0,
    contrast: 1.0,
    saturation: 1.0,
  },
  clay: {
    color: '#d8d3cb',
    roughness: 0.62,
    metalness: 0.04,
  },
  unlit: {
    brightness: 1.0,
    saturation: 1.0,
  },
  wireframe: {
    color: '#f59e0b',
    opacity: 0.85,
    showBase: true,
  },
  xray: {
    color: '#7dd3fc',
    opacity: 0.34,
  },
  skeleton: {
    boneScale: 1.0,
    ghostOpacity: 0.14,
  },
  silhouette: {
    figureColor: '#050608',
    bgColor: '#f5f6f8',
  },
  depth: {
    near: 0.6,
    far: 9.0,
    gamma: 1.0,
    invert: false,
    autoRange: false,
  },
  normal: {
    contrast: 1.0,
  },
  lineart: {
    inkColor: '#17161a',
    paperColor: '#f7f3eb',
    thickness: 1.25,
    threshold: 0.22,
    hatchDensity: 1.15,
    hatchStrength: 0.72,
    shadowThreshold: 0.56,
    hatchAngle: 42,
    paperGrain: 0.18,
  },
};

export type InspectorTab =
  | 'scene'
  | 'character'
  | 'pose'
  | 'autopose'
  | 'camera'
  | 'lights'
  | 'display'
  | 'export';

export type SelectionTarget =
  | { kind: 'bone'; characterId: string; boneName: string }
  | { kind: 'ik'; characterId: string; targetKey: IKTargetKey }
  | { kind: 'palm'; characterId: string; side: HandSide }
  | { kind: 'fingerIK'; characterId: string; side: HandSide; finger: FingerName }
  | { kind: 'light'; lightId: string }
  | { kind: 'prop'; propId: string }
  | { kind: 'characterRoot'; characterId: string }
  | { kind: 'renderCamera' }
  | { kind: 'referencePlane' }
  | null;

interface StudioState {
  // Characters
  characters: CharacterData[];
  activeCharacterId: string | null;
  selection: SelectionTarget;
  hoveredLabel: string | null;
  limitHitBones: string[]; // bone names currently hitting anatomical limits
  rigDebugByCharId: Record<string, RigDebugInfo>;
  selfTestByCharId: Record<string, SelfTestReport>;
  liveFKTestByCharId: Record<string, LiveFKTestReport>;

  // Posing & Tools
  tool: TransformTool;
  space: TransformSpace;
  angleSnap: AngleSnap;
  mirrorMode: boolean;
  anatomicalLimits: boolean;
  snapIKOnRelease: boolean;
  autopose: AutoposeSettings;
  autoposeLimbOnly: boolean;
  autoposeBalanced: boolean | null;

  // Camera
  camera: CameraSettings;
  viewportCamera: {
    position: [number, number, number];
    target: [number, number, number];
    zoom?: number;
  };

  // Lighting & Environment
  lights: SceneLightData[];
  activeLightPreset: LightPresetId;
  environment: EnvironmentSettings;

  // Scene Props / Furniture (linked object data via `dataId`)
  props: ScenePropInstance[];
  propDataMap: Record<string, SharedPropData>;
  copiedPropId: string | null;

  // Display & Reference
  display: DisplaySettings;
  referenceImage: ReferenceImageSettings;

  // UI
  activeTab: InspectorTab;
  leftToolbarOpen: boolean;
  rightInspectorOpen: boolean;
  zenMode: boolean;
  showShortcutsModal: boolean;
  boneMappingCharId: string | null;
  showOnboardingHint: boolean;
  loadingMessage: string | null;
  errorMessage: string | null;
  statusMessage: string | null;
  canUndo: boolean;
  canRedo: boolean;

  // Actions
  setTool: (tool: TransformTool) => void;
  setSpace: (space: TransformSpace) => void;
  setAngleSnap: (snap: AngleSnap) => void;
  setMirrorMode: (v: boolean) => void;
  setAnatomicalLimits: (v: boolean) => void;
  setSnapIKOnRelease: (v: boolean) => void;
  updateAutopose: (patch: Partial<AutoposeSettings>) => void;
  setAutoposePreset: (preset: Exclude<AutoposeStiffnessPreset, 'custom'>) => void;
  setAutoposeRegionStiffness: (
    region: keyof AutoposeRegionStiffness,
    value: number
  ) => void;
  setAutoposeLimbOnly: (v: boolean) => void;
  setAutoposeBalanced: (v: boolean | null) => void;
  toggleAutoposePin: (charId: string, pinKey: string) => void;
  pinBothFeet: (charId: string) => void;
  unpinAllAutopose: (charId: string) => void;
  toggleCharacterPartLock: (charId: string, boneName: string) => void;
  setSelection: (sel: SelectionTarget) => void;
  setHoveredLabel: (label: string | null) => void;
  setLimitHitBones: (bones: string[]) => void;
  setRigDebugInfo: (charId: string, info: RigDebugInfo) => void;
  setSelfTestReport: (charId: string, report: SelfTestReport) => void;
  setLiveFKTestReport: (charId: string, report: LiveFKTestReport) => void;

  addCharacter: (char: CharacterData) => void;
  removeCharacter: (id: string) => void;
  setActiveCharacter: (id: string | null) => void;
  updateCharacter: (id: string, patch: Partial<CharacterData>) => void;
  updateCharacterRig: (id: string, rig: RigValidationInfo) => void;
  updateCharacterProportions: (id: string, prop: Partial<CharacterProportions>) => void;
  updateCharacterLimbBlend: (id: string, limb: IKLimb, blend: number) => void;
  togglePinTarget: (id: string, key: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot') => void;
  updateCharacterIKTarget: (id: string, key: IKTargetKey, pos: [number, number, number]) => void;
  updateCharacterHand: (
    id: string,
    side: HandSide,
    finger: FingerName | 'all',
    field: 'curl' | 'spread',
    value: number
  ) => void;
  setCharacterHandState: (id: string, side: HandSide, state: HandPoseState) => void;
  /** Marks hands whose finger bones were posed directly, so slider values are not reapplied over them. */
  markHandsCustomDriven: (id: string, sides: HandSide[]) => void;

  updateCamera: (patch: Partial<CameraSettings>) => void;
  updateCameraOverlays: (patch: Partial<CameraSettings['overlays']>) => void;
  setViewportCamera: (pos: [number, number, number], target: [number, number, number], zoom?: number) => void;
  saveCameraBookmark: (slot: number, bookmark: CameraBookmark) => void;

  setLights: (lights: SceneLightData[]) => void;
  applyLightPreset: (preset: LightPresetId) => void;
  addLight: (light: SceneLightData) => void;
  updateLight: (id: string, patch: Partial<SceneLightData>) => void;
  removeLight: (id: string) => void;
  updateEnvironment: (patch: Partial<EnvironmentSettings>) => void;

  // Props & Linked Data
  addProp: (prop: ScenePropInstance, sharedData?: SharedPropData) => void;
  updateProp: (id: string, patch: Partial<ScenePropInstance>) => void;
  removeProp: (id: string) => void;
  setPropData: (data: SharedPropData) => void;
  updateSharedPropData: (dataId: string, patch: Partial<SharedPropData>) => void;
  updateSharedPropMaterial: (
    dataId: string,
    matKey: string,
    patch: Partial<ScenePropMaterialParams>
  ) => void;
  setCopiedPropId: (id: string | null) => void;

  updateDisplay: (patch: Partial<DisplaySettings>) => void;
  updateViewParams: <K extends keyof ViewModeParameters>(
    mode: K,
    patch: Partial<ViewModeParameters[K]>
  ) => void;
  updateReferenceImage: (patch: Partial<ReferenceImageSettings>) => void;

  setActiveTab: (tab: InspectorTab) => void;
  setZenMode: (zen: boolean) => void;
  setShowShortcutsModal: (v: boolean) => void;
  setBoneMappingCharId: (id: string | null) => void;
  dismissOnboarding: () => void;
  setLoadingMessage: (msg: string | null) => void;
  setErrorMessage: (msg: string | null) => void;
  setStatusMessage: (msg: string | null) => void;

  pushHistory: (label: string) => void;
  clearHistory: () => void;
  undo: () => HistorySnapshot | null;
  redo: () => HistorySnapshot | null;
  restoreSnapshot: (snap: HistorySnapshot) => void;
}

export function createDefaultCharacterData(
  id: string,
  name: string,
  sourceType: CharacterData['sourceType'],
  rig: RigValidationInfo,
  targets: CharacterData['ik']['targets'],
  effectorRotations: CharacterData['ik']['effectorRotations']
): CharacterData {
  return {
    id,
    name,
    visible: true,
    sourceType,
    rig,
    ik: {
      enabled: rig.status !== 'unknown',
      limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
      pinned: { leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
      pinnedJoints: ['leftFoot', 'rightFoot'],
      targets,
      effectorRotations,
      spineAdjust: { bend: 0, twist: 0, lean: 0 },
      spineStiffness: 0.35,
      hipsFollow: 0.5,
      floorContact: true,
    },
    proportions: { ...DEFAULT_PROPORTIONS },
    clayOverride: false,
    clayColor: '#d5d0c8',
    clayRoughness: 0.62,
    hands: {
      left: createDefaultHandState(),
      right: createDefaultHandState(),
    },
    rootPosition: [0, 0, 0],
    rootRotation: [0, 0, 0, 1],
    boneRotations: {},
    hipsPosition: [0, 0.96, 0],
  };
}

const ONBOARDING_KEY = 'figurestudio_onboarding_seen_v1';

export const useStudioStore = create<StudioState>((set, get) => ({
  characters: [],
  activeCharacterId: null,
  selection: null,
  hoveredLabel: null,
  limitHitBones: [],
  rigDebugByCharId: {},
  selfTestByCharId: {},
  liveFKTestByCharId: {},

  tool: 'rotate',
  space: 'world',
  angleSnap: 0,
  mirrorMode: false,
  anatomicalLimits: false,
  snapIKOnRelease: true,
  autopose: structuredClone(DEFAULT_AUTOPOSE_SETTINGS),
  autoposeLimbOnly: false,
  autoposeBalanced: null,

  camera: createDefaultCameraSettings(),
  viewportCamera: {
    position: [1.85, 1.45, 2.55],
    target: [0, 0.92, 0],
  },

  lights: createLightPreset('studio3'),
  activeLightPreset: 'studio3',
  environment: createDefaultEnvironment(),

  props: [],
  propDataMap: {},
  copiedPropId: null,

  display: {
    renderMode: 'shaded',
    aoEnabled: false,
    aoIntensity: 0.48,
    aoRadius: 1.6,
    outlineEnabled: false,
    outlineThickness: 1.35,
    outlineColor: '#0b0d12',
    showBones: false,
    showJointHandles: false,
    showIKHandles: false,
    showCenterOfMass: false,
    showLightHelpers: false,
    showCameras: true,
    gizmoSize: 1.0,
    handlesAlwaysOnTop: true,
    viewParams: structuredClone(DEFAULT_VIEW_PARAMS),
  },

  referenceImage: {
    dataUrl: null,
    fileName: null,
    visible: true,
    opacity: 0.55,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    locked: false,
    layer: 'behind',
    mode: 'screen',
    aspect: 1,
    planePosition: [0, 1.0, -1.2],
    planeRotation: [0, 0, 0, 1],
    planeHeight: 1.8,
    planeDoubleSided: true,
  },

  activeTab: 'pose',
  leftToolbarOpen: true,
  rightInspectorOpen: true,
  zenMode: false,
  showShortcutsModal: false,
  boneMappingCharId: null,
  showOnboardingHint:
    typeof window !== 'undefined' ? !localStorage.getItem(ONBOARDING_KEY) : true,
  loadingMessage: null,
  errorMessage: null,
  statusMessage: null,
  canUndo: false,
  canRedo: false,

  setTool: (tool) => set({ tool }),
  setSpace: (space) => set({ space }),
  setAngleSnap: (angleSnap) => set({ angleSnap }),
  setMirrorMode: (mirrorMode) => set({ mirrorMode }),
  setAnatomicalLimits: (anatomicalLimits) => set({ anatomicalLimits }),
  setSnapIKOnRelease: (snapIKOnRelease) => set({ snapIKOnRelease }),
  updateAutopose: (patch) =>
    set((s) => ({
      autopose: {
        ...s.autopose,
        ...patch,
        regionStiffness: patch.regionStiffness
          ? { ...s.autopose.regionStiffness, ...patch.regionStiffness }
          : s.autopose.regionStiffness,
      },
    })),
  setAutoposePreset: (preset) =>
    set((s) => ({
      autopose: {
        ...s.autopose,
        stiffnessPreset: preset,
        regionStiffness: { ...AUTOPOSE_STIFFNESS_PRESETS[preset] },
      },
    })),
  setAutoposeRegionStiffness: (region, value) =>
    set((s) => ({
      autopose: {
        ...s.autopose,
        stiffnessPreset: 'custom',
        regionStiffness: {
          ...s.autopose.regionStiffness,
          [region]: Math.max(0, Math.min(1, value)),
        },
      },
    })),
  setAutoposeLimbOnly: (autoposeLimbOnly) => set({ autoposeLimbOnly }),
  setAutoposeBalanced: (autoposeBalanced) => set({ autoposeBalanced }),
  toggleAutoposePin: (charId, pinKey) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== charId) return c;
        const baseJoints = new Set(c.ik.pinnedJoints ?? []);
        if (c.ik.pinned.leftHand) baseJoints.add('leftHand');
        if (c.ik.pinned.rightHand) baseJoints.add('rightHand');
        if (c.ik.pinned.leftFoot) baseJoints.add('leftFoot');
        if (c.ik.pinned.rightFoot) baseJoints.add('rightFoot');

        if (baseJoints.has(pinKey)) {
          baseJoints.delete(pinKey);
        } else {
          baseJoints.add(pinKey);
        }
        const nextPinned = {
          leftHand: baseJoints.has('leftHand'),
          rightHand: baseJoints.has('rightHand'),
          leftFoot: baseJoints.has('leftFoot'),
          rightFoot: baseJoints.has('rightFoot'),
        };
        return {
          ...c,
          ik: {
            ...c.ik,
            pinned: nextPinned,
            pinnedJoints: Array.from(baseJoints),
          },
        };
      }),
    })),
  pinBothFeet: (charId) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== charId) return c;
        const baseJoints = new Set(c.ik.pinnedJoints ?? []);
        baseJoints.add('leftFoot');
        baseJoints.add('rightFoot');
        return {
          ...c,
          ik: {
            ...c.ik,
            pinned: { ...c.ik.pinned, leftFoot: true, rightFoot: true },
            pinnedJoints: Array.from(baseJoints),
          },
        };
      }),
    })),
  unpinAllAutopose: (charId) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== charId) return c;
        return {
          ...c,
          ik: {
            ...c.ik,
            pinned: { leftHand: false, rightHand: false, leftFoot: false, rightFoot: false },
            pinnedJoints: [],
          },
        };
      }),
    })),
  toggleCharacterPartLock: (charId, boneName) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== charId) return c;
        const setLocked = new Set(c.lockedParts ?? []);
        if (setLocked.has(boneName)) {
          setLocked.delete(boneName);
        } else {
          setLocked.add(boneName);
        }
        return {
          ...c,
          lockedParts: Array.from(setLocked),
        };
      }),
    })),
  setSelection: (selection) => set({ selection }),
  setHoveredLabel: (hoveredLabel) => set({ hoveredLabel }),
  setLimitHitBones: (limitHitBones) => set({ limitHitBones }),
  setRigDebugInfo: (charId, info) =>
    set((s) => ({ rigDebugByCharId: { ...s.rigDebugByCharId, [charId]: info } })),
  setSelfTestReport: (charId, report) =>
    set((s) => ({ selfTestByCharId: { ...s.selfTestByCharId, [charId]: report } })),
  setLiveFKTestReport: (charId, report) =>
    set((s) => ({ liveFKTestByCharId: { ...s.liveFKTestByCharId, [charId]: report } })),

  addCharacter: (char) =>
    set((s) => ({
      characters: [...s.characters, char],
      activeCharacterId: char.id,
    })),

  removeCharacter: (id) =>
    set((s) => {
      const next = s.characters.filter((c) => c.id !== id);
      const nextActive =
        s.activeCharacterId === id ? (next[0]?.id ?? null) : s.activeCharacterId;
      return {
        characters: next,
        // Backstop: a prop must never point at a character that no longer exists.
        props: s.props.map((p) => (p.attachment?.characterId === id ? { ...p, attachment: null } : p)),
        activeCharacterId: nextActive,
        selection:
          s.selection && 'characterId' in s.selection && s.selection.characterId === id
            ? null
            : s.selection,
      };
    }),

  setActiveCharacter: (id) => set({ activeCharacterId: id }),

  updateCharacter: (id, patch) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== id) return c;
        const boneRotations = patch.boneRotations && keepLockedRotations(c, patch.boneRotations);
        return { ...c, ...patch, ...(boneRotations ? { boneRotations } : {}) };
      }),
    })),

  updateCharacterRig: (id, rig) =>
    set((s) => ({
      characters: s.characters.map((c) =>
        c.id === id
          ? { ...c, rig, ik: { ...c.ik, enabled: rig.status !== 'unknown' } }
          : c
      ),
    })),

  updateCharacterProportions: (id, prop) =>
    set((s) => ({
      characters: s.characters.map((c) =>
        c.id === id ? { ...c, proportions: { ...c.proportions, ...prop } } : c
      ),
    })),

  updateCharacterLimbBlend: (id, limb, blend) =>
    set((s) => ({
      characters: s.characters.map((c) =>
        c.id === id
          ? {
              ...c,
              ik: { ...c.ik, limbBlend: { ...c.ik.limbBlend, [limb]: blend } },
            }
          : c
      ),
    })),

  togglePinTarget: (id, key) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== id) return c;
        const nextVal = !c.ik.pinned[key];
        const nextJoints = new Set(c.ik.pinnedJoints ?? []);
        if (c.ik.pinned.leftHand) nextJoints.add('leftHand');
        if (c.ik.pinned.rightHand) nextJoints.add('rightHand');
        if (c.ik.pinned.leftFoot) nextJoints.add('leftFoot');
        if (c.ik.pinned.rightFoot) nextJoints.add('rightFoot');
        if (nextVal) nextJoints.add(key);
        else nextJoints.delete(key);
        return {
          ...c,
          ik: {
            ...c.ik,
            pinned: { ...c.ik.pinned, [key]: nextVal },
            pinnedJoints: Array.from(nextJoints),
          },
        };
      }),
    })),

  updateCharacterIKTarget: (id, key, pos) =>
    set((s) => ({
      characters: s.characters.map((c) =>
        c.id === id
          ? { ...c, ik: { ...c.ik, targets: { ...c.ik.targets, [key]: pos } } }
          : c
      ),
    })),

  updateCharacterHand: (id, side, finger, field, value) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== id) return c;
        const hand = {
          ...c.hands[side],
          [field]: { ...c.hands[side][field] },
          // A single finger change must not mark the rest of a hand-posed hand as slider driven.
          customDriven: finger !== 'all' && Boolean(c.hands[side].customDriven),
        };
        if (finger === 'all') {
          for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky'] as FingerName[]) {
            hand[field][f] = value;
          }
        } else {
          hand[field][finger] = value;
        }
        return { ...c, hands: { ...c.hands, [side]: hand } };
      }),
    })),

  markHandsCustomDriven: (id, sides) =>
    set((s) => ({
      characters: s.characters.map((c) => {
        if (c.id !== id) return c;
        const hands = { ...c.hands };
        for (const side of sides) hands[side] = { ...hands[side], customDriven: true };
        return { ...c, hands };
      }),
    })),

  setCharacterHandState: (id, side, state) =>
    set((s) => ({
      characters: s.characters.map((c) =>
        c.id === id ? { ...c, hands: { ...c.hands, [side]: structuredClone(state) } } : c
      ),
    })),

  updateCamera: (patch) => set((s) => ({ camera: { ...s.camera, ...patch } })),
  updateCameraOverlays: (patch) =>
    set((s) => ({
      camera: { ...s.camera, overlays: { ...s.camera.overlays, ...patch } },
    })),
  setViewportCamera: (position, target, zoom) => set({ viewportCamera: { position, target, zoom } }),
  saveCameraBookmark: (slot, bookmark) =>
    set((s) => {
      const next = [...s.camera.bookmarks];
      next[slot] = bookmark;
      return { camera: { ...s.camera, bookmarks: next } };
    }),

  setLights: (lights) => set({ lights }),
  applyLightPreset: (preset) =>
    set({ lights: createLightPreset(preset), activeLightPreset: preset }),
  addLight: (light) => set((s) => ({ lights: [...s.lights, light] })),
  updateLight: (id, patch) =>
    set((s) => ({
      lights: s.lights.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    })),
  removeLight: (id) =>
    set((s) => ({
      lights: s.lights.filter((l) => l.id !== id),
      selection:
        s.selection?.kind === 'light' && s.selection.lightId === id ? null : s.selection,
    })),
  updateEnvironment: (patch) =>
    set((s) => ({ environment: { ...s.environment, ...patch } })),

  addProp: (prop, sharedData) =>
    set((s) => ({
      props: [...s.props, prop],
      propDataMap: sharedData
        ? { ...s.propDataMap, [sharedData.dataId]: sharedData }
        : s.propDataMap,
    })),

  updateProp: (id, patch) =>
    set((s) => ({
      props: s.props.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    })),

  removeProp: (id) =>
    set((s) => {
      const target = s.props.find((p) => p.id === id);
      const nextProps = s.props.filter((p) => p.id !== id);
      const nextDataMap = { ...s.propDataMap };
      if (target && !nextProps.some((p) => p.dataId === target.dataId)) {
        delete nextDataMap[target.dataId];
      }
      return {
        props: nextProps,
        propDataMap: nextDataMap,
        copiedPropId: s.copiedPropId === id ? null : s.copiedPropId,
        selection:
          s.selection?.kind === 'prop' && s.selection.propId === id ? null : s.selection,
      };
    }),

  setPropData: (data) =>
    set((s) => ({
      propDataMap: { ...s.propDataMap, [data.dataId]: data },
    })),

  updateSharedPropData: (dataId, patch) =>
    set((s) => {
      const existing = s.propDataMap[dataId];
      if (!existing) return s;
      return {
        propDataMap: {
          ...s.propDataMap,
          [dataId]: { ...existing, ...patch },
        },
      };
    }),

  updateSharedPropMaterial: (dataId, matKey, patch) =>
    set((s) => {
      const existing = s.propDataMap[dataId];
      const existingMat = existing?.materials[matKey];
      if (!existing || !existingMat) return s;
      return {
        propDataMap: {
          ...s.propDataMap,
          [dataId]: {
            ...existing,
            materials: {
              ...existing.materials,
              [matKey]: { ...existingMat, ...patch },
            },
          },
        },
      };
    }),

  setCopiedPropId: (copiedPropId) => set({ copiedPropId }),

  updateDisplay: (patch) => set((s) => ({ display: { ...s.display, ...patch } })),
  updateViewParams: (mode, patch) =>
    set((s) => ({
      display: {
        ...s.display,
        viewParams: {
          ...s.display.viewParams,
          [mode]: { ...s.display.viewParams[mode], ...patch },
        },
      },
    })),
  updateReferenceImage: (patch) =>
    set((s) => ({ referenceImage: { ...s.referenceImage, ...patch } })),

  setActiveTab: (activeTab) => set({ activeTab, rightInspectorOpen: true, zenMode: false }),
  setZenMode: (zenMode) => set({ zenMode }),
  setShowShortcutsModal: (showShortcutsModal) => set({ showShortcutsModal }),
  setBoneMappingCharId: (boneMappingCharId) => set({ boneMappingCharId }),
  dismissOnboarding: () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(ONBOARDING_KEY, '1');
    }
    set({ showOnboardingHint: false });
  },
  setLoadingMessage: (loadingMessage) => set({ loadingMessage }),
  setErrorMessage: (errorMessage) => set({ errorMessage }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  clearHistory: () => {
    historyManager.clear();
    set({ canUndo: false, canRedo: false });
  },

  pushHistory: (label) => {
    const s = get();
    historyManager.push({
      label,
      characters: s.characters,
      activeCharacterId: s.activeCharacterId,
      camera: s.camera,
      viewportCamera: s.viewportCamera,
      lights: s.lights,
      environment: s.environment,
      props: s.props,
      propDataMap: s.propDataMap,
    });
    set({ canUndo: historyManager.canUndo(), canRedo: historyManager.canRedo() });
  },

  undo: () => {
    const s = get();
    const prev = historyManager.undo({
      label: 'current',
      characters: s.characters,
      activeCharacterId: s.activeCharacterId,
      camera: s.camera,
      viewportCamera: s.viewportCamera,
      lights: s.lights,
      environment: s.environment,
      props: s.props,
      propDataMap: s.propDataMap,
    });
    if (prev) {
      set({
        selection: sanitizeSelection(s.selection, { ...prev, props: prev.props ?? [] }),
        characters: prev.characters,
        activeCharacterId: prev.activeCharacterId,
        camera: prev.camera,
        viewportCamera: prev.viewportCamera,
        lights: prev.lights,
        environment: prev.environment,
        props: prev.props ?? [],
        propDataMap: prev.propDataMap ?? {},
        canUndo: historyManager.canUndo(),
        canRedo: historyManager.canRedo(),
      });
    }
    return prev;
  },

  redo: () => {
    const s = get();
    const next = historyManager.redo({
      label: 'current',
      characters: s.characters,
      activeCharacterId: s.activeCharacterId,
      camera: s.camera,
      viewportCamera: s.viewportCamera,
      lights: s.lights,
      environment: s.environment,
      props: s.props,
      propDataMap: s.propDataMap,
    });
    if (next) {
      set({
        selection: sanitizeSelection(s.selection, { ...next, props: next.props ?? [] }),
        characters: next.characters,
        activeCharacterId: next.activeCharacterId,
        camera: next.camera,
        viewportCamera: next.viewportCamera,
        lights: next.lights,
        environment: next.environment,
        props: next.props ?? [],
        propDataMap: next.propDataMap ?? {},
        canUndo: historyManager.canUndo(),
        canRedo: historyManager.canRedo(),
      });
    }
    return next;
  },

  restoreSnapshot: (snap) => {
    set({
      characters: snap.characters,
      activeCharacterId: snap.activeCharacterId,
      camera: snap.camera,
      viewportCamera: snap.viewportCamera,
      lights: snap.lights,
      environment: snap.environment,
      props: snap.props ?? [],
      propDataMap: snap.propDataMap ?? {},
    });
  },
}));
