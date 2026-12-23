import { resolveAssetUrl } from '../io/assetUrl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  FURNITURE_CATALOG,
  type FurnitureAssetMeta,
} from '../io/furnitureCatalog';
import { getAllFurnitureThumbs, putFurnitureThumb } from '../io/furnitureThumbsDB';
import { useStudioStore } from '../store/useStudioStore';
import {
  buildSharedPropMaterials,
  syncDataRuntimeMaterials,
  type PropDataRuntime,
} from './propRuntime';
import { studioController } from './studioController';
import { thumbnailStudio } from './thumbnailStudio';
import type {
  HandSide,
  ScenePropInstance,
  ScenePropMaterialParams,
  SharedPropData,
} from './types';

type ThumbListener = (urls: Record<string, string>) => void;

class FurnitureController {
  private loader = new GLTFLoader();
  private templateCache = new Map<string, Promise<THREE.Group>>();
  private thumbUrls = new Map<string, string>();
  private thumbQueued = new Set<string>();
  private thumbListeners = new Set<ThumbListener>();
  private thumbsLoadedFromDB = false;
  private activeGhostAssetId: string | null = null;
  private draggingAssetId: string | null = null;

  public setDraggingAssetId(id: string | null): void {
    this.draggingAssetId = id;
    if (!id) {
      this.cancelDropPreview();
    }
  }

  public getDraggingAssetId(): string | null {
    return this.draggingAssetId;
  }

  public subscribeThumbs(listener: ThumbListener): () => void {
    this.thumbListeners.add(listener);
    listener(Object.fromEntries(this.thumbUrls));
    void this.initThumbsFromDB();
    return () => this.thumbListeners.delete(listener);
  }

  private emitThumbs(): void {
    const obj = Object.fromEntries(this.thumbUrls);
    this.thumbListeners.forEach((l) => l(obj));
  }

  public async initThumbsFromDB(): Promise<void> {
    if (this.thumbsLoadedFromDB) return;
    this.thumbsLoadedFromDB = true;
    const blobs = await getAllFurnitureThumbs();
    let changed = false;
    for (const [id, blob] of Object.entries(blobs)) {
      if (!this.thumbUrls.has(id)) {
        this.thumbUrls.set(id, URL.createObjectURL(blob));
        changed = true;
      }
    }
    if (changed) this.emitThumbs();
  }

  public requestThumbnail(asset: FurnitureAssetMeta): void {
    if (this.thumbUrls.has(asset.id) || this.thumbQueued.has(asset.id)) return;
    this.thumbQueued.add(asset.id);

    void (async () => {
      try {
        await this.initThumbsFromDB();
        if (this.thumbUrls.has(asset.id)) return;
        const tpl = await this.loadAssetTemplate(asset.url);
        const blob = await thumbnailStudio.renderPropThumbnail(tpl);
        if (blob && blob.size > 0) {
          await putFurnitureThumb(asset.id, blob);
          const url = URL.createObjectURL(blob);
          this.thumbUrls.set(asset.id, url);
          this.emitThumbs();
        }
      } catch (err) {
        console.warn(`[FurnitureController] Thumbnail failed for ${asset.name}:`, err);
      } finally {
        this.thumbQueued.delete(asset.id);
      }
    })();
  }

  public requestThumbnailsForList(assets: FurnitureAssetMeta[]): void {
    for (const a of assets) {
      this.requestThumbnail(a);
    }
  }

  public getAssetById(id: string): FurnitureAssetMeta | undefined {
    return FURNITURE_CATALOG.find((a) => a.id === id);
  }

