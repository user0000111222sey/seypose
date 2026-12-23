import type * as THREE from 'three';

export type TransformTool = 'select' | 'move' | 'rotate' | 'both';
export type TransformSpace = 'local' | 'world';
export type AngleSnap = 0 | 5 | 15 | 45;
export type PosingMode = 'manual' | 'autopose';

export type AutoposeStiffnessPreset = 'loose' | 'natural' | 'stiff' | 'custom';
export type AutoposeStayCloseTarget = 'start' | 'original' | 'rest';

export interface AutoposeRegionStiffness {
  hips: number;
  spine: number;
  shoulders: number;
  neckHead: number;
  arms: number;
  legs: number;
}

export interface AutoposeSettings {
  bodyFollow: number; // 0..100
  stiffnessPreset: AutoposeStiffnessPreset;
  regionStiffness: AutoposeRegionStiffness;
  plantFeet: boolean;
  allowStepping: boolean;
  balanceAssist: boolean;
  balanceStrength: number; // 0..100
  floorContact: boolean;
  naturalBias: number; // 0..100
  lookAtDraggedHand: boolean;
  mirrorDrag: boolean;
  stayCloseTo: AutoposeStayCloseTarget;
  showGhost: boolean;
  selfCollision: boolean;
  reachRange: boolean;
}

export type IKLimb = 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';
export type IKTargetKey =
  | 'hips'
  | 'chest'
  | 'head'
  | 'leftHand'
  | 'rightHand'
  | 'leftFoot'
  | 'rightFoot'
  | 'leftElbowPole'
  | 'rightElbowPole'
  | 'leftKneePole'
  | 'rightKneePole';

export type RenderMode =
  | 'shaded'
  | 'clay'
  | 'unlit'
  | 'wireframe'
  | 'xray'
  | 'skeleton'
  | 'silhouette'
  | 'depth'
  | 'normal'
  | 'lineart';

export type FisheyeMode = 'rectilinear' | 'barrel' | 'equidistant' | 'stereographic';

export type AspectPreset = 'free' | '1:1' | '4:5' | '16:9' | '9:16' | '2:3' | 'custom';

export type LightType = 'directional' | 'point' | 'spot' | 'rect';

export type LightPresetId =
  | 'studio3'
  | 'rembrandt'
  | 'rim'
  | 'top'
  | 'dramaticSide'
  | 'flat'
  | 'sunset'
  | 'moonlight'
  | 'neon';

export type HandSide = 'left' | 'right';
export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';
export type HandPreset = 'open' | 'fist' | 'point' | 'relaxed';

export type RigValidationStatus = 'mixamo' | 'partial' | 'unknown';

export interface RigValidationInfo {
  status: RigValidationStatus;
  matchedCount: number;
  totalExpected: number;
  /** Required IK bones that are missing */
  missingBones: string[];
  /** Explicit list of missing required IK slot names */
  missingRequiredBones: string[];
  requiredMatched: number;
  requiredTotal: number;
  /** False when optional finger chains are missing */
  hasFingers: boolean;
  /** Map from canonical Mixamo slot name -> actual Bone name in loaded skeleton */
  slotToBoneName: Record<string, string>;
  /** All bone names present in the model */
  availableBoneNames: string[];
}

export interface BoneRestTransform {
  localPosition: THREE.Vector3;
  localQuaternion: THREE.Quaternion;
  localScale: THREE.Vector3;
  worldPosition: THREE.Vector3;
  worldQuaternion: THREE.Quaternion;
  /** Longitudinal twist axis in bone-local space */
  twistAxisLocal: THREE.Vector3;
  /** Anatomical flexion axis in bone-local space */
  flexAxisLocal: THREE.Vector3;
}

export interface LimbSegmentLengths {
  upper: number;
  lower: number;
}

export interface CanonicalSlotFrame {
  slot: string;
  canonicalRestWorldQuat: THREE.Quaternion;
  restOffset: THREE.Quaternion;
  boneRestWorldQuat: THREE.Quaternion;
  parentRestWorldQuat: THREE.Quaternion;
  childDirWorld: THREE.Vector3;
  hingeAxisLocal: THREE.Vector3 | null;
  hingeAxisCanonical: THREE.Vector3 | null;
  hasNonUniformScale: boolean;
  hasNegativeScale: boolean;
}

