// Offline check (PLAN step 5): builds the viewer, publishes the two-building sample as real map
// files, visits once, then turns the network OFF ("airplane mode") and walks a route from Main Block
// Floor 1 to Science Block Floor 2. Also: the Offline-ready badge, a sticker link opening fast on a
// very slow connection, and "New map available" after a new map is published.
// Usage: node scripts/offline-check.mjs [--no-build]   (serves the build itself on port 5181)
import { spawn, execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const PORT = 5181;
const BASE = `http://127.0.0.1:${PORT}/`;
const DIST = 'apps/viewer/dist';
const SAMPLES = 'packages/core/samples';
let failed = false;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'âœ“' : 'âœ—'} ${what}${detail ? ` â€” ${detail}` : ''}`);
  if (!ok) failed = true;
};

if (!process.argv.includes('--no-build')) execSync('npm run build -w @campus-nav/viewer', { stdio: 'inherit' });

// Publish the sample campus into the build, the way the Studio does (versioned floor files).
function publish(version) {
  const maps = join(DIST, 'maps');
  rmSync(maps, { recursive: true, force: true });
  mkdirSync(maps, { recursive: true });
  const campus = JSON.parse(readFileSync(join(SAMPLES, 'sample-campus.json'), 'utf8'));
  campus.mapVersion = version;
  const rename = (file) => file.replace(/\.json$/, `.v${version}.json`);
  for (const b of campus.buildings) for (const f of b.floors) {
    cpSync(join(SAMPLES, f.file), join(maps, rename(f.file)));
    f.file = rename(f.file);
  }
  cpSync(join(SAMPLES, campus.outdoor.file), join(maps, rename(campus.outdoor.file)));
  campus.outdoor.file = rename(campus.outdoor.file);
  writeFileSync(join(maps, 'campus.json'), JSON.stringify(campus, null, 2));
}
publish(1);

const server = spawn('npx', ['vite', 'preview', '--mode', 'http', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: 'apps/viewer', shell: true, stdio: 'pipe' });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('vite preview did not start')), 20000);
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), resolve()));
});

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: 'allow' });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('campus-nav:nav-mode', 'steps'));

  // 1. One visit (online): the service worker saves the app, the map store saves the map.
  await page.goto(BASE);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the service worker
  await page.getByTestId('offline-ready').waitFor({ timeout: 15000 });
  check(true, 'Offline-ready badge after one visit');
  const cached = await page.evaluate(async () => (await (await caches.open('campus-nav-maps')).keys()).map((r) => new URL(r.url).pathname));
  check(cached.length === 6, 'map files saved for offline use', cached.join(', '));

  // 2. Airplane mode: open the route link and walk it with Steps / the floor-change buttons.
  await context.setOffline(true);
  await page.goto(BASE + 'nav?from=qr:m1en&to=B2-F2-R201');
  await page.locator('[aria-live=polite]').waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.maplibregl-canvas'));
  const walked = [];
  for (let i = 0; i < 20; i++) {
    const text = (await page.locator('[aria-live=polite]').innerText()).split('\n')[0];
    const floor = await page.getByTestId('shown-floor').innerText();
    walked.push(`${text} [${floor}]`);
    const done = page.getByTestId('floor-change-done');
    if (await done.count()) await done.click();
    else {
      const next = page.getByRole('button', { name: 'Next', exact: true });
      if (await next.isDisabled()) break;
      await next.click();
    }
    await page.waitForTimeout(1400);
  }
  console.log('  ' + walked.join('\n  '));
  const changes = walked.filter((w) => /^(Go outside|Go in through|Take the (stairs|elevator))/.test(w));
  check(changes.length === 3, 'route out of Main Block, across, into Science Block and up, offline', `${changes.length} floor changes`);
  const final = await page.locator('[aria-live=polite]').innerText();
  const finalFloor = await page.getByRole('button', { name: 'Floor 2', exact: true }).getAttribute('aria-pressed');
  check(/You have arrived/.test(final) && /Robotics Lab/.test(final) && /Science Block/.test(walked[walked.length - 1]) && finalFloor === 'true', 'arrives at Robotics Lab on Science Block Floor 2 in airplane mode');
  const shot = 'screenshots/offline-route-arrived.png';
  await page.screenshot({ path: shot });
  console.log(`  screenshot: ${shot}`);

  // 3. A sticker link still opens offline, fast.
  const t0 = Date.now();
  await page.goto(BASE + 'q/g8te');
  await page.getByText('You are here').waitFor({ timeout: 10000 });
  const offlineMs = Date.now() - t0;
  check(offlineMs < 3000, 'sticker link opens offline', `${offlineMs} ms`);
  await page.screenshot({ path: 'screenshots/offline-sticker-home.png' });
  await context.setOffline(false);

  // 4. Weak signal (2 s latency, 50 kB/s): the saved copy opens without waiting for the network.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 2000, downloadThroughput: 50 * 1024, uploadThroughput: 20 * 1024 });
  const t1 = Date.now();
  await page.goto(BASE + 'q/m1en');
  await page.getByText('You are here').waitFor({ timeout: 20000 });
  const slowMs = Date.now() - t1;
  check(slowMs < 2500, 'sticker link fast on a very slow connection (saved copy first)', `${slowMs} ms`);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  // 5. A new map is published: downloaded in the background, then offered.
  publish(2);
  await page.goto(BASE);
  await page.getByTestId('new-map-banner').waitFor({ timeout: 15000 });
  check(true, '"New map available" after publishing version 2');
  await page.getByRole('button', { name: 'Update' }).click();
  await page.waitForLoadState('load');
  const version = await page.evaluate(async () => {
    const res = await (await caches.open('campus-nav-maps')).match(new URL('/maps/campus.json', location.href).href);
    return (await res.json()).mapVersion;
  });
  check(version === 2, 'the update is the saved map now', `mapVersion ${version}`);
  const left = await page.evaluate(async () => (await (await caches.open('campus-nav-maps')).keys()).map((r) => new URL(r.url).pathname));
  check(left.every((p) => !p.includes('.v1.')), 'old map files removed from the phone', left.join(', '));
  await page.waitForTimeout(500);
  check((await page.getByTestId('new-map-banner').count()) === 0, 'banner gone after updating');
} finally {
  await browser.close();
  rmSync(join(DIST, 'maps'), { recursive: true, force: true });
  if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: 'ignore' });
  else server.kill();
}
console.log(failed ? '\nOFFLINE CHECK FAILED' : '\nOffline check passed.');
process.exit(failed ? 1 : 0);