  public async preloadAllTemplates(
    onProgress?: (done: number, total: number, currentName: string) => void,
    concurrency = 6
  ): Promise<{ loaded: number; failed: number }> {
    const total = FURNITURE_CATALOG.length;
    if (total === 0) return { loaded: 0, failed: 0 };
    let nextIdx = 0;
    let done = 0;
    let failed = 0;

    const worker = async () => {
      while (nextIdx < total) {
        const asset = FURNITURE_CATALOG[nextIdx++];
        onProgress?.(done, total, asset.name);
        try {
          await this.loadAssetTemplate(asset.url);
        } catch {
          failed += 1;
        } finally {
          done += 1;
          onProgress?.(done, total, asset.name);
        }
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
    await Promise.all(workers);
    return { loaded: total - failed, failed };
  }

  public loadAssetTemplate(url: string): Promise<THREE.Group> {
    const cached = this.templateCache.get(url);
    if (cached) return cached;

    const promise = new Promise<THREE.Group>((resolve, reject) => {
      this.loader.load(
        resolveAssetUrl(url),
        (gltf) => {
          const root = gltf.scene;
          root.updateMatrixWorld(true);
          // Normalize mesh materials cleanly into StandardMaterials once on load? Keep cloneable raw scene.
          resolve(root);
        },
        undefined,
        (err) => {
          this.templateCache.delete(url);
          reject(err);
        }
      );
    });
    this.templateCache.set(url, promise);
    return promise;
  }

  private async buildPropDataRuntime(
    dataId: string,
    assetUrl: string,
    existingShared?: SharedPropData
  ): Promise<{ dataRt: PropDataRuntime; sharedData: SharedPropData }> {
    const loadedTpl = await this.loadAssetTemplate(assetUrl);
    const template = loadedTpl.clone(true);

    // Build shared materials and record ordered material keys on template meshes
    const { materials, materialParams, meshMatKeys } = buildSharedPropMaterials(template);
    template.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const keys = meshMatKeys.get(m);
      if (keys) {
        m.userData.__matKeys = keys;
      }
    });

    template.updateMatrixWorld(true);
    const localBox = new THREE.Box3().setFromObject(template);
    const baseMinY = Number.isFinite(localBox.min.y) ? localBox.min.y : 0;

    const sharedData: SharedPropData = existingShared
      ? {
          ...existingShared,
          materials: { ...materialParams, ...existingShared.materials },
        }
      : {
          dataId,
          assetId: assetUrl,
          assetUrl,
          name: dataId,
          scale: [1, 1, 1],
          castShadow: true,
          receiveShadow: true,
          materials: materialParams,
        };

    const dataRt: PropDataRuntime = {
      dataId,
      assetUrl,
      template,
      materials,
      localBox,
      baseMinY,
    };
    syncDataRuntimeMaterials(dataRt, sharedData);
    return { dataRt, sharedData };
  }

  // --- Drag & Drop Ghost Preview ---

  public async beginDropPreview(asset: FurnitureAssetMeta, clientX: number, clientY: number): Promise<void> {
    const sm = studioController.sceneManager;
    if (!sm) return;
    if (this.activeGhostAssetId === asset.id) {
      sm.updatePropDropGhost(clientX, clientY);
      return;
    }
    this.activeGhostAssetId = asset.id;
    try {
      const tpl = await this.loadAssetTemplate(asset.url);
      if (this.activeGhostAssetId !== asset.id) return;
      sm.setPropDropGhost(asset.id, tpl);
      sm.updatePropDropGhost(clientX, clientY);
    } catch (err) {
      console.warn('[FurnitureController] Drop preview load failed:', err);
      this.activeGhostAssetId = null;
    }
  }

  public updateDropPreview(clientX: number, clientY: number): void {
    studioController.sceneManager?.updatePropDropGhost(clientX, clientY);
  }

  public cancelDropPreview(): void {
    this.activeGhostAssetId = null;
    studioController.sceneManager?.clearPropDropGhost();
  }

  public async dropAssetAtScreen(
    assetId: string,
    clientX: number,
    clientY: number
  ): Promise<void> {
    const sm = studioController.sceneManager;
    const asset = this.getAssetById(assetId);
    if (!sm || !asset) {
      this.cancelDropPreview();
      return;
    }
    const ghostPos = sm.getPropDropGhostPosition();
    this.cancelDropPreview();
    if (ghostPos) {
      await this.spawnProp(asset, { position: ghostPos, snapToGround: false });
    } else {
      const surf = sm.raycastPlacementSurface(clientX, clientY);
      await this.spawnProp(asset, { position: [surf.x, surf.y, surf.z], snapToGround: true });
    }
  }

  // --- Spawning & Parenting ---

  private nextInstanceName(baseName: string): string {
    const existing = useStudioStore.getState().props;
    const same = existing.filter((p) => p.name === baseName || p.name.startsWith(`${baseName} `));
    if (same.length === 0) return baseName;
    return `${baseName} ${same.length + 1}`;
  }