export interface RigAdapterLike {
  readonly restForwardWorld: THREE.Vector3;
  readonly charLeftWorld: THREE.Vector3;
  readonly scaleAnomalies: Array<{
    slot: string;
    boneName: string;
    hasNonUniformScale: boolean;
    hasNegativeScale: boolean;
    worldScale: [number, number, number];
  }>;
  getSlotFrame: (slot: string) => CanonicalSlotFrame | undefined;
  getCanonicalWorldQuaternion: (
    slot: string,
    bone: THREE.Bone,
    out?: THREE.Quaternion
  ) => THREE.Quaternion;
  setBoneFromCanonicalWorldQuaternion: (
    slot: string,
    bone: THREE.Bone,
    canonicalWorldQuat: THREE.Quaternion
  ) => void;
  clampSlotInCanonicalFrame: (
    slot: string,
    bone: THREE.Bone,
    allSlots?: Record<string, THREE.Bone>
  ) => boolean;
  isSlotAtCanonicalLimit: (
    slot: string,
    bone: THREE.Bone,
    allSlots?: Record<string, THREE.Bone>
  ) => boolean;
  computeMirroredSlotLocalQuaternion: (
    srcSlot: string,
    dstSlot: string,
    srcBone: THREE.Bone
  ) => THREE.Quaternion | null;
  mirrorSlotPoseCanonical: (
    srcSlot: string,
    dstSlot: string,
    srcBone: THREE.Bone,
    dstBone: THREE.Bone
  ) => boolean;
}

export interface HumanoidRig {
  slots: Record<string, THREE.Bone>;
  boneToSlot: Map<string, string>;
  restPose: Map<string, BoneRestTransform>;
  /** Immutable rest lengths captured right after import normalization */
  restLimbLengths: Record<IKLimb, LimbSegmentLengths>;
  /** Live limb lengths updated when proportions change */
  activeLimbLengths: Record<IKLimb, LimbSegmentLengths>;
  /** Rest lengths along Spine -> Spine1 -> Spine2 -> Neck -> Head */
  restSpineLengths: number[];
  /** Character forward direction in world space at rest */
  restForwardWorld: THREE.Vector3;
  /** Head forward direction in Head bone local space at rest */
  headLocalForward: THREE.Vector3;
  hasFingers: boolean;
  /** Canonical frame adapter unifying Mannequin, Mixamo X Bot, and custom rigs */
  rigAdapter?: RigAdapterLike;
  getBone: (slot: string) => THREE.Bone | undefined;
  getMirrorBone: (slot: string) => THREE.Bone | undefined;
}

export interface AnimationClipSummary {
  name: string;
  duration: number;
  tracksCount: number;
}

export interface HandleInitAssertionItem {
  slot: 'LeftHand' | 'RightHand' | 'LeftFoot' | 'RightFoot';
  targetKey: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
  distanceMm: number;
  passed: boolean;
  handleWorldPos: [number, number, number];
  boneWorldPos: [number, number, number];
}

export interface BoneOrientationEntry {
  slot: string;
  boneName: string | null;
  present: boolean;
  restLocalQuat: [number, number, number, number];
  restWorldQuat: [number, number, number, number];
  localAxesWorld: {
    x: [number, number, number];
    y: [number, number, number];
    z: [number, number, number];
  };
  childSlot: string | null;
  angleLocalYToChildDeg: number | null;
  hingeAxisLocal: [number, number, number] | null;
  mirrorAxisDots: {
    counterpartSlot: string;
    xDot: number;
    yDot: number;
    zDot: number;
    isMirrored: boolean;
  } | null;
  hasNonUniformScale: boolean;
  hasNegativeScale: boolean;
  worldScale: [number, number, number];
}

export interface BoneOrientationSideBySideRow {
  slot: string;
  differsFromMannequin: boolean;
  maxAxisAngleDiffDeg: number;
  mismatchReasons: string[];
  mannequin: BoneOrientationEntry;
  loaded: BoneOrientationEntry;
}

export interface BoneOrientationDiagnostic {
  rigName: string;
  differingSlotCount: number;
  totalComparedSlots: number;
  scaleAnomalyCount: number;
  mannequinEntries: BoneOrientationEntry[];
  loadedEntries: BoneOrientationEntry[];
  sideBySide: BoneOrientationSideBySideRow[];
}

