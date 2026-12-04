// Frontend smoke test: load the built dist/index.html in headless Chromium,
// let it run, and fail on any page error or if the backend stops ticking.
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
const page_ = resolve('dist/index.html');
if (!existsSync(page_)) {
  console.error('dist/index.html not found: run `npm run build` first');
  process.exit(1);
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console error: ${m.text()}`); });

await page.goto(pathToFileURL(page_).href + '#seed=4');
await page.waitForTimeout(1000);

// Right-click the ground and check the hero walks: mouse -> command -> backend -> snapshot.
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
if (!before || !after) errors.push('no hero in the snapshot');
else if (Math.hypot(after[0] - before[0], after[1] - before[1]) < 1) errors.push(`hero did not move after a right-click: ${before} -> ${after}`);
if (shot) await page.screenshot({ path: shot });
await browser.close();

// The tab may be throttled in CI, so only ask for a fraction of real-time ticks.
const minTicks = Math.floor(seconds * 30 * 0.25);
if (tick < minTicks) errors.push(`backend reached tick ${tick} after ${seconds}s, expected at least ${minTicks}`);

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`smoke ok: tick ${tick} after ${seconds}s, hero walked ${before} -> ${after}`);
