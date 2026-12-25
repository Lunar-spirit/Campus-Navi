// Frame times of the built viewer on a phone-size screen with the CPU slowed down 4 times (about a mid-range
// Android phone), on the graphics card (npm run check:speed): turning campus, walking, floor stack, arrival; with all
// effects and with the minimal ones. Own viewer on 5212. Run it alone: other work on the computer changes the numbers.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checklist, portOpen } from './servers.mjs';

const PORT = 5212;
const BASE = `http://127.0.0.1:${PORT}/`;
const SLOWER = 4;
const MIN_FPS = 40; // the map engine alone draws about 45 a second here while the camera glides
const EFFECTS_SHARE = 0.85; // of the frames a second without the effects
const { check, finish } = checklist();
const dir = mkdtempSync(join(tmpdir(), 'speed-check-'));
const env = { ...process.env, VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' };
const cwd = resolve('apps/viewer');
if (spawnSync('npx', ['vite', 'build', '--outDir', `"${dir}"`, '--emptyOutDir', '--logLevel', 'error'], { cwd, shell: true, stdio: 'inherit', env }).status) process.exit(1);
const server = spawn('npx', ['vite', 'preview', '--mode', 'http', '--outDir', `"${dir}"`, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd, shell: true, stdio: 'ignore', env });
for (let i = 0; i < 200 && !(await portOpen(PORT)); i++) await new Promise((r) => setTimeout(r, 150));

const measure = (page, ms) =>
  page.evaluate(
    (ms) =>
      new Promise((done) => {
        const t = [];
        const start = performance.now();
        const tick = (now) => {
          t.push(now);
          if (now - start < ms) return requestAnimationFrame(tick);
          const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
          done({ fps: Math.round((1000 * d.length) / (t.at(-1) - t[0])), p95: Math.round(d[Math.floor(d.length * 0.95)]), max: Math.round(d.at(-1)) });
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );

const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const plain = {};
try {
  for (const all of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await context.addInitScript(() => localStorage.setItem('campus-nav:nav-mode', 'steps'));
    const page = await context.newPage();
    await page.route('**/maps/**', (route) => {
      const file = new URL(route.request().url()).pathname.split('/').pop();
      const json = JSON.parse(readFileSync(resolve('packages/core/samples', file === 'campus.json' ? 'sample-campus.json' : file), 'utf8'));
      if (file === 'campus.json') for (const id of Object.keys(json.viewerInterface.effects)) json.viewerInterface.effects[id] = id === 'skeleton' || (all && id !== 'splash');
      return route.fulfill({ json });
    });
    const cdp = await context.newCDPSession(page);
    const slow = (on) => cdp.send('Emulation.setCPUThrottlingRate', { rate: on ? SLOWER : 1 });
    const go = async (path) => {
      await slow(false);
      await page.goto(BASE + path);
      await page.locator('.maplibregl-canvas').waitFor();
      await page.waitForTimeout(2500);
      await slow(true);
    };
    const out = {};
    await go('');
    out.home = await measure(page, 2500);
    await go('nav?from=qr:m1en&to=B1-F2-R214');
    const next = page.getByRole('button', { name: 'Next', exact: true });
    await next.tap();
    out.walking = await measure(page, 2000);
    for (let i = 0; i < 6; i++) {
      await next.tap();
      const wait = (await page.getByTestId('floor-chip').innerText()).includes('Floor 2');
      if (wait) break;
      await page.waitForTimeout(700);
      if ((await page.getByTestId('floor-chip').innerText()).includes('Floor 2')) break;
    }
    out['floor change'] = await measure(page, 1800);
    for (let i = 0; i < 8 && !(await page.getByText('You have arrived').last().isVisible()); i++) {
      await next.tap({ timeout: 2000 }).catch(() => undefined);
      await page.waitForTimeout(500);
    }
    out.arrival = await measure(page, 2000);
    if (all) for (const [what, o] of Object.entries(out)) check(`${what}: the effects cost hardly any frames`, o.fps >= plain[what] * EFFECTS_SHARE, `${plain[what]} → ${o.fps}`);
    else for (const [what, o] of Object.entries(out)) plain[what] = o.fps;
    for (const [what, o] of Object.entries(out)) check(`${all ? 'all effects' : 'minimal effects'}, ${what}: at least ${MIN_FPS} frames a second`, o.fps >= MIN_FPS, `${o.fps} a second, 95% within ${o.p95} ms, longest ${o.max} ms`);
    await context.close();
  }
} finally {
  await browser.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else server.kill();
  rmSync(dir, { recursive: true, force: true });
}
finish('The effects leave the frame rate about where it was.');
