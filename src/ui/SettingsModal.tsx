import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Hand,
  Info,
  Keyboard,
  Monitor,
  Palette,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { jitterMonitor } from '../core/dragSession';
import { studioController } from '../core/studioController';
import { useInspectorPrefsStore } from '../store/useInspectorPrefsStore';
import {
  useSettingsStore,
  type SettingsCategory,
} from '../store/useSettingsStore';
import { useStudioStore } from '../store/useStudioStore';

const CATEGORIES: Array<{
  id: SettingsCategory;
  label: string;
  description: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'appearance',
    label: 'Appearance',
    description: 'Blur, opacity, accent color, and interface scale',
    icon: <Palette className="w-3.5 h-3.5" />,
  },
  {
    id: 'viewport',
    label: 'Viewport & Floor',
    description: 'Floor fade, grid opacity, orbit damping, and gizmos',
    icon: <Monitor className="w-3.5 h-3.5" />,
  },
  {
    id: 'posing',
    label: 'Posing & Rig',
    description: 'Hand controls, IK snap-back, and anatomical limits',
    icon: <Hand className="w-3.5 h-3.5" />,
  },
  {
    id: 'startup',
    label: 'Startup & Perf',
    description: 'Asset preloading, shadow resolution, and GPU hints',
    icon: <Cpu className="w-3.5 h-3.5" />,
  },
  {
    id: 'shortcuts',
    label: 'Controls',
    description: 'Quick keyboard reference and workspace actions',
    icon: <Keyboard className="w-3.5 h-3.5" />,
  },
  {
    id: 'about',
    label: 'Credits',
    description: 'Third-party assets used in FigureStudio',
    icon: <Info className="w-3.5 h-3.5" />,
  },
];

const ACCENT_PRESETS = [
  { name: 'Amber', hex: '#FF9500' },
  { name: 'Sky', hex: '#38BDF8' },
  { name: 'Emerald', hex: '#34D399' },
  { name: 'Rose', hex: '#FB7185' },
  { name: 'Slate', hex: '#CBD5E1' },
];

const HIGHLIGHT_COLOR_PRESETS = [
  { name: 'Studio Orange', hex: '#FF6B0A' },
  { name: 'Amber Gold', hex: '#F59E0B' },
  { name: 'Cyan', hex: '#38BDF8' },
  { name: 'Mint', hex: '#34D399' },
  { name: 'Coral', hex: '#FB7185' },
  { name: 'Violet', hex: '#A855F7' },
];

const CreditLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} target="_blank" rel="noreferrer" className="underline text-white hover:text-[var(--ui-accent)]">
    {children}
  </a>
);

const SettingSlider: React.FC<{
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}> = ({ label, hint, value, min, max, step, format, onChange }) => (
  <div className="flex flex-col gap-1.5 py-2 border-b border-white/6 last:border-b-0">
    <div className="flex items-center justify-between gap-2">
      <div>
        <div className="text-[12px] font-medium text-[#e6e8ee]">{label}</div>
        {hint && <div className="text-[10.5px] text-[#8d919c]">{hint}</div>}
      </div>
      <span className="text-[11.5px] font-mono-num text-[#e6e8ee] bg-black/25 border border-white/10 rounded px-1.5 py-0.5 min-w-[52px] text-right">
        {format ? format(value) : value.toFixed(2)}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="studio-slider w-full cursor-pointer"
    />
  </div>
);

