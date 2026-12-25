// Camera guide check (starts its own viewer on 5195 with the sample map, unless VIEWER_URL is set).
// A pretend rear camera (a canvas stream that can show sticker a3f9's code) and pretend orientation /
// motion sensors prove: the path and arrows stay down the corridor while the phone turns; a sticker in
// the picture corrects the position with no Scan tap; the Map button shows the full map and stops the
// camera (so does hiding the page; pointing the phone down is check:tiltmap); walking onto a floor where the Camera guide is off switches to the
// map with a note, and the Camera button shows only where it is on; /dev/info lists the settings. With
// the pretend WebXR phone (xr-mock.js): a sticker read during AR re-anchors it, and losing tracking hands
// over to the Camera guide and back on the same step. Screenshots: screenshots/camera-*.png.
import { chromium } from 'playwright';
import { modeNow, openModes } from './phone-ui.mjs';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { browserArgs, checklist, serve, stopServers } from './servers.mjs';

const PORT = 5195;
const VIEWER = process.env.VIEWER_URL ?? `http://127.0.0.1:${PORT}/`;
const OUT = fileURLToPath(new URL('../screenshots/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const MOCK = readFileSync(fileURLToPath(new URL('./xr-mock.js', import.meta.url)), 'utf8');
const { check, finish } = checklist();
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

if (!process.env.VIEWER_URL) await serve('viewer', PORT, { VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' });
const browser = await chromium.launch({ args: browserArgs });

// Sticker a3f9's code, as printed (the link the sticker carries).
const qr = QRCode.create('https://campus.example/q/a3f9', { errorCorrectionLevel: 'M' }).modules;
const QR = { size: qr.size, bits: Array.from(qr.data) };

async function phone({ mode = 'camera', xr = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(
    ({ mode, xr, QR }) => {
      localStorage.setItem('campus-nav:use-sample', '1');
      localStorage.setItem('campus-nav:nav-mode', mode);
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'facing', threeD: false }));
      localStorage.removeItem('campus-nav:ar-drift');
      window.__xrMockEnabled = xr;
      window.__xrMockSupported = true;
      // Pretend sensors: held up looking a little down the corridor; alpha is the gyro's own zero.
      window.__phone = { alpha: 40, beta: 65, gamma: 0, walking: false, t0: performance.now() };
      setInterval(() => {
        const p = window.__phone;
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: ((p.alpha % 360) + 360) % 360, beta: p.beta, gamma: p.gamma }));
        const t = (performance.now() - p.t0) / 1000;
        const bounce = p.walking ? 2 * Math.sin(2 * Math.PI * 2 * t) : 0.03 * Math.sin(t);
        window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 0, y: 6, z: 7.7 + bounce } }));
      }, 16);
      // Pretend rear camera: a grey corridor, and sticker a3f9's code straight ahead when `sticker` is on.
      const cam = (window.__cam = { sticker: false, opened: 0, stopped: 0, live: 0, sidePx: 240 });
      const canvas = document.createElement('canvas');
      canvas.width = 720; // portrait, like a phone held up
      canvas.height = 1280;
      const ctx = canvas.getContext('2d');
      const paint = () => {
        const g = ctx.createLinearGradient(0, 0, 0, 1280);
        g.addColorStop(0, '#b9b4aa');
        g.addColorStop(0.55, '#d8d3c8');
        g.addColorStop(1, '#8e8a83');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 720, 1280);
        if (!cam.sticker) return;
        const m = cam.sidePx / QR.size;
        const x0 = 360 - cam.sidePx / 2;
        const y0 = 640 - cam.sidePx / 2;
        ctx.fillStyle = '#fff';
        ctx.fillRect(x0 - 4 * m, y0 - 4 * m, cam.sidePx + 8 * m, cam.sidePx + 8 * m);
        ctx.fillStyle = '#000';
        for (let r = 0; r < QR.size; r++) for (let c = 0; c < QR.size; c++) if (QR.bits[r * QR.size + c]) ctx.fillRect(x0 + c * m, y0 + r * m, Math.ceil(m), Math.ceil(m));
      };
      setInterval(paint, 66);
      paint();
      if (navigator.mediaDevices)
        navigator.mediaDevices.getUserMedia = async (c) => {
          if (!c?.video) throw new DOMException('no', 'NotFoundError');
          cam.opened++;
          cam.live++;
          const s = canvas.captureStream(15);
          for (const t of s.getTracks()) {
            const stop = t.stop.bind(t);
            t.stop = () => {
              cam.stopped++;
              cam.live--;
              stop();
            };
          }
          return s;
        };
    },
    { mode, xr, QR },
  );
  if (xr) await page.addInitScript(MOCK);
  return { context, page };
}

async function section(name, body) {
  try {
    await body();
  } catch (e) {
    check(`${name}: ran to the end`, false, e.message.split('\n')[0]);
  }
}