  public async spawnProp(
    asset: FurnitureAssetMeta,
    options?: {
      position?: [number, number, number];
      attachToHand?: HandSide;
      snapToGround?: boolean;
    }
  ): Promise<string | null> {
    const sm = studioController.sceneManager;
    const st = useStudioStore.getState();
    if (!sm) return null;

    try {
      const dataId = `pdata_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const { dataRt, sharedData } = await this.buildPropDataRuntime(dataId, asset.url);
      sharedData.assetId = asset.id;
      sharedData.name = asset.name;

      sm.registerPropDataRuntime(dataRt);

      const propId = `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      let attachment: ScenePropInstance['attachment'] = null;
      let position: [number, number, number] = options?.position
        ? [...options.position]
        : [0, -dataRt.baseMinY, 0.8];

      if (!options?.position && !options?.attachToHand) {
        // Place neatly in front of active character (or slightly offset if stacked)
        const count = st.props.filter((p) => !p.attachment).length;
        const angle = (count % 8) * 0.55;
        const r = asset.holdable ? 0.45 : 1.05;
        position = [Math.sin(angle) * r, -dataRt.baseMinY, Math.cos(angle) * r];
      } else if (options?.snapToGround !== false && options?.position && !options?.attachToHand) {
        position[1] = options.position[1] - dataRt.baseMinY;
      }

      if (options?.attachToHand && st.activeCharacterId) {
        const bone = sm.getHandBone(st.activeCharacterId, options.attachToHand);
        if (bone) {
          attachment = { characterId: st.activeCharacterId, hand: options.attachToHand };
          // Offset slightly into palm center in real-world meters (parent scale is already compensated!)
          position = [0, 0.06, 0.03];
        }
      }

      const inst: ScenePropInstance = {
        id: propId,
        dataId,
        name: this.nextInstanceName(asset.name),
        visible: true,
        position,
        rotation: [0, 0, 0, 1],
        attachment,
      };

      st.pushHistory(`Add ${asset.name}`);
      st.addProp(inst, sharedData);
      sm.syncPropInstanceToRuntime(inst, sharedData);
      sm.applyRenderMode();
      st.setSelection({ kind: 'prop', propId });
      sm.syncSelectionGizmo();
      st.setStatusMessage(
        attachment
          ? `Attached "${inst.name}" to ${attachment.hand === 'left' ? 'Left' : 'Right'} Hand`
          : `Added "${inst.name}" to scene`
      );
      return propId;
    } catch (err) {
      st.setErrorMessage(
        err instanceof Error ? `Failed to load ${asset.name}: ${err.message}` : `Failed to load ${asset.name}`
      );
      return null;
    }
  }

  /**
   * Attaches/detaches a prop between world scene and a character's hand bone.
   * Preserves world transform on attach/detach unless `snapToPalm` is true.
   */
  public attachPropToHand(
    propId: string,
    characterId: string | null,
    hand: HandSide = 'right',
    snapToPalm = false
  ): void {
    const sm = studioController.sceneManager;
    const st = useStudioStore.getState();
    const inst = st.props.find((p) => p.id === propId);
    if (!sm || !inst) return;
    const sharedData = st.propDataMap[inst.dataId];
    if (!sharedData) return;

    const prevWorld = sm.getPropWorldTransform(propId);
    st.pushHistory(characterId ? `Parent ${inst.name} to ${hand} hand` : `Unparent ${inst.name}`);

    let nextPos: [number, number, number] = [...inst.position];
    let nextRot: [number, number, number, number] = [...inst.rotation];
    const nextAttachment = characterId ? { characterId, hand } : null;

    if (characterId) {
      const bone = sm.getHandBone(characterId, hand);
      if (bone) {
        if (snapToPalm || !prevWorld) {
          nextPos = [0, 0.06, 0.03];
          nextRot = [0, 0, 0, 1];
        } else {
          bone.updateWorldMatrix(true, false);
          // Account for rootGroup compensation scale so position stays in real-world meters
          const localP = prevWorld.position.clone();
          bone.worldToLocal(localP);
          const pScale = new THREE.Vector3();
          bone.getWorldScale(pScale);
          nextPos = [localP.x * pScale.x, localP.y * pScale.y, localP.z * pScale.z];

          const boneWorldQ = bone.getWorldQuaternion(new THREE.Quaternion());
          const localQ = boneWorldQ.invert().multiply(prevWorld.quaternion).normalize();
          nextRot = [localQ.x, localQ.y, localQ.z, localQ.w];
        }
      }
    } else if (prevWorld) {
      nextPos = [prevWorld.position.x, prevWorld.position.y, prevWorld.position.z];
      nextRot = [
        prevWorld.quaternion.x,
        prevWorld.quaternion.y,
        prevWorld.quaternion.z,
        prevWorld.quaternion.w,
      ];
    }

    const updated: ScenePropInstance = {
      ...inst,
      position: nextPos,
      rotation: nextRot,
      attachment: nextAttachment,
    };
    st.updateProp(propId, {
      position: nextPos,
      rotation: nextRot,
      attachment: nextAttachment,
    });
    sm.syncPropInstanceToRuntime(updated, sharedData);
    sm.syncSelectionGizmo();
    st.setStatusMessage(
      nextAttachment
        ? `"${inst.name}" parented to ${hand === 'left' ? 'Left' : 'Right'} Hand`
        : `"${inst.name}" detached to scene`
    );
  }

