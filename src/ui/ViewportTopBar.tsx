import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  ChevronDown,
  Crosshair,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FolderOpen,
  Globe,
  Layers,
  Move3d,
  Save,
  Settings,
  Sparkles,
} from 'lucide-react';
import type { CameraViewPreset } from '../core/camera';
import { studioController } from '../core/studioController';
import type { RenderMode } from '../core/types';
import { useProjectsStore } from '../store/useProjectsStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useStudioStore } from '../store/useStudioStore';

const VIEW_PRESETS: Array<{ id: CameraViewPreset; label: string }> = [
  { id: 'front', label: 'Front' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
  { id: 'top', label: 'Top' },
  { id: 'bottom', label: 'Bot' },
  { id: 'threeQuarter', label: '3/4' },
];

const QUICK_RENDER_MODES: Array<{ id: RenderMode; label: string }> = [
  { id: 'shaded', label: 'Shaded' },
  { id: 'clay', label: 'Clay' },
  { id: 'lineart', label: 'Line-Art' },
  { id: 'wireframe', label: 'Wire' },
  { id: 'silhouette', label: 'Silh.' },
  { id: 'depth', label: 'Depth' },
];

const FLOAT_TEXT = 'drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]';

export const ViewportTopBar: React.FC = () => {
  const {
    camera,
    space,
    setSpace,
    display,
    updateDisplay,
    environment,
    updateEnvironment,
    mirrorMode,
    setMirrorMode,
    activeTab,
    setActiveTab,
    setStatusMessage,
  } = useStudioStore();
  const {
    posingMode,
    setPosingMode,
    setSettingsOpen,
    showRigOverlay,
    showPinRings,
    updateSettings,
  } = useSettingsStore();
  const { setPanelOpen: setProjectsOpen, openSaveModal } = useProjectsStore();

  const handlesVisible =
    showRigOverlay || showPinRings || display.showJointHandles || display.showIKHandles;

  const [openMenu, setOpenMenu] = useState<'camera' | 'display' | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const toggleAllHandles = () => {
    const next = !handlesVisible;
    updateSettings({ showRigOverlay: next, showPinRings: next });
    updateDisplay({ showJointHandles: next, showIKHandles: next });
    studioController.sceneManager?.syncAllCharacterHandles();
    studioController.sceneManager?.syncGoldPinHalos();
    studioController.sceneManager?.syncSelectionGizmo();
    studioController.sceneManager?.requestRender();
  };

  const switchPosingMode = (mode: 'manual' | 'autopose') => {
    if (posingMode === mode) return;
    setPosingMode(mode);
    if (mode === 'autopose') {
      setActiveTab('autopose');
      setStatusMessage('Autopose mode — drag any body part');
    } else {
      if (activeTab === 'autopose') {
        setActiveTab('pose');
      }
      setStatusMessage('Pose mode — drag any body part directly');
    }
    // A mode switch only refreshes the handles; re-solving IK here would change the pose.
    studioController.sceneManager?.syncAllCharacterHandles();
    studioController.sceneManager?.syncSelectionGizmo();
    studioController.sceneManager?.syncAutoposeOverlays();
  };

  return (
    <div
      ref={rootRef}
      className="absolute top-0 left-0 right-0 z-20 px-2.5 sm:px-3 pt-2.5 pointer-events-none flex items-center justify-between gap-2 text-[11px]"
    >
      {/* Far Left: Settings, Projects & Save (icon only) */}
      <div className="pointer-events-auto flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          aria-label="Studio Settings"
          title="Studio Settings (Ctrl+,)"
          onClick={() => {
            setOpenMenu(null);
            setSettingsOpen(true);
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
        >
          <Settings className="w-4 h-4 shrink-0" />
        </button>
        <button
          type="button"
          aria-label="Open Projects"
          title="Projects Hub"
          onClick={() => {
            setOpenMenu(null);
            setProjectsOpen(true);
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
        >
          <FolderOpen className="w-4 h-4 shrink-0" />
        </button>
        <button
          type="button"
          aria-label="Save Project"
          title="Save Scene Project (Ctrl+Shift+S)"
          onClick={() => {
            setOpenMenu(null);
            openSaveModal('save');
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
        >
          <Save className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>

      {/* Center: Compact frameless switchers */}
      <div className="pointer-events-auto flex items-center gap-0.5 sm:gap-1 min-w-0">
        {/* Views & Bookmarks Popover */}
        <div className="relative">
          <button
            type="button"
            title="Camera Views & Bookmarks"
            onClick={() => setOpenMenu(openMenu === 'camera' ? null : 'camera')}
            className={`h-7 px-2 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
              openMenu === 'camera'
                ? 'bg-white/14 text-white'
                : 'text-[#e0e3eb] hover:bg-white/10 hover:text-white'
            }`}
          >
            <Camera className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ui-accent)' }} />
            <span className="font-medium">Views</span>
            <ChevronDown
              className={`w-3 h-3 text-[#b0b6c4] transition-transform ${
                openMenu === 'camera' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openMenu === 'camera' && (
            <div className="ui-glass-popover absolute left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 top-full mt-2 w-[276px] p-3 rounded-xl border text-[11.5px] flex flex-col gap-3 z-30">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide">
                    Angle Presets
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      studioController.sceneManager?.focusOnSelection();
                      setOpenMenu(null);
                    }}
                    className="flex items-center gap-1 text-[10.5px] font-medium cursor-pointer hover:underline"
                    style={{ color: 'var(--ui-accent)' }}
                  >
                    <Crosshair className="w-3 h-3" />
                    Focus (F)
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {VIEW_PRESETS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        studioController.setCameraPreset(v.id);
                        setOpenMenu(null);
                      }}
                      className="h-7 rounded-md bg-white/6 hover:bg-white/14 border border-white/8 text-[#e6e8ee] text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      {v.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      studioController.sceneManager?.syncRenderCameraToCurrentView();
                      useStudioStore
                        .getState()
                        .setStatusMessage('Render camera matched to current view.');
                      setOpenMenu(null);
                    }}
                    title="Match Render Camera to Current View"
                    className="h-7 rounded-md bg-white/6 hover:bg-white/14 border border-white/8 text-[10.5px] text-[#c8ccd6] transition-colors cursor-pointer"
                  >
                    Match
                  </button>
                </div>
              </div>

              <div className="border-t border-white/8 pt-2.5">
                <div className="flex items-center gap-1.5 mb-1.5 text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide">
                  <Bookmark className="w-3 h-3" />
                  Camera Bookmarks (Keys 1–5)
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {camera.bookmarks.map((bm, i) => (
                    <div key={i} className="flex flex-col gap-1">
                      <button
                        type="button"
                        disabled={!bm}
                        title={bm ? `Recall ${bm.name}` : 'Empty bookmark slot'}
                        onClick={() => {
                          studioController.recallBookmark(i);
                          setOpenMenu(null);
                        }}
                        className={`h-7 rounded-md border font-mono-num text-[11px] font-medium transition-colors ${
                          bm
                            ? 'bg-white/10 border-white/14 text-white hover:bg-white/20 cursor-pointer'
                            : 'bg-black/20 border-white/6 text-[#565b68] cursor-not-allowed'
                        }`}
                      >
                        {i + 1}
                      </button>
                      <button
                        type="button"
                        title={`Save current view to Slot ${i + 1}`}
                        onClick={() => studioController.saveCurrentToBookmark(i)}
                        className="h-5 rounded bg-white/4 hover:bg-white/12 text-[#8d919c] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Save className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

        {/* Single-button Work / Render switcher */}
        <button
          type="button"
          title={`Switch camera mode (currently ${camera.useRenderCamera ? 'Render Cam' : 'Work Cam'})`}
          onClick={() =>
            studioController.sceneManager?.toggleRenderCameraView(!camera.useRenderCamera)
          }
          className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            camera.useRenderCamera
              ? 'hover:bg-white/10'
              : 'text-[#e0e3eb] hover:bg-white/10 hover:text-white'
          }`}
          style={camera.useRenderCamera ? { color: 'var(--ui-accent)' } : undefined}
        >
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span>{camera.useRenderCamera ? 'Render' : 'Work'}</span>
        </button>

        <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

        {/* Single-button Global / Local switcher */}
        <button
          type="button"
          title={`Switch gizmo orientation (currently ${space === 'world' ? 'Global' : 'Local'})`}
          onClick={() => {
            setSpace(space === 'world' ? 'local' : 'world');
            studioController.sceneManager?.syncSelectionGizmo();
          }}
          className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer text-[#e0e3eb] hover:bg-white/10 hover:text-white ${FLOAT_TEXT}`}
        >
          {space === 'world' ? (
            <Globe className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Move3d className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{space === 'world' ? 'Global' : 'Local'}</span>
        </button>

        <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

        {/* Pose | Autopose Posing Mode Switch (Hotkey A) */}
        <div
          role="group"
          aria-label="Posing mode"
          title="Switch Pose / Autopose mode (Hotkey A)"
          className="h-7 p-0.5 rounded-md bg-black/30 border border-white/12 flex items-center gap-0.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => switchPosingMode('manual')}
            className={`h-6 px-2 rounded-[4px] text-[11px] font-medium transition-colors cursor-pointer ${
              posingMode === 'manual'
                ? 'bg-white/16 text-white font-semibold'
                : 'text-[#a8aebc] hover:text-white'
            }`}
          >
            Pose
          </button>
          <button
            type="button"
            onClick={() => switchPosingMode('autopose')}
            className={`h-6 px-2 rounded-[4px] text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
              posingMode === 'autopose'
                ? 'bg-[#FF9500] text-[#141416] font-semibold'
                : 'text-[#a8aebc] hover:text-white'
            }`}
          >
            <Sparkles className="w-3 h-3 shrink-0" />
            <span>Autopose</span>
          </button>
        </div>

        <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

        {/* Quick Handles Toggle */}
        <button
          type="button"
          aria-label="Toggle Joint & IK Handles"
          title="Toggle Joint & IK Handles (Space)"
          onClick={toggleAllHandles}
          className={`hidden sm:flex h-7 w-7 rounded-md items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            handlesVisible
              ? 'text-white hover:bg-white/10'
              : 'text-[#8c92a0] hover:text-white hover:bg-white/10'
          }`}
        >
          {handlesVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </button>

        {/* Quick Display & Render Popover */}
        <div className="relative">
          <button
            type="button"
            aria-label="Display & Render Mode"
            title="Quick Display & Render Mode"
            onClick={() => setOpenMenu(openMenu === 'display' ? null : 'display')}
            className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
              openMenu === 'display'
                ? 'bg-white/14 text-white'
                : 'text-[#d4d8e2] hover:bg-white/10 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
          </button>

          {openMenu === 'display' && (
            <div className="ui-glass-popover absolute right-0 sm:left-1/2 sm:-translate-x-1/2 sm:right-auto top-full mt-2 w-[256px] p-3 rounded-xl border text-[11.5px] flex flex-col gap-3 z-30">
              <div>
                <div className="text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide mb-1.5">
                  Render Mode
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {QUICK_RENDER_MODES.map((m) => {
                    const active = display.renderMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          updateDisplay({ renderMode: m.id });
                          studioController.sceneManager?.applyRenderMode();
                        }}
                        className={`h-7 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'border-transparent text-[#141416] font-semibold'
                            : 'bg-white/6 hover:bg-white/14 border-white/8 text-[#d4d8e2]'
                        }`}
                        style={
                          active
                            ? { backgroundColor: 'var(--ui-accent)' }
                            : undefined
                        }
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-white/8 pt-2.5">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10.5px] font-semibold text-[#9aa0ac] tracking-wide">
                    Scene Overlays
                  </span>
                  <button
                    type="button"
                    onClick={toggleAllHandles}
                    className="text-[10.5px] font-medium cursor-pointer hover:underline"
                    style={{ color: 'var(--ui-accent)' }}
                  >
                    {handlesVisible ? 'Hide Handles' : 'Show Handles'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {[
                    {
                      label: 'AO',
                      checked: display.aoEnabled,
                      toggle: () => {
                        updateDisplay({ aoEnabled: !display.aoEnabled });
                        studioController.sceneManager?.syncViewModeParams();
                        studioController.sceneManager?.requestRender();
                      },
                    },
                    {
                      label: 'Floor',
                      checked: environment.showGround,
                      toggle: () => {
                        updateEnvironment({ showGround: !environment.showGround });
                        studioController.sceneManager?.syncEnvironmentFromStore();
                      },
                    },
                    {
                      label: 'Grid',
                      checked: environment.showGrid,
                      toggle: () => {
                        updateEnvironment({ showGrid: !environment.showGrid });
                        studioController.sceneManager?.syncEnvironmentFromStore();
                      },
                    },
                    {
                      label: 'Rig Overlay',
                      checked: showRigOverlay,
                      toggle: () => {
                        const next = !showRigOverlay;
                        updateSettings({ showRigOverlay: next });
                        updateDisplay({ showJointHandles: next, showIKHandles: next });
                        studioController.sceneManager?.syncAllCharacterHandles();
                        studioController.sceneManager?.syncGoldPinHalos();
                        studioController.sceneManager?.syncSelectionGizmo();
                        studioController.sceneManager?.requestRender();
                      },
                    },
                    {
                      label: 'FK Joints',
                      checked: display.showJointHandles,
                      toggle: () => {
                        updateDisplay({ showJointHandles: !display.showJointHandles });
                        studioController.sceneManager?.syncAllCharacterHandles();
                        studioController.sceneManager?.syncSelectionGizmo();
                        studioController.sceneManager?.requestRender();
                      },
                    },
                    {
                      label: 'IK Handles',
                      checked: display.showIKHandles,
                      toggle: () => {
                        updateDisplay({ showIKHandles: !display.showIKHandles });
                        studioController.sceneManager?.syncAllCharacterHandles();
                        studioController.sceneManager?.syncGoldPinHalos();
                        studioController.sceneManager?.syncSelectionGizmo();
                        studioController.sceneManager?.requestRender();
                      },
                    },
                    {
                      label: 'Pin Rings',
                      checked: showPinRings,
                      toggle: () => {
                        updateSettings({ showPinRings: !showPinRings });
                        studioController.sceneManager?.syncGoldPinHalos();
                        studioController.sceneManager?.requestRender();
                      },
                    },
                    {
                      label: 'Cameras',
                      checked: display.showCameras,
                      toggle: () => {
                        updateDisplay({ showCameras: !display.showCameras });
                        studioController.sceneManager?.syncRenderCameraHelper();
                      },
                    },
                    {
                      label: 'Lights',
                      checked: display.showLightHelpers,
                      toggle: () => {
                        updateDisplay({ showLightHelpers: !display.showLightHelpers });
                        studioController.sceneManager?.syncLightsFromStore();
                      },
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.toggle}
                      className={`h-7 px-2 rounded-md border text-[11px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                        item.checked
                          ? 'bg-white/12 border-white/18 text-white'
                          : 'bg-black/20 border-white/6 text-[#7d8392] hover:text-[#d4d8e2]'
                      }`}
                    >
                      <span>{item.label}</span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          item.checked ? '' : 'bg-white/20'
                        }`}
                        style={
                          item.checked
                            ? { backgroundColor: 'var(--ui-accent)' }
                            : undefined
                        }
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Far Right: Compact Symmetry icon switch */}
      <div className="pointer-events-auto flex items-center gap-1 shrink-0">

        <button
          type="button"
          aria-label="Toggle Live Mirror Symmetry"
          title={`Live Mirror Symmetry: ${mirrorMode ? 'ON' : 'OFF'} (M)`}
          onClick={() => setMirrorMode(!mirrorMode)}
          className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            mirrorMode
              ? 'hover:bg-white/10'
              : `text-[#c8ccd6] hover:text-white hover:bg-white/10 ${FLOAT_TEXT}`
          }`}
          style={mirrorMode ? { color: 'var(--ui-accent)' } : undefined}
        >
          <FlipHorizontal2 className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>
    </div>
  );
};