/** Turns the pretend phone until the app's heading is `target` (gyro only, like turning on the spot). */
async function face(page, target) {
  for (let i = 0; i < 60; i++) {
    const h = await page.evaluate(() => window.__sensors.filter.heading);
    if (h !== null && diff(h, target) < 1) return h;
    const delta = (((target - (h ?? 0) + 540) % 360) - 180) / 2;
    await page.evaluate((d) => (window.__phone.alpha -= d), Math.max(-20, Math.min(20, delta))); // clockwise = alpha down
    await sleep(120);
  }
  return page.evaluate(() => window.__sensors.filter.heading);
}

/** Where the drawn arrows are across the screen (0 = left edge, 1 = right edge), and the hint. */
const arrows = (page) =>
  page.evaluate(() => {
    const f = window.__camera.live.frame;
    const W = document.querySelector('[data-testid="camera-canvas"]').clientWidth;
    const xs = f.arrows.flatMap((a) => a.points.map((p) => p.x));
    return { count: f.arrows.length, x: xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length / W : null, hint: f.hint, offDeg: f.offDeg, bands: f.bands.length };
  });
const shot = (page, name) => page.screenshot({ path: `${OUT}camera-${name}.png` });
const guideOn = (page) => page.locator('[data-testid="camera-guide"]').count().then((n) => n > 0);
const distance = (page) => page.evaluate(() => window.__auto.tracker.distance);

// --- 1. Camera guide on the route: arrows down the corridor while the phone turns ---
await section('Camera guide while turning', async () => {
  const { context, page } = await phone();
  const sent = [];
  page.on('request', (r) => r.method() !== 'GET' && sent.push(`${r.method()} ${r.url()}`));
  await page.goto(`${VIEWER}nav?from=qr:a3f9&to=B1-F2-R214`);
  await page.waitForSelector('[data-testid="camera-guide"][data-status="on"]', { timeout: 20000 });
  await page.getByTestId('mode-chip').evaluate((b) => b.click()); // behind the camera picture
  await page.getByTestId('mode-switch').waitFor({ state: 'attached' });
  check('Camera button offered on Main Block Floor 2', (await page.locator('[role="radio"]:has-text("Camera")').count()) === 1);
  await page.getByTestId('mode-chip').evaluate((b) => b.click());
  check('the rear camera is on', (await page.evaluate(() => window.__cam.live)) === 1);
  await sleep(1200);
  const route = await page.evaluate(() => window.__auto.tracker.track.headings[0]);
  // Face along the corridor: the arrows lie ahead, in the middle.
  await face(page, route);
  await sleep(300);
  const ahead = await arrows(page);
  check('facing down the corridor: arrows ahead in the middle', ahead.count >= 3 && Math.abs(ahead.x - 0.5) < 0.12 && ahead.hint === null, JSON.stringify(ahead));
  await shot(page, '1-ahead');
  // Turn 20° left, then right: the arrows move the other way across the screen (they stay on the floor).
  await face(page, route - 20);
  await sleep(300);
  const left = await arrows(page);
  await face(page, route + 20);
  await sleep(300);
  const right = await arrows(page);
  check('phone turned 20° left: the corridor (and arrows) move right on screen', left.count > 0 && left.x > ahead.x + 0.1 && Math.abs(left.offDeg - 20) < 3, JSON.stringify(left));
  check('phone turned 20° right: the arrows move left on screen', right.count > 0 && right.x < ahead.x - 0.1 && Math.abs(right.offDeg + 20) < 3, JSON.stringify(right));
  await shot(page, '2-turned');
  // Facing the wall (90° off): no arrows in view, a hint to turn right.
  await face(page, route - 90);
  await sleep(300);
  const wall = await arrows(page);
  check('facing the wall: “turn right” hint instead of arrows', wall.hint === 'right', JSON.stringify(wall));
  await shot(page, '3-hint');
  await face(page, route);

  // --- 2. Sticker in view corrects the position, no tap ---
  await page.evaluate(() => window.__auto.tracker.correct(8));
  await sleep(1500);
  const before = await distance(page);
  await page.evaluate(() => (window.__cam.sticker = true));
  let after = before;
  for (let i = 0; i < 40 && after > 2.5; i++) {
    await sleep(150);
    after = await distance(page);
  }
  const note = await page.locator('[data-testid="camera-note"]').innerText({ timeout: 2000 }).catch(() => '');
  await sleep(4000); // still in view: a second reading a moment later settles the heading
  check('sticker in the picture moves you back to it (no Scan tap)', before > 7 && after < 2.5, `${before.toFixed(1)} → ${after.toFixed(1)} m`);
  check('says the position was checked at the sticker', /Position checked at the sticker/.test(note), note);
  const h = await page.evaluate(() => window.__sensors.filter.heading);
  check('the sticker also sets the heading (facing it = 0°)', h !== null && diff(h, 0) < 8, h?.toFixed(1));
  await shot(page, '4-sticker');
  await page.evaluate(() => (window.__cam.sticker = false));

  // --- 3. The Map button: the full 2D map; "Show camera": the camera again ---
  await page.click('[data-testid="camera-show-map"]');
  await sleep(1200);
  check('the Map button shows the 2D map', !(await guideOn(page)) && (await page.isVisible('.maplibregl-canvas')));
  check('…and stops the camera', (await page.evaluate(() => window.__cam.live)) === 0);
  check('looking around while standing is not a wrong turn', (await page.locator('[role="alert"]').count()) === 0);
  check('the map says how to get the mini map', /Point the phone at the floor/.test(await page.locator('[data-testid="camera-controls"]').innerText()));
  await shot(page, '5-full-map');
  await page.click('[data-testid="camera-show"]');
  await page.waitForSelector('[data-testid="camera-guide"][data-status="on"]', { timeout: 5000 });
  check('“Show camera” goes back', (await page.evaluate(() => window.__cam.live)) === 1);
  // Page hidden (other app, screen off): the camera stops; back: it starts again.
  const setVis = (v) =>
    page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    }, v);
  await setVis('hidden');
  await sleep(400);
  check('page hidden: camera stopped', (await page.evaluate(() => window.__cam.live)) === 0);
  await setVis('visible');
  await sleep(800);
  check('page shown again: camera back', (await page.evaluate(() => window.__cam.live)) === 1);
  check('nothing is sent anywhere while the camera runs', sent.length === 0, sent.slice(0, 3).join(' | '));
  await context.close();
});

