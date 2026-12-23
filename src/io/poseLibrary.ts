import { resolveAssetUrl } from './assetUrl';
import type { CharacterRuntime, PoseJSONV1 } from '../core/types';
import { applyPoseJSONToRuntime } from '../core/poseService';

/**
 * Future-proofing PoseLibrary & Asset Browser stubs.
 * No pose library, prop assets, or extra models are bundled yet;
 * drop JSON files into `/assets/poses/` and GLB/FBX files into `/assets/props/`
 * and register their manifest entries here when ready.
 */

export interface PoseLibraryEntry {
  id: string;
  name: string;
  category: string;
  url: string;
  thumbnailUrl?: string;
}

export interface PropAssetEntry {
  id: string;
  name: string;
  category: string;
  url: string;
}

export class PoseLibrary {
  private entries: PoseLibraryEntry[] = [];

  public getEntries(): PoseLibraryEntry[] {
    return this.entries;
  }

  public async loadManifest(manifestUrl = '/assets/poses/manifest.json'): Promise<PoseLibraryEntry[]> {
    try {
      const res = await fetch(resolveAssetUrl(manifestUrl));
      if (!res.ok) return [];
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return [];
      const data = (await res.json()) as PoseLibraryEntry[];
      this.entries = Array.isArray(data) ? data : [];
      return this.entries;
    } catch {
      return [];
    }
  }

  public async fetchPose(url: string): Promise<PoseJSONV1 | null> {
    try {
      const res = await fetch(resolveAssetUrl(url));
      if (!res.ok) return null;
      const json = (await res.json()) as PoseJSONV1;
      if (json?.schema !== 'figurestudio.pose') return null;
      return json;
    } catch {
      return null;
    }
  }

  public applyPoseToCharacter(runtime: CharacterRuntime, pose: PoseJSONV1): void {
    applyPoseJSONToRuntime(runtime, pose);
  }
}

export async function loadPropsManifest(
  manifestUrl = '/assets/props/manifest.json'
): Promise<PropAssetEntry[]> {
  try {
    const res = await fetch(resolveAssetUrl(manifestUrl));
    if (!res.ok) return [];
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return [];
    const data = (await res.json()) as PropAssetEntry[];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export const poseLibrary = new PoseLibrary();