  // --- Linked Duplication, Copy & Paste ---

  /**
   * Duplicates a prop as a **LINKED** instance sharing the exact same `dataId`
   * (materials, scale, shadows, mesh geometry all stay synchronized live).
   */
  public duplicateProp(propId: string): string | null {
    const sm = studioController.sceneManager;
    const st = useStudioStore.getState();
    const src = st.props.find((p) => p.id === propId);
    if (!sm || !src) return null;
    const sharedData = st.propDataMap[src.dataId];
    if (!sharedData) return null;

    const newId = `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const offset = src.attachment ? [0.06, 0, 0] : [0.45, 0, 0.2];
    const cleanBase = src.name.replace(/\s+\d+$/, '');
    const copy: ScenePropInstance = {
      id: newId,
      dataId: src.dataId, // LINKED!
      name: this.nextInstanceName(cleanBase),
      visible: src.visible,
      position: [src.position[0] + offset[0], src.position[1] + offset[1], src.position[2] + offset[2]],
      rotation: [...src.rotation],
      attachment: src.attachment ? { ...src.attachment } : null,
    };

    st.pushHistory(`Duplicate ${src.name} (linked)`);
    st.addProp(copy); // Notice: NO new SharedPropData — shares src.dataId!
    sm.syncPropInstanceToRuntime(copy, sharedData);
    sm.applyRenderMode();
    st.setSelection({ kind: 'prop', propId: newId });
    sm.syncSelectionGizmo();
    st.setStatusMessage(`Duplicated "${copy.name}" (linked data)`);
    return newId;
  }

  public copyProp(propId: string): void {
    const st = useStudioStore.getState();
    const src = st.props.find((p) => p.id === propId);
    if (!src) return;
    st.setCopiedPropId(propId);
    st.setStatusMessage(`Copied "${src.name}" (Ctrl+V to paste linked)`);
  }

  public pasteProp(): string | null {
    const st = useStudioStore.getState();
    if (!st.copiedPropId) return null;
    return this.duplicateProp(st.copiedPropId);
  }

  /** Optional helper to break link and give one instance its own unique SharedPropData copy. */
  public async unlinkPropData(propId: string): Promise<void> {
    const sm = studioController.sceneManager;
    const st = useStudioStore.getState();
    const inst = st.props.find((p) => p.id === propId);
    if (!sm || !inst) return;
    const srcData = st.propDataMap[inst.dataId];
    if (!srcData) return;

    const newDataId = `pdata_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const clonedShared: SharedPropData = structuredClone(srcData);
    clonedShared.dataId = newDataId;

    const { dataRt } = await this.buildPropDataRuntime(newDataId, srcData.assetUrl, clonedShared);
    sm.registerPropDataRuntime(dataRt);

    st.pushHistory(`Make ${inst.name} unique`);
    st.setPropData(clonedShared);
    st.updateProp(propId, { dataId: newDataId });
    sm.syncPropInstanceToRuntime({ ...inst, dataId: newDataId }, clonedShared);
    sm.applyRenderMode();
    st.setStatusMessage(`"${inst.name}" is now unique (unlinked)`);
  }

  // --- Shared Parameters & Material Editing (updates ALL linked instances live) ---