// --- 4. Walking onto a floor where the Camera guide is off ---
await section('Floor with the Camera guide off', async () => {
  const { context, page } = await phone();
  await page.goto(`${VIEWER}nav?from=qr:a3f9&to=B2-F2-R201`);
  await page.waitForSelector('[data-testid="camera-guide"][data-status="on"]', { timeout: 20000 });
  const stops = await page.evaluate(() => window.__auto.tracker.track.stops);
  await page.evaluate((d) => window.__auto.tracker.correct(d), stops[stops.length - 1] + 3);
  const toast = await page.getByText('Camera guidance isn’t available on this floor').first().waitFor({ timeout: 8000 }).then(() => true, () => false);
  await sleep(600);
  check('onto Science Block Floor 2: back to the map with a note', toast && !(await guideOn(page)));
  await openModes(page);
  check('…in Auto mode, without the Camera button', (await modeNow(page)) === 'Auto' && (await page.locator('[role="radio"]:has-text("Camera")').count()) === 0);
  check('…and the camera is off', (await page.evaluate(() => window.__cam.live)) === 0);
  await shot(page, '6-floor-off');
  await context.close();

  // Starting on that floor: no Camera button at all.
  const b = await phone({ mode: 'walk' });
  await b.page.goto(`${VIEWER}nav?from=B2-F2-R201&to=B2-F2-R202`);
  await openModes(b.page);
  await sleep(400);
  check('a route on a floor with it off: no Camera button', (await b.page.locator('[role="radio"]:has-text("Camera")').count()) === 0);
  await b.page.goto(`${VIEWER}dev/info`);
  await b.page.waitForSelector('[data-testid="info-guidance"]', { timeout: 10000 });
  const cell = (id) => b.page.locator(`[data-testid="info-guidance-${id}"]`).getAttribute('data-camera');
  check('/dev/info: Camera guide on for B1-F2, off for B2-F2', (await cell('B1-F2')) === 'true' && (await cell('B2-F2')) === 'false');
  await b.page.locator('[data-testid="info-guidance"]').scrollIntoViewIfNeeded();
  await b.page.screenshot({ path: `${OUT}camera-7-dev-info.png` });
  await b.context.close();
});

