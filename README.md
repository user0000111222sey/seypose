# FigureStudio

A 3D figure posing studio for artists that runs entirely in the browser. There is no backend; your scenes and libraries stay in the browser's storage.

## Features
- Pose a Mixamo-rigged figure by dragging the body, IK handles or single joints, with mirroring, joint limits and part locks
- Autopose: whole-body posing from one drag, with pins and balance aids
- Hand posing with presets, sliders and fingertip dragging
- Furniture props that can be held in a hand
- Camera lenses including fisheye, render camera, bookmarks, studio lights and view modes (clay, line art, depth, normals and more)
- Export PNG/JPG (shaded, depth, normal, line art, OpenPose), posed GLB, and scene or pose JSON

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
| `Ctrl+S` | Save body pose |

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

`npx tsx scripts/selftest.ts` runs headless IK tests on the real X Bot; read its output, as it exits 0 even when a check fails. See [AGENTS.md](AGENTS.md) for the code layout and working rules.

## Default model
`public/assets/default_model.fbx` (Mixamo X Bot) loads on start. Falls back to `default_model.glb`, then a procedural mannequin.

## Credits
- Furniture: [Low Poly Furniture Pack](https://sketchfab.com/3d-models/low-poly-furniture-pack-d7f855c7718744b89ad692364596f073) by [Burak Mescioglu](https://sketchfab.com/burakmescioglu), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), split, renamed and re-centred.
- Default character: X Bot from [Adobe Mixamo](https://www.mixamo.com/).
