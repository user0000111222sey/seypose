// Drive the app in headless Chromium and save screenshots or a recording.
//
//   npm run capture -- <outDir> [scenario.mjs] [--video]
//
// A scenario is a module with a default export: async ({ page, shot }) => {}.
// shot('name') writes <outDir>/name.png. Without a scenario it takes one screenshot.
// Each run starts its own dev server and a fresh browser profile.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const video = args.includes('--video');
const [outDir, scenario] = args.filter((a) => a !== '--video');
if (!outDir) {
  console.error('usage: npm run capture -- <outDir> [scenario.mjs] [--video]');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5199 } });
await server.listen();

let browser;
const errors = [];
try {
  // CHROMIUM_PATH overrides Playwright's own download (npx playwright-core install chromium).
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
    args: ['--ignore-gpu-blocklist', '--use-angle=gl-egl', '--enable-unsafe-swiftshader'],
  });
  const size = { width: 1440, height: 900 };
  const context = await browser.newContext({
    viewport: size,
    recordVideo: video ? { dir: outDir, size } : undefined,
  });
  await context.addInitScript(() => localStorage.setItem('figurestudio_onboarding_seen_v1', '1'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));

  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(
    async () => {
      const { usePreloadStore } = await import('/src/store/usePreloadStore.ts');
      const s = usePreloadStore.getState();
      return s.tasks.length > 0 && !s.visible;
    },
    null,
    { timeout: 120_000, polling: 500 }
  );
  // The app opens on the Projects screen; go on to the studio canvas.
  const studio = page.getByRole('button', { name: 'Studio', exact: true });
  if (await studio.isVisible()) await studio.click();
  await page.waitForTimeout(3000);

  const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
  if (scenario) {
    const mod = await import(pathToFileURL(path.resolve(scenario)).href);
    await mod.default({ page, shot });
  } else {
    await shot('app');
  }
  const gl = await page.evaluate(() => {
    const g = document.createElement('canvas').getContext('webgl2');
    const info = g?.getExtension('WEBGL_debug_renderer_info');
    return g ? g.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : g.RENDERER) : 'no WebGL';
  });
  console.log('renderer:', gl);
  const recording = page.video();
  await context.close();
  if (recording) console.log('video:', await recording.path());
} finally {
  await browser?.close();
  await server.close();
  if (errors.length) console.log(errors.join('\n'));
}