// --- 5. AR phone: a sticker read during AR re-anchors; tracking lost → Camera guide and back ---
await section('AR re-anchor and fallback', async () => {
  const { context, page } = await phone({ mode: 'ar', xr: true });
  await page.goto(`${VIEWER}nav?from=qr:a3f9&to=B1-F2-R214`);
  await page.waitForSelector('[data-testid="ar-start"]', { timeout: 20000 });
  await page.click('[data-testid="ar-start"]');
  const phase = () => page.locator('[data-testid="ar-view"]').getAttribute('data-phase', { timeout: 500 }).catch(() => null);
  const waitPhase = async (want, ms = 8000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if ((await phase()) === want) return true;
    return false;
  };
  check('AR starts', await waitPhase('tap-floor'));
  // Line up at the sticker: stand 1 m out, facing it (bearing 0 in AR), tap the floor below it.
  await page.evaluate(() => {
    Object.assign(window.__xrMock.pose, { x: 0, y: 1.4, z: 0, bearing: 0 });
    window.__xrMock.hit = { x: 0, y: 0, z: -1 };
  });
  await sleep(200);
  await page.click('[data-testid="ar-primary"]');
  await waitPhase('face');
  await page.click('[data-testid="ar-primary"]');
  check('lined up', await waitPhase('nav'));
  await sleep(900);
  // The AR world drifts: 0.6 m sideways and 10° of turn.
  const truth = await page.evaluate(() => {
    const s = window.__ar.live;
    const al = s.alignment;
    s.alignment = { ...al, xrOrigin: { x: al.xrOrigin.x + 0.6, z: al.xrOrigin.z }, yawDeg: al.yawDeg + 10 };
    return al;
  });
  // The camera (raw camera access) reads the sticker from 1 m, straight on.
  const sight = await page.evaluate(() => {
    const f = 900;
    const w = 1080;
    const h = 1920;
    const half = (f * 0.03) / 1; // 60 mm code, 1 m away
    const cx = w / 2;
    const cy = h / 2;
    // camera → AR space: at (0, 1.4, 0), looking along −z (column-major)
    const cameraMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1.4, 0, 1];
    const corners = [
      { x: cx - half, y: cy - half },
      { x: cx + half, y: cy - half },
      { x: cx + half, y: cy + half },
      { x: cx - half, y: cy + half },
    ];
    for (let i = 0; i < 3; i++) window.__ar.onQr({ text: 'https://campus.example/q/a3f9', corners, intrinsics: { fx: f, fy: f, cx, cy }, cameraMatrix });
    return window.__ar.live.alignment;
  });
  const off = Math.hypot(sight.xrOrigin.x - truth.xrOrigin.x, sight.xrOrigin.z - truth.xrOrigin.z);
  check('a sticker in the camera re-anchors AR (position)', off < 0.1, `${off.toFixed(2)} m off after`);
  check('…and its facing', diff(sight.yawDeg, truth.yawDeg) < 1.5, `${diff(sight.yawDeg, truth.yawDeg).toFixed(1)}° off after`);
  const drift = await page.evaluate(() => JSON.parse(localStorage.getItem('campus-nav:ar-drift') ?? '[]'));
  check('the drift is logged (from the sticker read, with the turn)', drift.length === 1 && drift[0].source === 'qr' && Math.abs(drift[0].positionM - 0.6) < 0.15 && Math.abs(Math.abs(drift[0].headingDeg) - 10) < 1.5, JSON.stringify(drift[0] ?? null));
  await page.screenshot({ path: `${OUT}camera-8-ar-reanchored.png` });

  // Walk 5 m, then the AR tracking is lost: Camera guide on top, same step.
  await page.evaluate(async () => {
    const a = window.__ar;
    for (let d = 0; d <= 5; d += 0.25) {
      const al = a.live.alignment;
      const p = a.pointAtDistance(a.live.follower.track, d);
      const q = a.mapToXr(al, p);
      Object.assign(window.__xrMock.pose, { x: q.x, z: q.z, bearing: a.mapBearingToXr(al, p.headingDeg) });
      await new Promise((r) => setTimeout(r, 30));
    }
  });
  await sleep(1000);
  const title = await page.textContent('[data-testid="ar-title"]');
  const d0 = await page.evaluate(() => window.__ar.live.follower.distance);
  await page.evaluate(() => (window.__xrMock.lost = true));
  const fell = await page.waitForSelector('[data-testid="camera-guide"]', { timeout: 5000 }).then(() => true, () => false);
  check('tracking lost → Camera guide takes over', fell);
  check('…and says AR is looking for the floor', /Camera guide until AR finds the floor/.test(await page.locator('[data-testid="ar-status"]').innerText().catch(() => '')));
  const sameStep = await page.locator('[data-testid="camera-title"]').innerText().catch(() => '');
  check('…on the same step', sameStep === title, `${sameStep} | ${title}`);
  await page.screenshot({ path: `${OUT}camera-9-ar-lost.png` });
  await page.evaluate(() => (window.__xrMock.lost = false));
  const back = await page.waitForSelector('[data-testid="camera-guide"]', { state: 'detached', timeout: 5000 }).then(() => true, () => false);
  const d1 = await page.evaluate(() => window.__ar.live.follower.distance);
  check('tracking back → AR again, same step', back && (await phase()) === 'nav' && (await page.textContent('[data-testid="ar-title"]')) === title && Math.abs(d1 - d0) < 1, `${d0.toFixed(1)} → ${d1.toFixed(1)} m`);
  await context.close();
});

await browser.close();
stopServers();
if (errors.length) check('no page errors', false, errors.slice(0, 3).join(' | '));
finish('Camera guide check passed');
