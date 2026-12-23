import * as THREE from 'three';
import {
  buildSceneProjectJSON,
  downloadBlob,
  downloadJSON,
  exportCharacterToGLB,
  AUTOSAVE_BACKUP_KEY,
  backupAutosave,
  loadProjectFromLocalStorage,
  readRawAutosave,
  renderOpenPoseCanvas,
  saveProjectToLocalStorage,
  validatePoseJSON,
  validateSceneJSON,
} from '../io/exporters';
import { getCharacterRecord } from '../io/libraryDB';
import { sceneProblem } from '../io/sceneValidation';
import { getProjectRecord } from '../io/projectsDB';
import {
  loadDefaultOrFallbackCharacter,
  loadModelFromBuffer,
  type LoadedModelResult,
} from '../io/modelLoader';
import { furnitureController } from './furnitureController';
import { libraryController } from './libraryController';
import { useInspectorPrefsStore } from '../store/useInspectorPrefsStore';
import { usePreloadStore } from '../store/usePreloadStore';
import { useProjectsStore } from '../store/useProjectsStore';
import { useSettingsStore } from '../store/useSettingsStore';
import {
  DEFAULT_AUTOPOSE_SETTINGS,
  DEFAULT_VIEW_PARAMS,
  createDefaultCharacterData,
  useStudioStore,
} from '../store/useStudioStore';
import type { CameraViewPreset } from './camera';
import type { HistorySnapshot } from './history';
import { holdLockedParts } from './partLocks';
import { clampExportSize } from '../io/exportSize';
import { DEFAULT_MODEL_ID, usesDefaultModel } from './modelRef';
import { shapeKeysForRestore, staleRuntimeIds } from './historyReconcile';
import {
  applyCharacterProportions,
  captureEffectorRotationsFromSkeleton,
  captureIKTargetsFromSkeleton,
  runIKSelfTest,
  solveCharacterIK,
} from './ik';
import {
  applyPoseJSONToRuntime,
  HAND_PRESETS,
  mirrorFullPose,
  resetBoneOrLimb,
  resetCharacterPose,
  restoreBoneTransforms,
  serializeCharacterPose,
  snapshotBoneTransforms,
} from './poseService';
import {
  ALL_MIXAMO_SLOTS,
  DEFAULT_PROPORTIONS,
  MIXAMO_FINGER_BONES,
  MIXAMO_REQUIRED_BONES,
  validateRigBones,
} from './rigSchema';
import {
  generateBoneOrientationDiagnostic,
  generateRigDebugReport,
  runLiveFKSelfTest,
} from './rigDiagnostics';
import { SceneManager } from './sceneManager';
import type {
  CharacterData,
  HandPreset,
  HandSide,
  IKLimb,
  LiveFKTestReport,
  PoseJSONV1,
  ProjectCategory,
  SceneProjectJSONV1,
  SelfTestReport,
  ViewModeParameters,
} from './types';

function mergeViewParams(saved?: Partial<ViewModeParameters>): ViewModeParameters {
  const base = structuredClone(DEFAULT_VIEW_PARAMS);
  if (!saved) return base;
  (Object.keys(base) as Array<keyof ViewModeParameters>).forEach((k) => {
    if (saved[k]) {
      base[k] = { ...base[k], ...saved[k] } as never;
    }
  });
  return base;
}

/** Store fields that end up in the saved scene. */
const SAVED_STATE_KEYS = [
  'characters',
  'activeCharacterId',
  'camera',
  'viewportCamera',
  'lights',
  'environment',
  'display',
  'anatomicalLimits',
  'mirrorMode',
  'snapIKOnRelease',
  'autopose',
  'props',
  'propDataMap',
] as const;

class StudioController {
  public sceneManager: SceneManager | null = null;
  /** Removes the autosave listeners; null while autosave is off. */
  private autosaveCleanup: (() => void) | null = null;
  private autosaveFailing = false;

  /** Source files of imported models, so undo can bring them back before the library has them. */
  private importedModels = new Map<string, { buffer: ArrayBuffer; fileName: string }>();
  /** Saved data of characters shown on the default rig because their model is missing. */
  private fallbackOriginals = new Map<
    string,
    Pick<CharacterData, 'rig' | 'boneRotations' | 'hipsPosition'>
  >();
  /** Undo and redo run one at a time because rebuilding a model is asynchronous. */
  private historyQueue: Promise<void> = Promise.resolve();
  /** Bumped when another scene replaces this one, to drop undo work still in flight. */
  private sceneGeneration = 0;

