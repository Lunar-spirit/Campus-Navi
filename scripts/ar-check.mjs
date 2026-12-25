// AR check (needs the viewer on http://localhost:5180): a pretend WebXR phone (scripts/xr-mock.js)
// lines up at a sticker (tap the floor below it, face it), then the arrows must lie on the route,
// on the floor, with walls as invisible boxes; walking moves the route position; poor tracking hides
// the arrows; lining up again logs drift; leaving AR shows the same step in 2D; a route with stairs
// pauses there and lines up again at a sticker upstairs; /survey marks points. Phones without
// immersive-ar never see the AR button, and the service worker never keeps the AR files.
import { chromium } from 'playwright';
import { openModes } from './phone-ui.mjs';
import { browserArgs } from './servers.mjs';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VIEWER = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const MOCK = readFileSync(fileURLToPath(new URL('./xr-mock.js', import.meta.url)), 'utf8');
const OUT = fileURLToPath(new URL('../screenshots/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });
const errors = [];
const browser = await chromium.launch({ args: browserArgs });

async function phone({ xr = true, supported = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(
    ({ xr, supported }) => {
      localStorage.setItem('campus-nav:use-sample', '1');
      localStorage.setItem('campus-nav:nav-mode', 'ar');
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'heading', threeD: false }));
      localStorage.removeItem('campus-nav:ar-drift');
      window.__xrMockEnabled = xr;
      window.__xrMockSupported = supported;
    },
    { xr, supported },
  );
  await page.addInitScript(MOCK);
  await page.addInitScript(() => {
    if (window.__xrMock) window.__xrMock.supported = window.__xrMockSupported;
  });
  return { context, page };
}

async function section(name, body) {
  try {
    await body();
  } catch (e) {
    check(`${name}: ran to the end`, false, e.message.split('\n')[0]);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const phase = (page) => page.locator('[data-testid="ar-view"]').getAttribute('data-phase', { timeout: 300 }).catch(() => null);
async function waitPhase(page, want, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await phase(page).catch(() => null)) === want) return true;
    await sleep(50);
  }
  return false;
}

/** Stand in front of the sticker (1 m out), facing it, with the floor point below it in view. */
async function lineUp(page, { at = { x: 0, z: 0 }, facing = 0, tapOffset = { x: 0, z: 0 } } = {}) {
  await page.evaluate(
    ({ at, facing, tapOffset }) => {
      const m = window.__xrMock;
      Object.assign(m.pose, { x: at.x, y: 1.4, z: at.z, bearing: facing });
      const f = { x: Math.sin((facing * Math.PI) / 180), z: -Math.cos((facing * Math.PI) / 180) };
      m.hit = { x: at.x + f.x + tapOffset.x, y: 0, z: at.z + f.z + tapOffset.z };
    },
    { at, facing, tapOffset },
  );
  await sleep(150);
  await page.click('[data-testid="ar-primary"]'); // Set floor point
  await waitPhase(page, 'face');
  await page.click('[data-testid="ar-primary"]'); // Done
}

/** Walks the phone along the route from one distance to another (map → AR via the alignment). */
async function walk(page, from, to, stepM = 0.25, ms = 30) {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / stepM));
  for (let i = 1; i <= n; i++) {
    const d = from + ((to - from) * i) / n;
    await page.evaluate((d) => {
      const a = window.__ar;
      const al = a.live.alignment;
      const t = a.live.follower.track;
      const p = a.pointAtDistance(t, d);
      const q = a.mapToXr(al, p);
      Object.assign(window.__xrMock.pose, { x: q.x, z: q.z, bearing: a.mapBearingToXr(al, p.headingDeg) });
    }, d);
    await sleep(ms);
  }
  await sleep(150);
}

/** How far each drawn arrow is from the route line (map meters), and its height above the floor. */
const arrowsOnRoute = (page) =>
  page.evaluate(() => {
    const a = window.__ar;
    const al = a.live.alignment;
    const t = a.live.follower.track;
    const st = a.runner.debugState();
    const segDist = (p, u, v) => {
      const dx = v.x - u.x;
      const dy = v.y - u.y;
      const l2 = dx * dx + dy * dy || 1e-12;
      const k = Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / l2));
      return Math.hypot(p.x - u.x - k * dx, p.y - u.y - k * dy);
    };
    const off = st.arrows.map((ar) => {
      const p = a.xrToMap(al, { x: ar.x, z: ar.z });
      let best = Infinity;
      for (let i = 0; i < t.points.length - 1; i++) if (t.floorIds[i] === al.floorId && t.floorIds[i + 1] === al.floorId) best = Math.min(best, segDist(p, t.points[i], t.points[i + 1]));
      return best;
    });
    return { count: st.arrows.length, maxOff: Math.max(0, ...off), heights: st.arrows.map((x) => x.y - al.floorY), walls: st.walls, turns: st.turns.length, pin: !!st.pin, distance: a.live.follower.distance };
  });

