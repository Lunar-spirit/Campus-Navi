// Auto mode check (needs the viewer on http://localhost:5180): simulated phone motion sensors walk a
// route with 2 corners (the marker must snap at both, show each step's card in order and end near the
// door, with a halo); a wrong turn warns and offers a scan; a floor change waits for its tap; refusing
// motion access (iPhone) and a phone without sensors fall back to Steps; sensors are off outside Auto.
import { chromium } from 'playwright';
import { modeNow, openModes } from './phone-ui.mjs';
import { browserArgs } from './servers.mjs';

const VIEWER = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });

const browser = await chromium.launch({ args: browserArgs });
const errors = [];

async function phone({ mode = 'auto', denyMotion = false, noPermissionApi = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(
    ({ mode, denyMotion, noPermissionApi }) => {
      localStorage.setItem('campus-nav:use-sample', '1');
      localStorage.setItem('campus-nav:nav-mode', mode);
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'heading', threeD: false }));
      localStorage.removeItem('campus-nav:step-length');
      if (denyMotion) {
        // Like an iPhone where the visitor says "Don't allow".
        window.DeviceMotionEvent.requestPermission = () => Promise.resolve('denied');
        window.DeviceOrientationEvent.requestPermission = () => Promise.resolve('denied');
      }
      if (noPermissionApi) {
        // Like Android: no permission prompt.
        delete window.DeviceMotionEvent.requestPermission;
        delete window.DeviceOrientationEvent.requestPermission;
      }
      // Simulated walk: sensor events with the walk's own timing, played `speed`× faster.
      window.__walk = (legs, opts, speed = 6) =>
        new Promise((done) => {
          const rec = window.__auto.simulateWalk(legs, opts);
          const t0 = performance.now();
          const base = Math.max(t0, window.__simEnd ?? 0); // sensor clocks never go backwards
          let i = 0;
          let j = 0;
          const send = (ev, t) => (Object.defineProperty(ev, 'timeStamp', { value: base + t }), window.dispatchEvent(ev));
          const tick = () => {
            const simT = (performance.now() - t0) * speed;
            // Both streams in time order, as a phone delivers them (a slow frame must not reorder them).
            for (;;) {
              const m = i < rec.motion.length && rec.motion[i][0] <= simT ? rec.motion[i] : null;
              const o = j < rec.orientation.length && rec.orientation[j][0] <= simT ? rec.orientation[j] : null;
              if (!m && !o) break;
              if (m && (!o || m[0] <= o[0])) {
                send(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: m[1], y: m[2], z: m[3] } }), m[0]);
                i++;
              } else {
                send(new DeviceOrientationEvent('deviceorientation', { alpha: o[1], beta: o[2], gamma: o[3] }), o[0]);
                j++;
              }
            }
            if (i < rec.motion.length || j < rec.orientation.length) requestAnimationFrame(tick);
            else {
              window.__simEnd = base + rec.motion[rec.motion.length - 1][0];
              done(rec.truth.steps);
            }
          };
          tick();
        });
    },
    { mode, denyMotion, noPermissionApi },
  );
  return { context, page };
}
const card = (page) => page.locator('[data-testid="instruction"]').first().innerText();

// 1. A 27 m route with 2 left corners (sticker m1en → Room 101): walk it with the sensors.
{
  const { context, page } = await phone();
  await page.goto(VIEWER + 'nav?from=qr:m1en&to=B1-F1-R101');
  await page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  const info = await page.evaluate(() => ({ len: window.__auto.tracker.track.length, corners: window.__auto.tracker.corners }));
  // The walker: turn away from the sticker's wall first, then the route's legs.
  const legs = [];
  let at = 0;
  for (const c of info.corners) {
    legs.push({ meters: c.distanceM - at, turnDeg: c.angleDeg });
    at = c.distanceM;
  }
  legs.push({ meters: info.len - at });
  const cards = [];
  await page.exposeFunction('__card', (t) => cards.push(t.split('\n')[0]));
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="instruction"]');
    new MutationObserver(() => {
      window.__card(el.innerText);
      window.__status = document.querySelector('[data-testid="auto-controls"]')?.innerText ?? window.__status; // gone on arrival
    }).observe(el, { childList: true, subtree: true, characterData: true });
  });
  const steps = await page.evaluate((legs) => window.__walk([{ meters: 0.01, turnDeg: 150 }, ...legs], { stepLengthM: 0.66, seed: 4 }), legs);
  await page.waitForTimeout(1500);
  const end = await page.evaluate(() => ({
    d: window.__auto.tracker.distance,
    next: window.__auto.tracker.nextCornerIndex,
    steps: window.__auto.steps,
    halo: (window.__map.getStyle().sources.halo?.data?.features ?? []).length,
    warning: document.querySelector('[role="alert"]')?.textContent ?? null,
  }));
  check('Auto: the walk was counted (steps within 5%)', Math.abs(end.steps - steps) / steps < 0.05, `${end.steps} of ${steps}`);
  check('Auto: snapped onto both corners', end.next === info.corners.length, `next corner ${end.next} of ${info.corners.length}`);
  check('Auto: ends within 3 m of the door', info.len - end.d < 3, `${end.d.toFixed(1)} of ${info.len.toFixed(1)} m`);
  check('Auto: turning away from the sticker is not a wrong turn', end.warning === null, end.warning);
  check('Auto: uncertainty halo drawn around the marker', end.halo === 1, end.halo);
  const finalCard = await card(page);
  const firsts = [...new Set(cards)];
  check('Auto: the card advanced through the steps and arrived', /You have arrived/.test(finalCard) && firsts.length >= 3, firsts.join(' | '));
  const status = await page.evaluate(() => window.__status ?? '');
  check('Auto: status shows steps and the ± uncertainty', /Following your steps · \d+ steps · about ±\d+ m/.test(status), status);
  await page.screenshot({ path: 'screenshots/auto-1-arrived.png' });

  // 2. A wrong turn: start again and turn right where the route goes straight.
  await page.goto(VIEWER + 'nav?from=qr:m1en&to=B1-F1-R101');
  await page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  await page.evaluate(() => window.__walk([{ meters: 6, turnDeg: -90 }, { meters: 6, turnDeg: 90 }, { meters: 3 }], { seed: 9 }));
  await page.waitForTimeout(800);
  const alert = page.getByRole('alert');
  check('Auto: a turn that isn’t on the route suggests scanning a sticker', (await alert.count()) && /isn’t on the route.*Scan a sticker/.test(await alert.innerText()), await alert.count() ? await alert.innerText() : 'no alert');
  await page.screenshot({ path: 'screenshots/auto-2-wrong-turn.png' });
  // Manual correction clears it: Next moves the marker and the tracker follows.
  await page.getByRole('button', { name: 'Next (correct the position)' }).click();
  await page.waitForTimeout(1500);
  const corrected = await page.evaluate(() => ({ d: window.__auto.tracker.distance, alert: !!document.querySelector('[role="alert"]') }));
  check('Auto: Next corrects the position and clears the warning', !corrected.alert && corrected.d > 1, JSON.stringify(corrected));
  await context.close();
}