  public async mountViewport(container: HTMLElement): Promise<void> {
    if (this.sceneManager) {
      this.sceneManager.dispose();
    }

    const preload = usePreloadStore.getState();
    const settings = useSettingsStore.getState();
    const st = useStudioStore.getState();

    preload.begin([
      { id: 'engine', label: '3D studio & lighting environment', status: 'active' },
      { id: 'character', label: 'Default character rig (X Bot)', status: 'pending' },
      { id: 'libraries', label: 'Character & pose libraries', status: 'pending' },
      {
        id: 'furniture',
        label: 'Furniture & prop catalog',
        status: 'pending',
        meta: settings.preloadFurnitureModels ? 'Queued' : 'On demand',
      },
      { id: 'shaders', label: 'Viewport shaders & controls', status: 'pending' },
    ]);
    preload.setStatus(0.06, 'Initializing 3D studio...', 'Creating WebGL renderer & lighting rig');

    const sm = new SceneManager(container);
    this.sceneManager = sm;
    settings.setIsSoftwareGl(sm.isSoftwareGl);
    sm.syncGizmoSettings();
    sm.syncShadowQuality();
    preload.setTaskStatus('engine', 'done', sm.isSoftwareGl ? 'Software GL' : 'GPU ready');

    // Stage 2: Character / saved scene
    preload.setTaskStatus('character', 'active', 'Loading...');
    preload.setStatus(0.18, 'Loading character rig...', 'Restoring scene & default_model.fbx');
    const rawAutosave = readRawAutosave();
    let autosaveSafe = true;
    try {
      const saved = loadProjectFromLocalStorage();
      if (rawAutosave && !saved) throw new Error('The autosaved scene is damaged.');
      if (saved && saved.characters.length > 0) {
        const missing = await this.restoreSceneProject(saved, true);
        if (missing.length > 0) {
          st.setErrorMessage(
            `Could not load the model for ${missing.join(', ')}; showing the default rig. The saved reference is kept.`
          );
        }
        preload.setTaskStatus(
          'character',
          'done',
          `${saved.characters.length} restored`
        );
      } else {
        await this.addDefaultCharacter();
        preload.setTaskStatus('character', 'done', 'X Bot ready');
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Failed to initialize scene.';
      // Copy the autosave aside before anything can overwrite it.
      autosaveSafe = !rawAutosave || backupAutosave(rawAutosave);
      for (const rt of sm.getAllRuntimes()) sm.removeCharacterRuntime(rt.id);
      useStudioStore.setState({ characters: [], activeCharacterId: null, selection: null });
      await this.addDefaultCharacter();
      st.setErrorMessage(
        !rawAutosave
          ? reason
          : autosaveSafe
            ? `Your last scene could not be restored (${reason}). A copy is kept in browser storage as "${AUTOSAVE_BACKUP_KEY}".`
            : `Your last scene could not be restored (${reason}) or backed up, so autosave is off to protect it.`
      );
      preload.setTaskStatus('character', 'done', 'Fallback ready');
    } finally {
      st.setLoadingMessage(null);
    }

    // Stage 3: Libraries & UI prefs (IndexedDB metadata + cached thumbnails)
    preload.setTaskStatus('libraries', 'active', 'Reading...');
    preload.setStatus(0.36, 'Loading saved libraries...', 'Characters, body poses & hand presets');
    libraryController.attachStudioHooks({
      getSceneManager: () => this.sceneManager,
      spawnCharacter: (loaded, mode, displayName, libraryCharacterId) => {
        this.spawnCharacterFromLibrary(loaded, mode, displayName, libraryCharacterId);
      },
    });
    try {
      await Promise.all([
        useInspectorPrefsStore.getState().hydrate(),
        useProjectsStore.getState().init(),
        settings.preloadLibraryThumbnails
          ? libraryController.init()
          : Promise.resolve(),
        settings.preloadLibraryThumbnails
          ? furnitureController.initThumbsFromDB()
          : Promise.resolve(),
      ]);
      if (!settings.preloadLibraryThumbnails) {
        void libraryController.init();
      }
      preload.setTaskStatus('libraries', 'done', 'Indexed');
    } catch {
      preload.setTaskStatus('libraries', 'done', 'Ready');
    }

    // Stage 4: Preload bundled furniture / prop templates into cache
    if (settings.preloadFurnitureModels) {
      preload.setTaskStatus('furniture', 'active', '0%');
      preload.setStatus(0.46, 'Preloading furniture & props...', 'Caching bundled GLB assets');
      const result = await furnitureController.preloadAllTemplates(
        (done, total, currentName) => {
          const frac = total > 0 ? done / total : 1;
          preload.setTaskStatus('furniture', 'active', `${done}/${total}`);
          preload.setStatus(
            0.46 + frac * 0.44,
            `Loading prop: ${currentName}`,
            `${done} of ${total} bundled models cached`
          );
        },
        sm.isSoftwareGl ? 4 : 8
      );
      preload.setTaskStatus(
        'furniture',
        'done',
        `${result.loaded} ready`
      );
    } else {
      preload.setTaskStatus('furniture', 'done', 'Skipped');
    }

    // Stage 5: Final shader warm-up & initial frame render
    preload.setTaskStatus('shaders', 'active', 'Compiling...');
    preload.setStatus(0.94, 'Preparing viewport...', 'Blending studio floor & warming shaders');
    sm.syncEnvironmentFromStore();
    sm.syncSelectionGizmo();
    sm.warmUpShaders();
    sm.requestRender();
    preload.setTaskStatus('shaders', 'done', 'Ready');

    if (autosaveSafe) this.startAutosave();

    // Let progress bar settle cleanly at 100% for one short frame before fading out
    preload.setStatus(1, 'Workspace ready', 'Opening FigureStudio');
    await new Promise((resolve) => window.setTimeout(resolve, 140));
    preload.finish();
  }

  public stopAutosave(): void {
    this.autosaveCleanup?.();
    this.autosaveCleanup = null;
  }

  public unmountViewport(): void {
    this.stopAutosave();
    this.sceneManager?.dispose();
    this.sceneManager = null;
  }

  /**
   * Saves shortly after the scene changes, and again when the page is hidden or
   * closed, which also covers edits that only reached the 3D runtime.
   */
  public startAutosave(): void {
    this.stopAutosave();
    let timer: number | null = null;
    const flush = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      this.persistAutosave();
    };
    const unsubscribe = useStudioStore.subscribe((state, prev) => {
      // Not restarted on later changes, so a long drag cannot postpone the save.
      if (timer !== null) return;
      if (SAVED_STATE_KEYS.some((key) => state[key] !== prev[key])) {
        timer = window.setTimeout(flush, 1000);
      }
    });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    this.autosaveCleanup = () => {
      if (timer !== null) window.clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }

  public buildCurrentScenePayload(): SceneProjectJSONV1 {
    const st = useStudioStore.getState();
    const syncedChars = st.characters.map((c) => {
      const rt = this.sceneManager?.getRuntime(c.id);
      if (!rt) return c;
      const snap = snapshotBoneTransforms(rt);
      const original = this.fallbackOriginals.get(c.id);
      if (original) {
        // Keep the missing model's data so it comes back when the model does.
        return {
          ...c,
          rig: original.rig,
          boneRotations: { ...original.boneRotations, ...snap.boneRotations },
          hipsPosition: original.hipsPosition,
        };
      }
      return { ...c, boneRotations: snap.boneRotations, hipsPosition: snap.hipsPosition };
    });

    return buildSceneProjectJSON({
      characters: syncedChars,
      activeCharacterId: st.activeCharacterId,
      camera: st.camera,
      viewportCamera: st.viewportCamera,
      lights: st.lights,
      environment: st.environment,
      display: st.display,
      anatomicalLimits: st.anatomicalLimits,
      mirrorMode: st.mirrorMode,
      snapIKOnRelease: st.snapIKOnRelease,
      autopose: st.autopose,
      props: st.props,
      propDataMap: st.propDataMap,
    });
  }

  public persistAutosave(): void {
    const st = useStudioStore.getState();
    if (st.characters.length === 0) return;
    const saved = saveProjectToLocalStorage(this.buildCurrentScenePayload());
    // Warn once per failure streak, not on every attempt.
    if (!saved && !this.autosaveFailing) {
      st.setErrorMessage(
        'Autosave failed: browser storage is full or blocked. Export the scene JSON to keep your work.'
      );
    }
    this.autosaveFailing = !saved;
  }

  public async saveCurrentProject(
    name: string,
    category: ProjectCategory,
    saveAs = false
  ): Promise<void> {
    const st = useStudioStore.getState();
    const ps = useProjectsStore.getState();
    const scene = this.buildCurrentScenePayload();
    const now = Date.now();
    const existingId = saveAs ? null : ps.activeProjectId;
    const id =
      existingId ?? `proj_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    let thumbnail: Blob | null = null;
    if (this.sceneManager) {
      thumbnail = await this.sceneManager.renderActiveCameraThumbnail(480, 300);
    }

    const existingRecord = existingId ? await getProjectRecord(existingId) : null;
    await ps.upsertRecord({
      id,
      name: name.trim() || 'Untitled Scene',
      category,
      createdAt: existingRecord?.createdAt ?? now,
      updatedAt: now,
      thumbnail,
      characterCount: scene.characters.length,
      characterNames: scene.characters.map((c) => c.name),
      cameraMode: scene.camera.useRenderCamera ? 'render' : 'work',
      scene,
    });
    saveProjectToLocalStorage(scene);
    st.setStatusMessage(`Saved project "${name.trim() || 'Untitled Scene'}"`);
  }

  public async openSavedProject(id: string): Promise<void> {
    const st = useStudioStore.getState();
    const record = await getProjectRecord(id);
    if (!record) {
      st.setErrorMessage('Saved project could not be found.');
      return;
    }
    st.setLoadingMessage(`Opening "${record.name}"...`);
    try {
      const problem = sceneProblem(record.scene);
      if (problem) throw new Error(`"${record.name}" is damaged (bad value: ${problem}).`);
      const fallbackNames = await this.restoreSceneProject(record.scene, false);
      useProjectsStore.getState().setActiveProject(record.id, record.name, record.category);
      useProjectsStore.getState().setPanelOpen(false);
      saveProjectToLocalStorage(record.scene);
      if (fallbackNames.length > 0) {
        st.setStatusMessage(
          `Opened "${record.name}" (${fallbackNames.length} character model${fallbackNames.length > 1 ? 's' : ''} applied to default rig)`
        );
      } else {
        st.setStatusMessage(`Opened "${record.name}"`);
      }
    } catch (err) {
      st.setErrorMessage(err instanceof Error ? err.message : 'Failed to open project.');
    } finally {
      st.setLoadingMessage(null);
    }
  }

  public async createNewProject(name: string, category: ProjectCategory): Promise<void> {
    if (!this.sceneManager) return;
    const st = useStudioStore.getState();
    st.setLoadingMessage('Creating new scene...');
    try {
      this.resetSceneHistory();
      for (const c of st.characters) {
        this.sceneManager.removeCharacterRuntime(c.id);
      }
      useStudioStore.setState({
        characters: [],
        activeCharacterId: null,
        selection: null,
        props: [],
        propDataMap: {},
        copiedPropId: null,
      });
      await furnitureController.rehydratePropsFromStore();
      await this.addDefaultCharacter();
      this.sceneManager.setCameraPreset('threeQuarter');
      useProjectsStore
        .getState()
        .setActiveProject(null, name.trim() || 'Untitled Scene', category);
      useProjectsStore.getState().setPanelOpen(false);
      this.sceneManager.applyRenderMode();
      this.sceneManager.requestRender();
      st.setStatusMessage(`Started "${name.trim() || 'Untitled Scene'}"`);
    } finally {
      st.setLoadingMessage(null);
    }
  }

  public async addDefaultCharacter(): Promise<void> {
    if (!this.sceneManager) return;
    const st = useStudioStore.getState();
    st.setLoadingMessage('Loading character...');
    try {
      const loaded = await loadDefaultOrFallbackCharacter();
      this.registerLoadedCharacter(loaded, st.characters.length, DEFAULT_MODEL_ID);
    } finally {
      st.setLoadingMessage(null);
    }
  }

  /**
   * Single source of truth for enabling/disabling IK on a character.
   * Always re-syncs IK targets/handles from current bones first so there is zero pop.
   */
  public setCharacterIKEnabled(charId: string, enabled: boolean): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    if (!char) return;
    if (enabled && char.rig.status === 'unknown') {
      st.setStatusMessage(`${char.name}: Unknown rig — map bones to enable IK.`);
      return;
    }

    // 1. Re-sync handles/targets from live bone world transforms FIRST (prevents pop)
    this.sceneManager?.syncIKHandlesToSkeleton(charId, true);

    // 2. Flip character.ik.enabled (single source of truth)
    const latest = useStudioStore.getState().characters.find((c) => c.id === charId);
    if (latest) {
      useStudioStore.getState().updateCharacter(charId, {
        ik: { ...latest.ik, enabled },
      });
    }

    // 3. Clear IK/fingerIK selection if turning IK off while an IK handle is selected
    const sel = useStudioStore.getState().selection;
    if (!enabled && (sel?.kind === 'ik' || sel?.kind === 'fingerIK') && sel.characterId === charId) {
      useStudioStore.getState().setSelection(null);
    }

    // 4. Show or hide handles and update gizmo
    this.sceneManager?.syncAllCharacterHandles();
    this.sceneManager?.syncSelectionGizmo();
  }

  public toggleActiveCharacterIK(): void {
    const st = useStudioStore.getState();
    if (!st.activeCharacterId) return;
    const char = st.characters.find((c) => c.id === st.activeCharacterId);
    if (!char) return;
    this.setCharacterIKEnabled(char.id, !char.ik.enabled);
  }

  public async importModelFile(file: File): Promise<void> {
    const st = useStudioStore.getState();
    st.setErrorMessage(null);
    st.setLoadingMessage(`Importing ${file.name}...`);
    try {
      const buffer = await file.arrayBuffer();
      const loaded = await loadModelFromBuffer(buffer, file.name);
      if (loaded.bones.length === 0) {
        st.setErrorMessage(
          `"${file.name}" loaded, but contains no skeleton bones. Rigged .glb/.gltf/.fbx/.vrm models are required for posing.`
        );
      }
      st.pushHistory(`Import ${file.name}`);
      const charData = this.registerLoadedCharacter(loaded, st.characters.length);
      this.importedModels.set(charData.id, { buffer: buffer.slice(0), fileName: file.name });
      if (file.name.toLowerCase().endsWith('.vrm')) {
        st.setStatusMessage('VRM imported as glTF: expressions, toon shading and spring bones are not supported.');
      }
      void libraryController
        .captureImportedCharacter(
          file,
          buffer,
          loaded,
          charData.rig.status,
          charData.rig.slotToBoneName
        )
        .then((libId) => {
          if (libId) {
            useStudioStore.getState().updateCharacter(charData.id, { libraryCharacterId: libId });
          }
        });
    } catch (err) {
      st.setErrorMessage(
        err instanceof Error
          ? `Failed to import "${file.name}": ${err.message}`
          : `Failed to import "${file.name}".`
      );
    } finally {
      st.setLoadingMessage(null);
    }
  }

  public spawnCharacterFromLibrary(
    loaded: LoadedModelResult,
    mode: 'add' | 'replace',
    displayName?: string,
    libraryCharacterId?: string
  ): void {
    if (!this.sceneManager) return;
    const st = useStudioStore.getState();
    if (displayName) loaded.name = displayName;
    if (mode === 'replace' && st.activeCharacterId) {
      const prevId = st.activeCharacterId;
      const prevChar = st.characters.find((c) => c.id === prevId);
      const prevRt = this.sceneManager.getRuntime(prevId);
      const prevPose =
        prevChar && prevRt
          ? serializeCharacterPose(prevRt, prevChar, 'replace_snapshot', { includeHands: true })
          : null;
      const prevPropsAttached = st.props
        .filter((p) => p.attachment?.characterId === prevId)
        .map((p) => ({
          id: p.id,
          hand: p.attachment!.hand,
          position: [...p.position] as [number, number, number],
          rotation: [...p.rotation] as [number, number, number, number],
        }));

      st.pushHistory(`Replace with ${loaded.name}`);
      this.sceneManager.removeCharacterRuntime(prevId);
      st.removeCharacter(prevId);
      const newChar = this.registerLoadedCharacter(loaded, 0, libraryCharacterId);
      const newRt = this.sceneManager.getRuntime(newChar.id);

      if (prevChar && prevPose && newRt) {
        // Restore world placement (position + rotation)
        newRt.rootGroup.position.set(...prevChar.rootPosition);
        newRt.rootGroup.quaternion.set(...prevChar.rootRotation).normalize();
        newRt.rootGroup.updateMatrixWorld(true);

        // Apply canonical character-space pose (body + hips + fingers/hands)
        applyPoseJSONToRuntime(newRt, prevPose, { includeHands: true });
        newRt.rootGroup.updateMatrixWorld(true);

        // Re-capture bone rotations and IK targets from the posed new rig so proportions never snap limbs
        const posedSnap = snapshotBoneTransforms(newRt);
        const posedTargets = captureIKTargetsFromSkeleton(newRt);
        const posedEffRots = captureEffectorRotationsFromSkeleton(newRt);
        const canUseIK = newChar.rig.status !== 'unknown';

        useStudioStore.getState().updateCharacter(newChar.id, {
          rootPosition: [...prevChar.rootPosition],
          rootRotation: [...prevChar.rootRotation],
          hipsPosition: posedSnap.hipsPosition,
          boneRotations: posedSnap.boneRotations,
          proportions: { ...prevChar.proportions },
          hands: JSON.parse(JSON.stringify(prevChar.hands)),
          visible: prevChar.visible,
          locked: prevChar.locked,
          clayOverride: prevChar.clayOverride,
          ik: {
            ...newChar.ik,
            enabled: canUseIK ? prevChar.ik.enabled : false,
            pinned: { ...prevChar.ik.pinned },
            limbBlend: { ...prevChar.ik.limbBlend },
            spineAdjust: { ...prevChar.ik.spineAdjust },
            targets: posedTargets,
            effectorRotations: posedEffRots,
          },
        });

        // Re-attach any props that were parented to the previous character's hands
        if (prevPropsAttached.length > 0) {
          for (const ap of prevPropsAttached) {
            useStudioStore.getState().updateProp(ap.id, {
              attachment: { characterId: newChar.id, hand: ap.hand },
              position: ap.position,
              rotation: ap.rotation,
            });
          }
          this.sceneManager.syncAllPropsFromStore();
        }

        newRt.rootGroup.visible = prevChar.visible;
        newRt.boundsDirty = true;
        this.sceneManager.syncHandlesForRuntime(newRt);
        this.sceneManager.applyRenderMode();
        this.sceneManager.markShadowDirty();
        useStudioStore.getState().setActiveCharacter(newChar.id);
        useStudioStore
          .getState()
          .setSelection({ kind: 'characterRoot', characterId: newChar.id });
      }
      this.sceneManager.syncSelectionGizmo();
    } else {
      st.pushHistory(`Add ${loaded.name}`);
      this.registerLoadedCharacter(loaded, st.characters.length, libraryCharacterId);
    }
  }

  private registerLoadedCharacter(
    loaded: LoadedModelResult,
    existingCount: number,
    libraryCharacterId?: string
  ): CharacterData {
    if (!this.sceneManager) throw new Error('Viewport not initialized');
    const id = `char_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const rig = validateRigBones(loaded.bones);
    const rt = this.sceneManager.addCharacterRuntime(
      id,
      loaded.object,
      loaded.bones,
      rig.slotToBoneName,
      loaded.debugInfo
    );

    // Spawn characters at world origin (0, 0, 0)
    rt.rootGroup.position.set(0, 0, 0);
    rt.rootGroup.updateMatrixWorld(true);

    // Refresh hips world pos after initial scene placement
    const hipsBone = rt.humanoidRig.getBone('Hips');
    if (hipsBone) {
      const hp = new THREE.Vector3();
      hipsBone.getWorldPosition(hp);
      rt.debugInfo.hipsWorldPos = [hp.x, hp.y, hp.z];
    }

    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);
    const charData = createDefaultCharacterData(
      id,
      existingCount === 0 ? loaded.name : `${loaded.name} ${existingCount + 1}`,
      loaded.sourceType,
      rig,
      targets,
      effRots
    );
    charData.rootPosition = [0, 0, 0];
    if (libraryCharacterId) {
      charData.libraryCharacterId = libraryCharacterId;
    }

    const snap = snapshotBoneTransforms(rt);
    charData.boneRotations = snap.boneRotations;
    charData.hipsPosition = snap.hipsPosition;

    const st = useStudioStore.getState();
    st.addCharacter(charData);
    this.sceneManager.syncHandlesForRuntime(rt);
    rt.debugInfo.handleAssertions = this.sceneManager.assertHandlePlacement(rt);
    rt.debugInfo.boneOrientation = generateBoneOrientationDiagnostic(rt);
    st.setRigDebugInfo(id, { ...rt.debugInfo });
    this.sceneManager.applyRenderMode();

    // Console import summary (Section A.6)
    console.groupCollapsed(
      `[FigureStudio Import] ${charData.name} (${loaded.sourceType.toUpperCase()}) · ${rig.status.toUpperCase()} (${rig.requiredMatched}/${rig.requiredTotal} required)`
    );
    console.info('SkinnedMeshes:', rt.debugInfo.skinnedMeshCount, 'Skeletons:', rt.debugInfo.skeletonCount);
    console.info(
      'Armature Scale:',
      rt.debugInfo.armatureScale.map((v) => Number(v.toFixed(4))),
      'characterRoot Scale:',
      Number(rt.debugInfo.characterRootScale.toFixed(4))
    );
    console.info(
      'Hips World Pos:',
      rt.debugInfo.hipsWorldPos.map((v) => Number(v.toFixed(4)))
    );
    console.info(
      'Bone Orientation vs Mannequin:',
      `${rt.debugInfo.boneOrientation.differingSlotCount}/${rt.debugInfo.boneOrientation.totalComparedSlots} differ`,
      'Scale anomalies:',
      rt.debugInfo.boneOrientation.scaleAnomalyCount
    );
    console.info('Missing Required Bones:', rig.missingRequiredBones);
    console.info('Has Fingers:', rig.hasFingers);
    console.table(rig.slotToBoneName);
    console.groupEnd();

    st.setStatusMessage(
      rig.status === 'mixamo'
        ? `${charData.name}: Mixamo rig detected ✓`
        : rig.status === 'partial'
          ? `${charData.name}: Partial match — missing ${rig.missingRequiredBones.join(', ')}`
          : `${charData.name}: Unknown rig — missing ${rig.missingRequiredBones.join(', ')}`
    );
    return charData;
  }