export interface RigDebugInfo {
  sourceFileName: string;
  loaderUsed: 'FBXLoader' | 'GLTFLoader' | 'Procedural';
  skinnedMeshCount: number;
  skeletonCount: number;
  armatureScale: [number, number, number];
  hipsWorldPos: [number, number, number];
  characterRootScale: number;
  rawModelHeight: number;
  animationClipsFound: AnimationClipSummary[];
  handleAssertions?: HandleInitAssertionItem[];
  boneOrientation?: BoneOrientationDiagnostic;
}

export interface LiveFKTestSingleResult {
  method: 'HumanoidRig.getBone' | 'skeleton.getBoneByName';
  boneFound: boolean;
  boneName: string | null;
  boneUuid: string | null;
  sameObjectAsSkeletonBone: boolean;
  skeletonBoneIndex: number;
  skinnedMeshName: string | null;
  verticesSampled: number;
  maxDisplacementMeters: number;
  maxDisplacementCm: number;
  meanDisplacementCm: number;
  passed: boolean;
  reason: string;
}

export interface LiveFKTestReport {
  timestamp: string;
  passed: boolean;
  oneLineSummary: string;
  humanoidRigResult: LiveFKTestSingleResult;
  skeletonLookupResult: LiveFKTestSingleResult;
  allMeshesResults?: Array<{
    meshName: string;
    rigPassed: boolean;
    rigMaxCm: number;
    skelPassed: boolean;
    skelMaxCm: number;
  }>;
}

export interface SelfTestCheckItem {
  limb: IKLimb;
  direction: string;
  reachable: boolean;
  reachErrorMeters: number;
  upperDriftPct: number;
  lowerDriftPct: number;
  hasNaN: boolean;
  passed: boolean;
}

export interface IKVerificationChecks {
  handlePlacement: Array<{
    slot: string;
    targetKey: string;
    distanceMm: number;
    passed: boolean;
  }>;
  polePlacement: Array<{
    targetKey: string;
    jointSlot: string;
    distanceFromJoint: number;
    onBendSide: boolean;
    passed: boolean;
  }>;
  hipsLowerPinnedFeet: {
    hipsLoweredMeters: number;
    leftFootDriftCm: number;
    rightFootDriftCm: number;
    leftKneeAngleChangeDeg: number;
    rightKneeAngleChangeDeg: number;
    passed: boolean;
  };
  weightSelectionForeArms: {
    leftSlotReturned: string | null;
    rightSlotReturned: string | null;
    leftPassed: boolean;
    rightPassed: boolean;
    passed: boolean;
  };
}

export interface HoldStabilityItem {
  limb: IKLimb;
  direction: string;
  framesSimulated: number;
  reachable: boolean;
  maxPerFrameRotDeltaDeg: number;
  reachErrorCm: number;
  maxLengthDriftPct: number;
  hasNaN: boolean;
  passed: boolean;
}

export interface ProgressiveLayerResult {
  stage: '1_safe_ik' | '2_plus_pins' | '3_plus_hips_spine' | '4_plus_floor_contact';
  label: string;
  framesSimulated: number;
  maxPerFrameRotDeltaDeg: number;
  maxReachErrorCm: number;
  maxLengthDriftPct: number;
  introducedJitter: boolean;
  passed: boolean;
}

export interface RigHoldVerificationResult {
  rigLabel: string;
  holdFrames: number;
  maxPerFrameRotDeltaDeg: number;
  maxReachErrorCm: number;
  maxLengthDriftPct: number;
  allHoldPassed: boolean;
  holdItems: HoldStabilityItem[];
  progressiveLayers: ProgressiveLayerResult[];
  firstJitterLayer: string | null;
  allLayersPassed: boolean;
}

export interface SelfTestReport {
  timestamp: string;
  passed: boolean;
  totalChecks: number;
  passedChecks: number;
  maxReachErrorCm: number;
  maxLengthDriftPct: number;
  hasNaN: boolean;
  items: SelfTestCheckItem[];
  verification?: IKVerificationChecks;
  holdVerification?: {
    mannequin: RigHoldVerificationResult;
    xbot: RigHoldVerificationResult;
    loadedRig?: RigHoldVerificationResult;
    xbotMatchesMannequin: boolean;
  };
  summary: string;
}

