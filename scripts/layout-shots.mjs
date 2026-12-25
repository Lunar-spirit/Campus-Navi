// Pictures of every viewer layout (npm run screenshots:layouts [filter…]) → docs/screenshots/layouts/ and its README:
// home, on the way and arrived in three looks (Campus default, Dark, Game) at phone size, the Kiosk at tablet and TV
// size, and each effect once. Builds the viewer, serves it on 5185 and gives it the sample campus. GPU=1 is faster.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { browserArgs, portOpen } from './servers.mjs';

const PORT = 5185;
const BASE = `http://127.0.0.1:${PORT}/`;
const OUT = process.env.OUT ?? 'docs/screenshots/layouts/';
const SAMPLES = resolve('packages/core/samples');
const filter = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'layout-shots-'));
const env = { ...process.env, VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_PUBLIC_URL: 'https://campus.example' };
const cwd = resolve('apps/viewer');
if (spawnSync('npx', ['vite', 'build', '--outDir', `"${dir}"`, '--emptyOutDir', '--logLevel', 'error'], { cwd, shell: true, stdio: 'inherit', env }).status) process.exit(1);
const server = spawn('npx', ['vite', 'preview', '--mode', 'http', '--outDir', `"${dir}"`, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd, shell: true, stdio: 'ignore', env });
for (let i = 0; i < 200 && !(await portOpen(PORT)); i++) await new Promise((r) => setTimeout(r, 150));

const EFFECTS = ['splash', 'hero', 'skeleton', 'morph', 'searchPreview', 'glass', 'turnArrow', 'progressRing', 'floorStack', 'xray', 'arrival', 'explore', 'sounds'];
const effects = (on) => Object.fromEntries(EFFECTS.map((id) => [id, on.includes(id)]));
const FULL = effects(EFFECTS.filter((e) => e !== 'sounds' && e !== 'splash'));
const LOOKS = { default: 'campus', dark: 'dark', game: 'game' };
const SIZES = { phone: [375, 812], tablet: [800, 1280], 'tablet-wide': [1280, 800], tv: [1920, 1080] };
const MONDAY = new Date('2026-06-15T10:20:00');

const browser = await chromium.launch({ args: browserArgs });
const failures = [];
/** One picture. `fx`: the effects switched on (default: all but splash and sounds). */
async function shoot(name, { layout, look = 'default', size = 'phone', path = '', fx = FULL, wait = 1800, act }) {
  const [width, height] = SIZES[size];
  const phone = size === 'phone';
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => failures.push(`${name}: ${e.message}`));
  await page.clock.install({ time: MONDAY });
  await page.route('**/maps/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop();
    const json = JSON.parse(readFileSync(join(SAMPLES, file === 'campus.json' ? 'sample-campus.json' : file === 'timetable.v1.json' ? 'sample-timetable.json' : file), 'utf8'));
    if (file === 'campus.json') {
      json.timetableFile = 'timetable.v1.json';
      json.closures = [];
      json.viewerThemes = { allowed: ['campus', LOOKS[look]], default: LOOKS[look] };
      json.viewerInterface = { layouts: ['classic', 'minimal', 'dashboard', 'immersive', 'kiosk'], defaultLayout: layout === 'kiosk' ? 'classic' : layout, effects: fx };
    }
    return route.fulfill({ json });
  });
  await page.addInitScript(() => {
    localStorage.setItem('campus-nav:nav-mode', 'steps');
    localStorage.setItem('campus-nav:camera', '{"mode":"heading"}');
    localStorage.setItem('campus-nav:section', 'cse-3a');
    localStorage.setItem('campus-nav:recents', '["B1-F2-R214","B2-F1-R102","B1-F1-R103"]');
  });
  try {
    await page.goto(BASE + (layout === 'kiosk' ? `kiosk/${path}` : path));
    await page.locator('.maplibregl-canvas').waitFor({ timeout: 20000 });
    await page.getByTestId('map-loading').waitFor({ state: 'detached', timeout: 20000 });
    await page.waitForTimeout(wait);
    await act?.(page);
  } catch (e) {
    failures.push(`${name}: ${e.message.split('\n')[0]}`);
  }
  await page.screenshot({ path: `${OUT}${name}.png` });
  await context.close();
}

const HERE = '?from=qr:a3f9';
const NAV = 'nav?from=qr:m1en&to=B1-F2-R214'; // two floors
const next = (page) => page.getByRole('button', { name: /^Next( step)?$/ });
const forward = async (page, until, max = 20) => {
  for (let i = 0; i < max && !(await until(page)); i++) {
    const stairs = page.getByTestId('floor-change-done');
    await ((await stairs.count()) ? stairs : next(page)).tap();
    await page.waitForTimeout(700);
  }
};
const arrive = async (page) => {
  await forward(page, (p) => p.getByText('You have arrived').last().isVisible());
  await page.waitForTimeout(1600);
};
const jobs = [];
for (const layout of ['classic', 'minimal', 'dashboard', 'immersive'])
  for (const look of Object.keys(LOOKS)) {
    jobs.push([`${layout}-home-${look}`, { layout, look }]);
    jobs.push([`${layout}-way-${look}`, { layout, look, path: NAV, act: (p) => forward(p, async () => false, 1) }]);
    jobs.push([`${layout}-arrived-${look}`, { layout, look, path: 'nav?from=qr:a3f9&to=B1-F2-R214', act: arrive }]);
  }