// --- 1. Phones without immersive-ar never see the AR button ---
for (const [label, opts] of [
  ['no WebXR (iPhone)', { xr: false }],
  ['WebXR without immersive-ar', { xr: true, supported: false }],
]) {
  const { context, page } = await phone(opts);
  await page.goto(`${VIEWER}nav?from=qr:a3f9&to=B1-F2-R214`);
  await openModes(page);
  await sleep(400);
  check(`${label}: no AR button`, (await page.locator('[role="radio"]:has-text("AR")').count()) === 0);
  check(`${label}: falls back to Walk`, (await page.locator('[role="radio"][aria-checked="true"]:has-text("Walk")').count()) === 1);
  await context.close();
}

// --- 2. Line up, arrows on the route, walking, tracking, drift, exit ---
await section("Line up, arrows on the route, walking, tracking, drift, exit", async () => {
  const { context, page } = await phone();
  await page.goto(`${VIEWER}nav?from=qr:a3f9&to=B1-F2-R214`);
  await page.waitForSelector('[data-testid="ar-start"]', { timeout: 15000 });
  await openModes(page);
  check('AR button on a supported phone', (await page.locator('[role="radio"]:has-text("AR")').count()) === 1);
  check('asks to stand at the scanned sticker', /Stand at the sticker/.test(await page.textContent('[data-testid="ar-controls"]')));
  await page.getByTestId('mode-chip').click();
  await page.screenshot({ path: `${OUT}ar-1-start.png` });

  await page.click('[data-testid="ar-start"]');
  check('AR view starts', await waitPhase(page, 'tap-floor', 8000));
  const init = await page.evaluate(() => window.__xrMock.lastInit);
  check('session asks for hit-test and the DOM overlay', init?.requiredFeatures?.includes('hit-test') && init?.optionalFeatures?.includes('dom-overlay') && !!init?.domOverlay);
  check('Set floor point waits for the floor', await page.isDisabled('[data-testid="ar-primary"]'));
  await page.evaluate(() => (window.__xrMock.hit = { x: 0, y: 0, z: -1 }));
  await sleep(200);
  await page.screenshot({ path: `${OUT}ar-2-tap-floor.png` });
  await lineUp(page);
  check('lined up → navigating', await waitPhase(page, 'nav'));
  await sleep(900); // the tracking must be steady before arrows show
  const s0 = await arrowsOnRoute(page);
  check('arrows drawn ahead', s0.count >= 6, `count ${s0.count}`);
  check('every arrow on the route line', s0.maxOff < 0.05, `max ${s0.maxOff.toFixed(3)} m`);
  check('arrows sit on the floor', s0.heights.every((h) => h > 0 && h < 0.05), s0.heights.slice(0, 3).join(','));
  check('walls are invisible boxes', s0.walls > 5, `${s0.walls}`);
  // Turn to face along the route for the picture (you face the wall while lining up).
  await page.evaluate(() => {
    const a = window.__ar;
    const al = a.live.alignment;
    window.__xrMock.pose.bearing = a.mapBearingToXr(al, a.pointAtDistance(a.live.follower.track, 0.5).headingDeg);
  });
  await sleep(300);
  await page.screenshot({ path: `${OUT}ar-3-arrows.png` });

  await walk(page, 0, 6);
  const s1 = await arrowsOnRoute(page);
  check('walking moves the route position', Math.abs(s1.distance - 6) < 0.3, `${s1.distance.toFixed(2)} m`);
  const engineD = await page.evaluate(() => window.__ar.live.follower.distance);
  check('arrows still on the route after walking', s1.count > 0 && s1.maxOff < 0.05, `${s1.count} / ${s1.maxOff.toFixed(3)}`);
  const title6 = await page.textContent('[data-testid="ar-title"]', { timeout: 2000 });

  await page.evaluate(() => (window.__xrMock.emulated = true));
  await sleep(300);
  const lost = await arrowsOnRoute(page);
  check('poor tracking hides the arrows', lost.count === 0 && (await page.locator('[data-testid="ar-status"]').count()) === 1);
  await page.screenshot({ path: `${OUT}ar-4-tracking.png` });
  await page.evaluate(() => (window.__xrMock.emulated = false));
  await sleep(900);
  check('arrows come back when tracking is steady', (await arrowsOnRoute(page)).count > 0);

  // Back to the sticker, line up again with the world slid 0.5 m sideways: drift logged.
  await walk(page, 6, 0.2);
  await page.click('[data-testid="ar-realign"]');
  check('Line up again offers the nearby sticker', await waitPhase(page, 'tap-floor'));
  await lineUp(page, { tapOffset: { x: 0.5, z: 0 } });
  await waitPhase(page, 'nav');
  const drift = await page.evaluate(() => JSON.parse(localStorage.getItem('campus-nav:ar-drift') ?? '[]'));
  check('drift logged at the sticker', drift.length === 1 && Math.abs(drift[0].positionM - 0.5) < 0.05 && drift[0].stickerId === 'a3f9', JSON.stringify(drift[0] ?? null));
  check('drift shown', /0\.5 m off/.test((await page.textContent('[data-testid="ar-note"]').catch(() => '')) ?? ''));

  // Walk on, then leave AR: the 2D map shows the same step.
  await sleep(900);
  await walk(page, 0.2, 6);
  const before = await page.evaluate(() => window.__ar.live.follower.distance);
  const arTitle = await page.textContent('[data-testid="ar-title"]', { timeout: 2000 });
  await page.click('[data-testid="ar-exit"]');
  await sleep(500);
  check('exit hides the AR view', !(await page.isVisible('[data-testid="ar-root"]')));
  check('camera picture released', (await page.evaluate(() => document.querySelectorAll('canvas[data-xr-mock]').length)) === 0);
  const sheetText = await page.textContent('section');
  check('2D shows the same step after AR', sheetText.includes(arTitle.trim()), `${arTitle} | ${engineD.toFixed(1)} → ${before.toFixed(1)} | ${title6}`);
  await page.screenshot({ path: `${OUT}ar-5-back-in-2d.png` });
  await context.close();
});