export interface CharacterProportions {
  height: number; // 0.6 - 1.4 multiplier
  headSize: number; // 0.7 - 1.5
  shoulderWidth: number; // 0.7 - 1.4
  armLength: number; // 0.7 - 1.4
  legLength: number; // 0.7 - 1.4
  torsoLength: number; // 0.7 - 1.4
  adultChild?: number; // 0 = adult, 1 = child
  limbThickness?: number; // legacy overall radial limb scale
  upperArmThickness?: number; // 0.6 - 1.6 radial scale
  lowerArmThickness?: number; // 0.6 - 1.6 radial scale
  handScale?: number; // 0.65 - 1.5 uniform hand scale
  thighThickness?: number; // 0.6 - 1.6 radial scale (upper legs)
  lowerLegThickness?: number; // 0.6 - 1.6 radial scale (calves/shins)
}

export interface CharacterIKState {
  enabled: boolean;
  limbBlend: Record<IKLimb, number>; // 0 = FK, 1 = IK
  pinned: {
    leftHand: boolean;
    rightHand: boolean;
    leftFoot: boolean;
    rightFoot: boolean;
  };
  /** Optional general pin set for Autopose (targetKeys or canonical bone slots like 'hips', 'chest', 'head', etc.) */
  pinnedJoints?: string[];
  targets: Record<IKTargetKey, [number, number, number]>;
  effectorRotations: {
    leftHand: [number, number, number, number]; // quaternion xyzw
    rightHand: [number, number, number, number];
    leftFoot: [number, number, number, number];
    rightFoot: [number, number, number, number];
  };
  spineAdjust: {
    bend: number; // -45..45 deg
    twist: number; // -45..45 deg
    lean: number; // -35..35 deg
  };
  spineStiffness: number; // 0..1
  hipsFollow: number; // 0..1 (default 0.5)
  floorContact: boolean; // keep lowest foot/toe >= y=0
}

export interface HandPoseState {
  curl: Record<FingerName, number>; // 0..1
  spread: Record<FingerName, number>; // -1..1
  /** Continuous palm open/crunch (-1 cupped/crunched .. 0 neutral .. +1 wide spread) */
  palmSpread?: number;
  /** Distal phalanx (joint 3) hook bend angle in radians per finger for fingertip IK */
  fingerHookAngles?: Partial<Record<FingerName, number>>;
  /** True when hand bones were posed via FK Palm or Fingertip IK rather than uniform sliders */
  customDriven?: boolean;
}

export interface CharacterData {
  id: string;
  name: string;
  visible: boolean;
  locked?: boolean;
  /** Bone names locked against direct mesh dragging */
  lockedParts?: string[];
  sourceType: 'procedural' | 'glb' | 'fbx';
  libraryCharacterId?: string;
  rig: RigValidationInfo;
  ik: CharacterIKState;
  proportions: CharacterProportions;
  clayOverride: boolean;
  clayColor: string;
  clayRoughness: number;
  shapeKeys?: Record<string, number>;
  hands: {
    left: HandPoseState;
    right: HandPoseState;
  };
  rootPosition: [number, number, number];
  rootRotation: [number, number, number, number];
  /** Serialized bone local quaternions keyed by bone.name */
  boneRotations: Record<string, [number, number, number, number]>;
  /** Hips local position */
  hipsPosition: [number, number, number];
}

export interface CameraBookmark {
  /** Orthographic zoom. Missing in older saves, which means 1. */
  zoom?: number;
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  roll: number;
  orthographic: boolean;
}

export interface CameraSettings {
  orthographic: boolean;
  fov: number; // 8..150 deg
  sensorWidthMm: number; // default 36
  dollyZoomEnabled: boolean;
  dollyReferenceDistance: number;
  dollyReferenceFov: number;
  roll: number; // -180..180 deg
  fisheyeMode: FisheyeMode;
  fisheyeStrength: number; // 0..1.5
  fisheyeCircular: boolean;
  useRenderCamera: boolean;
  renderCameraLocked?: boolean;
  renderCameraState: {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
    roll: number;
    orthographic: boolean;
    zoom?: number;
  };
  bookmarks: (CameraBookmark | null)[];
  overlays: {
    ruleOfThirds: boolean;
    goldenRatio: boolean;
    centerCross: boolean;
    safeFrame: boolean;
    horizonLine: boolean;
    aspectPreset: AspectPreset;
    customAspectW: number;
    customAspectH: number;
  };
}