  public removeCharacter(id: string): void {
    const st = useStudioStore.getState();
    st.pushHistory('Remove character');
    this.releaseHeldProps(id);
    this.sceneManager?.removeCharacterRuntime(id);
    st.removeCharacter(id);
    this.sceneManager?.syncSelectionGizmo();
  }

  /** Leaves a character's held props where they are in the scene. */
  private releaseHeldProps(characterId: string): void {
    const sm = this.sceneManager;
    if (!sm) return;
    const st = useStudioStore.getState();
    for (const prop of st.props) {
      if (prop.attachment?.characterId !== characterId) continue;
      const world = sm.getPropWorldTransform(prop.id);
      const shared = st.propDataMap[prop.dataId];
      if (!world) continue;
      const patch = {
        position: world.position.toArray(),
        rotation: world.quaternion.toArray() as [number, number, number, number],
        attachment: null,
      };
      st.updateProp(prop.id, patch);
      if (shared) sm.syncPropInstanceToRuntime({ ...prop, ...patch }, shared);
    }
  }

  public applyCustomBoneMapping(charId: string, slotToBoneName: Record<string, string>): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.sceneManager?.getRuntime(charId);
    if (!char || !rt) return;

    const missingRequiredBones = MIXAMO_REQUIRED_BONES.filter((s) => !slotToBoneName[s]);
    const requiredMatched = MIXAMO_REQUIRED_BONES.length - missingRequiredBones.length;
    const matchedAll = ALL_MIXAMO_SLOTS.filter((s) => Boolean(slotToBoneName[s])).length;
    const hasFingers = MIXAMO_FINGER_BONES.some((s) => Boolean(slotToBoneName[s]));
    const status =
      missingRequiredBones.length === 0
        ? 'mixamo'
        : requiredMatched >= 8
          ? 'partial'
          : 'unknown';

