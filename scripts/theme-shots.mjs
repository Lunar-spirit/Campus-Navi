// Phone screenshots of every look a visitor can pick (the campus look and each built-in theme): navigation
// start, the middle of the walk (route-up) and 3D, at 375 × 812, into docs/screenshots/themes/ with a
// README contact sheet. Starts its own viewer on :5199 with the sample campus (or uses the one running there).
// Usage: npm run screenshots:themes [id-filter]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { serve, stopServers } from './servers.mjs';

const PORT = 5199;
const BASE = `http://127.0.0.1:${PORT}/`;
const OUT = 'docs/screenshots/themes';
const filter = process.argv[2];
const NAV = 'nav?from=B1-F2-R201&to=B1-F2-R214';
const THEMES = [
  ['campus', 'Campus default'],
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['high-contrast', 'High contrast (light)'],
  ['high-contrast-dark', 'High contrast (dark)'],
  ['pastel', 'Pastel'],
  ['game', 'Game'],
  ['minimal', 'Minimal'],
  ['blueprint', 'Blueprint'],
  ['night', 'Night (OLED black)'],
  ['sepia', 'Sepia paper'],
  ['ocean', 'Ocean'],
  ['forest', 'Forest'],
  ['sunset', 'Sunset'],
  ['mono', 'Monochrome'],
  ['colour-blind', 'Colour-blind safe'],
];
const SHOTS = [
  { name: 'start', camera: { mode: 'north', threeD: false }, at: 0 },
  { name: 'middle', camera: { mode: 'heading', threeD: false }, at: 14 },
  { name: '3d', camera: { mode: 'heading', threeD: true }, at: 20 },
];

mkdirSync(OUT, { recursive: true });
await serve('viewer', PORT, { VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
try {
  for (const [id, name] of THEMES.filter(([id]) => !filter || id.includes(filter))) {
    for (const s of SHOTS) {
      const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(`${id} ${s.name}: ${e.message}`));
      await context.addInitScript(
        ([camera, theme]) => {
          localStorage.setItem('campus-nav:use-sample', '1');
          localStorage.setItem('campus-nav:camera', JSON.stringify(camera));
          localStorage.setItem('campus-nav:nav-mode', 'walk');
          localStorage.setItem('campus-nav:display', JSON.stringify({ themes: { 'demo-campus': theme } }));
        },
        [s.camera, id],
      );
      await page.goto(BASE + NAV);
      await page.waitForSelector('.nav-marker', { state: 'attached', timeout: 30000 });
      await page.waitForTimeout(600);
      if (s.at > 0) {
        await page.evaluate((m) => {
          const input = document.querySelector('input[type=range]');
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          set.call(input, String(m));
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }, s.at);
      }
      await page.waitForTimeout(2200); // camera easing, fades
      const shown = await page.evaluate(() => window.__look?.name);
      if (shown !== (id === 'campus' ? 'Demo campus' : name)) errors.push(`${id}: the phone shows “${shown}”`);
      await page.screenshot({ path: `${OUT}/${id}-${s.name}.png` });
      console.log(`saved ${OUT}/${id}-${s.name}.png`);
      await context.close();
    }
  }
  if (!filter) {
    const rows = THEMES.map(([id, name]) => `| **${name}** | ![](${id}-start.png) | ![](${id}-middle.png) | ![](${id}-3d.png) |`);
    writeFileSync(
      `${OUT}/README.md`,
      `# Themes on the phone\n\nEvery look a visitor can pick in Display & accessibility, on the sample campus at 375 × 812: navigation start (north up), the middle of the walk (route up) and 3D. Made by \`npm run screenshots:themes\`.\n\n| Look | Start | Middle | 3D |\n| --- | --- | --- | --- |\n${rows.join('\n')}\n`,
    );
  }
} finally {
  await browser.close();
  stopServers();
}
if (errors.length) {
  console.log('\nProblems:\n' + errors.join('\n'));
  process.exitCode = 1;
}
