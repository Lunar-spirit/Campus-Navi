// Facing-mode check with simulated phone sensors (needs the dev viewer on http://localhost:5180).
// 1. Scan sticker a3f9 (on the north corridor wall): map must show "facing the wall" = 0°.
// 2. Turn slowly right on the spot by 90°: map must turn with you to 90° (the corridor ahead).
// 3. Walk the route round two corners with a drifting, swaying gyro: map stays on the corridor direction.
// 4. No sensors → falls back to Route-up with a note. 5. iPhone permission denied → Route-up.
import { chromium } from 'playwright';
import { openMore } from './phone-ui.mjs';

const BASE = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = {};
const failures = [];
const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const expectNear = (name, actual, expected, tol) => {
  results[name] = { actual: +actual.toFixed(1), expected, ok: diff(actual, expected) <= tol };
  if (!results[name].ok) failures.push(name);
};

/** What More says about the map orientation. */
async function facingNote(page) {
  await openMore(page);
  return page.getByTestId('more-sheet').innerText();
}

async function open(init) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await page.addInitScript(init ?? (() => {}));
  await page.addInitScript(() => {
    localStorage.setItem('campus-nav:use-sample', '1'); // always test against the built-in sample map
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'facing', threeD: false }));
    localStorage.setItem('campus-nav:nav-mode', 'walk');
  });
  await page.goto(BASE + 'nav?from=B1-F2-R201&to=B1-F2-R214');
  await page.waitForFunction(() => window.__map && window.__map.isStyleLoaded());
  return page;
}

