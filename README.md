# FigureStudio

A 3D figure posing studio for artists that runs entirely in the browser. There is no backend; your scenes and libraries stay in the browser's storage.

## Features
- Pose a Mixamo-rigged figure by dragging the body, IK handles or single joints, with mirroring, joint limits and part locks
- Autopose: whole-body posing from one drag, with pins and balance aids
- Hand posing with presets, sliders and fingertip dragging
- Furniture props that can be held in a hand
- Camera lenses including fisheye, render camera, bookmarks, studio lights and view modes (clay, line art, depth, normals and more)
- Export PNG/JPG (shaded, depth, normal, line art, OpenPose), posed GLB, and scene or pose JSON
- Undo and redo, including adding, removing and replacing characters

## Controls
Drag a body part to pose it, drag empty space to orbit, and scroll to zoom. Press `?` in the app for every keyboard shortcut. The most used:

| Key | Action |
|---|---|
| `A` | Switch Pose / Autopose |
| `Q` `W` `E` `T` | Select / Move / Rotate / Both |
| `M` | Mirror |
| `F` | Focus selection |
| `Space` | Show or hide the rig |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
| `Ctrl+S` / `Ctrl+Shift+S` | Save body pose / Save project |
| `1` to `5` | Recall camera bookmarks |
| Numpad `1` `3` `7` | Front, right, top (with `Ctrl`: opposite) |
| Numpad `4` `6` `8` `2`, `9` | Orbit, view from the opposite side |
| Numpad `5`, `0` | Orthographic, render camera |

Shortcuts are ignored while you type or while a dialog is open.

Holding still on a joint in Autopose pins it; release before dragging again. A locked part keeps its rotation under every pose tool.

## Saving your work
- The scene autosaves to this browser shortly after each change. If it cannot be restored, a backup copy is kept and you are told.
- Export scene JSON to keep work outside the browser. Imported models stay in the browser, so on another machine they show as the default figure until imported again.
- Undo does not cover visibility, locks, pins, display settings or the shape key and proportion sliders.

## Export notes
- Large sizes are reduced to your GPU's limit.
- OpenPose output has body and face points, no hand points.
- GLB contains the active character, held and loose props, and their own materials.

## Supported formats
Characters: `.glb`, `.gltf`, `.fbx` and `.vrm`, with a skeleton. Mixamo rigs map automatically; other rigs can be mapped by hand.

- `.vrm` files are read as plain glTF: expressions, MToon shading and spring bones are not supported.
- A `.gltf` must have its buffers and textures embedded; otherwise import a `.glb`.

## Browser requirements
A current browser with WebGL 2 and hardware acceleration. Desktop with a mouse is the main target; touch devices have had little testing.

## Development
Needs Node.js 22.

```sh
npm ci
npm run dev     # http://localhost:3000
npm run lint    # type check
npm test
npm run build
```

`npx tsx scripts/selftest.ts` runs headless IK tests on the real X Bot; read its output, as it exits 0 even when a check fails. `npm run capture -- <outDir> [scenario.mjs] [--video]` drives the app in headless Chromium for screenshots and recordings.

See [AGENTS.md](AGENTS.md) for the code layout and working rules, [docs/architecture.md](docs/architecture.md) before changing core behaviour, and [docs/changes.md](docs/changes.md) for what changed where.

Hosting under a subpath works with `vite build --base=/your-path/`.

## Default model
`public/assets/default_model.fbx` (Mixamo X Bot) loads on start. Falls back to `default_model.glb`, then a procedural mannequin.

## Credits
- Furniture: [Low Poly Furniture Pack](https://sketchfab.com/3d-models/low-poly-furniture-pack-d7f855c7718744b89ad692364596f073) by [Burak Mescioglu](https://sketchfab.com/burakmescioglu), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), split, renamed and re-centred.
- Default character: X Bot from [Adobe Mixamo](https://www.mixamo.com/).
