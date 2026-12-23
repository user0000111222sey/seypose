import { useEffect } from 'react';
import { furnitureController } from './core/furnitureController';
import { isModifiedKey, isTypingTarget } from './core/keyboard';
import { isSelectionLocked } from './core/sceneLock';
import { studioController } from './core/studioController';
import { useLibraryStore } from './store/useLibraryStore';
import { useProjectsStore } from './store/useProjectsStore';
import { useStudioStore } from './store/useStudioStore';
import { AssetBrowser } from './ui/AssetBrowser';
import { BoneMappingModal } from './ui/BoneMappingModal';
import { BottomStatusBar } from './ui/BottomStatusBar';
import { LeftToolbar } from './ui/LeftToolbar';
import { LoadingScreen } from './ui/LoadingScreen';
import { OnboardingHint } from './ui/OnboardingHint';
import { ProjectsPanel, SaveProjectModal } from './ui/ProjectsPanel';
import { RightInspector } from './ui/RightInspector';
import { SettingsModal } from './ui/SettingsModal';
import { ShortcutsModal } from './ui/ShortcutsModal';
import { Viewport } from './ui/Viewport';
import { useSettingsStore } from './store/useSettingsStore';

export default function App() {
  useEffect(() => {
    // Read on focus: by the time a key is down, :focus-visible also matches a clicked button.
    let keyboardFocused: EventTarget | null = null;
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      keyboardFocused = el.matches(':focus-visible') ? el : null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput = isTypingTarget(target);
      // A focused slider uses Home and End itself.
      if ((target as HTMLInputElement | null)?.type === 'range' && ['Home', 'End'].includes(e.key)) {
        return;
      }

      const projects = useProjectsStore.getState();
      const studio = useStudioStore.getState();
      const modalOpen = Boolean(
        studio.showShortcutsModal ||
          studio.boneMappingCharId ||
          useSettingsStore.getState().settingsOpen ||
          projects.panelOpen ||
          projects.saveModalOpen ||
          useLibraryStore.getState().savePromptMode
      );

      // Save Scene Project (Ctrl+Shift+S) or Save Body Pose (Ctrl+S / Cmd+S)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!isTextInput && !modalOpen) {
          if (e.shiftKey) {
            useProjectsStore.getState().openSaveModal('save');
          } else {
            useLibraryStore.getState().openSavePrompt('body');
          }
        }
        return;
      }

      // Open Settings (Ctrl+, / Cmd+,)
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        const ss = useSettingsStore.getState();
        ss.setSettingsOpen(!ss.settingsOpen);
        return;
      }

      if (isTextInput) {
        return;
      }
      // Nothing may change the scene behind a dialog. '?' still closes its own guide.
      if (modalOpen && !(studio.showShortcutsModal && e.key === '?')) {
        return;
      }

      const st = useStudioStore.getState();

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) studioController.performRedo();
        else studioController.performUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        studioController.performRedo();
        return;
      }

      // Copy / Paste / Duplicate Linked Object
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (st.selection?.kind === 'prop') {
          e.preventDefault();
          furnitureController.copyProp(st.selection.propId);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (st.copiedPropId) {
          e.preventDefault();
          furnitureController.pasteProp();
          return;
        }
      }
      if (((e.ctrlKey || e.metaKey) || e.shiftKey) && e.key.toLowerCase() === 'd') {
        if (st.selection?.kind === 'prop') {
          e.preventDefault();
          furnitureController.duplicateProp(st.selection.propId);
          return;
        }
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        st.setShowShortcutsModal(!st.showShortcutsModal);
        return;
      }

      if (isModifiedKey(e)) return;

      // Numpad views follow Blender. Matched on e.code so NumLock does not matter.
      if (e.code.startsWith('Numpad') && /[0-9]$/.test(e.code)) {
        const sm = studioController.sceneManager;
        const opposite = e.ctrlKey;
        e.preventDefault();
        switch (e.code.slice(-1)) {
          case '1':
            studioController.setCameraPreset(opposite ? 'back' : 'front');
            break;
          case '3':
            studioController.setCameraPreset(opposite ? 'left' : 'right');
            break;
          case '7':
            studioController.setCameraPreset(opposite ? 'bottom' : 'top');
            break;
          case '4':
            sm?.orbitView(-15, 0);
            break;
          case '6':
            sm?.orbitView(15, 0);
            break;
          case '8':
            sm?.orbitView(0, -15);
            break;
          case '2':
            sm?.orbitView(0, 15);
            break;
          case '9':
            sm?.orbitView(180, 0);
            break;
          case '5':
            st.updateCamera({ orthographic: !st.camera.orthographic });
            sm?.applyCameraSettingsFromStore();
            break;
          case '0':
            sm?.toggleRenderCameraView(!st.camera.useRenderCamera);
            break;
        }
        return;
      }
      // Ctrl only means something on the numpad.
      if (e.ctrlKey) return;

      switch (e.key.toLowerCase()) {
        case 'q':
          st.setTool('select');
          studioController.sceneManager?.syncSelectionGizmo();
          break;
        case 'w':
          st.setTool('move');
          studioController.sceneManager?.syncSelectionGizmo();
          break;
        case 'e':
          st.setTool('rotate');
          studioController.sceneManager?.syncSelectionGizmo();
          break;
        case 't':
          st.setTool('both');
          studioController.sceneManager?.syncSelectionGizmo();
          break;
        case 'a': {
          const nextMode =
            useSettingsStore.getState().posingMode === 'autopose' ? 'manual' : 'autopose';
          useSettingsStore.getState().setPosingMode(nextMode);
          if (nextMode === 'autopose') {
            st.setActiveTab('autopose');
            st.setStatusMessage('Autopose mode — drag any body part');
          } else {
            if (st.activeTab === 'autopose') {
              st.setActiveTab('pose');
            }
            st.setStatusMessage('Pose mode — drag any body part directly');
          }
          // A mode switch only refreshes the handles; re-solving IK here would change the pose.
          studioController.sceneManager?.syncAllCharacterHandles();
          studioController.sceneManager?.syncSelectionGizmo();
          studioController.sceneManager?.syncAutoposeOverlays();
          break;
        }
        case 'i':
          studioController.toggleActiveCharacterIK();
          break;
        case 'm':
          st.setMirrorMode(!st.mirrorMode);
          break;
        case 'f':
          studioController.sceneManager?.focusOnSelection();
          break;
        case 'h':
          st.setZenMode(!st.zenMode);
          break;
        case ' ':
          // Keyboard users press a focused control with Space.
          if (
            target === keyboardFocused &&
            target?.matches('button, [role=button], summary, a[href], input')
          ) {
            break;
          }
          e.preventDefault();
          {
            const next = !(st.display.showJointHandles || st.display.showIKHandles);
            st.updateDisplay({ showJointHandles: next, showIKHandles: next });
            studioController.sceneManager?.syncAllCharacterHandles();
          }
          break;
        case 'home':
          studioController.sceneManager?.resetCamera();
          break;
        case 'delete':
        case 'backspace':
          if (isSelectionLocked(st.selection, st)) break;
          if (st.selection?.kind === 'prop') {
            furnitureController.deleteProp(st.selection.propId);
          } else if (st.selection?.kind === 'bone') {
            studioController.resetSelectedBoneOrLimb(
              st.selection.characterId,
              st.selection.boneName
            );
          }
          break;
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
          studioController.recallBookmark(parseInt(e.key, 10) - 1);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  return (
    <div className="w-screen h-screen flex flex-col bg-[#111318] text-[#e6e8ee] overflow-hidden">
      <div className="flex-1 flex min-h-0 relative">
        <LeftToolbar />
        <AssetBrowser slot="left" />
        <Viewport />
        <RightInspector />
      </div>
      <AssetBrowser slot="bottom" />
      <BottomStatusBar />
      <OnboardingHint />
      <ShortcutsModal />
      <BoneMappingModal />
      <SettingsModal />
      <ProjectsPanel />
      <SaveProjectModal />
      <LoadingScreen />
    </div>
  );
}