// --- 1-3: a phone with sensors ---
{
  const page = await open(() => {
    // Simulated phone: tilted 60° like when reading the screen; alpha is the gyro's own arbitrary zero.
    window.__phone = { alpha: 40, beta: 60, gamma: 0, walking: false, t0: performance.now() };
    setInterval(() => {
      const p = window.__phone;
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: ((p.alpha % 360) + 360) % 360, beta: p.beta, gamma: p.gamma }));
      const t = (performance.now() - p.t0) / 1000;
      const bounce = p.walking ? 2 * Math.sin(2 * Math.PI * 2 * t) : 0.03 * Math.sin(t);
      window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 0, y: 6, z: 7.7 + bounce } }));
    }, 16);
  });
  await page.waitForTimeout(800);
  // Scan the sticker (dev panel: choosing it as the start = scanning it).
  await page.locator('summary').click();
  await page.locator('select').first().selectOption('qr:a3f9');
  await page.locator('summary').click();
  await page.waitForTimeout(2500);
  expectNear('after scan: map faces the wall (0°)', await page.evaluate(() => window.__map.getBearing()), 0, 3);
  await page.screenshot({ path: 'screenshots/facing-after-scan.png' });

  // Turn slowly right on the spot by 90° over 3 s (turning clockwise = alpha goes down).
  await page.evaluate(async () => {
    const p = window.__phone;
    const start = p.alpha;
    for (let i = 1; i <= 180; i++) {
      p.alpha = start - (90 * i) / 180;
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  await page.waitForTimeout(2000);
  expectNear('turned right 90° on the spot: map turned with you', await page.evaluate(() => window.__map.getBearing()), 90, 3);
  await page.screenshot({ path: 'screenshots/facing-turned-right.png' });

  // Walk the route at 2× round two corners. The phone follows the corridor, plus gyro drift and step sway.
  const walk = await page.evaluate(async () => {
    const p = window.__phone;
    const alphaAtHeading0 = p.alpha + 90; // from the turn above: heading 90° ↔ current alpha
    const left = () => Number(document.querySelector('[data-testid="instruction"]').innerText.match(/(\d+) m to go/)?.[1] ?? 0);
    const total = left();
    const trueHeading = (d) => (d < 26 ? 90 : d < 37 ? 0 : 90); // east 26 m, north 11 m, east into 214
    document.querySelectorAll('button').forEach((b) => b.textContent === '2×' && b.click());
    p.walking = true;
    const fwd = document.querySelector('button[aria-label="Walk forward (hold)"]');
    fwd.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
    const t0 = performance.now();
    const samples = [];
    let shown = 90;
    let target = 90;
    while (!document.querySelector('[data-testid="instruction"]').innerText.includes('arrived') && performance.now() - t0 < 30000) {
      const t = (performance.now() - t0) / 1000;
      const d = total - left();
      target += Math.max(-6, Math.min(6, ((trueHeading(d) - target + 540) % 360) - 180)); // turning at corners takes a moment
      shown = target;
      const drift = 1.5 * t; // a poor gyro: 1.5°/s
      const sway = 6 * Math.sin(2 * Math.PI * 2 * t); // the phone sways with each step
      p.alpha = alphaAtHeading0 - (shown + drift + sway);
      samples.push({ d, t: performance.now(), bearing: window.__map.getBearing() });
      await new Promise((r) => setTimeout(r, 16));
    }
    fwd.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    p.walking = false;
    const mid = (from, to) => samples.filter((s) => s.d >= from && s.d <= to).map((s) => s.bearing);
    // Steadiness: biggest frame-to-frame map turn in the middle of the long straight.
    const straight = mid(8, 22);
    // Biggest map turn within any 100 ms on the straight (frame lengths vary in a headless browser).
    const seg = samples.filter((x) => x.d >= 8 && x.d <= 22);
    let maxStep = 0;
    for (let i = 0; i < seg.length; i++)
      for (let j = i + 1; j < seg.length && seg[j].t - seg[i].t <= 100; j++)
        maxStep = Math.max(maxStep, Math.abs(((seg[j].bearing - seg[i].bearing + 540) % 360) - 180));
    return {
      eastLeg: straight.reduce((a, b) => a + b, 0) / straight.length,
      northLeg: mid(30, 34).reduce((a, b) => a + b, 0) / Math.max(1, mid(30, 34).length),
      maxStepOnStraight: maxStep,
      final: window.__map.getBearing(),
      seconds: (performance.now() - t0) / 1000,
    };
  });
  await page.waitForTimeout(1500);
  expectNear('walking east leg: map ahead = corridor (90°)', walk.eastLeg, 90, 8);
  expectNear('after corner 1, north leg (0°)', walk.northLeg, 0, 10);
  expectNear('after corner 2, at the door (90°)', await page.evaluate(() => window.__map.getBearing()), 90, 10);
  // The phone sways ±6° twice a second; the map should move far less than that.
  results['steady while walking: biggest map turn in 100 ms on the straight (°)'] = { actual: +walk.maxStepOnStraight.toFixed(2), ok: walk.maxStepOnStraight < 2 };
  if (walk.maxStepOnStraight >= 2) failures.push('steady while walking');
  await page.screenshot({ path: 'screenshots/facing-arrived.png' });
  await page.close();
}

// --- 4: no sensors at all (desktop without requestPermission) → Route-up ---
{
  const page = await open(() => {
    delete DeviceOrientationEvent.requestPermission;
  });
  await page.waitForTimeout(3000);
  const note = await facingNote(page);
  results['no sensors: falls back to Route-up with a note'] = { note, ok: note.includes('Route-up') };
  if (!note.includes('Route-up')) failures.push('no-sensor fallback');
  const facingButton = await page.getByRole('radio', { name: /Facing/ }).count();
  results['no sensors: Facing button hidden'] = { ok: facingButton === 0 };
  if (facingButton !== 0) failures.push('facing button hidden');
  // Route from 201 starts heading north out of the door (0°) then east: Route-up looks ahead along it.
  const bearing = await page.evaluate(() => window.__map.getBearing());
  results['no sensors: map is route-up'] = { actual: +bearing.toFixed(1), ok: Math.abs(bearing) > 1 };
  await page.screenshot({ path: 'screenshots/facing-no-sensors.png' });
  await page.close();
}

// --- 5: iPhone-style permission, denied (no data arrives until allowed) ---
{
  const page = await open(() => {
    DeviceOrientationEvent.requestPermission = () => Promise.resolve('denied');
  });
  await page.waitForTimeout(2600);
  const chip = page.getByRole('button', { name: /turn with your phone/ });
  const chipShown = (await chip.count()) === 1;
  await page.screenshot({ path: 'screenshots/facing-permission.png' });
  if (chipShown) await chip.click();
  await page.waitForTimeout(500);
  const note = await facingNote(page);
  results['iPhone: permission chip shown, denial → Route-up'] = { chipShown, note, ok: chipShown && note.includes('Route-up') };
  if (!(chipShown && note.includes('Route-up'))) failures.push('permission flow');
  await page.close();
}

// --- 6: permission granted but the device still sends nothing → Route-up ---
{
  const page = await open(() => {
    DeviceOrientationEvent.requestPermission = () => Promise.resolve('granted');
  });
  await page.waitForTimeout(2600);
  await page.getByRole('button', { name: /turn with your phone/ }).click();
  await page.waitForTimeout(2600);
  const note = await facingNote(page);
  results['granted but no data → Route-up'] = { note, ok: note.includes('Route-up') };
  if (!note.includes('Route-up')) failures.push('granted-no-data');
  await page.close();
}

await browser.close();
console.log(JSON.stringify(results, null, 2));
if (failures.length) {
  console.log('FAILED: ' + failures.join(', '));
  process.exitCode = 1;
}
