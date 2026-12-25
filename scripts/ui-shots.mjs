// Phone-size pictures of every viewer screen (npm run screenshots:ui [after | before | folder name]), for
// docs/ui-audit.md → docs/screenshots/<folder>/. Builds the viewer into a temporary folder (so nothing
// from development shows) with the sample campus and serves it on 5206. LAYOUT=minimal photographs that layout.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { browserArgs, portOpen } from './servers.mjs';

const PORT = 5206;
const BASE = `http://127.0.0.1:${PORT}/`;
const LAYOUT = process.env.LAYOUT;
const OUT = `docs/screenshots/${process.argv[2] ?? 'after'}/`;
mkdirSync(OUT, { recursive: true });
const MOCK = readFileSync('scripts/xr-mock.js', 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ui-shots-'));
const env = { ...process.env, VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' };
const cwd = resolve('apps/viewer');
const built = spawnSync('npx', ['vite', 'build', '--outDir', `"${dir}"`, '--emptyOutDir', '--logLevel', 'error'], { cwd, shell: true, stdio: 'inherit', env });
if (built.status) process.exit(1);
const server = spawn('npx', ['vite', 'preview', '--mode', 'http', '--outDir', `"${dir}"`, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd, shell: true, stdio: 'ignore', env });
for (let i = 0; i < 100 && !(await portOpen(PORT)); i++) await new Promise((r) => setTimeout(r, 100));

const browser = await chromium.launch({ args: [...browserArgs, '--use-fake-ui-for-media-stream'] });
const failures = [];
async function shoot(name, { path = '', mode = 'steps', xr = false, act } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(
    ({ mode, xr, LAYOUT }) => {
      localStorage.setItem('campus-nav:use-sample', '1');
      localStorage.setItem('campus-nav:nav-mode', mode);
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: mode === 'camera' ? 'facing' : 'heading', threeD: false }));
      if (LAYOUT) localStorage.setItem('campus-nav:display', JSON.stringify({ layouts: { 'demo-campus': LAYOUT } }));
      window.__xrMockEnabled = xr;
      window.__xrMockSupported = true;
      // A phone held up, and a corridor for its camera.
      setInterval(() => {
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 40, beta: 65, gamma: 0 }));
        window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 0, y: 6, z: 7.7 } }));
      }, 50);
      const canvas = Object.assign(document.createElement('canvas'), { width: 720, height: 1280 });
      const ctx = canvas.getContext('2d');
      setInterval(() => {
        const g = ctx.createLinearGradient(0, 0, 0, 1280);
        [[0, '#b9b4aa'], [0.55, '#d8d3c8'], [1, '#8e8a83']].forEach((s) => g.addColorStop(...s));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 720, 1280);
      }, 100);
      if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(15);
    },
    { mode, xr, LAYOUT },
  );
  if (xr) await page.addInitScript(MOCK);
  try {
    await page.goto(BASE + path);
    await page.locator('.maplibregl-canvas').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1300);
    await act?.(page);
    await page.waitForTimeout(700);
  } catch (e) {
    failures.push(`${name}: ${e.message.split('\n')[0]}`);
  }
  await page.screenshot({ path: `${OUT}${name}.png` });
  await context.close();
}
const next = async (page, until, max = 20) => {
  for (let i = 0; i < max && !(await until.isVisible()); i++) {
    await (await page.getByTestId('floor-change-done').isVisible() ? page.getByTestId('floor-change-done') : page.getByRole('button', { name: 'Next', exact: true })).tap();
    await page.waitForTimeout(350);
  }
};
const more = async (page) => {
  if (await page.getByTestId('more-button').count()) await page.getByTestId('more-button').tap();
};
const NAV = 'nav?from=qr:m1en&to=B1-F2-R214'; // two floors
const jobs = [
  ['01-home', {}],
  ['02-search', { act: async (p) => (await p.getByRole('searchbox').tap(), await p.getByRole('searchbox').pressSequentially('lab')) }],
  ['03-scanned-sticker', { path: 'q/k7m2' }],
  ['04-pick-start', { path: 'to/B1-F2-R214' }],
  ['05-nav-start', { path: NAV }],
  ['06-nav-middle', { path: NAV, act: async (p) => next(p, p.locator('nothing'), 1) }],
  ['07-floor-change', { path: NAV, act: async (p) => next(p, p.getByTestId('floor-change-done')) }],
  ['08-nav-arrival', { path: NAV, act: async (p) => next(p, p.getByText('You have arrived').last()) }],
  ['09-nav-walk', { path: NAV, mode: 'walk' }],
  ['10-nav-auto', { path: NAV, mode: 'auto' }],
  ['11-camera-mode-start', { path: 'nav?from=qr:a3f9&to=B1-F2-R214', mode: 'camera', act: async (p) => p.getByTestId('camera-show-map').tap() }],
  ['12-camera-guide', { path: 'nav?from=qr:a3f9&to=B1-F2-R214', mode: 'camera' }],
  ['13-ar-start', { path: 'nav?from=qr:a3f9&to=B1-F2-R214', mode: 'ar', xr: true }],
  ['14-scanner', { act: async (p) => (LAYOUT === 'minimal' ? (await more(p), await p.getByTestId('more-scan').tap()) : p.getByRole('button', { name: /^Scan a sticker/ }).first().tap()) }],
  ['15-settings', { act: async (p) => {
    await more(p);
    await p.getByRole('button', { name: /Display (&|and) accessibility/ }).first().tap();
  } }],
  ['16-more', { path: NAV, act: more }],
  ['17-unknown-sticker', { path: 'q/zzzz' }],
].filter(([n]) => !process.env.ONLY || process.env.ONLY.split(',').some((o) => n.includes(o)));
const lanes = [0, 1, 2].map(async (k) => {
  for (let i = k; i < jobs.length; i += 3) await shoot(...jobs[i]);
});
await Promise.all(lanes);
await browser.close();
if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
else server.kill();
rmSync(dir, { recursive: true, force: true });
for (const f of failures) console.log(`FAIL  ${f}`);
console.log(`${jobs.length} pictures in ${OUT}`);
process.exit(failures.length ? 1 : 0);
