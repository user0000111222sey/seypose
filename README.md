<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/d048cc19-5f13-4930-a92c-3c3e43487fa6

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Headless rig tests (real X Bot)
`npx tsx scripts/harness.ts` and `npx tsx scripts/selftest.ts` load `public/assets/default_model.fbx`
in Node and run the IK hold / reach / full-body tests without a browser.

## Import limits
`.vrm` files are read as plain glTF: expressions, MToon shading and spring bones are not supported.
A `.gltf` must have its buffers and textures embedded; otherwise import a `.glb`.

## Default model
`public/assets/default_model.fbx` (Mixamo X Bot) loads on start. Falls back to `default_model.glb`, then the procedural mannequin.