// 3. A floor change still waits for a tap (sticker g8te outside → Room 104 inside Main Block).
{
  const { context, page } = await phone();
  await page.goto(VIEWER + 'nav?from=qr:g8te&to=B1-F1-R104');
  await page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  const stop = await page.evaluate(() => window.__auto.tracker.track.stops[0]);
  await page.evaluate((m) => window.__walk([{ meters: m + 8 }], { seed: 12 }), stop);
  await page.waitForTimeout(1200);
  const held = await page.evaluate(() => window.__auto.tracker.distance);
  const tapShown = await page.getByTestId('floor-change-done').count();
  check('Auto: stops at the entrance until it is confirmed by a tap', Math.abs(held - stop) < 0.01 && tapShown === 1, `at ${held.toFixed(2)}, stop ${stop.toFixed(2)}`);
  await page.getByTestId('floor-change-done').click();
  await page.waitForTimeout(1600);
  await page.evaluate(() => window.__walk([{ meters: 4 }], { seed: 13 }));
  await page.waitForTimeout(1000);
  const after = await page.evaluate(() => window.__auto.tracker.distance);
  check('Auto: after the tap it carries on inside', after > stop + 3, `${after.toFixed(1)} m`);
  await context.close();
}

// 4. iPhone, "Don't allow": choosing Auto falls back to Steps and says why.
{
  const { context, page } = await phone({ mode: 'steps', denyMotion: true });
  await page.goto(VIEWER + 'nav?from=qr:m1en&to=B1-F1-R101');
  await page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  check('Steps mode: motion sensors are off', (await page.evaluate(() => window.__auto.status)) === 'off');
  await openModes(page);
  await page.getByRole('radio', { name: 'Auto' }).click();
  await page.waitForTimeout(500);
  const checked = String((await modeNow(page)) === 'Steps');
  const body = await page.locator('body').innerText();
  check('iPhone, motion refused: back to Steps with a message', checked === 'true' && body.includes('Motion sensors are off for this site'), body.slice(-200));
  await context.close();
}

// 5. iPhone with Auto remembered: nothing can start without a tap, so it asks.
{
  const { context, page } = await phone();
  await page.goto(VIEWER + 'nav?from=qr:m1en&to=B1-F1-R101');
  await page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  await page.waitForTimeout(3500);
  check('iPhone, Auto remembered: asks with an “Allow motion sensors” button', (await page.getByRole('button', { name: 'Allow motion sensors' }).count()) === 1);
  await context.close();
}

// 6. No motion sensors at all (a laptop): Auto falls back to Steps after a moment.
{
  const { context, page } = await phone({ noPermissionApi: true });
  await page.goto(VIEWER + 'nav?from=qr:m1en&to=B1-F1-R101');
  await page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  const said = await page.getByText(/no motion sensors/i).first().waitFor({ timeout: 6000 }).then(() => true, () => false);
  const checked = String((await modeNow(page)) === 'Steps');
  check('No motion sensors: falls back to Steps and says why', checked === 'true' && said, `steps ${checked}, message ${said}`);
  await context.close();
}

await browser.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  (${r.detail})`}`);
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
if (results.some((r) => !r.ok) || errors.length) process.exitCode = 1;
