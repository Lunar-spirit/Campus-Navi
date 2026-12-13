// Phone-size screenshots of the viewer with Playwright.
// Needs the viewer running on http://localhost:5180 (npm run dev:http -w @campus-nav/viewer).
// Usage: node scripts/screenshots.mjs [name-filter]   → PNGs in screenshots/
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const OUT = 'screenshots';
const filter = process.argv[2];

// Each scenario: saved settings, a page (default: navigating 201 → 214), a position along the route
// (meters), then optional typing / clicks.
const NAV = 'nav?from=B1-F2-R201&to=B1-F2-R214';
const north = { mode: 'north', threeD: false };
const scenarios = [
  { name: 'home', camera: north, path: '', marker: false },
  { name: 'home-search-typo', camera: north, path: '', marker: false, type: 'phisics' },
  { name: 'home-search-alias', camera: north, path: '', marker: false, type: 'cafeteria' },
  { name: 'sticker-you-are-here', camera: north, path: 'q/a3f9' },
  { name: 'sticker-unknown', camera: north, path: 'q/zzzz', marker: false },
  { name: 'shared-link', camera: north, path: 'to/B1-F2-R214', marker: false },
  { name: 'nav-from-sticker', camera: north, path: 'nav?from=qr:a3f9&to=B1-F2-R214' },
  { name: 'nav-from-corner-sticker', camera: north, path: 'nav?from=qr:k7m2&to=B1-F2-R214' },
  { name: 'dev-stickers', camera: north, path: 'dev/qr', map: false },
  { name: 'north-up-start', camera: { mode: 'north', threeD: false }, at: 0 },
  { name: 'north-up-middle', camera: { mode: 'north', threeD: false }, at: 14 },
  { name: 'heading-up-middle', camera: { mode: 'heading', threeD: false }, at: 14 },
  { name: 'heading-up-corner', camera: { mode: 'heading', threeD: false }, at: 26 },
  { name: '3d-north-middle', camera: { mode: 'north', threeD: true }, at: 14 },
  { name: '3d-heading-corner', camera: { mode: 'heading', threeD: true }, at: 26 },
  { name: 'arrived', camera: { mode: 'north', threeD: false }, at: 37 },
  { name: 'overview', camera: { mode: 'north', threeD: false }, at: 10, click: 'Overview' },
  { name: 'steps-mode', camera: { mode: 'north', threeD: false }, at: 0, navMode: 'steps' },
  { name: 'auto-mode', camera: { mode: 'north', threeD: false }, at: 0, navMode: 'auto' },
  { name: 'outdoor-lawn-2d', camera: { mode: 'north', threeD: false }, path: 'nav?from=qr:g8te&to=OUT-D001', at: 10 },
  { name: 'outdoor-lawn-3d', camera: { mode: 'heading', threeD: true }, path: 'nav?from=qr:g8te&to=OUT-D001', at: 22 },
  { name: 'free-mode', camera: { mode: 'free', threeD: true }, at: 14 },
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
for (const s of scenarios.filter((x) => !filter || x.name.includes(filter))) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${s.name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${s.name}: ${m.text()}`));
  await context.addInitScript(
    ([camera, navMode]) => {
      localStorage.setItem('campus-nav:use-sample', '1'); // always test against the built-in sample map
      localStorage.setItem('campus-nav:camera', JSON.stringify(camera));
      localStorage.setItem('campus-nav:nav-mode', navMode);
    },
    [s.camera, s.navMode ?? 'walk'],
  );
  await page.goto(BASE + (s.path ?? NAV));
  if (s.map !== false) await page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  if (s.map !== false && s.marker !== false) await page.waitForSelector('.nav-marker', { state: 'attached', timeout: 30000 });
  await page.waitForTimeout(800);
  if (s.type) await page.getByRole('searchbox').fill(s.type);
  if (s.at > 0) {
    await page.evaluate((m) => {
      const input = document.querySelector('input[type=range]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, String(m));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, s.at);
  }
  await page.waitForTimeout(2500); // camera easing, fades
  if (s.click) {
    await page.getByRole('button', { name: s.click }).click();
    await page.waitForTimeout(1500);
  }
  await page.screenshot({ path: `${OUT}/${s.name}.png` });
  console.log(`saved ${OUT}/${s.name}.png`);
  await context.close();
}
await browser.close();
if (errors.length) {
  console.log('\nPage errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
