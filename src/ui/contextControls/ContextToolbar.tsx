import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Compass,
  Eye,
  FlipHorizontal2,
  Hand,
  Lock,
  Move3d,
  Pin,
  PinOff,
  Rotate3d,
  RotateCcw,
  RotateCw,
  Spline,
  Unlock,
} from 'lucide-react';
import {
  isPartLocked,
  isPartPinned,
  resolveContextControlMeta,
} from '../../core/contextControls';
import { studioController } from '../../core/studioController';
import type { HandPreset } from '../../core/types';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useStudioStore } from '../../store/useStudioStore';

const FLOAT_TEXT = 'drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]';

const HAND_PRESET_BTNS: Array<{ id: HandPreset; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'relaxed', label: 'Relax' },
  { id: 'fist', label: 'Fist' },
  { id: 'point', label: 'Point' },
];

export const ContextToolbar: React.FC = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [handOpen, setHandOpen] = useState(false);
  const [modes, setModes] = useState(() => ({
    twist: false,
    pole: false,
    rotate: false,
    lookAt: false,
  }));

  const selection = useStudioStore((s) => s.selection);
  const characters = useStudioStore((s) => s.characters);
  const zenMode = useStudioStore((s) => s.zenMode);
  const toggleAutoposePin = useStudioStore((s) => s.toggleAutoposePin);
  const posingMode = useSettingsStore((s) => s.posingMode);

  const sm = studioController.sceneManager;
  const rt =
    selection && 'characterId' in selection ? sm?.getRuntime(selection.characterId) : undefined;
  const meta = resolveContextControlMeta(selection, rt);
  const activeChar = meta ? characters.find((c) => c.id === meta.characterId) : undefined;

  // Return stable reference from store selector to avoid React 19 infinite getSnapshot loop
  const activeHandState = useStudioStore((s) => {
    if (!meta?.side || !meta.characterId) return undefined;
    const ch = s.characters.find((c) => c.id === meta.characterId);
    return ch ? ch.hands[meta.side] : undefined;
  });

  const avgCurl = activeHandState
    ? (activeHandState.curl.thumb +
        activeHandState.curl.index +
        activeHandState.curl.middle +
        activeHandState.curl.ring +
        activeHandState.curl.pinky) /
      5
    : 0;
  const avgSpread = activeHandState?.palmSpread ?? activeHandState?.spread.index ?? 0;

  useEffect(() => {
    setHandOpen(false);
    if (sm) {
      setModes(sm.getContextualModes());
    }
  }, [
    selection?.kind,
    selection && 'characterId' in selection ? selection.characterId : '',
    selection?.kind === 'bone' ? selection.boneName : '',
    selection?.kind === 'ik' ? selection.targetKey : '',
    sm,
  ]);

  useEffect(() => {
    if (!handOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setHandOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHandOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [handOpen]);

  if (zenMode || !meta || !activeChar) return null;
  if (posingMode !== 'manual' && posingMode !== 'autopose') return null;

  const pinned = isPartPinned(activeChar, meta.pinKey);
  const locked = isPartLocked(activeChar, meta.boneName);
  const isAutopose = posingMode === 'autopose';

  const refreshModesAndSync = () => {
    const mgr = studioController.sceneManager;
    if (mgr) {
      setModes(mgr.getContextualModes());
    }
  };

  const hasSecondaryActions = Boolean(meta.canMirror || meta.boneName || (meta.canLock && meta.boneName));

  return (
    <div
      ref={rootRef}
      data-testid="context-toolbar"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      className="relative pointer-events-auto flex items-center justify-center gap-0.5 sm:gap-1 max-w-full"
    >
      {handOpen && meta.canHandPresets && meta.side && (
        <div className="ui-glass-popover absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-[256px] p-3 rounded-xl border text-[11.5px] flex flex-col gap-2.5 z-30">
          <div className="grid grid-cols-4 gap-1">
            {HAND_PRESET_BTNS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  studioController.sceneManager?.applyHandPresetQuick(
                    activeChar.id,
                    meta.side!,
                    p.id
                  )
                }
                className="h-7 rounded-md bg-white/6 hover:bg-white/14 border border-white/8 text-[11px] font-medium text-[#e6e8ee] transition-colors cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-[11px] text-[#aeb4c2]">
            <span className="w-11 shrink-0">Curl</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={avgCurl}
              onChange={(e) =>
                studioController.sceneManager?.setHandCurlAll(
                  activeChar.id,
                  meta.side!,
                  parseFloat(e.target.value)
                )
              }
              className="flex-1 accent-[#FF9500]"
            />
          </label>
          <label className="flex items-center gap-2 text-[11px] text-[#aeb4c2]">
            <span className="w-11 shrink-0">Spread</span>
            <input
              type="range"
              min={-0.5}
              max={1}
              step={0.02}
              value={avgSpread}
              onChange={(e) =>
                studioController.sceneManager?.setHandSpreadCup(
                  activeChar.id,
                  meta.side!,
                  parseFloat(e.target.value)
                )
              }
              className="flex-1 accent-[#FF9500]"
            />
          </label>
        </div>
      )}

      <span
        className={`px-1.5 text-[10.5px] font-medium text-[#b8bfcc] whitespace-nowrap select-none ${FLOAT_TEXT}`}
      >
        {meta.label}
      </span>

      <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />

      {meta.canPin && meta.pinKey && (
        <button
          type="button"
          data-testid="ctx-pin-btn"
          aria-label={pinned ? 'Unpin' : 'Pin'}
          title={pinned ? 'Unpin joint' : 'Pin joint in place'}
          onClick={() => {
            toggleAutoposePin(activeChar.id, meta.pinKey!);
            studioController.sceneManager?.syncGoldPinHalos();
            studioController.sceneManager?.syncAutoposeOverlays();
            studioController.sceneManager?.requestRender();
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            pinned
              ? 'bg-amber-500/18 text-amber-300 hover:bg-amber-500/26'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
          }`}
        >
          {pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
        </button>
      )}

      {meta.canTwist && (
        <button
          type="button"
          data-testid="ctx-twist-btn"
          aria-label="Twist"
          title="Toggle limb twist ring"
          onClick={() => {
            studioController.sceneManager?.toggleContextualTwistMode();
            refreshModesAndSync();
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            modes.twist
              ? 'bg-sky-500/18 text-sky-300 hover:bg-sky-500/26'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
          }`}
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>
      )}

      {!isAutopose && meta.canPole && (
        <button
          type="button"
          data-testid="ctx-bend-btn"
          aria-label="Bend"
          title="Adjust elbow / knee bend plane"
          onClick={() => {
            studioController.sceneManager?.toggleContextualPoleMode();
            refreshModesAndSync();
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            modes.pole
              ? 'bg-purple-500/20 text-purple-300 hover:bg-purple-500/28'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
          }`}
        >
          <Spline className="w-3.5 h-3.5" />
        </button>
      )}

      {meta.canLookAt && (
        <button
          type="button"
          data-testid="ctx-lookat-btn"
          aria-label="Look"
          title="Toggle head look-at target"
          onClick={() => {
            studioController.sceneManager?.toggleContextualHeadLookAt();
            refreshModesAndSync();
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            modes.lookAt
              ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/28'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
        </button>
      )}

      {meta.canRotate && (
        <button
          type="button"
          data-testid="ctx-rotate-btn"
          aria-label="Rotate"
          title={
            /hips/i.test(meta.boneName ?? '')
              ? 'Toggle pelvis rotation gizmo'
              : 'Toggle direct rotation gizmo'
          }
          onClick={() => {
            studioController.sceneManager?.toggleContextualFreeRotate();
            refreshModesAndSync();
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            modes.rotate
              ? 'bg-white/14 hover:bg-white/20'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
          }`}
          style={modes.rotate ? { color: 'var(--ui-accent)' } : undefined}
        >
          <Move3d className="w-3.5 h-3.5" />
        </button>
      )}

      {!/hips/i.test(meta.boneName ?? '') && (
        <button
          type="button"
          data-testid="ctx-pelvis-rotate-btn"
          aria-label="Rotate Pelvis"
          title="Rotate pelvis (Hips)"
          onClick={() => {
            studioController.sceneManager?.togglePelvisRotate();
            refreshModesAndSync();
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
        >
          <Rotate3d className="w-3.5 h-3.5" />
        </button>
      )}

      {meta.canHandPresets && meta.side && (
        <button
          type="button"
          data-testid="ctx-hand-btn"
          aria-label="Hand"
          title="Hand presets & curl controls"
          onClick={() => setHandOpen((v) => !v)}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            handOpen
              ? 'bg-white/14 text-white'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
          }`}
          style={handOpen ? { color: 'var(--ui-accent)' } : undefined}
        >
          <Hand className="w-3.5 h-3.5" />
        </button>
      )}

      {meta.canRootActions && (
        <>
          <button
            type="button"
            aria-label="Ground"
            title="Ground character feet to floor"
            onClick={() => studioController.sceneManager?.groundCharacterRoot(activeChar.id)}
            className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Front"
            title="Face front (zero yaw)"
            onClick={() => studioController.sceneManager?.zeroCharacterRootYaw(activeChar.id)}
            className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
          >
            <Compass className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Reset"
            title="Reset character root position & facing"
            onClick={() => studioController.sceneManager?.resetCharacterRoot(activeChar.id)}
            className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </>
      )}

      {hasSecondaryActions && <div className="w-px h-3.5 bg-white/18 mx-0.5 shrink-0" />}

      {meta.canMirror && (
        <button
          type="button"
          aria-label="Mirror"
          title="Mirror rotation to opposite side"
          onClick={() => studioController.sceneManager?.mirrorSelectedPart()}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
        >
          <FlipHorizontal2 className="w-3.5 h-3.5" />
        </button>
      )}

      {meta.boneName && (
        <button
          type="button"
          aria-label="Reset part"
          title="Reset part to rest pose"
          onClick={() => studioController.sceneManager?.resetSelectedPart()}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 text-[#d4d8e2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${FLOAT_TEXT}`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      )}

      {meta.canLock && meta.boneName && (
        <button
          type="button"
          aria-label={locked ? 'Unlock part' : 'Lock part'}
          title={locked ? 'Unlock part against dragging' : 'Lock part against dragging'}
          onClick={() => {
            studioController.sceneManager?.togglePartLock(activeChar.id, meta.boneName!);
          }}
          className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${FLOAT_TEXT} ${
            locked
              ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/28'
              : 'text-[#d4d8e2] hover:text-white hover:bg-white/10'
          }`}
        >
          {locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
        </button>
      )}
    </div>
  );
};