// --- 3. Stairs: pause, confirm, line up again upstairs ---
await section("Stairs: pause, confirm, line up again upstairs", async () => {
  const { context, page } = await phone();
  await page.goto(`${VIEWER}nav?from=qr:m1en&to=B1-F2-R214`);
  await page.waitForSelector('[data-testid="ar-start"]', { timeout: 15000 });
  await page.click('[data-testid="ar-start"]');
  await waitPhase(page, 'tap-floor', 8000);
  await lineUp(page, { facing: 90 });
  await waitPhase(page, 'nav');
  await sleep(900);
  const stop = await page.evaluate(() => window.__ar.live.follower.track.stops[0]);
  await walk(page, 0, stop + 3, 0.4, 20);
  check('pauses at the stairs', await waitPhase(page, 'stairs'), await phase(page));
  const d = await page.evaluate(() => window.__ar.live.follower.distance);
  check('never past the stairs before confirming', d <= stop + 1e-6, `${d} vs ${stop}`);
  { const title = await page.textContent('[data-testid="ar-title"]', { timeout: 2000 }); check('stairs text shown', /Take .* to Floor 2/.test(title), title); }
  await page.screenshot({ path: `${OUT}ar-6-stairs.png` });
  await page.click('[data-testid="ar-floor-done"]');
  check('upstairs: line up at a sticker there', await waitPhase(page, 'tap-floor'));
  const st = await page.evaluate(() => ({ id: window.__ar.live.sticker.shortId, floor: window.__ar.live.sticker.floorId, al: window.__ar.live.alignment, d: window.__ar.live.follower.distance }));
  check('the sticker upstairs, old line-up dropped', st.floor === 'B1-F2' && st.al === null && st.d > stop, JSON.stringify(st));
  await lineUp(page, { facing: 0 });
  check('navigating on Floor 2', await waitPhase(page, 'nav'));
  await context.close();
});

// --- 4. Survey ---
await section("Survey", async () => {
  const { context, page } = await phone();
  await page.goto(`${VIEWER}survey`);
  await page.waitForSelector('[data-testid="survey-start"]:not([disabled])', { timeout: 15000 });
  await page.selectOption('select', 'a3f9');
  await page.click('[data-testid="survey-start"]');
  await waitPhase(page, 'tap-floor', 8000);
  await page.evaluate(() => (window.__xrMock.hit = { x: 0, y: 0, z: -1 }));
  await lineUp(page);
  check('survey: lined up', await waitPhase(page, 'survey'));
  await sleep(900);
  await page.fill('input[aria-label="Label for the next mark"]', 'Corner A');
  await page.click('[data-testid="ar-mark"]');
  await page.evaluate(() => Object.assign(window.__xrMock.pose, { x: 3, z: 0 }));
  await sleep(900);
  await page.click('[data-testid="ar-mark"]');
  await page.screenshot({ path: `${OUT}ar-7-survey.png` });
  await page.click('[data-testid="ar-finish"]');
  await page.waitForSelector('[data-testid="survey-result"]', { timeout: 5000 });
  const file = JSON.parse(await page.inputValue('textarea'));
  check('survey file: 2 marks, floor meters', file.points.length === 2 && file.points[0].label === 'Corner A' && file.kind === 'campus-nav-survey' && file.floorId === 'B1-F2', JSON.stringify(file.points));
  // a3f9 is at (4, 6) facing 180: standing 1 m out = (4, 5); then 3 m along +x in AR = +3 m on the map.
  check('survey positions right', Math.abs(file.points[0].x - 4) < 0.05 && Math.abs(file.points[0].y - 5) < 0.05 && Math.abs(file.points[1].x - 7) < 0.05, JSON.stringify(file.points.map((p) => [p.x, p.y])));
  await context.close();
});

// --- 5. Offline: the AR files are never precached ---
const sw = new URL('../apps/viewer/dist/sw.js', import.meta.url);
if (existsSync(sw)) {
  const text = readFileSync(sw, 'utf8');
  check('service worker leaves AR/three.js out', !text.includes('assets/ar/') && !/ArExperience|Survey-/.test(text));
} else check('service worker leaves AR/three.js out (build first to check)', true, 'skipped: no dist');

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
