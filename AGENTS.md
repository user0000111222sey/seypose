# Agent guide

FigureStudio (repo: seypose) is a browser-only 3D figure posing app: React 19, three.js, zustand, Vite. There is no backend.

## Commands
- `npm ci`: install
- `npm run dev`: dev server on port 3000, all interfaces (add `-- --host=127.0.0.1` to stay local)
- `npm run lint`: type-check (`tsc --noEmit`; does not cover `scripts/`)
- `npm test`: Node test runner through tsx, `src/**/*.test.ts`
- `npm run build`: production build. It writes to `dist/`, which is partly tracked; do not commit build output.
- `npx tsx scripts/selftest.ts`: headless IK test on the real X Bot. It currently prints FAIL (jitter from "Hips / Spine follow") and still exits 0, so read the output.
- `npm run capture -- <outDir> [scenario.mjs] [--video]`: screenshots and recordings (see below)

If you change dependencies, update both `package-lock.json` and `bun.lock`. `bun.lock` needs a current bun; old versions silently regenerate it.

## Layout
- `src/core/studioController.ts`: app actions (mount, save, load, undo, import, export). Start here.
- `src/core/sceneManager.ts`: three.js scene, pointer input, picking, gizmos, rendering. About 10k lines, so search instead of reading it whole.
- `src/core/`: IK (`ik.ts`, `hybridSolver.ts`), hands, rig mapping, props, history, types
- `src/engine/autopose/`: Autopose solver and controller
- `src/store/`: zustand stores; `useStudioStore.ts` holds scene state
- `src/io/`: JSON export/import, autosave (localStorage), IndexedDB libraries and projects, model loading
- `src/ui/`: React panels. Global keyboard shortcuts are in `src/App.tsx`.
- `.github/workflows/ci.yml`: lint, test and build on pull requests and pushes to `main`

State lives twice: plain data in the store and three.js runtimes in `SceneManager`. A change to one, including undo and load, has to be reflected in the other.

## Docs
- [docs/architecture.md](docs/architecture.md): rules that must hold for history, saving, locks, hands, input and export. Read the relevant part before changing those.
- [docs/changes.md](docs/changes.md): which files and tests belong to each fixed issue, and what is still open.

Update them in the same commit when you change one of those rules.

## How to work on an issue
1. Reproduce it first. If it does not reproduce, say so and do not "fix" it.
2. Add a failing test when the logic can run headless. `createSyntheticMixamoXBotRuntime` in `src/core/rigDiagnostics.ts` builds a rig without a browser.
3. Fix, then run lint, test and build.
4. Capture before and after evidence.
5. One fix per commit.

Ask the owner before deleting assets, changing the saved-data format or doing large refactors. Saved projects and exported JSON from older versions must keep loading.

## Evidence
Save it outside the repo and do not commit it.

`npm run capture` starts its own dev server, opens the studio in a fresh profile and takes a screenshot. A scenario module drives it:

```js
export default async ({ page, shot }) => {
  await shot('before');
  await page.evaluate(async () => {
    const { studioController } = await import('/src/core/studioController.ts');
    await studioController.addDefaultCharacter();
  });
  await shot('after');
};
```

Importing `/src/...` in `page.evaluate` returns the app's own module instances, so stores and controllers can be read and called. Prefer real clicks and keys when the input handling is what you are testing.

Chromium comes from `npx playwright-core install chromium`, or set `CHROMIUM_PATH`. Headless runs use software GL (SwiftShader), so they say nothing about performance.
