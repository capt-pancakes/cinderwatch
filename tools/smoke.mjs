// Frontend smoke test: load the built dist/index.html in headless Chromium,
// once with the backend in the page and once in a Web Worker. Each time,
// right-click the ground and check the hero walks there: mouse -> command ->
// backend -> snapshot -> screen. Fails on any page error.
//
//   npm run build && node tools/smoke.mjs [seconds] [screenshot.png]
//
// Needs the `playwright` package and a Chromium it can launch
// (CI installs both; see .github/workflows/ci.yml).

import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// CommonJS resolution, so a globally installed playwright (NODE_PATH) also works.
const { chromium } = createRequire(import.meta.url)('playwright');

const seconds = Number(process.argv[2] ?? 3);
const shot = process.argv[3];
const file = resolve('dist/index.html');
if (!existsSync(file)) {
  console.error('dist/index.html not found: run `npm run build` first');
  process.exit(1);
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;

for (const mode of ['page', 'worker']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console error: ${m.text()}`); });

  await page.goto(pathToFileURL(file).href + '#seed=4&hero=warden' + (mode === 'worker' ? '&worker=1' : ''));
  await page.waitForFunction(() => window.__cw, null, { timeout: 15000 }).catch(() => errors.push('the game never started'));
  await page.waitForTimeout(1000);

  const heroPos = () => page.evaluate(() => {
    const s = window.__cw?.latest();
    const h = s?.units.find((u) => u.id === s.players[0]?.hero);
    return h ? [h.x, h.z] : null;
  });
  const before = await heroPos();
  await page.mouse.click(760, 520, { button: 'right' });
  await page.waitForTimeout(Math.max(1000, (seconds - 1) * 1000));
  const after = await heroPos();
  const tick = await page.evaluate(() => window.__cw?.latest()?.tick ?? -1);
  if (shot && mode === 'page') await page.screenshot({ path: shot });
  await page.close();

  if (!before || !after) errors.push('no hero in the snapshot');
  else if (Math.hypot(after[0] - before[0], after[1] - before[1]) < 1) errors.push(`hero did not move after a right-click: ${before} -> ${after}`);
  // The tab may be throttled in CI, so only ask for a fraction of real-time ticks.
  const minTicks = Math.floor(seconds * 30 * 0.25);
  if (tick < minTicks) errors.push(`backend reached tick ${tick} after ${seconds}s, expected at least ${minTicks}`);

  if (errors.length) {
    failed = true;
    console.error(`[${mode}] ` + errors.join(`\n[${mode}] `));
  } else {
    console.log(`[${mode}] ok: tick ${tick}, hero walked ${before?.map((v) => v.toFixed(1))} -> ${after?.map((v) => v.toFixed(1))}`);
  }
}

await browser.close();
process.exit(failed ? 1 : 0);
