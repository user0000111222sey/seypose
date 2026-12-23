import { create } from 'zustand';
import type { PosingMode } from '../core/types';

export type SettingsCategory =
  | 'appearance'
  | 'viewport'
  | 'posing'
  | 'startup'
  | 'shortcuts'
  | 'about';

export interface AppSettings {
  // Appearance (live CSS custom properties)
  panelOpacity: number; // 0.35 .. 1.0
  panelBlurPx: number; // 0 .. 28
  glassIntensity: number; // 0 .. 1.0 (borders + subtle sheen)
  uiScale: number; // 0.85 .. 1.15
  accentColor: string; // hex
  reduceBlurOnLowPower: boolean;

  // Viewport & Gizmo
  floorBlendRadius: number; // 6 .. 28
  floorFadeSoftness: number; // 0.3 .. 0.95
  gridOpacity: number; // 0 .. 1.0
  filterGizmoAxes: boolean;
  orbitDamping: number; // 0.08 .. 0.45
  selectionHighlightColor: string; // hex
  selectionHighlightOpacity: number; // 0 .. 1.0

  // Posing & Rig
  posingMode: PosingMode;
  incrementalHandControls: boolean;
  autoSwitchGizmoMode: boolean;
  showRigOverlay: boolean;
  showPinRings: boolean;
  showJitterPlot: boolean;
  autoposeBarCollapsed: boolean;

  // Startup & Performance
  preloadFurnitureModels: boolean;
  preloadLibraryThumbnails: boolean;
  shadowQuality: 'low' | 'medium' | 'high';
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  panelOpacity: 0.78,
  panelBlurPx: 14,
  glassIntensity: 0.65,
  uiScale: 1.0,
  accentColor: '#FF9500',
  reduceBlurOnLowPower: true,

  floorBlendRadius: 15,
  floorFadeSoftness: 0.72,
  gridOpacity: 0.55,
  filterGizmoAxes: true,
  orbitDamping: 0.28,
  selectionHighlightColor: '#FF6B0A',
  selectionHighlightOpacity: 0.76,

  posingMode: 'manual',
  incrementalHandControls: true,
  autoSwitchGizmoMode: true,
  showRigOverlay: false,
  showPinRings: false,
  showJitterPlot: false,
  autoposeBarCollapsed: false,

  preloadFurnitureModels: true,
  preloadLibraryThumbnails: true,
  shadowQuality: 'medium',
};

const STORAGE_KEY = 'figurestudio_app_settings_v1';

function loadSettings(): AppSettings {
  if (typeof window === 'undefined') return DEFAULT_APP_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      panelOpacity: clamp(parsed.panelOpacity, 0.35, 1, DEFAULT_APP_SETTINGS.panelOpacity),
      panelBlurPx: clamp(parsed.panelBlurPx, 0, 28, DEFAULT_APP_SETTINGS.panelBlurPx),
      glassIntensity: clamp(parsed.glassIntensity, 0, 1, DEFAULT_APP_SETTINGS.glassIntensity),
      uiScale: clamp(parsed.uiScale, 0.85, 1.15, DEFAULT_APP_SETTINGS.uiScale),
      floorBlendRadius: clamp(parsed.floorBlendRadius, 6, 30, DEFAULT_APP_SETTINGS.floorBlendRadius),
      floorFadeSoftness: clamp(parsed.floorFadeSoftness, 0.25, 0.95, DEFAULT_APP_SETTINGS.floorFadeSoftness),
      gridOpacity: clamp(parsed.gridOpacity, 0, 1, DEFAULT_APP_SETTINGS.gridOpacity),
      orbitDamping: clamp(parsed.orbitDamping, 0.08, 0.45, DEFAULT_APP_SETTINGS.orbitDamping),
      selectionHighlightOpacity: clamp(
        parsed.selectionHighlightOpacity,
        0,
        1,
        DEFAULT_APP_SETTINGS.selectionHighlightOpacity
      ),
      selectionHighlightColor:
        typeof parsed.selectionHighlightColor === 'string' &&
        /^#[0-9a-fA-F]{6}$/.test(parsed.selectionHighlightColor)
          ? parsed.selectionHighlightColor
          : DEFAULT_APP_SETTINGS.selectionHighlightColor,
      accentColor:
        typeof parsed.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.accentColor)
          ? parsed.accentColor
          : DEFAULT_APP_SETTINGS.accentColor,
      posingMode: parsed.posingMode === 'autopose' ? 'autopose' : 'manual',
      showRigOverlay: Boolean(parsed.showRigOverlay),
      showPinRings: Boolean(parsed.showPinRings),
      showJitterPlot: Boolean(parsed.showJitterPlot),
      autoposeBarCollapsed: Boolean(parsed.autoposeBarCollapsed),
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

