import type {
  CameraSettings,
  CharacterData,
  EnvironmentSettings,
  SceneLightData,
  ScenePropInstance,
  SharedPropData,
} from './types';

export interface HistorySnapshot {
  label: string;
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
  props: ScenePropInstance[];
  propDataMap: Record<string, SharedPropData>;
}

const MAX_HISTORY = 60;

class HistoryManager {
  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];

  public push(snapshot: HistorySnapshot): void {
    const cloned = structuredClone(snapshot);
    this.undoStack.push(cloned);
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public undo(current: HistorySnapshot): HistorySnapshot | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(structuredClone(current));
    return structuredClone(prev);
  }

  public redo(current: HistorySnapshot): HistorySnapshot | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(structuredClone(current));
    return structuredClone(next);
  }

  public clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}

export const historyManager = new HistoryManager();
