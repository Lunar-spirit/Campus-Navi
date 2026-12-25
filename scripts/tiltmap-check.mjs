// Tilt-down mini map check (own viewer on 5184, sample campus). Pretend phones prove:
// no corner map any more but a "next turn" pill and an edge arrow; pointing down for 300 ms unfolds the map from the
// floor in about 400 ms while the path leaves, raising plays it back, and shaking around the limits never flickers;
// the camera and step counting go on under the map, which turns and moves with you; one light vibration; reduced
// motion only fades; the setting turns it off; the Map button; on an AR phone (xr-mock.js) the same from the AR
// camera's pose with the session running, never while lining up. Screenshots: screenshots/tiltmap-check-*.png.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { browserArgs, checklist, serve, stopServers } from './servers.mjs';
import { pretendPhone } from './tilt-phone.mjs';

const PORT = 5184;
const VIEWER = `http://127.0.0.1:${PORT}/`;
const OUT = fileURLToPath(new URL('../screenshots/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const MOCK = readFileSync(fileURLToPath(new URL('./xr-mock.js', import.meta.url)), 'utf8');
const { check, finish } = checklist();
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

await serve('viewer', PORT, { VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' });
const browser = await chromium.launch({ args: browserArgs });

async function phone({ display = {}, reducedMotion = 'no-preference', xr = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(pretendPhone, { display });
  if (xr) {
    await page.addInitScript(() => {
      window.__xrMockEnabled = true;
      localStorage.setItem('campus-nav:nav-mode', 'ar');
    });
    await page.addInitScript(MOCK);
  }
  // Every frame: how far the map has unfolded, and how much of the path is left.
  await page.addInitScript(() => {
    window.__log = [];
    const loop = (now) => {
      requestAnimationFrame(loop);
      const m = document.querySelector('[data-testid="tilt-map"]');
      if (!m) return;
      const holder = m.closest('[data-testid="camera-guide"], [data-testid="ar-view"]');
      const card = m.querySelector('[data-testid="tilt-map-card"]');
      window.__log.push({ now, t: Number(m.dataset.t ?? 0), path: Number(holder.style.getPropertyValue('--path') || 1), transform: card.style.transform });
    };
    requestAnimationFrame(loop);
  });
  return { context, page };
}
const t = (page) => page.locator('[data-testid="tilt-map"]').getAttribute('data-t').then((v) => Number(v ?? 0));
const openGuide = async (page) => {
  await page.goto(`${VIEWER}nav?from=qr:a3f9&to=B1-F2-R214`);
  await page.waitForSelector('[data-testid="camera-guide"][data-status="on"]', { timeout: 40000 });
  await sleep(1200);
  await page.evaluate(() => window.__auto.tracker.correct(12));
  await sleep(1200);
};
const tilt = (page, beta) => page.evaluate((b) => { window.__log.length = 0; window.__tiltedAt = performance.now(); window.__phone.beta = b; }, beta);
// Fully up (1) or away (0), and the frame log has seen it.
const until = (page, want) =>
  page.waitForFunction((w) => Number(document.querySelector('[data-testid="tilt-map"]')?.dataset.t ?? 0) === w && window.__log[window.__log.length - 1]?.t === w, want, { timeout: 8000 });
const only = process.argv[2]; // e.g. "AR": just that part
const section = async (name, body) => {
  if (!only || name === only) await body().catch((e) => check(`${name}: ran to the end`, false, e.message.split("\n").slice(0, 3).join(" ")));
};

const guide = () => section('Camera guide', async () => {
  const { context, page } = await phone();
  await openGuide(page);
  check('the corner map is gone', (await page.locator('[data-testid="camera-minimap"]').count()) === 0);
  check('the pill says the next turn', /^Turn (left|right) in \d+ m$/.test((await page.innerText('[data-testid="turn-pill"]')).trim()), await page.innerText('[data-testid="turn-pill"]'));
  check('phone up: no mini map', (await t(page)) === 0);

  await tilt(page, 15);
  await until(page, 1);
  const up = await page.evaluate(() => ({ from: window.__tiltedAt, log: window.__log }));
  const first = up.log.find((l) => l.t > 0);
  const full = up.log.find((l) => l.t === 1);
  const waited = first.now - up.from;
  const took = full.now - first.now;
  check('it waits 300 ms before it comes up', waited >= 280 && waited < 700, `${Math.round(waited)} ms`);
  check('it unfolds in about 400 ms', took > 250 && took < 900, `${Math.round(took)} ms`);
  const tiltOf = (l) => Number(/rotateX\(([\d.]+)deg/.exec(l.transform)?.[1] ?? 0);
  check('it starts lying flat and ends face-on', tiltOf(first) > 25 && tiltOf(full) === 0, `${tiltOf(first)}° → ${tiltOf(full)}°`);
  check('the path leaves at the same time', full.path === 0 && up.log.every((l, i, a) => !i || l.path <= a[i - 1].path + 1e-9));
  check('one light vibration', (await page.evaluate(() => window.__buzz.filter((b) => b === 15).length)) === 1);
  const width = await page.locator('[data-testid="tilt-map-card"]').evaluate((e) => e.getBoundingClientRect().width / innerWidth);
  check('a big round card (about 75% of the width)', width > 0.7 && width < 0.82, width.toFixed(2));
  check('the camera goes on underneath', (await page.evaluate(() => window.__cam.live)) === 1);

  // Turn and walk while it shows.
  const h0 = await page.evaluate(() => window.__tiltMap.headingDeg);
  await page.evaluate(() => (window.__phone.alpha -= 60));
  await sleep(1800);
  const h1 = await page.evaluate(() => window.__tiltMap.headingDeg);
  check('turning the phone turns the map', Math.abs(diff(h1, h0) - 60) < 8, `${h0.toFixed(0)}° → ${h1.toFixed(0)}°`);
  await page.evaluate(() => (window.__phone.alpha += 60));
  await sleep(1200);
  const d0 = await page.evaluate(() => window.__tiltMap.distance);
  await page.evaluate(() => (window.__phone.walking = true));
  await sleep(5000);
  await page.evaluate(() => (window.__phone.walking = false));
  const d1 = await page.evaluate(() => window.__tiltMap.distance);
  check('steps keep counting while the map shows', d1 > d0 + 2, `${d0.toFixed(1)} → ${d1.toFixed(1)} m`);
  await page.screenshot({ path: `${OUT}tiltmap-check-walked.png` });

  // Between the two angles, shaking: stays. Then up: back to the path.
  await page.evaluate(() => {
    window.__log.length = 0;
    window.__shake = setInterval(() => (window.__phone.beta = 32 + 11 * Math.sin(performance.now() / 70)), 16); // 47–69° down
  });
  await sleep(2000);
  await page.evaluate(() => clearInterval(window.__shake));
  check('shaking between the two angles: no flicker', await page.evaluate(() => window.__log.length > 5 && window.__log.every((l) => l.t === 1)));
  await tilt(page, 65);
  await until(page, 0);
  const down = await page.evaluate(() => window.__log);
  check('raising the phone plays it back and the path returns', down[down.length - 1].path > 0.99 && /* data-t is rounded: "0.000" can come a frame early */ down.every((l, i, a) => !i || l.t <= a[i - 1].t));
  await page.evaluate(() => {
    window.__log.length = 0;
    window.__shake = setInterval(() => (window.__phone.beta = 38 + 11 * Math.sin(performance.now() / 70)), 16); // 41–63° down, never 300 ms
  });
  await sleep(1500);
  await page.evaluate(() => (clearInterval(window.__shake), (window.__phone.beta = 65)));
  check('walking sway up to 63° does not bring it up', await page.evaluate(() => window.__log.every((l) => l.t === 0)));

  // Turn away from the path: the arrow at the edge.
  await page.evaluate(() => (window.__phone.alpha += 90));
  await sleep(900);
  const edge = page.locator('[data-testid="edge-arrow"]');
  check('path out of view: an arrow at that edge', (await edge.count()) === 1 && (await edge.getAttribute('data-side')) === 'right');
  await page.screenshot({ path: `${OUT}tiltmap-check-edge.png` });
  await context.close();
});

const options = () => section('Options', async () => {
  const calm = await phone({ reducedMotion: 'reduce', display: { tiltVibrate: false } });
  const off = await phone({ display: { tiltMap: false } });
  await Promise.all([openGuide(calm.page), openGuide(off.page)]);
  await Promise.all([tilt(calm.page, 15), tilt(off.page, 15)]);
  await until(calm.page, 1);
  const log = await calm.page.evaluate(() => window.__log);
  check('reduced motion: only a fade', log.every((l) => l.t === 0 || l.transform === 'none'));
  check('vibration switched off: none', (await calm.page.evaluate(() => window.__buzz.length)) === 0);
  await sleep(700);
  check('mini map switched off: pointing down does nothing', (await t(off.page)) === 0);
  await off.page.click('[data-testid="camera-show-map"]');
  await sleep(500);
  check('the Map button still shows the full map', (await off.page.locator('[data-testid="camera-guide"]').count()) === 0);
  await calm.context.close();
  await off.context.close();
});

const ar = () => section('AR', async () => {
  const { context, page } = await phone({ xr: true });
  await page.goto(`${VIEWER}nav?from=qr:a3f9&to=B1-F2-R214`);
  await page.waitForSelector('[data-testid="ar-start"]', { timeout: 40000 });
  await page.click('[data-testid="ar-start"]');
  const phase = (want) => page.waitForSelector(`[data-testid="ar-view"][data-phase="${want}"]`, { timeout: 20000 });
  await phase('tap-floor');
  await page.evaluate(() => {
    Object.assign(window.__xrMock.pose, { x: 0, y: 1.4, z: 0, bearing: 0, pitchDeg: -75 });
    window.__xrMock.hit = { x: 0, y: 0, z: -1 };
  });
  await sleep(900);
  check('AR: no mini map while lining up at the sticker', (await t(page)) === 0);
  await page.click('[data-testid="ar-primary"]');
  await phase('face');
  await page.evaluate(() => (window.__xrMock.pose.pitchDeg = -10));
  await page.click('[data-testid="ar-primary"]');
  await phase('nav');
  await sleep(900);
  const walk = (from, to) =>
    page.evaluate(async ([from, to]) => {
      const a = window.__ar;
      for (let d = from; d <= to; d += 0.2) {
        const p = a.pointAtDistance(a.live.follower.track, d);
        const q = a.mapToXr(a.live.alignment, p);
        Object.assign(window.__xrMock.pose, { x: q.x, z: q.z, bearing: a.mapBearingToXr(a.live.alignment, p.headingDeg) });
        await new Promise((r) => setTimeout(r, 40));
      }
    }, [from, to]);
  await walk(0, 8);
  await sleep(500);
  check('AR: the pill instead of the big card', (await page.locator('[data-testid="turn-pill"]').count()) === 1);
  const arrowsUp = await page.evaluate(() => window.__ar.runner.debugState().arrows.length);
  await page.screenshot({ path: `${OUT}tiltmap-check-ar-path.png` });
  await page.evaluate(() => (window.__xrMock.pose.pitchDeg = -72));
  await until(page, 1);
  await sleep(1200);
  check('AR: pointing at the floor brings the map up', arrowsUp > 2 && (await page.evaluate(() => window.__ar.runner.path3d.visible)) === false, `${arrowsUp} arrows before`);
  await walk(8, 11);
  await sleep(500);
  const m = await page.evaluate(() => ({ d: window.__tiltMap.distance, h: window.__tiltMap.headingDeg, want: window.__ar.pointAtDistance(window.__ar.live.follower.track, 11).headingDeg }));
  check('AR: it follows as you walk, facing your way', Math.abs(m.d - 11) < 0.7 && diff(m.h, m.want) < 6, JSON.stringify(m));
  check('AR: the session keeps running', await page.evaluate(() => !!window.__xrMock.session));
  await page.screenshot({ path: `${OUT}tiltmap-check-ar-map.png` });
  // Tracking lost while it shows (a plain floor): the Camera guide takes over with the map still up.
  await page.evaluate(() => {
    window.__phone.beta = 15;
    window.__xrMock.lost = true;
  });
  await page.waitForSelector('[data-testid="camera-guide"]', { timeout: 8000 });
  await sleep(150);
  check('AR lost with the map up: the map stays up', (await page.locator('[data-testid="camera-guide"] [data-testid="tilt-map"]').getAttribute('data-t')) === '1.000');
  await page.evaluate(() => (window.__xrMock.lost = false));
  await page.waitForSelector('[data-testid="camera-guide"]', { state: 'detached', timeout: 8000 });
  await page.evaluate(() => (window.__xrMock.pose.pitchDeg = -10));
  await until(page, 0);
  await sleep(300);
  check('AR: raising the phone brings the arrows back', await page.evaluate(() => window.__ar.runner.path3d.visible && window.__ar.runner.path3d.position.y === 0));
  await context.close();
});

await guide(); // it measures times: nothing else may compete for the machine
await Promise.all([options(), ar()]);
await browser.close();
stopServers();
if (errors.length) check('no page errors', false, errors.slice(0, 3).join(' | '));
finish('Tilt-down mini map check passed');
