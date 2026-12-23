# Change map

Where each fix from the contribution list lives. Numbers match the commit messages and pull request titles.

| Issues | What | Main code | Tests |
|---|---|---|---|
| 1.1-1.5 | Undo/redo keeps the viewport in step | `studioController.ts`, `historyReconcile.ts` | `historyReconcile.test.ts`, `useStudioStore.history.test.ts` |
| 2.1-2.9 | Autosave, validation, missing models | `studioController.ts`, `sceneValidation.ts`, `modelRef.ts` | `sceneValidation.test.ts`, `modelRef.test.ts` |
| 3.1-3.5 | Keyboard shortcuts, numpad views | `App.tsx`, `keyboard.ts` | `keyboard.test.ts` |
| 10.1, 10.4, 10.5 | Finger and spread drags | `sceneManager.ts` pointer handlers | browser only |
| 10.2 | Dragged fingers not overwritten | `poseService.ts`, `useStudioStore.ts` | `handPosing.test.ts` |
| 10.3 | Part locks | `partLocks.ts` | `partLocks.test.ts` |
| 10.6, 10.7 | Long-press pin, mode switch | `sceneManager.ts`, `App.tsx`, `ViewportTopBar.tsx` | browser only |
| 4.1-4.3, 4.6, 4.7 | Export | `sceneManager.ts`, `exporters.ts`, `exportSize.ts`, `camera.ts` | `exportSize.test.ts`, `camera.test.ts` |
| 4.4 | OpenPose face points | `openPoseFace.ts` | `openPoseFace.test.ts` |
| 5.1, 5.2, 5.7 | Props and memory | `studioController.ts`, `furnitureController.ts`, `sceneManager.ts` | `useStudioStore.props.test.ts` |
| 5.3-5.6 | Model loading and asset URLs | `modelLoader.ts`, `gltfExternal.ts`, `assetUrl.ts` | `gltfExternal.test.ts`, `assetUrl.test.ts` |
| 7.2, 8.1, 8.5, 9.2, 9.4 | CI, zoom, error screens, credits, docs | `.github/workflows/ci.yml`, `ErrorBoundary.tsx`, `main.tsx`, `SettingsModal.tsx` | none |

## Saved-format changes
Both are optional, and older files load without them.
- A default-model reference in `libraryCharacterId` (`DEFAULT_MODEL_ID`).
- `zoom` on `viewportCamera`, `camera.renderCameraState` and camera bookmarks.

## Still open
- 1.6 history size: measured (15 KB a snapshot with one character, 67 KB with five), not changed.
- 2.x suggestions: autosave in IndexedDB, models embedded in exports.
- 4.5 hand keypoints in OpenPose.
- 6.x repository cleanup, 9.1 licence, 9.3 Mixamo terms, 6.8 project name: owner decisions.
- 7.3 strict TypeScript, 7.4 ESLint, 7.5 splitting large files, 7.6 console output.
- 8.2-8.4 accessibility and touch devices. Touch and pen input have only been simulated.
- Draco and VRM decoding are untested: the repo has no sample files.
