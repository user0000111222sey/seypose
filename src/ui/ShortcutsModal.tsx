import React from 'react';
import { X } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: 'A', desc: 'Switch Pose / Autopose mode' },
  { keys: 'Shift + Drag (Autopose)', desc: 'Pose grabbed limb only without whole-body follow' },
  { keys: 'Q / W / E / T', desc: 'Select / Move / Rotate / Both tool' },
  { keys: 'I', desc: 'Toggle IK on the active character' },
  { keys: 'M', desc: 'Toggle Live Symmetry Mirror' },
  { keys: 'Space', desc: 'Show / Hide Rig Overlay' },
  { keys: 'F', desc: 'Focus camera on selection' },
  { keys: 'Home', desc: 'Reset camera to 3/4 view' },
  { keys: '1 – 5', desc: 'Recall camera bookmarks (Shift+Click top bar to save)' },
  { keys: 'Numpad 1 / 3 / 7', desc: 'Front / Right / Top camera views (Ctrl: opposite side)' },
  { keys: 'Numpad 4 / 6 / 8 / 2', desc: 'Orbit left / right / up / down' },
  { keys: 'Numpad 9', desc: 'View from the opposite side' },
  { keys: 'Numpad 5', desc: 'Toggle orthographic / perspective' },
  { keys: 'Numpad 0', desc: 'Toggle render camera view' },
  { keys: 'Ctrl + Z / Ctrl + Shift + Z or Ctrl + Y', desc: 'Undo / Redo' },
  { keys: 'Ctrl + S / Ctrl + Shift + S', desc: 'Save body pose / Save scene project' },
  { keys: 'Ctrl + ,', desc: 'Open / Close settings' },
  { keys: 'Ctrl + C / Ctrl + V', desc: 'Copy / Paste linked object' },
  { keys: 'Shift + D / Ctrl + D', desc: 'Duplicate selected object (linked)' },
  { keys: 'Delete / Backspace', desc: 'Reset bone or delete selected object' },
  { keys: 'H', desc: 'Toggle Zen Mode (hide UI panels)' },
  { keys: '?', desc: 'Open / Close shortcut guide' },
];

export const ShortcutsModal: React.FC = () => {
  const { showShortcutsModal, setShowShortcutsModal } = useStudioStore();
  if (!showShortcutsModal) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={() => setShowShortcutsModal(false)}
    >
      <div
        className="w-full max-w-md bg-[#181b22] border border-white/10 rounded-lg p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-white">Keyboard Shortcuts</h2>
          <button
            type="button"
            onClick={() => setShowShortcutsModal(false)}
            className="text-slate-400 hover:text-white p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="divide-y divide-white/6 max-h-[70vh] overflow-y-auto">
          {SHORTCUTS.map((item) => (
            <div key={item.keys} className="py-2 flex items-center justify-between gap-4 text-xs">
              <span className="text-slate-300">{item.desc}</span>
              <kbd className="font-mono-num px-2 py-0.5 rounded bg-[#222630] border border-white/10 text-amber-300 text-[11px] whitespace-nowrap">
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
