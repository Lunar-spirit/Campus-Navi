// Behaviour check: walks the sample route in a real (headless) browser and measures, every frame,
// how far the marker is from the route line, how much the map turns and how far the camera jumps.
// Needs the dev viewer on http://localhost:5180. Usage: node scripts/nav-check.mjs
import { chromium } from 'playwright';
import { openModes } from './phone-ui.mjs';

const BASE = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = {};
let failed = false;

for (const camera of [
  { mode: 'heading', threeD: false, nav: 'walk' },
  { mode: 'north', threeD: true, nav: 'walk' },
  { mode: 'heading', threeD: true, nav: 'steps' },
]) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await page.addInitScript((c) => {
    localStorage.setItem('campus-nav:use-sample', '1'); // always test against the built-in sample map
      localStorage.setItem('campus-nav:camera', JSON.stringify(c));
    localStorage.setItem('campus-nav:nav-mode', c.nav);
  }, camera);
  await page.goto(BASE + 'nav?from=B1-F2-R201&to=B1-F2-R214');
  await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded());
  await page.waitForTimeout(800);
  if (camera.nav === 'walk') {
    await openModes(page);
    await page.getByRole('button', { name: '4×' }).or(page.getByRole('radio', { name: '4×' })).first().click();
    if (await page.getByTestId('mode-switch').count()) await page.getByTestId('mode-chip').click();
    await page.waitForTimeout(500);
  }
  const r = await page.evaluate(async (navMode) => {
    const M = 40075016.686 / 360; // meters per degree (same constant as the adapter)
    const map = window.__map;
    const route = [[6, 4], [6, 5], [30, 5], [30, 16], [31, 16]];
    const seg = (p, a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
    };
    const off = (p) => Math.min(...route.slice(0, -1).map((a, i) => seg(p, a, route[i + 1])));
    const fwd = navMode === 'walk' && document.querySelector('button[aria-label="Walk forward (hold)"]');
    const samples = []; // [time ms, camera x, camera y, bearing]
    let maxOff = 0, maxTurn = 0, maxJumpPx = 0, maxSpeed = 0, maxTurnRate = 0, maxDt = 0, frames = 0, prevB = null, prevC = null, prevT = null, running = true;
    const tick = () => {
      if (!running) return;
      frames++;
      const now = performance.now();
      const dt = prevT === null ? 0 : (now - prevT) / 1000;
      prevT = now;
      maxDt = Math.max(maxDt, dt);
      const el = document.querySelector('.nav-marker').getBoundingClientRect();
      const c = map.getContainer().getBoundingClientRect();
      const ll = map.unproject([el.left + el.width / 2 - c.left, el.top + el.height / 2 - c.top]);
      maxOff = Math.max(maxOff, off([ll.lng * M, ll.lat * M]));
      const b = map.getBearing();
      if (prevB !== null) {
        const turn = Math.abs(((b - prevB + 540) % 360) - 180);
        maxTurn = Math.max(maxTurn, turn);
        if (dt > 0) maxTurnRate = Math.max(maxTurnRate, turn / dt);
      }
      prevB = b;
      const cc = map.getCenter(); // camera centre, in meters
      const cm = [cc.lng * M, cc.lat * M];
      if (prevC) {
        const move = Math.hypot(cm[0] - prevC[0], cm[1] - prevC[1]);
        maxJumpPx = Math.max(maxJumpPx, move);
        if (dt > 0) maxSpeed = Math.max(maxSpeed, move / dt);
      }
      prevC = cm;
      samples.push([now, cm[0], cm[1], b]);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    if (navMode === 'walk') {
      fwd.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
      await new Promise((res) => setTimeout(res, 8000));
      fwd.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    } else {
      const next = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Next');
      for (let i = 0; i < 3; i++) {
        next.click();
        await new Promise((res) => setTimeout(res, 1600));
      }
    }
    const textAtRelease = document.querySelector('[data-testid="instruction"]').innerText;
    await new Promise((res) => setTimeout(res, 500));
    running = false;
    // Over any 100 ms window: how far the camera moved and how much it turned.
    let win = 0, winTurn = 0;
    for (let i = 0; i < samples.length; i++) {
      for (let j = i + 1; j < samples.length && samples[j][0] - samples[i][0] <= 100; j++) {
        win = Math.max(win, Math.hypot(samples[j][1] - samples[i][1], samples[j][2] - samples[i][2]));
        winTurn = Math.max(winTurn, Math.abs(((samples[j][3] - samples[i][3] + 540) % 360) - 180));
      }
    }
    return {
      frames,
      maxMarkerOffRouteM: +maxOff.toFixed(3),
      maxMapTurnPerFrameDeg: +maxTurn.toFixed(2),
      maxCameraMovePerFrameM: +maxJumpPx.toFixed(3), // walking at 4x moves ~0.09 m per frame
      maxCameraMoveIn100msM: +win.toFixed(3), // walking at 4x covers 0.56 m in 100 ms
      maxMapTurnIn100msDeg: +winTurn.toFixed(1),
      slowestFrameMs: Math.round(maxDt * 1000),
      finalBearing: +map.getBearing().toFixed(1),
      arrived: textAtRelease.includes('You have arrived'),
    };
  }, camera.nav);
  results[`${camera.nav}-${camera.mode}${camera.threeD ? '-3d' : ''}`] = r;
  // Marker measured through screen pixels: allow ~1 px of rounding (≈0.06 m at 16 px/m).
  // A camera "jump" means moving much faster than the walker (5.6 m/s at 4x); allow 2x.
  // Walk at 4x: 0.56 m per 100 ms, allow 2x. Steps: glides peak near 3 m per 100 ms, allow +50%.
  const limit = camera.nav === 'walk' ? 1.12 : 4.5;
  if (r.maxMarkerOffRouteM > 0.1 || !r.arrived || r.maxCameraMoveIn100msM > limit) failed = true;
  await page.close();
}