function hexToRgb(hex: string): string {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `${r}, ${g}, ${b}`;
}

export function applySettingsToDocument(settings: AppSettings, isSoftwareGl = false): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const effectiveBlur =
    settings.reduceBlurOnLowPower && isSoftwareGl ? 0 : settings.panelBlurPx;
  const alpha = settings.panelOpacity;
  const borderAlpha = 0.06 + settings.glassIntensity * 0.14;
  const highlightAlpha = settings.glassIntensity * 0.08;

  root.style.setProperty('--ui-panel-alpha', alpha.toFixed(3));
  root.style.setProperty('--ui-hud-alpha', Math.min(0.96, alpha * 0.96).toFixed(3));
  root.style.setProperty('--ui-panel-blur', `${effectiveBlur.toFixed(1)}px`);
  root.style.setProperty('--ui-border-alpha', borderAlpha.toFixed(3));
  root.style.setProperty('--ui-highlight-alpha', highlightAlpha.toFixed(3));
  root.style.setProperty('--ui-scale', settings.uiScale.toFixed(3));
  root.style.setProperty('--ui-accent', settings.accentColor);
  root.style.setProperty('--ui-accent-rgb', hexToRgb(settings.accentColor));

  // Precomputed RGBA surface tokens used by panels, toolbars, popups & HUD
  root.style.setProperty('--ui-surface-panel', `rgba(24, 25, 29, ${alpha.toFixed(3)})`);
  root.style.setProperty('--ui-surface-elevated', `rgba(32, 34, 40, ${Math.min(0.98, alpha + 0.06).toFixed(3)})`);
  root.style.setProperty('--ui-surface-hud', `rgba(20, 22, 27, ${Math.min(0.95, alpha * 0.94).toFixed(3)})`);
  root.style.setProperty('--ui-surface-border', `rgba(255, 255, 255, ${borderAlpha.toFixed(3)})`);
}

function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

interface SettingsStoreState extends AppSettings {
  settingsOpen: boolean;
  activeCategory: SettingsCategory;
  isSoftwareGl: boolean;

  setSettingsOpen: (open: boolean) => void;
  setActiveCategory: (category: SettingsCategory) => void;
  setIsSoftwareGl: (isSoft: boolean) => void;
  setPosingMode: (mode: PosingMode) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  resetSettings: () => void;
}

const initial = loadSettings();
if (typeof document !== 'undefined') {
  applySettingsToDocument(initial, false);
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  ...initial,
  settingsOpen: false,
  activeCategory: 'appearance',
  isSoftwareGl: false,

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setActiveCategory: (activeCategory) => set({ activeCategory }),

  setIsSoftwareGl: (isSoftwareGl) => {
    set({ isSoftwareGl });
    applySettingsToDocument(extractAppSettings(get()), isSoftwareGl);
  },

  setPosingMode: (posingMode) => {
    set({ posingMode });
    saveSettings(extractAppSettings(get()));
  },

  updateSettings: (patch) => {
    set(patch);
    const next = extractAppSettings(get());
    saveSettings(next);
    applySettingsToDocument(next, get().isSoftwareGl);
  },

  resetSettings: () => {
    set({ ...DEFAULT_APP_SETTINGS });
    saveSettings(DEFAULT_APP_SETTINGS);
    applySettingsToDocument(DEFAULT_APP_SETTINGS, get().isSoftwareGl);
  },
}));

function extractAppSettings(s: SettingsStoreState): AppSettings {
  return {
    panelOpacity: s.panelOpacity,
    panelBlurPx: s.panelBlurPx,
    glassIntensity: s.glassIntensity,
    uiScale: s.uiScale,
    accentColor: s.accentColor,
    reduceBlurOnLowPower: s.reduceBlurOnLowPower,
    floorBlendRadius: s.floorBlendRadius,
    floorFadeSoftness: s.floorFadeSoftness,
    gridOpacity: s.gridOpacity,
    filterGizmoAxes: s.filterGizmoAxes,
    orbitDamping: s.orbitDamping,
    selectionHighlightColor: s.selectionHighlightColor,
    selectionHighlightOpacity: s.selectionHighlightOpacity,
    posingMode: s.posingMode,
    incrementalHandControls: s.incrementalHandControls,
    autoSwitchGizmoMode: s.autoSwitchGizmoMode,
    showRigOverlay: s.showRigOverlay,
    showPinRings: s.showPinRings,
    showJitterPlot: s.showJitterPlot,
    autoposeBarCollapsed: s.autoposeBarCollapsed,
    preloadFurnitureModels: s.preloadFurnitureModels,
    preloadLibraryThumbnails: s.preloadLibraryThumbnails,
    shadowQuality: s.shadowQuality,
  };
}