  public updateSharedMaterial(
    dataId: string,
    matKey: string,
    patch: Partial<ScenePropMaterialParams>
  ): void {
    const st = useStudioStore.getState();
    st.updateSharedPropMaterial(dataId, matKey, patch);
    const updated = useStudioStore.getState().propDataMap[dataId];
    if (updated) {
      studioController.sceneManager?.syncSharedPropDataToRuntimes(updated);
    }
  }

  public updateSharedProps(dataId: string, patch: Partial<SharedPropData>): void {
    const st = useStudioStore.getState();
    st.updateSharedPropData(dataId, patch);
    const updated = useStudioStore.getState().propDataMap[dataId];
    if (updated) {
      studioController.sceneManager?.syncSharedPropDataToRuntimes(updated);
    }
  }

  // --- Instance Editing ---

  public setPropTransform(
    propId: string,
    position: [number, number, number],
    rotation?: [number, number, number, number]
  ): void {
    const st = useStudioStore.getState();
    const inst = st.props.find((p) => p.id === propId);
    if (!inst) return;
    const sharedData = st.propDataMap[inst.dataId];
    const nextInst: ScenePropInstance = {
      ...inst,
      position,
      rotation: rotation ?? inst.rotation,
    };
    st.updateProp(propId, { position, rotation: nextInst.rotation });
    if (sharedData) {
      studioController.sceneManager?.syncPropInstanceToRuntime(nextInst, sharedData);
    }
    studioController.sceneManager?.syncSelectionGizmo();
  }

  public setPropVisibility(propId: string, visible: boolean): void {
    const st = useStudioStore.getState();
    const inst = st.props.find((p) => p.id === propId);
    if (!inst) return;
    const sharedData = st.propDataMap[inst.dataId];
    st.updateProp(propId, { visible });
    if (sharedData) {
      studioController.sceneManager?.syncPropInstanceToRuntime({ ...inst, visible }, sharedData);
    }
    studioController.sceneManager?.requestRender();
  }

  public renameProp(propId: string, name: string): void {
    const clean = name.trim();
    if (!clean) return;
    useStudioStore.getState().updateProp(propId, { name: clean });
  }

  public snapPropToGround(propId: string): void {
    const sm = studioController.sceneManager;
    const st = useStudioStore.getState();
    const inst = st.props.find((p) => p.id === propId);
    if (!sm || !inst || inst.attachment) return;
    const box = sm.getPropWorldBounds(propId);
    if (!box) return;
    st.pushHistory(`Snap ${inst.name} to ground`);
    const nextPos: [number, number, number] = [
      inst.position[0],
      inst.position[1] - box.min.y,
      inst.position[2],
    ];
    this.setPropTransform(propId, nextPos, inst.rotation);
    st.setStatusMessage(`Snapped "${inst.name}" to ground`);
  }

  public deleteProp(propId: string): void {
    const st = useStudioStore.getState();
    const inst = st.props.find((p) => p.id === propId);
    if (!inst) return;
    st.pushHistory(`Delete ${inst.name}`);
    studioController.sceneManager?.removePropRuntime(propId);
    st.removeProp(propId);
    studioController.sceneManager?.syncSelectionGizmo();
    st.setStatusMessage(`Deleted "${inst.name}"`);
  }

  /** Rehydrates any missing prop runtimes after undo/redo or scene JSON load. */
  public async rehydratePropsFromStore(): Promise<void> {
    const sm = studioController.sceneManager;
    if (!sm) return;
    const st = useStudioStore.getState();

    // Ensure every referenced dataId has a PropDataRuntime loaded
    const failed: string[] = [];
    for (const [dataId, sharedData] of Object.entries(st.propDataMap)) {
      if (!sm.getPropDataRuntime(dataId)) {
        try {
          const { dataRt } = await this.buildPropDataRuntime(dataId, sharedData.assetUrl, sharedData);
          sm.registerPropDataRuntime(dataRt);
        } catch (err) {
          console.warn(`[FurnitureController] Rehydrate failed for ${dataId}:`, err);
          failed.push(sharedData.name || dataId);
        }
      }
    }
    sm.syncAllPropsFromStore();
    if (failed.length > 0) {
      useStudioStore
        .getState()
        .setErrorMessage(`Could not load props: ${failed.join(', ')}. They are kept in the scene data.`);
    }
  }
}

export const furnitureController = new FurnitureController();