    st.pushHistory('Update bone mapping');
    rt.rootGroup.updateMatrixWorld(true);
    this.sceneManager?.updateRuntimeMapping(charId, slotToBoneName);

    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);
    st.updateCharacter(charId, {
      rig: {
        ...char.rig,
        status,
        matchedCount: matchedAll,
        missingBones: [...missingRequiredBones],
        missingRequiredBones: [...missingRequiredBones],
        requiredMatched,
        requiredTotal: MIXAMO_REQUIRED_BONES.length,
        hasFingers,
        slotToBoneName,
      },
      ik: {
        ...char.ik,
        enabled: status !== 'unknown',
        targets,
        effectorRotations: effRots,
      },
    });
    this.sceneManager?.syncHandlesForRuntime(rt);
    if (this.sceneManager) {
      rt.debugInfo.handleAssertions = this.sceneManager.assertHandlePlacement(rt);
    }
    rt.debugInfo.boneOrientation = generateBoneOrientationDiagnostic(rt);
    st.setRigDebugInfo(charId, { ...rt.debugInfo });
  }

  public runCharacterIKSelfTest(charId: string): SelfTestReport | null {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.sceneManager?.getRuntime(charId);
    if (!char || !rt) return null;

    const report = runIKSelfTest(
      rt,
      char,
      (slot) => this.sceneManager?.testRaycastPickForeArm(charId, slot) ?? null
    );
    st.setSelfTestReport(charId, report);
    st.setStatusMessage(`IK Self-Test: ${report.summary}`);
    this.sceneManager?.syncHandlesForRuntime(rt);
    this.sceneManager?.requestRender();
    return report;
  }

  public runCharacterLiveFKTest(charId: string): LiveFKTestReport | null {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.sceneManager?.getRuntime(charId);
    if (!char || !rt) return null;

    const report = runLiveFKSelfTest(rt, char);
    st.setLiveFKTestReport(charId, report);
    st.setStatusMessage(`Live FK Test: ${report.oneLineSummary}`);
    this.sceneManager?.syncHandlesForRuntime(rt);
    this.sceneManager?.requestRender();
    return report;
  }

  public exportRigDebugReport(charId: string): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.sceneManager?.getRuntime(charId);
    if (!char || !rt) return;

    const fkReport = runLiveFKSelfTest(rt, char);
    st.setLiveFKTestReport(charId, fkReport);

    const report = generateRigDebugReport(rt, char, fkReport);
    console.group(`[FigureStudio Debug Report] ${char.name}`);
    console.info('Model/Scene:', {
      fileName: report.modelScene.fileName,
      loaderUsed: report.modelScene.loaderUsed,
      threeVersion: report.modelScene.threeVersion,
      characterRootScale: report.modelScene.characterRootTransform.localScale,
      armatureWorldScale: report.modelScene.armatureWorldScale,
      clips: report.modelScene.animationClipsFound,
    });
    console.info('Live FK Test:', fkReport.oneLineSummary);
    console.info(
      'Slot Identity Mismatches (allThreeSameObject === false):',
      report.skeletonAndBones.slotIdentityCheck.filter(
        (s) => s.mappedBoneName && !s.allThreeSameObject
      )
    );
    console.info('Skin Weights Check:', report.skinWeightsCheck);
    console.info(
      'Bone Orientation Comparison (Loaded vs Mannequin):',
      `${report.boneOrientationDiagnostics.differingSlotCount}/${report.boneOrientationDiagnostics.totalComparedSlots} differing slots`,
      'Scale anomalies:',
      report.boneOrientationDiagnostics.scaleAnomalyCount
    );
    console.info('Full Debug Report Object:', report);
    console.groupEnd();

    downloadJSON(report, 'rig_debug_report.json');
    st.setStatusMessage(`Exported rig_debug_report.json (${fkReport.passed ? 'FK PASS' : 'FK FAIL'})`);
  }

  public resetPose(charId: string, mode: 'rest' | 'tpose' | 'apose'): void {
    const st = useStudioStore.getState();
    const rt = this.sceneManager?.getRuntime(charId);
    const char = st.characters.find((c) => c.id === charId);
    if (!rt || !char) return;

    st.pushHistory(`Reset pose (${mode})`);
    resetCharacterPose(rt, mode);
    holdLockedParts(rt, char);
    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);
    const snap = snapshotBoneTransforms(rt);
    st.updateCharacter(charId, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: {
        ...char.ik,
        targets,
        effectorRotations: effRots,
        spineAdjust: { bend: 0, twist: 0, lean: 0 },
      },
    });
    st.setLimitHitBones([]);
    this.sceneManager?.syncHandlesForRuntime(rt);
    this.sceneManager?.requestRender();
  }

  public resetSelectedBoneOrLimb(charId: string, boneName?: string, limb?: IKLimb): void {
    const st = useStudioStore.getState();
    const rt = this.sceneManager?.getRuntime(charId);
    const char = st.characters.find((c) => c.id === charId);
    if (!rt || !char) return;

    st.pushHistory(limb ? `Reset ${limb}` : `Reset bone`);
    resetBoneOrLimb(rt, boneName, limb);
    holdLockedParts(rt, char);
    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);
    const snap = snapshotBoneTransforms(rt);
    st.updateCharacter(charId, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: { ...char.ik, targets, effectorRotations: effRots },
    });
    this.sceneManager?.syncHandlesForRuntime(rt);
    this.sceneManager?.requestRender();
  }

  public mirrorPose(charId: string, direction: 'LtoR' | 'RtoL' | 'flip'): void {
    const st = useStudioStore.getState();
    const rt = this.sceneManager?.getRuntime(charId);
    const char = st.characters.find((c) => c.id === charId);
    if (!rt || !char) return;

    st.pushHistory(`Mirror pose (${direction})`);
    mirrorFullPose(rt, direction);
    holdLockedParts(rt, char);
    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);
    const snap = snapshotBoneTransforms(rt);
    st.updateCharacter(charId, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: { ...char.ik, targets, effectorRotations: effRots },
    });
    this.sceneManager?.syncHandlesForRuntime(rt);
    this.sceneManager?.requestRender();
  }

  public applyHandPreset(charId: string, side: HandSide, preset: HandPreset): void {
    const st = useStudioStore.getState();
    st.pushHistory(`Hand preset (${preset})`);
    st.setCharacterHandState(charId, side, {
      ...structuredClone(HAND_PRESETS[preset]),
      palmSpread: 0,
      fingerHookAngles: undefined,
      customDriven: false,
    });
    this.sceneManager?.syncCharacterHand(charId, side);
    this.sceneManager?.syncAllCharacterHandles();
  }

  public resetProportions(charId: string): void {
    const st = useStudioStore.getState();
    st.pushHistory('Reset proportions');
    st.updateCharacter(charId, { proportions: { ...DEFAULT_PROPORTIONS } });
    this.sceneManager?.syncAllCharactersState();
    const rt = this.sceneManager?.getRuntime(charId);
    const char = useStudioStore.getState().characters.find((c) => c.id === charId);
    if (rt && char) {
      const targets = captureIKTargetsFromSkeleton(rt);
      st.updateCharacter(charId, { ik: { ...char.ik, targets } });
      this.sceneManager?.syncHandlesForRuntime(rt);
    }
  }

  public performUndo(): Promise<void> {
    return this.stepHistory('undo');
  }

  public performRedo(): Promise<void> {
    return this.stepHistory('redo');
  }

  private stepHistory(direction: 'undo' | 'redo'): Promise<void> {
    this.historyQueue = this.historyQueue.then(async () => {
      const before = useStudioStore.getState().characters;
      const snap = useStudioStore.getState()[direction]();
      if (!snap) return;
      const generation = this.sceneGeneration;
      try {
        await this.createMissingRuntimes(snap);
        if (generation !== this.sceneGeneration) return;
        this.applySnapshotToRuntime(snap, before);
      } catch (err) {
        useStudioStore
          .getState()
          .setErrorMessage(err instanceof Error ? err.message : `Failed to ${direction}.`);
      }
    });
    return this.historyQueue;
  }

  private resetSceneHistory(): void {
    this.sceneGeneration++;
    this.importedModels.clear();
    this.fallbackOriginals.clear();
    useStudioStore.getState().clearHistory();
  }

  /** `isFallback` means the character's own model is gone and the default stands in. */
  private async loadModelFor(
    char: CharacterData
  ): Promise<{ loaded: LoadedModelResult; isFallback: boolean }> {
    try {
      const imported = this.importedModels.get(char.id);
      if (imported) {
        const loaded = await loadModelFromBuffer(imported.buffer.slice(0), imported.fileName);
        return { loaded, isFallback: false };
      }
      if (char.libraryCharacterId) {
        const record = await getCharacterRecord(char.libraryCharacterId);
        if (record?.buffer) {
          const loaded = await loadModelFromBuffer(record.buffer.slice(0), record.fileName);
          return { loaded, isFallback: false };
        }
      }
    } catch (err) {
      console.warn(`[FigureStudio] Could not load the model for "${char.name}":`, err);
    }
    return {
      loaded: await loadDefaultOrFallbackCharacter(),
      isFallback: !usesDefaultModel(char),
    };
  }

  private async createMissingRuntimes(snap: HistorySnapshot): Promise<void> {
    const sm = this.sceneManager;
    if (!sm) return;
    const missing = snap.characters.filter((c) => !sm.getRuntime(c.id));
    if (missing.length === 0) return;
    const st = useStudioStore.getState();
    const generation = this.sceneGeneration;
    st.setLoadingMessage('Restoring character...');
    try {
      for (const char of missing) {
        const { loaded, isFallback } = await this.loadModelFor(char);
        if (generation !== this.sceneGeneration) return;
        const rt = sm.addCharacterRuntime(
          char.id,
          loaded.object,
          loaded.bones,
          isFallback ? validateRigBones(loaded.bones).slotToBoneName : char.rig.slotToBoneName,
          loaded.debugInfo
        );
        st.setRigDebugInfo(char.id, { ...rt.debugInfo });
      }
    } finally {
      st.setLoadingMessage(null);
    }
  }

  private applySnapshotToRuntime(snap: HistorySnapshot, before: CharacterData[]): void {
    if (!this.sceneManager) return;
    const runtimeIds = this.sceneManager.getAllRuntimes().map((rt) => rt.id);
    for (const id of staleRuntimeIds(runtimeIds, snap.characters)) {
      this.sceneManager.removeCharacterRuntime(id);
    }
    for (const char of snap.characters) {
      const rt = this.sceneManager.getRuntime(char.id);
      if (!rt) continue;
      rt.rootGroup.position.set(...char.rootPosition);
      rt.rootGroup.quaternion.set(...char.rootRotation);
      applyCharacterProportions(rt, char.proportions);
      restoreBoneTransforms(rt, char.boneRotations, char.hipsPosition);
      const previousKeys = before.find((c) => c.id === char.id)?.shapeKeys;
      this.sceneManager.applyCharacterShapeKeys(
        char.id,
        shapeKeysForRestore(previousKeys, char.shapeKeys)
      );
      this.sceneManager.syncHandlesForRuntime(rt);
    }
    this.sceneManager.applyCameraSettingsFromStore();
    this.sceneManager.applyOrthoZoom(
      snap.camera.useRenderCamera ? snap.camera.renderCameraState.zoom : snap.viewportCamera.zoom
    );
    this.sceneManager.animateCameraTo(
      new THREE.Vector3(...snap.viewportCamera.position),
      new THREE.Vector3(...snap.viewportCamera.target),
      snap.camera.fov,
      snap.camera.roll
    );
    this.sceneManager.syncLightsFromStore();
    this.sceneManager.syncEnvironmentFromStore();
    void furnitureController.rehydratePropsFromStore();
    this.sceneManager.syncSelectionGizmo();
  }

  // --- CAMERA ACTIONS ---
  public setCameraPreset(preset: CameraViewPreset): void {
    this.sceneManager?.setCameraPreset(preset);
  }

  public recallBookmark(slot: number): void {
    const sm = this.sceneManager;
    if (!sm) return;
    const bm = useStudioStore.getState().camera.bookmarks[slot];
    if (!bm) return;
    useStudioStore.getState().updateCamera({
      fov: bm.fov,
      roll: bm.roll,
      orthographic: bm.orthographic,
    });
    sm.applyCameraSettingsFromStore();
    sm.applyOrthoZoom(bm.zoom);
    sm.animateCameraTo(
      new THREE.Vector3(...bm.position),
      new THREE.Vector3(...bm.target),
      bm.fov,
      bm.roll
    );
  }

  public saveCurrentToBookmark(slot: number): void {
    const sm = this.sceneManager;
    if (!sm) return;
    const st = useStudioStore.getState();
    const existing = st.camera.bookmarks[slot];
    st.saveCameraBookmark(slot, {
      name: existing?.name || `Cam ${slot + 1}`,
      position: [
        sm.activeCamera.position.x,
        sm.activeCamera.position.y,
        sm.activeCamera.position.z,
      ],
      target: [
        sm.orbitControls.target.x,
        sm.orbitControls.target.y,
        sm.orbitControls.target.z,
      ],
      fov: st.camera.fov,
      roll: st.camera.roll,
      orthographic: st.camera.orthographic,
      zoom: sm.orthoCamera.zoom,
    });
    st.setStatusMessage(`Saved camera bookmark ${slot + 1}`);
  }

  // --- SAVE / LOAD / EXPORT ---
  public exportPoseJSON(charId: string): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.sceneManager?.getRuntime(charId);
    if (!char || !rt) return;
    const pose = serializeCharacterPose(rt, char, `${char.name} Pose`);
    downloadJSON(pose, `${char.name.toLowerCase().replace(/\s+/g, '_')}_pose.json`);
  }

  public async importPoseJSONFile(file: File, charId: string): Promise<void> {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.sceneManager?.getRuntime(charId);
    if (!char || !rt) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      if (!validatePoseJSON(parsed)) {
        st.setErrorMessage('Invalid Pose JSON file schema.');
        return;
      }
      st.pushHistory('Load pose JSON');
      this.applyPoseObject(charId, parsed);
      st.setStatusMessage(`Applied pose "${parsed.name}"`);
    } catch (err) {
      st.setErrorMessage(err instanceof Error ? err.message : 'Failed to parse Pose JSON.');
    }
  }

  public applyPoseObject(charId: string, pose: PoseJSONV1): void {
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    const rt = this.sceneManager?.getRuntime(charId);
    if (!char || !rt) return;

    applyPoseJSONToRuntime(rt, pose);
    holdLockedParts(rt, char);
    const snap = snapshotBoneTransforms(rt);
    const targets = captureIKTargetsFromSkeleton(rt);
    const effRots = captureEffectorRotationsFromSkeleton(rt);

    st.updateCharacter(charId, {
      locked: pose.locked ?? char.locked ?? false,
      proportions: pose.proportions ?? char.proportions,
      hands: pose.hands ?? char.hands,
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: {
        ...char.ik,
        ...(pose.ik ?? {}),
        hipsFollow: pose.ik?.hipsFollow ?? char.ik.hipsFollow ?? 0.5,
        floorContact: pose.ik?.floorContact ?? char.ik.floorContact ?? true,
        targets: { ...targets, ...(pose.ik?.targets ?? {}) },
        effectorRotations: pose.ik?.effectorRotations ?? effRots,
      },
    });
    if (char.ik.enabled) {
      solveCharacterIK(rt, useStudioStore.getState().characters.find((c) => c.id === charId)!, st.anatomicalLimits);
    }
    this.sceneManager?.syncAllCharactersState({ syncHandsFromSliders: false });
    this.sceneManager?.syncSelectionGizmo();
  }

  public exportSceneProjectJSON(): void {
    this.persistAutosave();
    const scene = this.buildCurrentScenePayload();
    downloadJSON(scene, `figurestudio_scene_${Date.now()}.json`);
    const local = scene.characters.filter((c) => !usesDefaultModel(c)).map((c) => c.name);
    if (local.length > 0) {
      useStudioStore
        .getState()
        .setErrorMessage(
          `Exported. The models for ${local.join(', ')} are stored only in this browser; on another machine they load as the default rig.`
        );
    }
  }

  public async importSceneProjectJSONFile(file: File): Promise<void> {
    const st = useStudioStore.getState();
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      if (!validateSceneJSON(parsed)) {
        st.setErrorMessage(`Invalid FigureStudio scene project JSON (bad value: ${sceneProblem(parsed)}).`);
        return;
      }
      const fallbackNames = await this.restoreSceneProject(parsed, false);
      const cleanTitle = file.name.replace(/\.json$/i, '').replace(/[_-]+/g, ' ').trim();
      useProjectsStore
        .getState()
        .setActiveProject(null, cleanTitle || 'Imported Scene', 'Scenes');
      useProjectsStore.getState().setPanelOpen(false);
      st.setStatusMessage(
        fallbackNames.length > 0
          ? `Scene loaded (${fallbackNames.length} model${fallbackNames.length > 1 ? 's' : ''} applied to default rig).`
          : 'Scene project loaded.'
      );
    } catch (err) {
      st.setErrorMessage(err instanceof Error ? err.message : 'Failed to load scene JSON.');
    }
  }

  private async restoreSceneProject(
    project: SceneProjectJSONV1,
    isAutosave: boolean
  ): Promise<string[]> {
    if (!this.sceneManager) return [];
    const st = useStudioStore.getState();

    // Load every model before touching the current scene, so a failure leaves it intact.
    const fallbackNames: string[] = [];
    const models: { savedChar: CharacterData; loaded: LoadedModelResult; usedFallback: boolean }[] = [];
    for (const savedChar of project.characters) {
      const { loaded, isFallback } = await this.loadModelFor(savedChar);
      if (isFallback) fallbackNames.push(savedChar.name);
      models.push({ savedChar, loaded, usedFallback: isFallback });
    }

    this.resetSceneHistory();
    for (const rt of this.sceneManager.getAllRuntimes()) {
      this.sceneManager.removeCharacterRuntime(rt.id);
    }

    const restoredChars: CharacterData[] = [];
    for (const { savedChar, loaded, usedFallback } of models) {
      const fallbackRig = validateRigBones(loaded.bones);
      const slotMap = usedFallback ? fallbackRig.slotToBoneName : savedChar.rig.slotToBoneName;
      const rt = this.sceneManager.addCharacterRuntime(
        savedChar.id,
        loaded.object,
        loaded.bones,
        slotMap,
        loaded.debugInfo
      );
      restoreBoneTransforms(rt, savedChar.boneRotations, savedChar.hipsPosition);
      rt.rootGroup.position.set(...savedChar.rootPosition);
      rt.rootGroup.quaternion.set(...savedChar.rootRotation);
      rt.rootGroup.updateMatrixWorld(true);
      st.setRigDebugInfo(savedChar.id, rt.debugInfo);

      const capturedTargets = captureIKTargetsFromSkeleton(rt);
      rt.debugInfo.handleAssertions = this.sceneManager.assertHandlePlacement(rt);
      rt.debugInfo.boneOrientation = generateBoneOrientationDiagnostic(rt);
      st.setRigDebugInfo(savedChar.id, { ...rt.debugInfo });

      if (usedFallback) {
        this.fallbackOriginals.set(savedChar.id, {
          rig: savedChar.rig,
          boneRotations: savedChar.boneRotations,
          hipsPosition: savedChar.hipsPosition,
        });
      }

      restoredChars.push({
        ...savedChar,
        locked: savedChar.locked ?? false,
        rig: {
          ...fallbackRig,
          ...savedChar.rig,
          // The saved map, even on a fallback rig: it belongs to the missing model.
          slotToBoneName: savedChar.rig.slotToBoneName,
          missingRequiredBones:
            savedChar.rig.missingRequiredBones ?? savedChar.rig.missingBones ?? [],
          requiredMatched: savedChar.rig.requiredMatched ?? fallbackRig.requiredMatched,
          requiredTotal: savedChar.rig.requiredTotal ?? fallbackRig.requiredTotal,
          hasFingers: savedChar.rig.hasFingers ?? fallbackRig.hasFingers,
        },
        ik: {
          ...savedChar.ik,
          pinnedJoints:
            savedChar.ik.pinnedJoints ??
            (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const).filter(
              (k) => savedChar.ik.pinned?.[k]
            ),
          targets: { ...capturedTargets, ...(savedChar.ik.targets ?? {}) },
          spineStiffness: savedChar.ik.spineStiffness ?? 0.35,
          hipsFollow: savedChar.ik.hipsFollow ?? 0.5,
          floorContact: savedChar.ik.floorContact ?? true,
        },
      });
    }

    const prevDisplay = useStudioStore.getState().display;
    const savedAutopose = project.autopose;
    useStudioStore.setState({
      characters: restoredChars,
      activeCharacterId: project.activeCharacterId ?? restoredChars[0]?.id ?? null,
      camera: {
        ...project.camera,
        renderCameraLocked: project.camera?.renderCameraLocked ?? false,
      },
      viewportCamera: project.viewportCamera,
      lights: (project.lights ?? []).map((l) => ({ ...l, locked: l.locked ?? false })),
      environment: project.environment,
      display: {
        ...prevDisplay,
        ...project.display,
        aoEnabled: project.display?.aoEnabled ?? false,
        aoIntensity: Number.isFinite(project.display?.aoIntensity)
          ? project.display.aoIntensity
          : 0.48,
        aoRadius: Number.isFinite(project.display?.aoRadius)
          ? project.display.aoRadius
          : 1.6,
        showCenterOfMass: project.display?.showCenterOfMass ?? false,
        showCameras: project.display?.showCameras ?? true,
        gizmoSize: Number.isFinite(project.display?.gizmoSize) ? project.display.gizmoSize : 1.0,
        viewParams: mergeViewParams(project.display?.viewParams),
      },
      anatomicalLimits: project.anatomicalLimits ?? false,
      mirrorMode: project.mirrorMode,
      snapIKOnRelease: project.snapIKOnRelease ?? true,
      autopose: savedAutopose
        ? {
            ...DEFAULT_AUTOPOSE_SETTINGS,
            ...savedAutopose,
            regionStiffness: {
              ...DEFAULT_AUTOPOSE_SETTINGS.regionStiffness,
              ...(savedAutopose.regionStiffness ?? {}),
            },
          }
        : structuredClone(DEFAULT_AUTOPOSE_SETTINGS),
      props: (project.props ?? []).map((p) => ({ ...p, locked: p.locked ?? false })),
      propDataMap: project.propDataMap ?? {},
    });

    for (const restored of restoredChars) {
      const rt = this.sceneManager.getRuntime(restored.id);
      if (rt) {
        applyCharacterProportions(rt, restored.proportions);
        restoreBoneTransforms(rt, restored.boneRotations, restored.hipsPosition);
        if (restored.shapeKeys) {
          this.sceneManager.applyCharacterShapeKeys(restored.id, restored.shapeKeys);
        }
        this.sceneManager.syncHandlesForRuntime(rt);
      }
    }
    this.sceneManager.syncAllCharacterHandles();
    this.sceneManager.syncLightsFromStore();
    this.sceneManager.syncEnvironmentFromStore();
    this.sceneManager.syncGizmoSettings();
    this.sceneManager.syncRenderCameraHelper();
    this.sceneManager.syncSelectionGizmo();
    this.sceneManager.applyCameraSettingsFromStore();
    this.sceneManager.applyOrthoZoom(
      project.camera.useRenderCamera ? project.camera.renderCameraState.zoom : project.viewportCamera.zoom
    );
    this.sceneManager.activeCamera.position.set(...project.viewportCamera.position);
    this.sceneManager.orbitControls.target.set(...project.viewportCamera.target);
    this.sceneManager.orbitControls.update();
    void furnitureController.rehydratePropsFromStore();
    this.sceneManager.applyRenderMode();

    if (!isAutosave) {
      this.sceneManager.requestRender();
    }
    return fallbackNames;
  }

  public async exportImage(options: {
    format: 'png' | 'jpg';
    width: number;
    height: number;
    pass: 'shaded' | 'depth' | 'normal' | 'lineart' | 'openpose';
    transparentBackground: boolean;
    copyToClipboard?: boolean;
  }): Promise<void> {
    if (!this.sceneManager) return;
    const st = useStudioStore.getState();

    const maxSide = this.sceneManager.renderer.capabilities.maxTextureSize;
    const { width, height } = clampExportSize(options.width, options.height, maxSide);
    const clamped = width !== options.width || height !== options.height;
    // The clipboard only accepts PNG, whatever format is selected for downloads.
    const format = options.copyToClipboard ? 'png' : options.format;

    let blob: Blob | null = null;
    try {
      let canvas: HTMLCanvasElement;
      if (options.pass === 'openpose') {
        const cam = this.sceneManager.getExportCamera(width / height);
        canvas = renderOpenPoseCanvas(width, height, cam, this.sceneManager.getAllRuntimes(), st.camera);
      } else {
        canvas = this.sceneManager.renderExportCanvas({
          width,
          height,
          pass: options.pass,
          transparentBackground: options.transparentBackground && format === 'png',
        });
      }
      const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.95));
    } catch (err) {
      console.error('Export failed', err);
    }
    if (!blob) {
      st.setErrorMessage(`Export failed at ${width}×${height}. Try a smaller size.`);
      return;
    }

    if (options.copyToClipboard) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        st.setStatusMessage('Rendered frame copied to clipboard.');
      } catch {
        downloadBlob(blob, `figurestudio_${options.pass}.${format}`);
        st.setStatusMessage('Clipboard restricted; downloaded image instead.');
      }
    } else {
      downloadBlob(blob, `figurestudio_${options.pass}_${width}x${height}.${format}`);
      const note = clamped ? ` Reduced to the GPU limit of ${maxSide}px.` : '';
      st.setStatusMessage(`Exported ${options.pass.toUpperCase()} (${width}×${height}).${note}`);
    }
  }

  public async exportActiveCharacterGLB(charId: string): Promise<void> {
    const rt = this.sceneManager?.getRuntime(charId);
    const char = useStudioStore.getState().characters.find((c) => c.id === charId);
    if (!rt || !char) return;
    const loose = this.sceneManager?.getLoosePropObjects() ?? [];
    try {
      const propMaterials = this.sceneManager?.getPropMaterials() ?? new Map();
      await exportCharacterToGLB(rt, loose, propMaterials, `${char.name.toLowerCase().replace(/\s+/g, '_')}.glb`);
    } catch (err) {
      console.error('GLB export failed', err);
      useStudioStore.getState().setErrorMessage(`Could not export ${char.name} as GLB.`);
      return;
    }
    useStudioStore.getState().setStatusMessage(`Exported ${char.name} as GLB.`);
  }
}

export const studioController = new StudioController();