for (const look of Object.keys(LOOKS)) {
  jobs.push([`kiosk-home-tablet-${look}`, { layout: 'kiosk', look, size: 'tablet', path: HERE }]);
  jobs.push([`kiosk-route-tablet-${look}`, { layout: 'kiosk', look, size: 'tablet', path: NAV, wait: 3000 }]);
  jobs.push([`kiosk-home-tv-${look}`, { layout: 'kiosk', look, size: 'tv', path: HERE }]);
  jobs.push([`kiosk-route-tv-${look}`, { layout: 'kiosk', look, size: 'tv', path: NAV, wait: 3000 }]);
  jobs.push([`kiosk-idle-tv-${look}`, { layout: 'kiosk', look, size: 'tv', path: HERE, act: idle }]);
}
jobs.push(['kiosk-home-tablet-wide-default', { layout: 'kiosk', size: 'tablet-wide', path: HERE }]);
jobs.push(['kiosk-idle-tablet-default', { layout: 'kiosk', size: 'tablet', path: HERE, act: idle }]);
async function idle(page) {
  await page.clock.runFor(61_000);
  await page.getByTestId('kiosk-attract').waitFor();
  await page.waitForTimeout(1500);
}
jobs.push(['effect-splash', { layout: 'classic', fx: effects(['splash']), wait: 0, act: async (p) => p.waitForTimeout(100) }]);
jobs.push(['effect-search-preview', { layout: 'classic', act: async (p) => {
  await p.getByRole('searchbox').tap();
  await p.getByRole('searchbox').fill('lab');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Tab');
  await p.waitForTimeout(1800);
} }]);
jobs.push(['effect-floor-stack', { layout: 'classic', path: NAV, act: async (p) => {
  await forward(p, () => p.getByTestId('floor-stack').isVisible());
  await p.waitForTimeout(400);
} }]);
jobs.push(['effect-xray', { layout: 'classic', path: NAV, act: async (p) => {
  await p.getByTestId('more-button').tap();
  await p.getByTestId('more-xray').tap();
  await p.waitForTimeout(2200);
} }]);
jobs.push(['effect-explore', { layout: 'classic', path: 'tours' }]);

const wanted = jobs.filter(([n]) => !filter.length || filter.some((f) => n.includes(f)));
const LANES = 4;
await Promise.all(
  Array.from({ length: LANES }, async (_, k) => {
    for (let i = k; i < wanted.length; i += LANES) await shoot(...wanted[i]);
  }),
);
await browser.close();
if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
else server.kill();
rmSync(dir, { recursive: true, force: true });

if (!process.env.OUT) {
  const cell = (n) => `<img src="${n}.png" width="200" alt="${n.replaceAll('-', ' ')}">`;
  const table = (heads, rows) => [`| ${heads.join(' | ')} |`, `|${heads.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
  const looks = Object.keys(LOOKS);
  const md = ['# Viewer layouts and effects', '', 'Made with `npm run screenshots:layouts` (sample campus, all effects except splash and sounds).'];
  for (const layout of ['classic', 'minimal', 'dashboard', 'immersive']) md.push('', `## ${layout[0].toUpperCase()}${layout.slice(1)}`, '', table(['', 'Campus default', 'Dark', 'Game'], ['home', 'way', 'arrived'].map((s) => [{ home: 'Home', way: 'On the way', arrived: 'Arrived' }[s], ...looks.map((l) => cell(`${layout}-${s}-${l}`))])));
  md.push('', '## Kiosk', '', table(['', 'Campus default', 'Dark', 'Game'], [['Tablet: home', 'home-tablet'], ['Tablet: route', 'route-tablet'], ['TV: home', 'home-tv'], ['TV: route', 'route-tv'], ['TV: idle', 'idle-tv']].map(([t, s]) => [t, ...looks.map((l) => cell(`kiosk-${s}-${l}`))])));
  md.push('', cell('kiosk-home-tablet-wide-default'), cell('kiosk-idle-tablet-default'), '', '## Effects', '', jobs.map(([n]) => n).filter((n) => n.startsWith('effect-')).map(cell).join(' '), '');
  writeFileSync(`${OUT}README.md`, md.join('\n'));
}
for (const f of failures) console.log(`FAIL  ${f}`);
console.log(`${wanted.length} pictures in ${OUT}`);
process.exit(failures.length ? 1 : 0);