const SettingToggle: React.FC<{
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ label, hint, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/6 last:border-b-0">
    <div>
      <div className="text-[12px] font-medium text-[#e6e8ee]">{label}</div>
      {hint && <div className="text-[10.5px] text-[#8d919c]">{hint}</div>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer border ${
        checked
          ? 'border-transparent'
          : 'bg-white/10 border-white/15'
      }`}
      style={checked ? { backgroundColor: 'var(--ui-accent)' } : undefined}
    >
      <div
        className={`w-3.5 h-3.5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const SettingsModal: React.FC = () => {
  const settings = useSettingsStore();
  const { density, setDensity } = useInspectorPrefsStore();
  const {
    display,
    updateDisplay,
    snapIKOnRelease,
    setSnapIKOnRelease,
    anatomicalLimits,
    setAnatomicalLimits,
    mirrorMode,
    setMirrorMode,
    setShowShortcutsModal,
  } = useStudioStore();

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearFeedback, setClearFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!settings.settingsOpen) {
      setConfirmClearOpen(false);
      setClearFeedback(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmClearOpen) setConfirmClearOpen(false);
        else settings.setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settings, confirmClearOpen]);

  const handleClearAllData = async () => {
    setClearing(true);
    setClearFeedback(null);
    try {
      // Otherwise a pending autosave rewrites the scene before the page reloads.
      studioController.stopAutosave();
      const storageKeys = [
        'figurestudio_autosave_v1',
        'figurestudio_autosave_v1_backup',
        'figurestudio_library_prefs_v1',
        'figurestudio_onboarding_seen_v1',
        'figurestudio_app_settings_v1',
      ];
      for (const key of storageKeys) {
        try {
          localStorage.removeItem(key);
        } catch {
          // ignore storage errors
        }
      }
      const dbNames = [
        'figurestudio_library_v1',
        'figurestudio_furniture_thumbs_v1',
        'figurestudio_ui_prefs_v1',
        'figurestudio_projects_v1',
        'figurestudio_char_presets_v1',
      ];
      await Promise.all(
        dbNames.map(
          (name) =>
            new Promise<void>((resolve) => {
              try {
                const req = indexedDB.deleteDatabase(name);
                req.onsuccess = () => resolve();
                req.onerror = () => resolve();
                req.onblocked = () => resolve();
              } catch {
                resolve();
              }
            })
        )
      );
      setConfirmClearOpen(false);
      setClearFeedback('All saved data and caches cleared. Reloading…');
      window.setTimeout(() => {
        window.location.reload();
      }, 650);
    } catch {
      studioController.startAutosave();
      setClearFeedback('Could not clear all browser data.');
      setClearing(false);
    }
  };

  if (!settings.settingsOpen) return null;

  const activeMeta =
    CATEGORIES.find((c) => c.id === settings.activeCategory) ?? CATEGORIES[0];

  const syncViewport = () => {
    studioController.sceneManager?.syncEnvironmentFromStore();
    studioController.sceneManager?.syncGizmoSettings();
    studioController.sceneManager?.syncSelectionGizmo();
    studioController.sceneManager?.syncSelectionHighlightSettings();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) settings.setSettingsOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-label="Studio Settings"
        className="ui-glass-popover w-full max-w-[700px] max-h-[82vh] rounded-xl border overflow-hidden flex flex-col text-[#e6e8ee]"
      >
        {/* Header */}
        <div className="h-12 px-4 border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div
              className="w-7 h-7 rounded-md flex items-center justify-center border border-white/15"
              style={{
                backgroundColor: 'rgba(var(--ui-accent-rgb), 0.14)',
                color: 'var(--ui-accent)',
              }}
            >
              <Settings className="w-3.5 h-3.5" />
            </div>
            <div>
              <h2 className="text-[13.5px] font-semibold leading-tight">
                Studio Settings
              </h2>
              <p className="text-[10.5px] text-[#8d919c]">
                Preferences save automatically to this device
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                settings.resetSettings();
                syncViewport();
              }}
              className="h-7 px-2.5 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] text-[#c8ccd6] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Reset UI
            </button>
            <button
              type="button"
              aria-label="Close Settings"
              onClick={() => settings.setSettingsOpen(false)}
              className="w-7 h-7 rounded-md border border-white/10 bg-white/5 hover:bg-white/12 text-[#c8ccd6] hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Body: Sidebar categories + Content */}
        <div className="flex-1 flex flex-col sm:flex-row min-h-0 overflow-hidden">
          <nav
            aria-label="Settings Categories"
            className="sm:w-[178px] shrink-0 border-b sm:border-b-0 sm:border-r border-white/10 p-2 flex sm:flex-col gap-1 overflow-x-auto bg-black/15"
          >
            {CATEGORIES.map((cat) => {
              const active = settings.activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => settings.setActiveCategory(cat.id)}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'text-white border border-white/15'
                      : 'text-[#9aa0ac] hover:text-white hover:bg-white/6 border border-transparent'
                  }`}
                  style={
                    active
                      ? {
                          backgroundColor: 'rgba(var(--ui-accent-rgb), 0.16)',
                          color: 'var(--ui-accent)',
                        }
                      : undefined
                  }
                >
                  {cat.icon}
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            <div className="mb-3 pb-2.5 border-b border-white/8">
              <h3 className="text-[13px] font-semibold text-white">
                {activeMeta.label}
              </h3>
              <p className="text-[11px] text-[#8d919c]">
                {activeMeta.description}
              </p>
            </div>

            {settings.activeCategory === 'appearance' && (
              <div>
                <SettingSlider
                  label="Panel Opacity"
                  hint="Translucency for sidebars, top bar, popovers, and inspector"
                  value={settings.panelOpacity}
                  min={0.35}
                  max={1.0}
                  step={0.01}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => settings.updateSettings({ panelOpacity: v })}
                />
                <SettingSlider
                  label="Backdrop Blur"
                  hint="Frosted glass blur strength behind floating UI surfaces"
                  value={settings.panelBlurPx}
                  min={0}
                  max={28}
                  step={1}
                  format={(v) => `${Math.round(v)}px`}
                  onChange={(v) => settings.updateSettings({ panelBlurPx: v })}
                />
                <SettingSlider
                  label="Border & Sheen"
                  hint="Edge highlight contrast on glass panels and popups"
                  value={settings.glassIntensity}
                  min={0}
                  max={1}
                  step={0.02}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => settings.updateSettings({ glassIntensity: v })}
                />
                <SettingSlider
                  label="Inspector Scale"
                  hint="Font size and control height multiplier in the Properties panel"
                  value={settings.uiScale}
                  min={0.85}
                  max={1.15}
                  step={0.02}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => settings.updateSettings({ uiScale: v })}
                />

                <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/6">
                  <div>
                    <div className="text-[12px] font-medium text-[#e6e8ee]">
                      Panel Density
                    </div>
                    <div className="text-[10.5px] text-[#8d919c]">
                      Row spacing in the right-hand inspector
                    </div>
                  </div>
                  <div className="flex items-center p-0.5 rounded-md bg-black/30 border border-white/10">
                    {(['compact', 'comfortable'] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDensity(d)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                          density === d
                            ? 'text-[#141416]'
                            : 'text-[#a3a8b5] hover:text-white'
                        }`}
                        style={
                          density === d
                            ? { backgroundColor: 'var(--ui-accent)' }
                            : undefined
                        }
                      >
                        {d === 'compact' ? 'Compact' : 'Comfy'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/6">
                  <div>
                    <div className="text-[12px] font-medium text-[#e6e8ee]">
                      Accent Color
                    </div>
                    <div className="text-[10.5px] text-[#8d919c]">
                      Highlight tint for sliders, switches, and active tools
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {ACCENT_PRESETS.map((p) => {
                      const active =
                        settings.accentColor.toLowerCase() === p.hex.toLowerCase();
                      return (
                        <button
                          key={p.hex}
                          type="button"
                          title={p.name}
                          onClick={() =>
                            settings.updateSettings({ accentColor: p.hex })
                          }
                          className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                            active
                              ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#1a1c22]'
                              : 'hover:scale-105 opacity-85 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: p.hex }}
                        />
                      );
                    })}
                  </div>
                </div>

                <SettingToggle
                  label="Auto-Disable Blur on Software WebGL"
                  hint="Prevents compositor stalls when hardware GPU acceleration is unavailable"
                  checked={settings.reduceBlurOnLowPower}
                  onChange={(v) =>
                    settings.updateSettings({ reduceBlurOnLowPower: v })
                  }
                />
              </div>
            )}

            {settings.activeCategory === 'viewport' && (
              <div>
                <SettingSlider
                  label="Floor Blend Radius"
                  hint="Distance before the studio floor plane & grid melt into the background"
                  value={settings.floorBlendRadius}
                  min={6}
                  max={28}
                  step={0.5}
                  format={(v) => `${v.toFixed(1)}m`}
                  onChange={(v) => {
                    settings.updateSettings({ floorBlendRadius: v });
                    syncViewport();
                  }}
                />
                <SettingSlider
                  label="Floor Fade Softness"
                  hint="Controls how gently the floor transitions into the backdrop"
                  value={settings.floorFadeSoftness}
                  min={0.25}
                  max={0.95}
                  step={0.02}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => {
                    settings.updateSettings({ floorFadeSoftness: v });
                    syncViewport();
                  }}
                />
                <SettingSlider
                  label="Grid Intensity"
                  hint="Opacity of the anti-aliased radial studio grid"
                  value={settings.gridOpacity}
                  min={0}
                  max={1}
                  step={0.02}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => {
                    settings.updateSettings({ gridOpacity: v });
                    syncViewport();
                  }}
                />
                <SettingSlider
                  label="Gizmo Size"
                  hint="Transform handle scale without affecting line thickness"
                  value={display.gizmoSize}
                  min={0.4}
                  max={2.0}
                  step={0.05}
                  format={(v) => `${v.toFixed(2)}×`}
                  onChange={(v) => {
                    updateDisplay({ gizmoSize: v });
                    studioController.sceneManager?.syncGizmoSettings();
                  }}
                />
                <SettingSlider
                  label="Orbit Damping"
                  hint="Higher values stop camera motion faster after releasing"
                  value={settings.orbitDamping}
                  min={0.08}
                  max={0.45}
                  step={0.02}
                  format={(v) => `${v.toFixed(2)}`}
                  onChange={(v) => {
                    settings.updateSettings({ orbitDamping: v });
                    studioController.sceneManager?.syncGizmoSettings();
                  }}
                />
                <SettingToggle
                  label="Filter Gizmo Axes by Capability"
                  hint="Only display axes and rings for directions the selected controller can move or rotate"
                  checked={settings.filterGizmoAxes}
                  onChange={(v) => {
                    settings.updateSettings({ filterGizmoAxes: v });
                    syncViewport();
                  }}
                />
                <SettingToggle
                  label="Auto-Switch Gizmo Mode"
                  hint="Automatically switch between Move and Rotate when selecting a single-mode controller"
                  checked={settings.autoSwitchGizmoMode}
                  onChange={(v) => {
                    settings.updateSettings({ autoSwitchGizmoMode: v });
                    syncViewport();
                  }}
                />

                <div className="pt-3 mt-1 border-t border-white/10">
                  <div className="flex items-center justify-between gap-4 py-2 border-b border-white/6">
                    <div>
                      <div className="text-[12px] font-medium text-[#e6e8ee]">
                        Body Part Highlight Color
                      </div>
                      <div className="text-[10.5px] text-[#8d919c]">
                        Tint applied to the selected body segment on the figure
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {HIGHLIGHT_COLOR_PRESETS.map((p) => {
                        const active =
                          settings.selectionHighlightColor.toLowerCase() === p.hex.toLowerCase();
                        return (
                          <button
                            key={p.hex}
                            type="button"
                            title={p.name}
                            onClick={() => {
                              settings.updateSettings({ selectionHighlightColor: p.hex });
                              studioController.sceneManager?.syncSelectionHighlightSettings();
                            }}
                            className={`w-5 h-5 rounded-full cursor-pointer transition-transform ${
                              active
                                ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#1a1c22]'
                                : 'hover:scale-105 opacity-85 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: p.hex }}
                          />
                        );
                      })}
                      <label
                        title="Custom highlight color"
                        className="w-6 h-6 rounded-md border border-white/20 overflow-hidden cursor-pointer flex items-center justify-center bg-black/30 ml-0.5"
                      >
                        <input
                          type="color"
                          aria-label="Custom body part highlight color"
                          value={settings.selectionHighlightColor}
                          onChange={(e) => {
                            settings.updateSettings({ selectionHighlightColor: e.target.value });
                            studioController.sceneManager?.syncSelectionHighlightSettings();
                          }}
                          className="w-8 h-8 -m-1 border-0 p-0 cursor-pointer bg-transparent"
                        />
                      </label>
                    </div>
                  </div>
                  <SettingSlider
                    label="Body Part Highlight Opacity"
                    hint="Strength of the selection tint over the active limb or bone"
                    value={settings.selectionHighlightOpacity}
                    min={0}
                    max={1}
                    step={0.02}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => {
                      settings.updateSettings({ selectionHighlightOpacity: v });
                      studioController.sceneManager?.syncSelectionHighlightSettings();
                    }}
                  />
                </div>
              </div>
            )}

            {settings.activeCategory === 'posing' && (
              <div>
                <SettingToggle
                  label="Incremental Hand & Finger Controls"
                  hint="Add spread diamond and fingertip IK drags on top of the current pose instead of resetting"
                  checked={settings.incrementalHandControls}
                  onChange={(v) =>
                    settings.updateSettings({ incrementalHandControls: v })
                  }
                />
                <SettingToggle
                  label="Snap IK Back on Over-Reach"
                  hint="Animate limbs and fingertips smoothly back to natural reach when released too far"
                  checked={snapIKOnRelease}
                  onChange={(v) => setSnapIKOnRelease(v)}
                />
                <SettingToggle
                  label="Anatomical Joint Limits"
                  hint="Prevent unrealistic hyperextension on limbs and fingers"
                  checked={anatomicalLimits}
                  onChange={(v) => {
                    setAnatomicalLimits(v);
                    studioController.sceneManager?.syncAllCharactersState({
                      syncHandsFromSliders: false,
                    });
                  }}
                />
                <SettingToggle
                  label="Live Mirror Symmetry"
                  hint="Mirror pose drags, finger IK, and palm edits across left and right sides"
                  checked={mirrorMode}
                  onChange={(v) => setMirrorMode(v)}
                />
                <SettingToggle
                  label="Show Rig Overlay"
                  hint="Reveal legacy IK handles, joint dots, finger rings, palm controls, and gizmos"
                  checked={settings.showRigOverlay}
                  onChange={(v) => {
                    settings.updateSettings({ showRigOverlay: v });
                    studioController.sceneManager?.syncAllCharacterHandles();
                    studioController.sceneManager?.syncSelectionGizmo();
                  }}
                />
                <SettingToggle
                  label="Show Jitter Plot (Debug)"
                  hint="Display real-time joint displacement per frame (mm) and solve time (ms)"
                  checked={settings.showJitterPlot}
                  onChange={(v) => {
                    if (v) jitterMonitor.reset();
                    settings.updateSettings({ showJitterPlot: v });
                  }}
                />
              </div>
            )}

            {settings.activeCategory === 'startup' && (
              <div>
                <SettingToggle
                  label="Preload Furniture & Prop Models"
                  hint="Cache all bundled 3D props during startup for instant placement and previews"
                  checked={settings.preloadFurnitureModels}
                  onChange={(v) =>
                    settings.updateSettings({ preloadFurnitureModels: v })
                  }
                />
                <SettingToggle
                  label="Preload Library Metadata & Thumbnails"
                  hint="Warm saved characters, poses, and hand presets before revealing the workspace"
                  checked={settings.preloadLibraryThumbnails}
                  onChange={(v) =>
                    settings.updateSettings({ preloadLibraryThumbnails: v })
                  }
                />
                <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/6">
                  <div>
                    <div className="text-[12px] font-medium text-[#e6e8ee]">
                      Shadow Map Quality
                    </div>
                    <div className="text-[10.5px] text-[#8d919c]">
                      Soft shadow resolution for directional and spot lights
                    </div>
                  </div>
                  <div className="flex items-center p-0.5 rounded-md bg-black/30 border border-white/10">
                    {(['low', 'medium', 'high'] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => {
                          settings.updateSettings({ shadowQuality: q });
                          studioController.sceneManager?.syncShadowQuality();
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium capitalize cursor-pointer transition-colors ${
                          settings.shadowQuality === q
                            ? 'text-[#141416]'
                            : 'text-[#a3a8b5] hover:text-white'
                        }`}
                        style={
                          settings.shadowQuality === q
                            ? { backgroundColor: 'var(--ui-accent)' }
                            : undefined
                        }
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
                {settings.isSoftwareGl && (
                  <p className="mt-3 text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-400/25 rounded-md px-3 py-2">
                    Software WebGL renderer detected. Real-time shadows and automatic blur are tuned conservatively for responsiveness.
                  </p>
                )}

                <div className="mt-4 pt-3 border-t border-white/10">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[12px] font-medium text-red-300">
                        Clear Local Data &amp; Cache
                      </div>
                      <div className="text-[10.5px] text-[#8d919c]">
                        Removes saved libraries, thumbnails, autosave, and app preferences from this browser
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmClearOpen(true)}
                      className="h-8 px-3 rounded-md border border-red-500/40 bg-red-500/12 hover:bg-red-500/22 text-[11.5px] font-medium text-red-200 flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Data
                    </button>
                  </div>
                  {clearFeedback && (
                    <p className="mt-2 text-[11px] text-emerald-300">{clearFeedback}</p>
                  )}
                </div>
              </div>
            )}

            {settings.activeCategory === 'about' && (
              <div className="space-y-3 text-[11.5px] leading-relaxed text-[#c8ccd6]">
                <p>
                  Furniture: <CreditLink href="https://sketchfab.com/3d-models/low-poly-furniture-pack-d7f855c7718744b89ad692364596f073">Low Poly Furniture Pack</CreditLink>{' '}
                  by <CreditLink href="https://sketchfab.com/burakmescioglu">Burak Mescioglu</CreditLink>, licensed under{' '}
                  <CreditLink href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</CreditLink>. The models were split into
                  separate files, renamed and re-centred.
                </p>
                <p>Default character: X Bot from <CreditLink href="https://www.mixamo.com/">Adobe Mixamo</CreditLink>.</p>
              </div>
            )}

            {settings.activeCategory === 'shortcuts' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[11.5px]">
                  {[
                    ['Select / Move / Rotate / Both', 'Q / W / E / T'],
                    ['Mirror Symmetry', 'M'],
                    ['Focus Selection', 'F'],
                    ['Toggle Handles', 'Space'],
                    ['Zen Mode', 'H'],
                    ['Undo / Redo', 'Ctrl+Z / Ctrl+Y'],
                    ['Camera Views / Orbit', 'Numpad'],
                    ['Duplicate Linked Prop', 'Shift+D'],
                    ['Save Pose', 'Ctrl+S'],
                    ['Camera Bookmarks', '1 – 5'],
                  ].map(([desc, key]) => (
                    <div
                      key={desc}
                      className="flex items-center justify-between gap-2 py-1 border-b border-white/6"
                    >
                      <span className="text-[#c8ccd6]">{desc}</span>
                      <kbd className="font-mono-num text-[10.5px] px-1.5 py-0.5 rounded bg-black/30 border border-white/12 text-white whitespace-nowrap">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    settings.setSettingsOpen(false);
                    setShowShortcutsModal(true);
                  }}
                  className="mt-2 h-8 px-3 rounded-md border border-white/12 bg-white/6 hover:bg-white/12 text-[11.5px] text-white cursor-pointer transition-colors"
                >
                  Open Full Shortcut Reference
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Dialog for Clear Data & Cache */}
      {confirmClearOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !clearing) setConfirmClearOpen(false);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirm Clear Data and Cache"
            className="ui-glass-popover w-full max-w-[380px] rounded-xl border border-red-500/35 p-4 text-[#e6e8ee] space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-300 shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-[13.5px] font-semibold text-white">
                  Are you sure?
                </h4>
                <p className="text-[11.5px] text-[#b4b8c4] mt-1 leading-relaxed">
                  This permanently deletes all locally stored characters, poses, hand presets, thumbnail caches, autosave, and settings. This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={clearing}
                onClick={() => setConfirmClearOpen(false)}
                className="h-8 px-3 rounded-md border border-white/12 bg-white/6 hover:bg-white/12 text-[11.5px] text-[#d4d8e2] cursor-pointer transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleClearAllData()}
                className="h-8 px-3 rounded-md bg-red-600 hover:bg-red-500 text-[11.5px] font-semibold text-white flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {clearing ? 'Clearing…' : 'Yes, Clear Everything'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