export interface SceneLightData {
  id: string;
  name: string;
  type: LightType;
  enabled: boolean;
  locked?: boolean;
  color: string;
  kelvin: number;
  useKelvin: boolean;
  intensity: number;
  position: [number, number, number];
  target: [number, number, number];
  castShadow: boolean;
  shadowRadius: number;
  angle: number; // spot angle in degrees
  penumbra: number; // 0..1
  width: number; // rect area width
  height: number; // rect area height
}

export type BackgroundMode = 'solid' | 'gradient' | 'transparent';

export interface EnvironmentSettings {
  envIntensity: number;
  envRotation: number; // deg 0..360
  backgroundMode: BackgroundMode;
  bgColor: string;
  bgGradientTop: string;
  bgGradientBottom: string;
  showGround: boolean;
  groundShadowCatcher: boolean;
  groundColor: string;
  showGrid: boolean;
  shadowQuality: 'low' | 'medium' | 'high';
}

export interface ViewModeParameters {
  shaded: {
    exposure: number;
    contrast: number;
    saturation: number;
  };
  clay: {
    color: string;
    roughness: number;
    metalness: number;
  };
  unlit: {
    brightness: number;
    saturation: number;
  };
  wireframe: {
    color: string;
    opacity: number;
    showBase: boolean;
  };
  xray: {
    color: string;
    opacity: number;
  };
  skeleton: {
    boneScale: number;
    ghostOpacity: number;
  };
  silhouette: {
    figureColor: string;
    bgColor: string;
  };
  depth: {
    near: number;
    far: number;
    gamma: number;
    invert: boolean;
    autoRange: boolean;
  };
  normal: {
    contrast: number;
  };
  lineart: {
    inkColor: string;
    paperColor: string;
    thickness: number;
    threshold: number;
    hatchDensity: number;
    hatchStrength: number;
    shadowThreshold: number;
    hatchAngle: number;
    paperGrain: number;
  };
}

export type ProjectCategory =
  | 'Portraits'
  | 'Action'
  | 'Comics'
  | 'Studies'
  | 'Scenes'
  | 'Custom';

export interface DisplaySettings {
  renderMode: RenderMode;
  aoEnabled: boolean;
  aoIntensity: number;
  aoRadius: number;
  outlineEnabled: boolean;
  outlineThickness: number;
  outlineColor: string;
  showBones: boolean;
  showJointHandles: boolean;
  showIKHandles: boolean;
  showCenterOfMass: boolean;
  showLightHelpers: boolean;
  showCameras: boolean;
  gizmoSize: number;
  handlesAlwaysOnTop: boolean;
  viewParams: ViewModeParameters;
}

export interface ReferenceImageSettings {
  dataUrl: string | null;
  fileName: string | null;
  visible: boolean;
  opacity: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  locked: boolean;
  layer: 'behind' | 'front';
  mode: 'screen' | 'plane';
  aspect: number; // width / height ratio of imported image
  planePosition: [number, number, number];
  planeRotation: [number, number, number, number]; // world quaternion xyzw
  planeHeight: number; // base height in meters (scaled by `scale`)
  planeDoubleSided: boolean;
}

export interface PoseJSONV1 {
  schema: 'figurestudio.pose';
  version: 1;
  createdAt: string;
  name: string;
  locked?: boolean;
  hipsPosition: [number, number, number];
  rootPosition: [number, number, number];
  rootRotation: [number, number, number, number];
  /** Canonical Mixamo bone slot quaternions */
  bones: Record<string, [number, number, number, number]>;
  proportions: CharacterProportions;
  ik: CharacterIKState;
  hands: {
    left: HandPoseState;
    right: HandPoseState;
  };
}

export interface ScenePropMaterialParams {
  key: string;
  name: string;
  color: string;
  roughness: number;
  metalness: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  transparent: boolean;
  wireframe: boolean;
  doubleSided: boolean;
}

export interface ScenePropAttachment {
  characterId: string;
  hand: HandSide;
}

/**
 * Shared datablock for linked object duplicates (Blender-style object data linking).
 * All instances sharing the same `dataId` share geometry, scale, shadows, and materials live.
 */
export interface SharedPropData {
  dataId: string;
  assetId: string;
  assetUrl: string;
  name: string;
  scale: [number, number, number];
  castShadow: boolean;
  receiveShadow: boolean;
  materials: Record<string, ScenePropMaterialParams>;
}

/**
 * Individual scene object instance. Only transform, name, visibility, lock state, and hand attachment vary per instance.
 */
