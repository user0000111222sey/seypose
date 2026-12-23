# Architecture and invariants

Read this before changing posing, history, saving, input or export. Each rule below came from a real bug; [changes.md](changes.md) maps them to issue numbers.

## Two copies of state
`useStudioStore` holds plain data. `SceneManager` holds three.js runtimes. `StudioController` keeps them in step and is where app actions live.

Anything that changes one has to change the other. Solvers and drags move bones live, then commit once to the store on release (one drag, one undo entry).

## Undo and redo
- Call `pushHistory(label)` **before** writing the change, and only if something will change. Finger and spread drags push on release, so a tap or a cancelled drag leaves no entry.
- `stepHistory` runs steps one at a time (`historyQueue`), because rebuilding a removed character loads a model.
- `sceneGeneration` drops work still in flight when another scene replaces this one (`resetSceneHistory`).
- `createMissingRuntimes` and `applySnapshotToRuntime` bring the viewport to the snapshot. A new per-character or camera property must be applied there, or undo will leave it behind.
- Not undoable today: visibility, locks, pins, display settings, shape key sliders, proportion sliders, clay override.

## Saving and loading
- Autosave (`startAutosave`) watches the store fields in `SAVED_STATE_KEYS`, saves 1 s after a change, and again when the page is hidden. **Add new saved fields to that list.**
- An autosave that fails to restore is copied to a backup key before anything overwrites it.
- Imported scene and pose JSON goes through `src/io/sceneValidation.ts`. New fields are optional there, with a safe default on read (see `safeZoom`).
- A character whose model is missing is shown on the default rig. Its original bone data is kept in `fallbackOriginals` and written back on save.
- `usesDefaultModel` (`src/core/modelRef.ts`) decides whether that fallback is expected or worth a warning.
- Bundled asset URLs are stored as `/assets/...` and resolved at load time with `resolveAssetUrl`, so saves do not depend on where the app is hosted.

The saved format is a contract: older saves must keep loading, and format changes need the owner's agreement.

## Part locks
A lock freezes a bone's local rotation. It is enforced centrally, so new solvers and pose actions need no checks of their own:
- `keepLockedRotations` in the store's `updateCharacter` rejects new rotations for locked bones.
- `holdLockedParts` restores them in the viewport, from `syncHandlesForRuntime` and once per frame.

Lock through `SceneManager.togglePartLock`, which records the rotation to hold. Code that captures IK targets after moving bones should call `holdLockedParts` first.

## Hands
A hand is either slider-driven or posed directly (`hands[side].customDriven`). Sliders are reapplied over slider-driven hands, so **any code that rotates finger bones directly must call `markHandsCustomDriven`**. A single-finger slider changes that finger only (`applySingleFingerPose`).

## Pointer drags
Finger and spread drags store their `pointerId`, ignore other pointers, and restore the starting rotations on `pointercancel`. Do the same for new drag types.

Switching Pose/Autopose only refreshes handles. Do not call `syncAllCharactersState` for it: that re-solves IK and changes the pose.

## Keyboard
Shortcuts are in `src/App.tsx`; the rules about what they may act on are in `src/core/keyboard.ts`. A new dialog must be added to `modalOpen` in `App.tsx`, and a new shortcut to `ShortcutsModal.tsx`.

## Export and models
- One camera for every export pass: `getExportCamera`.
- `renderExportCanvas` restores renderer state in `finally`. Put new temporary state inside that pattern.
- GLB export swaps in the models' own materials for the duration of the export.
- Face keypoints come from the rest pose (`src/io/openPoseFace.ts`), not from bone-local axes.
- `disposeModelResources` frees a removed character's GPU memory. Anything new allocated per model belongs there.
- Removing a character releases its held props into the scene.

## Not covered by automated tests
`SceneManager` needs a browser, so pointer input, gizmos, rendering and export are checked with `npm run capture` (see [AGENTS.md](../AGENTS.md)).
