// Phone screenshots of the tilt-down mini map (Camera guide) in several looks, plus frames of the unfold
// animation: screenshots/tiltmap-*.png. Starts its own viewer on :5185 with the sample campus.
// Usage: npm run screenshots:tiltmap [look-id…]   ("all" = every look)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { browserArgs, serve, stopServers } from './servers.mjs';
import { pretendPhone } from './tilt-phone.mjs';

const PORT = 5185;
const CORE = '/@fs/' + fileURLToPath(new URL('../packages/core/src/guidance/tiltMap.ts', import.meta.url)).replaceAll('\\', '/');
const OUT = 'screenshots';
const ALL = ['campus', 'light', 'dark', 'high-contrast', 'high-contrast-dark', 'pastel', 'game', 'minimal', 'blueprint', 'night', 'sepia', 'ocean', 'forest', 'sunset', 'mono', 'colour-blind'];
const asked = process.argv.slice(2);
const looks = asked[0] === 'all' ? ALL : asked.length ? asked : ['campus', 'dark', 'game', 'high-contrast'];
mkdirSync(OUT, { recursive: true });
await serve('viewer', PORT, { VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' });
const browser = await chromium.launch({ args: browserArgs });
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function shoot(look) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${look}: ${e.message}`));
    await page.addInitScript(pretendPhone, { look });
    await page.goto(`http://127.0.0.1:${PORT}/nav?from=qr:a3f9&to=B1-F2-R214`);
    await page.waitForSelector('[data-testid="camera-guide"][data-status="on"]', { timeout: 30000 });
    await sleep(1200);
    await page.evaluate(() => window.__auto.tracker.correct(12));
    await sleep(1500);
    // Face down the corridor.
    for (let i = 0; i < 30; i++) {
      const off = await page.evaluate(() => {
        const t = window.__auto.tracker.track;
        let k = 0;
        while (k < t.headings.length - 1 && t.cumulative[k + 1] <= 12) k++;
        const o = ((t.headings[k] - window.__sensors.filter.heading + 540) % 360) - 180;
        window.__phone.alpha -= o / 2;
        return Math.abs(o);
      });
      if (off < 1.5) break;
      await sleep(100);
    }
    await sleep(400);
    await page.screenshot({ path: `${OUT}/tiltmap-${look}-path.png` });
    await page.evaluate(() => (window.__phone.beta = 15));
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="tilt-map"]').dataset.t) >= 1);
    await sleep(2200);
    await page.screenshot({ path: `${OUT}/tiltmap-${look}.png` });
    console.log(`saved ${OUT}/tiltmap-${look}.png`);
    if (look === 'campus') {
      // The unfold, frozen on the way (the app only writes these styles while it moves).
      for (const t of [0.12, 0.3, 0.55]) {
        await page.evaluate(async ([t, coreUrl]) => {
          const { unfoldFrame } = await import(coreUrl).catch(() => ({}));
          if (!unfoldFrame) return;
          const f = unfoldFrame(t, 78);
          const q = (id) => document.querySelector(`[data-testid="${id}"]`);
          const card = q('tilt-map-card');
          card.style.opacity = f.opacity;
          card.style.transform = `translateY(${f.drop * 34}vh) rotateX(${f.tiltDeg}deg) scale(${f.scale})`;
          q('tilt-map').firstElementChild.style.opacity = f.dim;
          card.nextElementSibling.style.opacity = Math.max(0, (f.dim - 0.85) / 0.15);
          q('camera-guide').style.setProperty('--path', f.path);
          q('camera-guide').style.setProperty('--sink', f.sink);
        }, [t, CORE]);
        await page.screenshot({ path: `${OUT}/tiltmap-unfold-${Math.round(t * 100)}.png` });
      }
    }
    await context.close();
}
try {
  // Three phones at a time.
  const queue = [...looks];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let look; (look = queue.shift()); ) await shoot(look);
  }));
} finally {
  await browser.close();
  stopServers();
}
if (errors.length) {
  console.log('\nProblems:\n' + errors.join('\n'));
  process.exitCode = 1;
}