export interface ScenePropInstance {
  id: string;
  dataId: string;
  name: string;
  visible: boolean;
  locked?: boolean;
  position: [number, number, number];
  rotation: [number, number, number, number]; // local quaternion xyzw (world when unattached, hand-local when attached)
  attachment: ScenePropAttachment | null;
}

export interface SceneProjectJSONV1 {
  schema: 'figurestudio.scene';
  version: 1;
  createdAt: string;
  characters: CharacterData[];
  activeCharacterId: string | null;
  camera: CameraSettings;
  viewportCamera: {
    position: [number, number, number];
    target: [number, number, number];
    zoom?: number;
  };
  lights: SceneLightData[];
  environment: EnvironmentSettings;
  display: DisplaySettings;
  anatomicalLimits: boolean;
  mirrorMode: boolean;
  snapIKOnRelease?: boolean;
  autopose?: AutoposeSettings;
  props?: ScenePropInstance[];
  propDataMap?: Record<string, SharedPropData>;
}

export interface SkinWeightHighlightUniformBinding {
  mesh: THREE.SkinnedMesh;
  uniforms: {
    uHoverBoneIndex: { value: number };
    uHoverStrength: { value: number };
    uSelectBoneIndex: { value: number };
    uSelectStrength: { value: number };
    uHoverColor: { value: THREE.Color };
    uSelectColor: { value: THREE.Color };
  };
}

/** Runtime Three.js references kept outside Zustand React state */
export interface CharacterRuntime {
  id: string;
  rootGroup: THREE.Group;
  characterRoot: THREE.Group;
  modelRoot: THREE.Object3D;
  bonesByName: Map<string, THREE.Bone>;
  /** Canonical Mixamo slot -> Bone instance */
  slotBones: Map<string, THREE.Bone>;
  /** Unified HumanoidRig descriptor used by FK, IK, mirror, fingers, limits */
  humanoidRig: HumanoidRig;
  /** Debug metrics captured on import */
  debugInfo: RigDebugInfo;
  /** Bone -> Rest local & world transforms */
  restPose: Map<
    string,
    {
      quaternion: THREE.Quaternion;
      position: THREE.Vector3;
      scale: THREE.Vector3;
      worldPosition: THREE.Vector3;
      worldQuaternion: THREE.Quaternion;
    }
  >;
  /** Original mesh materials for restoring from clay/xray/silhouette/etc */
  originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  meshes: THREE.Mesh[];
  skeletonHelper: THREE.SkeletonHelper | null;
  jointHandlesGroup: THREE.Group;
  jointHandleMeshes: Map<string, THREE.Mesh>; // boneName -> handle sphere
  /** Separate world-space root (scale 1, NOT inside characterRoot) for IK handles & poles */
  ikHandlesRoot: THREE.Group;
  ikHandleMeshes: Map<IKTargetKey, THREE.Mesh>;
  poleLines: Map<'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole', THREE.Line>;
  footToeBoxes: Map<'leftFoot' | 'rightFoot', THREE.Mesh>;
  rootHandleGroup: THREE.Group;
  rootHandleMesh: THREE.Mesh;
  fingerCurlMeshes: Map<string, THREE.Mesh>; // `${side}:${finger}` -> fingertip IK circular controller
  fingerTipLines: Map<string, THREE.Line>; // `${side}:${finger}` -> dashed line from fingertip to target
  handSpreadMeshes: Map<HandSide, THREE.Group>; // side -> single floating diamond/capsule spread handle
  handSpreadTethers: Map<HandSide, THREE.Line>; // side -> dotted tether line from pinky palm edge to handle
  palmBoxMeshes: Map<HandSide, THREE.Mesh>; // side -> FK Palm controller box over metacarpals
  palmBoneMeshes: Map<string, THREE.Mesh>; // `${side}:${finger}` -> FK individual metacarpal/knuckle box
  boundsDirty: boolean;
  restFootClearance: {
    leftAnkleY: number;
    leftToeY: number;
    rightAnkleY: number;
    rightToeY: number;
  };
  comIndicatorGroup: THREE.Group;
  comDotMesh: THREE.Mesh;
  comPlumbLine: THREE.Line;
  supportPolyLine: THREE.LineLoop;
  hoveredBoneName: string | null;
  skinWeightHighlightBindings: SkinWeightHighlightUniformBinding[];
}
