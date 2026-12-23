import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {
  StudioPostFXShader,
  createNormalDepthMaterial,
} from '../shaders/ambientOcclusionShader';
import { EdgeLineArtShader, createCleanDepthMaterial } from '../shaders/edgeLineArtShader';
import {
  FisheyeShader,
  fisheyeModeToInt,
  unwarpFisheyeNDC,
} from '../shaders/fisheyeShader';
import {
  applyRadialFloorFade,
  createBlendedGridMaterial,
  type BlendedFloorUniforms,
} from '../shaders/studioFloorShader';
import { autoposeController } from '../engine/autopose/autoposeController';
import {
  applyAutoposeStarterPose,
  applyAutoposeVariation,
  type AutoposeStarterPoseId,
} from '../engine/autopose/autoposePresets';
import {
  AUTOPOSE_BODY_SLOTS,
  getAutoposeSlotIndex,
  getGroundedSupportPolygonPoints,
  restorePoseSnapshotBuffer,
  type PoseSnapshotBuffer,
} from '../engine/autopose/autoposeSolver';
import { useSettingsStore } from '../store/useSettingsStore';
import { useStudioStore, type SelectionTarget } from '../store/useStudioStore';
import {
  BlenderGizmo,
  type BlenderGizmoDragPayload,
  type BlenderGizmoMode,
} from './blenderGizmo';
import {
  buildCirclePoints,
  createChamferedSlabGeometries,
  createChestCollarGeometries,
  createFingerTipReticleGeometries,
  createFootControllerGeometries,
  createHandSpreadWingGeometries,
  createHeadReticleGeometries,
  createHipsSaddleGeometries,
  createPoleBeaconGeometries,
  createRootCompassGeometries,
  createWristCuffGeometries,
} from './controlShapes';
import {
  safeZoom, computeDollyZoomPosition, getPresetCameraTransform, type CameraViewPreset } from './camera';
import {
  isPartLocked,
  listPinnedJointKeys,
  resolveContextControlMeta,
} from './contextControls';
import {
  applyCharacterProportions,
  applySpineAdjust,
  captureEffectorRotationsFromSkeleton,
  captureIKTargetsFromSkeleton,
  captureSpineDragSnapshot,
  computeCharacterCenterOfMass,
  computePoleTargetPosition,
  computeSupportPolygonPoints,
  isPointInsideSupportPolygon,
  solveCharacterIK,
  solveFullBodyChestIK,
  solveHeadLookAtIK,
  solveTwoBoneIK,
  syncUnpinnedIKTargetsFromSkeleton,
  type SpineDragSnapshot,
} from './ik';
import { DragSession, jitterMonitor } from './dragSession';
import {
  computeHybridTargetAndAnchor,
  resolveHybridChain,
  solveHybridDragFrame,
  type HybridChainDescriptor,
  type HybridSolveOptions,
} from './hybridSolver';
import { poseStateToStorePatch } from './poseState';
import { holdLockedParts } from './partLocks';
import {
  FINGER_CAPITALIZED,
  FINGER_NAMES,
  applyDistalFingerRotationIncremental,
  applyIncrementalPalmSpreadDelta,
  applyPalmWeightedRotation,
  computeFingerCurlAxisCharSpace,
  computeHandPalmFrame,
  getFingerChainGeometry,
  resolvePalmRayBones,
  snapshotHandBoneQuats,
  solveFingerIK,
  solveFingerIKIncremental,
  type PalmRayFinger,
} from './handRigController';
import {
  IK_SNAP_BACK_DURATION_MS,
  easeOutCubic,
  getLimbChainInfo,
  resolveIKReleaseTarget,
  type ReachableLimbTargetKey,
} from './ikSnapBack';
import { buildProceduralStudioEnvironment, kelvinToHex } from './lights';
import {
  HAND_PRESETS,
  applyHandPoseToSkeleton,
  applySingleFingerPose,
  getFingerBoneCurlAxisLocal,
  mirrorBoneLive,
  resetBoneOrLimb,
  snapshotBoneTransforms,
} from './poseService';
import { extractWorldRotationQuat } from './rigAdapter';
import {
  buildHumanoidRig,
  clampBoneToAnatomicalLimit,
  getMirrorSlot,
  isBoneAtAnatomicalLimit,
} from './rigSchema';
import {
  isCharacterLocked,
  isLightLocked,
  isPropLocked,
  isRenderCameraLocked,
  isSelectionLocked,
} from './sceneLock';
import { resolveRepeatTapBone } from './selectionCycle';
import {
  patchMaterialForSkinWeightHighlight,
  pickAllBonesBySkinWeights,
  pickBoneBySkinWeights,
  resolveModifierBoneSelection,
} from './skinSelection';
import {
  buildDropGhostGroup,
  instantiatePropFromDataRuntime,
  syncDataRuntimeMaterials,
  type PropDataRuntime,
  type PropInstanceRuntime,
} from './propRuntime';
import type {
  CharacterData,
  CharacterRuntime,
  FingerName,
  HandleInitAssertionItem,
  HandPoseState,
  HandPreset,
  HandSide,
  IKLimb,
  IKTargetKey,
  RenderMode,
  RigDebugInfo,
  SceneLightData,
  ScenePropInstance,
  SharedPropData,
} from './types';

interface LightRuntime {
  id: string;
  type: SceneLightData['type'];
  light: THREE.Light;
  targetObj?: THREE.Object3D;
  helper?: THREE.Group;
  helperLineMats: THREE.LineBasicMaterial[];
  helperMeshMats: THREE.MeshBasicMaterial[];
  gizmoProxy: THREE.Mesh;
}

const FINGER_CURL_COLORS: Record<FingerName, string> = {
  thumb: '#f59e0b',
  index: '#ef4444',
  middle: '#22c55e',
  ring: '#3b82f6',
  pinky: '#a855f7',
};

function createFresnelBeadMaterial(
  colorHex: string,
  fillOpacity: number,
  rimOpacity: number,
  rimPower = 2.4
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uFillOpacity: { value: fillOpacity },
      uRimOpacity: { value: rimOpacity },
      uRimPower: { value: rimPower },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uFillOpacity;
      uniform float uRimOpacity;
      uniform float uRimPower;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
        float rim = pow(1.0 - ndotv, uRimPower);
        float alpha = mix(uFillOpacity, uRimOpacity, rim);
        vec3 col = mix(uColor, mix(uColor, vec3(1.0), 0.34), smoothstep(0.54, 0.98, rim));
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

const _vec3 = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _quatB = new THREE.Quaternion();
const _quatC = new THREE.Quaternion();
const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class SceneManager {
  public readonly isSoftwareGl: boolean;
  public readonly scene: THREE.Scene;
  public readonly overlayScene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;
  public perspCamera: THREE.PerspectiveCamera;
  public orthoCamera: THREE.OrthographicCamera;
  public activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  public orbitControls: OrbitControls;
  public readonly blenderGizmo: BlenderGizmo;

  private composer: EffectComposer;
  private renderPass: RenderPass;
  private outputPass: OutputPass;
  private studioFXPass: ShaderPass;
  private aoTarget: THREE.WebGLRenderTarget;
  private aoNormalDepthMaterial: THREE.ShaderMaterial;
  private readonly aoMaxDepth = 18.0;
  private edgePass: ShaderPass;
  private fisheyePass: ShaderPass;

  private container: HTMLElement;
  private envMap: THREE.Texture | null = null;
  private hemiLight: THREE.HemisphereLight;
  private groundMesh: THREE.Mesh;
  private groundShadowMat: THREE.ShadowMaterial;
  private groundSolidMat: THREE.MeshStandardMaterial;
  private floorFadeUniforms: BlendedFloorUniforms = {
    uFadeStart: { value: 4.5 },
    uFadeEnd: { value: 15.0 },
  };
  private gridShaderMat: THREE.ShaderMaterial;
  private gridHelper: THREE.Mesh;
  private gradientBgTexture: THREE.CanvasTexture | null = null;

  private characterRuntimes = new Map<string, CharacterRuntime>();
  private lightRuntimes = new Map<string, LightRuntime>();
  private propDataRuntimes = new Map<string, PropDataRuntime>();
  private propRuntimes = new Map<string, PropInstanceRuntime>();
  private propsGroup = new THREE.Group();
  private dropGhost: {
    assetId: string;
    group: THREE.Group;
    inner: THREE.Group;
    minY: number;
    ring: THREE.Mesh;
    materials: THREE.Material[];
    snappedPos: THREE.Vector3;
  } | null = null;
  private editorGroup = new THREE.Group();
  private lightsGroup = new THREE.Group();
  private lightHelpersGroup = new THREE.Group();
  private renderCameraHelperGroup = new THREE.Group();
  private renderCameraProxy!: THREE.Mesh;
  private renderCameraLineMat: THREE.LineBasicMaterial;
  private renderCameraUpMat: THREE.MeshBasicMaterial;
  private referencePlaneGroup = new THREE.Group();
  private referencePlaneMesh!: THREE.Mesh;
  private referencePlaneMat!: THREE.MeshBasicMaterial;
  private referencePlaneBorder!: THREE.LineLoop;
  private referencePlaneBorderMat!: THREE.LineBasicMaterial;
  private referencePlaneTexture: THREE.Texture | null = null;
  private referencePlaneLoadedUrl: string | null = null;
  private boneIndexCache = new WeakMap<THREE.Skeleton, Map<string, number>>();

  // Special render mode materials
  private depthMaterial: THREE.ShaderMaterial;
  private normalMaterial: THREE.MeshNormalMaterial;
  private silhouetteMaterial: THREE.MeshBasicMaterial;
  private wireframeMaterial: THREE.MeshBasicMaterial;
  private lineArtBaseMaterial: THREE.MeshNormalMaterial;
  private clayMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  private xrayMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  private unlitMaterialCache = new Map<THREE.Material, THREE.MeshBasicMaterial>();

  // Render loop & animation
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private isDisposed = false;
  private shadowDirty = true;
  private selectedPropBoxMat = new THREE.LineBasicMaterial({
    color: '#fbbf24',
    transparent: true,
    opacity: 0.45,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private selectedPropBoxOutline: THREE.LineSegments | null = null;
  private lastHoverRaycast = 0;
  private lastHoveredKey = '';
  private pointerDownPos = { x: 0, y: 0 };
  private lastPickClickPos: { x: number; y: number } | null = null;
  private lastPickClickTime = 0;
  private isDraggingGizmo = false;
  private camAnimTarget: {
    pos: THREE.Vector3;
    target: THREE.Vector3;
    fov: number;
    roll: number;
  } | null = null;
  private prevCameraTime = performance.now();
  private lastCameraSyncTime = 0;
  private cameraSyncTimer: number | null = null;
  private prevCamPos = new THREE.Vector3();
  private prevCamTarget = new THREE.Vector3();
  private orbitDampingActive = false;

  // Drag state (clean world-space start snapshots for BlenderGizmo)
  private lastSelectionKey = '';
  private dragStartObjWorldPos = new THREE.Vector3();
  private dragStartObjWorldQuat = new THREE.Quaternion();
  private dragStartBoneWorldQ = new THREE.Quaternion();
  private dragStartFingerLocalQuat = new THREE.Quaternion();
  private dragStartFingerCurlAxisLocal: THREE.Vector3 | null = null;
  private dragStartFingerChildren: Array<{
    bone: THREE.Bone;
    slotName: string;
    startLocalQuat: THREE.Quaternion;
    curlAxisLocal: THREE.Vector3;
    ratio: number;
  }> = [];
  private dragStartRootWorldPos = new THREE.Vector3();
  private dragStartRootWorldQuat = new THREE.Quaternion();
  private dragStartRenderCamDist = 3.0;
  private dragStartTargetsSnapshot: Record<IKTargetKey, [number, number, number]> | null = null;
  private dragStartEffRotSnapshot: CharacterData['ik']['effectorRotations'] | null = null;
  private dragStartPalmQuats: Partial<Record<PalmRayFinger, THREE.Quaternion>> = {};
  private dragStartFingerHookRad = 0;
  private dragStartFingerAxisWorld = new THREE.Vector3(0, 0, 1);
  private dragStartFingerIKBaseQuats: {
    b1: THREE.Quaternion;
    b2: THREE.Quaternion;
    b3: THREE.Quaternion;
  } | null = null;
  private dragStartOppFingerIKBaseQuats: {
    b1: THREE.Quaternion;
    b2: THREE.Quaternion;
    b3: THREE.Quaternion;
  } | null = null;
  private fingerIKGizmoDraggedTranslate = false;
  private activeFingerHookDraft: number | null = null;
  private activeFingerDragTarget = new Map<string, THREE.Vector3>();
  private activeIKSnapAnimations: Array<
    | {
        kind: 'limb';
        charId: string;
        key: ReachableLimbTargetKey;
        startPos: THREE.Vector3;
        startTime: number;
        durationMs: number;
        mirrorKey: ReachableLimbTargetKey | null;
      }
    | {
        kind: 'fingerIK';
        charId: string;
        side: HandSide;
        finger: FingerName;
        startPos: THREE.Vector3;
        startTime: number;
        durationMs: number;
        tipHookRad: number;
        mirrorSide: HandSide | null;
      }
  > = [];
  private activeDragIK: {
    charId: string;
    targetKey: IKTargetKey;
    mirrorKey: IKTargetKey | null;
    targets: Record<IKTargetKey, [number, number, number]>;
    effectorRotations: CharacterData['ik']['effectorRotations'];
    limitHits: Set<string>;
    spineSnapshot: SpineDragSnapshot | null;
  } | null = null;
  private activeFingerDrag: {
    pointerId: number;
    charId: string;
    side: HandSide;
    finger: FingerName;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    dragPlane: THREE.Plane;
    grabOffset: THREE.Vector3;
    lastTargetPos: THREE.Vector3;
    tipHookRad: number;
    restoreQuats: Map<string, THREE.Quaternion>;
    baseQuats: {
      b1: THREE.Quaternion;
      b2: THREE.Quaternion;
      b3: THREE.Quaternion;
    } | null;
    oppBaseQuats: {
      b1: THREE.Quaternion;
      b2: THREE.Quaternion;
      b3: THREE.Quaternion;
    } | null;
  } | null = null;
  private activeSpreadDrag: {
    pointerId: number;
    charId: string;
    side: HandSide;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    startPalmSpread: number;
    palmSpread: number;
    handState: HandPoseState;
    baseBoneQuats: Map<string, THREE.Quaternion>;
    oppBaseBoneQuats: Map<string, THREE.Quaternion>;
    axisScreenX: number;
    axisScreenY: number;
    rangePx: number;
  } | null = null;
  private activeAutoposePress: {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    characterId: string;
    pinKey: string | null;
    moved: boolean;
    longPressFired: boolean;
    longPressTimer: number | null;
    selectionCandidate: NonNullable<SelectionTarget> | null;
  } | null = null;
  private pendingAutoposeMove: {
    clientX: number;
    clientY: number;
    shiftKey: boolean;
  } | null = null;
  private touchPointers = new Map<
    number,
    { startX: number; startY: number; curX: number; curY: number; downTime: number }
  >();
  private twoFingerTapCandidate = false;
  // Phase 2: Hybrid direct-mesh drag state & transient target-dot / anchor-line indicator
  private readonly hybridDragSession = new DragSession();
  private readonly hybridTargetScratch = new THREE.Vector3();
  private readonly hybridAnchorScratch = new THREE.Vector3();
  private readonly hybridHitPointScratch = new THREE.Vector3();
  private readonly hybridCamDirScratch = new THREE.Vector3();
  private readonly hybridGrabOffsetScratch = new THREE.Vector3();
  private readonly hybridLimitHitBones = new Set<string>();
  private readonly hybridPinnedLeftPos = new THREE.Vector3();
  private readonly hybridPinnedRightPos = new THREE.Vector3();
  private readonly hybridPinnedLeftQuat = new THREE.Quaternion();
  private readonly hybridPinnedRightQuat = new THREE.Quaternion();
  private hybridIndicatorGroup!: THREE.Group;
  private hybridAnchorLine!: THREE.Line;
  private hybridTargetDot!: THREE.Mesh;
  private hybridTargetRing!: THREE.LineLoop;
  private activeHybridPress: {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    characterId: string;
    boneName: string;
    desc: HybridChainDescriptor;
    moved: boolean;
    solveOptions: HybridSolveOptions;
    selectionCandidate: NonNullable<SelectionTarget>;
  } | null = null;
  private contextualOverlayGroup!: THREE.Group;
  private contextualTwistRing!: THREE.LineLoop;
  private contextualTwistHitMesh!: THREE.Mesh;
  private contextualPoleGroup!: THREE.Group;
  private contextualPoleDot!: THREE.Mesh;
  private contextualPoleRing!: THREE.LineLoop;
  private contextualPoleLine!: THREE.Line;
  private contextualPoleHitMesh!: THREE.Mesh;
  private contextualLookAtGroup!: THREE.Group;
  private contextualLookAtDot!: THREE.Mesh;
  private contextualLookAtRing!: THREE.LineLoop;
  private contextualLookAtLine!: THREE.Line;
  private contextualLookAtHitMesh!: THREE.Mesh;
  private hybridPinHalosGroup!: THREE.Group;
  private hybridPinHaloPool: THREE.LineLoop[] = [];
  private hybridPinHaloHitPool: THREE.Mesh[] = [];
  private hybridPinHaloDefaultMat!: THREE.LineBasicMaterial;
  private hybridPinHaloSelectedMat!: THREE.LineBasicMaterial;
  private contextualTwistMode = false;
  private contextualPoleMode = false;
  private contextualFreeRotate = false;
  private contextualHeadLookAt = false;
  private activeContextualDrag: {
    kind: 'twist' | 'pole' | 'lookAt';
    pointerId: number;
    characterId: string;
    limb: IKLimb | null;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    dragPlane: THREE.Plane;
    startWorldPos: THREE.Vector3;
    startHandPos: THREE.Vector3;
    startHandQuat: THREE.Quaternion;
    startBoneQuat: THREE.Quaternion;
    startBoneName: string | null;
    axisWorld: THREE.Vector3;
  } | null = null;
  private readonly ctxScratchA = new THREE.Vector3();
  private readonly ctxScratchB = new THREE.Vector3();
  private readonly ctxScratchC = new THREE.Vector3();
  private readonly ctxScratchD = new THREE.Vector3();
  private readonly ctxScratchQuatA = new THREE.Quaternion();
  private readonly ctxScratchQuatB = new THREE.Quaternion();
  private readonly ctxScratchSet = new Set<string>();
  private readonly dragStartShoulderArmWorldQ = new THREE.Quaternion();
  private hasDragStartShoulderArmWorldQ = false;
  private autoposeGhostLines!: THREE.LineSegments;
  private autoposeGhostPairs: Array<[number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5],
    [3, 6], [6, 7], [7, 8], [8, 9],
    [3, 10], [10, 11], [11, 12], [12, 13],
    [0, 14], [14, 15], [15, 16],
    [0, 17], [17, 18], [18, 19],
  ];

  private lastHoveredObj: THREE.Object3D | null = null;

  // Shared modern handle geometries (immutable, sculpted studio widgets)
  private jointHitGeo = new THREE.SphereGeometry(0.0175, 10, 8);
  private jointOrbGeo = new THREE.SphereGeometry(0.014, 18, 14);
  private jointPipGeo = new THREE.SphereGeometry(0.0036, 10, 8);
  private fingerJointHitGeo = new THREE.SphereGeometry(0.0085, 8, 8);
  private fingerJointOrbGeo = new THREE.SphereGeometry(0.0066, 12, 10);
  private fingerJointPipGeo = new THREE.SphereGeometry(0.0018, 8, 6);

  private fingerReticleShapes = createFingerTipReticleGeometries();
  private fingerCurlHitGeo = new THREE.SphereGeometry(0.015, 8, 8);

  private handSpreadWingShapes = createHandSpreadWingGeometries();
  private handSpreadHitGeo = new THREE.SphereGeometry(0.022, 10, 8);

  private palmUnitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private palmSlabShapes = createChamferedSlabGeometries();

  private rootCompassShapes = createRootCompassGeometries();
  private rootHitGeo = new THREE.TorusGeometry(0.39, 0.02, 6, 40);

  private wristCuffShapes = createWristCuffGeometries();
  private ikEndHitGeo = new THREE.SphereGeometry(0.036, 10, 8);

  private footShapes = createFootControllerGeometries();
  private ikFootHitGeo = new THREE.BoxGeometry(0.11, 0.085, 0.14);
  private ikFootCageHitGeo = (() => {
    const g = new THREE.BoxGeometry(0.095, 0.085, 0.96);
    g.translate(0, -0.004, 0.08);
    return g;
  })();

  private poleBeaconShapes = createPoleBeaconGeometries();
  private ikPoleHitGeo = new THREE.SphereGeometry(0.026, 10, 8);

  private hipsSaddleShapes = createHipsSaddleGeometries();
  private ikHipsHitGeo = new THREE.BoxGeometry(0.175, 0.085, 0.14);

  private chestCollarShapes = createChestCollarGeometries();
  private ikChestHitGeo = new THREE.BoxGeometry(0.18, 0.12, 0.13);

  private headReticleShapes = createHeadReticleGeometries();
  private ikHeadHitGeo = new THREE.SphereGeometry(0.032, 10, 8);

  private comDotGeo = new THREE.CircleGeometry(0.022, 24);
  private comRingGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(0.036, 28, 'xz'));
  private lightProxyGeo = new THREE.SphereGeometry(0.15, 12, 10);

  // Immutable helper factory keeps colors invariant across view modes & exposure
  private makeOverlayMat(color: string, opacity: number, side: THREE.Side = THREE.FrontSide): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      side,
    });
  }

  private makeOverlayLineMat(color: string, opacity: number): THREE.LineBasicMaterial {
    return new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
  }

  private matOverlayHit = this.makeOverlayMat('#ffffff', 0.0, THREE.DoubleSide);

  // Modern FK joint Fresnel-rim orbs + sharp micro pips
  private matJointOrbDefault = createFresnelBeadMaterial('#94a3b8', 0.08, 0.72, 2.2);
  private matJointOrbLeft = createFresnelBeadMaterial('#38bdf8', 0.09, 0.76, 2.2);
  private matJointOrbRight = createFresnelBeadMaterial('#f87171', 0.09, 0.76, 2.2);
  private matJointOrbFingerDefault = createFresnelBeadMaterial('#94a3b8', 0.04, 0.36, 2.0);
  private matJointOrbFingerLeft = createFresnelBeadMaterial('#38bdf8', 0.05, 0.40, 2.0);
  private matJointOrbFingerRight = createFresnelBeadMaterial('#f87171', 0.05, 0.40, 2.0);
  private matJointOrbSelected = createFresnelBeadMaterial('#f59e0b', 0.28, 1.0, 1.8);
  private matJointOrbHovered = createFresnelBeadMaterial('#f8fafc', 0.22, 1.0, 1.8);
  private matJointOrbLimit = createFresnelBeadMaterial('#ef4444', 0.26, 1.0, 1.8);

  private matJointPipDefault = this.makeOverlayMat('#e2e8f0', 0.52);
  private matJointPipLeft = this.makeOverlayMat('#7dd3fc', 0.58);
  private matJointPipRight = this.makeOverlayMat('#fca5a5', 0.58);
  private matJointPipFingerDefault = this.makeOverlayMat('#cbd5e1', 0.24);
  private matJointPipFingerLeft = this.makeOverlayMat('#7dd3fc', 0.28);
  private matJointPipFingerRight = this.makeOverlayMat('#fca5a5', 0.28);
  private matJointPipSelected = this.makeOverlayMat('#fef3c7', 1.0);
  private matJointPipHovered = this.makeOverlayMat('#ffffff', 1.0);
  private matJointPipLimit = this.makeOverlayMat('#fecaca', 1.0);

  // Color-coded circular Fingertip IK controllers + dashed tether lines
  private matFingerCurlRingByName: Record<FingerName, THREE.LineBasicMaterial> = {
    thumb: this.makeOverlayLineMat(FINGER_CURL_COLORS.thumb, 0.9),
    index: this.makeOverlayLineMat(FINGER_CURL_COLORS.index, 0.9),
    middle: this.makeOverlayLineMat(FINGER_CURL_COLORS.middle, 0.9),
    ring: this.makeOverlayLineMat(FINGER_CURL_COLORS.ring, 0.9),
    pinky: this.makeOverlayLineMat(FINGER_CURL_COLORS.pinky, 0.9),
  };
  private matFingerCurlFillByName: Record<FingerName, THREE.MeshBasicMaterial> = {
    thumb: this.makeOverlayMat(FINGER_CURL_COLORS.thumb, 0.16, THREE.DoubleSide),
    index: this.makeOverlayMat(FINGER_CURL_COLORS.index, 0.16, THREE.DoubleSide),
    middle: this.makeOverlayMat(FINGER_CURL_COLORS.middle, 0.16, THREE.DoubleSide),
    ring: this.makeOverlayMat(FINGER_CURL_COLORS.ring, 0.16, THREE.DoubleSide),
    pinky: this.makeOverlayMat(FINGER_CURL_COLORS.pinky, 0.16, THREE.DoubleSide),
  };
  private matFingerCurlFillHoverByName: Record<FingerName, THREE.MeshBasicMaterial> = {
    thumb: this.makeOverlayMat(FINGER_CURL_COLORS.thumb, 0.45, THREE.DoubleSide),
    index: this.makeOverlayMat(FINGER_CURL_COLORS.index, 0.45, THREE.DoubleSide),
    middle: this.makeOverlayMat(FINGER_CURL_COLORS.middle, 0.45, THREE.DoubleSide),
    ring: this.makeOverlayMat(FINGER_CURL_COLORS.ring, 0.45, THREE.DoubleSide),
    pinky: this.makeOverlayMat(FINGER_CURL_COLORS.pinky, 0.45, THREE.DoubleSide),
  };
  private matFingerCurlSelectedRing = this.makeOverlayLineMat('#fbbf24', 1.0);
  private matFingerCurlPip = this.makeOverlayMat('#ffffff', 0.92, THREE.DoubleSide);
  private matFingerCurlHit = this.makeOverlayMat('#ffffff', 0.0, THREE.DoubleSide);
  private matFingerTipDashLeft = new THREE.LineDashedMaterial({
    color: '#7dd3fc',
    dashSize: 0.008,
    gapSize: 0.006,
    transparent: true,
    opacity: 0.8,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private matFingerTipDashRight = new THREE.LineDashedMaterial({
    color: '#fda4af',
    dashSize: 0.008,
    gapSize: 0.006,
    transparent: true,
    opacity: 0.8,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  // Hand spread diamond controller + dotted tether materials
  private matSpreadOutline = this.makeOverlayLineMat('#e2e8f0', 0.82);
  private matSpreadOutlineHover = this.makeOverlayLineMat('#ffffff', 1.0);
  private matSpreadFill = this.makeOverlayMat('#38bdf8', 0.22, THREE.DoubleSide);
  private matSpreadFillHover = this.makeOverlayMat('#ffffff', 0.42, THREE.DoubleSide);
  private matSpreadTether = new THREE.LineDashedMaterial({
    color: '#cbd5e1',
    dashSize: 0.006,
    gapSize: 0.005,
    transparent: true,
    opacity: 0.65,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private matSpreadHit = this.makeOverlayMat('#ffffff', 0.0, THREE.DoubleSide);

  // FK Palm controller box & inner individual metacarpal boxes
  private matPalmBoxFill = this.makeOverlayMat('#fbbf24', 0.09, THREE.DoubleSide);
  private matPalmBoxFillHover = this.makeOverlayMat('#fbbf24', 0.17, THREE.DoubleSide);
  private matPalmBoxFillSelected = this.makeOverlayMat('#f59e0b', 0.24, THREE.DoubleSide);
  private matPalmBoxLine = this.makeOverlayLineMat('#fbbf24', 0.56);
  private matPalmBoxLineHover = this.makeOverlayLineMat('#fde68a', 0.92);
  private matPalmBoxLineSelected = this.makeOverlayLineMat('#f59e0b', 1.0);
  private matPalmBoneFillLeft = this.makeOverlayMat('#38bdf8', 0.1, THREE.DoubleSide);
  private matPalmBoneFillRight = this.makeOverlayMat('#f87171', 0.1, THREE.DoubleSide);
  private matPalmBoneLineLeft = this.makeOverlayLineMat('#38bdf8', 0.46);
  private matPalmBoneLineRight = this.makeOverlayLineMat('#f87171', 0.46);
  private matPalmBoneLineHover = this.makeOverlayLineMat('#ffffff', 0.95);
  private matPalmBoneLineSelected = this.makeOverlayLineMat('#f59e0b', 1.0);

  // Root ground compass materials
  private matRootLineDefault = this.makeOverlayLineMat('#cbd5e1', 0.72);
  private matRootLineSubDefault = this.makeOverlayLineMat('#94a3b8', 0.34);
  private matRootLineHovered = this.makeOverlayLineMat('#ffffff', 0.98);
  private matRootLineSelected = this.makeOverlayLineMat('#f59e0b', 1.0);
  private matRootFillDefault = this.makeOverlayMat('#cbd5e1', 0.26, THREE.DoubleSide);
  private matRootFillHovered = this.makeOverlayMat('#ffffff', 0.42, THREE.DoubleSide);
  private matRootFillSelected = this.makeOverlayMat('#f59e0b', 0.46, THREE.DoubleSide);
  private matRootHit = this.makeOverlayMat('#ffffff', 0.0);

  // Modern IK wireframe + translucent core materials
  private matIKLeftLine = this.makeOverlayLineMat('#38bdf8', 0.95);
  private matIKRightLine = this.makeOverlayLineMat('#f87171', 0.95);
  private matIKLeftCore = this.makeOverlayMat('#38bdf8', 0.16, THREE.DoubleSide);
  private matIKRightCore = this.makeOverlayMat('#f87171', 0.16, THREE.DoubleSide);
  private matToeBoxLeft = this.makeOverlayMat('#7dd3fc', 0.045, THREE.DoubleSide);
  private matToeBoxRight = this.makeOverlayMat('#fca5a5', 0.045, THREE.DoubleSide);
  private matToeLineLeft = this.makeOverlayLineMat('#94a3b8', 0.56);
  private matToeLineRight = this.makeOverlayLineMat('#94a3b8', 0.56);
  private matFootToeRollLeft = this.makeOverlayLineMat('#7dd3fc', 0.92);
  private matFootToeRollRight = this.makeOverlayLineMat('#fca5a5', 0.92);
  private matFootHingeLeft = new THREE.LineDashedMaterial({
    color: '#94a3b8',
    dashSize: 0.012,
    gapSize: 0.01,
    transparent: true,
    opacity: 0.55,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private matFootHingeRight = new THREE.LineDashedMaterial({
    color: '#94a3b8',
    dashSize: 0.012,
    gapSize: 0.01,
    transparent: true,
    opacity: 0.55,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private matIKPinHalo = this.makeOverlayMat('#fbbf24', 0.92);
  private matIKPinLine = this.makeOverlayLineMat('#fde68a', 0.52);
  private matIKHipsLine = this.makeOverlayLineMat('#f59e0b', 0.94);
  private matIKHipsCore = this.makeOverlayMat('#f59e0b', 0.14, THREE.DoubleSide);
  private matIKChestLine = this.makeOverlayLineMat('#fb923c', 0.84);
  private matIKChestCore = this.makeOverlayMat('#fb923c', 0.11, THREE.DoubleSide);
  private matIKHeadLine = this.makeOverlayLineMat('#a78bfa', 0.88);
  private matIKHeadCore = this.makeOverlayMat('#c4b5fd', 0.65);
  private matIKLeftPoleLine = this.makeOverlayLineMat('#60a5fa', 0.72);
  private matIKRightPoleLine = this.makeOverlayLineMat('#fb7185', 0.72);
  private matIKLeftPoleCore = this.makeOverlayMat('#93c5fd', 0.82);
  private matIKRightPoleCore = this.makeOverlayMat('#fda4af', 0.82);
  private matPoleLineLeft = new THREE.LineDashedMaterial({
    color: '#60a5fa',
    dashSize: 0.022,
    gapSize: 0.016,
    transparent: true,
    opacity: 0.42,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private matPoleLineRight = new THREE.LineDashedMaterial({
    color: '#fb7185',
    dashSize: 0.022,
    gapSize: 0.016,
    transparent: true,
    opacity: 0.42,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private matIKHoverLine = this.makeOverlayLineMat('#ffffff', 1.0);
  private matIKSelectedLine = this.makeOverlayLineMat('#fbbf24', 1.0);
  private matIKHoverCore = this.makeOverlayMat('#ffffff', 0.22, THREE.DoubleSide);
  private matIKSelectedCore = this.makeOverlayMat('#fbbf24', 0.24, THREE.DoubleSide);
  private matComBalanced = this.makeOverlayMat('#34d399', 0.85, THREE.DoubleSide);
  private matComOffBalance = this.makeOverlayMat('#ef4444', 0.9, THREE.DoubleSide);
  private matComLineBalanced = new THREE.LineBasicMaterial({
    color: '#34d399',
    transparent: true,
    opacity: 0.65,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private matComLineOffBalance = new THREE.LineBasicMaterial({
    color: '#ef4444',
    transparent: true,
    opacity: 0.8,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);
    const aspect = width / height;

    this.scene = new THREE.Scene();
    this.overlayScene = new THREE.Scene();
    this.overlayScene.add(this.editorGroup);
    this.scene.add(this.lightsGroup);
    this.editorGroup.add(this.lightHelpersGroup);

    // Blender-style Render Camera frustum helper inside overlayScene
    this.renderCameraLineMat = this.makeOverlayLineMat('#e2e8f0', 0.78);
    this.renderCameraUpMat = this.makeOverlayMat('#e2e8f0', 0.78, THREE.DoubleSide);
    this.buildRenderCameraHelper();
    this.editorGroup.add(this.renderCameraHelperGroup);

    // Interactive 3D Reference Image Plane (depth-tested in main scene)
    this.buildReferencePlane();
    this.scene.add(this.referencePlaneGroup);
    this.syncReferencePlaneFromStore();

    this.rootHitGeo.rotateX(Math.PI / 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();
    }

    // Procedural Studio PMREM Environment
    this.envMap = buildProceduralStudioEnvironment(this.renderer);
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.55;

    // Soft Hemisphere fill
    this.hemiLight = new THREE.HemisphereLight('#c4d4f0', '#2b2824', 0.48);
    this.hemiLight.position.set(0, 10, 0);
    this.scene.add(this.hemiLight);

    // Blended Seamless Studio Floor & Anti-Aliased Fading Grid
    this.groundSolidMat = new THREE.MeshStandardMaterial({
      color: '#181c24',
      roughness: 0.94,
      metalness: 0.02,
    });
    applyRadialFloorFade(this.groundSolidMat, this.floorFadeUniforms);
    this.groundShadowMat = new THREE.ShadowMaterial({ opacity: 0.42 });
    applyRadialFloorFade(this.groundShadowMat, this.floorFadeUniforms);

    this.groundMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(72, 72),
      this.groundSolidMat
    );
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.position.y = -0.002;
    this.groundMesh.receiveShadow = true;
    this.groundMesh.renderOrder = -2;
    this.scene.add(this.groundMesh);

    this.gridShaderMat = createBlendedGridMaterial(this.floorFadeUniforms);
    this.gridHelper = new THREE.Mesh(new THREE.PlaneGeometry(72, 72), this.gridShaderMat);
    this.gridHelper.rotation.x = -Math.PI / 2;
    this.gridHelper.position.y = 0.001;
    this.gridHelper.renderOrder = -1;
    this.scene.add(this.gridHelper);

    // Cameras
    this.perspCamera = new THREE.PerspectiveCamera(40, aspect, 0.05, 120);
    this.perspCamera.position.set(1.85, 1.45, 2.55);

    const frustumH = 2.4;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustumH * aspect) / 2,
      (frustumH * aspect) / 2,
      frustumH / 2,
      -frustumH / 2,
      0.05,
      120
    );
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.activeCamera = this.perspCamera;

    // OrbitControls (crisp damping so camera stops promptly on release)
    this.orbitControls = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.orbitControls.enableDamping = !this.isSoftwareGl;
    this.orbitControls.dampingFactor = 0.28;
    this.orbitControls.target.set(0, 0.92, 0);
    this.orbitControls.minDistance = 0.2;
    this.orbitControls.maxDistance = 35;
    this.orbitControls.update();

    this.prevCamPos.copy(this.activeCamera.position);
    this.prevCamTarget.copy(this.orbitControls.target);

    this.orbitControls.addEventListener('start', () => {
      this.camAnimTarget = null;
      this.orbitDampingActive = true;
      this.requestRender();
    });

    this.orbitControls.addEventListener('change', () => {
      this.orbitDampingActive = true;
      this.scheduleCameraStoreSync();
      this.requestRender();
    });

    this.orbitControls.addEventListener('end', () => {
      this.flushCameraStoreSync();
      if (this.orbitControls.enableDamping) {
        this.orbitDampingActive = true;
      }
      this.requestRender();
    });

    // Clean Blender-style constant-screen-size transform gizmo inside overlayScene
    this.blenderGizmo = new BlenderGizmo({
      onDragStart: () => {
        this.isDraggingGizmo = true;
        this.orbitControls.enabled = false;
        useStudioStore.getState().pushHistory('Transform change');
        this.beginActiveDrag();
        this.requestRender();
      },
      onDrag: (payload) => {
        this.handleBlenderGizmoDrag(payload);
        this.requestRender();
      },
      onDragEnd: () => {
        this.isDraggingGizmo = false;
        this.orbitControls.enabled = true;
        this.commitActiveDragToStore();
        this.markSelectedFingerHandCustom();
        this.requestRender();
      },
      onHoverChange: (handle) => {
        this.renderer.domElement.style.cursor =
          handle === 'RTRACK' ? 'default' : handle ? 'grab' : 'default';
        this.requestRender();
      },
    });
    this.editorGroup.add(this.blenderGizmo.root);

    // Autopose Start-of-Drag translucent Ghost wireframe silhouette
    const ghostPositions = new Float32Array(this.autoposeGhostPairs.length * 2 * 3);
    const ghostGeo = new THREE.BufferGeometry();
    ghostGeo.setAttribute('position', new THREE.BufferAttribute(ghostPositions, 3));
    const ghostMat = new THREE.LineBasicMaterial({
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.34,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.autoposeGhostLines = new THREE.LineSegments(ghostGeo, ghostMat);
    this.autoposeGhostLines.visible = false;
    this.autoposeGhostLines.frustumCulled = false;
    this.autoposeGhostLines.renderOrder = 934;
    this.autoposeGhostLines.raycast = () => {};
    this.editorGroup.add(this.autoposeGhostLines);

    // Phase 2: Transient Target Dot + Thin Anchor Line (shown only when a body part is selected or dragged)
    this.hybridIndicatorGroup = new THREE.Group();
    this.hybridIndicatorGroup.name = 'HybridDragIndicator';
    this.hybridIndicatorGroup.visible = false;

    const anchorLinePos = new Float32Array(6);
    const anchorLineGeo = new THREE.BufferGeometry();
    anchorLineGeo.setAttribute('position', new THREE.BufferAttribute(anchorLinePos, 3));
    const anchorLineMat = new THREE.LineBasicMaterial({
      color: '#ff9500',
      transparent: true,
      opacity: 0.62,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.hybridAnchorLine = new THREE.Line(anchorLineGeo, anchorLineMat);
    this.hybridAnchorLine.frustumCulled = false;
    this.hybridAnchorLine.renderOrder = 988;
    this.hybridAnchorLine.raycast = () => {};
    this.hybridIndicatorGroup.add(this.hybridAnchorLine);

    const dotGeo = new THREE.SphereGeometry(0.011, 16, 12);
    const dotMat = new THREE.MeshBasicMaterial({
      color: '#ff9500',
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.hybridTargetDot = new THREE.Mesh(dotGeo, dotMat);
    this.hybridTargetDot.renderOrder = 990;
    this.hybridTargetDot.raycast = () => {};
    this.hybridIndicatorGroup.add(this.hybridTargetDot);

    const ringGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(0.02, 28));
    const ringMat = new THREE.LineBasicMaterial({
      color: '#ffd18a',
      transparent: true,
      opacity: 0.78,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.hybridTargetRing = new THREE.LineLoop(ringGeo, ringMat);
    this.hybridTargetRing.renderOrder = 989;
    this.hybridTargetRing.raycast = () => {};
    this.hybridIndicatorGroup.add(this.hybridTargetRing);

    this.editorGroup.add(this.hybridIndicatorGroup);

    // Stage 3 contextual 3D overlays (Twist ring, Bend pole handle, Head Look-At target)
    this.contextualOverlayGroup = new THREE.Group();
    this.contextualOverlayGroup.renderOrder = 992;

    const twistRingGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(0.085, 36));
    const twistRingMat = new THREE.LineBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.contextualTwistRing = new THREE.LineLoop(twistRingGeo, twistRingMat);
    this.contextualTwistRing.visible = false;
    this.contextualTwistRing.renderOrder = 993;
    this.contextualTwistRing.raycast = () => {};
    this.contextualOverlayGroup.add(this.contextualTwistRing);

    const twistHitGeo = new THREE.TorusGeometry(0.085, 0.022, 8, 28);
    const twistHitMat = new THREE.MeshBasicMaterial({
      visible: false,
      transparent: true,
      opacity: 0,
      depthTest: false,
    });
    this.contextualTwistHitMesh = new THREE.Mesh(twistHitGeo, twistHitMat);
    this.contextualTwistHitMesh.visible = false;
    this.contextualOverlayGroup.add(this.contextualTwistHitMesh);

    this.contextualPoleGroup = new THREE.Group();
    this.contextualPoleGroup.visible = false;
    const poleLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const poleLineMat = new THREE.LineBasicMaterial({
      color: '#c084fc',
      transparent: true,
      opacity: 0.72,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.contextualPoleLine = new THREE.Line(poleLineGeo, poleLineMat);
    this.contextualPoleLine.renderOrder = 991;
    this.contextualPoleLine.raycast = () => {};
    this.contextualPoleGroup.add(this.contextualPoleLine);

    const poleDotGeo = new THREE.SphereGeometry(0.015, 16, 12);
    const poleDotMat = new THREE.MeshBasicMaterial({
      color: '#c084fc',
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.contextualPoleDot = new THREE.Mesh(poleDotGeo, poleDotMat);
    this.contextualPoleDot.renderOrder = 994;
    this.contextualPoleDot.raycast = () => {};
    this.contextualPoleGroup.add(this.contextualPoleDot);

    const poleRingGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(0.028, 28));
    const poleRingMat = new THREE.LineBasicMaterial({
      color: '#e9d5ff',
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.contextualPoleRing = new THREE.LineLoop(poleRingGeo, poleRingMat);
    this.contextualPoleRing.renderOrder = 993;
    this.contextualPoleRing.raycast = () => {};
    this.contextualPoleGroup.add(this.contextualPoleRing);

    const poleHitGeo = new THREE.SphereGeometry(0.055, 10, 8);
    const poleHitMat = new THREE.MeshBasicMaterial({ visible: false, transparent: true, opacity: 0 });
    this.contextualPoleHitMesh = new THREE.Mesh(poleHitGeo, poleHitMat);
    this.contextualPoleGroup.add(this.contextualPoleHitMesh);
    this.contextualOverlayGroup.add(this.contextualPoleGroup);

    this.contextualLookAtGroup = new THREE.Group();
    this.contextualLookAtGroup.visible = false;
    const lookLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const lookLineMat = new THREE.LineBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.72,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.contextualLookAtLine = new THREE.Line(lookLineGeo, lookLineMat);
    this.contextualLookAtLine.renderOrder = 991;
    this.contextualLookAtLine.raycast = () => {};
    this.contextualLookAtGroup.add(this.contextualLookAtLine);

    const lookDotGeo = new THREE.SphereGeometry(0.016, 16, 12);
    const lookDotMat = new THREE.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.contextualLookAtDot = new THREE.Mesh(lookDotGeo, lookDotMat);
    this.contextualLookAtDot.renderOrder = 994;
    this.contextualLookAtDot.raycast = () => {};
    this.contextualLookAtGroup.add(this.contextualLookAtDot);

    const lookRingGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(0.032, 28));
    const lookRingMat = new THREE.LineBasicMaterial({
      color: '#a7f3d0',
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.contextualLookAtRing = new THREE.LineLoop(lookRingGeo, lookRingMat);
    this.contextualLookAtRing.renderOrder = 993;
    this.contextualLookAtRing.raycast = () => {};
    this.contextualLookAtGroup.add(this.contextualLookAtRing);

    const lookHitGeo = new THREE.SphereGeometry(0.06, 10, 8);
    const lookHitMat = new THREE.MeshBasicMaterial({ visible: false, transparent: true, opacity: 0 });
    this.contextualLookAtHitMesh = new THREE.Mesh(lookHitGeo, lookHitMat);
    this.contextualLookAtGroup.add(this.contextualLookAtHitMesh);
    this.contextualOverlayGroup.add(this.contextualLookAtGroup);
    this.editorGroup.add(this.contextualOverlayGroup);

    // Pre-allocated gold pin halo rings (hideable via Pin Rings / Rig Overlay, clickable to select)
    this.hybridPinHalosGroup = new THREE.Group();
    this.hybridPinHalosGroup.renderOrder = 986;
    const pinHaloGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(0.034, 32));
    this.hybridPinHaloDefaultMat = new THREE.LineBasicMaterial({
      color: '#f59e0b',
      transparent: true,
      opacity: 0.78,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.hybridPinHaloSelectedMat = new THREE.LineBasicMaterial({
      color: '#fff1c2',
      transparent: true,
      opacity: 0.98,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const pinHaloHitGeo = new THREE.SphereGeometry(0.056, 10, 8);
    const pinHaloHitMat = new THREE.MeshBasicMaterial({
      visible: false,
      transparent: true,
      opacity: 0,
    });
    for (let i = 0; i < 12; i++) {
      const ring = new THREE.LineLoop(pinHaloGeo, this.hybridPinHaloDefaultMat);
      ring.visible = false;
      ring.renderOrder = 986;
      ring.raycast = () => {};
      this.hybridPinHalosGroup.add(ring);
      this.hybridPinHaloPool.push(ring);

      const hit = new THREE.Mesh(pinHaloHitGeo, pinHaloHitMat);
      hit.visible = false;
      hit.userData = { characterId: '', pinKey: '', boneName: '' };
      this.hybridPinHalosGroup.add(hit);
      this.hybridPinHaloHitPool.push(hit);
    }
    this.editorGroup.add(this.hybridPinHalosGroup);

    // Special display materials
    this.depthMaterial = createCleanDepthMaterial(0.5, 7.5);
    this.normalMaterial = new THREE.MeshNormalMaterial();
    this.silhouetteMaterial = new THREE.MeshBasicMaterial({ color: '#f1f5f9' });
    this.wireframeMaterial = new THREE.MeshBasicMaterial({
      color: '#cbd5e1',
      wireframe: true,
    });
    this.lineArtBaseMaterial = new THREE.MeshNormalMaterial();

    // Foreground normal + linear depth render target for clean geometric SSAO
    const aoW = Math.max(container.clientWidth, 320);
    const aoH = Math.max(container.clientHeight, 240);
    const useHalfFloatAO =
      this.renderer.capabilities.isWebGL2 ||
      Boolean(this.renderer.extensions.get('OES_texture_half_float'));
    this.aoTarget = new THREE.WebGLRenderTarget(aoW, aoH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: useHalfFloatAO ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.aoNormalDepthMaterial = createNormalDepthMaterial(this.aoMaxDepth);

    // Post-processing EffectComposer
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.activeCamera);
    this.outputPass = new OutputPass();
    this.studioFXPass = new ShaderPass(StudioPostFXShader);
    this.studioFXPass.uniforms.tNormalDepth.value = this.aoTarget.texture;
    this.studioFXPass.uniforms.uMaxDepth.value = this.aoMaxDepth;
    this.edgePass = new ShaderPass(EdgeLineArtShader);
    this.fisheyePass = new ShaderPass(FisheyeShader);
    this.studioFXPass.enabled = false;
    this.edgePass.enabled = false;
    this.fisheyePass.enabled = false;

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.studioFXPass);
    this.composer.addPass(this.edgePass);
    this.composer.addPass(this.fisheyePass);

    this.propsGroup.name = 'ScenePropsGroup';
    this.scene.add(this.propsGroup);

    this.bindDOMEvents();
    this.syncGizmoSettings();
    this.syncRenderCameraHelper();
    this.syncEnvironmentFromStore();
    this.syncLightsFromStore();
    this.requestRender();
  }

  private buildRenderCameraHelper(): void {
    const w = 0.22;
    const h = 0.135;
    const d = 0.34;
    const apex = new THREE.Vector3(0, 0, 0);
    const tl = new THREE.Vector3(-w, h, -d);
    const tr = new THREE.Vector3(w, h, -d);
    const br = new THREE.Vector3(w, -h, -d);
    const bl = new THREE.Vector3(-w, -h, -d);

    const linesGeo = new THREE.BufferGeometry().setFromPoints([
      apex, tl, apex, tr, apex, br, apex, bl,
      tl, tr, tr, br, br, bl, bl, tl,
    ]);
    const frustumLines = new THREE.LineSegments(linesGeo, this.renderCameraLineMat);
    frustumLines.renderOrder = 932;
    frustumLines.raycast = () => {};
    this.renderCameraHelperGroup.add(frustumLines);

    // Filled Up triangle above top edge
    const upTriGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-w * 0.42, h + 0.025, -d),
      new THREE.Vector3(w * 0.42, h + 0.025, -d),
      new THREE.Vector3(0, h + 0.115, -d),
    ]);
    upTriGeo.setIndex([0, 1, 2]);
    upTriGeo.computeVertexNormals();
    const upTri = new THREE.Mesh(upTriGeo, this.renderCameraUpMat);
    upTri.renderOrder = 933;
    upTri.raycast = () => {};
    this.renderCameraHelperGroup.add(upTri);

    const proxyMat = this.makeOverlayMat('#ffffff', 0.0);
    this.renderCameraProxy = new THREE.Mesh(new THREE.BoxGeometry(w * 2.1, h * 2.6, d * 1.15), proxyMat);
    this.renderCameraProxy.position.set(0, 0.015, -d * 0.55);
    this.renderCameraProxy.userData = { isRenderCamera: true, label: 'Render Camera' };
    this.renderCameraHelperGroup.add(this.renderCameraProxy);
  }

  public syncRenderCameraHelper(): void {
    const st = useStudioStore.getState();
    const show = st.display.showCameras && !st.camera.useRenderCamera;
    this.renderCameraHelperGroup.visible = show;
    if (!show) return;

    const rc = st.camera.renderCameraState;
    const isSel = st.selection?.kind === 'renderCamera';
    const color = isSel ? '#f59e0b' : '#e2e8f0';
    this.renderCameraLineMat.color.set(color);
    this.renderCameraLineMat.opacity = isSel ? 1.0 : 0.78;
    this.renderCameraUpMat.color.set(color);
    this.renderCameraUpMat.opacity = isSel ? 1.0 : 0.78;

    this.renderCameraHelperGroup.position.set(...rc.position);
    this.renderCameraHelperGroup.up.set(0, 1, 0);
    this.renderCameraHelperGroup.lookAt(new THREE.Vector3(...rc.target));
    // Three.js Object3D.lookAt points +Z toward target, while cameras look down -Z: flip Y by 180 deg
    this.renderCameraHelperGroup.rotateY(Math.PI);
    if (Math.abs(rc.roll) > 0.01) {
      this.renderCameraHelperGroup.rotateZ(THREE.MathUtils.degToRad(rc.roll));
    }
    this.renderCameraHelperGroup.updateMatrixWorld(true);
    this.requestRender();
  }

  private buildReferencePlane(): void {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.referencePlaneMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.referencePlaneMesh = new THREE.Mesh(geo, this.referencePlaneMat);
    this.referencePlaneMesh.userData = { isReferencePlane: true, label: 'Reference Plane' };
    this.referencePlaneMesh.renderOrder = 1;
    this.referencePlaneGroup.add(this.referencePlaneMesh);

    const borderGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.5, -0.5, 0),
      new THREE.Vector3(0.5, -0.5, 0),
      new THREE.Vector3(0.5, 0.5, 0),
      new THREE.Vector3(-0.5, 0.5, 0),
    ]);
    this.referencePlaneBorderMat = new THREE.LineBasicMaterial({
      color: 0x9aa0ac,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    this.referencePlaneBorder = new THREE.LineLoop(borderGeo, this.referencePlaneBorderMat);
    this.referencePlaneBorder.position.z = 0.001;
    this.referencePlaneGroup.add(this.referencePlaneBorder);
    this.referencePlaneGroup.visible = false;
  }

  public syncReferencePlaneFromStore(): void {
    const st = useStudioStore.getState();
    const ref = st.referenceImage;
    const active = Boolean(ref.dataUrl && ref.visible && ref.mode === 'plane');

    if (ref.dataUrl !== this.referencePlaneLoadedUrl) {
      if (this.referencePlaneTexture) {
        this.referencePlaneTexture.dispose();
        this.referencePlaneTexture = null;
      }
      this.referencePlaneMat.map = null;
      this.referencePlaneLoadedUrl = ref.dataUrl;

      if (ref.dataUrl) {
        const expectedUrl = ref.dataUrl;
        const loader = new THREE.TextureLoader();
        loader.load(expectedUrl, (tex) => {
          if (this.isDisposed || this.referencePlaneLoadedUrl !== expectedUrl) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
          this.referencePlaneTexture = tex;
          this.referencePlaneMat.map = tex;
          this.referencePlaneMat.needsUpdate = true;
          this.requestRender();
        });
      } else {
        this.referencePlaneMat.needsUpdate = true;
      }
    }

    this.referencePlaneGroup.visible = active;
    if (!active) {
      this.requestRender();
      return;
    }

    const safeAspect = Number.isFinite(ref.aspect) && ref.aspect > 0.05 ? ref.aspect : 1;
    const h = Math.max(0.15, (ref.planeHeight || 1.8) * Math.max(0.1, ref.scale || 1));
    const w = h * safeAspect;
    this.referencePlaneGroup.scale.set(w, h, 1);
    this.referencePlaneGroup.position.set(...ref.planePosition);
    this.referencePlaneGroup.quaternion.set(...ref.planeRotation).normalize();
    this.referencePlaneGroup.updateMatrixWorld(true);

    this.referencePlaneMat.opacity = THREE.MathUtils.clamp(ref.opacity, 0.02, 1);
    this.referencePlaneMat.side = ref.planeDoubleSided ? THREE.DoubleSide : THREE.FrontSide;
    this.referencePlaneMat.needsUpdate = true;

    const isSel = st.selection?.kind === 'referencePlane';
    this.referencePlaneBorderMat.color.set(isSel ? '#FF9500' : ref.locked ? '#f59e0b' : '#9aa0ac');
    this.referencePlaneBorderMat.opacity = isSel ? 0.95 : 0.35;
    this.referencePlaneBorderMat.needsUpdate = true;
    this.requestRender();
  }

  public faceReferencePlaneToCamera(): void {
    const camPos = this.activeCamera.position.clone();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.activeCamera.quaternion);
    const placePos = camPos.addScaledVector(forward, 3.2);
    const quat = this.activeCamera.quaternion.clone();
    useStudioStore.getState().updateReferenceImage({
      planePosition: [placePos.x, placePos.y, placePos.z],
      planeRotation: [quat.x, quat.y, quat.z, quat.w],
    });
    this.syncReferencePlaneFromStore();
    this.syncSelectionGizmo();
  }

  public syncGizmoSettings(): void {
    const st = useStudioStore.getState();
    const prefs = useSettingsStore.getState();
    this.blenderGizmo.setSize(st.display.gizmoSize);
    this.orbitControls.dampingFactor = prefs.orbitDamping;
    this.requestRender();
  }

  public syncShadowQuality(): void {
    if (this.isSoftwareGl) return;
    const q = useSettingsStore.getState().shadowQuality;
    const size = q === 'high' ? 2048 : q === 'medium' ? 1024 : 512;
    for (const lr of this.lightRuntimes.values()) {
      if (lr.light instanceof THREE.DirectionalLight || lr.light instanceof THREE.SpotLight) {
        lr.light.shadow.mapSize.set(size, size);
        lr.light.shadow.map?.dispose();
        lr.light.shadow.map = null;
      } else if (lr.light instanceof THREE.PointLight) {
        const ps = Math.min(size, 1024);
        lr.light.shadow.mapSize.set(ps, ps);
        lr.light.shadow.map?.dispose();
        lr.light.shadow.map = null;
      }
    }
    this.markShadowDirty();
    this.requestRender();
  }

  public warmUpShaders(): void {
    if (this.isSoftwareGl) return;
    try {
      this.renderer.compile(this.scene, this.activeCamera);
    } catch {
      // Ignore compile warnings on restricted GL drivers
    }
  }

  private getAspect(): number {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    return w / h;
  }

  private bindDOMEvents(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointercancel', this.onPointerCancel);
    dom.addEventListener('dblclick', this.onDoubleClick);
    window.addEventListener('resize', this.onResize);
  }

  public onResize = (): void => {
    if (this.isDisposed) return;
    const width = Math.max(this.container.clientWidth, 320);
    const height = Math.max(this.container.clientHeight, 240);
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const frustumH = 2.4;
    const zoom = this.orthoCamera.zoom;
    this.orthoCamera.left = (-frustumH * aspect) / 2;
    this.orthoCamera.right = (frustumH * aspect) / 2;
    this.orthoCamera.top = frustumH / 2;
    this.orthoCamera.bottom = -frustumH / 2;
    this.orthoCamera.zoom = zoom;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.aoTarget.setSize(width, height);
    this.studioFXPass.uniforms.uResolution.value.set(width, height);
    this.edgePass.uniforms.uResolution.value.set(width, height);
    this.fisheyePass.uniforms.uAspect.value = aspect;

    this.requestRender();
  };

  public markShadowDirty(): void {
    this.shadowDirty = true;
  }

  private scheduleCameraStoreSync(): void {
    const now = performance.now();
    const minIntervalMs = 100; // 10 Hz throttle
    const elapsed = now - this.lastCameraSyncTime;
    if (elapsed >= minIntervalMs) {
      if (this.cameraSyncTimer !== null) {
        window.clearTimeout(this.cameraSyncTimer);
        this.cameraSyncTimer = null;
      }
      this.lastCameraSyncTime = now;
      this.syncCameraStateToStore();
    } else if (this.cameraSyncTimer === null) {
      this.cameraSyncTimer = window.setTimeout(() => {
        this.cameraSyncTimer = null;
        this.lastCameraSyncTime = performance.now();
        this.syncCameraStateToStore();
      }, minIntervalMs - elapsed);
    }
  }

  private flushCameraStoreSync(): void {
    if (this.cameraSyncTimer !== null) {
      window.clearTimeout(this.cameraSyncTimer);
      this.cameraSyncTimer = null;
    }
    this.lastCameraSyncTime = performance.now();
    this.syncCameraStateToStore();
  }

  private getUnwarpedNDC(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    const ndcY = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
    const st = useStudioStore.getState();
    const u = unwarpFisheyeNDC(
      ndcX,
      ndcY,
      this.getAspect(),
      st.camera.fisheyeMode,
      st.camera.fisheyeStrength
    );
    return new THREE.Vector2(u.x, u.y);
  }

  private computeWorldScaleForMinPixels(
    worldPos: THREE.Vector3,
    baseHitRadius: number,
    minPx = 42
  ): number {
    const heightPx = Math.max(this.container.clientHeight, 240);
    let worldPerPx = 0.002;
    if (this.activeCamera === this.perspCamera) {
      const dist = Math.max(this.perspCamera.position.distanceTo(worldPos), 0.12);
      const worldHeight =
        2 * dist * Math.tan(THREE.MathUtils.degToRad(this.perspCamera.fov * 0.5));
      worldPerPx = worldHeight / heightPx;
    } else {
      const worldHeight =
        (this.orthoCamera.top - this.orthoCamera.bottom) / Math.max(this.orthoCamera.zoom, 1e-4);
      worldPerPx = worldHeight / heightPx;
    }
    const desiredRadiusWorld = (minPx * worldPerPx) * 0.5;
    return THREE.MathUtils.clamp(desiredRadiusWorld / Math.max(baseHitRadius, 1e-4), 1.0, 5.5);
  }

  private cancelIKSnapAnimationsFor(
    charId: string,
    predicate?: (
      anim: (typeof this.activeIKSnapAnimations)[number]
    ) => boolean
  ): void {
    this.activeIKSnapAnimations = this.activeIKSnapAnimations.filter(
      (a) => a.charId !== charId || (predicate ? !predicate(a) : false)
    );
  }

  private finishFingerIKDrag(
    rt: CharacterRuntime,
    char: CharacterData,
    side: HandSide,
    finger: FingerName,
    releasedWorldPos: THREE.Vector3,
    tipHookRad: number
  ): void {
    const st = useStudioStore.getState();
    const dragKey = `${rt.id}:${side}:${finger}`;
    const oppSide: HandSide = side === 'left' ? 'right' : 'left';
    const oppDragKey = `${rt.id}:${oppSide}:${finger}`;

    const chain = getFingerChainGeometry(rt, side, finger);
    if (!chain) {
      this.activeFingerDragTarget.delete(dragKey);
      return;
    }

    const res = resolveIKReleaseTarget({
      chainRootWorldPos: chain.p1,
      releasedWorldPos,
      restingEndWorldPos: chain.tipPos,
      maxReach: chain.maxReach,
      snapEnabled: st.snapIKOnRelease,
    });

    const saveHandFlagsAndBones = () => {
      const snap = snapshotBoneTransforms(rt);
      const nextHand = {
        ...char.hands[side],
        fingerHookAngles: {
          ...(char.hands[side].fingerHookAngles ?? {}),
          [finger]: tipHookRad,
        },
        customDriven: true,
      };
      const nextHands = { ...char.hands, [side]: nextHand };
      if (st.mirrorMode) {
        nextHands[oppSide] = {
          ...char.hands[oppSide],
          fingerHookAngles: {
            ...(char.hands[oppSide].fingerHookAngles ?? {}),
            [finger]: tipHookRad,
          },
          customDriven: true,
        };
      }
      st.updateCharacter(rt.id, {
        boneRotations: snap.boneRotations,
        hipsPosition: snap.hipsPosition,
        hands: nextHands,
      });
    };

    if (res.action === 'animate_snap') {
      this.activeFingerDragTarget.set(dragKey, releasedWorldPos.clone());
      if (st.mirrorMode) {
        const oppLocal = releasedWorldPos.clone();
        rt.rootGroup.worldToLocal(oppLocal);
        oppLocal.x = -oppLocal.x;
        rt.rootGroup.localToWorld(oppLocal);
        this.activeFingerDragTarget.set(oppDragKey, oppLocal);
      }
      this.cancelIKSnapAnimationsFor(
        rt.id,
        (a) => a.kind === 'fingerIK' && a.side === side && a.finger === finger
      );
      this.activeIKSnapAnimations.push({
        kind: 'fingerIK',
        charId: rt.id,
        side,
        finger,
        startPos: releasedWorldPos.clone(),
        startTime: performance.now(),
        durationMs: IK_SNAP_BACK_DURATION_MS,
        tipHookRad,
        mirrorSide: st.mirrorMode ? oppSide : null,
      });
      saveHandFlagsAndBones();
      this.requestRender();
      return;
    }

    if (res.action === 'clamp') {
      const incremental = useSettingsStore.getState().incrementalHandControls;
      const baseQ = this.activeFingerDrag?.baseQuats ?? this.dragStartFingerIKBaseQuats;
      const oppBaseQ = this.activeFingerDrag?.oppBaseQuats ?? this.dragStartOppFingerIKBaseQuats;
      if (incremental && baseQ) {
        solveFingerIKIncremental(rt, side, finger, baseQ, res.position);
      } else {
        solveFingerIK(rt, side, finger, res.position, tipHookRad);
      }
      if (st.mirrorMode) {
        const mPos = res.position.clone();
        rt.rootGroup.worldToLocal(mPos);
        mPos.x = -mPos.x;
        rt.rootGroup.localToWorld(mPos);
        if (incremental && oppBaseQ) {
          solveFingerIKIncremental(rt, oppSide, finger, oppBaseQ, mPos);
        } else {
          solveFingerIK(rt, oppSide, finger, mPos, tipHookRad);
        }
      }
    }

    this.activeFingerDragTarget.delete(dragKey);
    this.activeFingerDragTarget.delete(oppDragKey);
    saveHandFlagsAndBones();
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.markShadowDirty();
    this.requestRender();
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    if (e.button !== 0) return;
    // A finger or spread drag belongs to one pointer; ignore any other until it ends.
    if (this.activeFingerDrag || this.activeSpreadDrag) return;

    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();

    // 1. Highest priority: BlenderGizmo handle grab
    this.blenderGizmo.updateVisuals(this.activeCamera);
    if (this.blenderGizmo.onPointerDown(e.clientX, e.clientY, rect, this.activeCamera)) {
      this.orbitControls.enabled = false;
      dom.setPointerCapture?.(e.pointerId);
      dom.style.cursor = this.blenderGizmo.isPendingTrackball ? 'default' : 'grabbing';
      e.stopPropagation();
      return;
    }

    // 2. Check fingertip IK controllers (tap selects gizmo; drag pulls fingertip IK)
    const fingerHit = this.pickFingerCurlHandle(e.clientX, e.clientY);
    if (fingerHit) {
      const st = useStudioStore.getState();
      const char = st.characters.find((c) => c.id === fingerHit.characterId);
      const rt = this.characterRuntimes.get(fingerHit.characterId);
      if (char && rt && !isCharacterLocked(char.id, st.characters)) {
        this.cancelIKSnapAnimationsFor(
          char.id,
          (a) =>
            a.kind === 'fingerIK' &&
            a.side === fingerHit.side &&
            a.finger === fingerHit.finger
        );
        const startTipWorldPos = new THREE.Vector3();
        fingerHit.object.getWorldPosition(startTipWorldPos);
        const camDir = new THREE.Vector3();
        this.activeCamera.getWorldDirection(camDir).normalize();
        const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, startTipWorldPos);

        const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
        _raycaster.setFromCamera(ndc, this.activeCamera);
        const hitPt = new THREE.Vector3();
        const grabOffset = new THREE.Vector3();
        if (_raycaster.ray.intersectPlane(dragPlane, hitPt)) {
          grabOffset.copy(hitPt).sub(startTipWorldPos);
        }

        const tipHookRad = char.hands[fingerHit.side].fingerHookAngles?.[fingerHit.finger] ?? 0;
        const oppSide: HandSide = fingerHit.side === 'left' ? 'right' : 'left';
        const chain = getFingerChainGeometry(rt, fingerHit.side, fingerHit.finger);
        const oppChain = getFingerChainGeometry(rt, oppSide, fingerHit.finger);
        this.activeFingerDrag = {
          pointerId: e.pointerId,
          charId: char.id,
          side: fingerHit.side,
          finger: fingerHit.finger,
          startClientX: e.clientX,
          startClientY: e.clientY,
          moved: false,
          dragPlane,
          grabOffset,
          lastTargetPos: startTipWorldPos.clone(),
          tipHookRad,
          restoreQuats: new Map([
            ...snapshotHandBoneQuats(rt, fingerHit.side),
            ...snapshotHandBoneQuats(rt, oppSide),
          ]),
          baseQuats: chain
            ? {
                b1: chain.b1.quaternion.clone(),
                b2: chain.b2.quaternion.clone(),
                b3: chain.b3.quaternion.clone(),
              }
            : null,
          oppBaseQuats: oppChain
            ? {
                b1: oppChain.b1.quaternion.clone(),
                b2: oppChain.b2.quaternion.clone(),
                b3: oppChain.b3.quaternion.clone(),
              }
            : null,
        };
        this.orbitControls.enabled = false;
        dom.setPointerCapture?.(e.pointerId);
        dom.style.cursor = 'grabbing';
        e.stopPropagation();
        return;
      }
    }

    // 3. Check IK hand spread diamond handle for direct drag-to-spread / crunch
    const spreadHit = this.pickHandSpreadHandle(e.clientX, e.clientY);
    if (spreadHit) {
      const st = useStudioStore.getState();
      const char = st.characters.find((c) => c.id === spreadHit.characterId);
      const rt = this.characterRuntimes.get(spreadHit.characterId);
      if (char && rt && !isCharacterLocked(char.id, st.characters)) {
        const handSrc = char.hands[spreadHit.side];
        const group = rt.handSpreadMeshes.get(spreadHit.side);
        let axisScreenX = 1;
        let axisScreenY = 0;
        let rangePx = 75;
        if (group) {
          group.updateMatrixWorld(true);
          const pA = new THREE.Vector3(0, 0, 0).applyMatrix4(group.matrixWorld);
          const pB = new THREE.Vector3(0, 0.055, 0).applyMatrix4(group.matrixWorld);
          // Outward Y axis in group local space points away from palm edge
          pA.project(this.activeCamera);
          pB.project(this.activeCamera);
          const sx = (pB.x - pA.x) * rect.width * 0.5;
          const sy = -(pB.y - pA.y) * rect.height * 0.5;
          const len = Math.hypot(sx, sy);
          if (len > 4) {
            axisScreenX = sx / len;
            axisScreenY = sy / len;
            rangePx = THREE.MathUtils.clamp(len * 1.4, 48, 120);
          }
        }
        const curSpread = THREE.MathUtils.clamp(
          handSrc.palmSpread ??
            (handSrc.spread.index - handSrc.spread.pinky) / 1.4,
          -1,
          1
        );
        const oppSide: HandSide = spreadHit.side === 'left' ? 'right' : 'left';
        this.activeSpreadDrag = {
          pointerId: e.pointerId,
          charId: char.id,
          side: spreadHit.side,
          startClientX: e.clientX,
          startClientY: e.clientY,
          moved: false,
          startPalmSpread: curSpread,
          palmSpread: curSpread,
          handState: {
            curl: { ...handSrc.curl },
            spread: { ...handSrc.spread },
            palmSpread: curSpread,
            fingerHookAngles: handSrc.fingerHookAngles ? { ...handSrc.fingerHookAngles } : undefined,
            customDriven: true,
          },
          baseBoneQuats: snapshotHandBoneQuats(rt, spreadHit.side),
          oppBaseBoneQuats: snapshotHandBoneQuats(rt, oppSide),
          axisScreenX,
          axisScreenY,
          rangePx,
        };
        this.orbitControls.enabled = false;
        dom.setPointerCapture?.(e.pointerId);
        dom.style.cursor = 'grab';
        e.stopPropagation();
        return;
      }
    }

    // Track touch pointers for two-finger tap -> Reset Drag
    if (e.pointerType === 'touch') {
      this.touchPointers.set(e.pointerId, {
        startX: e.clientX,
        startY: e.clientY,
        curX: e.clientX,
        curY: e.clientY,
        downTime: performance.now(),
      });
      if (this.touchPointers.size === 2) {
        this.twoFingerTapCandidate = true;
        // Cancel any active 1-finger autopose drag so two-finger camera orbit/tap never fights it
        if (this.activeAutoposePress) {
          if (this.activeAutoposePress.longPressTimer !== null) {
            window.clearTimeout(this.activeAutoposePress.longPressTimer);
          }
          autoposeController.cancelAndRestoreCurrentDrag();
          this.activeAutoposePress = null;
          this.pendingAutoposeMove = null;
          this.orbitControls.enabled = true;
          this.syncAllCharacterHandles();
        }
        if (this.activeHybridPress) {
          this.activeHybridPress = null;
          this.hybridDragSession.cancel();
          this.orbitControls.enabled = true;
          this.syncHybridIndicatorFromSelection();
        }
        return;
      } else {
        this.twoFingerTapCandidate = false;
      }
    }

    // 3b. Contextual 3D overlays (Twist ring, Pole handle, Head Look-At target)
    if (this.tryStartContextualOverlayDrag(e)) {
      return;
    }

    // 3c. Selectable pin halo rings (only active when Pin Rings or Rig Overlay is visible)
    if (this.trySelectGoldPinHalo(e)) {
      return;
    }

    // 4. Autopose direct click-drag (on IK handles OR directly on any body mesh part via skin weights)
    if (useSettingsStore.getState().posingMode === 'autopose') {
      const hit = this.pickInteractiveObject(e.clientX, e.clientY, true, false);
      if (hit && (hit.kind === 'ik' || hit.kind === 'bone')) {
        const st = useStudioStore.getState();
        const rt = this.characterRuntimes.get(hit.characterId);
        const char = st.characters.find((c) => c.id === hit.characterId);
        if (rt && char && !isCharacterLocked(char.id, st.characters)) {
          if (hit.kind === 'bone' && hit.boneName && isPartLocked(char, hit.boneName)) {
            st.setActiveCharacter(char.id);
            st.setSelection({ kind: 'bone', characterId: char.id, boneName: hit.boneName });
            st.setStatusMessage('Part is locked — unlock from contextual bar to drag');
            this.syncSelectionGizmo();
            this.requestRender();
            e.stopPropagation();
            return;
          }
          let draggedSlot =
            hit.kind === 'ik' && hit.targetKey
              ? autoposeController.resolveSlotFromTargetKey(rt, hit.targetKey)
              : null;
          let pinKey: string | null = hit.kind === 'ik' && hit.targetKey ? hit.targetKey : null;

          if (!draggedSlot && hit.kind === 'bone' && hit.boneName) {
            const bone = rt.bonesByName.get(hit.boneName);
            // Leave individual finger/metacarpal joint handle spheres to manual FK gizmo so fingers stay manual
            const slotStr = rt.humanoidRig.boneToSlot.get(hit.boneName);
            const isJointHandleDot = hit.object === rt.jointHandleMeshes.get(hit.boneName);
            const isFingerSlot = Boolean(slotStr && /Hand(Thumb|Index|Middle|Ring|Pinky)/.test(slotStr));
            if (bone && !(isJointHandleDot && isFingerSlot)) {
              draggedSlot = autoposeController.resolveSlotFromBone(rt, bone);
              if (!pinKey && draggedSlot) {
                const slotPinMap: Partial<Record<string, string>> = {
                  Hips: 'hips',
                  Spine2: 'chest',
                  Head: 'head',
                  LeftHand: 'leftHand',
                  RightHand: 'rightHand',
                  LeftFoot: 'leftFoot',
                  RightFoot: 'rightFoot',
                };
                pinKey = slotPinMap[draggedSlot] ?? draggedSlot;
              }
            }
          }

          if (draggedSlot) {
            const targetKey = hit.kind === 'ik' ? (hit.targetKey ?? null) : null;
            if (
              targetKey === 'leftHand' ||
              targetKey === 'rightHand' ||
              targetKey === 'leftFoot' ||
              targetKey === 'rightFoot'
            ) {
              this.cancelIKSnapAnimationsFor(
                char.id,
                (a) => a.kind === 'limb' && a.key === targetKey
              );
            }
            const worldAnchor = new THREE.Vector3();
            const draggedBone = rt.humanoidRig.getBone(draggedSlot);
            if (draggedBone) {
              draggedBone.getWorldPosition(worldAnchor);
            } else {
              hit.object.getWorldPosition(worldAnchor);
            }
            const started = autoposeController.beginDrag({
              characterId: char.id,
              runtime: rt,
              charData: char,
              draggedSlot,
              targetKey,
              hitWorldPoint: worldAnchor,
              camera: this.activeCamera,
              settings: st.autopose,
              shiftHeld: e.shiftKey,
            });
            if (started) {
              const selCandidate =
                hit.kind === 'ik' && hit.targetKey
                  ? ({ kind: 'ik', characterId: char.id, targetKey: hit.targetKey } as const)
                  : hit.kind === 'bone' && hit.boneName
                    ? ({ kind: 'bone', characterId: char.id, boneName: hit.boneName } as const)
                    : null;

              const timer = window.setTimeout(() => {
                const press = this.activeAutoposePress;
                if (!press || press.pointerId !== e.pointerId || press.moved) return;
                press.longPressFired = true;
                if (press.pinKey) {
                  useStudioStore.getState().toggleAutoposePin(press.characterId, press.pinKey);
                  const curChar = useStudioStore.getState().characters.find((c) => c.id === press.characterId);
                  const nowPinned = curChar?.ik.pinnedJoints?.includes(press.pinKey) ?? false;
                  useStudioStore
                    .getState()
                    .setStatusMessage(`${nowPinned ? 'Pinned' : 'Unpinned'} ${press.pinKey}`);
                  this.syncHandlesForRuntime(rt);
                  // The press was a pin gesture: drop the drag so moving now needs a new press.
                  autoposeController.cancelAndRestoreCurrentDrag();
                  this.syncAutoposeOverlays();
                  this.requestRender();
                }
              }, 420);

              this.activeAutoposePress = {
                pointerId: e.pointerId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                characterId: char.id,
                pinKey,
                moved: false,
                longPressFired: false,
                longPressTimer: timer,
                selectionCandidate: selCandidate,
              };
              this.orbitControls.enabled = false;
              dom.setPointerCapture?.(e.pointerId);
              this.syncAutoposeOverlays();
              e.stopPropagation();
              return;
            }
          }
        }
      }
    }

    // 5. Phase 2 Hybrid direct-mesh drag (default posing mode: grab any body part directly)
    if (useSettingsStore.getState().posingMode === 'manual') {
      const hit = this.pickInteractiveObject(e.clientX, e.clientY, true, false);
      if (hit && hit.kind === 'bone' && hit.boneName) {
        const st = useStudioStore.getState();
        const rt = this.characterRuntimes.get(hit.characterId);
        const char = st.characters.find((c) => c.id === hit.characterId);
        if (rt && char && !isCharacterLocked(char.id, st.characters)) {
          if (isPartLocked(char, hit.boneName)) {
            st.setActiveCharacter(char.id);
            st.setSelection({ kind: 'bone', characterId: char.id, boneName: hit.boneName });
            st.setStatusMessage('Part is locked — unlock from contextual bar to drag');
            this.syncSelectionGizmo();
            this.requestRender();
            e.stopPropagation();
            return;
          }
          const desc = resolveHybridChain(rt, hit.boneName);
          if (
            desc &&
            computeHybridTargetAndAnchor(
              rt,
              desc,
              this.hybridTargetScratch,
              this.hybridAnchorScratch
            )
          ) {
            this.activeCamera.getWorldDirection(this.hybridCamDirScratch).normalize();
            const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
              this.hybridCamDirScratch,
              this.hybridTargetScratch
            );
            const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
            _raycaster.setFromCamera(ndc, this.activeCamera);
            this.hybridGrabOffsetScratch.set(0, 0, 0);
            if (_raycaster.ray.intersectPlane(dragPlane, this.hybridHitPointScratch)) {
              this.hybridGrabOffsetScratch
                .copy(this.hybridTargetScratch)
                .sub(this.hybridHitPointScratch);
            }

            // Capture pinned/planted feet once at drag start so Hips drag keeps them anchored
            const pinnedSet = char.ik.pinnedJoints ?? [];
            const pinLeft =
              Boolean(char.ik.pinned.leftFoot) || pinnedSet.includes('leftFoot');
            const pinRight =
              Boolean(char.ik.pinned.rightFoot) || pinnedSet.includes('rightFoot');
            const leftFootBone = rt.humanoidRig.getBone('LeftFoot');
            const rightFootBone = rt.humanoidRig.getBone('RightFoot');
            if (leftFootBone) {
              leftFootBone.getWorldPosition(this.hybridPinnedLeftPos);
              extractWorldRotationQuat(leftFootBone, this.hybridPinnedLeftQuat);
            }
            if (rightFootBone) {
              rightFootBone.getWorldPosition(this.hybridPinnedRightPos);
              extractWorldRotationQuat(rightFootBone, this.hybridPinnedRightQuat);
            }

            // Capture drag-start finger / palm rotations if grabbing fingers or palm
            let fingerBaseQuats: HybridSolveOptions['fingerBaseQuats'] = null;
            let oppFingerBaseQuats: HybridSolveOptions['oppFingerBaseQuats'] = null;
            let palmBaseQuats: HybridSolveOptions['palmBaseQuats'] = null;
            if (desc.kind === 'finger' && desc.side && desc.finger) {
              const chain = getFingerChainGeometry(rt, desc.side, desc.finger);
              if (chain) {
                fingerBaseQuats = {
                  b1: chain.b1.quaternion.clone(),
                  b2: chain.b2.quaternion.clone(),
                  b3: chain.b3.quaternion.clone(),
                };
              }
              const oppSide: HandSide = desc.side === 'left' ? 'right' : 'left';
              const oppChain = getFingerChainGeometry(rt, oppSide, desc.finger);
              if (oppChain) {
                oppFingerBaseQuats = {
                  b1: oppChain.b1.quaternion.clone(),
                  b2: oppChain.b2.quaternion.clone(),
                  b3: oppChain.b3.quaternion.clone(),
                };
              }
            } else if (desc.kind === 'palm' && desc.side) {
              const { bones: rayBones } = resolvePalmRayBones(rt.humanoidRig, desc.side);
              palmBaseQuats = {};
              for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
                const rb = rayBones[ray];
                if (rb) palmBaseQuats[ray] = rb.quaternion.clone();
              }
            }

            this.hybridDragSession.begin({
              characterId: char.id,
              runtime: rt,
              slot: desc.grabbedSlot,
              boneName: hit.boneName,
              startTargetWorld: this.hybridTargetScratch,
              anchorWorld: this.hybridAnchorScratch,
              dragPlane,
              grabOffsetWorld: this.hybridGrabOffsetScratch,
            });

            this.activeHybridPress = {
              pointerId: e.pointerId,
              startClientX: e.clientX,
              startClientY: e.clientY,
              characterId: char.id,
              boneName: hit.boneName,
              desc,
              moved: false,
              solveOptions: {
                anatomicalLimits: st.anatomicalLimits,
                mirrorMode: st.mirrorMode,
                pinnedFeet: { left: pinLeft, right: pinRight },
                pinnedFootWorldPos: {
                  left: this.hybridPinnedLeftPos,
                  right: this.hybridPinnedRightPos,
                },
                pinnedFootWorldQuat: {
                  left: this.hybridPinnedLeftQuat,
                  right: this.hybridPinnedRightQuat,
                },
                fingerBaseQuats,
                oppFingerBaseQuats,
                palmBaseQuats,
                limitHitBones: this.hybridLimitHitBones,
              },
              selectionCandidate: {
                kind: 'bone',
                characterId: char.id,
                boneName: hit.boneName,
              },
            };

            this.orbitControls.enabled = false;
            dom.setPointerCapture?.(e.pointerId);
            this.syncHybridIndicator(rt, desc, true);
            this.requestRender();
            e.stopPropagation();
            return;
          }
        }
      }
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();

    const handDrag = this.activeFingerDrag ?? this.activeSpreadDrag;
    if (handDrag && handDrag.pointerId !== e.pointerId) return;

    // Live fingertip IK dragging
    if (this.activeFingerDrag) {
      const fd = this.activeFingerDrag;
      const rt = this.characterRuntimes.get(fd.charId);
      const st = useStudioStore.getState();
      if (rt) {
        if (!fd.moved) {
          const d = Math.hypot(e.clientX - fd.startClientX, e.clientY - fd.startClientY);
          if (d <= 4) return;
          fd.moved = true;
        }
        const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
        _raycaster.setFromCamera(ndc, this.activeCamera);
        const hitPt = new THREE.Vector3();
        if (_raycaster.ray.intersectPlane(fd.dragPlane, hitPt)) {
          const targetPos = hitPt.sub(fd.grabOffset);
          fd.lastTargetPos.copy(targetPos);
          const incremental = useSettingsStore.getState().incrementalHandControls;
          this.activeFingerDragTarget.set(`${fd.charId}:${fd.side}:${fd.finger}`, targetPos.clone());
          if (incremental && fd.baseQuats) {
            solveFingerIKIncremental(rt, fd.side, fd.finger, fd.baseQuats, targetPos);
          } else {
            solveFingerIK(rt, fd.side, fd.finger, targetPos, fd.tipHookRad);
          }
          if (st.mirrorMode) {
            const oppSide: HandSide = fd.side === 'left' ? 'right' : 'left';
            const mPos = targetPos.clone();
            rt.rootGroup.worldToLocal(mPos);
            mPos.x = -mPos.x;
            rt.rootGroup.localToWorld(mPos);
            this.activeFingerDragTarget.set(`${fd.charId}:${oppSide}:${fd.finger}`, mPos);
            if (incremental && fd.oppBaseQuats) {
              solveFingerIKIncremental(rt, oppSide, fd.finger, fd.oppBaseQuats, mPos);
            } else {
              solveFingerIK(rt, oppSide, fd.finger, mPos, fd.tipHookRad);
            }
          }
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
          this.markShadowDirty();
          this.requestRender();
        }
      }
      return;
    }

    // Live IK hand spread diamond dragging (adds incrementally on top of current hand pose!)
    if (this.activeSpreadDrag) {
      const sd = this.activeSpreadDrag;
      const rt = this.characterRuntimes.get(sd.charId);
      const st = useStudioStore.getState();
      if (rt) {
        const dx = e.clientX - sd.startClientX;
        const dy = e.clientY - sd.startClientY;
        if (!sd.moved) {
          if (Math.hypot(dx, dy) <= 4) return;
          sd.moved = true;
          dom.style.cursor = 'grabbing';
        }
        const proj = dx * sd.axisScreenX + dy * sd.axisScreenY;
        const nextSpread = THREE.MathUtils.clamp(sd.startPalmSpread + proj / sd.rangePx, -1, 1);
        const deltaSpread = nextSpread - sd.startPalmSpread;
        sd.palmSpread = nextSpread;
        sd.handState.palmSpread = nextSpread;
        sd.handState.customDriven = true;

        const incremental = useSettingsStore.getState().incrementalHandControls;
        if (incremental) {
          applyIncrementalPalmSpreadDelta(rt, sd.side, sd.baseBoneQuats, deltaSpread);
        } else {
          applyHandPoseToSkeleton(rt, sd.side, sd.handState);
        }
        if (st.mirrorMode) {
          const char = st.characters.find((c) => c.id === sd.charId);
          if (char) {
            const oppSide: HandSide = sd.side === 'left' ? 'right' : 'left';
            if (incremental) {
              applyIncrementalPalmSpreadDelta(rt, oppSide, sd.oppBaseBoneQuats, deltaSpread);
            } else {
              const oppHand: HandPoseState = {
                curl: { ...char.hands[oppSide].curl },
                spread: { ...char.hands[oppSide].spread },
                palmSpread: nextSpread,
                fingerHookAngles: char.hands[oppSide].fingerHookAngles
                  ? { ...char.hands[oppSide].fingerHookAngles }
                  : undefined,
                customDriven: true,
              };
              applyHandPoseToSkeleton(rt, oppSide, oppHand);
            }
          }
        }
        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
        this.markShadowDirty();
        this.requestRender();
      }
      return;
    }

    if (e.pointerType === 'touch' && this.touchPointers.has(e.pointerId)) {
      const tp = this.touchPointers.get(e.pointerId)!;
      tp.curX = e.clientX;
      tp.curY = e.clientY;
      if (Math.hypot(tp.curX - tp.startX, tp.curY - tp.startY) > 14) {
        this.twoFingerTapCandidate = false;
      }
    }

    // Live Autopose direct whole-body drag
    if (this.activeAutoposePress && this.activeAutoposePress.pointerId === e.pointerId) {
      const press = this.activeAutoposePress;
      if (press.longPressFired && press.pinKey) return;
      const dist = Math.hypot(e.clientX - press.startClientX, e.clientY - press.startClientY);
      if (!press.moved) {
        if (dist <= 4) return;
        press.moved = true;
        if (press.longPressTimer !== null) {
          window.clearTimeout(press.longPressTimer);
          press.longPressTimer = null;
        }
        dom.style.cursor = 'grabbing';
      }

      // Coalesce high-frequency pointermove events to one smooth solve per RAF frame
      this.pendingAutoposeMove = {
        clientX: e.clientX,
        clientY: e.clientY,
        shiftKey: e.shiftKey,
      };
      this.requestRender();
      return;
    }

    // Stage 3: Contextual overlay drag (Twist / Pole / Look-At)
    if (this.handleContextualOverlayDragMove(e)) {
      return;
    }

    // Phase 2: Coalesced hybrid direct-mesh drag (queues target; solved once per RAF in stepAndRender)
    if (this.activeHybridPress && this.activeHybridPress.pointerId === e.pointerId) {
      const hp = this.activeHybridPress;
      if (!hp.moved) {
        const dist = Math.hypot(e.clientX - hp.startClientX, e.clientY - hp.startClientY);
        if (dist <= 4) return;
        hp.moved = true;
        useStudioStore.getState().pushHistory(`Pose ${hp.desc.label}`);
        dom.style.cursor = 'grabbing';
      }
      const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
      _raycaster.setFromCamera(ndc, this.activeCamera);
      this.hybridDragSession.setTargetFromRay(_raycaster.ray);
      this.requestRender();
      return;
    }

    // Smooth 60fps gizmo dragging & hover detection
    const gizmoHitOrDrag = this.blenderGizmo.onPointerMove(
      e.clientX,
      e.clientY,
      rect,
      this.activeCamera
    );
    if (this.isDraggingGizmo) {
      return;
    }
    if (gizmoHitOrDrag) {
      dom.style.cursor = this.blenderGizmo.hovered === 'RTRACK' ? 'default' : 'grab';
      return;
    }

    // Skip expensive hover raycasts while orbiting or dragging buttons
    if (e.buttons !== 0 || this.orbitDampingActive) return;

    const now = performance.now();
    if (now - this.lastHoverRaycast < 100) return;
    this.lastHoverRaycast = now;

    const candidates = this.pickInteractiveCandidates(e.clientX, e.clientY, true, true);
    const hit = candidates[0] ?? null;

    const behindCount = candidates.length > 1 ? candidates.length - 1 : 0;
    const nextKey = hit
      ? `${hit.kind}:${hit.characterId}:${hit.side ?? ''}:${hit.finger ?? ''}:${hit.boneName ?? hit.targetKey ?? hit.lightId ?? hit.propId ?? hit.label}|b=${behindCount}`
      : '';
    if (nextKey === this.lastHoveredKey) {
      return;
    }
    this.lastHoveredKey = nextKey;

    for (const rt of this.characterRuntimes.values()) {
      rt.hoveredBoneName = null;
    }

    const st = useStudioStore.getState();
    if (hit) {
      dom.style.cursor =
        hit.kind === 'fingerCurl' || hit.kind === 'handSpread' ? 'grab' : 'pointer';
      const labelWithBehind =
        behindCount > 0 ? `${hit.label} · ${behindCount} behind` : hit.label;
      st.setHoveredLabel(labelWithBehind);
      if (hit.kind === 'bone' && hit.boneName) {
        const rt = this.characterRuntimes.get(hit.characterId);
        if (rt) rt.hoveredBoneName = hit.boneName;
      }
    } else {
      dom.style.cursor = 'default';
      if (st.hoveredLabel !== null) {
        st.setHoveredLabel(null);
      }
    }
    this.lastHoveredObj = hit?.object ?? null;
    this.updateHandleHighlights(this.lastHoveredObj);
    this.syncAllSkinWeightHighlightUniforms();
    this.requestRender();
  };

  private onPointerUp = (e: PointerEvent): void => {
    const dom = this.renderer.domElement;
    const handDrag = this.activeFingerDrag ?? this.activeSpreadDrag;
    if (handDrag && handDrag.pointerId !== e.pointerId) return;

    if (this.blenderGizmo.active) {
      const wasPendingTrackball = this.blenderGizmo.isPendingTrackball;
      this.blenderGizmo.onPointerUp();
      dom.releasePointerCapture?.(e.pointerId);
      if (this.blenderGizmo.consumeTrackballClick() || wasPendingTrackball) {
        this.orbitControls.enabled = true;
        dom.style.cursor = 'default';
        // Fall through to pickInteractiveObject() below so clicking through the sphere selects underneath.
      } else {
        dom.style.cursor =
          this.blenderGizmo.hovered && this.blenderGizmo.hovered !== 'RTRACK' ? 'grab' : 'default';
        return;
      }
    }

    if (this.activeFingerDrag) {
      const fd = this.activeFingerDrag;
      this.activeFingerDrag = null;
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';
      const st = useStudioStore.getState();
      const rt = this.characterRuntimes.get(fd.charId);
      const char = st.characters.find((c) => c.id === fd.charId);
      if (!fd.moved) {
        st.setActiveCharacter(fd.charId);
        st.setSelection({
          kind: 'fingerIK',
          characterId: fd.charId,
          side: fd.side,
          finger: fd.finger,
        });
        this.syncSelectionGizmo();
        this.requestRender();
      } else if (rt && char) {
        st.pushHistory('Finger IK');
        this.finishFingerIKDrag(rt, char, fd.side, fd.finger, fd.lastTargetPos, fd.tipHookRad);
      }
      return;
    }

    if (this.activeSpreadDrag) {
      const sd = this.activeSpreadDrag;
      this.activeSpreadDrag = null;
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';
      const st = useStudioStore.getState();
      const char = st.characters.find((c) => c.id === sd.charId);
      const rt = this.characterRuntimes.get(sd.charId);
      if (!sd.moved) {
        st.setActiveCharacter(sd.charId);
        const handTargetKey = sd.side === 'left' ? 'leftHand' : 'rightHand';
        const handBone = rt?.humanoidRig.getBone(sd.side === 'left' ? 'LeftHand' : 'RightHand');
        if (st.display.showIKHandles && char?.ik.enabled) {
          st.setSelection({ kind: 'ik', characterId: sd.charId, targetKey: handTargetKey });
        } else if (handBone) {
          st.setSelection({ kind: 'bone', characterId: sd.charId, boneName: handBone.name });
        }
        this.syncSelectionGizmo();
        this.syncAllSkinWeightHighlightUniforms();
        this.requestRender();
        return;
      }
      if (char && rt) {
        st.pushHistory('Hand spread');
        const snap = snapshotBoneTransforms(rt);
        const oppSide: HandSide = sd.side === 'left' ? 'right' : 'left';
        const nextHands = {
          ...char.hands,
          [sd.side]: {
            ...sd.handState,
            curl: { ...sd.handState.curl },
            spread: { ...sd.handState.spread },
            palmSpread: sd.palmSpread,
            customDriven: true,
          },
        };
        if (st.mirrorMode) {
          nextHands[oppSide] = {
            ...char.hands[oppSide],
            palmSpread: sd.palmSpread,
            customDriven: true,
          };
        }
        st.updateCharacter(char.id, {
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
          hands: nextHands,
        });
      }
      this.requestRender();
      return;
    }

    if (e.pointerType === 'touch' && this.touchPointers.has(e.pointerId)) {
      const remainingBeforeDelete = this.touchPointers.size;
      const tp = this.touchPointers.get(e.pointerId)!;
      const wasQuickTap = performance.now() - tp.downTime < 340;
      this.touchPointers.delete(e.pointerId);
      if (!wasQuickTap) this.twoFingerTapCandidate = false;
      if (remainingBeforeDelete === 1 && this.twoFingerTapCandidate) {
        this.twoFingerTapCandidate = false;
        if (useSettingsStore.getState().posingMode === 'autopose') {
          this.resetAutoposeDrag();
          return;
        }
      }
    }

    if (this.activeAutoposePress && this.activeAutoposePress.pointerId === e.pointerId) {
      const press = this.activeAutoposePress;
      this.activeAutoposePress = null;
      this.pendingAutoposeMove = null;
      if (press.longPressTimer !== null) {
        window.clearTimeout(press.longPressTimer);
        press.longPressTimer = null;
      }
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';

      const st = useStudioStore.getState();
      const rt = this.characterRuntimes.get(press.characterId);
      if (!press.moved) {
        autoposeController.cancelAndRestoreCurrentDrag();
        if (press.selectionCandidate && !(press.longPressFired && press.pinKey)) {
          if (press.selectionCandidate.kind === 'bone') {
            this.selectBoneWithRepeatTapCycle(
              e.clientX,
              e.clientY,
              press.characterId,
              press.selectionCandidate.boneName,
              e
            );
          } else {
            st.setActiveCharacter(press.characterId);
            st.setSelection(press.selectionCandidate);
            this.syncSelectionGizmo();
            this.syncAllSkinWeightHighlightUniforms();
          }
        }
      } else {
        const endRes = autoposeController.endDrag(st.snapIKOnRelease);
        if (endRes.snapAnimation && rt) {
          const sa = endRes.snapAnimation;
          this.cancelIKSnapAnimationsFor(
            rt.id,
            (a) => a.kind === 'limb' && a.key === sa.targetKey
          );
          this.activeIKSnapAnimations.push({
            kind: 'limb',
            charId: rt.id,
            key: sa.targetKey,
            startPos: sa.fromPos,
            startTime: performance.now(),
            durationMs: IK_SNAP_BACK_DURATION_MS,
            mirrorKey: null,
          });
        }
        if (rt) {
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
        }
        this.syncGizmoPoseFromSelection();
      }
      this.syncAutoposeOverlays();
      this.requestRender();
      return;
    }

    if (this.finishContextualOverlayDrag(e)) {
      return;
    }

    if (this.activeHybridPress && this.activeHybridPress.pointerId === e.pointerId) {
      const hp = this.activeHybridPress;
      this.activeHybridPress = null;
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';

      const st = useStudioStore.getState();
      const rt = this.characterRuntimes.get(hp.characterId);
      const char = st.characters.find((c) => c.id === hp.characterId);

      if (!hp.moved) {
        this.hybridDragSession.cancel();
        if (hp.selectionCandidate.kind === 'bone') {
          this.selectBoneWithRepeatTapCycle(
            e.clientX,
            e.clientY,
            hp.characterId,
            hp.selectionCandidate.boneName,
            e
          );
        } else {
          st.setActiveCharacter(hp.characterId);
          st.setSelection(hp.selectionCandidate);
          this.syncSelectionGizmo();
          this.syncAllSkinWeightHighlightUniforms();
        }
        if (rt) this.syncHybridIndicator(rt, hp.desc, false);
        this.requestRender();
      } else {
        const endRes = this.hybridDragSession.end();
        if (endRes && rt && char) {
          // Single store commit on release (one drag = one undo entry, zero mid-drag re-renders)
          const patch = poseStateToStorePatch(rt, endRes.finalPose);
          const syncedTargets = captureIKTargetsFromSkeleton(rt);
          const nextTargets = { ...char.ik.targets };
          for (const k of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot', 'hips', 'chest', 'head'] as const) {
            if (!char.ik.pinned[k as 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot'] && syncedTargets[k]) {
              nextTargets[k] = syncedTargets[k];
            }
          }
          st.setActiveCharacter(hp.characterId);
          st.setSelection(hp.selectionCandidate);
          if (hp.desc.finger && hp.desc.side) {
            const sides: HandSide[] = st.mirrorMode ? ['left', 'right'] : [hp.desc.side];
            st.markHandsCustomDriven(hp.characterId, sides);
          }
          st.updateCharacter(hp.characterId, {
            ...patch,
            ik: {
              ...char.ik,
              targets: nextTargets,
            },
          });
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
          this.syncSelectionGizmo();
          this.syncHybridIndicator(rt, hp.desc, false);
          this.markShadowDirty();
        }
        this.requestRender();
      }
      return;
    }

    const dist = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    // Only trigger selection if it was a click/tap (not an orbit drag)
    if (dist > 6 || e.button !== 0) return;

    const candidates = this.pickInteractiveCandidates(e.clientX, e.clientY, true, false);
    const st = useStudioStore.getState();

    // Pick frontmost hit on new spot; cycle to objects behind a mesh on repeat click (>260ms) or Ctrl/Cmd+Click
    const nowClick = performance.now();
    const forceCycle = e.ctrlKey || e.metaKey;
    const sameSpot =
      this.lastPickClickPos !== null &&
      Math.hypot(e.clientX - this.lastPickClickPos.x, e.clientY - this.lastPickClickPos.y) <= 5;
    const repeatCycle = sameSpot && nowClick - this.lastPickClickTime > 260;

    let hit = candidates[0] ?? null;
    if (
      candidates.length > 1 &&
      (forceCycle || (repeatCycle && hit?.kind !== 'bone')) &&
      st.selection
    ) {
      const selIdx = candidates.findIndex((c) => this.doesPickCandidateMatchSelection(c, st.selection));
      if (selIdx >= 0) {
        hit = candidates[(selIdx + 1) % candidates.length];
      } else if (forceCycle) {
        hit = candidates[1];
      }
    }

    if (hit) {
      if (hit.kind === 'ik') {
        st.setActiveCharacter(hit.characterId);
        st.setSelection({ kind: 'ik', characterId: hit.characterId, targetKey: hit.targetKey! });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      } else if (hit.kind === 'fingerCurl' && hit.side && hit.finger) {
        st.setActiveCharacter(hit.characterId);
        st.setSelection({
          kind: 'fingerIK',
          characterId: hit.characterId,
          side: hit.side,
          finger: hit.finger,
        });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      } else if (hit.kind === 'palm' && hit.side) {
        st.setActiveCharacter(hit.characterId);
        st.setSelection({ kind: 'palm', characterId: hit.characterId, side: hit.side });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      } else if (hit.kind === 'characterRoot') {
        st.setActiveCharacter(hit.characterId);
        st.setSelection({ kind: 'characterRoot', characterId: hit.characterId });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      } else if (hit.kind === 'bone') {
        const rt = this.characterRuntimes.get(hit.characterId);
        let finalBoneName = hit.boneName!;
        if (rt && (e.shiftKey || e.altKey)) {
          const pickedBone = rt.bonesByName.get(finalBoneName);
          const currentBone =
            st.selection?.kind === 'bone' && st.selection.characterId === hit.characterId
              ? (rt.bonesByName.get(st.selection.boneName) ?? null)
              : null;
          if (pickedBone) {
            const resolved = resolveModifierBoneSelection(
              pickedBone,
              rt.humanoidRig,
              { shiftKey: e.shiftKey, altKey: e.altKey },
              currentBone
            );
            finalBoneName = resolved.bone.name;
          }
          st.setActiveCharacter(hit.characterId);
          st.setSelection({ kind: 'bone', characterId: hit.characterId, boneName: finalBoneName });
          this.lastPickClickPos = { x: e.clientX, y: e.clientY };
          this.lastPickClickTime = nowClick;
        } else {
          this.selectBoneWithRepeatTapCycle(e.clientX, e.clientY, hit.characterId, finalBoneName, e);
        }
      } else if (hit.kind === 'light') {
        st.setSelection({ kind: 'light', lightId: hit.lightId! });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      } else if (hit.kind === 'prop' && hit.propId) {
        st.setSelection({ kind: 'prop', propId: hit.propId });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      } else if (hit.kind === 'renderCamera') {
        st.setSelection({ kind: 'renderCamera' });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      } else if (hit.kind === 'referencePlane') {
        st.setSelection({ kind: 'referencePlane' });
        this.lastPickClickPos = { x: e.clientX, y: e.clientY };
        this.lastPickClickTime = nowClick;
      }
    } else {
      st.setSelection(null);
      this.lastPickClickPos = { x: e.clientX, y: e.clientY };
      this.lastPickClickTime = nowClick;
    }
    this.syncSelectionGizmo();
    this.syncRenderCameraHelper();
    this.syncReferencePlaneFromStore();
    this.updateLightHelperSelection();
    this.syncAllSkinWeightHighlightUniforms();
    this.requestRender();
  };

  private restoreBoneQuats(charId: string, quats: Map<string, THREE.Quaternion>): void {
    const rt = this.characterRuntimes.get(charId);
    if (!rt) return;
    for (const [name, q] of quats) rt.bonesByName.get(name)?.quaternion.copy(q);
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.markShadowDirty();
    this.requestRender();
  }

  private onPointerCancel = (e: PointerEvent): void => {
    const dom = this.renderer.domElement;
    const handDrag = this.activeFingerDrag ?? this.activeSpreadDrag;
    if (handDrag && handDrag.pointerId !== e.pointerId) return;
    if (this.blenderGizmo.active) {
      this.blenderGizmo.onPointerUp();
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
    }
    if (this.activeFingerDrag) {
      this.activeFingerDragTarget.delete(
        `${this.activeFingerDrag.charId}:${this.activeFingerDrag.side}:${this.activeFingerDrag.finger}`
      );
      const fd = this.activeFingerDrag;
      const oppSide: HandSide = fd.side === 'left' ? 'right' : 'left';
      this.activeFingerDragTarget.delete(`${fd.charId}:${oppSide}:${fd.finger}`);
      this.restoreBoneQuats(fd.charId, fd.restoreQuats);
      this.activeFingerDrag = null;
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';
    }
    if (this.activeSpreadDrag) {
      const sd = this.activeSpreadDrag;
      this.restoreBoneQuats(sd.charId, new Map([...sd.baseBoneQuats, ...sd.oppBaseBoneQuats]));
      this.activeSpreadDrag = null;
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';
    }
    if (e.pointerType === 'touch') {
      this.touchPointers.delete(e.pointerId);
      this.twoFingerTapCandidate = false;
    }
    if (this.activeAutoposePress && this.activeAutoposePress.pointerId === e.pointerId) {
      if (this.activeAutoposePress.longPressTimer !== null) {
        window.clearTimeout(this.activeAutoposePress.longPressTimer);
      }
      this.activeAutoposePress = null;
      this.pendingAutoposeMove = null;
      autoposeController.cancelAndRestoreCurrentDrag();
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      this.syncAutoposeOverlays();
      this.requestRender();
    }
    if (this.activeContextualDrag && this.activeContextualDrag.pointerId === e.pointerId) {
      this.activeContextualDrag = null;
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';
      this.syncContextualOverlays();
      this.requestRender();
    }
    if (this.activeHybridPress && this.activeHybridPress.pointerId === e.pointerId) {
      this.activeHybridPress = null;
      this.hybridDragSession.cancel();
      this.orbitControls.enabled = true;
      dom.releasePointerCapture?.(e.pointerId);
      dom.style.cursor = 'default';
      this.syncHybridIndicatorFromSelection();
      this.requestRender();
    }
  };

  private onDoubleClick = (e: MouseEvent): void => {
    if (
      this.blenderGizmo.active ||
      (this.blenderGizmo.hovered && this.blenderGizmo.hovered !== 'RTRACK')
    )
      return;
    const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);

    const st = useStudioStore.getState();
    let focusPos: THREE.Vector3 | null = null;
    let focusDist = 1.45;

    // 1. Check interactive controllers first (already lock-filtered)
    const hit = this.pickInteractiveObject(e.clientX, e.clientY, false, false);
    if (hit) {
      focusPos = new THREE.Vector3();
      hit.object.getWorldPosition(focusPos);
      if (hit.kind === 'fingerCurl' || hit.kind === 'handSpread' || hit.kind === 'palm') {
        focusDist = 0.48;
      } else if (hit.kind === 'bone' && hit.boneName) {
        if (/thumb|index|middle|ring|pinky/i.test(hit.boneName)) focusDist = 0.48;
        else if (/hand|head|foot|neck|toe|wrist/i.test(hit.boneName)) focusDist = 0.92;
        else focusDist = 1.35;
      } else if (hit.kind === 'ik' && hit.targetKey) {
        if (hit.targetKey === 'hips' || hit.targetKey === 'chest') focusDist = 1.6;
        else focusDist = 0.95;
      } else if (hit.kind === 'light' || hit.kind === 'renderCamera') {
        focusDist = 1.85;
      } else if (hit.kind === 'prop' && hit.propId) {
        const b = this.getPropWorldBounds(hit.propId);
        if (b && !b.isEmpty()) {
          b.getCenter(focusPos);
          const sz = b.getSize(new THREE.Vector3());
          focusDist = Math.max(0.55, Math.min(4.2, Math.max(sz.x, sz.y, sz.z) * 2.4));
        } else {
          focusDist = 1.4;
        }
      } else if (hit.kind === 'characterRoot') {
        focusPos.y += 0.9;
        focusDist = 2.4;
      }
    }

    // 2. Otherwise raycast unlocked character mesh surfaces directly for exact surface point focusing
    if (!focusPos) {
      const meshes: THREE.Mesh[] = [];
      for (const rt of this.characterRuntimes.values()) {
        if (!rt.rootGroup.visible || isCharacterLocked(rt.id, st.characters)) continue;
        if (rt.boundsDirty) {
          rt.meshes.forEach((m) => {
            const sm = m as THREE.SkinnedMesh;
            if (sm.isSkinnedMesh) {
              sm.skeleton?.update();
              sm.computeBoundingBox();
              sm.computeBoundingSphere();
            }
          });
          rt.boundsDirty = false;
        }
        meshes.push(...rt.meshes);
      }
      if (meshes.length > 0) {
        const meshHits = _raycaster.intersectObjects(meshes, false);
        if (meshHits.length > 0) {
          focusPos = meshHits[0].point.clone();
          focusDist = 1.35;
        }
      }
    }

    if (!focusPos) return;

    const dir = this.activeCamera.position.clone().sub(this.orbitControls.target);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0.25, 1);
    dir.normalize();
    const nextCamPos = focusPos.clone().addScaledVector(dir, focusDist);
    this.animateCameraTo(nextCamPos, focusPos, st.camera.fov, st.camera.roll);
  };

  private pickFingerCurlHandle(
    clientX: number,
    clientY: number
  ): {
    characterId: string;
    side: HandSide;
    finger: FingerName;
    label: string;
    object: THREE.Object3D;
  } | null {
    const st = useStudioStore.getState();
    const showRig = useSettingsStore.getState().showRigOverlay;
    if (!st.display.showIKHandles && !showRig) return null;
    const ndc = this.getUnwarpedNDC(clientX, clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);
    const targets: THREE.Object3D[] = [];
    for (const rt of this.characterRuntimes.values()) {
      if (!rt.rootGroup.visible || !rt.humanoidRig.hasFingers) continue;
      if (isCharacterLocked(rt.id, st.characters)) continue;
      const char = st.characters.find((c) => c.id === rt.id);
      if (!char?.ik.enabled) continue;
      for (const m of rt.fingerCurlMeshes.values()) {
        const hitMesh = m.userData.hitMesh as THREE.Mesh | undefined;
        if (m.visible && hitMesh) targets.push(hitMesh);
      }
    }
    if (targets.length === 0) return null;
    const hits = _raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    const obj = hits[0].object;
    return {
      characterId: obj.userData.characterId,
      side: obj.userData.side,
      finger: obj.userData.finger,
      label: obj.userData.label,
      object: obj.userData.visualMesh ?? obj,
    };
  }

  private pickHandSpreadHandle(
    clientX: number,
    clientY: number
  ): {
    characterId: string;
    side: HandSide;
    label: string;
    object: THREE.Object3D;
  } | null {
    const st = useStudioStore.getState();
    const showRig = useSettingsStore.getState().showRigOverlay;
    if (!st.display.showIKHandles && !showRig) return null;
    const ndc = this.getUnwarpedNDC(clientX, clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);
    const targets: THREE.Object3D[] = [];
    for (const rt of this.characterRuntimes.values()) {
      if (!rt.rootGroup.visible || !rt.humanoidRig.hasFingers) continue;
      if (isCharacterLocked(rt.id, st.characters)) continue;
      const char = st.characters.find((c) => c.id === rt.id);
      if (!char?.ik.enabled) continue;
      for (const group of rt.handSpreadMeshes.values()) {
        const hitMesh = group.userData.hitMesh as THREE.Mesh | undefined;
        if (group.visible && hitMesh) targets.push(hitMesh);
      }
    }
    if (targets.length === 0) return null;
    const hits = _raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    const obj = hits[0].object;
    return {
      characterId: obj.userData.characterId,
      side: obj.userData.side,
      label: obj.userData.label,
      object: obj.userData.visualGroup ?? obj,
    };
  }

  private getPickCandidateIdentity(c: {
    kind: string;
    characterId: string;
    side?: HandSide;
    finger?: FingerName;
    boneName?: string;
    targetKey?: IKTargetKey;
    lightId?: string;
    propId?: string;
  }): string {
    if (c.kind === 'ik') return `ik:${c.characterId}:${c.targetKey ?? ''}`;
    if (c.kind === 'fingerCurl') return `finger:${c.characterId}:${c.side ?? ''}:${c.finger ?? ''}`;
    if (c.kind === 'handSpread') return `spread:${c.characterId}:${c.side ?? ''}`;
    if (c.kind === 'palm') return `palm:${c.characterId}:${c.side ?? ''}`;
    if (c.kind === 'bone') return `bone:${c.characterId}:${c.boneName ?? ''}`;
    if (c.kind === 'characterRoot') return `root:${c.characterId}`;
    if (c.kind === 'light') return `light:${c.lightId ?? ''}`;
    if (c.kind === 'prop') return `prop:${c.propId ?? ''}`;
    if (c.kind === 'renderCamera') return 'renderCamera';
    if (c.kind === 'referencePlane') return 'referencePlane';
    return `${c.kind}:${c.characterId}`;
  }

  private doesPickCandidateMatchSelection(
    c: {
      kind: string;
      characterId: string;
      side?: HandSide;
      finger?: FingerName;
      boneName?: string;
      targetKey?: IKTargetKey;
      lightId?: string;
      propId?: string;
    },
    sel: ReturnType<typeof useStudioStore.getState>['selection']
  ): boolean {
    if (!sel) return false;
    if (sel.kind === 'ik' && c.kind === 'ik') {
      return sel.characterId === c.characterId && sel.targetKey === c.targetKey;
    }
    if (sel.kind === 'fingerIK' && c.kind === 'fingerCurl') {
      return sel.characterId === c.characterId && sel.side === c.side && sel.finger === c.finger;
    }
    if (sel.kind === 'palm' && c.kind === 'palm') {
      return sel.characterId === c.characterId && sel.side === c.side;
    }
    if (sel.kind === 'bone' && c.kind === 'bone') {
      return sel.characterId === c.characterId && sel.boneName === c.boneName;
    }
    if (sel.kind === 'characterRoot' && c.kind === 'characterRoot') {
      return sel.characterId === c.characterId;
    }
    if (sel.kind === 'light' && c.kind === 'light') {
      return sel.lightId === c.lightId;
    }
    if (sel.kind === 'prop' && c.kind === 'prop') {
      return sel.propId === c.propId;
    }
    if (sel.kind === 'renderCamera' && c.kind === 'renderCamera') return true;
    if (sel.kind === 'referencePlane' && c.kind === 'referencePlane') return true;
    return false;
  }

  private pickInteractiveCandidates(
    clientX: number,
    clientY: number,
    includeMesh = false,
    isHover = false
  ): Array<{
    kind:
      | 'ik'
      | 'bone'
      | 'light'
      | 'prop'
      | 'characterRoot'
      | 'fingerCurl'
      | 'handSpread'
      | 'palm'
      | 'renderCamera'
      | 'referencePlane';
    characterId: string;
    side?: HandSide;
    finger?: FingerName;
    boneName?: string;
    targetKey?: IKTargetKey;
    lightId?: string;
    propId?: string;
    label: string;
    object: THREE.Object3D;
  }> {
    const ndc = this.getUnwarpedNDC(clientX, clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);

    const st = useStudioStore.getState();
    type PickCandidate = {
      kind:
        | 'ik'
        | 'bone'
        | 'light'
        | 'prop'
        | 'characterRoot'
        | 'fingerCurl'
        | 'handSpread'
        | 'palm'
        | 'renderCamera'
        | 'referencePlane';
      characterId: string;
      side?: HandSide;
      finger?: FingerName;
      boneName?: string;
      targetKey?: IKTargetKey;
      lightId?: string;
      propId?: string;
      label: string;
      object: THREE.Object3D;
    };

    const ordered: PickCandidate[] = [];
    const seenIds = new Set<string>();
    const pushUnique = (item: PickCandidate) => {
      const id = this.getPickCandidateIdentity(item);
      if (seenIds.has(id)) return;
      seenIds.add(id);
      ordered.push(item);
    };

    const showRig = useSettingsStore.getState().showRigOverlay;
    // 1. Overlay IK handles (render X-Ray on top of meshes)
    if (st.display.showIKHandles || showRig) {
      const ikTargets: THREE.Object3D[] = [];
      for (const rt of this.characterRuntimes.values()) {
        if (!rt.rootGroup.visible || isCharacterLocked(rt.id, st.characters)) continue;
        const char = st.characters.find((c) => c.id === rt.id);
        if (!char?.ik.enabled) continue;
        for (const [key, m] of rt.ikHandleMeshes) {
          if (!m.visible) continue;
          const hitMesh = m.userData.hitMesh as THREE.Mesh | undefined;
          ikTargets.push(hitMesh ?? m);
          if (key === 'leftFoot' || key === 'rightFoot') {
            const toeBox = rt.footToeBoxes.get(key);
            const toeHit = toeBox?.userData.hitMesh as THREE.Mesh | undefined;
            if (toeBox?.visible && toeHit) {
              ikTargets.push(toeHit);
            }
          }
        }
      }
      if (ikTargets.length > 0) {
        const ikHits = _raycaster.intersectObjects(ikTargets, false);
        for (const h of ikHits) {
          const hitObj = h.object;
          const visual = (hitObj.userData.visualMesh as THREE.Object3D | undefined) ?? hitObj;
          pushUnique({
            kind: 'ik',
            characterId: hitObj.userData.characterId,
            targetKey: hitObj.userData.targetKey,
            label: (hitObj.userData.label as string) || `IK: ${hitObj.userData.targetKey}`,
            object: visual,
          });
        }
      }
    }

    // 2. Fingertip IK & Hand Spread handles (overlay only)
    if (st.display.showIKHandles || showRig) {
      const fingerTargets: THREE.Object3D[] = [];
      for (const rt of this.characterRuntimes.values()) {
        if (!rt.rootGroup.visible || !rt.humanoidRig.hasFingers) continue;
        if (isCharacterLocked(rt.id, st.characters)) continue;
        const char = st.characters.find((c) => c.id === rt.id);
        if (!char?.ik.enabled) continue;
        for (const m of rt.fingerCurlMeshes.values()) {
          const hitMesh = m.userData.hitMesh as THREE.Mesh | undefined;
          if (m.visible && hitMesh) fingerTargets.push(hitMesh);
        }
      }
      if (fingerTargets.length > 0) {
        const fingerHits = _raycaster.intersectObjects(fingerTargets, false);
        for (const h of fingerHits) {
          const obj = h.object;
          pushUnique({
            kind: 'fingerCurl',
            characterId: obj.userData.characterId,
            side: obj.userData.side,
            finger: obj.userData.finger,
            label: obj.userData.label,
            object: obj.userData.visualMesh ?? obj,
          });
        }
      }

      const spreadTargets: THREE.Object3D[] = [];
      for (const rt of this.characterRuntimes.values()) {
        if (!rt.rootGroup.visible || !rt.humanoidRig.hasFingers) continue;
        if (isCharacterLocked(rt.id, st.characters)) continue;
        const char = st.characters.find((c) => c.id === rt.id);
        if (!char?.ik.enabled) continue;
        for (const g of rt.handSpreadMeshes.values()) {
          const hitMesh = g.userData.hitMesh as THREE.Mesh | undefined;
          if (g.visible && hitMesh) spreadTargets.push(hitMesh);
        }
      }
      if (spreadTargets.length > 0) {
        const spreadHits = _raycaster.intersectObjects(spreadTargets, false);
        for (const h of spreadHits) {
          const obj = h.object;
          pushUnique({
            kind: 'handSpread',
            characterId: obj.userData.characterId,
            side: obj.userData.side,
            label: obj.userData.label,
            object: obj.userData.visualGroup ?? obj,
          });
        }
      }
    }

    // 5. Light helpers
    if (st.display.showLightHelpers) {
      const lightTargets: THREE.Object3D[] = [];
      for (const lr of this.lightRuntimes.values()) {
        if (!lr.light.visible) continue;
        const ld = st.lights.find((l) => l.id === lr.id);
        if (ld && isLightLocked(ld)) continue;
        lightTargets.push(lr.gizmoProxy);
      }
      if (lightTargets.length > 0) {
        const lightHits = _raycaster.intersectObjects(lightTargets, false);
        for (const h of lightHits) {
          const obj = h.object;
          pushUnique({
            kind: 'light',
            characterId: '',
            lightId: obj.userData.lightId,
            label: `Light: ${obj.userData.lightName}`,
            object: obj,
          });
        }
      }
    }

    // 5b. Render Camera helper
    if (
      st.display.showCameras &&
      !st.camera.useRenderCamera &&
      this.renderCameraHelperGroup.visible &&
      !isRenderCameraLocked(st.camera)
    ) {
      const camHits = _raycaster.intersectObject(this.renderCameraProxy, false);
      if (camHits.length > 0) {
        pushUnique({
          kind: 'renderCamera',
          characterId: '',
          label: 'Render Camera',
          object: this.renderCameraProxy,
        });
      }
    }

    // 6. Depth-tested 3D scene geometry (Joint dots, Root ring, Character Meshes, Scene Props, Reference Plane)
    // Sorted strictly by camera-to-hit distance so feet/hands always win over floor rings or behind-mesh handles
    // AND can be cleanly cycled through via repeat click or Ctrl/Cmd+Click!
    const sceneHits: Array<{ distance: number; candidate: PickCandidate }> = [];

    // 6a. Joint handles (when FK Joints toggle is active — sorted against mesh depth so palm/wrist/foot stay natural)
    if (st.display.showJointHandles) {
      const jointTargets: THREE.Object3D[] = [];
      for (const rt of this.characterRuntimes.values()) {
        if (!rt.rootGroup.visible || isCharacterLocked(rt.id, st.characters)) continue;
        for (const m of rt.jointHandleMeshes.values()) {
          if (m.visible) jointTargets.push(m);
        }
      }
      if (jointTargets.length > 0) {
        const jointHits = _raycaster.intersectObjects(jointTargets, false);
        for (const h of jointHits) {
          const obj = h.object;
          const bias = obj.userData.isFinger ? 0.004 : 0.022;
          sceneHits.push({
            distance: Math.max(0, h.distance - bias),
            candidate: {
              kind: 'bone',
              characterId: obj.userData.characterId,
              boneName: obj.userData.boneName,
              label: obj.userData.boneName,
              object: obj,
            },
          });
        }
      }
    }

    // 6b. Root Controller ground rings (slight +0.03 depth bias so feet standing inside the ring win cleanly)
    const rootTargets: THREE.Object3D[] = [];
    for (const rt of this.characterRuntimes.values()) {
      if (
        !rt.rootGroup.visible ||
        !rt.rootHandleGroup.visible ||
        isCharacterLocked(rt.id, st.characters)
      )
        continue;
      rootTargets.push(rt.rootHandleMesh);
    }
    if (rootTargets.length > 0) {
      const rootHits = _raycaster.intersectObjects(rootTargets, false);
      for (const h of rootHits) {
        const obj = h.object;
        sceneHits.push({
          distance: h.distance + 0.03,
          candidate: {
            kind: 'characterRoot',
            characterId: obj.userData.characterId,
            label: 'Root (Move / Rotate Character)',
            object: obj,
          },
        });
      }
    }

    if (
      st.referenceImage.dataUrl &&
      st.referenceImage.visible &&
      st.referenceImage.mode === 'plane' &&
      !st.referenceImage.locked &&
      this.referencePlaneGroup.visible
    ) {
      const refHits = _raycaster.intersectObject(this.referencePlaneMesh, false);
      if (refHits.length > 0) {
        sceneHits.push({
          distance: refHits[0].distance,
          candidate: {
            kind: 'referencePlane',
            characterId: '',
            label: 'Reference Plane',
            object: this.referencePlaneMesh,
          },
        });
      }
    }

    const propTargets: THREE.Object3D[] = [];
    for (const pr of this.propRuntimes.values()) {
      if (!pr.rootGroup.visible) continue;
      const propData = st.props.find((p) => p.id === pr.id);
      if (propData && isPropLocked(propData, st.characters)) continue;
      for (const m of pr.meshes) {
        if (m.visible) propTargets.push(m);
      }
    }
    if (propTargets.length > 0) {
      const propHits = _raycaster.intersectObjects(propTargets, false);
      const seenProps = new Set<string>();
      for (const h of propHits) {
        const hitObj = h.object;
        const propId = hitObj.userData.propId as string | undefined;
        if (!propId || seenProps.has(propId)) continue;
        seenProps.add(propId);
        const propData = st.props.find((p) => p.id === propId);
        sceneHits.push({
          distance: h.distance,
          candidate: {
            kind: 'prop',
            characterId: propData?.attachment?.characterId ?? '',
            propId,
            label: propData ? `Object: ${propData.name}` : 'Object',
            object: hitObj,
          },
        });
      }
    }

    if (includeMesh) {
      const meshTargets: THREE.Mesh[] = [];
      for (const rt of this.characterRuntimes.values()) {
        if (!rt.rootGroup.visible || isCharacterLocked(rt.id, st.characters)) continue;
        if (rt.boundsDirty) {
          rt.meshes.forEach((m) => {
            const sm = m as THREE.SkinnedMesh;
            if (sm.isSkinnedMesh) {
              sm.skeleton?.update();
              sm.computeBoundingBox();
              sm.computeBoundingSphere();
            }
          });
          rt.boundsDirty = false;
        }
        void isHover;
        meshTargets.push(...rt.meshes);
      }
      if (meshTargets.length > 0) {
        const skinPicks = pickAllBonesBySkinWeights(
          _raycaster,
          meshTargets,
          (charId) => this.characterRuntimes.get(charId)?.humanoidRig,
          { skipBoundsRefresh: true }
        );
        for (const pick of skinPicks) {
          const rt = this.characterRuntimes.get(pick.characterId);
          const handle = rt?.jointHandleMeshes.get(pick.bone.name) ?? pick.bone;
          const slotSuffix = pick.slot && pick.slot !== pick.bone.name ? ` (${pick.slot})` : '';
          sceneHits.push({
            distance: pick.distance,
            candidate: {
              kind: 'bone',
              characterId: pick.characterId,
              boneName: pick.bone.name,
              label: `${pick.bone.name}${slotSuffix}`,
              object: handle,
            },
          });
        }
      }
    }

    sceneHits.sort((a, b) => a.distance - b.distance);
    for (const item of sceneHits) {
      pushUnique(item.candidate);
    }

    return ordered;
  }

  private pickInteractiveObject(
    clientX: number,
    clientY: number,
    includeMesh = false,
    isHover = false
  ) {
    return this.pickInteractiveCandidates(clientX, clientY, includeMesh, isHover)[0] ?? null;
  }

  public addCharacterRuntime(
    id: string,
    characterRoot: THREE.Group,
    bones: THREE.Bone[],
    slotToBoneName: Record<string, string>,
    baseDebugInfo?: Omit<RigDebugInfo, 'hipsWorldPos'>
  ): CharacterRuntime {
    const rootGroup = new THREE.Group();
    rootGroup.name = `Character_${id}`;
    rootGroup.add(characterRoot);
    this.scene.add(rootGroup);

    // Ensure all nodes in characterRoot keep matrixAutoUpdate enabled for live skinning
    rootGroup.matrixAutoUpdate = true;
    rootGroup.matrixWorldAutoUpdate = true;
    characterRoot.traverse((obj) => {
      obj.matrixAutoUpdate = true;
      obj.matrixWorldAutoUpdate = true;
    });
    // Ensure transforms are updated before capturing rest pose & precomputed lengths
    rootGroup.updateMatrixWorld(true);

    // Build bonesByName keeping the first (skeleton-prioritized) bone instance per name
    const bonesByName = new Map<string, THREE.Bone>();
    for (const bone of bones) {
      if (!bonesByName.has(bone.name)) {
        bonesByName.set(bone.name, bone);
      }
    }

    const humanoidRig = buildHumanoidRig(characterRoot, bones, slotToBoneName);

    const slotBones = new Map<string, THREE.Bone>();
    for (const [slot, bone] of Object.entries(humanoidRig.slots)) {
      slotBones.set(slot, bone);
    }

    const restPose: CharacterRuntime['restPose'] = new Map();
    for (const [name, rest] of humanoidRig.restPose) {
      restPose.set(name, {
        quaternion: rest.localQuaternion.clone(),
        position: rest.localPosition.clone(),
        scale: rest.localScale.clone(),
        worldPosition: rest.worldPosition.clone(),
        worldQuaternion: rest.worldQuaternion.clone(),
      });
    }

    const originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const meshes: THREE.Mesh[] = [];
    const skinWeightHighlightBindings: CharacterRuntime['skinWeightHighlightBindings'] = [];
    let skinnedMeshCount = 0;
    const uniqueSkeletons = new Set<THREE.Skeleton>();

    characterRoot.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        const sm = obj as THREE.SkinnedMesh;
        skinnedMeshCount++;
        if (sm.skeleton) uniqueSkeletons.add(sm.skeleton);
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.userData.characterId = id;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        meshes.push(mesh);

        if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
          const sm = mesh as THREE.SkinnedMesh;
          const settings = useSettingsStore.getState();
          const selectColor = new THREE.Color(settings.selectionHighlightColor);
          const hoverColor = selectColor.clone().lerp(new THREE.Color('#ffffff'), 0.38);
          const uniforms = {
            uHoverBoneIndex: { value: -1 },
            uHoverStrength: { value: 0 },
            uSelectBoneIndex: { value: -1 },
            uSelectStrength: { value: 0 },
            uHoverColor: { value: hoverColor },
            uSelectColor: { value: selectColor },
          };
          if (Array.isArray(mesh.material)) {
            const patchedArr = mesh.material.map((m) =>
              patchMaterialForSkinWeightHighlight(m, uniforms)
            );
            mesh.material = patchedArr;
            originalMaterials.set(mesh, patchedArr);
          } else {
            const patched = patchMaterialForSkinWeightHighlight(mesh.material, uniforms);
            mesh.material = patched;
            originalMaterials.set(mesh, patched);
          }
          skinWeightHighlightBindings.push({ mesh: sm, uniforms });
        } else {
          originalMaterials.set(mesh, mesh.material);
        }
      }
    });

    const hipsBone = humanoidRig.getBone('Hips');
    const hipsPos = new THREE.Vector3();
    if (hipsBone) hipsBone.getWorldPosition(hipsPos);

    // Measure ground clearance of ankle/toe bones at rest pose for Floor Contact clamping
    // NOTE: the clearance must equal the REAL rest height of each joint. Clamping toes to a positive minimum
    // (they sit at ~0.0003 on Mixamo rigs) would push every pinned foot up by ~1cm the moment IK starts.
    const ankleY = (slot: string, fallback: number) => {
      const b = humanoidRig.getBone(slot);
      if (!b) return fallback;
      b.getWorldPosition(_vec3);
      return Math.max(0, _vec3.y);
    };
    const restFootClearance = {
      leftAnkleY: ankleY('LeftFoot', 0.06),
      leftToeY: ankleY('LeftToeBase', 0.02),
      rightAnkleY: ankleY('RightFoot', 0.06),
      rightToeY: ankleY('RightToeBase', 0.02),
    };

    const debugInfo: RigDebugInfo = {
      sourceFileName: baseDebugInfo?.sourceFileName ?? 'Unknown',
      loaderUsed: baseDebugInfo?.loaderUsed ?? 'Procedural',
      skinnedMeshCount: baseDebugInfo?.skinnedMeshCount ?? skinnedMeshCount,
      skeletonCount: baseDebugInfo?.skeletonCount ?? uniqueSkeletons.size,
      armatureScale: baseDebugInfo?.armatureScale ?? [1, 1, 1],
      characterRootScale: baseDebugInfo?.characterRootScale ?? characterRoot.scale.x,
      rawModelHeight: baseDebugInfo?.rawModelHeight ?? 1.75,
      hipsWorldPos: [hipsPos.x, hipsPos.y, hipsPos.z],
      animationClipsFound: baseDebugInfo?.animationClipsFound ?? [],
    };

    const skeletonHelper = new THREE.SkeletonHelper(characterRoot);
    // Hide metacarpal palm fan lines (Hand -> Finger1) to keep hand view clean & uncluttered
    const helperBones = skeletonHelper.bones;
    const origUpdateMW = skeletonHelper.updateMatrixWorld.bind(skeletonHelper);
    const palmFanVertexIndices: number[] = [];
    let segIdx = 0;
    for (let i = 0; i < helperBones.length; i++) {
      const b = helperBones[i];
      if (b.parent && (b.parent as THREE.Bone).isBone) {
        const parentSlot = humanoidRig.boneToSlot.get(b.parent.name);
        const childSlot = humanoidRig.boneToSlot.get(b.name) ?? b.name;
        const isPalmFan =
          (parentSlot === 'LeftHand' || parentSlot === 'RightHand') &&
          /Thumb1|Index1|Middle1|Ring1|Pinky1|metacarpal|palm/i.test(childSlot);
        if (isPalmFan) {
          palmFanVertexIndices.push(segIdx * 2);
        }
        segIdx++;
      }
    }
    if (palmFanVertexIndices.length > 0) {
      skeletonHelper.updateMatrixWorld = (force?: boolean) => {
        origUpdateMW(force);
        const posAttr = skeletonHelper.geometry.getAttribute('position') as THREE.BufferAttribute;
        if (posAttr) {
          for (const vi of palmFanVertexIndices) {
            posAttr.setXYZ(vi, 0, 0, 0);
            posAttr.setXYZ(vi + 1, 0, 0, 0);
          }
          posAttr.needsUpdate = true;
        }
      };
    }
    skeletonHelper.visible = useStudioStore.getState().display.showBones;
    this.editorGroup.add(skeletonHelper);

    const jointHandlesGroup = new THREE.Group();
    const jointHandleMeshes = new Map<string, THREE.Mesh>();
    for (const [boneName, bone] of bonesByName) {
      const isFinger = /thumb|index|middle|ring|pinky/i.test(bone.name);
      const slot = humanoidRig.boneToSlot.get(boneName) ?? boneName;
      const side = this.getBoneSideFromName(slot);
      const mats = this.getDefaultJointMaterials(side, isFinger);

      // Invisible forgiving hit sphere preserves raycasting without obscuring skin
      const handle = new THREE.Mesh(
        isFinger ? this.fingerJointHitGeo : this.jointHitGeo,
        this.matOverlayHit
      );
      handle.renderOrder = 950;

      const orb = new THREE.Mesh(
        isFinger ? this.fingerJointOrbGeo : this.jointOrbGeo,
        mats.orb
      );
      orb.renderOrder = 950;
      orb.raycast = () => {};
      handle.add(orb);

      const pip = new THREE.Mesh(
        isFinger ? this.fingerJointPipGeo : this.jointPipGeo,
        mats.pip
      );
      pip.renderOrder = 951;
      pip.raycast = () => {};
      handle.add(pip);

      handle.userData = { characterId: id, boneName, side, isFinger, orb, pip };
      jointHandlesGroup.add(handle);
      jointHandleMeshes.set(boneName, handle);
    }
    this.editorGroup.add(jointHandlesGroup);

    // Modern DCC Root ground compass (segmented studio ring + diagonal chamfer ticks + sleek forward chevron)
    const rootHandleGroup = new THREE.Group();
    rootHandleGroup.name = `RootHandle_${id}`;
    const rootOuterRing = new THREE.LineLoop(
      this.rootCompassShapes.outerRingGeo,
      this.matRootLineDefault
    );
    rootOuterRing.position.y = 0.008;
    rootOuterRing.renderOrder = 946;
    rootOuterRing.raycast = () => {};
    rootHandleGroup.add(rootOuterRing);

    const rootInnerRing = new THREE.LineLoop(
      this.rootCompassShapes.innerRingGeo,
      this.matRootLineSubDefault
    );
    rootInnerRing.position.y = 0.008;
    rootInnerRing.renderOrder = 945;
    rootInnerRing.raycast = () => {};
    rootHandleGroup.add(rootInnerRing);

    const rootTicks = new THREE.LineSegments(
      this.rootCompassShapes.ticksGeo,
      this.matRootLineSubDefault
    );
    rootTicks.position.y = 0.008;
    rootTicks.renderOrder = 946;
    rootTicks.raycast = () => {};
    rootHandleGroup.add(rootTicks);

    const rootChevronFill = new THREE.Mesh(
      this.rootCompassShapes.chevronFillGeo,
      this.matRootFillDefault
    );
    rootChevronFill.position.set(0, 0.008, 0.4);
    rootChevronFill.renderOrder = 946;
    rootChevronFill.raycast = () => {};
    rootHandleGroup.add(rootChevronFill);

    const rootChevronOutline = new THREE.LineLoop(
      this.rootCompassShapes.chevronOutlineGeo,
      this.matRootLineDefault
    );
    rootChevronOutline.position.set(0, 0.009, 0.4);
    rootChevronOutline.renderOrder = 947;
    rootChevronOutline.raycast = () => {};
    rootHandleGroup.add(rootChevronOutline);

    const rootHandleMesh = new THREE.Mesh(this.rootHitGeo, this.matRootHit);
    rootHandleMesh.position.y = 0.008;
    rootHandleMesh.userData = {
      characterId: id,
      label: 'Root (Move / Rotate Character)',
      outerRing: rootOuterRing,
      innerRing: rootInnerRing,
      ticks: rootTicks,
      chevronFill: rootChevronFill,
      chevronOutline: rootChevronOutline,
    };
    rootHandleGroup.add(rootHandleMesh);
    this.editorGroup.add(rootHandleGroup);

    // Precision circular Fingertip IK reticle controllers + dashed tether lines
    const fingerCurlMeshes = new Map<string, THREE.Mesh>();
    const fingerTipLines = new Map<string, THREE.Line>();
    const fingerSpecs: Array<{ side: HandSide; finger: FingerName; cap: string; short: string }> = [];
    for (const side of ['left', 'right'] as const) {
      const sShort = side === 'left' ? 'L' : 'R';
      for (const [finger, cap] of [
        ['thumb', 'Thumb'],
        ['index', 'Index'],
        ['middle', 'Middle'],
        ['ring', 'Ring'],
        ['pinky', 'Pinky'],
      ] as const) {
        fingerSpecs.push({ side, finger, cap, short: `${cap} ${sShort}` });
      }
    }
    for (const fs of fingerSpecs) {
      const prefix = fs.side === 'left' ? 'LeftHand' : 'RightHand';
      const tipBone =
        humanoidRig.getBone(`${prefix}${fs.cap}3`) ??
        humanoidRig.getBone(`${prefix}${fs.cap}2`);
      if (!tipBone) continue;

      const visual = new THREE.Mesh(
        this.fingerReticleShapes.fillGeo,
        this.matFingerCurlFillByName[fs.finger]
      );
      visual.renderOrder = 954;
      visual.raycast = () => {};

      const ring = new THREE.LineSegments(
        this.fingerReticleShapes.ringGeo,
        this.matFingerCurlRingByName[fs.finger]
      );
      ring.renderOrder = 955;
      ring.raycast = () => {};
      visual.add(ring);

      const pip = new THREE.Mesh(this.fingerReticleShapes.pipGeo, this.matFingerCurlPip);
      pip.renderOrder = 956;
      pip.raycast = () => {};
      visual.add(pip);

      const hitMesh = new THREE.Mesh(this.fingerCurlHitGeo, this.matFingerCurlHit);
      hitMesh.userData = {
        characterId: id,
        side: fs.side,
        finger: fs.finger,
        label: `Fingertip IK ${fs.short}`,
        visualMesh: visual,
      };
      visual.add(hitMesh);
      visual.userData = {
        characterId: id,
        side: fs.side,
        finger: fs.finger,
        tipSlot: `${prefix}${fs.cap}3`,
        prevSlot: `${prefix}${fs.cap}2`,
        ring,
        fill: visual,
        hitMesh,
      };
      this.editorGroup.add(visual);
      fingerCurlMeshes.set(`${fs.side}:${fs.finger}`, visual);

      const tipLineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const tipLine = new THREE.Line(
        tipLineGeo,
        fs.side === 'left' ? this.matFingerTipDashLeft : this.matFingerTipDashRight
      );
      tipLine.renderOrder = 953;
      tipLine.raycast = () => {};
      tipLine.visible = false;
      this.editorGroup.add(tipLine);
      fingerTipLines.set(`${fs.side}:${fs.finger}`, tipLine);
    }

    // Floating IK hand spread dual-wing fan chevron handle + dotted tether beside outer palm edge
    const handSpreadMeshes = new Map<HandSide, THREE.Group>();
    const handSpreadTethers = new Map<HandSide, THREE.Line>();
    for (const side of ['left', 'right'] as const) {
      const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
      if (!humanoidRig.getBone(`${prefix}Index1`) || !humanoidRig.getBone(`${prefix}Pinky1`)) {
        continue;
      }
      const group = new THREE.Group();
      group.name = `HandSpread_${id}_${side}`;

      const fill = new THREE.Mesh(this.handSpreadWingShapes.fillGeo, this.matSpreadFill);
      fill.renderOrder = 952;
      fill.raycast = () => {};
      group.add(fill);

      const outline = new THREE.LineLoop(
        this.handSpreadWingShapes.outlineGeo,
        this.matSpreadOutline
      );
      outline.renderOrder = 953;
      outline.raycast = () => {};
      group.add(outline);

      const hitMesh = new THREE.Mesh(this.handSpreadHitGeo, this.matSpreadHit);
      hitMesh.userData = {
        characterId: id,
        side,
        label: `Spread / Cup Hand ${side === 'left' ? 'L' : 'R'} (drag)`,
        visualGroup: group,
      };
      group.add(hitMesh);

      group.userData = {
        characterId: id,
        side,
        fill,
        outline,
        hitMesh,
      };
      this.editorGroup.add(group);
      handSpreadMeshes.set(side, group);

      const tetherGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const tether = new THREE.Line(tetherGeo, this.matSpreadTether);
      tether.renderOrder = 951;
      tether.raycast = () => {};
      tether.visible = false;
      this.editorGroup.add(tether);
      handSpreadTethers.set(side, tether);
    }

    // Sleek Chamfered Metacarpal Palm Saddle + 4 inner Chamfered Tendon Ray Rails
    const palmBoxMeshes = new Map<HandSide, THREE.Mesh>();
    const palmBoneMeshes = new Map<string, THREE.Mesh>();
    for (const side of ['left', 'right'] as const) {
      const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
      if (
        !humanoidRig.getBone(prefix) ||
        !humanoidRig.getBone(`${prefix}Index1`) ||
        !humanoidRig.getBone(`${prefix}Pinky1`)
      ) {
        continue;
      }

      const palmBox = new THREE.Mesh(this.palmSlabShapes.slabFillGeo, this.matPalmBoxFill);
      palmBox.renderOrder = 948;
      palmBox.raycast = () => {};
      palmBox.visible = false;

      const boxEdge = new THREE.LineSegments(
        this.palmSlabShapes.slabEdgesGeo,
        this.matPalmBoxLine
      );
      boxEdge.renderOrder = 949;
      boxEdge.raycast = () => {};
      palmBox.add(boxEdge);

      const palmHit = new THREE.Mesh(this.palmUnitBoxGeo, this.matOverlayHit);
      palmHit.userData = {
        characterId: id,
        isPalm: true,
        side,
        label: `Palm ${side === 'left' ? 'L' : 'R'} (Rotate Weighted Rays)`,
        visualMesh: palmBox,
      };
      palmBox.add(palmHit);

      palmBox.userData = {
        characterId: id,
        isPalm: true,
        side,
        boxEdge,
        hitMesh: palmHit,
      };
      this.editorGroup.add(palmBox);
      palmBoxMeshes.set(side, palmBox);

      const { bones: rayBones } = resolvePalmRayBones(humanoidRig, side);
      for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
        const rayBone = rayBones[ray];
        if (!rayBone) continue;
        const isLeft = side === 'left';
        const rayBox = new THREE.Mesh(
          this.palmSlabShapes.slabFillGeo,
          isLeft ? this.matPalmBoneFillLeft : this.matPalmBoneFillRight
        );
        rayBox.renderOrder = 949;
        rayBox.raycast = () => {};
        rayBox.visible = false;

        const rayEdge = new THREE.LineSegments(
          this.palmSlabShapes.slabEdgesGeo,
          isLeft ? this.matPalmBoneLineLeft : this.matPalmBoneLineRight
        );
        rayEdge.renderOrder = 950;
        rayEdge.raycast = () => {};
        rayBox.add(rayEdge);

        const rayHit = new THREE.Mesh(this.palmUnitBoxGeo, this.matOverlayHit);
        rayHit.scale.set(0.98, 1.08, 0.95);
        rayHit.userData = {
          characterId: id,
          isPalmBone: true,
          side,
          ray,
          boneName: rayBone.name,
          label: `Palm Ray ${FINGER_CAPITALIZED[ray]} ${isLeft ? 'L' : 'R'} (${rayBone.name})`,
          visualMesh: rayBox,
        };
        rayBox.add(rayHit);

        rayBox.userData = {
          characterId: id,
          isPalmBone: true,
          side,
          ray,
          boneName: rayBone.name,
          rayEdge,
          hitMesh: rayHit,
        };
        this.editorGroup.add(rayBox);
        palmBoneMeshes.set(`${side}:${ray}`, rayBox);
      }
    }

    // Separate world-space root (scale = 1, NOT inside characterRoot) for modern wireframe IK handles & poles
    const ikHandlesRoot = new THREE.Group();
    ikHandlesRoot.name = `IKHandlesRoot_${id}`;
    const ikHandleMeshes = new Map<IKTargetKey, THREE.Mesh>();
    const footToeBoxes = new Map<'leftFoot' | 'rightFoot', THREE.Mesh>();

    const ikSpecs: Array<{
      key: IKTargetKey;
      hitGeo: THREE.BufferGeometry;
      baseHitRadius: number;
      label: string;
    }> = [
      { key: 'hips', hitGeo: this.ikHipsHitGeo, baseHitRadius: 0.065, label: 'IK: Hips (Move / Rotate)' },
      { key: 'chest', hitGeo: this.ikChestHitGeo, baseHitRadius: 0.052, label: 'IK: Chest (Spine2)' },
      { key: 'head', hitGeo: this.ikHeadHitGeo, baseHitRadius: 0.032, label: 'IK: Head Look-At' },
      { key: 'leftHand', hitGeo: this.ikEndHitGeo, baseHitRadius: 0.034, label: 'IK: Hand L' },
      { key: 'rightHand', hitGeo: this.ikEndHitGeo, baseHitRadius: 0.034, label: 'IK: Hand R' },
      { key: 'leftFoot', hitGeo: this.ikFootHitGeo, baseHitRadius: 0.055, label: 'IK: Foot L' },
      { key: 'rightFoot', hitGeo: this.ikFootHitGeo, baseHitRadius: 0.055, label: 'IK: Foot R' },
      { key: 'leftElbowPole', hitGeo: this.ikPoleHitGeo, baseHitRadius: 0.026, label: 'Elbow L' },
      { key: 'rightElbowPole', hitGeo: this.ikPoleHitGeo, baseHitRadius: 0.026, label: 'Elbow R' },
      { key: 'leftKneePole', hitGeo: this.ikPoleHitGeo, baseHitRadius: 0.026, label: 'Knee L' },
      { key: 'rightKneePole', hitGeo: this.ikPoleHitGeo, baseHitRadius: 0.026, label: 'Knee R' },
    ];

    for (const spec of ikSpecs) {
      const m = new THREE.Mesh(spec.hitGeo, this.matOverlayHit);
      m.renderOrder = 960;
      m.raycast = () => {};

      const hitMesh = new THREE.Mesh(spec.hitGeo, this.matOverlayHit);
      hitMesh.userData = {
        characterId: id,
        targetKey: spec.key,
        label: spec.label,
        visualMesh: m,
      };
      m.add(hitMesh);

      m.userData = {
        characterId: id,
        targetKey: spec.key,
        label: spec.label,
        baseHitRadius: spec.baseHitRadius,
        hitMesh,
      };

      if (spec.key === 'hips') {
        const core = new THREE.Mesh(this.hipsSaddleShapes.coreFillGeo, this.matIKHipsCore);
        core.renderOrder = 958;
        core.raycast = () => {};
        const belt = new THREE.LineLoop(this.hipsSaddleShapes.beltLoopGeo, this.matIKHipsLine);
        belt.renderOrder = 960;
        belt.raycast = () => {};
        const cross = new THREE.LineSegments(this.hipsSaddleShapes.accentsGeo, this.matIKHipsLine);
        cross.renderOrder = 959;
        cross.raycast = () => {};
        m.add(core, belt, cross);
        m.userData.visualLines = [belt, cross];
        m.userData.visualCores = [core];
        m.userData.defaultLineMat = this.matIKHipsLine;
        m.userData.defaultCoreMat = this.matIKHipsCore;
      } else if (spec.key === 'chest') {
        const collarFill = new THREE.Mesh(
          this.chestCollarShapes.collarFillGeo,
          this.matIKChestCore
        );
        collarFill.renderOrder = 957;
        collarFill.raycast = () => {};
        const core = new THREE.Mesh(this.chestCollarShapes.coreGemGeo, this.matIKChestCore);
        core.renderOrder = 958;
        core.raycast = () => {};
        const sternum = new THREE.LineSegments(
          this.chestCollarShapes.sternumCrestGeo,
          this.matIKChestLine
        );
        sternum.renderOrder = 960;
        sternum.raycast = () => {};
        const rib = new THREE.LineLoop(
          this.chestCollarShapes.collarLoopGeo,
          this.matIKChestLine
        );
        rib.renderOrder = 959;
        rib.raycast = () => {};
        m.add(collarFill, core, sternum, rib);
        m.userData.visualLines = [sternum, rib];
        m.userData.visualCores = [collarFill, core];
        m.userData.defaultLineMat = this.matIKChestLine;
        m.userData.defaultCoreMat = this.matIKChestCore;
      } else if (spec.key === 'head') {
        const arcs = new THREE.LineSegments(
          this.headReticleShapes.reticleArcsGeo,
          this.matIKHeadLine
        );
        arcs.renderOrder = 960;
        arcs.raycast = () => {};
        const innerDiamond = new THREE.LineLoop(
          this.headReticleShapes.innerDiamondGeo,
          this.matIKHeadLine
        );
        innerDiamond.renderOrder = 960;
        innerDiamond.raycast = () => {};
        const pip = new THREE.Mesh(this.headReticleShapes.centerPipGeo, this.matIKHeadCore);
        pip.renderOrder = 961;
        pip.raycast = () => {};
        m.add(arcs, innerDiamond, pip);
        m.userData.visualLines = [arcs, innerDiamond];
        m.userData.visualCores = [pip];
        m.userData.defaultLineMat = this.matIKHeadLine;
        m.userData.defaultCoreMat = this.matIKHeadCore;
      }

      if (
        spec.key === 'hips' ||
        spec.key === 'chest' ||
        spec.key === 'head' ||
        spec.key === 'leftHand' ||
        spec.key === 'rightHand' ||
        spec.key === 'leftFoot' ||
        spec.key === 'rightFoot'
      ) {
        if (spec.key === 'leftFoot' || spec.key === 'rightFoot') {
          const isLeft = spec.key === 'leftFoot';
          m.geometry = this.ikFootHitGeo;
          const defLine = isLeft ? this.matToeLineLeft : this.matToeLineRight;
          const bracket = new THREE.LineSegments(this.footShapes.ankleBracketGeo, defLine);
          bracket.renderOrder = 959;
          bracket.raycast = () => {};
          m.add(bracket);
          m.userData.visualLines = [bracket];
          m.userData.visualCores = [];
          m.userData.defaultLineMat = defLine;
        } else if (spec.key === 'leftHand' || spec.key === 'rightHand') {
          const isLeft = spec.key === 'leftHand';
          const defCore = isLeft ? this.matIKLeftCore : this.matIKRightCore;
          const defLine = isLeft ? this.matIKLeftLine : this.matIKRightLine;
          const core = new THREE.Mesh(this.wristCuffShapes.cuffCoreGeo, defCore);
          core.renderOrder = 958;
          core.raycast = () => {};
          const cage = new THREE.LineSegments(this.wristCuffShapes.cuffEdgesGeo, defLine);
          cage.renderOrder = 960;
          cage.raycast = () => {};
          m.add(core, cage);
          m.userData.visualLines = [cage];
          m.userData.visualCores = [core];
          m.userData.defaultLineMat = defLine;
          m.userData.defaultCoreMat = defCore;
        }

        // Dual-accent gold pin lock halo around pinned effectors (all major controls)
        const haloGroup = new THREE.Group();
        haloGroup.visible = false;
        haloGroup.userData.isPinHalo = true;
        const halo = new THREE.Mesh(this.wristCuffShapes.pinInnerGeo, this.matIKPinHalo);
        halo.rotation.x = Math.PI / 2;
        halo.renderOrder = 965;
        halo.raycast = () => {};
        const haloOuter = new THREE.LineSegments(
          this.wristCuffShapes.pinOuterGeo,
          this.matIKPinLine
        );
        haloOuter.renderOrder = 964;
        haloOuter.raycast = () => {};
        haloGroup.add(halo, haloOuter);
        m.add(haloGroup);
        m.userData.pinHalo = haloGroup;
      } else {
        // Elbow / Knee pole targets: hollow 4-point gyro-diamond beacon + glowing gem core
        const isLeft = spec.key.startsWith('left');
        const defLine = isLeft ? this.matIKLeftPoleLine : this.matIKRightPoleLine;
        const defCore = isLeft ? this.matIKLeftPoleCore : this.matIKRightPoleCore;
        const cage = new THREE.LineSegments(this.poleBeaconShapes.poleEdgesGeo, defLine);
        cage.renderOrder = 960;
        cage.raycast = () => {};
        const pip = new THREE.Mesh(this.poleBeaconShapes.poleCoreGeo, defCore);
        pip.renderOrder = 961;
        pip.raycast = () => {};
        m.add(cage, pip);
        m.userData.visualLines = [cage];
        m.userData.visualCores = [pip];
        m.userData.defaultLineMat = defLine;
        m.userData.defaultCoreMat = defCore;
      }

      // Anatomical contoured sole plate + sleek instep stirrup + heel crescent (replaces boxy cage)
      if (spec.key === 'leftFoot' || spec.key === 'rightFoot') {
        const isLeft = spec.key === 'leftFoot';
        const defSole = isLeft ? this.matToeBoxLeft : this.matToeBoxRight;
        const defRoll = isLeft ? this.matFootToeRollLeft : this.matFootToeRollRight;
        const defHeel = isLeft ? this.matToeLineLeft : this.matToeLineRight;
        const toeBox = new THREE.Mesh(this.footShapes.soleFillGeo, defSole);
        toeBox.renderOrder = 957;
        toeBox.raycast = () => {};
        const footCage = new THREE.LineSegments(this.footShapes.footCageGeo, defRoll);
        footCage.renderOrder = 959;
        footCage.raycast = () => {};
        const pitchArc = new THREE.Line(this.footShapes.pitchArcGeo, defRoll);
        pitchArc.renderOrder = 960;
        pitchArc.raycast = () => {};
        const heelPivot = new THREE.LineSegments(this.footShapes.heelPivotGeo, defHeel);
        heelPivot.renderOrder = 959;
        heelPivot.raycast = () => {};
        const toeHitMesh = new THREE.Mesh(this.ikFootCageHitGeo, this.matOverlayHit);
        toeHitMesh.userData = {
          characterId: id,
          targetKey: spec.key,
          label: spec.label,
          visualMesh: m,
        };
        toeBox.add(footCage, pitchArc, heelPivot, toeHitMesh);
        toeBox.userData = {
          characterId: id,
          targetKey: spec.key,
          label: spec.label,
          hitMesh: toeHitMesh,
          footCage,
          pitchArc,
          heelPivot,
          defaultSoleMat: defSole,
          defaultRollMat: defRoll,
          defaultHeelMat: defHeel,
        };
        m.userData.footToeBox = toeBox;
        ikHandlesRoot.add(toeBox);
        footToeBoxes.set(spec.key, toeBox);
      }

      ikHandlesRoot.add(m);
      ikHandleMeshes.set(spec.key, m);
    }

    // Dashed lines from each elbow/knee joint to its pole target
    const poleLines = new Map<
      'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole',
      THREE.Line
    >();
    const poleLineSpecs: Array<{
      key: 'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole';
      mat: THREE.LineDashedMaterial;
    }> = [
      { key: 'leftElbowPole', mat: this.matPoleLineLeft },
      { key: 'rightElbowPole', mat: this.matPoleLineRight },
      { key: 'leftKneePole', mat: this.matPoleLineLeft },
      { key: 'rightKneePole', mat: this.matPoleLineRight },
    ];
    for (const pls of poleLineSpecs) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(0, 0, 0.35),
      ]);
      const line = new THREE.Line(geo, pls.mat);
      line.computeLineDistances();
      line.renderOrder = 955;
      ikHandlesRoot.add(line);
      poleLines.set(pls.key, line);
    }

    this.editorGroup.add(ikHandlesRoot);

    // Center of Mass + Support Polygon visual group
    const comIndicatorGroup = new THREE.Group();
    comIndicatorGroup.visible = false;
    const comDotMesh = new THREE.Mesh(this.comDotGeo, this.matComBalanced);
    comDotMesh.rotation.x = -Math.PI / 2;
    comDotMesh.position.y = 0.006;
    comDotMesh.renderOrder = 945;
    const comRing = new THREE.LineLoop(this.comRingGeo, this.matComLineBalanced);
    comRing.rotation.x = Math.PI / 2;
    comRing.renderOrder = 946;
    comRing.raycast = () => {};
    comDotMesh.add(comRing);
    comDotMesh.userData.ring = comRing;
    comIndicatorGroup.add(comDotMesh);

    const comPlumbGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.9, 0),
      new THREE.Vector3(0, 0.006, 0),
    ]);
    const comPlumbLine = new THREE.Line(comPlumbGeo, this.matComLineBalanced);
    comPlumbLine.renderOrder = 944;
    comIndicatorGroup.add(comPlumbLine);

    // Pre-allocate 32 vertices so growing convex hulls never trigger BufferGeometry resize warnings
    const supportGeo = new THREE.BufferGeometry();
    supportGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(32 * 3), 3));
    supportGeo.setDrawRange(0, 0);
    const supportPolyLine = new THREE.LineLoop(supportGeo, this.matComLineBalanced);
    supportPolyLine.frustumCulled = false;
    supportPolyLine.renderOrder = 943;
    comIndicatorGroup.add(supportPolyLine);
    this.editorGroup.add(comIndicatorGroup);

    const runtime: CharacterRuntime = {
      id,
      rootGroup,
      characterRoot,
      modelRoot: characterRoot,
      bonesByName,
      slotBones,
      humanoidRig,
      debugInfo,
      restPose,
      originalMaterials,
      meshes,
      skeletonHelper,
      jointHandlesGroup,
      jointHandleMeshes,
      ikHandlesRoot,
      ikHandleMeshes,
      poleLines,
      footToeBoxes,
      rootHandleGroup,
      rootHandleMesh,
      fingerCurlMeshes,
      fingerTipLines,
      handSpreadMeshes,
      handSpreadTethers,
      palmBoxMeshes,
      palmBoneMeshes,
      boundsDirty: true,
      restFootClearance,
      comIndicatorGroup,
      comDotMesh,
      comPlumbLine,
      supportPolyLine,
      hoveredBoneName: null,
      skinWeightHighlightBindings,
    };

    this.characterRuntimes.set(id, runtime);
    autoposeController.captureOriginalPose(id, runtime);
    this.syncHandlesForRuntime(runtime);
    this.applyRenderMode();
    this.requestRender();
    return runtime;
  }

  public removeCharacterRuntime(id: string): void {
    const rt = this.characterRuntimes.get(id);
    if (!rt) return;

    autoposeController.removeCharacter(id);
    this.cancelIKSnapAnimationsFor(id);
    for (const k of Array.from(this.activeFingerDragTarget.keys())) {
      if (k.startsWith(`${id}:`)) this.activeFingerDragTarget.delete(k);
    }

    this.blenderGizmo.cancelDrag();
    this.blenderGizmo.setState({
      visible: false,
      mode: 'none',
      space: 'world',
      canTranslate: false,
      canRotate: false,
      rotationSnapRad: 0,
    });

    this.scene.remove(rt.rootGroup);
    if (rt.skeletonHelper) {
      this.editorGroup.remove(rt.skeletonHelper);
      rt.skeletonHelper.dispose();
    }
    this.editorGroup.remove(rt.jointHandlesGroup);
    this.editorGroup.remove(rt.rootHandleGroup);
    for (const m of rt.fingerCurlMeshes.values()) {
      this.editorGroup.remove(m);
    }
    for (const l of rt.fingerTipLines.values()) {
      this.editorGroup.remove(l);
      l.geometry.dispose();
    }
    for (const g of rt.handSpreadMeshes.values()) {
      this.editorGroup.remove(g);
    }
    for (const t of rt.handSpreadTethers.values()) {
      this.editorGroup.remove(t);
      t.geometry.dispose();
    }
    for (const pb of rt.palmBoxMeshes.values()) {
      this.editorGroup.remove(pb);
    }
    for (const prb of rt.palmBoneMeshes.values()) {
      this.editorGroup.remove(prb);
    }
    this.editorGroup.remove(rt.ikHandlesRoot);
    this.editorGroup.remove(rt.comIndicatorGroup);

    for (const line of rt.poleLines.values()) {
      line.geometry.dispose();
    }
    rt.comPlumbLine.geometry.dispose();
    rt.supportPolyLine.geometry.dispose();

    this.disposeModelResources(rt);
    this.characterRuntimes.delete(id);
    this.requestRender();
  }

  /** Frees what a model load allocated on the GPU. Each load parses its own copy. */
  private disposeModelResources(rt: CharacterRuntime): void {
    const materials = new Set<THREE.Material>();
    for (const mesh of rt.meshes) {
      mesh.geometry.dispose();
      (mesh as THREE.SkinnedMesh).skeleton?.dispose();
      for (const m of [rt.originalMaterials.get(mesh) ?? []].flat()) materials.add(m);
    }
    for (const [key, clay] of this.clayMaterialCache) {
      if (!key.startsWith(`${rt.id}_`)) continue;
      materials.add(clay);
      this.clayMaterialCache.delete(key);
    }
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  }

  public getRuntime(id: string): CharacterRuntime | undefined {
    return this.characterRuntimes.get(id);
  }

  public getAllRuntimes(): CharacterRuntime[] {
    return Array.from(this.characterRuntimes.values());
  }

  public updateRuntimeMapping(id: string, slotToBoneName: Record<string, string>): void {
    const rt = this.characterRuntimes.get(id);
    if (!rt) return;

    rt.humanoidRig = buildHumanoidRig(
      rt.characterRoot,
      Array.from(rt.bonesByName.values()),
      slotToBoneName
    );
    rt.slotBones.clear();
    for (const [slot, bone] of Object.entries(rt.humanoidRig.slots)) {
      rt.slotBones.set(slot, bone);
    }
    this.syncHandlesForRuntime(rt);
    this.requestRender();
  }

  private getBoneSideFromName(slotOrName: string): 'left' | 'right' | 'center' {
    if (/left|^l[_.]|[_.]l$/i.test(slotOrName)) return 'left';
    if (/right|^r[_.]|[_.]r$/i.test(slotOrName)) return 'right';
    return 'center';
  }

  private getDefaultJointMaterials(
    side?: string,
    isFinger = false
  ): { orb: THREE.ShaderMaterial; pip: THREE.MeshBasicMaterial } {
    if (isFinger) {
      if (side === 'left') {
        return { orb: this.matJointOrbFingerLeft, pip: this.matJointPipFingerLeft };
      }
      if (side === 'right') {
        return { orb: this.matJointOrbFingerRight, pip: this.matJointPipFingerRight };
      }
      return { orb: this.matJointOrbFingerDefault, pip: this.matJointPipFingerDefault };
    }
    if (side === 'left') return { orb: this.matJointOrbLeft, pip: this.matJointPipLeft };
    if (side === 'right') return { orb: this.matJointOrbRight, pip: this.matJointPipRight };
    return { orb: this.matJointOrbDefault, pip: this.matJointPipDefault };
  }

  private applyJointHandleVisuals(
    handle: THREE.Mesh,
    state: 'default' | 'selected' | 'hovered' | 'limit'
  ): void {
    const orb = handle.userData.orb as THREE.Mesh | undefined;
    const pip = handle.userData.pip as THREE.Mesh | undefined;
    if (state === 'limit') {
      if (orb) orb.material = this.matJointOrbLimit;
      if (pip) pip.material = this.matJointPipLimit;
    } else if (state === 'selected') {
      if (orb) orb.material = this.matJointOrbSelected;
      if (pip) pip.material = this.matJointPipSelected;
    } else if (state === 'hovered') {
      if (orb) orb.material = this.matJointOrbHovered;
      if (pip) pip.material = this.matJointPipHovered;
    } else {
      const mats = this.getDefaultJointMaterials(
        handle.userData.side as string | undefined,
        Boolean(handle.userData.isFinger)
      );
      if (orb) orb.material = mats.orb;
      if (pip) pip.material = mats.pip;
    }
  }

  private applyRootHandleVisuals(
    rootHandleMesh: THREE.Mesh,
    state: 'default' | 'selected' | 'hovered'
  ): void {
    const outerRing = rootHandleMesh.userData.outerRing as THREE.LineLoop | undefined;
    const innerRing = rootHandleMesh.userData.innerRing as THREE.LineLoop | undefined;
    const ticks = rootHandleMesh.userData.ticks as THREE.LineSegments | undefined;
    const chevronFill = rootHandleMesh.userData.chevronFill as THREE.Mesh | undefined;
    const chevronOutline = rootHandleMesh.userData.chevronOutline as THREE.LineLoop | undefined;

    const lineMat =
      state === 'selected'
        ? this.matRootLineSelected
        : state === 'hovered'
          ? this.matRootLineHovered
          : this.matRootLineDefault;
    const subMat =
      state === 'selected'
        ? this.matRootLineSelected
        : state === 'hovered'
          ? this.matRootLineHovered
          : this.matRootLineSubDefault;
    const fillMat =
      state === 'selected'
        ? this.matRootFillSelected
        : state === 'hovered'
          ? this.matRootFillHovered
          : this.matRootFillDefault;

    if (outerRing) outerRing.material = lineMat;
    if (innerRing) innerRing.material = subMat;
    if (ticks) ticks.material = subMat;
    if (chevronFill) chevronFill.material = fillMat;
    if (chevronOutline) chevronOutline.material = lineMat;
  }

  private getBoneIndexMap(skeleton: THREE.Skeleton): Map<string, number> {
    let map = this.boneIndexCache.get(skeleton);
    if (!map || map.size !== skeleton.bones.length) {
      map = new Map<string, number>();
      for (let i = 0; i < skeleton.bones.length; i++) {
        if (!map.has(skeleton.bones[i].name)) {
          map.set(skeleton.bones[i].name, i);
        }
      }
      this.boneIndexCache.set(skeleton, map);
    }
    return map;
  }

  public syncSelectionHighlightSettings(): void {
    this.syncAllSkinWeightHighlightUniforms();
    this.requestRender();
  }

  private syncAllSkinWeightHighlightUniforms(): void {
    const st = useStudioStore.getState();
    const { selectionHighlightColor, selectionHighlightOpacity } = useSettingsStore.getState();
    const hoverStrength =
      selectionHighlightOpacity > 0.005
        ? Math.min(0.65, selectionHighlightOpacity * 0.68 + 0.12)
        : 0.0;
    const whiteTint = new THREE.Color('#ffffff');

    for (const rt of this.characterRuntimes.values()) {
      const selectedBoneName =
        st.selection?.kind === 'bone' && st.selection.characterId === rt.id
          ? st.selection.boneName
          : null;
      const hoveredBoneName = rt.hoveredBoneName;

      for (const binding of rt.skinWeightHighlightBindings) {
        const skeleton = binding.mesh.skeleton;
        if (!skeleton) continue;
        const idxMap = this.getBoneIndexMap(skeleton);
        const hoverIdx = hoveredBoneName ? (idxMap.get(hoveredBoneName) ?? -1) : -1;
        const selectIdx = selectedBoneName ? (idxMap.get(selectedBoneName) ?? -1) : -1;

        binding.uniforms.uHoverBoneIndex.value = hoverIdx;
        binding.uniforms.uHoverStrength.value = hoverIdx >= 0 ? hoverStrength : 0.0;
        binding.uniforms.uSelectBoneIndex.value = selectIdx;
        binding.uniforms.uSelectStrength.value =
          selectIdx >= 0 ? selectionHighlightOpacity : 0.0;
        binding.uniforms.uSelectColor.value.set(selectionHighlightColor);
        binding.uniforms.uHoverColor.value.set(selectionHighlightColor).lerp(whiteTint, 0.38);
      }
    }
  }

  /**
   * Step 1 Init Assertion: verifies every effector IK handle in ikHandlesRoot
   * lies within 1 mm of its HumanoidRig bone world position.
   */
  public assertHandlePlacement(rt: CharacterRuntime): HandleInitAssertionItem[] {
    rt.rootGroup.updateMatrixWorld(true);
    rt.ikHandlesRoot.updateMatrixWorld(true);
    this.syncHandlesForRuntime(rt);
    rt.ikHandlesRoot.updateMatrixWorld(true);

    const specs: Array<{
      slot: 'LeftHand' | 'RightHand' | 'LeftFoot' | 'RightFoot';
      targetKey: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
    }> = [
      { slot: 'LeftHand', targetKey: 'leftHand' },
      { slot: 'RightHand', targetKey: 'rightHand' },
      { slot: 'LeftFoot', targetKey: 'leftFoot' },
      { slot: 'RightFoot', targetKey: 'rightFoot' },
    ];

    const results: HandleInitAssertionItem[] = [];
    for (const spec of specs) {
      const bone = rt.humanoidRig.getBone(spec.slot);
      const handle = rt.ikHandleMeshes.get(spec.targetKey);
      const boneWorld = new THREE.Vector3();
      const handleWorld = new THREE.Vector3();
      let distanceMm = 9999;
      if (bone && handle) {
        bone.getWorldPosition(boneWorld);
        handle.getWorldPosition(handleWorld);
        distanceMm = handleWorld.distanceTo(boneWorld) * 1000;
      }
      const passed = distanceMm < 1.0;
      results.push({
        slot: spec.slot,
        targetKey: spec.targetKey,
        distanceMm,
        passed,
        handleWorldPos: [handleWorld.x, handleWorld.y, handleWorld.z],
        boneWorldPos: [boneWorld.x, boneWorld.y, boneWorld.z],
      });
    }

    console.info(
      '[FigureStudio Handle Init Assertion (<1mm)]',
      results.map((r) => `${r.slot}: ${r.distanceMm.toFixed(3)}mm -> ${r.passed ? 'PASS' : 'FAIL'}`)
    );
    return results;
  }

  /**
   * Step 4(d) Helper: raycasts the skinned mesh at the midpoint of LeftForeArm or RightForeArm
   * and returns the resolved HumanoidRig slot name.
   */
  public testRaycastPickForeArm(
    charId: string,
    slot: 'LeftForeArm' | 'RightForeArm'
  ): string | null {
    const rt = this.characterRuntimes.get(charId);
    if (!rt) return null;
    rt.rootGroup.updateMatrixWorld(true);

    const foreBone = rt.humanoidRig.getBone(slot);
    const handSlot = slot === 'LeftForeArm' ? 'LeftHand' : 'RightHand';
    const handBone = rt.humanoidRig.getBone(handSlot);
    if (!foreBone || !handBone) return null;

    const p0 = foreBone.getWorldPosition(new THREE.Vector3());
    const p1 = handBone.getWorldPosition(new THREE.Vector3());
    const mid = p0.clone().lerp(p1, 0.45);

    const rayOrigin = mid.clone().add(new THREE.Vector3(0, 0, 1.2));
    const rayDir = new THREE.Vector3(0, 0, -1);
    const rc = new THREE.Raycaster(rayOrigin, rayDir, 0.01, 5);

    const pick = pickBoneBySkinWeights(
      rc,
      rt.meshes,
      (id) => this.characterRuntimes.get(id)?.humanoidRig
    );
    if (pick?.slot) return pick.slot;

    // Fallback perpendicular axis from top (+Y) if forearm is pointing along Z
    const topOrigin = mid.clone().add(new THREE.Vector3(0, 1.2, 0));
    rc.set(topOrigin, new THREE.Vector3(0, -1, 0));
    const pickTop = pickBoneBySkinWeights(
      rc,
      rt.meshes,
      (id) => this.characterRuntimes.get(id)?.humanoidRig
    );
    return pickTop?.slot ?? null;
  }

  /**
   * Synchronizes visual joint spheres, IK handles, poles, toe boxes, and COM indicator.
   */
  public syncHandlesForRuntime(rt: CharacterRuntime): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === rt.id);
    // Every solver and pose action ends here, so locked parts are restored before handles are placed.
    holdLockedParts(rt, char);
    const visible = char ? char.visible : true;
    const locked = Boolean(char?.locked);
    const handlesVisible = visible && !locked;
    const wasVisible = rt.rootGroup.visible;
    rt.rootGroup.visible = visible;
    if (wasVisible !== visible) {
      for (const m of rt.meshes) m.castShadow = visible;
      this.markShadowDirty();
    }

    const showRigOverlay = useSettingsStore.getState().showRigOverlay;
    const isIKEnabled = Boolean(char?.ik.enabled) && handlesVisible;
    const leftArmIK = isIKEnabled && (char?.ik.limbBlend.leftArm ?? 1) > 0.01;
    const rightArmIK = isIKEnabled && (char?.ik.limbBlend.rightArm ?? 1) > 0.01;
    const showJoints = st.display.showJointHandles && handlesVisible;
    const showIK = st.display.showIKHandles && isIKEnabled;
    rt.jointHandlesGroup.visible = showJoints;
    rt.ikHandlesRoot.visible = showIK;
    if (rt.skeletonHelper) {
      rt.skeletonHelper.visible =
        (st.display.showBones ||
          st.display.renderMode === 'xray' ||
          st.display.renderMode === 'skeleton') &&
        handlesVisible;
    }

    rt.rootGroup.updateMatrixWorld(true);

    // Sync subtle Root Controller ground ring (always visible when character is unlocked & visible)
    rt.rootHandleGroup.visible = handlesVisible;
    rt.rootHandleGroup.position.copy(rt.rootGroup.position);
    rt.rootHandleGroup.quaternion.copy(rt.rootGroup.quaternion);
    const isRootSelected =
      st.selection?.kind === 'characterRoot' && st.selection.characterId === rt.id;
    this.applyRootHandleVisuals(rt.rootHandleMesh, isRootSelected ? 'selected' : 'default');

    // Per-side hand controls (palm/metacarpal boxes permanently removed so fingers stay easy to select)
    for (const side of ['left', 'right'] as const) {
      const isSideIK = side === 'left' ? leftArmIK : rightArmIK;
      const showIKFingers =
        isSideIK && st.display.showIKHandles && rt.humanoidRig.hasFingers;
      const showFKPalm = false;

      // 1. Fingertip IK circular controllers & dashed guides
      for (const finger of FINGER_NAMES) {
        const key = `${side}:${finger}`;
        const visual = rt.fingerCurlMeshes.get(key);
        const tipLine = rt.fingerTipLines.get(key);
        if (!visual) continue;

        if (!showIKFingers) {
          visual.visible = false;
          if (tipLine) tipLine.visible = false;
          continue;
        }

        const chain = getFingerChainGeometry(rt, side, finger);
        if (!chain) {
          visual.visible = false;
          if (tipLine) tipLine.visible = false;
          continue;
        }

        visual.visible = true;
        const overrideTarget = this.activeFingerDragTarget.get(`${rt.id}:${side}:${finger}`);
        const displayPos = overrideTarget ?? chain.tipPos;
        visual.position.copy(displayPos);
        visual.quaternion.copy(this.activeCamera.quaternion);

        const hitMesh = visual.userData.hitMesh as THREE.Mesh | undefined;
        if (hitMesh) {
          hitMesh.scale.setScalar(this.computeWorldScaleForMinPixels(displayPos, 0.015, 24));
        }

        if (tipLine) {
          const isFingerSelected =
            st.selection?.kind === 'fingerIK' &&
            st.selection.characterId === rt.id &&
            st.selection.side === side &&
            st.selection.finger === finger;
          const stretchDist = chain.tipPos.distanceTo(displayPos);
          if (stretchDist > 0.002 || isFingerSelected) {
            const anchorStart = stretchDist > 0.002 ? chain.tipPos : chain.p3;
            const posAttr = tipLine.geometry.getAttribute('position') as THREE.BufferAttribute;
            posAttr.setXYZ(0, anchorStart.x, anchorStart.y, anchorStart.z);
            posAttr.setXYZ(1, displayPos.x, displayPos.y, displayPos.z);
            posAttr.needsUpdate = true;
            tipLine.computeLineDistances();
            tipLine.visible = true;
          } else {
            tipLine.visible = false;
          }
        }
      }

      // Shared palm landmarks for both IK spread diamond and FK palm/metacarpal boxes
      const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
      const handBone = rt.humanoidRig.getBone(prefix);
      const idxBone = rt.humanoidRig.getBone(`${prefix}Index1`);
      const pnkBone = rt.humanoidRig.getBone(`${prefix}Pinky1`);

      let handP: THREE.Vector3 | null = null;
      let idxP: THREE.Vector3 | null = null;
      let pnkP: THREE.Vector3 | null = null;
      let outward: THREE.Vector3 | null = null;
      let forward: THREE.Vector3 | null = null;

      if (handBone && idxBone && pnkBone) {
        handP = handBone.getWorldPosition(new THREE.Vector3());
        idxP = idxBone.getWorldPosition(new THREE.Vector3());
        pnkP = pnkBone.getWorldPosition(new THREE.Vector3());
        const out = pnkP.clone().sub(idxP);
        const midKnuckle = idxP.clone().add(pnkP).multiplyScalar(0.5);
        const fwd = midKnuckle.sub(handP);
        if (out.lengthSq() > 1e-6 && fwd.lengthSq() > 1e-6) {
          outward = out.normalize();
          forward = fwd.normalize();
        }
      }

      // 2. IK floating spread diamond handle + dotted tether outside outer palm edge
      const spreadGroup = rt.handSpreadMeshes.get(side);
      const tether = rt.handSpreadTethers.get(side);
      if (spreadGroup) {
        if (!showIKFingers || !handP || !idxP || !pnkP || !outward || !forward) {
          spreadGroup.visible = false;
          if (tether) tether.visible = false;
        } else {
          spreadGroup.visible = true;
          // Y axis always aligns with +outward so dragging away from palm consistently opens spread
          const yAxis = outward.clone().normalize();
          const zAxis = new THREE.Vector3().crossVectors(forward, yAxis);
          if (zAxis.lengthSq() < 1e-6) zAxis.set(0, 0, 1);
          zAxis.normalize();
          const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
          const m4 = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
          spreadGroup.quaternion.setFromRotationMatrix(m4);

          let spreadVal = 0;
          if (
            this.activeSpreadDrag &&
            this.activeSpreadDrag.charId === rt.id &&
            this.activeSpreadDrag.side === side
          ) {
            spreadVal = this.activeSpreadDrag.palmSpread;
          } else if (char) {
            spreadVal = THREE.MathUtils.clamp(
              char.hands[side].palmSpread ??
                (char.hands[side].spread.index - char.hands[side].spread.pinky) / 1.4,
              -1,
              1
            );
          }

          const palmEdge = handP.clone().lerp(pnkP, 0.56);
          const anchor = palmEdge
            .clone()
            .addScaledVector(outward, 0.044 + spreadVal * 0.012);
          spreadGroup.position.copy(anchor);

          const hitMesh = spreadGroup.userData.hitMesh as THREE.Mesh | undefined;
          if (hitMesh) {
            hitMesh.scale.setScalar(this.computeWorldScaleForMinPixels(anchor, 0.022, 22));
          }

          if (tether) {
            const tetherStart = palmEdge.clone().addScaledVector(outward, 0.008);
            const posAttr = tether.geometry.getAttribute('position') as THREE.BufferAttribute;
            posAttr.setXYZ(0, tetherStart.x, tetherStart.y, tetherStart.z);
            posAttr.setXYZ(1, anchor.x, anchor.y, anchor.z);
            posAttr.needsUpdate = true;
            tether.computeLineDistances();
            tether.visible = true;
          }
        }
      }

      // 3. FK translucent Palm box & 4 inner metacarpal ray boxes
      const palmBox = rt.palmBoxMeshes.get(side);
      const { bones: rayBones, hasExplicitMetacarpals } = resolvePalmRayBones(rt.humanoidRig, side);
      if (palmBox) {
        if (!showFKPalm || !handP || !idxP || !pnkP || !outward || !forward) {
          palmBox.visible = false;
        } else {
          const frame = computeHandPalmFrame(rt.humanoidRig, side);
          const liveWidth = Math.max(idxP.distanceTo(pnkP) * 1.05, frame.handWidth * 1.02);
          const knuckleMid = idxP.clone().lerp(pnkP, 0.5);
          const spanLen = handP.distanceTo(knuckleMid);
          const boxLen = Math.max(spanLen * 0.42, 0.022);
          const boxThick = Math.max(frame.handWidth * 0.28, 0.016);

          const normal = new THREE.Vector3().crossVectors(forward, outward);
          if (normal.lengthSq() < 1e-6) normal.set(0, 1, 0);
          normal.normalize();
          const acrossOrtho = new THREE.Vector3().crossVectors(normal, forward).normalize();
          const boxMat = new THREE.Matrix4().makeBasis(acrossOrtho, normal, forward);

          palmBox.position.copy(handP).lerp(knuckleMid, hasExplicitMetacarpals ? 0.36 : 0.44);
          palmBox.quaternion.setFromRotationMatrix(boxMat);
          palmBox.scale.set(liveWidth, boxThick, boxLen);
          palmBox.visible = true;

          const palmHit = palmBox.userData.hitMesh as THREE.Mesh | undefined;
          if (palmHit) {
            palmHit.scale.set(0.95, 1.08, 0.95);
          }
        }
      }

      for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
        const rayBox = rt.palmBoneMeshes.get(`${side}:${ray}`);
        if (!rayBox) continue;
        const k1Bone = rt.humanoidRig.getBone(`${prefix}${FINGER_CAPITALIZED[ray]}1`);
        const rayBone = rayBones[ray];
        if (!showFKPalm || !handP || !k1Bone || !rayBone || !outward || !forward) {
          rayBox.visible = false;
          continue;
        }

        const frame = computeHandPalmFrame(rt.humanoidRig, side);
        const k1Pos = k1Bone.getWorldPosition(new THREE.Vector3());
        let segStart: THREE.Vector3;
        let segEnd: THREE.Vector3;
        if (hasExplicitMetacarpals && rayBone !== k1Bone) {
          const mPos = rayBone.getWorldPosition(new THREE.Vector3());
          segStart = mPos.clone().lerp(k1Pos, 0.35);
          segEnd = k1Pos.clone();
        } else {
          segStart = handP.clone().lerp(k1Pos, 0.68);
          segEnd = handP.clone().lerp(k1Pos, 0.98);
        }

        const segVec = segEnd.clone().sub(segStart);
        const segLen = Math.max(segVec.length(), 0.016);
        const segDir = segVec.lengthSq() > 1e-8 ? segVec.normalize() : forward.clone();

        const normal = new THREE.Vector3().crossVectors(segDir, outward);
        if (normal.lengthSq() < 1e-6) normal.set(0, 1, 0);
        normal.normalize();
        const sideDir = new THREE.Vector3().crossVectors(normal, segDir).normalize();
        const rMat = new THREE.Matrix4().makeBasis(sideDir, normal, segDir);

        rayBox.position.copy(segStart).lerp(segEnd, 0.5);
        rayBox.quaternion.setFromRotationMatrix(rMat);
        rayBox.scale.set(
          Math.max(frame.handWidth * 0.21, 0.011),
          Math.max(frame.handWidth * 0.26, 0.014),
          segLen
        );
        rayBox.visible = true;
      }
    }

    const showLimits = Boolean(st.anatomicalLimits);
    const limitSet = showLimits ? new Set(st.limitHitBones) : new Set<string>();
    for (const [boneName, handle] of rt.jointHandleMeshes) {
      const bone = rt.bonesByName.get(boneName);
      if (!bone) continue;
      bone.getWorldPosition(_vec3);
      handle.position.copy(_vec3);

      const isFinger = Boolean(handle.userData.isFinger);
      const side = handle.userData.side as 'left' | 'right' | 'center' | undefined;
      const hideFingerInIK =
        showIK && isFinger && ((side === 'left' && leftArmIK) || (side === 'right' && rightArmIK));
      handle.visible = showJoints && !hideFingerInIK;

      const isSel =
        st.selection?.kind === 'bone' &&
        st.selection.characterId === rt.id &&
        st.selection.boneName === boneName;
      const state: 'default' | 'selected' | 'limit' =
        showLimits && limitSet.has(boneName)
          ? 'limit'
          : isSel
            ? 'selected'
            : 'default';
      this.applyJointHandleVisuals(handle, state);
    }

    if (char) {
      const ikKeyToLimb: Partial<
        Record<IKTargetKey, 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg'>
      > = {
        leftHand: 'leftArm',
        leftElbowPole: 'leftArm',
        rightHand: 'rightArm',
        rightElbowPole: 'rightArm',
        leftFoot: 'leftLeg',
        leftKneePole: 'leftLeg',
        rightFoot: 'rightLeg',
        rightKneePole: 'rightLeg',
      };

      const poleToLimb: Record<
        'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole',
        { limb: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg'; jointSlot: string }
      > = {
        leftElbowPole: { limb: 'leftArm', jointSlot: 'LeftForeArm' },
        rightElbowPole: { limb: 'rightArm', jointSlot: 'RightForeArm' },
        leftKneePole: { limb: 'leftLeg', jointSlot: 'LeftLeg' },
        rightKneePole: { limb: 'rightLeg', jointSlot: 'RightLeg' },
      };

      const draggedTargetKey =
        this.isDraggingGizmo &&
        st.selection?.kind === 'ik' &&
        st.selection.characterId === rt.id
          ? st.selection.targetKey
          : null;
      const dragIK =
        this.activeDragIK && this.activeDragIK.charId === rt.id ? this.activeDragIK : null;
      const isIsolatedLimbDrag =
        dragIK !== null &&
        dragIK.targetKey !== 'hips' &&
        dragIK.targetKey !== 'chest' &&
        dragIK.targetKey !== 'head';
      const activeLimb = draggedTargetKey ? ikKeyToLimb[draggedTargetKey] : undefined;
      const mirrorLimb = dragIK?.mirrorKey ? ikKeyToLimb[dragIK.mirrorKey] : undefined;

      for (const [key, mesh] of rt.ikHandleMeshes) {
        const limbForHandle = ikKeyToLimb[key];
        const limbActive = !limbForHandle || (char.ik.limbBlend[limbForHandle] ?? 1) > 0.01;
        mesh.visible = showIK && limbActive;

        const ikHitMesh = mesh.userData.hitMesh as THREE.Mesh | undefined;
        if (ikHitMesh && mesh.visible) {
          const baseRadius = (mesh.userData.baseHitRadius as number) ?? 0.034;
          ikHitMesh.scale.setScalar(
            this.computeWorldScaleForMinPixels(mesh.position, baseRadius, 28)
          );
        }

        // Always keep Hips, Chest, and unpinned limb handles locked to live skeleton bones
        // (even during another controller's drag or after applying a pose/slider)
        if (key === 'hips' && draggedTargetKey !== 'hips') {
          const hipsBone = rt.humanoidRig.getBone('Hips');
          if (hipsBone) {
            hipsBone.getWorldPosition(_vec3);
            mesh.position.copy(_vec3);
            const hipsRest = rt.humanoidRig.restPose.get(hipsBone.name);
            if (hipsRest) {
              extractWorldRotationQuat(hipsBone, _quatB);
              _quatC.copy(hipsRest.worldQuaternion).invert();
              mesh.quaternion.copy(_quatB.multiply(_quatC)).normalize();
            } else {
              extractWorldRotationQuat(rt.rootGroup, mesh.quaternion);
            }
          }
        } else if (key === 'chest' && draggedTargetKey !== 'chest') {
          const sp2Bone = rt.humanoidRig.getBone('Spine2') ?? rt.humanoidRig.getBone('Spine1');
          if (sp2Bone) {
            sp2Bone.getWorldPosition(_vec3);
            mesh.position.copy(_vec3);
            const spRest = rt.humanoidRig.restPose.get(sp2Bone.name);
            if (spRest) {
              extractWorldRotationQuat(sp2Bone, _quatB);
              _quatC.copy(spRest.worldQuaternion).invert();
              mesh.quaternion.copy(_quatB.multiply(_quatC)).normalize();
            } else {
              extractWorldRotationQuat(rt.rootGroup, mesh.quaternion);
            }
          }
        } else if (
          isIsolatedLimbDrag &&
          limbForHandle !== activeLimb &&
          limbForHandle !== mirrorLimb
        ) {
          // Still keep unrelated foot cages glued to their live foot bones
          if (key === 'leftFoot' || key === 'rightFoot') {
            const toeBox = rt.footToeBoxes.get(key);
            const footBone = rt.humanoidRig.getBone(key === 'leftFoot' ? 'LeftFoot' : 'RightFoot');
            const toeBone = rt.humanoidRig.getBone(
              key === 'leftFoot' ? 'LeftToeBase' : 'RightToeBase'
            );
            if (toeBox && footBone && toeBone) {
              footBone.getWorldPosition(_vec3);
              toeBone.getWorldPosition(_vec3B);
              const fwd = _vec3B.clone().sub(_vec3);
              const len = Math.max(0.08, fwd.length());
              fwd.normalize();
              extractWorldRotationQuat(footBone, _quatB);
              const footUp = new THREE.Vector3(0, 1, 0).applyQuaternion(_quatB);
              if (Math.abs(footUp.dot(fwd)) > 0.92) footUp.set(0, 1, 0);
              const right = new THREE.Vector3().crossVectors(footUp, fwd).normalize();
              const upOrtho = new THREE.Vector3().crossVectors(fwd, right).normalize();
              const basis = new THREE.Matrix4().makeBasis(right, upOrtho, fwd);
              toeBox.position.copy(_vec3).add(_vec3B).multiplyScalar(0.5);
              toeBox.quaternion.setFromRotationMatrix(basis);
              toeBox.scale.set(1, 1, len);
              toeBox.visible = mesh.visible;
            }
          }
          continue;
        }

        const targetsSource = dragIK ? dragIK.targets : char.ik.targets;
        const effSource = dragIK ? dragIK.effectorRotations : char.ik.effectorRotations;

        // Poles dynamically follow the live limb bend unless actively being dragged
        if (key in poleToLimb) {
          const pKey = key as keyof typeof poleToLimb;
          const polePos =
            draggedTargetKey === pKey && targetsSource[pKey]
              ? targetsSource[pKey]
              : computePoleTargetPosition(rt, poleToLimb[pKey].limb);
          mesh.position.set(polePos[0], polePos[1], polePos[2]);
        } else if (key === 'hips' || key === 'chest') {
          // Already synced from live bone above (unless actively dragged)
        } else if (draggedTargetKey !== key) {
          const isEff =
            key === 'leftHand' ||
            key === 'rightHand' ||
            key === 'leftFoot' ||
            key === 'rightFoot';
          const isMirroredTarget = Boolean(dragIK?.mirrorKey === key);
          const isPinnedEff = isEff && Boolean(char.ik.pinned[key]);
          if (isEff && !isPinnedEff && !isMirroredTarget) {
            // Unpinned effectors follow their live bone world position so controllers never float behind
            const slotMap: Record<'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot', string> = {
              leftHand: 'LeftHand',
              rightHand: 'RightHand',
              leftFoot: 'LeftFoot',
              rightFoot: 'RightFoot',
            };
            const bone = rt.humanoidRig.getBone(slotMap[key]);
            if (bone) {
              bone.getWorldPosition(_vec3);
              mesh.position.copy(_vec3);
            }
          } else {
            const pos = targetsSource[key];
            if (pos) {
              mesh.position.set(pos[0], pos[1], pos[2]);
            }
          }
        }

        if (ikHitMesh && mesh.visible) {
          const baseRadius = (mesh.userData.baseHitRadius as number) ?? 0.034;
          ikHitMesh.scale.setScalar(
            this.computeWorldScaleForMinPixels(mesh.position, baseRadius, 28)
          );
        }

        if (
          key === 'leftHand' ||
          key === 'rightHand' ||
          key === 'leftFoot' ||
          key === 'rightFoot'
        ) {
          if (draggedTargetKey !== key) {
            const isMirroredTarget = Boolean(dragIK?.mirrorKey === key);
            if (!char.ik.pinned[key] && !isMirroredTarget) {
              const slotMap: Record<'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot', string> = {
                leftHand: 'LeftHand',
                rightHand: 'RightHand',
                leftFoot: 'LeftFoot',
                rightFoot: 'RightFoot',
              };
              const bone = rt.humanoidRig.getBone(slotMap[key]);
              if (bone) {
                extractWorldRotationQuat(bone, mesh.quaternion);
              }
            } else {
              const rot = effSource[key];
              mesh.quaternion.set(rot[0], rot[1], rot[2], rot[3]);
            }
          }
          const isPinned = char.ik.pinned[key];
          mesh.scale.setScalar(isPinned ? 1.12 : 1.0);
          const halo = mesh.userData.pinHalo as THREE.Object3D | undefined;
          if (halo) {
            halo.visible = Boolean(isPinned);
          }

          // Align modern foot cage 1:1 with footBone -> toeBone AND preserve foot roll/tilt from footBone up vector
          if (key === 'leftFoot' || key === 'rightFoot') {
            const toeBox = rt.footToeBoxes.get(key);
            const footBone = rt.humanoidRig.getBone(key === 'leftFoot' ? 'LeftFoot' : 'RightFoot');
            const toeBone = rt.humanoidRig.getBone(
              key === 'leftFoot' ? 'LeftToeBase' : 'RightToeBase'
            );
            if (toeBox && footBone && toeBone) {
              footBone.getWorldPosition(_vec3);
              toeBone.getWorldPosition(_vec3B);
              const fwd = _vec3B.clone().sub(_vec3);
              const len = Math.max(0.08, fwd.length());
              fwd.normalize();
              extractWorldRotationQuat(footBone, _quatB);
              const footUp = new THREE.Vector3(0, 1, 0).applyQuaternion(_quatB);
              if (Math.abs(footUp.dot(fwd)) > 0.92) {
                footUp.set(0, 1, 0);
              }
              const right = new THREE.Vector3().crossVectors(footUp, fwd).normalize();
              const upOrtho = new THREE.Vector3().crossVectors(fwd, right).normalize();
              const basis = new THREE.Matrix4().makeBasis(right, upOrtho, fwd);

              toeBox.position.copy(_vec3).add(_vec3B).multiplyScalar(0.5);
              toeBox.quaternion.setFromRotationMatrix(basis);
              toeBox.scale.set(1, 1, len);
              toeBox.visible = mesh.visible;
            }
          }
        } else if (key === 'head') {
          // Keep look-at reticle oriented toward the active camera so crosshairs stay crisp
          mesh.quaternion.copy(this.activeCamera.quaternion);
        }

        // Update Pin Halo visibility for all pinnable major controllers (hands, feet, hips, chest, head)
        const halo = mesh.userData.pinHalo as THREE.Object3D | undefined;
        if (halo) {
          const effPinned =
            (key === 'leftHand' || key === 'rightHand' || key === 'leftFoot' || key === 'rightFoot') &&
            Boolean(char.ik.pinned[key]);
          const jointPinned = Boolean(char.ik.pinnedJoints?.includes(key));
          halo.visible = effPinned || jointPinned;
        }
      }

      // Update dashed pole lines
      for (const [poleKey, line] of rt.poleLines) {
        const info = poleToLimb[poleKey];
        const poleMesh = rt.ikHandleMeshes.get(poleKey);
        const jointBone = rt.humanoidRig.getBone(info.jointSlot);
        const lineVis = Boolean(poleMesh?.visible && jointBone);
        line.visible = lineVis;
        if (lineVis && poleMesh && jointBone) {
          jointBone.getWorldPosition(_vec3);
          const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
          posAttr.setXYZ(0, _vec3.x, _vec3.y, _vec3.z);
          posAttr.setXYZ(1, poleMesh.position.x, poleMesh.position.y, poleMesh.position.z);
          posAttr.needsUpdate = true;
          line.computeLineDistances();
        }
      }
    }

    // Center of Mass + Support Polygon visual indicator (always live during any Autopose drag)
    const isAutoposeMode = useSettingsStore.getState().posingMode === 'autopose';
    const isAutoposeBalDrag =
      isAutoposeMode &&
      autoposeController.isDragging() &&
      autoposeController.getActiveSession()?.characterId === rt.id;
    const showCom = st.display.showCenterOfMass || isAutoposeBalDrag;
    rt.comIndicatorGroup.visible = showCom;
    if (showCom) {
      const com = computeCharacterCenterOfMass(rt, _vec3);
      const hull = isAutoposeMode
        ? getGroundedSupportPolygonPoints(rt)
        : computeSupportPolygonPoints(rt);
      const balanced = isPointInsideSupportPolygon(com.x, com.z, hull);

      rt.comDotMesh.position.set(com.x, 0.006, com.z);
      rt.comDotMesh.material = balanced ? this.matComBalanced : this.matComOffBalance;
      const comRing = rt.comDotMesh.userData.ring as THREE.LineLoop | undefined;
      if (comRing) {
        comRing.material = balanced ? this.matComLineBalanced : this.matComLineOffBalance;
      }

      const plumbAttr = rt.comPlumbLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      plumbAttr.setXYZ(0, com.x, com.y, com.z);
      plumbAttr.setXYZ(1, com.x, 0.006, com.z);
      plumbAttr.needsUpdate = true;
      rt.comPlumbLine.material = balanced ? this.matComLineBalanced : this.matComLineOffBalance;

      if (hull.length >= 3) {
        rt.supportPolyLine.visible = true;
        const polyAttr = rt.supportPolyLine.geometry.getAttribute(
          'position'
        ) as THREE.BufferAttribute;
        const polyCount = Math.min(hull.length, polyAttr.count);
        for (let i = 0; i < polyCount; i++) {
          polyAttr.setXYZ(i, hull[i].x, hull[i].y, hull[i].z);
        }
        polyAttr.needsUpdate = true;
        rt.supportPolyLine.geometry.setDrawRange(0, polyCount);
        rt.supportPolyLine.material = balanced ? this.matComLineBalanced : this.matComLineOffBalance;
      } else {
        rt.supportPolyLine.visible = false;
      }
    }

    this.syncGizmoPoseFromSelection();
    this.updateHandleHighlights(this.lastHoveredObj);
    this.syncAllSkinWeightHighlightUniforms();
  }

  private updateHandleHighlights(hoveredObj: THREE.Object3D | null): void {
    const st = useStudioStore.getState();
    const showLimits = Boolean(st.anatomicalLimits);
    const limitSet = showLimits ? new Set(st.limitHitBones) : new Set<string>();

    for (const rt of this.characterRuntimes.values()) {
      const char = st.characters.find((c) => c.id === rt.id);

      // Joint handles
      for (const [boneName, handle] of rt.jointHandleMeshes) {
        const isSel =
          st.selection?.kind === 'bone' &&
          st.selection.characterId === rt.id &&
          st.selection.boneName === boneName;
        const isHov = hoveredObj === handle;
        const state: 'default' | 'selected' | 'hovered' | 'limit' =
          showLimits && limitSet.has(boneName)
            ? 'limit'
            : isSel
              ? 'selected'
              : isHov
                ? 'hovered'
                : 'default';
        this.applyJointHandleVisuals(handle, state);
        handle.scale.setScalar(isHov ? 1.18 : isSel ? 1.12 : 1.0);
      }

      // Root controller ground compass
      const isRootSel =
        st.selection?.kind === 'characterRoot' && st.selection.characterId === rt.id;
      this.applyRootHandleVisuals(
        rt.rootHandleMesh,
        isRootSel ? 'selected' : hoveredObj === rt.rootHandleMesh ? 'hovered' : 'default'
      );

      // Precision fingertip IK controllers
      for (const visual of rt.fingerCurlMeshes.values()) {
        const finger = visual.userData.finger as FingerName | undefined;
        const side = visual.userData.side as HandSide | undefined;
        const ring = visual.userData.ring as THREE.LineSegments | THREE.LineLoop | undefined;
        const isSelected =
          st.selection?.kind === 'fingerIK' &&
          st.selection.characterId === rt.id &&
          st.selection.side === side &&
          st.selection.finger === finger;
        const isHovered = hoveredObj === visual;
        if (finger) {
          visual.material = isHovered
            ? this.matFingerCurlFillHoverByName[finger]
            : this.matFingerCurlFillByName[finger];
          if (ring) {
            ring.material = isSelected
              ? this.matFingerCurlSelectedRing
              : this.matFingerCurlRingByName[finger];
          }
        }
        visual.scale.setScalar(isHovered ? 1.28 : isSelected ? 1.15 : 1.0);
      }

      // Hand spread dual-wing chevron handle
      for (const group of rt.handSpreadMeshes.values()) {
        const outline = group.userData.outline as THREE.LineLoop | undefined;
        const fill = group.userData.fill as THREE.Mesh | undefined;
        const isHovered = hoveredObj === group;
        if (outline) {
          outline.material = isHovered ? this.matSpreadOutlineHover : this.matSpreadOutline;
        }
        if (fill) {
          fill.material = isHovered ? this.matSpreadFillHover : this.matSpreadFill;
        }
        group.scale.setScalar(isHovered ? 1.18 : 1.0);
      }

      // Chamfered Palm saddle
      for (const [side, box] of rt.palmBoxMeshes) {
        const isSel =
          st.selection?.kind === 'palm' &&
          st.selection.characterId === rt.id &&
          st.selection.side === side;
        const isHovered = hoveredObj === box;
        const boxEdge = box.userData.boxEdge as THREE.LineSegments | undefined;
        box.material = isSel
          ? this.matPalmBoxFillSelected
          : isHovered
            ? this.matPalmBoxFillHover
            : this.matPalmBoxFill;
        if (boxEdge) {
          boxEdge.material = isSel
            ? this.matPalmBoxLineSelected
            : isHovered
              ? this.matPalmBoxLineHover
              : this.matPalmBoxLine;
        }
      }

      // Individual Chamfered Metacarpal ray bars
      for (const rayBox of rt.palmBoneMeshes.values()) {
        const side = rayBox.userData.side as HandSide;
        const boneName = rayBox.userData.boneName as string;
        const isSel =
          st.selection?.kind === 'bone' &&
          st.selection.characterId === rt.id &&
          st.selection.boneName === boneName;
        const isHovered = hoveredObj === rayBox;
        const rayEdge = rayBox.userData.rayEdge as THREE.LineSegments | undefined;
        if (rayEdge) {
          rayEdge.material = isSel
            ? this.matPalmBoneLineSelected
            : isHovered
              ? this.matPalmBoneLineHover
              : side === 'left'
                ? this.matPalmBoneLineLeft
                : this.matPalmBoneLineRight;
        }
      }

      // IK handles & contoured foot stirrups: responsive hover & selection feedback
      for (const [key, mesh] of rt.ikHandleMeshes) {
        const isSel =
          st.selection?.kind === 'ik' &&
          st.selection.characterId === rt.id &&
          st.selection.targetKey === key;
        const isHov = hoveredObj === mesh;

        const isEff =
          key === 'leftHand' || key === 'rightHand' || key === 'leftFoot' || key === 'rightFoot';
        const isPinned = isEff && Boolean(char?.ik.pinned[key as 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot']);
        const baseScale = isPinned ? 1.12 : 1.0;
        mesh.scale.setScalar(baseScale * (isHov ? 1.08 : isSel ? 1.04 : 1.0));

        const visualLines = mesh.userData.visualLines as Array<THREE.Line | THREE.LineLoop | THREE.LineSegments> | undefined;
        const defaultLineMat = mesh.userData.defaultLineMat as THREE.LineBasicMaterial | undefined;
        if (visualLines && defaultLineMat) {
          const nextLineMat = isSel
            ? this.matIKSelectedLine
            : isHov
              ? this.matIKHoverLine
              : defaultLineMat;
          for (const l of visualLines) l.material = nextLineMat;
        }

        const visualCores = mesh.userData.visualCores as THREE.Mesh[] | undefined;
        const defaultCoreMat = mesh.userData.defaultCoreMat as THREE.MeshBasicMaterial | undefined;
        if (visualCores && defaultCoreMat) {
          const nextCoreMat = isSel
            ? this.matIKSelectedCore
            : isHov
              ? this.matIKHoverCore
              : defaultCoreMat;
          for (const c of visualCores) c.material = nextCoreMat;
        }

        const toeBox = mesh.userData.footToeBox as THREE.Mesh | undefined;
        if (toeBox) {
          const defSole = toeBox.userData.defaultSoleMat as THREE.MeshBasicMaterial | undefined;
          const defRoll = toeBox.userData.defaultRollMat as THREE.LineBasicMaterial | undefined;
          const defHeel = toeBox.userData.defaultHeelMat as THREE.LineBasicMaterial | undefined;
          const footCage = toeBox.userData.footCage as THREE.LineSegments | undefined;
          const pitchArc = toeBox.userData.pitchArc as THREE.Line | undefined;
          const heelPivot = toeBox.userData.heelPivot as THREE.LineSegments | undefined;
          if (defSole) {
            toeBox.material = isSel ? this.matIKSelectedCore : isHov ? this.matIKHoverCore : defSole;
          }
          if (footCage && defRoll) {
            footCage.material = isSel ? this.matIKSelectedLine : isHov ? this.matIKHoverLine : defRoll;
          }
          if (pitchArc && defRoll) {
            pitchArc.material = isSel ? this.matIKSelectedLine : isHov ? this.matIKHoverLine : defRoll;
          }
          if (heelPivot && defHeel) {
            heelPivot.material = isSel ? this.matIKSelectedLine : isHov ? this.matIKHoverLine : defHeel;
          }
        }
      }
    }
  }

  private getGizmoModeFromTool(tool: string): BlenderGizmoMode {
    if (tool === 'move') return 'move';
    if (tool === 'rotate') return 'rotate';
    if (tool === 'both') return 'both';
    return 'none';
  }

  private syncGizmoPoseFromSelection(): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (!sel || isSelectionLocked(sel, st)) return;

    if (sel.kind === 'bone') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const bone = rt?.bonesByName.get(sel.boneName);
      if (rt && bone) {
        bone.getWorldPosition(_vec3);
        extractWorldRotationQuat(bone, _quat);
        this.blenderGizmo.updatePose(_vec3, _quat);
      }
    } else if (sel.kind === 'palm') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const box = rt?.palmBoxMeshes.get(sel.side);
      if (box) {
        this.blenderGizmo.updatePose(box.position, box.quaternion);
      }
    } else if (sel.kind === 'fingerIK') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const tipMesh = rt?.fingerCurlMeshes.get(`${sel.side}:${sel.finger}`);
      if (tipMesh) {
        _quat.identity();
        this.blenderGizmo.updatePose(tipMesh.position, _quat);
      }
    } else if (sel.kind === 'ik') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const handle = rt?.ikHandleMeshes.get(sel.targetKey);
      if (handle) {
        handle.getWorldPosition(_vec3);
        handle.getWorldQuaternion(_quat);
        this.blenderGizmo.updatePose(_vec3, _quat);
      }
    } else if (sel.kind === 'characterRoot') {
      const rt = this.characterRuntimes.get(sel.characterId);
      if (rt) {
        rt.rootGroup.getWorldPosition(_vec3);
        rt.rootGroup.getWorldQuaternion(_quat);
        this.blenderGizmo.updatePose(_vec3, _quat);
      }
    } else if (sel.kind === 'light') {
      const lr = this.lightRuntimes.get(sel.lightId);
      if (lr) {
        this.blenderGizmo.updatePose(lr.gizmoProxy.position, lr.gizmoProxy.quaternion);
      }
    } else if (sel.kind === 'renderCamera') {
      this.blenderGizmo.updatePose(
        this.renderCameraHelperGroup.position,
        this.renderCameraHelperGroup.quaternion
      );
    } else if (sel.kind === 'prop') {
      const pr = this.propRuntimes.get(sel.propId);
      if (pr) {
        pr.rootGroup.updateWorldMatrix(true, false);
        pr.rootGroup.getWorldPosition(_vec3);
        pr.rootGroup.getWorldQuaternion(_quat);
        this.blenderGizmo.updatePose(_vec3, _quat);
        this.syncSelectedPropOutline();
      }
    } else if (sel.kind === 'referencePlane') {
      this.blenderGizmo.updatePose(
        this.referencePlaneGroup.position,
        this.referencePlaneGroup.quaternion
      );
    }
  }

  private syncHybridIndicator(
    rt: CharacterRuntime,
    desc: HybridChainDescriptor,
    isDragging: boolean
  ): void {
    if (!this.hybridIndicatorGroup) return;
    if (
      !computeHybridTargetAndAnchor(
        rt,
        desc,
        this.hybridTargetScratch,
        this.hybridAnchorScratch
      )
    ) {
      this.hybridIndicatorGroup.visible = false;
      return;
    }

    const posAttr = this.hybridAnchorLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(
      0,
      this.hybridAnchorScratch.x,
      this.hybridAnchorScratch.y,
      this.hybridAnchorScratch.z
    );
    posAttr.setXYZ(
      1,
      this.hybridTargetScratch.x,
      this.hybridTargetScratch.y,
      this.hybridTargetScratch.z
    );
    posAttr.needsUpdate = true;

    this.hybridTargetDot.position.copy(this.hybridTargetScratch);
    this.hybridTargetRing.position.copy(this.hybridTargetScratch);
    this.hybridTargetRing.quaternion.copy(this.activeCamera.quaternion);
    const scale = this.computeWorldScaleForMinPixels(
      this.hybridTargetScratch,
      0.011,
      isDragging ? 13 : 10
    );
    this.hybridTargetDot.scale.setScalar(scale);
    this.hybridTargetRing.scale.setScalar(scale * (isDragging ? 1.18 : 1.0));

    const dotMat = this.hybridTargetDot.material as THREE.MeshBasicMaterial;
    const lineMat = this.hybridAnchorLine.material as THREE.LineBasicMaterial;
    dotMat.color.set(isDragging ? '#ffb84d' : '#ff9500');
    dotMat.opacity = isDragging ? 1.0 : 0.88;
    lineMat.opacity = isDragging ? 0.8 : 0.5;
    this.hybridIndicatorGroup.visible = true;
  }

  private syncHybridIndicatorFromSelection(): void {
    if (!this.hybridIndicatorGroup) return;
    if (this.activeHybridPress) {
      const rt = this.characterRuntimes.get(this.activeHybridPress.characterId);
      if (rt) {
        this.syncHybridIndicator(rt, this.activeHybridPress.desc, this.activeHybridPress.moved);
        return;
      }
    }
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (
      useSettingsStore.getState().posingMode === 'manual' &&
      sel?.kind === 'bone'
    ) {
      const rt = this.characterRuntimes.get(sel.characterId);
      if (rt && rt.rootGroup.visible) {
        const desc = resolveHybridChain(rt, sel.boneName);
        if (desc) {
          this.syncHybridIndicator(rt, desc, false);
          return;
        }
      }
    }
    this.hybridIndicatorGroup.visible = false;
  }

  public syncSelectionGizmo(): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    this.syncHybridIndicatorFromSelection();

    if (!sel || isSelectionLocked(sel, st)) {
      this.lastSelectionKey = '';
      this.blenderGizmo.setState({
        visible: false,
        mode: 'none',
        space: st.space,
        canTranslate: false,
        canRotate: false,
        rotationSnapRad: 0,
      });
      this.syncSelectedPropOutline();
      this.syncRenderCameraHelper();
      this.syncReferencePlaneFromStore();
      this.updateLightHelperSelection();
      this.syncAllSkinWeightHighlightUniforms();
      this.requestRender();
      return;
    }

    // Auto-default space only when switching selection target:
    // Global (world) for IK handles / root / lights / fingertip IK, Local for FK bone & palm rotation.
    const selKey =
      sel.kind === 'bone'
        ? `bone:${sel.characterId}:${sel.boneName}`
        : sel.kind === 'palm'
          ? `palm:${sel.characterId}:${sel.side}`
          : sel.kind === 'fingerIK'
            ? `fingerIK:${sel.characterId}:${sel.side}:${sel.finger}`
            : sel.kind === 'ik'
              ? `ik:${sel.characterId}:${sel.targetKey}`
              : sel.kind === 'light'
                ? `light:${sel.lightId}`
                : sel.kind === 'prop'
                  ? `prop:${sel.propId}`
                  : sel.kind === 'renderCamera'
                    ? 'renderCamera'
                    : sel.kind === 'referencePlane'
                      ? 'referencePlane'
                      : `root:${sel.characterId}`;

    let effectiveSpace = st.space;
    if (selKey !== this.lastSelectionKey) {
      this.lastSelectionKey = selKey;
      this.contextualTwistMode = false;
      this.contextualPoleMode = false;
      this.contextualFreeRotate = false;
      this.contextualHeadLookAt = false;
      effectiveSpace = sel.kind === 'bone' || sel.kind === 'palm' ? 'local' : 'world';
      if (st.space !== effectiveSpace) {
        st.setSpace(effectiveSpace);
      }
    }

    const mode = this.getGizmoModeFromTool(st.tool);
    const snapRad = st.angleSnap > 0 ? THREE.MathUtils.degToRad(st.angleSnap) : 0;

    let visible = false;
    let canTranslate = false;
    let canRotate = false;
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();

    const showRigOverlay = useSettingsStore.getState().showRigOverlay;
    const showAnyHandles =
      showRigOverlay || st.display.showJointHandles || st.display.showIKHandles;
    if (sel.kind === 'bone') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const bone = rt?.bonesByName.get(sel.boneName);
      const locked = isPartLocked(st.characters.find((c) => c.id === sel.characterId), sel.boneName);
      if (bone && rt && !locked && (showAnyHandles || this.contextualFreeRotate)) {
        rt.rootGroup.updateMatrixWorld(true);
        const slot = rt.humanoidRig.boneToSlot.get(bone.name);
        const canMoveBone =
          slot === 'Hips' ||
          slot === 'Spine' ||
          slot === 'Spine1' ||
          slot === 'Spine2' ||
          slot === 'LeftHand' ||
          slot === 'RightHand' ||
          slot === 'LeftFoot' ||
          slot === 'RightFoot' ||
          slot === 'LeftForeArm' ||
          slot === 'RightForeArm' ||
          slot === 'LeftLeg' ||
          slot === 'RightLeg';
        bone.getWorldPosition(pos);
        extractWorldRotationQuat(bone, quat);
        visible = true;
        canTranslate = showAnyHandles ? canMoveBone : false;
        canRotate = true;
      }
    } else if (sel.kind === 'palm') {
      // Palm overlay boxes removed so fingers remain easy to select.
      visible = false;
    } else if (sel.kind === 'fingerIK') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      const armLimb = sel.side === 'left' ? 'leftArm' : 'rightArm';
      const isSideIK = Boolean(char?.ik.enabled) && (char?.ik.limbBlend[armLimb] ?? 1) > 0.01;
      if (rt && char && isSideIK && (showRigOverlay || st.display.showIKHandles)) {
        const chain = getFingerChainGeometry(rt, sel.side, sel.finger);
        const p =
          this.activeFingerDragTarget.get(`${sel.characterId}:${sel.side}:${sel.finger}`) ??
          chain?.tipPos;
        if (p) {
          pos.copy(p);
          quat.identity();
          visible = true;
          canTranslate = true;
          canRotate = true;
        }
      }
    } else if (sel.kind === 'ik') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const handle = rt?.ikHandleMeshes.get(sel.targetKey);
      if (handle && (showRigOverlay || st.display.showIKHandles)) {
        handle.getWorldPosition(pos);
        handle.getWorldQuaternion(quat);
        visible = true;
        canTranslate = true;
        canRotate =
          sel.targetKey === 'hips' ||
          sel.targetKey === 'chest' ||
          sel.targetKey === 'leftHand' ||
          sel.targetKey === 'rightHand' ||
          sel.targetKey === 'leftFoot' ||
          sel.targetKey === 'rightFoot';
      }
    } else if (sel.kind === 'light') {
      const lr = this.lightRuntimes.get(sel.lightId);
      if (lr) {
        pos.copy(lr.gizmoProxy.position);
        quat.copy(lr.gizmoProxy.quaternion);
        visible = true;
        canTranslate = true;
        canRotate = false;
      }
    } else if (sel.kind === 'characterRoot') {
      const rt = this.characterRuntimes.get(sel.characterId);
      if (rt) {
        rt.rootGroup.getWorldPosition(pos);
        rt.rootGroup.getWorldQuaternion(quat);
        visible = true;
        canTranslate = true;
        canRotate = true;
      }
    } else if (sel.kind === 'prop') {
      const pr = this.propRuntimes.get(sel.propId);
      if (pr) {
        pr.rootGroup.updateWorldMatrix(true, false);
        pr.rootGroup.getWorldPosition(pos);
        pr.rootGroup.getWorldQuaternion(quat);
        visible = true;
        canTranslate = true;
        canRotate = true;
      }
    } else if (sel.kind === 'renderCamera') {
      if (st.display.showCameras && !st.camera.useRenderCamera) {
        this.syncRenderCameraHelper();
        pos.copy(this.renderCameraHelperGroup.position);
        quat.copy(this.renderCameraHelperGroup.quaternion);
        visible = true;
        canTranslate = true;
        canRotate = true;
      }
    } else if (sel.kind === 'referencePlane') {
      if (
        st.referenceImage.dataUrl &&
        st.referenceImage.visible &&
        st.referenceImage.mode === 'plane'
      ) {
        this.syncReferencePlaneFromStore();
        pos.copy(this.referencePlaneGroup.position);
        quat.copy(this.referencePlaneGroup.quaternion);
        visible = true;
        canTranslate = true;
        canRotate = true;
      }
    }

    const prefs = useSettingsStore.getState();
    let effectiveMode = mode;
    if (this.contextualFreeRotate && !showAnyHandles && sel.kind === 'bone') {
      effectiveMode = 'rotate';
    } else if (prefs.autoSwitchGizmoMode) {
      if (mode === 'move' && !canTranslate && canRotate) effectiveMode = 'rotate';
      else if (mode === 'rotate' && !canRotate && canTranslate) effectiveMode = 'move';
    }

    const translateAxes: [boolean, boolean, boolean] =
      prefs.filterGizmoAxes && !canTranslate ? [false, false, false] : [true, true, true];
    const rotateAxes: [boolean, boolean, boolean] =
      prefs.filterGizmoAxes && !canRotate ? [false, false, false] : [true, true, true];

    this.blenderGizmo.setState({
      visible,
      mode: effectiveMode,
      space: effectiveSpace,
      canTranslate,
      canRotate,
      translateAxes,
      rotateAxes,
      rotationSnapRad: snapRad,
      position: pos,
      quaternion: quat,
    });

    for (const rt of this.characterRuntimes.values()) {
      this.syncHandlesForRuntime(rt);
    }
    this.syncContextualOverlays();
    this.syncSelectedPropOutline();
    this.syncRenderCameraHelper();
    this.updateLightHelperSelection();
    this.syncAllSkinWeightHighlightUniforms();
    this.requestRender();
  }

  private syncSelectedPropOutline(): void {
    const st = useStudioStore.getState();
    if (!this.selectedPropBoxOutline) {
      const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
      this.selectedPropBoxOutline = new THREE.LineSegments(geo, this.selectedPropBoxMat);
      this.selectedPropBoxOutline.renderOrder = 932;
      this.selectedPropBoxOutline.raycast = () => {};
      this.selectedPropBoxOutline.visible = false;
      this.editorGroup.add(this.selectedPropBoxOutline);
    }
    const sel = st.selection;
    if (sel?.kind !== 'prop') {
      this.selectedPropBoxOutline.visible = false;
      return;
    }
    const pr = this.propRuntimes.get(sel.propId);
    if (!pr || !pr.rootGroup.visible || pr.localBox.isEmpty()) {
      this.selectedPropBoxOutline.visible = false;
      return;
    }
    pr.rootGroup.updateWorldMatrix(true, false);
    const localCenter = pr.localBox.getCenter(_vec3);
    const localSize = pr.localBox.getSize(_vec3B);
    const sharedProp = st.propDataMap[pr.dataId];
    const sx = sharedProp?.scale[0] ?? 1;
    const sy = sharedProp?.scale[1] ?? 1;
    const sz = sharedProp?.scale[2] ?? 1;
    const w = Math.max(0.04, localSize.x * Math.abs(sx));
    const h = Math.max(0.04, localSize.y * Math.abs(sy));
    const d = Math.max(0.04, localSize.z * Math.abs(sz));
    const worldCenter = new THREE.Vector3(
      localCenter.x * sx,
      localCenter.y * sy,
      localCenter.z * sz
    ).applyMatrix4(pr.rootGroup.matrixWorld);
    this.selectedPropBoxOutline.position.copy(worldCenter);
    pr.rootGroup.getWorldQuaternion(this.selectedPropBoxOutline.quaternion);
    this.selectedPropBoxOutline.scale.set(w, h, d);
    this.selectedPropBoxOutline.visible = true;
  }

  private beginActiveDrag(): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    this.activeDragIK = null;
    this.dragStartTargetsSnapshot = null;
    this.dragStartEffRotSnapshot = null;
    this.dragStartFingerCurlAxisLocal = null;
    this.dragStartFingerChildren = [];
    this.dragStartPalmQuats = {};
    this.activeFingerHookDraft = null;
    this.fingerIKGizmoDraggedTranslate = false;
    if (!sel || isSelectionLocked(sel, st)) return;

    if (sel.kind === 'bone') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const bone = rt?.bonesByName.get(sel.boneName);
      if (rt && bone) {
        rt.rootGroup.updateMatrixWorld(true);
        bone.getWorldPosition(this.dragStartObjWorldPos);
        extractWorldRotationQuat(bone, this.dragStartBoneWorldQ);
        this.dragStartObjWorldQuat.copy(this.dragStartBoneWorldQ);

        // Save upper arm world orientation when dragging shoulder so arm stays put (IK-like shrug)
        const slotName = rt.humanoidRig.boneToSlot.get(bone.name) ?? '';
        this.hasDragStartShoulderArmWorldQ = false;
        if (slotName === 'LeftShoulder' || slotName === 'RightShoulder') {
          const armSlot = slotName === 'LeftShoulder' ? 'LeftArm' : 'RightArm';
          const armBone = rt.humanoidRig.getBone(armSlot);
          if (armBone) {
            extractWorldRotationQuat(armBone, this.dragStartShoulderArmWorldQ);
            this.hasDragStartShoulderArmWorldQ = true;
          }
        }

        // Snapshot FK finger child phalanges so rotating a finger base/mid curls its children naturally
        const match = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)([12])$/.exec(slotName);
        if (match && rt.humanoidRig.hasFingers) {
          const side: HandSide = match[1] === 'Left' ? 'left' : 'right';
          const finger = match[2].toLowerCase() as FingerName;
          const phalanx = Number(match[3]) as 1 | 2;
          const baseAxis = getFingerBoneCurlAxisLocal(rt, side, finger, phalanx);
          if (baseAxis) {
            this.dragStartFingerLocalQuat.copy(bone.quaternion);
            this.dragStartFingerCurlAxisLocal = baseAxis;
            const prefix = `${match[1]}Hand${match[2]}`;
            const childSpecs: Array<{ p: 2 | 3; ratio: number }> =
              phalanx === 1
                ? [
                    { p: 2, ratio: 0.92 },
                    { p: 3, ratio: 0.78 },
                  ]
                : [{ p: 3, ratio: 0.85 }];
            for (const cs of childSpecs) {
              const childSlot = `${prefix}${cs.p}`;
              const childBone = rt.humanoidRig.getBone(childSlot);
              const childAxis = getFingerBoneCurlAxisLocal(rt, side, finger, cs.p);
              if (childBone && childAxis) {
                this.dragStartFingerChildren.push({
                  bone: childBone,
                  slotName: childSlot,
                  startLocalQuat: childBone.quaternion.clone(),
                  curlAxisLocal: childAxis,
                  ratio: cs.ratio,
                });
              }
            }
          }
        }
      }
      return;
    }

    if (sel.kind === 'palm') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const box = rt?.palmBoxMeshes.get(sel.side);
      if (rt && box) {
        rt.rootGroup.updateMatrixWorld(true);
        this.dragStartObjWorldPos.copy(box.position);
        this.dragStartObjWorldQuat.copy(box.quaternion);
        const { bones } = resolvePalmRayBones(rt.humanoidRig, sel.side);
        for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
          const b = bones[ray];
          if (b) this.dragStartPalmQuats[ray] = b.quaternion.clone();
        }
      }
      return;
    }

    if (sel.kind === 'fingerIK') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      if (rt && char) {
        this.cancelIKSnapAnimationsFor(
          rt.id,
          (a) => a.kind === 'fingerIK' && a.side === sel.side && a.finger === sel.finger
        );
        const oppSide: HandSide = sel.side === 'left' ? 'right' : 'left';
        const chain = getFingerChainGeometry(rt, sel.side, sel.finger);
        const oppChain = getFingerChainGeometry(rt, oppSide, sel.finger);
        this.dragStartFingerIKBaseQuats = chain
          ? {
              b1: chain.b1.quaternion.clone(),
              b2: chain.b2.quaternion.clone(),
              b3: chain.b3.quaternion.clone(),
            }
          : null;
        this.dragStartOppFingerIKBaseQuats = oppChain
          ? {
              b1: oppChain.b1.quaternion.clone(),
              b2: oppChain.b2.quaternion.clone(),
              b3: oppChain.b3.quaternion.clone(),
            }
          : null;
        const startPos =
          this.activeFingerDragTarget.get(`${sel.characterId}:${sel.side}:${sel.finger}`) ??
          chain?.tipPos;
        if (startPos) {
          this.dragStartObjWorldPos.copy(startPos);
          this.dragStartObjWorldQuat.identity();
          this.dragStartFingerHookRad =
            char.hands[sel.side].fingerHookAngles?.[sel.finger] ?? 0;

          const prefix = sel.side === 'left' ? 'LeftHand' : 'RightHand';
          const handBone = rt.humanoidRig.getBone(prefix);
          const handRest = handBone ? rt.humanoidRig.restPose.get(handBone.name) : undefined;
          const frame = computeHandPalmFrame(rt.humanoidRig, sel.side);
          const axisChar = computeFingerCurlAxisCharSpace(frame, sel.side, sel.finger, 3);
          if (handBone && handRest && axisChar) {
            extractWorldRotationQuat(handBone, _quat);
            _quatB.copy(handRest.worldQuaternion).invert();
            _quat.multiply(_quatB).normalize();
            this.dragStartFingerAxisWorld.copy(axisChar).applyQuaternion(_quat).normalize();
          } else {
            this.dragStartFingerAxisWorld.set(0, 0, 1);
          }
        }
      }
      return;
    }

    if (sel.kind === 'light') {
      const lr = this.lightRuntimes.get(sel.lightId);
      if (lr) {
        this.dragStartObjWorldPos.copy(lr.gizmoProxy.position);
        this.dragStartObjWorldQuat.copy(lr.gizmoProxy.quaternion);
      }
      return;
    }

    if (sel.kind === 'prop') {
      const pr = this.propRuntimes.get(sel.propId);
      if (pr) {
        pr.rootGroup.updateWorldMatrix(true, false);
        pr.rootGroup.getWorldPosition(this.dragStartObjWorldPos);
        pr.rootGroup.getWorldQuaternion(this.dragStartObjWorldQuat);
      }
      return;
    }

    if (sel.kind === 'renderCamera') {
      const rc = st.camera.renderCameraState;
      this.dragStartObjWorldPos.copy(this.renderCameraHelperGroup.position);
      this.dragStartObjWorldQuat.copy(this.renderCameraHelperGroup.quaternion);
      this.dragStartRenderCamDist = Math.max(
        0.5,
        new THREE.Vector3(...rc.position).distanceTo(new THREE.Vector3(...rc.target))
      );
      return;
    }

    if (sel.kind === 'referencePlane') {
      this.dragStartObjWorldPos.copy(this.referencePlaneGroup.position);
      this.dragStartObjWorldQuat.copy(this.referencePlaneGroup.quaternion);
      return;
    }

    if (sel.kind === 'characterRoot') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      if (rt && char) {
        this.dragStartRootWorldPos.copy(rt.rootGroup.position);
        this.dragStartRootWorldQuat.copy(rt.rootGroup.quaternion);
        this.dragStartObjWorldPos.copy(rt.rootGroup.position);
        this.dragStartObjWorldQuat.copy(rt.rootGroup.quaternion);
        const tCopy = {} as Record<IKTargetKey, [number, number, number]>;
        for (const k of Object.keys(char.ik.targets) as IKTargetKey[]) {
          const t = char.ik.targets[k];
          tCopy[k] = [t[0], t[1], t[2]];
        }
        this.dragStartTargetsSnapshot = tCopy;
        this.dragStartEffRotSnapshot = {
          leftHand: [...char.ik.effectorRotations.leftHand] as [number, number, number, number],
          rightHand: [...char.ik.effectorRotations.rightHand] as [number, number, number, number],
          leftFoot: [...char.ik.effectorRotations.leftFoot] as [number, number, number, number],
          rightFoot: [...char.ik.effectorRotations.rightFoot] as [number, number, number, number],
        };
      }
      return;
    }

    if (sel.kind === 'ik') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      const handle = rt?.ikHandleMeshes.get(sel.targetKey);
      if (!char || !handle) return;
      this.cancelIKSnapAnimationsFor(
        char.id,
        (a) => a.kind === 'limb' && a.key === sel.targetKey
      );
      handle.getWorldPosition(this.dragStartObjWorldPos);
      handle.getWorldQuaternion(this.dragStartObjWorldQuat);

      const mirrorMap: Partial<Record<IKTargetKey, IKTargetKey>> = {
        leftHand: 'rightHand',
        rightHand: 'leftHand',
        leftFoot: 'rightFoot',
        rightFoot: 'leftFoot',
        leftElbowPole: 'rightElbowPole',
        rightElbowPole: 'leftElbowPole',
        leftKneePole: 'rightKneePole',
        rightKneePole: 'leftKneePole',
      };
      const targetsCopy = {} as Record<IKTargetKey, [number, number, number]>;
      for (const k of Object.keys(char.ik.targets) as IKTargetKey[]) {
        const t = char.ik.targets[k];
        targetsCopy[k] = [t[0], t[1], t[2]];
      }
      const effCopy = {
        leftHand: [...char.ik.effectorRotations.leftHand] as [number, number, number, number],
        rightHand: [...char.ik.effectorRotations.rightHand] as [number, number, number, number],
        leftFoot: [...char.ik.effectorRotations.leftFoot] as [number, number, number, number],
        rightFoot: [...char.ik.effectorRotations.rightFoot] as [number, number, number, number],
      };
      this.activeDragIK = {
        charId: char.id,
        targetKey: sel.targetKey,
        mirrorKey: st.mirrorMode ? (mirrorMap[sel.targetKey] ?? null) : null,
        targets: targetsCopy,
        effectorRotations: effCopy,
        limitHits: new Set<string>(),
        spineSnapshot:
          rt && (sel.targetKey === 'chest' || sel.targetKey === 'hips')
            ? captureSpineDragSnapshot(rt)
            : null,
      };

      if (useSettingsStore.getState().posingMode === 'autopose' && rt) {
        const mappedSlot = autoposeController.resolveSlotFromTargetKey(rt, sel.targetKey);
        if (mappedSlot) {
          const started = autoposeController.beginDrag({
            characterId: char.id,
            runtime: rt,
            charData: char,
            draggedSlot: mappedSlot,
            targetKey: sel.targetKey,
            hitWorldPoint: this.dragStartObjWorldPos,
            camera: this.activeCamera,
            settings: st.autopose,
            shiftHeld: false,
          });
          if (started) {
            const sess = autoposeController.getActiveSession();
            if (sess) sess.historyPushed = true;
            this.syncAutoposeOverlays();
          }
        }
      }
    }
  }

  private handleBlenderGizmoDrag(payload: BlenderGizmoDragPayload): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (!sel || isSelectionLocked(sel, st)) return;

    this.markShadowDirty();
    const isTranslate = payload.handle.startsWith('T');
    const isRotate = payload.handle.startsWith('R');

    if (sel.kind === 'palm') {
      const rt = this.characterRuntimes.get(sel.characterId);
      if (rt && isRotate) {
        applyPalmWeightedRotation(
          rt,
          sel.side,
          this.dragStartPalmQuats,
          payload.deltaQuat,
          st.mirrorMode
        );
        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
      }
      return;
    }

    if (sel.kind === 'fingerIK') {
      const rt = this.characterRuntimes.get(sel.characterId);
      if (!rt) return;
      const oppSide: HandSide = sel.side === 'left' ? 'right' : 'left';
      const dragKey = `${sel.characterId}:${sel.side}:${sel.finger}`;
      const oppKey = `${sel.characterId}:${oppSide}:${sel.finger}`;

      const incremental = useSettingsStore.getState().incrementalHandControls;

      if (isTranslate) {
        this.fingerIKGizmoDraggedTranslate = true;
        const nextPos = this.dragStartObjWorldPos.clone().add(payload.deltaPos);
        const hookRad = this.activeFingerHookDraft ?? this.dragStartFingerHookRad;
        this.activeFingerDragTarget.set(dragKey, nextPos.clone());
        if (incremental && this.dragStartFingerIKBaseQuats) {
          solveFingerIKIncremental(rt, sel.side, sel.finger, this.dragStartFingerIKBaseQuats, nextPos);
        } else {
          solveFingerIK(rt, sel.side, sel.finger, nextPos, hookRad);
        }
        if (st.mirrorMode) {
          const mPos = nextPos.clone();
          rt.rootGroup.worldToLocal(mPos);
          mPos.x = -mPos.x;
          rt.rootGroup.localToWorld(mPos);
          this.activeFingerDragTarget.set(oppKey, mPos);
          if (incremental && this.dragStartOppFingerIKBaseQuats) {
            solveFingerIKIncremental(rt, oppSide, sel.finger, this.dragStartOppFingerIKBaseQuats, mPos);
          } else {
            solveFingerIK(rt, oppSide, sel.finger, mPos, hookRad);
          }
        }
      }

      if (isRotate) {
        if (incremental && this.dragStartFingerIKBaseQuats) {
          applyDistalFingerRotationIncremental(
            rt,
            sel.side,
            sel.finger,
            this.dragStartFingerIKBaseQuats.b3,
            payload.deltaQuat
          );
          if (st.mirrorMode && this.dragStartOppFingerIKBaseQuats) {
            _quatB
              .set(payload.deltaQuat.x, -payload.deltaQuat.y, -payload.deltaQuat.z, payload.deltaQuat.w)
              .normalize();
            applyDistalFingerRotationIncremental(
              rt,
              oppSide,
              sel.finger,
              this.dragStartOppFingerIKBaseQuats.b3,
              _quatB
            );
          }
        } else {
          _quat.copy(payload.deltaQuat);
          if (_quat.w < 0) _quat.set(-_quat.x, -_quat.y, -_quat.z, -_quat.w);
          const ax = this.dragStartFingerAxisWorld;
          const proj = _quat.x * ax.x + _quat.y * ax.y + _quat.z * ax.z;
          const norm = Math.hypot(proj, _quat.w);
          const deltaAngle = norm > 1e-6 ? 2 * Math.atan2(proj / norm, _quat.w / norm) : 0;
          const nextHook = THREE.MathUtils.clamp(
            this.dragStartFingerHookRad + deltaAngle,
            -0.08,
            1.48
          );
          this.activeFingerHookDraft = nextHook;

          const targetPos = (
            this.activeFingerDragTarget.get(dragKey) ?? this.dragStartObjWorldPos
          ).clone();
          solveFingerIK(rt, sel.side, sel.finger, targetPos, nextHook);
          if (st.mirrorMode) {
            const mPos = targetPos.clone();
            rt.rootGroup.worldToLocal(mPos);
            mPos.x = -mPos.x;
            rt.rootGroup.localToWorld(mPos);
            solveFingerIK(rt, oppSide, sel.finger, mPos, nextHook);
          }
        }
      }

      rt.boundsDirty = true;
      this.syncHandlesForRuntime(rt);
      return;
    }

    if (sel.kind === 'bone') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      const bone = rt?.bonesByName.get(sel.boneName);
      if (!rt || !char || !bone) return;

      rt.rootGroup.updateMatrixWorld(true);
      const slotName = rt.humanoidRig.boneToSlot.get(bone.name);

      if (isTranslate) {
        if (slotName === 'Hips' && bone.parent) {
          _vec3.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
          bone.parent.worldToLocal(_vec3);
          bone.position.copy(_vec3);
          bone.updateWorldMatrix(true, true);
        } else if (
          slotName === 'LeftHand' ||
          slotName === 'RightHand' ||
          slotName === 'LeftFoot' ||
          slotName === 'RightFoot'
        ) {
          const limbKey: IKLimb =
            slotName === 'LeftHand'
              ? 'leftArm'
              : slotName === 'RightHand'
                ? 'rightArm'
                : slotName === 'LeftFoot'
                  ? 'leftLeg'
                  : 'rightLeg';
          const slots = this.getLimbSlots(limbKey);
          const rootB = rt.humanoidRig.getBone(slots[0]);
          const midB = rt.humanoidRig.getBone(slots[1]);
          const endB = rt.humanoidRig.getBone(slots[2]);
          const lengths = rt.humanoidRig.activeLimbLengths[limbKey];
          if (rootB && midB && endB && lengths) {
            _vec3.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
            const poleArr = computePoleTargetPosition(rt, limbKey);
            _vec3B.set(poleArr[0], poleArr[1], poleArr[2]);
            extractWorldRotationQuat(endB, _quatB);
            this.ctxScratchSet.clear();
            solveTwoBoneIK(
              rootB,
              midB,
              endB,
              lengths.upper,
              lengths.lower,
              _vec3,
              _vec3B,
              _quatB,
              1.0,
              st.anatomicalLimits,
              slots,
              rt,
              this.ctxScratchSet
            );
            st.setLimitHitBones(Array.from(this.ctxScratchSet));
          }
        } else if (
          slotName === 'LeftForeArm' ||
          slotName === 'RightForeArm' ||
          slotName === 'LeftLeg' ||
          slotName === 'RightLeg'
        ) {
          const limbKey: IKLimb =
            slotName === 'LeftForeArm'
              ? 'leftArm'
              : slotName === 'RightForeArm'
                ? 'rightArm'
                : slotName === 'LeftLeg'
                  ? 'leftLeg'
                  : 'rightLeg';
          const slots = this.getLimbSlots(limbKey);
          const rootB = rt.humanoidRig.getBone(slots[0]);
          const midB = rt.humanoidRig.getBone(slots[1]);
          const endB = rt.humanoidRig.getBone(slots[2]);
          const lengths = rt.humanoidRig.activeLimbLengths[limbKey];
          if (rootB && midB && endB && lengths) {
            endB.getWorldPosition(_vec3);
            _vec3B.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
            extractWorldRotationQuat(endB, _quatB);
            this.ctxScratchSet.clear();
            solveTwoBoneIK(
              rootB,
              midB,
              endB,
              lengths.upper,
              lengths.lower,
              _vec3,
              _vec3B,
              _quatB,
              1.0,
              st.anatomicalLimits,
              slots,
              rt,
              this.ctxScratchSet
            );
            st.setLimitHitBones(Array.from(this.ctxScratchSet));
          }
        } else if (slotName === 'Spine' || slotName === 'Spine1' || slotName === 'Spine2') {
          const targetWorld = _vec3.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
          const workingChar: CharacterData = {
            ...char,
            ik: { ...char.ik, targets: { ...char.ik.targets } },
          };
          const hits = solveFullBodyChestIK(
            rt,
            workingChar,
            targetWorld,
            st.anatomicalLimits,
            null,
            null
          );
          st.setLimitHitBones(Array.from(hits));
        }
      }

      if (isRotate) {
        // newBoneWorldQ = deltaQuat * dragStartBoneWorldQ
        _quat.copy(payload.deltaQuat).multiply(this.dragStartBoneWorldQ).normalize();
        // localQ = inv(parentWorldQ) * newBoneWorldQ
        if (bone.parent) {
          extractWorldRotationQuat(bone.parent, _quatC);
          _quatC.invert();
          bone.quaternion.copy(_quatC.multiply(_quat)).normalize();
        } else {
          bone.quaternion.copy(_quat).normalize();
        }
        // Cascade ONLY the curl/flexion component to child phalanges so spreading stays rigid
        if (this.dragStartFingerCurlAxisLocal && this.dragStartFingerChildren.length > 0) {
          _quatB.copy(this.dragStartFingerLocalQuat).invert().multiply(bone.quaternion).normalize();
          if (_quatB.w < 0) {
            _quatB.set(-_quatB.x, -_quatB.y, -_quatB.z, -_quatB.w);
          }
          const ax = this.dragStartFingerCurlAxisLocal;
          const projLen = _quatB.x * ax.x + _quatB.y * ax.y + _quatB.z * ax.z;
          const twistNorm = Math.hypot(projLen, _quatB.w);
          let curlAngle = 0;
          if (twistNorm > 1e-6) {
            curlAngle = 2 * Math.atan2(projLen / twistNorm, _quatB.w / twistNorm);
          }
          curlAngle = THREE.MathUtils.clamp(curlAngle, -1.25, 2.1);

          for (const child of this.dragStartFingerChildren) {
            _quatC.setFromAxisAngle(child.curlAxisLocal, curlAngle * child.ratio);
            child.bone.quaternion.copy(child.startLocalQuat).multiply(_quatC).normalize();
            if (st.anatomicalLimits) {
              const childRest = rt.humanoidRig.restPose.get(child.bone.name);
              if (childRest) {
                clampBoneToAnatomicalLimit(
                  child.bone,
                  child.slotName,
                  childRest.localQuaternion,
                  childRest.twistAxisLocal,
                  childRest.flexAxisLocal
                );
              }
            }
            if (st.mirrorMode) {
              mirrorBoneLive(rt, child.bone.name);
            }
          }
        }
        bone.updateWorldMatrix(true, true);
      }

      if (st.anatomicalLimits && slotName) {
        const rest = rt.humanoidRig.restPose.get(bone.name);
        if (rest) {
          const hit = clampBoneToAnatomicalLimit(
            bone,
            slotName,
            rest.localQuaternion,
            rest.twistAxisLocal,
            rest.flexAxisLocal
          );
          st.setLimitHitBones(hit ? [bone.name] : []);
        }
      }

      if (st.mirrorMode) {
        mirrorBoneLive(rt, bone.name);
      }

      // IK-like shoulder: keep upper arm world orientation fixed when rotating clavicle/shoulder
      if (
        isRotate &&
        this.hasDragStartShoulderArmWorldQ &&
        (slotName === 'LeftShoulder' || slotName === 'RightShoulder')
      ) {
        const armSlot = slotName === 'LeftShoulder' ? 'LeftArm' : 'RightArm';
        const armBone = rt.humanoidRig.getBone(armSlot);
        if (armBone) {
          bone.updateWorldMatrix(true, false);
          extractWorldRotationQuat(bone, _quatC);
          armBone.quaternion.copy(_quatC).invert().multiply(this.dragStartShoulderArmWorldQ).normalize();
          armBone.updateWorldMatrix(true, true);
          if (st.mirrorMode) {
            mirrorBoneLive(rt, armBone.name);
          }
        }
      }

      if (slotName === 'Hips' && char.ik.enabled && isTranslate) {
        rt.rootGroup.updateMatrixWorld(true);
        bone.getWorldPosition(_vec3);
        const oldHips = char.ik.targets.hips;
        const dx = _vec3.x - oldHips[0];
        const dy = _vec3.y - oldHips[1];
        const dz = _vec3.z - oldHips[2];

        const nextTargets = {
          ...char.ik.targets,
          hips: [_vec3.x, _vec3.y, _vec3.z] as [number, number, number],
        };
        (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const).forEach((ek) => {
          if (!char.ik.pinned[ek]) {
            const t = nextTargets[ek];
            nextTargets[ek] = [t[0] + dx, t[1] + dy, t[2] + dz];
          }
        });

        const workingChar: CharacterData = {
          ...char,
          ik: { ...char.ik, targets: nextTargets },
        };
        const hits = solveCharacterIK(rt, workingChar, st.anatomicalLimits, {
          onlyPinned: true,
          activeTarget: 'hips',
        });
        st.setLimitHitBones(Array.from(hits));
      }

      rt.boundsDirty = true;
      this.syncHandlesForRuntime(rt);
    } else if (sel.kind === 'ik') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      const handle = rt?.ikHandleMeshes.get(sel.targetKey);
      if (!rt || !char || !handle) return;

      if (!this.activeDragIK || this.activeDragIK.charId !== char.id) {
        this.beginActiveDrag();
      }
      const drag = this.activeDragIK!;

      if (isTranslate) {
        handle.position.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
        // Floor contact on foot drags only prevents going below ankle clearance (no horizontal clamping)
        if (char.ik.floorContact && (sel.targetKey === 'leftFoot' || sel.targetKey === 'rightFoot')) {
          const minY =
            sel.targetKey === 'leftFoot'
              ? rt.restFootClearance.leftAnkleY
              : rt.restFootClearance.rightAnkleY;
          if (handle.position.y < minY) {
            handle.position.y = minY;
          }
        }
      }

      if (isRotate) {
        handle.quaternion.copy(payload.deltaQuat).multiply(this.dragStartObjWorldQuat).normalize();
      }

      const pos: [number, number, number] = [
        handle.position.x,
        handle.position.y,
        handle.position.z,
      ];
      drag.targets[sel.targetKey] = pos;

      if (
        useSettingsStore.getState().posingMode === 'autopose' &&
        autoposeController.isDragging() &&
        autoposeController.getActiveSession()?.characterId === char.id
      ) {
        autoposeController.driveTargetWorld({
          worldPos: handle.position,
          worldQuat: isRotate ? handle.quaternion : null,
          useOrientation: isRotate,
          limbOnly: st.autoposeLimbOnly,
          settings: st.autopose,
          anatomicalLimits: st.anatomicalLimits,
        });
        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
        this.syncAutoposeOverlays();
        return;
      }

      const workingChar: CharacterData = {
        ...char,
        ik: {
          ...char.ik,
          targets: drag.targets,
          effectorRotations: drag.effectorRotations,
        },
      };

      if (sel.targetKey === 'hips') {
        const hipsBone = rt.humanoidRig.getBone('Hips');
        if (hipsBone && hipsBone.parent) {
          hipsBone.parent.worldToLocal(_vec3.copy(handle.position));
          hipsBone.position.copy(_vec3);
          if (isRotate) {
            extractWorldRotationQuat(hipsBone.parent, _quat);
            if (drag.spineSnapshot) {
              _quatC.copy(payload.deltaQuat).multiply(drag.spineSnapshot.hipsWorldQuat).normalize();
            } else {
              _quatC.copy(handle.quaternion);
            }
            hipsBone.quaternion.copy(_quat.invert().multiply(_quatC)).normalize();
          }
          rt.rootGroup.updateMatrixWorld(true);
        }
        drag.limitHits = solveCharacterIK(rt, workingChar, st.anatomicalLimits, {
          onlyPinned: true,
          activeTarget: 'hips',
          allowHipsMove: true,
        });
      } else if (sel.targetKey === 'chest') {
        const chestTargetQuat =
          isRotate && drag.spineSnapshot
            ? _quatC.copy(payload.deltaQuat).multiply(drag.spineSnapshot.chestWorldQuat).normalize()
            : isRotate
              ? handle.quaternion
              : null;
        drag.limitHits = solveFullBodyChestIK(
          rt,
          workingChar,
          handle.position,
          st.anatomicalLimits,
          chestTargetQuat,
          drag.spineSnapshot
        );
      } else if (sel.targetKey === 'head') {
        const limitHits = new Set<string>();
        solveHeadLookAtIK(
          rt,
          handle.position,
          st.anatomicalLimits,
          limitHits,
          char.ik.spineStiffness ?? 0.35
        );
        drag.limitHits = limitHits;
      } else {
        const isEffector =
          sel.targetKey === 'leftHand' ||
          sel.targetKey === 'rightHand' ||
          sel.targetKey === 'leftFoot' ||
          sel.targetKey === 'rightFoot';
        if (
          sel.targetKey === 'leftHand' ||
          sel.targetKey === 'rightHand' ||
          sel.targetKey === 'leftFoot' ||
          sel.targetKey === 'rightFoot'
        ) {
          drag.effectorRotations[sel.targetKey] = [
            handle.quaternion.x,
            handle.quaternion.y,
            handle.quaternion.z,
            handle.quaternion.w,
          ];
        }

        if (st.mirrorMode && drag.mirrorKey) {
          const oppKey = drag.mirrorKey;
          _vec3.set(pos[0], pos[1], pos[2]);
          rt.rootGroup.worldToLocal(_vec3);
          _vec3.x = -_vec3.x;
          rt.rootGroup.localToWorld(_vec3);
          drag.targets[oppKey] = [_vec3.x, _vec3.y, _vec3.z];

          if (
            isEffector &&
            (oppKey === 'leftHand' ||
              oppKey === 'rightHand' ||
              oppKey === 'leftFoot' ||
              oppKey === 'rightFoot')
          ) {
            _quat
              .set(
                handle.quaternion.x,
                -handle.quaternion.y,
                -handle.quaternion.z,
                handle.quaternion.w
              )
              .normalize();
            drag.effectorRotations[oppKey] = [_quat.x, _quat.y, _quat.z, _quat.w];
          }
        }

        drag.limitHits = solveCharacterIK(rt, workingChar, st.anatomicalLimits, {
          activeTarget: sel.targetKey,
          onlyTarget: true,
          mirrorTarget: st.mirrorMode && drag.mirrorKey ? drag.mirrorKey : undefined,
          allowHipsMove: false,
        });
      }

      rt.boundsDirty = true;
      this.syncHandlesForRuntime(rt);
    } else if (sel.kind === 'light') {
      const lr = this.lightRuntimes.get(sel.lightId);
      if (lr && isTranslate) {
        lr.gizmoProxy.position.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
        const p: [number, number, number] = [
          lr.gizmoProxy.position.x,
          lr.gizmoProxy.position.y,
          lr.gizmoProxy.position.z,
        ];
        lr.light.position.set(p[0], p[1], p[2]);
        const lightData = st.lights.find((l) => l.id === sel.lightId);
        if (lightData) {
          if (lr.light instanceof THREE.RectAreaLight) {
            lr.light.lookAt(lightData.target[0], lightData.target[1], lightData.target[2]);
          }
          this.orientLightHelper(lr, { ...lightData, position: p });
        }
        this.blenderGizmo.updatePose(lr.gizmoProxy.position, lr.gizmoProxy.quaternion);
        st.updateLight(sel.lightId, { position: p });
      }
    } else if (sel.kind === 'prop') {
      const pr = this.propRuntimes.get(sel.propId);
      if (pr && pr.rootGroup.parent) {
        pr.rootGroup.parent.updateWorldMatrix(true, false);
        if (isTranslate) {
          _vec3.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
          pr.rootGroup.parent.worldToLocal(_vec3);
          pr.rootGroup.position.copy(_vec3);
        }
        if (isRotate) {
          _quat.copy(payload.deltaQuat).multiply(this.dragStartObjWorldQuat).normalize();
          extractWorldRotationQuat(pr.rootGroup.parent, _quatC);
          pr.rootGroup.quaternion.copy(_quatC.invert().multiply(_quat)).normalize();
        }
        pr.rootGroup.updateWorldMatrix(true, true);
        const wPos = new THREE.Vector3();
        const wQuat = new THREE.Quaternion();
        pr.rootGroup.getWorldPosition(wPos);
        pr.rootGroup.getWorldQuaternion(wQuat);
        this.blenderGizmo.updatePose(wPos, wQuat);
        this.syncSelectedPropOutline();
        this.markShadowDirty();
      }
    } else if (sel.kind === 'renderCamera') {
      if (isTranslate) {
        this.renderCameraHelperGroup.position.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
      }
      if (isRotate) {
        this.renderCameraHelperGroup.quaternion
          .copy(payload.deltaQuat)
          .multiply(this.dragStartObjWorldQuat)
          .normalize();
      }
      const pos = this.renderCameraHelperGroup.position;
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.renderCameraHelperGroup.quaternion);
      const target = pos.clone().addScaledVector(forward, this.dragStartRenderCamDist);
      this.blenderGizmo.updatePose(pos, this.renderCameraHelperGroup.quaternion);
      st.updateCamera({
        renderCameraState: {
          ...st.camera.renderCameraState,
          position: [pos.x, pos.y, pos.z],
          target: [target.x, target.y, target.z],
        },
      });
    } else if (sel.kind === 'referencePlane') {
      if (isTranslate) {
        this.referencePlaneGroup.position.copy(this.dragStartObjWorldPos).add(payload.deltaPos);
      }
      if (isRotate) {
        this.referencePlaneGroup.quaternion
          .copy(payload.deltaQuat)
          .multiply(this.dragStartObjWorldQuat)
          .normalize();
      }
      this.referencePlaneGroup.updateMatrixWorld(true);
      this.blenderGizmo.updatePose(
        this.referencePlaneGroup.position,
        this.referencePlaneGroup.quaternion
      );
      const p = this.referencePlaneGroup.position;
      const q = this.referencePlaneGroup.quaternion;
      st.updateReferenceImage({
        planePosition: [p.x, p.y, p.z],
        planeRotation: [q.x, q.y, q.z, q.w],
      });
    } else if (sel.kind === 'characterRoot') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      if (rt && char) {
        if (isTranslate) {
          rt.rootGroup.position.copy(this.dragStartRootWorldPos).add(payload.deltaPos);
        }
        if (isRotate) {
          rt.rootGroup.quaternion
            .copy(payload.deltaQuat)
            .multiply(this.dragStartRootWorldQuat)
            .normalize();
        }
        rt.rootGroup.updateMatrixWorld(true);

        if (char.ik.enabled && this.dragStartTargetsSnapshot && this.dragStartEffRotSnapshot) {
          // Move unpinned targets with root delta while keeping pinned targets fixed in world space
          const nextTargets = { ...this.dragStartTargetsSnapshot };
          const nextEff = { ...this.dragStartEffRotSnapshot };
          const invStartRootQ = _quatB.copy(this.dragStartRootWorldQuat).invert();
          const rootDeltaQ = _quatC.copy(rt.rootGroup.quaternion).multiply(invStartRootQ).normalize();

          for (const key of Object.keys(nextTargets) as IKTargetKey[]) {
            const isPinnedEff =
              (key === 'leftHand' || key === 'rightHand' || key === 'leftFoot' || key === 'rightFoot') &&
              char.ik.pinned[key];
            if (isPinnedEff) continue;
            const orig = this.dragStartTargetsSnapshot[key];
            _vec3.set(orig[0], orig[1], orig[2]).sub(this.dragStartRootWorldPos);
            _vec3.applyQuaternion(rootDeltaQ).add(rt.rootGroup.position);
            nextTargets[key] = [_vec3.x, _vec3.y, _vec3.z];
            if (
              key === 'leftHand' ||
              key === 'rightHand' ||
              key === 'leftFoot' ||
              key === 'rightFoot'
            ) {
              const rq = this.dragStartEffRotSnapshot[key];
              _quat.set(rq[0], rq[1], rq[2], rq[3]);
              _quat.premultiply(rootDeltaQ).normalize();
              nextEff[key] = [_quat.x, _quat.y, _quat.z, _quat.w];
            }
          }
          const workingChar: CharacterData = {
            ...char,
            ik: { ...char.ik, targets: nextTargets, effectorRotations: nextEff },
          };
          solveCharacterIK(rt, workingChar, st.anatomicalLimits, { onlyPinned: true });
        }

        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
      }
    }
  }

  private markSelectedFingerHandCustom(): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (sel?.kind !== 'bone') return;
    const slot = this.characterRuntimes.get(sel.characterId)?.humanoidRig.boneToSlot.get(sel.boneName);
    const match = slot?.match(/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)/);
    if (!match) return;
    const side: HandSide = match[1] === 'Left' ? 'left' : 'right';
    st.markHandsCustomDriven(sel.characterId, st.mirrorMode ? ['left', 'right'] : [side]);
  }

  /** Saves the bone's current rotation as the value to hold, then locks it (or unlocks it). */
  public togglePartLock(charId: string, boneName: string): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const bone = this.characterRuntimes.get(charId)?.bonesByName.get(boneName);
    if (!char || !bone) return;
    if (!isPartLocked(char, boneName)) {
      const q = bone.quaternion;
      st.updateCharacter(charId, {
        boneRotations: { ...char.boneRotations, [boneName]: [q.x, q.y, q.z, q.w] },
      });
    }
    st.toggleCharacterPartLock(charId, boneName);
    this.syncSelectionGizmo();
    this.requestRender();
  }

  private commitActiveDragToStore(): void {
    const st = useStudioStore.getState();
    const drag = this.activeDragIK;
    this.activeDragIK = null;
    this.dragStartFingerCurlAxisLocal = null;
    this.dragStartFingerChildren = [];
    this.dragStartPalmQuats = {};

    if (drag) {
      const rt = this.characterRuntimes.get(drag.charId);
      const char = st.characters.find((c) => c.id === drag.charId);
      if (
        useSettingsStore.getState().posingMode === 'autopose' &&
        autoposeController.isDragging() &&
        autoposeController.getActiveSession()?.characterId === drag.charId
      ) {
        const endRes = autoposeController.endDrag(st.snapIKOnRelease);
        if (rt && endRes.snapAnimation) {
          const sa = endRes.snapAnimation;
          this.cancelIKSnapAnimationsFor(
            rt.id,
            (a) => a.kind === 'limb' && a.key === sa.targetKey
          );
          this.activeIKSnapAnimations.push({
            kind: 'limb',
            charId: rt.id,
            key: sa.targetKey,
            startPos: sa.fromPos,
            startTime: performance.now(),
            durationMs: IK_SNAP_BACK_DURATION_MS,
            mirrorKey: null,
          });
        }
        if (rt) {
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
          this.syncGizmoPoseFromSelection();
        }
        this.syncAutoposeOverlays();
        return;
      }
      if (rt && char) {
        rt.rootGroup.updateMatrixWorld(true);
        const isPole =
          drag.targetKey === 'leftElbowPole' ||
          drag.targetKey === 'rightElbowPole' ||
          drag.targetKey === 'leftKneePole' ||
          drag.targetKey === 'rightKneePole';

        const workingIK = {
          ...char.ik,
          targets: drag.targets,
          effectorRotations: drag.effectorRotations,
        };
        // Re-capture unpinned unrelated targets ONCE on drag end
        const synced = syncUnpinnedIKTargetsFromSkeleton(
          rt,
          workingIK,
          isPole ? drag.targetKey : undefined
        );

        // Preserve dragged target position for limbs/poles/head; for hips/chest keep actual solved bone position
        if (drag.targetKey === 'hips' || drag.targetKey === 'chest') {
          const bone =
            drag.targetKey === 'hips'
              ? rt.humanoidRig.getBone('Hips')
              : (rt.humanoidRig.getBone('Spine2') ?? rt.humanoidRig.getBone('Spine1'));
          if (bone) {
            bone.getWorldPosition(_vec3);
            synced.targets[drag.targetKey] = [_vec3.x, _vec3.y, _vec3.z];
          }
        } else {
          synced.targets[drag.targetKey] = [...drag.targets[drag.targetKey]] as [
            number,
            number,
            number,
          ];
        }
        if (
          drag.targetKey === 'leftHand' ||
          drag.targetKey === 'rightHand' ||
          drag.targetKey === 'leftFoot' ||
          drag.targetKey === 'rightFoot'
        ) {
          synced.effectorRotations[drag.targetKey] = [...drag.effectorRotations[drag.targetKey]] as [
            number,
            number,
            number,
            number,
          ];
        }
        if (drag.mirrorKey) {
          synced.targets[drag.mirrorKey] = [...drag.targets[drag.mirrorKey]] as [
            number,
            number,
            number,
          ];
          if (
            drag.mirrorKey === 'leftHand' ||
            drag.mirrorKey === 'rightHand' ||
            drag.mirrorKey === 'leftFoot' ||
            drag.mirrorKey === 'rightFoot'
          ) {
            synced.effectorRotations[drag.mirrorKey] = [
              ...drag.effectorRotations[drag.mirrorKey],
            ] as [number, number, number, number];
          }
        }

        const isLimbEnd =
          drag.targetKey === 'leftHand' ||
          drag.targetKey === 'rightHand' ||
          drag.targetKey === 'leftFoot' ||
          drag.targetKey === 'rightFoot';
        let enqueueSnapBackStart: THREE.Vector3 | null = null;
        if (isLimbEnd) {
          const rKey = drag.targetKey as ReachableLimbTargetKey;
          const info = getLimbChainInfo(rt, rKey);
          if (info) {
            const released = new THREE.Vector3(...drag.targets[rKey]);
            const res = resolveIKReleaseTarget({
              chainRootWorldPos: info.rootWorldPos,
              releasedWorldPos: released,
              restingEndWorldPos: info.endWorldPos,
              maxReach: info.maxReach,
              snapEnabled: st.snapIKOnRelease,
            });
            if (res.action === 'clamp') {
              synced.targets[rKey] = [res.position.x, res.position.y, res.position.z];
              if (drag.mirrorKey) {
                const mPos = res.position.clone();
                rt.rootGroup.worldToLocal(mPos);
                mPos.x = -mPos.x;
                rt.rootGroup.localToWorld(mPos);
                synced.targets[drag.mirrorKey] = [mPos.x, mPos.y, mPos.z];
              }
              solveCharacterIK(
                rt,
                {
                  ...char,
                  ik: {
                    ...char.ik,
                    targets: synced.targets,
                    effectorRotations: synced.effectorRotations,
                  },
                },
                st.anatomicalLimits,
                {
                  activeTarget: drag.targetKey,
                  onlyTarget: true,
                  mirrorTarget: drag.mirrorKey ?? undefined,
                  allowHipsMove: false,
                }
              );
            } else if (res.action === 'animate_snap') {
              enqueueSnapBackStart = released;
            }
          }
        }

        const snap = snapshotBoneTransforms(rt);
        st.updateCharacter(rt.id, {
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
          ik: {
            ...char.ik,
            targets: synced.targets,
            effectorRotations: synced.effectorRotations,
          },
        });
        st.setLimitHitBones(st.anatomicalLimits ? Array.from(drag.limitHits) : []);
        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
        this.syncSelectionGizmo();

        if (enqueueSnapBackStart && isLimbEnd) {
          const rKey = drag.targetKey as ReachableLimbTargetKey;
          this.cancelIKSnapAnimationsFor(
            rt.id,
            (a) => a.kind === 'limb' && a.key === rKey
          );
          this.activeIKSnapAnimations.push({
            kind: 'limb',
            charId: rt.id,
            key: rKey,
            startPos: enqueueSnapBackStart,
            startTime: performance.now(),
            durationMs: IK_SNAP_BACK_DURATION_MS,
            mirrorKey: (drag.mirrorKey as ReachableLimbTargetKey | null) ?? null,
          });
          this.requestRender();
        }
      }
      return;
    }

    const sel = st.selection;
    if (sel?.kind === 'palm') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      if (rt && char) {
        rt.rootGroup.updateMatrixWorld(true);
        const oppSide: HandSide = sel.side === 'left' ? 'right' : 'left';
        const nextHands = {
          ...char.hands,
          [sel.side]: { ...char.hands[sel.side], customDriven: true },
        };
        if (st.mirrorMode) {
          nextHands[oppSide] = { ...char.hands[oppSide], customDriven: true };
        }
        const snap = snapshotBoneTransforms(rt);
        st.updateCharacter(rt.id, {
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
          hands: nextHands,
        });
        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
      }
      return;
    }

    if (sel?.kind === 'fingerIK') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      const hookRad = this.activeFingerHookDraft ?? this.dragStartFingerHookRad;
      const didTranslate = this.fingerIKGizmoDraggedTranslate;
      this.activeFingerHookDraft = null;
      this.fingerIKGizmoDraggedTranslate = false;
      this.dragStartFingerIKBaseQuats = null;
      this.dragStartOppFingerIKBaseQuats = null;
      if (rt && char) {
        if (!didTranslate && useSettingsStore.getState().incrementalHandControls) {
          const snap = snapshotBoneTransforms(rt);
          const oppSide: HandSide = sel.side === 'left' ? 'right' : 'left';
          const nextHands = {
            ...char.hands,
            [sel.side]: { ...char.hands[sel.side], customDriven: true },
          };
          if (st.mirrorMode) {
            nextHands[oppSide] = { ...char.hands[oppSide], customDriven: true };
          }
          st.updateCharacter(rt.id, {
            boneRotations: snap.boneRotations,
            hipsPosition: snap.hipsPosition,
            hands: nextHands,
          });
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
        } else {
          const dragKey = `${rt.id}:${sel.side}:${sel.finger}`;
          const targetPos = (
            this.activeFingerDragTarget.get(dragKey) ?? this.dragStartObjWorldPos
          ).clone();
          this.finishFingerIKDrag(rt, char, sel.side, sel.finger, targetPos, hookRad);
        }
      }
      return;
    }

    if (sel?.kind === 'prop') {
      const pr = this.propRuntimes.get(sel.propId);
      if (pr) {
        st.updateProp(sel.propId, {
          position: [pr.rootGroup.position.x, pr.rootGroup.position.y, pr.rootGroup.position.z],
          rotation: [
            pr.rootGroup.quaternion.x,
            pr.rootGroup.quaternion.y,
            pr.rootGroup.quaternion.z,
            pr.rootGroup.quaternion.w,
          ],
        });
      }
      return;
    }

    if (sel?.kind === 'characterRoot') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      if (rt && char) {
        rt.rootGroup.updateMatrixWorld(true);
        const nextPos: [number, number, number] = [
          rt.rootGroup.position.x,
          rt.rootGroup.position.y,
          rt.rootGroup.position.z,
        ];
        const nextRot: [number, number, number, number] = [
          rt.rootGroup.quaternion.x,
          rt.rootGroup.quaternion.y,
          rt.rootGroup.quaternion.z,
          rt.rootGroup.quaternion.w,
        ];
        const synced = syncUnpinnedIKTargetsFromSkeleton(rt, char.ik);
        const snap = snapshotBoneTransforms(rt);
        st.updateCharacter(char.id, {
          rootPosition: nextPos,
          rootRotation: nextRot,
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
          ik: { ...char.ik, targets: synced.targets, effectorRotations: synced.effectorRotations },
        });
        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
      }
      this.dragStartTargetsSnapshot = null;
      this.dragStartEffRotSnapshot = null;
      return;
    }

    // FK bone drag commit (also re-sync unpinned IK targets once on drag end)
    if (sel?.kind === 'bone') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const char = st.characters.find((c) => c.id === sel.characterId);
      if (rt && char) {
        rt.rootGroup.updateMatrixWorld(true);
        const synced = syncUnpinnedIKTargetsFromSkeleton(rt, char.ik);
        const snap = snapshotBoneTransforms(rt);
        st.updateCharacter(rt.id, {
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
          ik: {
            ...char.ik,
            targets: synced.targets,
            effectorRotations: synced.effectorRotations,
          },
        });
        rt.boundsDirty = true;
        this.syncHandlesForRuntime(rt);
        this.syncSelectionGizmo();
      }
      return;
    }

    if (sel?.kind === 'light' || sel?.kind === 'renderCamera' || sel?.kind === 'referencePlane') {
      if (sel.kind === 'renderCamera') {
        const pos = this.renderCameraHelperGroup.position;
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.renderCameraHelperGroup.quaternion);
        const target = pos.clone().addScaledVector(forward, this.dragStartRenderCamDist);
        st.updateCamera({
          renderCameraState: {
            ...st.camera.renderCameraState,
            position: [pos.x, pos.y, pos.z],
            target: [target.x, target.y, target.z],
          },
        });
      } else if (sel.kind === 'referencePlane') {
        const p = this.referencePlaneGroup.position;
        const q = this.referencePlaneGroup.quaternion;
        st.updateReferenceImage({
          planePosition: [p.x, p.y, p.z],
          planeRotation: [q.x, q.y, q.z, q.w],
        });
      }
      return;
    }

    for (const rt of this.characterRuntimes.values()) {
      const snap = snapshotBoneTransforms(rt);
      rt.boundsDirty = true;
      st.updateCharacter(rt.id, {
        boneRotations: snap.boneRotations,
        hipsPosition: snap.hipsPosition,
      });
    }
  }

  // --- CAMERA METHODS ---
  public applyCameraSettingsFromStore(): void {
    const st = useStudioStore.getState();
    const camCfg = st.camera;

    const wantOrtho = camCfg.orthographic;
    const isCurrentlyOrtho = this.activeCamera === this.orthoCamera;
    if (wantOrtho !== isCurrentlyOrtho) {
      const prevPos = this.activeCamera.position.clone();
      const prevTarget = this.orbitControls.target.clone();
      this.activeCamera = wantOrtho ? this.orthoCamera : this.perspCamera;
      this.activeCamera.position.copy(prevPos);
      this.activeCamera.lookAt(prevTarget);
      this.orbitControls.object = this.activeCamera;
      this.renderPass.camera = this.activeCamera;
    }

    if (!wantOrtho) {
      const prevFov = this.perspCamera.fov;
      if (Math.abs(prevFov - camCfg.fov) > 0.01) {
        if (camCfg.dollyZoomEnabled) {
          const newPos = computeDollyZoomPosition(
            this.perspCamera.position,
            this.orbitControls.target,
            camCfg.dollyReferenceDistance,
            camCfg.dollyReferenceFov,
            camCfg.fov
          );
          this.perspCamera.position.copy(newPos);
        }
        this.perspCamera.fov = camCfg.fov;
        this.perspCamera.updateProjectionMatrix();
      }
    }

    // Update Fisheye shader uniforms
    this.fisheyePass.uniforms.uMode.value = fisheyeModeToInt(camCfg.fisheyeMode);
    this.fisheyePass.uniforms.uStrength.value = camCfg.fisheyeStrength;
    this.fisheyePass.uniforms.uCircular.value = camCfg.fisheyeCircular ? 1 : 0;
    this.fisheyePass.uniforms.uAspect.value = this.getAspect();
    this.fisheyePass.enabled =
      camCfg.fisheyeMode !== 'rectilinear' && camCfg.fisheyeStrength > 0.001;

    this.requestRender();
  }

  public setCameraPreset(preset: CameraViewPreset): void {
    const st = useStudioStore.getState();
    const target = this.getFocusTarget();
    const dist = this.activeCamera.position.distanceTo(target);
    const { position, target: t } = getPresetCameraTransform(
      preset,
      target,
      THREE.MathUtils.clamp(dist, 2.2, 5.5)
    );
    this.animateCameraTo(position, t, st.camera.fov, 0);
  }

  /** Steps the camera around its target; positive polar moves it lower. */
  public orbitView(azimuthDeg: number, polarDeg: number): void {
    const st = useStudioStore.getState();
    const target = this.orbitControls.target.clone();
    const orbit = new THREE.Spherical().setFromVector3(
      this.activeCamera.position.clone().sub(target)
    );
    orbit.theta += THREE.MathUtils.degToRad(azimuthDeg);
    orbit.phi = THREE.MathUtils.clamp(
      orbit.phi + THREE.MathUtils.degToRad(polarDeg),
      0.01,
      Math.PI - 0.01
    );
    const position = new THREE.Vector3().setFromSpherical(orbit).add(target);
    this.animateCameraTo(position, target, st.camera.fov, st.camera.roll);
  }

  public focusOnSelection(): void {
    const target = this.getFocusTarget();
    const offset = this.activeCamera.position.clone().sub(this.orbitControls.target);
    if (offset.length() < 0.5) offset.set(0, 0.3, 2.4);
    offset.clampLength(1.1, 3.2);
    this.animateCameraTo(target.clone().add(offset), target, useStudioStore.getState().camera.fov, useStudioStore.getState().camera.roll);
  }

  public resetCamera(): void {
    this.animateCameraTo(
      new THREE.Vector3(1.85, 1.45, 2.55),
      new THREE.Vector3(0, 0.92, 0),
      40,
      0
    );
  }

  public animateCameraTo(
    pos: THREE.Vector3,
    target: THREE.Vector3,
    fov: number,
    roll: number
  ): void {
    this.camAnimTarget = {
      pos: pos.clone(),
      target: target.clone(),
      fov,
      roll,
    };
    this.prevCameraTime = performance.now();
    this.requestRender();
  }

  private getFocusTarget(): THREE.Vector3 {
    const st = useStudioStore.getState();
    if (st.selection?.kind === 'bone') {
      const rt = this.characterRuntimes.get(st.selection.characterId);
      const b = rt?.bonesByName.get(st.selection.boneName);
      if (b) return b.getWorldPosition(new THREE.Vector3());
    }
    if (st.selection?.kind === 'ik') {
      const rt = this.characterRuntimes.get(st.selection.characterId);
      const m = rt?.ikHandleMeshes.get(st.selection.targetKey);
      if (m) return m.position.clone();
    }
    if (st.selection?.kind === 'prop') {
      const b = this.getPropWorldBounds(st.selection.propId);
      if (b && !b.isEmpty()) return b.getCenter(new THREE.Vector3());
    }
    if (st.selection?.kind === 'referencePlane' && this.referencePlaneGroup.visible) {
      return this.referencePlaneGroup.position.clone();
    }
    if (st.activeCharacterId) {
      const rt = this.characterRuntimes.get(st.activeCharacterId);
      const hips = rt?.slotBones.get('Hips');
      if (hips) return hips.getWorldPosition(new THREE.Vector3());
    }
    return new THREE.Vector3(0, 0.92, 0);
  }

  /** The orthographic zoom is kept on its camera, so it is set apart from position and target. */
  public applyOrthoZoom(zoom: number | undefined): void {
    this.orthoCamera.zoom = safeZoom(zoom);
    this.orthoCamera.updateProjectionMatrix();
    this.requestRender();
  }

  private syncCameraStateToStore(): void {
    const st = useStudioStore.getState();
    const pos: [number, number, number] = [
      this.activeCamera.position.x,
      this.activeCamera.position.y,
      this.activeCamera.position.z,
    ];
    const tgt: [number, number, number] = [
      this.orbitControls.target.x,
      this.orbitControls.target.y,
      this.orbitControls.target.z,
    ];
    if (st.camera.useRenderCamera) {
      st.updateCamera({
        renderCameraState: {
          position: pos,
          target: tgt,
          fov: st.camera.fov,
          roll: st.camera.roll,
          orthographic: st.camera.orthographic,
          zoom: this.orthoCamera.zoom,
        },
      });
    } else {
      st.setViewportCamera(pos, tgt, this.orthoCamera.zoom);
    }
  }

  public toggleRenderCameraView(useRenderCam: boolean): void {
    const st = useStudioStore.getState();
    if (useRenderCam) {
      const r = st.camera.renderCameraState;
      st.updateCamera({
        useRenderCamera: true,
        fov: r.fov,
        roll: r.roll,
        orthographic: r.orthographic,
      });
      this.applyOrthoZoom(r.zoom);
      this.animateCameraTo(
        new THREE.Vector3(...r.position),
        new THREE.Vector3(...r.target),
        r.fov,
        r.roll
      );
    } else {
      const v = st.viewportCamera;
      st.updateCamera({ useRenderCamera: false });
      this.applyOrthoZoom(v.zoom);
      this.animateCameraTo(
        new THREE.Vector3(...v.position),
        new THREE.Vector3(...v.target),
        st.camera.fov,
        st.camera.roll
      );
    }
    this.syncRenderCameraHelper();
  }

  public syncRenderCameraToCurrentView(): void {
    const st = useStudioStore.getState();
    st.updateCamera({
      renderCameraState: {
        position: [
          this.activeCamera.position.x,
          this.activeCamera.position.y,
          this.activeCamera.position.z,
        ],
        target: [
          this.orbitControls.target.x,
          this.orbitControls.target.y,
          this.orbitControls.target.z,
        ],
        fov: st.camera.fov,
        roll: st.camera.roll,
        orthographic: st.camera.orthographic,
        zoom: this.orthoCamera.zoom,
      },
    });
    this.syncRenderCameraHelper();
  }

  // --- LIGHTING & ENVIRONMENT ---
  public syncLightsFromStore(): void {
    const st = useStudioStore.getState();

    // Dispose old lights
    for (const lr of this.lightRuntimes.values()) {
      this.lightsGroup.remove(lr.light);
      if (lr.targetObj) this.lightsGroup.remove(lr.targetObj);
      if (lr.helper) {
        lr.helper.traverse((obj) => {
          const anyObj = obj as THREE.Mesh | THREE.Line;
          if (anyObj.geometry) anyObj.geometry.dispose();
        });
        this.lightHelpersGroup.remove(lr.helper);
      }
      for (const m of lr.helperLineMats) m.dispose();
      for (const m of lr.helperMeshMats) m.dispose();
      this.lightHelpersGroup.remove(lr.gizmoProxy);
      (lr.gizmoProxy.material as THREE.Material).dispose();
      if ('dispose' in lr.light && typeof lr.light.dispose === 'function') {
        lr.light.dispose();
      }
    }
    this.lightRuntimes.clear();

    const shadowMapSize =
      st.environment.shadowQuality === 'high'
        ? 2048
        : st.environment.shadowQuality === 'medium'
          ? 1024
          : 512;

    for (const ld of st.lights) {
      this.createSingleLightRuntime(ld, shadowMapSize);
    }

    this.lightHelpersGroup.visible = st.display.showLightHelpers;
    this.updateLightHelperSelection();
    this.markShadowDirty();
    this.requestRender();
  }

  private orientLightHelper(lr: LightRuntime, ld: SceneLightData): void {
    if (!lr.helper) return;
    lr.helper.position.set(ld.position[0], ld.position[1], ld.position[2]);
    if (ld.type !== 'point') {
      const target = new THREE.Vector3(ld.target[0], ld.target[1], ld.target[2]);
      if (target.distanceToSquared(lr.helper.position) > 1e-6) {
        lr.helper.up.set(0, 1, 0);
        lr.helper.lookAt(target);
      }
    }
  }

  private updateLightHelperSelection(): void {
    const sel = useStudioStore.getState().selection;
    for (const lr of this.lightRuntimes.values()) {
      const isSel = sel?.kind === 'light' && sel.lightId === lr.id;
      for (const m of lr.helperLineMats) {
        m.opacity = isSel ? 1.0 : 0.72;
      }
      for (const m of lr.helperMeshMats) {
        const baseOp = (m.userData.baseOpacity as number) ?? 0.65;
        m.opacity = isSel ? Math.min(1.0, baseOp + 0.25) : baseOp;
      }
    }
  }

  private buildCustomLightHelper(
    ld: SceneLightData,
    colorHex: string
  ): {
    group: THREE.Group;
    lineMats: THREE.LineBasicMaterial[];
    meshMats: THREE.MeshBasicMaterial[];
  } {
    const group = new THREE.Group();
    group.name = `LightHelper_${ld.id}`;
    const lineMats: THREE.LineBasicMaterial[] = [];
    const meshMats: THREE.MeshBasicMaterial[] = [];

    const mkLineMat = (op = 0.75) => {
      const m = this.makeOverlayLineMat(colorHex, op);
      lineMats.push(m);
      return m;
    };
    const mkMeshMat = (op = 0.85, side: THREE.Side = THREE.DoubleSide) => {
      const m = this.makeOverlayMat(colorHex, op, side);
      m.userData.baseOpacity = op;
      meshMats.push(m);
      return m;
    };
    const circlePts = (radius: number, segs = 28, plane: 'xy' | 'xz' | 'yz' = 'xy', zOff = 0) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const c = Math.cos(a) * radius;
        const s = Math.sin(a) * radius;
        if (plane === 'xy') pts.push(new THREE.Vector3(c, s, zOff));
        else if (plane === 'xz') pts.push(new THREE.Vector3(c, 0, s));
        else pts.push(new THREE.Vector3(0, c, s));
      }
      return pts;
    };

    if (ld.type === 'point') {
      // Small glowing core orb + 3 orthogonal rings
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), mkMeshMat(0.95));
      orb.renderOrder = 935;
      orb.raycast = () => {};
      group.add(orb);

      const lm = mkLineMat(0.72);
      for (const plane of ['xy', 'xz', 'yz'] as const) {
        const ring = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(circlePts(0.115, 28, plane)),
          lm
        );
        ring.renderOrder = 934;
        ring.raycast = () => {};
        group.add(ring);
      }
    } else if (ld.type === 'spot') {
      // Emitter disc + cone frustum opening along +Z toward target + aim ray
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.048, 20), mkMeshMat(0.9));
      disc.renderOrder = 935;
      disc.raycast = () => {};
      group.add(disc);

      const coneLen = 0.56;
      const coneRad = Math.max(0.08, Math.tan(THREE.MathUtils.degToRad(Math.min(ld.angle, 72))) * coneLen);
      const lm = mkLineMat(0.78);
      const mouthRing = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(circlePts(coneRad, 32, 'xy', coneLen)),
        lm
      );
      mouthRing.renderOrder = 934;
      mouthRing.raycast = () => {};
      group.add(mouthRing);

      const ribPts: THREE.Vector3[] = [
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(coneRad, 0, coneLen),
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(-coneRad, 0, coneLen),
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, coneRad, coneLen),
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -coneRad, coneLen),
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, coneLen + 0.16),
      ];
      const ribs = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ribPts), lm);
      ribs.renderOrder = 934;
      ribs.raycast = () => {};
      group.add(ribs);
    } else if (ld.type === 'rect') {
      // Softbox rectangle frame + subtle translucent panel + cross + aim arrow along +Z
      const hw = THREE.MathUtils.clamp(ld.width * 0.35, 0.16, 0.85);
      const hh = THREE.MathUtils.clamp(ld.height * 0.35, 0.14, 0.72);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, hh * 2), mkMeshMat(0.14));
      panel.renderOrder = 933;
      panel.raycast = () => {};
      group.add(panel);

      const lm = mkLineMat(0.82);
      const framePts = [
        new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(hw, -hh, 0),
        new THREE.Vector3(hw, hh, 0), new THREE.Vector3(-hw, hh, 0),
        new THREE.Vector3(-hw, -hh, 0),
      ];
      const frame = new THREE.Line(new THREE.BufferGeometry().setFromPoints(framePts), lm);
      frame.renderOrder = 934;
      frame.raycast = () => {};
      group.add(frame);

      const crossPts = [
        new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(hw, hh, 0),
        new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(-hw, hh, 0),
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0.36),
        new THREE.Vector3(0, 0, 0.36), new THREE.Vector3(0.045, 0, 0.27),
        new THREE.Vector3(0, 0, 0.36), new THREE.Vector3(-0.045, 0, 0.27),
      ];
      const cross = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(crossPts), lm);
      cross.renderOrder = 934;
      cross.raycast = () => {};
      group.add(cross);
    } else {
      // Directional sun disc + halo ring + 8 sun rays + aim arrow along +Z
      const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(0.052, 20), mkMeshMat(0.95));
      sunDisc.renderOrder = 935;
      sunDisc.raycast = () => {};
      group.add(sunDisc);

      const lm = mkLineMat(0.82);
      const halo = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(circlePts(0.095, 28, 'xy', 0)),
        lm
      );
      halo.renderOrder = 934;
      halo.raycast = () => {};
      group.add(halo);

      const rayPts: THREE.Vector3[] = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        rayPts.push(
          new THREE.Vector3(Math.cos(a) * 0.115, Math.sin(a) * 0.115, 0),
          new THREE.Vector3(Math.cos(a) * 0.165, Math.sin(a) * 0.165, 0)
        );
      }
      // Aim shaft + chevron arrow pointing toward target (+Z)
      rayPts.push(
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0.46),
        new THREE.Vector3(0, 0, 0.46), new THREE.Vector3(0.055, 0, 0.35),
        new THREE.Vector3(0, 0, 0.46), new THREE.Vector3(-0.055, 0, 0.35),
        new THREE.Vector3(0, 0, 0.46), new THREE.Vector3(0, 0.055, 0.35),
        new THREE.Vector3(0, 0, 0.46), new THREE.Vector3(0, -0.055, 0.35)
      );
      const rays = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(rayPts), lm);
      rays.renderOrder = 934;
      rays.raycast = () => {};
      group.add(rays);
    }

    return { group, lineMats, meshMats };
  }

  private createSingleLightRuntime(ld: SceneLightData, shadowSize: number): void {
    const colorHex = ld.useKelvin ? kelvinToHex(ld.kelvin) : ld.color;
    let light: THREE.Light;
    let targetObj: THREE.Object3D | undefined;

    if (ld.type === 'point') {
      const pl = new THREE.PointLight(colorHex, ld.intensity, 25, 2);
      pl.castShadow = ld.castShadow && !this.isSoftwareGl;
      pl.shadow.mapSize.set(Math.min(shadowSize, 1024), Math.min(shadowSize, 1024));
      pl.shadow.bias = -0.002;
      light = pl;
    } else if (ld.type === 'spot') {
      const sl = new THREE.SpotLight(
        colorHex,
        ld.intensity,
        28,
        THREE.MathUtils.degToRad(ld.angle),
        ld.penumbra,
        2
      );
      sl.target.position.set(ld.target[0], ld.target[1], ld.target[2]);
      this.lightsGroup.add(sl.target);
      targetObj = sl.target;
      sl.castShadow = ld.castShadow && !this.isSoftwareGl;
      sl.shadow.mapSize.set(shadowSize, shadowSize);
      sl.shadow.bias = -0.0005;
      sl.shadow.radius = ld.shadowRadius;
      light = sl;
    } else if (ld.type === 'rect' && !this.isSoftwareGl) {
      const rl = new THREE.RectAreaLight(colorHex, ld.intensity, ld.width, ld.height);
      rl.position.set(ld.position[0], ld.position[1], ld.position[2]);
      rl.lookAt(ld.target[0], ld.target[1], ld.target[2]);
      light = rl;
    } else {
      const dl = new THREE.DirectionalLight(colorHex, ld.intensity);
      dl.target.position.set(ld.target[0], ld.target[1], ld.target[2]);
      this.lightsGroup.add(dl.target);
      targetObj = dl.target;
      dl.castShadow = ld.castShadow && !this.isSoftwareGl;
      dl.shadow.mapSize.set(shadowSize, shadowSize);
      const d = 2.6;
      dl.shadow.camera.left = -d;
      dl.shadow.camera.right = d;
      dl.shadow.camera.top = d;
      dl.shadow.camera.bottom = -d;
      dl.shadow.camera.near = 0.2;
      dl.shadow.camera.far = 16;
      dl.shadow.bias = -0.0004;
      dl.shadow.normalBias = 0.02;
      dl.shadow.radius = ld.shadowRadius;
      light = dl;
    }

    light.position.set(ld.position[0], ld.position[1], ld.position[2]);
    light.visible = ld.enabled;
    this.lightsGroup.add(light);

    const { group: helper, lineMats: helperLineMats, meshMats: helperMeshMats } =
      this.buildCustomLightHelper(ld, colorHex);
    helper.visible = ld.enabled;
    this.lightHelpersGroup.add(helper);

    // Invisible comfortable pick proxy sphere (visual comes from custom type-specific vector icon)
    const proxyMat = this.makeOverlayMat('#ffffff', 0.0);
    const gizmoProxy = new THREE.Mesh(this.lightProxyGeo, proxyMat);
    gizmoProxy.position.set(ld.position[0], ld.position[1], ld.position[2]);
    gizmoProxy.visible = ld.enabled;
    gizmoProxy.userData = { lightId: ld.id, lightName: ld.name };
    this.lightHelpersGroup.add(gizmoProxy);

    const lr: LightRuntime = {
      id: ld.id,
      type: ld.type,
      light,
      targetObj,
      helper,
      helperLineMats,
      helperMeshMats,
      gizmoProxy,
    };
    this.orientLightHelper(lr, ld);
    this.lightRuntimes.set(ld.id, lr);
  }

  public syncEnvironmentFromStore(): void {
    const st = useStudioStore.getState();
    const env = st.environment;

    this.scene.environmentIntensity = env.envIntensity;
    if ('environmentRotation' in this.scene) {
      this.scene.environmentRotation.y = THREE.MathUtils.degToRad(env.envRotation);
    }

    // Background
    const vp = st.display.viewParams;
    const mode = st.display.renderMode;
    if (mode === 'depth') {
      this.scene.background = new THREE.Color('#000000');
    } else if (mode === 'lineart' || mode === 'normal') {
      // Exact linear (0.5, 0.5, 1.0) so view-space normal shaders identify background pixels cleanly
      this.scene.background = new THREE.Color().setRGB(0.5, 0.5, 1.0, THREE.LinearSRGBColorSpace);
    } else if (mode === 'silhouette') {
      this.scene.background = new THREE.Color(vp.silhouette.bgColor);
    } else if (env.backgroundMode === 'transparent') {
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
    } else if (env.backgroundMode === 'solid') {
      this.scene.background = new THREE.Color(env.bgColor);
    } else {
      // Gradient canvas texture
      const c = document.createElement('canvas');
      c.width = 4;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, env.bgGradientTop);
      grad.addColorStop(1, env.bgGradientBottom);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 4, 256);
      this.gradientBgTexture?.dispose();
      this.gradientBgTexture = new THREE.CanvasTexture(c);
      this.gradientBgTexture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = this.gradientBgTexture;
    }

    // Seamless floor blend & horizon fog driven by Settings Panel
    const prefs = useSettingsStore.getState();
    const fadeEnd = THREE.MathUtils.clamp(prefs.floorBlendRadius, 6, 30);
    const softness = THREE.MathUtils.clamp(prefs.floorFadeSoftness, 0.25, 0.95);
    const fadeStart = Math.max(0.5, fadeEnd * (1 - softness));
    this.floorFadeUniforms.uFadeStart.value = fadeStart;
    this.floorFadeUniforms.uFadeEnd.value = fadeEnd;
    this.gridShaderMat.uniforms.uOpacity.value = prefs.gridOpacity;

    // Match subtle distant fog to backdrop so even tall studio props sit inside the cyclorama
    if (
      mode === 'depth' ||
      mode === 'normal' ||
      mode === 'lineart' ||
      mode === 'silhouette' ||
      env.backgroundMode === 'transparent'
    ) {
      this.scene.fog = null;
    } else {
      const fogHex =
        env.backgroundMode === 'solid' ? env.bgColor : env.bgGradientBottom;
      this.scene.fog = new THREE.Fog(fogHex, fadeEnd * 0.72, fadeEnd * 2.25);
    }

    // Ground & Grid
    const hideStage =
      mode === 'lineart' ||
      mode === 'depth' ||
      mode === 'normal' ||
      mode === 'silhouette';
    this.groundMesh.visible = env.showGround && !hideStage;
    if (env.groundShadowCatcher) {
      this.groundMesh.material = this.groundShadowMat;
    } else {
      this.groundSolidMat.color.set(
        env.backgroundMode === 'solid' ? env.bgColor : env.groundColor
      );
      this.groundMesh.material = this.groundSolidMat;
    }
    this.gridHelper.visible = env.showGrid && prefs.gridOpacity > 0.01 && !hideStage;
    this.lightHelpersGroup.visible = st.display.showLightHelpers;
    this.syncRenderCameraHelper();

    this.markShadowDirty();
    this.requestRender();
  }

  /**
   * Computes tight view-space near/far bounds across visible characters so Depth Map
   * maps the closest point to pure white (1.0) and farthest point to pure black (0.0).
   */
  private updateDynamicDepthBounds(cam: THREE.Camera): void {
    cam.updateMatrixWorld();
    const viewMatrix = cam.matrixWorldInverse;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const p = new THREE.Vector3();

    for (const rt of this.characterRuntimes.values()) {
      if (!rt.rootGroup.visible) continue;
      for (const bone of rt.bonesByName.values()) {
        bone.getWorldPosition(p);
        p.applyMatrix4(viewMatrix);
        const vz = -p.z;
        if (vz < minZ) minZ = vz;
        if (vz > maxZ) maxZ = vz;
      }
    }

    if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
      minZ = 0.5;
      maxZ = 5.0;
    } else {
      // Pad slightly for mesh volume beyond skeleton joints
      minZ = Math.max(0.05, minZ - 0.14);
      maxZ = maxZ + 0.14;
      if (maxZ - minZ < 0.08) maxZ = minZ + 0.08;
    }

    this.depthMaterial.uniforms.uNear.value = minZ;
    this.depthMaterial.uniforms.uFar.value = maxZ;
  }

  private updateKeyLightDirectionUniform(cam: THREE.Camera): void {
    // Pick strongest enabled directional or spot light as key light for cross-hatching shadows
    let bestLight: LightRuntime | null = null;
    let bestScore = -1;
    for (const lr of this.lightRuntimes.values()) {
      if (!lr.light.visible) continue;
      if (lr.type === 'directional' || lr.type === 'spot') {
        const score = lr.light.intensity * (lr.type === 'directional' ? 1.2 : 1.0);
        if (score > bestScore) {
          bestScore = score;
          bestLight = lr;
        }
      }
    }

    const dirWorld = new THREE.Vector3(0.45, 0.7, 0.55).normalize();
    if (bestLight) {
      const targetPos = new THREE.Vector3(0, 0.9, 0);
      bestLight.targetObj?.getWorldPosition(targetPos);
      const lightPos = new THREE.Vector3();
      bestLight.light.getWorldPosition(lightPos);
      const delta = lightPos.sub(targetPos);
      if (delta.lengthSq() > 1e-4) {
        dirWorld.copy(delta.normalize());
      }
    }

    // Transform world-space direction into view space matching MeshNormalMaterial output
    cam.updateMatrixWorld();
    const dirView = dirWorld.transformDirection(cam.matrixWorldInverse).normalize();
    this.edgePass.uniforms.uKeyLightDir.value.copy(dirView);
  }

  public syncViewModeParams(): void {
    const st = useStudioStore.getState();
    const mode = st.display.renderMode;
    const vp = st.display.viewParams;
    const fx = this.studioFXPass.uniforms;

    // Reset post-FX defaults
    fx.uAOEnabled.value = st.display.aoEnabled ? 1 : 0;
    fx.uAOIntensity.value = st.display.aoIntensity;
    fx.uAORadius.value = st.display.aoRadius;
    fx.uExposure.value = 1.0;
    fx.uContrast.value = 1.0;
    fx.uSaturation.value = 1.0;
    fx.uBrightness.value = 1.0;
    fx.uDepthMode.value = 0;
    fx.uDepthGamma.value = vp.depth.gamma;
    fx.uDepthInvert.value = vp.depth.invert ? 1 : 0;
    fx.uNormalMode.value = 0;
    fx.uNormalContrast.value = vp.normal.contrast;

    // Update live material colors/properties
    this.silhouetteMaterial.color.set(vp.silhouette.figureColor);
    this.wireframeMaterial.color.set(vp.wireframe.color);
    this.wireframeMaterial.opacity = vp.wireframe.opacity;
    this.wireframeMaterial.transparent = vp.wireframe.opacity < 0.99;

    const useColorGrading =
      (mode === 'shaded' &&
        (Math.abs(vp.shaded.exposure - 1) > 0.01 ||
          Math.abs(vp.shaded.contrast - 1) > 0.01 ||
          Math.abs(vp.shaded.saturation - 1) > 0.01)) ||
      (mode === 'unlit' &&
        (Math.abs(vp.unlit.brightness - 1) > 0.01 ||
          Math.abs(vp.unlit.saturation - 1) > 0.01));

    if (mode === 'shaded') {
      fx.uExposure.value = vp.shaded.exposure;
      fx.uContrast.value = vp.shaded.contrast;
      fx.uSaturation.value = vp.shaded.saturation;
    } else if (mode === 'unlit') {
      fx.uBrightness.value = vp.unlit.brightness;
      fx.uSaturation.value = vp.unlit.saturation;
    } else if (mode === 'depth') {
      fx.uDepthMode.value = 1;
      fx.uAOEnabled.value = 0;
      this.depthMaterial.uniforms.uNear.value = vp.depth.near;
      this.depthMaterial.uniforms.uFar.value = Math.max(vp.depth.near + 0.1, vp.depth.far);
    } else if (mode === 'normal') {
      fx.uNormalMode.value = 1;
      fx.uAOEnabled.value = 0;
    } else if (mode === 'lineart' || mode === 'silhouette') {
      fx.uAOEnabled.value = 0;
    }

    const needsFXForMode =
      (mode === 'depth' && (Math.abs(vp.depth.gamma - 1) > 0.01 || vp.depth.invert)) ||
      (mode === 'normal' && Math.abs(vp.normal.contrast - 1) > 0.01) ||
      useColorGrading;
    const allowAO =
      st.display.aoEnabled &&
      mode !== 'depth' &&
      mode !== 'normal' &&
      mode !== 'silhouette' &&
      mode !== 'lineart' &&
      mode !== 'skeleton';
    this.studioFXPass.enabled = allowAO || needsFXForMode;

    // Update Edge / Line-Art + Cross-Hatching uniforms
    const eu = this.edgePass.uniforms;
    if (mode === 'lineart') {
      eu.uLineArtOnly.value = 1;
      eu.uThickness.value = vp.lineart.thickness;
      eu.uThreshold.value = vp.lineart.threshold;
      eu.uOutlineColor.value.set(vp.lineart.inkColor);
      eu.uPaperColor.value.set(vp.lineart.paperColor);
      eu.uHatchDensity.value = vp.lineart.hatchDensity;
      eu.uHatchStrength.value = vp.lineart.hatchStrength;
      eu.uShadowThreshold.value = vp.lineart.shadowThreshold;
      eu.uHatchAngle.value = vp.lineart.hatchAngle;
      eu.uPaperGrain.value = vp.lineart.paperGrain;
      eu.uAOEnabled.value = st.display.aoEnabled ? 1 : 0;
      eu.uAOIntensity.value = st.display.aoIntensity;
      this.edgePass.enabled = true;
      this.updateKeyLightDirectionUniform(this.activeCamera);
    } else if (st.display.outlineEnabled) {
      eu.uLineArtOnly.value = 0;
      eu.uThickness.value = st.display.outlineThickness;
      eu.uOutlineColor.value.set(st.display.outlineColor);
      eu.uThreshold.value = 0.14;
      this.edgePass.enabled = true;
    } else {
      this.edgePass.enabled = false;
    }
  }

  // --- DISPLAY & RENDER MODES ---
  public applyRenderMode(): void {
    const st = useStudioStore.getState();
    const mode: RenderMode = st.display.renderMode;
    const vp = st.display.viewParams;

    // Reset overrideMaterial first
    this.scene.overrideMaterial = null;
    this.edgePass.enabled = false;
    this.outputPass.enabled = true;

    for (const rt of this.characterRuntimes.values()) {
      const char = st.characters.find((c) => c.id === rt.id);
      if (mode === 'clay' || (mode === 'shaded' && char?.clayOverride)) {
        const clayColor = mode === 'clay' ? vp.clay.color : (char?.clayColor ?? vp.clay.color);
        const clayRough = mode === 'clay' ? vp.clay.roughness : (char?.clayRoughness ?? vp.clay.roughness);
        const clayMetal = mode === 'clay' ? vp.clay.metalness : 0.03;
        for (const mesh of rt.meshes) {
          mesh.visible = true;
          const binding = rt.skinWeightHighlightBindings.find((b) => b.mesh === mesh);
          const key = `${rt.id}_${mesh.uuid}_${clayColor}_${clayRough}_${clayMetal}`;
          let clayMat = this.clayMaterialCache.get(key);
          if (!clayMat) {
            const baseClay = new THREE.MeshStandardMaterial({
              color: clayColor,
              roughness: clayRough,
              metalness: clayMetal,
            });
            clayMat = binding
              ? patchMaterialForSkinWeightHighlight(baseClay, binding.uniforms)
              : baseClay;
            this.clayMaterialCache.set(key, clayMat);
          }
          mesh.material = clayMat;
        }
      } else {
        for (const mesh of rt.meshes) {
          if (mode === 'skeleton') {
            mesh.visible = vp.skeleton.ghostOpacity > 0.01;
          } else {
            mesh.visible = true;
          }
          if (mode === 'shaded' && !char?.clayOverride) {
            const orig = rt.originalMaterials.get(mesh);
            if (orig) mesh.material = orig;
          } else if (mode === 'unlit') {
            const orig = rt.originalMaterials.get(mesh);
            const binding = rt.skinWeightHighlightBindings.find((b) => b.mesh === mesh);
            const toUnlit = (srcMat: THREE.Material): THREE.MeshBasicMaterial => {
              let unlit = this.unlitMaterialCache.get(srcMat);
              if (!unlit) {
                const std = srcMat as THREE.MeshStandardMaterial;
                const baseUnlit = new THREE.MeshBasicMaterial({
                  color: std.color ? std.color.clone() : new THREE.Color('#d5d0c8'),
                  map: std.map ?? null,
                });
                unlit = binding
                  ? patchMaterialForSkinWeightHighlight(baseUnlit, binding.uniforms)
                  : baseUnlit;
                this.unlitMaterialCache.set(srcMat, unlit);
              }
              return unlit;
            };
            if (Array.isArray(orig)) {
              mesh.material = orig.map((m) => toUnlit(m));
            } else if (orig) {
              mesh.material = toUnlit(orig);
            }
          } else if (mode === 'wireframe') {
            this.wireframeMaterial.wireframe = true;
            this.wireframeMaterial.color.set(vp.wireframe.color);
            this.wireframeMaterial.opacity = vp.wireframe.opacity;
            this.wireframeMaterial.transparent = vp.wireframe.opacity < 0.99;
            mesh.material = this.wireframeMaterial;
          } else if (mode === 'xray' || mode === 'skeleton') {
            const xKey = `${rt.id}_${mode}`;
            let xMat = this.xrayMaterialCache.get(xKey);
            if (!xMat) {
              xMat = new THREE.MeshStandardMaterial({
                color: mode === 'xray' ? vp.xray.color : '#64748b',
                roughness: 0.48,
                transparent: true,
                opacity: mode === 'xray' ? vp.xray.opacity : vp.skeleton.ghostOpacity,
                depthWrite: false,
              });
              this.xrayMaterialCache.set(xKey, xMat);
            } else {
              xMat.color.set(mode === 'xray' ? vp.xray.color : '#64748b');
              xMat.opacity = mode === 'xray' ? vp.xray.opacity : vp.skeleton.ghostOpacity;
            }
            mesh.material = xMat;
          } else if (mode === 'silhouette') {
            this.silhouetteMaterial.color.set(vp.silhouette.figureColor);
            mesh.material = this.silhouetteMaterial;
          }
        }
      }

      if (rt.skeletonHelper) {
        const sMat = rt.skeletonHelper.material;
        if (sMat && 'linewidth' in sMat) {
          (sMat as THREE.LineBasicMaterial).opacity = THREE.MathUtils.clamp(
            0.55 + vp.skeleton.boneScale * 0.3,
            0.4,
            1.0
          );
          (sMat as THREE.LineBasicMaterial).transparent = true;
        }
      }

      this.syncHandlesForRuntime(rt);
    }

    // Apply render modes cleanly to scene props too
    for (const pr of this.propRuntimes.values()) {
      const dataRt = this.propDataRuntimes.get(pr.dataId);
      for (const mesh of pr.meshes) {
        mesh.visible = mode !== 'skeleton' || vp.skeleton.ghostOpacity > 0.01;
        if (mode === 'shaded' && dataRt) {
          const keys = pr.meshMaterialKeys.get(mesh) ?? [];
          if (keys.length > 1) {
            mesh.material = keys.map((k) => dataRt.materials.get(k)!).filter(Boolean);
          } else if (keys[0] && dataRt.materials.get(keys[0])) {
            mesh.material = dataRt.materials.get(keys[0])!;
          }
        } else if (mode === 'clay') {
          const key = `prop_clay_${pr.id}_${mesh.uuid}_${vp.clay.color}_${vp.clay.roughness}_${vp.clay.metalness}`;
          let clayMat = this.clayMaterialCache.get(key);
          if (!clayMat) {
            clayMat = new THREE.MeshStandardMaterial({
              color: vp.clay.color,
              roughness: vp.clay.roughness,
              metalness: vp.clay.metalness,
            });
            this.clayMaterialCache.set(key, clayMat);
          }
          mesh.material = clayMat;
        } else if (mode === 'unlit' && dataRt) {
          const keys = pr.meshMaterialKeys.get(mesh) ?? [];
          const orig = keys[0] ? dataRt.materials.get(keys[0]) : undefined;
          if (orig) {
            let unlit = this.unlitMaterialCache.get(orig);
            if (!unlit) {
              unlit = new THREE.MeshBasicMaterial({
                color: orig.color.clone(),
                map: orig.map ?? null,
              });
              this.unlitMaterialCache.set(orig, unlit);
            }
            mesh.material = unlit;
          }
        } else if (mode === 'wireframe') {
          mesh.material = this.wireframeMaterial;
        } else if (mode === 'xray' || mode === 'skeleton') {
          const xKey = `__props__${mode}`;
          let xMat = this.xrayMaterialCache.get(xKey);
          if (!xMat) {
            xMat = new THREE.MeshStandardMaterial({
              color: mode === 'xray' ? vp.xray.color : '#64748b',
              roughness: 0.5,
              transparent: true,
              opacity: mode === 'xray' ? vp.xray.opacity : vp.skeleton.ghostOpacity,
              depthWrite: false,
            });
            this.xrayMaterialCache.set(xKey, xMat);
          } else {
            xMat.color.set(mode === 'xray' ? vp.xray.color : '#64748b');
            xMat.opacity = mode === 'xray' ? vp.xray.opacity : vp.skeleton.ghostOpacity;
          }
          mesh.material = xMat;
        } else if (mode === 'silhouette') {
          mesh.material = this.silhouetteMaterial;
        }
      }
    }

    if (mode === 'depth') {
      this.scene.overrideMaterial = this.depthMaterial;
      this.outputPass.enabled = false;
    } else if (mode === 'normal') {
      this.scene.overrideMaterial = this.normalMaterial;
      this.outputPass.enabled = false;
    } else if (mode === 'lineart') {
      this.scene.overrideMaterial = this.lineArtBaseMaterial;
      this.outputPass.enabled = false;
    }

    this.syncViewModeParams();
    this.syncEnvironmentFromStore();
    this.requestRender();
  }

  public syncAllCharacterHandles(): void {
    for (const rt of this.characterRuntimes.values()) {
      this.syncHandlesForRuntime(rt);
    }
    this.syncAllSkinWeightHighlightUniforms();
    this.requestRender();
  }

  public syncCharacterHand(charId: string, side: 'left' | 'right', finger?: FingerName): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt) return;
    if (finger) applySingleFingerPose(rt, side, char.hands[side], finger);
    else applyHandPoseToSkeleton(rt, side, char.hands[side]);
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.markShadowDirty();
    this.requestRender();
  }

  public syncAllCharactersState(options?: { syncHandsFromSliders?: boolean }): void {
    const st = useStudioStore.getState();
    const allLimitHits = new Set<string>();
    for (const char of st.characters) {
      const rt = this.characterRuntimes.get(char.id);
      if (!rt) continue;
      rt.rootGroup.position.set(...char.rootPosition);
      rt.rootGroup.quaternion.set(...char.rootRotation);
      applyCharacterProportions(rt, char.proportions);
      if (options?.syncHandsFromSliders === true || !char.hands.left.customDriven) {
        applyHandPoseToSkeleton(rt, 'left', char.hands.left);
      }
      if (options?.syncHandsFromSliders === true || !char.hands.right.customDriven) {
        applyHandPoseToSkeleton(rt, 'right', char.hands.right);
      }
      if (char.ik.enabled && char.rig.status !== 'unknown') {
        const hits = solveCharacterIK(rt, char, st.anatomicalLimits);
        hits.forEach((h) => allLimitHits.add(h));
        if (st.anatomicalLimits) {
          for (const [slot, bone] of Object.entries(rt.humanoidRig.slots)) {
            const rest = rt.humanoidRig.restPose.get(bone.name);
            if (
              rest &&
              isBoneAtAnatomicalLimit(
                bone,
                slot,
                rest.localQuaternion,
                rest.twistAxisLocal,
                rest.flexAxisLocal
              )
            ) {
              allLimitHits.add(bone.name);
            }
          }
        }
      }
      rt.boundsDirty = true;
      this.syncHandlesForRuntime(rt);
    }
    this.syncSelectionGizmo();
    this.markShadowDirty();
    this.requestRender();
  }

  public syncIKHandlesToSkeleton(charId: string, includePinned = false): void {
    const rt = this.characterRuntimes.get(charId);
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    if (!rt || !char) return;
    if (includePinned) {
      const targets = captureIKTargetsFromSkeleton(rt);
      const effectorRotations = captureEffectorRotationsFromSkeleton(rt);
      st.updateCharacter(charId, {
        ik: { ...char.ik, targets, effectorRotations },
      });
    } else {
      const synced = syncUnpinnedIKTargetsFromSkeleton(rt, char.ik);
      st.updateCharacter(charId, {
        ik: { ...char.ik, targets: synced.targets, effectorRotations: synced.effectorRotations },
      });
    }
    this.syncHandlesForRuntime(rt);
    this.syncSelectionGizmo();
  }

  public applySpineSliders(charId: string, bend: number, twist: number, lean: number): void {
    const rt = this.characterRuntimes.get(charId);
    if (!rt) return;
    applySpineAdjust(rt, bend, twist, lean);
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    if (char && char.ik.enabled) {
      solveCharacterIK(rt, char, st.anatomicalLimits, {
        onlyPinned: true,
        activeTarget: 'chest',
        solveHead: false,
      });
      const synced = syncUnpinnedIKTargetsFromSkeleton(rt, char.ik);
      st.updateCharacter(charId, {
        ik: { ...char.ik, targets: synced.targets, effectorRotations: synced.effectorRotations },
      });
    }
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.syncSelectionGizmo();
    this.markShadowDirty();
    this.requestRender();
  }

  // --- RENDERING ---
  public requestRender(): void {
    if (this.isDisposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      this.renderDirty = false;
      this.stepAndRender();

      const done = () => {
        this.renderBusy = false;
        if (
          this.renderDirty ||
          this.camAnimTarget ||
          this.orbitDampingActive ||
          this.isDraggingGizmo ||
          this.activeIKSnapAnimations.length > 0 ||
          this.pendingAutoposeMove !== null ||
          autoposeController.hasActiveStep() ||
          autoposeController.hasPendingTargetMotion()
        ) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      window.setTimeout(cb, 50);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.isDisposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        window.setTimeout(cb, 75);
      }
    };
    window.setTimeout(poll, 5);
  }

  private holdAllLockedParts(): void {
    for (const char of useStudioStore.getState().characters) {
      const rt = this.characterRuntimes.get(char.id);
      if (rt) holdLockedParts(rt, char);
    }
  }

  private stepAndRender(): void {
    const now = performance.now();
    const dt = Math.min((now - this.prevCameraTime) / 1000, 0.1);
    this.prevCameraTime = now;

    const showJitter = useSettingsStore.getState().showJitterPlot;
    const solveStartMs = showJitter ? performance.now() : 0;

    // Solve queued Autopose drag OR continue active foot stepping / exponential target smoothing
    if (this.activeAutoposePress && autoposeController.isDragging()) {
      const st = useStudioStore.getState();
      let res: { moved: boolean; balanced: boolean | null } | null = null;
      if (this.pendingAutoposeMove) {
        const pm = this.pendingAutoposeMove;
        this.pendingAutoposeMove = null;
        const ndc = this.getUnwarpedNDC(pm.clientX, pm.clientY);
        _raycaster.setFromCamera(ndc, this.activeCamera);
        res = autoposeController.updateDragFromRay(
          _raycaster.ray,
          pm.shiftKey,
          st.autoposeLimbOnly,
          st.autopose,
          st.anatomicalLimits,
          dt
        );
      } else if (
        autoposeController.hasActiveStep() ||
        autoposeController.hasPendingTargetMotion()
      ) {
        res = autoposeController.tickActiveDragAnimation(
          dt,
          st.autopose,
          st.anatomicalLimits
        );
      }
      if (res?.moved) {
        const rt = this.characterRuntimes.get(this.activeAutoposePress.characterId);
        if (rt) {
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
        }
        this.syncAutoposeOverlays();
        this.markShadowDirty();
      }
    } else if (autoposeController.isDragging() && (autoposeController.hasActiveStep() || autoposeController.hasPendingTargetMotion())) {
      const st = useStudioStore.getState();
      const res = autoposeController.tickActiveDragAnimation(
        dt,
        st.autopose,
        st.anatomicalLimits
      );
      if (res.moved) {
        const charId = autoposeController.getActiveSession()?.characterId;
        const rt = charId ? this.characterRuntimes.get(charId) : undefined;
        if (rt) {
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
        }
        this.syncAutoposeOverlays();
        this.markShadowDirty();
      }
    }

    // Phase 2: Solve queued hybrid direct-mesh drag (EXACTLY ONE deterministic solve pass per frame)
    if (this.activeHybridPress?.moved && this.hybridDragSession.active) {
      const hp = this.activeHybridPress;
      const elapsed = this.hybridDragSession.step(dt, (ctx) => {
        solveHybridDragFrame(ctx, hp.desc, hp.solveOptions);
      });
      if (elapsed >= 0) {
        const rt = this.characterRuntimes.get(hp.characterId);
        if (rt) {
          rt.boundsDirty = true;
          this.syncHybridIndicator(rt, hp.desc, true);
        }
        this.markShadowDirty();
      }
    }

    // Advance smooth ease-out IK snap-back animations (~150ms) when handles were released past reach tolerance.
    // Never run snap-back while any drag is active so it cannot fight user input.
    const isAnyDragActive =
      this.isDraggingGizmo ||
      Boolean(this.activeAutoposePress) ||
      Boolean(this.activeHybridPress) ||
      Boolean(this.activeContextualDrag) ||
      autoposeController.isDragging() ||
      Boolean(this.activeFingerDrag) ||
      Boolean(this.activeSpreadDrag);
    if (this.activeIKSnapAnimations.length > 0 && !isAnyDragActive) {
      const st = useStudioStore.getState();
      const remaining: SceneManager['activeIKSnapAnimations'] = [];
      let committedAny = false;

      for (const anim of this.activeIKSnapAnimations) {
        const rt = this.characterRuntimes.get(anim.charId);
        const char = st.characters.find((c) => c.id === anim.charId);
        if (!rt || !char) continue;

        const rawT = (now - anim.startTime) / Math.max(anim.durationMs, 1);
        const t = easeOutCubic(rawT);

        if (anim.kind === 'limb') {
          const info = getLimbChainInfo(rt, anim.key);
          if (!info) continue;
          const curPos = new THREE.Vector3().lerpVectors(anim.startPos, info.endWorldPos, t);
          const nextTargets = {
            ...char.ik.targets,
            [anim.key]: [curPos.x, curPos.y, curPos.z] as [number, number, number],
          };
          if (anim.mirrorKey) {
            const mPos = curPos.clone();
            rt.rootGroup.worldToLocal(mPos);
            mPos.x = -mPos.x;
            rt.rootGroup.localToWorld(mPos);
            nextTargets[anim.mirrorKey] = [mPos.x, mPos.y, mPos.z];
          }
          const workingChar: CharacterData = {
            ...char,
            ik: { ...char.ik, targets: nextTargets },
          };
          solveCharacterIK(rt, workingChar, st.anatomicalLimits, {
            activeTarget: anim.key,
            onlyTarget: true,
            mirrorTarget: anim.mirrorKey ?? undefined,
            allowHipsMove: false,
          });
          if (rawT >= 1) {
            const snap = snapshotBoneTransforms(rt);
            st.updateCharacter(rt.id, {
              boneRotations: snap.boneRotations,
              hipsPosition: snap.hipsPosition,
              ik: { ...char.ik, targets: nextTargets },
            });
            committedAny = true;
          } else {
            st.updateCharacter(rt.id, {
              ik: { ...char.ik, targets: nextTargets },
            });
            remaining.push(anim);
          }
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
          this.markShadowDirty();
        } else {
          const chain = getFingerChainGeometry(rt, anim.side, anim.finger);
          if (!chain) continue;
          const curPos = new THREE.Vector3().lerpVectors(anim.startPos, chain.tipPos, t);
          const dragKey = `${rt.id}:${anim.side}:${anim.finger}`;
          const oppDragKey = anim.mirrorSide
            ? `${rt.id}:${anim.mirrorSide}:${anim.finger}`
            : null;
          this.activeFingerDragTarget.set(dragKey, curPos.clone());
          solveFingerIK(rt, anim.side, anim.finger, curPos, anim.tipHookRad);
          if (anim.mirrorSide && oppDragKey) {
            const mPos = curPos.clone();
            rt.rootGroup.worldToLocal(mPos);
            mPos.x = -mPos.x;
            rt.rootGroup.localToWorld(mPos);
            this.activeFingerDragTarget.set(oppDragKey, mPos);
            solveFingerIK(rt, anim.mirrorSide, anim.finger, mPos, anim.tipHookRad);
          }
          if (rawT >= 1) {
            this.activeFingerDragTarget.delete(dragKey);
            if (oppDragKey) this.activeFingerDragTarget.delete(oppDragKey);
            const snap = snapshotBoneTransforms(rt);
            st.updateCharacter(rt.id, {
              boneRotations: snap.boneRotations,
              hipsPosition: snap.hipsPosition,
            });
            committedAny = true;
          } else {
            remaining.push(anim);
          }
          rt.boundsDirty = true;
          this.syncHandlesForRuntime(rt);
          this.markShadowDirty();
        }
      }

      this.activeIKSnapAnimations = remaining;
      if (committedAny || remaining.length > 0) {
        this.syncGizmoPoseFromSelection();
      }
    }

    // Sample joint displacement per frame (mm) and solve time (ms) for debug jitter plot
    if (showJitter) {
      const solveMs = performance.now() - solveStartMs;
      const activeId = useStudioStore.getState().activeCharacterId;
      const activeRt = activeId ? this.characterRuntimes.get(activeId) : undefined;
      if (activeRt) {
        jitterMonitor.sampleRuntime(activeRt, solveMs);
      }
    }

    // Smooth exponential camera animation
    if (this.camAnimTarget) {
      const k = 16;
      this.activeCamera.position.lerp(this.camAnimTarget.pos, 1 - Math.exp(-k * dt));
      this.orbitControls.target.lerp(this.camAnimTarget.target, 1 - Math.exp(-k * dt));
      if (this.activeCamera instanceof THREE.PerspectiveCamera) {
        this.activeCamera.fov = THREE.MathUtils.damp(
          this.activeCamera.fov,
          this.camAnimTarget.fov,
          k,
          dt
        );
        this.activeCamera.updateProjectionMatrix();
      }
      if (
        this.activeCamera.position.distanceToSquared(this.camAnimTarget.pos) < 1e-5 &&
        this.orbitControls.target.distanceToSquared(this.camAnimTarget.target) < 1e-5
      ) {
        this.activeCamera.position.copy(this.camAnimTarget.pos);
        this.orbitControls.target.copy(this.camAnimTarget.target);
        this.camAnimTarget = null;
        this.flushCameraStoreSync();
      }
    }

    // Restore standard Up before OrbitControls update, then apply Dutch Roll
    this.activeCamera.up.set(0, 1, 0);
    this.orbitControls.update();

    // Check if OrbitControls damping is still settling (tight threshold stops micro-slides promptly)
    if (this.orbitControls.enableDamping) {
      const moved =
        this.prevCamPos.distanceToSquared(this.activeCamera.position) > 1e-6 ||
        this.prevCamTarget.distanceToSquared(this.orbitControls.target) > 1e-6;
      this.prevCamPos.copy(this.activeCamera.position);
      this.prevCamTarget.copy(this.orbitControls.target);
      if (moved) {
        this.orbitDampingActive = true;
        this.scheduleCameraStoreSync();
      } else {
        this.orbitDampingActive = false;
      }
    } else {
      this.orbitDampingActive = false;
    }

    const rollDeg = useStudioStore.getState().camera.roll;
    if (Math.abs(rollDeg) > 0.01) {
      this.activeCamera.rotateZ(THREE.MathUtils.degToRad(rollDeg));
    }

    this.holdAllLockedParts();

    // Only update shadow maps when scene geometry, pose, or lights actually changed
    if (this.shadowDirty && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }

    const curDisplay = useStudioStore.getState().display;
    if (curDisplay.renderMode === 'depth' && curDisplay.viewParams.depth.autoRange) {
      this.updateDynamicDepthBounds(this.activeCamera);
    }
    if (curDisplay.renderMode === 'lineart') {
      this.updateKeyLightDirectionUniform(this.activeCamera);
    }

    const useComposer =
      this.fisheyePass.enabled || this.edgePass.enabled || this.studioFXPass.enabled;

    if (useComposer) {
      if (this.studioFXPass.enabled && this.studioFXPass.uniforms.uAOEnabled.value === 1) {
        this.renderAONormalDepthPass(this.activeCamera);
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.activeCamera);
    }

    // Render controllers, gizmo, root rings, finger curls & helpers in isolated overlayScene
    // so view modes (depth/normal/lineart/clay/xray/wireframe/silhouette) & outlines never affect them.
    if (this.editorGroup.visible) {
      this.blenderGizmo.updateVisuals(this.activeCamera);
      for (const rt of this.characterRuntimes.values()) {
        const headHandle = rt.ikHandleMeshes.get('head');
        if (headHandle?.visible) {
          headHandle.quaternion.copy(this.activeCamera.quaternion);
        }
      }
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(this.overlayScene, this.activeCamera);
      this.renderer.autoClear = true;
    }
  }

  /**
   * Synchronous offscreen/high-res export render respecting Render Camera,
   * Aspect Ratio, Transparent Background, Fisheye, and Special Passes.
   */
  public renderExportCanvas(options: {
    width: number;
    height: number;
    pass: 'shaded' | 'depth' | 'normal' | 'lineart';
    transparentBackground: boolean;
  }): HTMLCanvasElement {
    const st = useStudioStore.getState();
    const { width, height, pass, transparentBackground } = options;

    // Save current state
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevEditorVis = this.editorGroup.visible;
    const prevOverride = this.scene.overrideMaterial;
    const prevBg = this.scene.background;
    const prevGroundVis = this.groundMesh.visible;
    const prevEdgeEnabled = this.edgePass.enabled;
    const prevLineArtOnly = this.edgePass.uniforms.uLineArtOnly.value;
    const prevOutputEnabled = this.outputPass.enabled;
    const prevAspect = this.fisheyePass.uniforms.uAspect.value;
    const prevEdgeRes = this.edgePass.uniforms.uResolution.value.clone();

    const exportAspect = width / Math.max(height, 1);
    const exportCam = this.getExportCamera(exportAspect);

    const prevGridVis = this.gridHelper.visible;
    try {
      // Hide editor helpers & grid during clean export renders
      this.editorGroup.visible = false;
      this.gridHelper.visible = false;

      if (pass === 'depth') {
        this.updateDynamicDepthBounds(exportCam);
        this.scene.overrideMaterial = this.depthMaterial;
        this.scene.background = new THREE.Color('#000000');
        this.groundMesh.visible = false;
        this.outputPass.enabled = false;
        this.edgePass.enabled = false;
      } else if (pass === 'normal') {
        this.scene.overrideMaterial = this.normalMaterial;
        this.scene.background = new THREE.Color().setRGB(0.5, 0.5, 1.0, THREE.LinearSRGBColorSpace);
        this.groundMesh.visible = false;
        this.outputPass.enabled = false;
        this.edgePass.enabled = false;
      } else if (pass === 'lineart') {
        const vp = st.display.viewParams.lineart;
        this.scene.overrideMaterial = this.lineArtBaseMaterial;
        this.scene.background = new THREE.Color().setRGB(0.5, 0.5, 1.0, THREE.LinearSRGBColorSpace);
        this.groundMesh.visible = false;
        this.outputPass.enabled = false;
        this.edgePass.enabled = true;
        this.edgePass.uniforms.uLineArtOnly.value = 1;
        this.edgePass.uniforms.uThickness.value = vp.thickness;
        this.edgePass.uniforms.uThreshold.value = vp.threshold;
        this.edgePass.uniforms.uOutlineColor.value.set(vp.inkColor);
        this.edgePass.uniforms.uPaperColor.value.set(vp.paperColor);
        this.edgePass.uniforms.uHatchDensity.value = vp.hatchDensity;
        this.edgePass.uniforms.uHatchStrength.value = vp.hatchStrength;
        this.edgePass.uniforms.uShadowThreshold.value = vp.shadowThreshold;
        this.edgePass.uniforms.uHatchAngle.value = vp.hatchAngle;
        this.edgePass.uniforms.uPaperGrain.value = vp.paperGrain;
        this.edgePass.uniforms.uAOEnabled.value = st.display.aoEnabled ? 1 : 0;
        this.edgePass.uniforms.uAOIntensity.value = st.display.aoIntensity;
        this.updateKeyLightDirectionUniform(exportCam);
      } else if (transparentBackground) {
        this.scene.background = null;
        this.renderer.setClearColor(0x000000, 0);
        if (!st.environment.groundShadowCatcher) {
          this.groundMesh.visible = false;
        }
      }

      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      this.composer.setSize(width, height);
      this.aoTarget.setSize(width, height);
      this.renderPass.camera = exportCam;
      this.fisheyePass.uniforms.uAspect.value = exportAspect;
      this.studioFXPass.uniforms.uResolution.value.set(width, height);
      this.edgePass.uniforms.uResolution.value.set(width, height);

      const needsComposer =
        this.fisheyePass.enabled || this.edgePass.enabled || this.studioFXPass.enabled;
      if (needsComposer) {
        if (this.studioFXPass.enabled && this.studioFXPass.uniforms.uAOEnabled.value === 1) {
          this.renderAONormalDepthPass(exportCam);
        }
        this.composer.render();
      } else {
        this.renderer.render(this.scene, exportCam);
      }

      const outCanvas = document.createElement('canvas');
      outCanvas.width = width;
      outCanvas.height = height;
      const ctx = outCanvas.getContext('2d')!;
      ctx.drawImage(this.renderer.domElement, 0, 0, width, height);

      return outCanvas;
    } finally {
      this.renderPass.camera = this.activeCamera;
      this.editorGroup.visible = prevEditorVis;
      this.gridHelper.visible = prevGridVis;
      this.scene.overrideMaterial = prevOverride;
      this.scene.background = prevBg;
      this.groundMesh.visible = prevGroundVis;
      this.edgePass.enabled = prevEdgeEnabled;
      this.edgePass.uniforms.uLineArtOnly.value = prevLineArtOnly;
      this.outputPass.enabled = prevOutputEnabled;
      this.fisheyePass.uniforms.uAspect.value = prevAspect;
      this.edgePass.uniforms.uResolution.value.copy(prevEdgeRes);

      this.renderer.setPixelRatio(prevPixelRatio);
      this.renderer.setSize(prevSize.x, prevSize.y, false);
      this.composer.setSize(prevSize.x, prevSize.y);
      this.aoTarget.setSize(Math.max(Math.round(prevSize.x), 320), Math.max(Math.round(prevSize.y), 240));
      this.studioFXPass.uniforms.uResolution.value.copy(prevEdgeRes);
      this.syncViewModeParams();
      this.syncEnvironmentFromStore();
      this.requestRender();
    }
  }

  /**
   * Capture a clean thumbnail JPEG from the currently active camera (Work OR Render Cam)
   * with editor gizmos and grid hidden, matching the active view mode and AO/line-art settings.
   */
  public async renderActiveCameraThumbnail(width = 480, height = 300): Promise<Blob | null> {
    if (this.isDisposed) return null;

    const prevEditorVis = this.editorGroup.visible;
    const prevGridVis = this.gridHelper.visible;
    this.editorGroup.visible = false;
    this.gridHelper.visible = false;

    const curDisplay = useStudioStore.getState().display;
    if (curDisplay.renderMode === 'depth' && curDisplay.viewParams.depth.autoRange) {
      this.updateDynamicDepthBounds(this.activeCamera);
    }
    if (curDisplay.renderMode === 'lineart') {
      this.updateKeyLightDirectionUniform(this.activeCamera);
    }

    const useComposer =
      this.fisheyePass.enabled || this.edgePass.enabled || this.studioFXPass.enabled;
    if (useComposer) {
      if (this.studioFXPass.enabled && this.studioFXPass.uniforms.uAOEnabled.value === 1) {
        this.renderAONormalDepthPass(this.activeCamera);
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.activeCamera);
    }

    const src = this.renderer.domElement;
    const srcW = Math.max(src.width, 1);
    const srcH = Math.max(src.height, 1);
    const targetAspect = width / Math.max(height, 1);
    const srcAspect = srcW / srcH;

    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcAspect > targetAspect) {
      sw = Math.round(srcH * targetAspect);
      sx = Math.round((srcW - sw) * 0.5);
    } else {
      sh = Math.round(srcW / targetAspect);
      sy = Math.round((srcH - sh) * 0.5);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0f1218';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(src, sx, sy, sw, sh, 0, 0, width, height);
    }

    this.editorGroup.visible = prevEditorVis;
    this.gridHelper.visible = prevGridVis;
    this.requestRender();

    return new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.84);
    });
  }

  public getExportCamera(aspect: number): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    const st = useStudioStore.getState();
    const rc = st.camera.useRenderCamera
      ? {
          position: [
            this.activeCamera.position.x,
            this.activeCamera.position.y,
            this.activeCamera.position.z,
          ] as [number, number, number],
          target: [
            this.orbitControls.target.x,
            this.orbitControls.target.y,
            this.orbitControls.target.z,
          ] as [number, number, number],
          fov: st.camera.fov,
          roll: st.camera.roll,
          orthographic: st.camera.orthographic,
        }
      : st.camera.renderCameraState;

    const cam = rc.orthographic
      ? new THREE.OrthographicCamera((-2.4 * aspect) / 2, (2.4 * aspect) / 2, 1.2, -1.2, 0.05, 120)
      : new THREE.PerspectiveCamera(rc.fov, aspect, 0.05, 120);
    if (rc.orthographic) {
      cam.zoom = st.camera.useRenderCamera ? this.orthoCamera.zoom : safeZoom(st.camera.renderCameraState.zoom);
    }
    cam.position.set(...rc.position);
    cam.up.set(0, 1, 0);
    cam.lookAt(new THREE.Vector3(...rc.target));
    if (Math.abs(rc.roll) > 0.01) cam.rotateZ(THREE.MathUtils.degToRad(rc.roll));
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    return cam;
  }

  // --- SCENE PROPS, LINKED DATA & DRAG-DROP GHOST ---

  public registerPropDataRuntime(dataRt: PropDataRuntime): void {
    this.propDataRuntimes.set(dataRt.dataId, dataRt);
  }

  public getPropDataRuntime(dataId: string): PropDataRuntime | undefined {
    return this.propDataRuntimes.get(dataId);
  }

  /** Each prop mesh with its own material, whatever the view mode currently shows. */
  public getPropMaterials(): Map<THREE.Mesh, THREE.Material | THREE.Material[]> {
    const out = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    for (const pr of this.propRuntimes.values()) {
      const dataRt = this.propDataRuntimes.get(pr.dataId);
      for (const mesh of pr.meshes) {
        const own = (pr.meshMaterialKeys.get(mesh) ?? [])
          .map((k) => dataRt?.materials.get(k))
          .filter((m): m is THREE.MeshStandardMaterial => Boolean(m));
        if (own.length > 0) out.set(mesh, Array.isArray(mesh.material) ? own : own[0]);
      }
    }
    return out;
  }

  /** Visible props that are not held by any character. */
  public getLoosePropObjects(): THREE.Object3D[] {
    return this.propsGroup.children.filter((c) => c.visible);
  }

  public hasPropRuntime(propId: string): boolean {
    return this.propRuntimes.has(propId);
  }

  public getPropWorldTransform(
    propId: string
  ): { position: THREE.Vector3; quaternion: THREE.Quaternion } | null {
    const pr = this.propRuntimes.get(propId);
    if (!pr) return null;
    pr.rootGroup.updateWorldMatrix(true, false);
    return {
      position: pr.rootGroup.getWorldPosition(new THREE.Vector3()),
      quaternion: pr.rootGroup.getWorldQuaternion(new THREE.Quaternion()),
    };
  }

  public getPropWorldBounds(propId: string): THREE.Box3 | null {
    const pr = this.propRuntimes.get(propId);
    if (!pr) return null;
    pr.rootGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pr.rootGroup);
    return box.isEmpty() ? null : box;
  }

  public getHandBone(characterId: string, hand: HandSide): THREE.Bone | null {
    const rt = this.characterRuntimes.get(characterId);
    if (!rt) return null;
    const slot = hand === 'left' ? 'LeftHand' : 'RightHand';
    return rt.humanoidRig.getBone(slot) ?? null;
  }

  public syncPropInstanceToRuntime(inst: ScenePropInstance, sharedData: SharedPropData): void {
    const dataRt = this.propDataRuntimes.get(inst.dataId);
    if (!dataRt) return;

    let pr = this.propRuntimes.get(inst.id);
    if (!pr) {
      pr = instantiatePropFromDataRuntime(inst.id, dataRt, sharedData);
      this.propRuntimes.set(inst.id, pr);
      this.propsGroup.add(pr.rootGroup);
    } else if (pr.dataId !== inst.dataId) {
      // Data block was unlinked/relinked — swap meshes cleanly
      pr.rootGroup.parent?.remove(pr.rootGroup);
      pr = instantiatePropFromDataRuntime(inst.id, dataRt, sharedData);
      this.propRuntimes.set(inst.id, pr);
      this.propsGroup.add(pr.rootGroup);
    }

    // Resolve desired parent (scene root vs character hand bone)
    let desiredParent: THREE.Object3D = this.propsGroup;
    if (inst.attachment) {
      const bone = this.getHandBone(inst.attachment.characterId, inst.attachment.hand);
      if (bone) desiredParent = bone;
    }

    if (pr.rootGroup.parent !== desiredParent) {
      pr.rootGroup.parent?.remove(pr.rootGroup);
      desiredParent.add(pr.rootGroup);
    }

    // Compensate for any FBX/Mixamo armature scale (e.g. 0.01x) so attached props stay real-world size
    desiredParent.updateWorldMatrix(true, false);
    const parentWorldScale = new THREE.Vector3();
    desiredParent.getWorldScale(parentWorldScale);
    const invX = Math.abs(parentWorldScale.x) > 1e-5 ? 1 / parentWorldScale.x : 1;
    const invY = Math.abs(parentWorldScale.y) > 1e-5 ? 1 / parentWorldScale.y : 1;
    const invZ = Math.abs(parentWorldScale.z) > 1e-5 ? 1 / parentWorldScale.z : 1;
    pr.rootGroup.scale.set(invX, invY, invZ);

    pr.rootGroup.position.set(inst.position[0], inst.position[1], inst.position[2]);
    pr.rootGroup.quaternion.set(inst.rotation[0], inst.rotation[1], inst.rotation[2], inst.rotation[3]);
    pr.rootGroup.visible = inst.visible;

    // Apply shared scale & shadows
    const inner = pr.rootGroup.getObjectByName('PropModelInner');
    if (inner) {
      inner.scale.set(sharedData.scale[0], sharedData.scale[1], sharedData.scale[2]);
    }
    for (const m of pr.meshes) {
      m.castShadow = sharedData.castShadow;
      m.receiveShadow = sharedData.receiveShadow;
    }
    pr.rootGroup.updateMatrixWorld(true);
    this.markShadowDirty();
  }

  public syncSharedPropDataToRuntimes(sharedData: SharedPropData): void {
    const dataRt = this.propDataRuntimes.get(sharedData.dataId);
    if (!dataRt) return;
    syncDataRuntimeMaterials(dataRt, sharedData);

    for (const pr of this.propRuntimes.values()) {
      if (pr.dataId !== sharedData.dataId) continue;
      const inner = pr.rootGroup.getObjectByName('PropModelInner');
      if (inner) {
        inner.scale.set(sharedData.scale[0], sharedData.scale[1], sharedData.scale[2]);
      }
      for (const m of pr.meshes) {
        m.castShadow = sharedData.castShadow;
        m.receiveShadow = sharedData.receiveShadow;
      }
    }
    this.markShadowDirty();
    this.requestRender();
  }

  public removePropRuntime(propId: string): void {
    const pr = this.propRuntimes.get(propId);
    if (!pr) return;
    pr.rootGroup.parent?.remove(pr.rootGroup);
    this.propRuntimes.delete(propId);

    // Dispose unused PropDataRuntime materials if no remaining instance references it
    const stillUsed = Array.from(this.propRuntimes.values()).some((p) => p.dataId === pr.dataId);
    if (!stillUsed) {
      const dataRt = this.propDataRuntimes.get(pr.dataId);
      if (dataRt) {
        dataRt.materials.forEach((m) => m.dispose());
        this.propDataRuntimes.delete(pr.dataId);
      }
    }
    this.markShadowDirty();
    this.requestRender();
  }

  public syncAllPropsFromStore(): void {
    const st = useStudioStore.getState();
    const keepIds = new Set(st.props.map((p) => p.id));
    for (const id of Array.from(this.propRuntimes.keys())) {
      if (!keepIds.has(id)) this.removePropRuntime(id);
    }
    for (const inst of st.props) {
      const sd = st.propDataMap[inst.dataId];
      const dataRt = this.propDataRuntimes.get(inst.dataId);
      if (sd && dataRt) {
        this.syncPropInstanceToRuntime(inst, sd);
        syncDataRuntimeMaterials(dataRt, sd);
      }
    }
    this.applyRenderMode();
    this.syncSelectionGizmo();
  }

  /** Computes ground/surface-snapped position under screen coordinates for a prop drop preview. */
  public raycastPlacementSurface(
    clientX: number,
    clientY: number,
    ignorePropId?: string
  ): THREE.Vector3 {
    const ndc = this.getUnwarpedNDC(clientX, clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);

    // First try landing cleanly on top of existing props (e.g. cup onto table!)
    const surfaceTargets: THREE.Object3D[] = [];
    for (const pr of this.propRuntimes.values()) {
      if (!pr.rootGroup.visible || pr.id === ignorePropId) continue;
      surfaceTargets.push(...pr.meshes);
    }
    if (surfaceTargets.length > 0) {
      const hits = _raycaster.intersectObjects(surfaceTargets, false);
      if (hits.length > 0) {
        const hit = hits[0];
        if (hit.face) {
          const n = hit.face.normal
            .clone()
            .transformDirection(hit.object.matrixWorld);
          if (n.y > 0.55) {
            return hit.point.clone();
          }
        }
      }
    }

    // Fallback to floor plane y = 0
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const out = new THREE.Vector3();
    if (_raycaster.ray.intersectPlane(plane, out)) {
      out.x = THREE.MathUtils.clamp(out.x, -12, 12);
      out.z = THREE.MathUtils.clamp(out.z, -12, 12);
      out.y = 0;
      return out;
    }
    return new THREE.Vector3(0, 0, 0);
  }

  public setPropDropGhost(assetId: string, sourceRoot: THREE.Object3D): void {
    this.clearPropDropGhost();
    const built = buildDropGhostGroup(sourceRoot);
    this.dropGhost = {
      assetId,
      ...built,
      snappedPos: new THREE.Vector3(0, -built.minY, 0),
    };
    this.dropGhost.group.position.copy(this.dropGhost.snappedPos);
    this.scene.add(this.dropGhost.group);
    this.requestRender();
  }

  public updatePropDropGhost(clientX: number, clientY: number): void {
    if (!this.dropGhost) return;
    const hitPt = this.raycastPlacementSurface(clientX, clientY);
    this.dropGhost.snappedPos.set(hitPt.x, hitPt.y - this.dropGhost.minY, hitPt.z);
    this.dropGhost.group.position.set(hitPt.x, hitPt.y, hitPt.z);
    // Offset inner mesh upward so its bottom sits flush on hitPt.y while ground ring hugs surface
    this.dropGhost.inner.position.y = -this.dropGhost.minY;
    this.dropGhost.ring.position.y = 0.004;
    this.requestRender();
  }

  public getPropDropGhostPosition(): [number, number, number] | null {
    if (!this.dropGhost) return null;
    const p = this.dropGhost.snappedPos;
    return [p.x, p.y, p.z];
  }

  public clearPropDropGhost(): void {
    if (!this.dropGhost) return;
    this.scene.remove(this.dropGhost.group);
    this.dropGhost.materials.forEach((m) => m.dispose());
    this.dropGhost.ring.geometry.dispose();
    this.dropGhost = null;
    this.requestRender();
  }

  public syncAutoposeOverlays(): void {
    const st = useStudioStore.getState();
    const isAutopose = useSettingsStore.getState().posingMode === 'autopose';
    this.syncGoldPinHalos();
    if (!isAutopose) {
      this.autoposeGhostLines.visible = false;
      if (st.autoposeBalanced !== null) {
        st.setAutoposeBalanced(null);
      }
      this.syncContextualOverlays();
      return;
    }

    // Keep live CoM balance badge updated even when idle (e.g. after starter poses or mode switch)
    if (!autoposeController.isDragging() && st.activeCharacterId) {
      const activeRt = this.characterRuntimes.get(st.activeCharacterId);
      if (activeRt) {
        const com = computeCharacterCenterOfMass(activeRt, this.ctxScratchA);
        const hull = getGroundedSupportPolygonPoints(activeRt);
        if (hull.length >= 3) {
          const balanced = isPointInsideSupportPolygon(com.x, com.z, hull);
          if (st.autoposeBalanced !== balanced) {
            st.setAutoposeBalanced(balanced);
          }
        }
      }
    }
    this.syncContextualOverlays();

    // Start-of-Drag translucent Ghost wireframe silhouette
    const activeCharId =
      autoposeController.getActiveSession()?.characterId ?? st.activeCharacterId;
    const rt = activeCharId ? this.characterRuntimes.get(activeCharId) : undefined;
    const ghostSnap: PoseSnapshotBuffer | null =
      st.autopose.showGhost && activeCharId
        ? autoposeController.getStartDragPose(activeCharId)
        : null;

    if (rt && ghostSnap) {
      // Sample ghost world positions cleanly without disturbing live render buffers permanently
      const hips = rt.humanoidRig.getBone('Hips');
      const liveHipsPos = hips ? hips.position.clone() : null;
      const liveQuats: Array<{ bone: THREE.Bone; quat: THREE.Quaternion }> = [];
      for (let i = 0; i < AUTOPOSE_BODY_SLOTS.length; i++) {
        const b = rt.humanoidRig.getBone(AUTOPOSE_BODY_SLOTS[i]);
        if (b) liveQuats.push({ bone: b, quat: b.quaternion.clone() });
      }

      restorePoseSnapshotBuffer(rt, ghostSnap);
      const pts: Array<THREE.Vector3 | null> = AUTOPOSE_BODY_SLOTS.map((slot) => {
        const b = rt.humanoidRig.getBone(slot);
        if (!b) return null;
        const v = new THREE.Vector3();
        b.getWorldPosition(v);
        return v;
      });

      // Restore live skeleton pose immediately
      if (hips && liveHipsPos) hips.position.copy(liveHipsPos);
      for (const item of liveQuats) item.bone.quaternion.copy(item.quat);
      rt.rootGroup.updateMatrixWorld(true);

      const posAttr = this.autoposeGhostLines.geometry.getAttribute(
        'position'
      ) as THREE.BufferAttribute;
      let anyPair = false;
      for (let p = 0; p < this.autoposeGhostPairs.length; p++) {
        const [a, b] = this.autoposeGhostPairs[p];
        const va = pts[a];
        const vb = pts[b];
        if (va && vb) {
          posAttr.setXYZ(p * 2, va.x, va.y, va.z);
          posAttr.setXYZ(p * 2 + 1, vb.x, vb.y, vb.z);
          anyPair = true;
        } else {
          posAttr.setXYZ(p * 2, 0, -100, 0);
          posAttr.setXYZ(p * 2 + 1, 0, -100, 0);
        }
      }
      posAttr.needsUpdate = true;
      this.autoposeGhostLines.visible = anyPair;
    } else {
      this.autoposeGhostLines.visible = false;
    }
  }

  public applyAutoposeStarterPose(charId: string, poseId: AutoposeStarterPoseId): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;

    st.pushHistory(`Starter pose: ${poseId}`);
    applyAutoposeStarterPose(rt, char, poseId, st.anatomicalLimits);
    autoposeController.captureOriginalPose(charId, rt);
    const snap = snapshotBoneTransforms(rt);
    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);
    st.updateCharacter(charId, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: { ...char.ik, targets, effectorRotations: effRots },
    });
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.syncAutoposeOverlays();
    this.markShadowDirty();
    this.requestRender();
  }

  public applyAutoposeVariation(charId: string): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;

    st.pushHistory('Pose variation');
    applyAutoposeVariation(rt, char, st.autopose, st.anatomicalLimits);
    const snap = snapshotBoneTransforms(rt);
    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);
    st.updateCharacter(charId, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: { ...char.ik, targets, effectorRotations: effRots },
    });
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.syncAutoposeOverlays();
    this.markShadowDirty();
    this.requestRender();
  }

  public resetAutoposeDrag(charId?: string): void {
    const st = useStudioStore.getState();
    const targetId = charId ?? st.activeCharacterId;
    if (!targetId) return;
    const rt = this.characterRuntimes.get(targetId);
    if (!rt) return;
    if (autoposeController.resetLastDrag(rt, targetId)) {
      rt.boundsDirty = true;
      this.syncHandlesForRuntime(rt);
      this.syncAutoposeOverlays();
      this.markShadowDirty();
      this.requestRender();
      st.setStatusMessage('Reset drag to start pose');
    }
  }

  public getAutoposePinKeyForSelection(): string | null {
    const sel = useStudioStore.getState().selection;
    if (!sel) return null;
    if (sel.kind === 'ik') return sel.targetKey;
    if (sel.kind === 'bone') {
      const rt = this.characterRuntimes.get(sel.characterId);
      const slot = rt?.humanoidRig.boneToSlot.get(sel.boneName);
      if (!slot) return null;
      const idx = getAutoposeSlotIndex(slot);
      if (idx < 0) return null;
      const map: Partial<Record<string, string>> = {
        Hips: 'hips',
        Spine2: 'chest',
        Head: 'head',
        LeftHand: 'leftHand',
        RightHand: 'rightHand',
        LeftFoot: 'leftFoot',
        RightFoot: 'rightFoot',
      };
      return map[slot] ?? slot;
    }
    return null;
  }

  // ============================================================================
  // Stage 3: Contextual 3D Overlays, Gold Pin Halos & Toolbar Action API
  // ============================================================================

  private getLimbSlots(limb: IKLimb): [string, string, string] {
    switch (limb) {
      case 'leftArm':
        return ['LeftArm', 'LeftForeArm', 'LeftHand'];
      case 'rightArm':
        return ['RightArm', 'RightForeArm', 'RightHand'];
      case 'leftLeg':
        return ['LeftUpLeg', 'LeftLeg', 'LeftFoot'];
      case 'rightLeg':
        return ['RightUpLeg', 'RightLeg', 'RightFoot'];
    }
  }

  private getPinKeyBone(rt: CharacterRuntime, pinKey: string): THREE.Object3D | undefined {
    const slotMap: Record<string, string> = {
      leftHand: 'LeftHand',
      rightHand: 'RightHand',
      leftFoot: 'LeftFoot',
      rightFoot: 'RightFoot',
      leftElbow: 'LeftForeArm',
      rightElbow: 'RightForeArm',
      leftKnee: 'LeftLeg',
      rightKnee: 'RightLeg',
      leftShoulder: 'LeftShoulder',
      rightShoulder: 'RightShoulder',
      hips: 'Hips',
      spine: 'Spine',
      spine1: 'Spine1',
      chest: 'Spine2',
      head: 'Head',
    };
    const slot = slotMap[pinKey] ?? pinKey;
    return rt.humanoidRig.getBone(slot) ?? rt.bonesByName.get(pinKey);
  }

  public syncGoldPinHalos(): void {
    if (!this.hybridPinHalosGroup) return;
    const st = useStudioStore.getState();
    const settings = useSettingsStore.getState();
    const showPinHalos =
      settings.showPinRings || settings.showRigOverlay || st.display.showIKHandles;

    if (!showPinHalos) {
      for (let i = 0; i < this.hybridPinHaloPool.length; i++) {
        this.hybridPinHaloPool[i].visible = false;
        if (this.hybridPinHaloHitPool[i]) this.hybridPinHaloHitPool[i].visible = false;
      }
      return;
    }

    const sel = st.selection;
    let idx = 0;

    for (const char of st.characters) {
      const rt = this.characterRuntimes.get(char.id);
      if (!rt || !rt.rootGroup.visible) continue;
      const pinnedKeys = listPinnedJointKeys(char);
      for (const pinKey of pinnedKeys) {
        if (idx >= this.hybridPinHaloPool.length) break;
        const bone = this.getPinKeyBone(rt, pinKey);
        if (!bone) continue;
        bone.getWorldPosition(this.ctxScratchA);

        const isSelected =
          sel !== null &&
          'characterId' in sel &&
          sel.characterId === char.id &&
          ((sel.kind === 'bone' && sel.boneName === bone.name) ||
            (sel.kind === 'ik' && sel.targetKey === pinKey));

        const ring = this.hybridPinHaloPool[idx];
        const hit = this.hybridPinHaloHitPool[idx];
        idx++;

        ring.visible = true;
        ring.position.copy(this.ctxScratchA);
        ring.quaternion.copy(this.activeCamera.quaternion);
        const s = this.computeWorldScaleForMinPixels(this.ctxScratchA, 0.034, 12) / 0.034;
        const clampedScale = Math.max(0.45, Math.min(1.35, s * 0.65));
        ring.scale.setScalar(isSelected ? clampedScale * 1.18 : clampedScale);
        ring.material = isSelected ? this.hybridPinHaloSelectedMat : this.hybridPinHaloDefaultMat;

        if (hit) {
          hit.visible = true;
          hit.position.copy(this.ctxScratchA);
          hit.scale.setScalar(clampedScale);
          hit.userData.characterId = char.id;
          hit.userData.pinKey = pinKey;
          hit.userData.boneName = bone.name;
        }
      }
    }

    for (let i = idx; i < this.hybridPinHaloPool.length; i++) {
      this.hybridPinHaloPool[i].visible = false;
      if (this.hybridPinHaloHitPool[i]) this.hybridPinHaloHitPool[i].visible = false;
    }
  }

  private trySelectGoldPinHalo(e: PointerEvent): boolean {
    if (!this.hybridPinHalosGroup || this.hybridPinHaloHitPool.length === 0) return false;
    const targets: THREE.Object3D[] = [];
    for (let i = 0; i < this.hybridPinHaloHitPool.length; i++) {
      const hit = this.hybridPinHaloHitPool[i];
      if (hit.visible) targets.push(hit);
    }
    if (targets.length === 0) return false;

    const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);
    const hits = _raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return false;

    const data = hits[0].object.userData as {
      characterId?: string;
      pinKey?: string;
      boneName?: string;
    };
    if (!data.characterId || !data.boneName) return false;

    const st = useStudioStore.getState();
    if (isCharacterLocked(data.characterId, st.characters)) return false;
    st.setActiveCharacter(data.characterId);
    st.setSelection({
      kind: 'bone',
      characterId: data.characterId,
      boneName: data.boneName,
    });
    const rt = this.characterRuntimes.get(data.characterId);
    const meta = resolveContextControlMeta(useStudioStore.getState().selection, rt);
    st.setStatusMessage(
      meta ? `Selected pinned ${meta.label} — use bottom bar to unpin` : `Selected pinned joint`
    );
    this.syncGoldPinHalos();
    this.syncSelectionGizmo();
    this.requestRender();
    e.stopPropagation();
    return true;
  }

  private selectBoneWithRepeatTapCycle(
    clientX: number,
    clientY: number,
    characterId: string,
    pickedBoneName: string,
    e: PointerEvent
  ): void {
    const st = useStudioStore.getState();
    if (isCharacterLocked(characterId, st.characters)) return;
    const rt = this.characterRuntimes.get(characterId);
    if (!rt) return;

    const nowClick = performance.now();
    const spotTol = e.pointerType === 'touch' ? 10 : 6;
    const sameSpot =
      this.lastPickClickPos !== null &&
      Math.hypot(clientX - this.lastPickClickPos.x, clientY - this.lastPickClickPos.y) <= spotTol;

    let finalBoneName = pickedBoneName;
    if (e.shiftKey || e.altKey) {
      const pickedBone = rt.bonesByName.get(pickedBoneName);
      const currentBone =
        st.selection?.kind === 'bone' && st.selection.characterId === characterId
          ? (rt.bonesByName.get(st.selection.boneName) ?? null)
          : null;
      if (pickedBone) {
        finalBoneName = resolveModifierBoneSelection(
          pickedBone,
          rt.humanoidRig,
          { shiftKey: e.shiftKey, altKey: e.altKey },
          currentBone
        ).bone.name;
      }
    } else if (
      sameSpot &&
      st.selection?.kind === 'bone' &&
      st.selection.characterId === characterId
    ) {
      // Collect behind-mesh bone candidates on the same ray so repeat taps climb parent chain then cycle behind
      const candidates = this.pickInteractiveCandidates(clientX, clientY, true, false);
      const behindBoneNames: string[] = [];
      for (const c of candidates) {
        if (c.kind === 'bone' && c.characterId === characterId && c.boneName) {
          behindBoneNames.push(c.boneName);
        }
      }
      finalBoneName = resolveRepeatTapBone({
        pickedBoneName,
        currentSelectedBoneName: st.selection.boneName,
        sameSpot: true,
        behindBoneNames,
        humanoidRig: rt.humanoidRig,
        bonesByName: rt.bonesByName,
      });
    }

    this.lastPickClickPos = { x: clientX, y: clientY };
    this.lastPickClickTime = nowClick;
    st.setActiveCharacter(characterId);
    st.setSelection({ kind: 'bone', characterId, boneName: finalBoneName });
    this.syncSelectionGizmo();
    this.syncAllSkinWeightHighlightUniforms();
  }

  public syncContextualOverlays(): void {
    if (!this.contextualOverlayGroup) return;
    this.syncGoldPinHalos();

    const st = useStudioStore.getState();
    const isAutopose = useSettingsStore.getState().posingMode === 'autopose';
    const meta = resolveContextControlMeta(
      st.selection,
      st.selection && 'characterId' in st.selection
        ? this.characterRuntimes.get(st.selection.characterId)
        : undefined
    );

    const rt = meta ? this.characterRuntimes.get(meta.characterId) : undefined;
    const char = meta ? st.characters.find((c) => c.id === meta.characterId) : undefined;

    if (!meta || !rt || !char || !rt.rootGroup.visible) {
      this.contextualTwistRing.visible = false;
      this.contextualTwistHitMesh.visible = false;
      this.contextualPoleGroup.visible = false;
      this.contextualLookAtGroup.visible = false;
      return;
    }

    // Twist ring around limb shaft or wrist
    if (this.contextualTwistMode && meta.canTwist && meta.limb) {
      const [rootSlot, midSlot, endSlot] = this.getLimbSlots(meta.limb);
      const midBone = rt.humanoidRig.getBone(midSlot);
      const endBone = rt.humanoidRig.getBone(endSlot);
      const rootBone = rt.humanoidRig.getBone(rootSlot);
      if (midBone && endBone) {
        const useUpper =
          meta.slot === 'LeftArm' ||
          meta.slot === 'RightArm' ||
          meta.slot === 'LeftUpLeg' ||
          meta.slot === 'RightUpLeg';
        const anchorA = useUpper && rootBone ? rootBone : midBone;
        const anchorB = useUpper ? midBone : endBone;
        anchorA.getWorldPosition(this.ctxScratchA);
        anchorB.getWorldPosition(this.ctxScratchB);
        this.ctxScratchC.lerpVectors(this.ctxScratchA, this.ctxScratchB, 0.5);
        this.ctxScratchD.subVectors(this.ctxScratchB, this.ctxScratchA).normalize();
        if (this.ctxScratchD.lengthSq() > 1e-4) {
          this.ctxScratchQuatA.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            this.ctxScratchD
          );
          this.contextualTwistRing.position.copy(this.ctxScratchC);
          this.contextualTwistRing.quaternion.copy(this.ctxScratchQuatA);
          this.contextualTwistRing.visible = true;
          this.contextualTwistHitMesh.position.copy(this.ctxScratchC);
          this.contextualTwistHitMesh.quaternion.copy(this.ctxScratchQuatA);
          this.contextualTwistHitMesh.visible = true;
        }
      } else {
        this.contextualTwistRing.visible = false;
        this.contextualTwistHitMesh.visible = false;
      }
    } else {
      this.contextualTwistRing.visible = false;
      this.contextualTwistHitMesh.visible = false;
    }

    // Bend pole handle (Pose mode only)
    if (!isAutopose && this.contextualPoleMode && meta.canPole && meta.limb) {
      const [rootSlot, midSlot, endSlot] = this.getLimbSlots(meta.limb);
      const rootBone = rt.humanoidRig.getBone(rootSlot);
      const midBone = rt.humanoidRig.getBone(midSlot);
      const endBone = rt.humanoidRig.getBone(endSlot);
      if (rootBone && midBone && endBone) {
        midBone.getWorldPosition(this.ctxScratchA);
        const poleTuple = computePoleTargetPosition(rt, meta.limb);
        const polePos = this.ctxScratchB.set(poleTuple[0], poleTuple[1], poleTuple[2]);
        this.contextualPoleDot.position.copy(polePos);
        this.contextualPoleRing.position.copy(polePos);
        this.contextualPoleRing.quaternion.copy(this.activeCamera.quaternion);
        this.contextualPoleHitMesh.position.copy(polePos);
        const scale = this.computeWorldScaleForMinPixels(polePos, 0.015, 11);
        this.contextualPoleDot.scale.setScalar(scale);
        this.contextualPoleRing.scale.setScalar(scale);

        const attr = this.contextualPoleLine.geometry.getAttribute(
          'position'
        ) as THREE.BufferAttribute;
        attr.setXYZ(0, this.ctxScratchA.x, this.ctxScratchA.y, this.ctxScratchA.z);
        attr.setXYZ(1, polePos.x, polePos.y, polePos.z);
        attr.needsUpdate = true;
        this.contextualPoleGroup.visible = true;
      } else {
        this.contextualPoleGroup.visible = false;
      }
    } else {
      this.contextualPoleGroup.visible = false;
    }

    // Head Look-At target reticle
    if (this.contextualHeadLookAt && meta.canLookAt) {
      const headBone = rt.humanoidRig.getBone('Head');
      if (headBone) {
        headBone.getWorldPosition(this.ctxScratchA);
        const tArr = char.ik.targets.head;
        if (tArr) {
          this.ctxScratchB.set(tArr[0], tArr[1], tArr[2]);
          if (this.ctxScratchB.distanceToSquared(this.ctxScratchA) < 0.02) {
            this.ctxScratchB.copy(this.ctxScratchA).add(new THREE.Vector3(0, 0, 0.55));
          }
        } else {
          this.ctxScratchB.copy(this.ctxScratchA).add(new THREE.Vector3(0, 0, 0.55));
        }
        this.contextualLookAtDot.position.copy(this.ctxScratchB);
        this.contextualLookAtRing.position.copy(this.ctxScratchB);
        this.contextualLookAtRing.quaternion.copy(this.activeCamera.quaternion);
        this.contextualLookAtHitMesh.position.copy(this.ctxScratchB);
        const scale = this.computeWorldScaleForMinPixels(this.ctxScratchB, 0.016, 12);
        this.contextualLookAtDot.scale.setScalar(scale);
        this.contextualLookAtRing.scale.setScalar(scale);

        const attr = this.contextualLookAtLine.geometry.getAttribute(
          'position'
        ) as THREE.BufferAttribute;
        attr.setXYZ(0, this.ctxScratchA.x, this.ctxScratchA.y, this.ctxScratchA.z);
        attr.setXYZ(1, this.ctxScratchB.x, this.ctxScratchB.y, this.ctxScratchB.z);
        attr.needsUpdate = true;
        this.contextualLookAtGroup.visible = true;
      } else {
        this.contextualLookAtGroup.visible = false;
      }
    } else {
      this.contextualLookAtGroup.visible = false;
    }
  }

  private tryStartContextualOverlayDrag(e: PointerEvent): boolean {
    if (!this.contextualOverlayGroup) return false;
    const targets: THREE.Object3D[] = [];
    if (this.contextualTwistHitMesh.visible) targets.push(this.contextualTwistHitMesh);
    if (this.contextualPoleGroup.visible) targets.push(this.contextualPoleHitMesh);
    if (this.contextualLookAtGroup.visible) targets.push(this.contextualLookAtHitMesh);
    if (targets.length === 0) return false;

    const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);
    const hits = _raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return false;

    const hitObj = hits[0].object;
    const st = useStudioStore.getState();
    const sel = st.selection;
    const rt = sel && 'characterId' in sel ? this.characterRuntimes.get(sel.characterId) : undefined;
    const meta = resolveContextControlMeta(sel, rt);
    if (!meta || !rt) return false;

    const camDir = new THREE.Vector3();
    this.activeCamera.getWorldDirection(camDir).normalize();

    if (hitObj === this.contextualTwistHitMesh && meta.limb) {
      const [rootSlot, midSlot, endSlot] = this.getLimbSlots(meta.limb);
      const isUpper =
        meta.slot === 'LeftArm' ||
        meta.slot === 'RightArm' ||
        meta.slot === 'LeftUpLeg' ||
        meta.slot === 'RightUpLeg';
      const targetSlot = isUpper ? rootSlot : midSlot;
      const bone = rt.humanoidRig.getBone(targetSlot);
      const endBone = rt.humanoidRig.getBone(endSlot);
      if (!bone || !endBone) return false;
      const startWorldPos = this.contextualTwistRing.position.clone();
      const axisWorld = new THREE.Vector3();
      bone.getWorldPosition(this.ctxScratchA);
      endBone.getWorldPosition(this.ctxScratchB);
      axisWorld.subVectors(this.ctxScratchB, this.ctxScratchA).normalize();
      if (axisWorld.lengthSq() < 1e-4) axisWorld.set(0, 1, 0);

      this.activeContextualDrag = {
        kind: 'twist',
        pointerId: e.pointerId,
        characterId: meta.characterId,
        limb: meta.limb,
        startClientX: e.clientX,
        startClientY: e.clientY,
        moved: false,
        dragPlane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, startWorldPos),
        startWorldPos,
        startHandPos: new THREE.Vector3(),
        startHandQuat: new THREE.Quaternion(),
        startBoneQuat: bone.quaternion.clone(),
        startBoneName: bone.name,
        axisWorld,
      };
    } else if (hitObj === this.contextualPoleHitMesh && meta.limb) {
      const [, , endSlot] = this.getLimbSlots(meta.limb);
      const endBone = rt.humanoidRig.getBone(endSlot);
      if (!endBone) return false;
      const startWorldPos = this.contextualPoleDot.position.clone();
      const startHandPos = new THREE.Vector3();
      const startHandQuat = new THREE.Quaternion();
      endBone.getWorldPosition(startHandPos);
      extractWorldRotationQuat(endBone, startHandQuat);
      this.activeContextualDrag = {
        kind: 'pole',
        pointerId: e.pointerId,
        characterId: meta.characterId,
        limb: meta.limb,
        startClientX: e.clientX,
        startClientY: e.clientY,
        moved: false,
        dragPlane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, startWorldPos),
        startWorldPos,
        startHandPos,
        startHandQuat,
        startBoneQuat: new THREE.Quaternion(),
        startBoneName: null,
        axisWorld: new THREE.Vector3(0, 1, 0),
      };
    } else if (hitObj === this.contextualLookAtHitMesh) {
      const startWorldPos = this.contextualLookAtDot.position.clone();
      this.activeContextualDrag = {
        kind: 'lookAt',
        pointerId: e.pointerId,
        characterId: meta.characterId,
        limb: null,
        startClientX: e.clientX,
        startClientY: e.clientY,
        moved: false,
        dragPlane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, startWorldPos),
        startWorldPos,
        startHandPos: new THREE.Vector3(),
        startHandQuat: new THREE.Quaternion(),
        startBoneQuat: new THREE.Quaternion(),
        startBoneName: null,
        axisWorld: new THREE.Vector3(0, 1, 0),
      };
    } else {
      return false;
    }

    this.orbitControls.enabled = false;
    this.renderer.domElement.setPointerCapture?.(e.pointerId);
    this.renderer.domElement.style.cursor = 'grabbing';
    e.stopPropagation();
    return true;
  }

  private handleContextualOverlayDragMove(e: PointerEvent): boolean {
    const drag = this.activeContextualDrag;
    if (!drag || drag.pointerId !== e.pointerId) return false;

    const st = useStudioStore.getState();
    const rt = this.characterRuntimes.get(drag.characterId);
    const char = st.characters.find((c) => c.id === drag.characterId);
    if (!rt || !char) return true;

    if (!drag.moved) {
      const dist = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
      if (dist <= 2) return true;
      drag.moved = true;
      st.pushHistory(
        drag.kind === 'twist'
          ? 'Twist limb'
          : drag.kind === 'pole'
            ? 'Adjust limb bend'
            : 'Aim head look-at'
      );
    }

    if (drag.kind === 'twist' && drag.startBoneName) {
      const bone = rt.bonesByName.get(drag.startBoneName);
      if (bone) {
        const dx = e.clientX - drag.startClientX;
        const angleRad = dx * 0.015;
        bone.quaternion.copy(drag.startBoneQuat);
        rt.rootGroup.updateMatrixWorld(true);
        if (bone.parent) {
          extractWorldRotationQuat(bone.parent, this.ctxScratchQuatA);
          this.ctxScratchQuatB.setFromAxisAngle(drag.axisWorld, angleRad);
          extractWorldRotationQuat(bone, this.ctxScratchQuatA);
          // Apply twist delta in world space then convert back to local
          this.ctxScratchQuatB.multiply(this.ctxScratchQuatA);
          extractWorldRotationQuat(bone.parent, this.ctxScratchQuatA);
          bone.quaternion
            .copy(this.ctxScratchQuatA)
            .invert()
            .multiply(this.ctxScratchQuatB)
            .normalize();
        }
        rt.rootGroup.updateMatrixWorld(true);
        rt.boundsDirty = true;
        this.syncContextualOverlays();
        this.markShadowDirty();
        this.requestRender();
      }
      return true;
    }

    const ndc = this.getUnwarpedNDC(e.clientX, e.clientY);
    _raycaster.setFromCamera(ndc, this.activeCamera);
    if (!_raycaster.ray.intersectPlane(drag.dragPlane, this.ctxScratchA)) {
      return true;
    }

    if (drag.kind === 'pole' && drag.limb) {
      const slots = this.getLimbSlots(drag.limb);
      const rootBone = rt.humanoidRig.getBone(slots[0]);
      const midBone = rt.humanoidRig.getBone(slots[1]);
      const endBone = rt.humanoidRig.getBone(slots[2]);
      const lengths = rt.humanoidRig.activeLimbLengths[drag.limb];
      if (rootBone && midBone && endBone && lengths) {
        this.ctxScratchSet.clear();
        solveTwoBoneIK(
          rootBone,
          midBone,
          endBone,
          lengths.upper,
          lengths.lower,
          drag.startHandPos,
          this.ctxScratchA,
          drag.startHandQuat,
          1.0,
          st.anatomicalLimits,
          slots,
          rt,
          this.ctxScratchSet
        );
        rt.boundsDirty = true;
        this.syncContextualOverlays();
        this.markShadowDirty();
        this.requestRender();
      }
      return true;
    }

    if (drag.kind === 'lookAt') {
      this.ctxScratchSet.clear();
      solveHeadLookAtIK(rt, this.ctxScratchA, st.anatomicalLimits, this.ctxScratchSet, 0.35);
      this.contextualLookAtDot.position.copy(this.ctxScratchA);
      this.contextualLookAtRing.position.copy(this.ctxScratchA);
      this.contextualLookAtHitMesh.position.copy(this.ctxScratchA);
      const headBone = rt.humanoidRig.getBone('Head');
      if (headBone) {
        headBone.getWorldPosition(this.ctxScratchB);
        const attr = this.contextualLookAtLine.geometry.getAttribute(
          'position'
        ) as THREE.BufferAttribute;
        attr.setXYZ(0, this.ctxScratchB.x, this.ctxScratchB.y, this.ctxScratchB.z);
        attr.setXYZ(1, this.ctxScratchA.x, this.ctxScratchA.y, this.ctxScratchA.z);
        attr.needsUpdate = true;
      }
      rt.boundsDirty = true;
      this.markShadowDirty();
      this.requestRender();
      return true;
    }

    return true;
  }

  private finishContextualOverlayDrag(e: PointerEvent): boolean {
    const drag = this.activeContextualDrag;
    if (!drag || drag.pointerId !== e.pointerId) return false;
    this.activeContextualDrag = null;
    this.orbitControls.enabled = true;
    this.renderer.domElement.releasePointerCapture?.(e.pointerId);
    this.renderer.domElement.style.cursor = 'default';

    if (drag.moved) {
      const st = useStudioStore.getState();
      const rt = this.characterRuntimes.get(drag.characterId);
      const char = st.characters.find((c) => c.id === drag.characterId);
      if (rt && char) {
        const snap = snapshotBoneTransforms(rt);
        const targets = captureIKTargetsFromSkeleton(rt);
        if (drag.kind === 'lookAt') {
          const p = this.contextualLookAtDot.position;
          targets.head = [p.x, p.y, p.z];
        }
        st.updateCharacter(char.id, {
          boneRotations: snap.boneRotations,
          hipsPosition: snap.hipsPosition,
          ik: { ...char.ik, targets },
        });
        this.syncHandlesForRuntime(rt);
        this.syncSelectionGizmo();
        this.markShadowDirty();
      }
    }
    this.syncContextualOverlays();
    this.requestRender();
    return true;
  }

  public getContextualModes(): {
    twist: boolean;
    pole: boolean;
    rotate: boolean;
    lookAt: boolean;
  } {
    return {
      twist: this.contextualTwistMode,
      pole: this.contextualPoleMode,
      rotate: this.contextualFreeRotate,
      lookAt: this.contextualHeadLookAt,
    };
  }

  public toggleContextualTwistMode(): void {
    this.contextualTwistMode = !this.contextualTwistMode;
    if (this.contextualTwistMode) {
      this.contextualFreeRotate = false;
    }
    this.syncSelectionGizmo();
  }

  public toggleContextualPoleMode(): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (
      sel?.kind === 'ik' &&
      (sel.targetKey === 'leftElbowPole' ||
        sel.targetKey === 'rightElbowPole' ||
        sel.targetKey === 'leftKneePole' ||
        sel.targetKey === 'rightKneePole')
    ) {
      const rt = this.characterRuntimes.get(sel.characterId);
      const slotMap: Record<string, string> = {
        leftElbowPole: 'LeftForeArm',
        rightElbowPole: 'RightForeArm',
        leftKneePole: 'LeftLeg',
        rightKneePole: 'RightLeg',
      };
      const bone = rt?.humanoidRig.getBone(slotMap[sel.targetKey]);
      this.contextualPoleMode = false;
      if (bone) {
        st.setSelection({ kind: 'bone', characterId: sel.characterId, boneName: bone.name });
      }
      this.syncSelectionGizmo();
      return;
    }
    this.contextualPoleMode = !this.contextualPoleMode;
    this.syncSelectionGizmo();
  }

  public toggleContextualFreeRotate(): void {
    this.contextualFreeRotate = !this.contextualFreeRotate;
    if (this.contextualFreeRotate) {
      this.contextualTwistMode = false;
    }
    this.syncSelectionGizmo();
  }

  public toggleContextualHeadLookAt(): void {
    this.contextualHeadLookAt = !this.contextualHeadLookAt;
    this.syncSelectionGizmo();
  }

  public togglePelvisRotate(): void {
    const st = useStudioStore.getState();
    const charId =
      st.selection && 'characterId' in st.selection
        ? st.selection.characterId
        : st.activeCharacterId;
    if (!charId) return;
    const rt = this.characterRuntimes.get(charId);
    const hipsBone = rt?.humanoidRig.getBone('Hips');
    if (!hipsBone) return;

    const alreadyRotatingPelvis =
      st.selection?.kind === 'bone' &&
      st.selection.characterId === charId &&
      st.selection.boneName === hipsBone.name &&
      this.contextualFreeRotate;

    if (alreadyRotatingPelvis) {
      this.contextualFreeRotate = false;
      this.syncSelectionGizmo();
      return;
    }

    st.setActiveCharacter(charId);
    st.setTool('rotate');
    st.setSelection({ kind: 'bone', characterId: charId, boneName: hipsBone.name });
    this.contextualTwistMode = false;
    this.contextualFreeRotate = true;
    this.syncSelectionGizmo();
  }

  public getContextToolbarAnchor(): { x: number; y: number } | null {
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (!sel || !('characterId' in sel)) return null;
    const rt = this.characterRuntimes.get(sel.characterId);
    if (!rt || !rt.rootGroup.visible) return null;

    let found = false;
    if (sel.kind === 'bone') {
      const desc = resolveHybridChain(rt, sel.boneName);
      if (desc && computeHybridTargetAndAnchor(rt, desc, this.ctxScratchA, this.ctxScratchB)) {
        found = true;
      } else {
        const bone = rt.bonesByName.get(sel.boneName);
        if (bone) {
          bone.getWorldPosition(this.ctxScratchA);
          found = true;
        }
      }
    } else if (sel.kind === 'characterRoot') {
      rt.rootGroup.getWorldPosition(this.ctxScratchA);
      found = true;
    } else if (sel.kind === 'ik') {
      const handle = rt.ikHandleMeshes.get(sel.targetKey);
      if (handle) {
        handle.getWorldPosition(this.ctxScratchA);
        found = true;
      }
    } else if (sel.kind === 'palm') {
      const bone = rt.humanoidRig.getBone(sel.side === 'left' ? 'LeftHand' : 'RightHand');
      if (bone) {
        bone.getWorldPosition(this.ctxScratchA);
        found = true;
      }
    } else if (sel.kind === 'fingerIK') {
      const chain = getFingerChainGeometry(rt, sel.side, sel.finger);
      if (chain) {
        this.ctxScratchA.copy(chain.tipPos);
        found = true;
      }
    }

    if (!found) return null;

    this.ctxScratchA.project(this.activeCamera);
    if (this.ctxScratchA.z < -1 || this.ctxScratchA.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: (this.ctxScratchA.x * 0.5 + 0.5) * rect.width,
      y: (-this.ctxScratchA.y * 0.5 + 0.5) * rect.height,
    };
  }

  public mirrorSelectedPart(): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (!sel || sel.kind !== 'bone') return;
    const rt = this.characterRuntimes.get(sel.characterId);
    const char = st.characters.find((c) => c.id === sel.characterId);
    if (!rt || !char || isCharacterLocked(char.id, st.characters)) return;
    st.pushHistory('Mirror selected part');
    mirrorBoneLive(rt, sel.boneName);
    const snap = snapshotBoneTransforms(rt);
    st.updateCharacter(char.id, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: { ...char.ik, targets: captureIKTargetsFromSkeleton(rt) },
    });
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.syncSelectionGizmo();
    this.markShadowDirty();
    this.requestRender();
    st.setStatusMessage('Mirrored to opposite side');
  }

  public resetSelectedPart(): void {
    const st = useStudioStore.getState();
    const sel = st.selection;
    if (!sel || sel.kind !== 'bone') return;
    const rt = this.characterRuntimes.get(sel.characterId);
    const char = st.characters.find((c) => c.id === sel.characterId);
    if (!rt || !char || isCharacterLocked(char.id, st.characters)) return;
    st.pushHistory('Reset selected part');
    resetBoneOrLimb(rt, sel.boneName);
    const snap = snapshotBoneTransforms(rt);
    st.updateCharacter(char.id, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: { ...char.ik, targets: captureIKTargetsFromSkeleton(rt) },
    });
    rt.boundsDirty = true;
    this.syncHandlesForRuntime(rt);
    this.syncSelectionGizmo();
    this.markShadowDirty();
    this.requestRender();
    st.setStatusMessage('Reset part to rest pose');
  }

  public applyHandPresetQuick(charId: string, side: HandSide, preset: HandPreset): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;
    st.pushHistory(`Hand preset: ${preset}`);
    const base = HAND_PRESETS[preset];
    const nextHand: HandPoseState = {
      curl: { ...base.curl },
      spread: { ...base.spread },
      customDriven: false,
    };
    st.setCharacterHandState(charId, side, nextHand);
    applyHandPoseToSkeleton(rt, side, nextHand);
    const snap = snapshotBoneTransforms(rt);
    st.updateCharacter(charId, { boneRotations: snap.boneRotations });
    rt.boundsDirty = true;
    this.markShadowDirty();
    this.requestRender();
  }

  public setHandCurlAll(charId: string, side: HandSide, curlValue: number): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;
    const clamped = Math.max(0, Math.min(1, curlValue));
    const prev = char.hands[side];
    const nextHand: HandPoseState = {
      ...prev,
      curl: {
        thumb: clamped * 0.85,
        index: clamped,
        middle: clamped,
        ring: clamped,
        pinky: clamped,
      },
      customDriven: false,
    };
    st.setCharacterHandState(charId, side, nextHand);
    applyHandPoseToSkeleton(rt, side, nextHand);
    this.markShadowDirty();
    this.requestRender();
  }

  public setHandSpreadCup(charId: string, side: HandSide, spreadValue: number): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;
    const clamped = Math.max(-0.5, Math.min(1, spreadValue));
    const prev = char.hands[side];
    const nextHand: HandPoseState = {
      ...prev,
      spread: {
        thumb: clamped * 0.45,
        index: clamped * 0.35,
        middle: clamped * 0.05,
        ring: -clamped * 0.25,
        pinky: -clamped * 0.5,
      },
      palmSpread: clamped,
      customDriven: false,
    };
    st.setCharacterHandState(charId, side, nextHand);
    applyHandPoseToSkeleton(rt, side, nextHand);
    this.markShadowDirty();
    this.requestRender();
  }

  public zeroCharacterRootYaw(charId: string): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;
    st.pushHistory('Zero character yaw');
    rt.rootGroup.rotation.set(0, 0, 0);
    rt.rootGroup.updateMatrixWorld(true);
    st.updateCharacter(charId, {
      rootRotation: [0, 0, 0, 1],
    });
    rt.boundsDirty = true;
    this.syncSelectionGizmo();
    this.markShadowDirty();
    this.requestRender();
    st.setStatusMessage('Facing reset to front');
  }

  public resetCharacterRoot(charId: string): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;
    st.pushHistory('Reset character root');
    rt.rootGroup.position.set(0, 0, 0);
    rt.rootGroup.quaternion.identity();
    rt.rootGroup.updateMatrixWorld(true);
    st.updateCharacter(charId, {
      rootPosition: [0, 0, 0],
      rootRotation: [0, 0, 0, 1],
    });
    rt.boundsDirty = true;
    this.syncSelectionGizmo();
    this.markShadowDirty();
    this.requestRender();
    st.setStatusMessage('Character root reset');
  }

  public groundCharacterRoot(charId: string): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.characterRuntimes.get(charId);
    if (!char || !rt || isCharacterLocked(charId, st.characters)) return;
    st.pushHistory('Ground character to floor');
    const box = new THREE.Box3().setFromObject(rt.characterRoot);
    if (Number.isFinite(box.min.y)) {
      const nextY = rt.rootGroup.position.y - box.min.y;
      rt.rootGroup.position.y = nextY;
      rt.rootGroup.updateMatrixWorld(true);
      st.updateCharacter(charId, {
        rootPosition: [rt.rootGroup.position.x, nextY, rt.rootGroup.position.z],
      });
      rt.boundsDirty = true;
      this.syncSelectionGizmo();
      this.markShadowDirty();
      this.requestRender();
      st.setStatusMessage('Grounded to floor');
    }
  }

  public getHelperMirrorSlot(slot: string): string | null {
    return getMirrorSlot(slot);
  }

  public dispose(): void {
    this.isDisposed = true;
    cancelAnimationFrame(this.frameId);
    if (this.cameraSyncTimer !== null) {
      window.clearTimeout(this.cameraSyncTimer);
      this.cameraSyncTimer = null;
    }
    this.clearPropDropGhost();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointercancel', this.onPointerCancel);
    dom.removeEventListener('dblclick', this.onDoubleClick);
    window.removeEventListener('resize', this.onResize);

    this.autoposeGhostLines?.geometry.dispose();
    (this.autoposeGhostLines?.material as THREE.Material | undefined)?.dispose();
    this.contextualTwistRing?.geometry.dispose();
    (this.contextualTwistRing?.material as THREE.Material | undefined)?.dispose();
    this.contextualTwistHitMesh?.geometry.dispose();
    (this.contextualTwistHitMesh?.material as THREE.Material | undefined)?.dispose();
    this.contextualPoleDot?.geometry.dispose();
    (this.contextualPoleDot?.material as THREE.Material | undefined)?.dispose();
    this.contextualPoleRing?.geometry.dispose();
    (this.contextualPoleRing?.material as THREE.Material | undefined)?.dispose();
    this.contextualPoleLine?.geometry.dispose();
    (this.contextualPoleLine?.material as THREE.Material | undefined)?.dispose();
    this.contextualPoleHitMesh?.geometry.dispose();
    (this.contextualPoleHitMesh?.material as THREE.Material | undefined)?.dispose();
    this.contextualLookAtDot?.geometry.dispose();
    (this.contextualLookAtDot?.material as THREE.Material | undefined)?.dispose();
    this.contextualLookAtRing?.geometry.dispose();
    (this.contextualLookAtRing?.material as THREE.Material | undefined)?.dispose();
    this.contextualLookAtLine?.geometry.dispose();
    (this.contextualLookAtLine?.material as THREE.Material | undefined)?.dispose();
    this.contextualLookAtHitMesh?.geometry.dispose();
    (this.contextualLookAtHitMesh?.material as THREE.Material | undefined)?.dispose();
    if (this.hybridPinHaloPool.length > 0) {
      this.hybridPinHaloPool[0].geometry.dispose();
    }
    this.hybridPinHaloDefaultMat?.dispose();
    this.hybridPinHaloSelectedMat?.dispose();
    if (this.hybridPinHaloHitPool.length > 0) {
      this.hybridPinHaloHitPool[0].geometry.dispose();
      (this.hybridPinHaloHitPool[0].material as THREE.Material | undefined)?.dispose();
    }
    this.orbitControls.dispose();
    this.blenderGizmo.dispose();
    this.composer.dispose();
    this.aoTarget.dispose();
    this.aoNormalDepthMaterial.dispose();
    this.envMap?.dispose();
    this.gradientBgTexture?.dispose();
    this.referencePlaneTexture?.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }

  /**
   * Renders foreground characters and props into an offscreen normal+linear-depth buffer
   * with ground, grid, editor handles, and reference plane hidden so AO NEVER darkens the background.
   */
  private renderAONormalDepthPass(cam: THREE.Camera): void {
    const prevOverride = this.scene.overrideMaterial;
    const prevBg = this.scene.background;
    const prevTarget = this.renderer.getRenderTarget();
    const prevClearColor = this.renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = this.renderer.getClearAlpha();
    const prevGroundVis = this.groundMesh.visible;
    const prevGridVis = this.gridHelper.visible;
    const prevEditorVis = this.editorGroup.visible;
    const prevRefVis = this.referencePlaneGroup.visible;

    this.groundMesh.visible = false;
    this.gridHelper.visible = false;
    this.editorGroup.visible = false;
    this.referencePlaneGroup.visible = false;
    this.scene.background = null;
    this.scene.overrideMaterial = this.aoNormalDepthMaterial;

    this.renderer.setRenderTarget(this.aoTarget);
    this.renderer.setClearColor(new THREE.Color(0.5, 0.5, 1.0), 0.0);
    this.renderer.clear(true, true, false);
    this.renderer.render(this.scene, cam);

    this.renderer.setRenderTarget(prevTarget);
    this.renderer.setClearColor(prevClearColor, prevClearAlpha);
    this.scene.overrideMaterial = prevOverride;
    this.scene.background = prevBg;
    this.groundMesh.visible = prevGroundVis;
    this.gridHelper.visible = prevGridVis;
    this.editorGroup.visible = prevEditorVis;
    this.referencePlaneGroup.visible = prevRefVis;

    this.studioFXPass.uniforms.tNormalDepth.value = this.aoTarget.texture;
    this.studioFXPass.uniforms.uMaxDepth.value = this.aoMaxDepth;
  }

  /**
   * Lists all unique morph target / shape keys discovered across the character's meshes.
   */
  public getCharacterShapeKeys(charId: string): Array<{ name: string; value: number }> {
    const rt = this.characterRuntimes.get(charId);
    if (!rt) return [];
    const found = new Map<string, number>();
    for (const mesh of rt.meshes) {
      const dict = mesh.morphTargetDictionary;
      const infl = mesh.morphTargetInfluences;
      if (!dict || !infl) continue;
      for (const [name, idx] of Object.entries(dict)) {
        if (!found.has(name)) {
          const val = Number.isFinite(infl[idx]) ? infl[idx] : 0;
          found.set(name, THREE.MathUtils.clamp(val, 0, 1));
        }
      }
    }
    return Array.from(found.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Applies morph target / shape key weights across all matching meshes on a character.
   */
  public applyCharacterShapeKeys(charId: string, shapeKeys: Record<string, number>): void {
    const rt = this.characterRuntimes.get(charId);
    if (!rt) return;
    let changed = false;
    for (const mesh of rt.meshes) {
      const dict = mesh.morphTargetDictionary;
      const infl = mesh.morphTargetInfluences;
      if (!dict || !infl) continue;
      for (const [name, idx] of Object.entries(dict)) {
        const nextVal = shapeKeys[name];
        if (nextVal !== undefined && Number.isFinite(nextVal)) {
          infl[idx] = THREE.MathUtils.clamp(nextVal, 0, 1);
          changed = true;
        }
      }
    }
    if (changed) {
      this.markShadowDirty();
      this.requestRender();
    }
  }
}