// Regression: a page left on a route must stay quiet. The flowing dashes once changed line-dasharray
// ~20 times a second, which made MapLibre rebuild the route tiles in its worker each time (~40 messages
// a second); after a few minutes the headless page crashed. Now: no worker traffic while idle, exactly
// one dash frame shown and still moving, and quick Next presses (every 400 ms) reach the end.
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => {
    localStorage.setItem('campus-nav:use-sample', '1');
    localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
    localStorage.setItem('campus-nav:nav-mode', 'steps');
    window.__workerMsgs = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...a) {
      window.__workerMsgs++;
      return post.apply(this, a);
    };
  });
  const page = await ctx.newPage();
  let crashed = false;
  page.on('crash', () => (crashed = true));
  await page.goto(BASE + 'nav?from=qr%3Am1en&to=B1-F2-R214');
  await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded());
  await page.waitForTimeout(1500);
  const shownFlow = () =>
    page.evaluate(() => window.__map.getStyle().layers.filter((l) => l.id.startsWith('route-flow-') && window.__map.getPaintProperty(l.id, 'line-opacity') === 1).map((l) => l.id));
  const before = await page.evaluate(() => window.__workerMsgs);
  const seen = new Set();
  const shownCounts = [];
  for (let i = 0; i < 20; i++) {
    const shown = await shownFlow();
    shownCounts.push(shown.length);
    shown.forEach((id) => seen.add(id));
    await page.waitForTimeout(250);
  }
  const idleMsgs = (await page.evaluate(() => window.__workerMsgs)) - before;
  let presses = 0;
  for (; presses < 30 && !crashed; presses++) {
    if (await page.getByText('You have arrived').isVisible()) break;
    // Next, or "Tap when you reach Floor 2" at the stairs; whichever is there and enabled.
    await page.evaluate(() =>
      (document.querySelector('[data-testid="floor-change-done"]') ?? [...document.querySelectorAll('button')].find((b) => b.textContent === 'Next' && !b.disabled))?.click(),
    );
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(1500);
  const arrived = !crashed && (await page.getByText('You have arrived').isVisible());
  results['quick-next-and-idle'] = { idleWorkerMessagesIn5s: idleMsgs, flowFramesSeen: seen.size, shownAtOnce: [...new Set(shownCounts)], presses, arrived, crashed };
  if (crashed || !arrived || idleMsgs > 5 || seen.size < 3 || shownCounts.some((n) => n !== 1)) failed = true;
  await ctx.close();
}

await browser.close();
console.log(JSON.stringify(results, null, 2));
if (failed) process.exitCode = 1;
