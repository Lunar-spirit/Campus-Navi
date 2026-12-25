// Offline check (PLAN step 5): builds the viewer, publishes the two-building sample as real map
// files, visits once, then turns the network OFF ("airplane mode") and walks a route from Main Block
// Floor 1 to Science Block Floor 2. Also: the Offline-ready badge, a sticker link opening fast on a
// very slow connection, a new publish shown on the next visit (network first), "New map available" when
// it arrives late, /dev/info, and the "map isn't available" screen instead of the sample.
// Usage: node scripts/offline-check.mjs [--no-build]   (serves the build itself on port 5181)
import { spawn, execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { browserArgs } from './servers.mjs';

const PORT = 5181;
const BASE = `http://127.0.0.1:${PORT}/`;
const DIST = 'apps/viewer/dist';
const SAMPLES = 'packages/core/samples';
let failed = false;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'âœ“' : 'âœ—'} ${what}${detail ? ` â€” ${detail}` : ''}`);
  if (!ok) failed = true;
};

// Maps come from this build's own /maps/ folder (not the Supabase campus in apps/viewer/.env.local).
if (!process.argv.includes('--no-build')) execSync('npm run build -w @campus-nav/viewer', { stdio: 'inherit', env: { ...process.env, VITE_MAPS_URL: '/maps/' } });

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

const browser = await chromium.launch({ args: browserArgs });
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

  // A new deploy (a changed service worker) takes over at once instead of waiting for every tab to close.
  const swFile = join(DIST, "sw.js");
  const swBefore = readFileSync(swFile, "utf8");
  writeFileSync(swFile, `${swBefore}\n// new deploy\n`);
  const swState = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
    for (let i = 0; i < 50 && (reg.installing || reg.waiting); i++) await new Promise((r) => setTimeout(r, 100));
    return { waiting: !!reg.waiting, active: !!reg.active, controlled: !!navigator.serviceWorker.controller };
  });
  writeFileSync(swFile, swBefore);
  check(!swState.waiting && swState.active && swState.controlled, "a new deploy takes over at once (no service worker left waiting)", JSON.stringify(swState));
  await page.reload();
  await page.waitForTimeout(500);

  // 2. Airplane mode: open the route link and walk it with Steps / the floor-change buttons.
  await context.setOffline(true);
  await page.goto(BASE + 'nav?from=qr:m1en&to=B2-F2-R201');
  await page.locator('[data-testid=instruction]').waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.maplibregl-canvas'));
  const walked = [];
  for (let i = 0; i < 20; i++) {
    const text = (await page.locator('[data-testid=instruction]').innerText()).split('\n')[0];
    const floor = await page.getByTestId('shown-floor').innerText();
    walked.push(`${text} [${floor}]`);
    const done = page.getByTestId('floor-change-done');
    const FLOOR_CHANGE = /^(Go outside|Go in through|Take the (stairs|elevator))/;
    if (FLOOR_CHANGE.test(text)) await done.waitFor({ timeout: 5000 }).catch(() => {}); // the button can follow the text a moment later
    if (await done.count()) await done.click();
    else {
      const next = page.getByRole('button', { name: 'Next', exact: true });
      if (!(await next.count())) break; // arrived: no Next any more
      await next.click();
    }
    await page.waitForTimeout(1400);
  }
  console.log('  ' + walked.join('\n  '));
  const changes = walked.filter((w) => /^(Go outside|Go in through|Take the (stairs|elevator))/.test(w));
  check(changes.length === 3, 'route out of Main Block, across, into Science Block and up, offline', `${changes.length} floor changes`);
  const final = await page.locator('[data-testid=instruction]').innerText();
  const finalFloor = String(/Floor 2\s+Science Block/.test(await page.getByTestId('floor-chip').innerText()));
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

  // 5. A new map is published: the next visit shows it at once (campus.json is network first).
  publish(2);
  await page.goto(BASE + 'dev/info');
  await page.getByTestId('info-version').waitFor();
  const info = Object.fromEntries(
    await Promise.all(['info-manifest-url', 'info-version', 'info-source', 'info-live', 'info-build', 'info-worker'].map(async (id) => [id, await page.getByTestId(id).innerText()])),
  );
  await page.waitForFunction(() => !document.querySelector('[data-testid=info-live]').textContent.includes('checking'));
  info['info-live'] = await page.getByTestId('info-live').innerText();
  console.log('  ' + Object.entries(info).map(([k, v]) => `${k}: ${v}`).join('\n  '));
  check(/version 2/.test(info['info-version']) && /fresh from the network/.test(info['info-source']), 'next visit shows the new publish (version 2, from the network)');
  check(info['info-manifest-url'] === new URL('/maps/campus.json', BASE).href && /map version 2/.test(info['info-live']), '/dev/info names the manifest URL and what is there');
  check(/UTC/.test(info['info-build']) && /active/.test(info['info-worker']), '/dev/info shows the app build and service worker');
  await page.screenshot({ path: 'screenshots/dev-info.png', fullPage: true });
  console.log('  screenshot: screenshots/dev-info.png');
  await page.waitForTimeout(800); // saved in the background
  const saved = async () =>
    page.evaluate(async () => {
      const cache = await caches.open('campus-nav-maps');
      const res = await cache.match(new URL('/maps/campus.json', location.href).href);
      return { version: res ? (await res.json()).mapVersion : null, files: (await cache.keys()).map((r) => new URL(r.url).pathname) };
    });
  let now = await saved();
  check(now.version === 2 && now.files.every((p) => !p.includes('.v1.')), 'version 2 saved for offline, old map files removed', now.files.join(', '));
  const swCached = await page.evaluate(async () => {
    const hits = [];
    for (const name of await caches.keys()) if (name !== 'campus-nav-maps') for (const r of await (await caches.open(name)).keys()) if (/campus\.json/.test(r.url)) hits.push(r.url);
    return hits;
  });
  check(swCached.length === 0, 'the service worker never keeps campus.json', swCached.join(', '));

  // 6. Published while the signal is very weak: the saved copy opens, the new map is offered when it arrives.
  publish(3);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 2000, downloadThroughput: 50 * 1024, uploadThroughput: 20 * 1024 });
  await page.goto(BASE);
  await page.getByTestId('new-map-banner').waitFor({ timeout: 40000 });
  check(true, '"New map available" when version 3 arrives late');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await page.getByRole('button', { name: 'Update' }).click();
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  now = await saved();
  check(now.version === 3, 'the update is the saved map now', `mapVersion ${now.version}`);
  check((await page.getByTestId('new-map-banner').count()) === 0, 'banner gone after updating');

  // 7. Nothing published (and nothing saved on a new phone): say so, never the sample.
  rmSync(join(DIST, 'maps'), { recursive: true, force: true });
  const fresh = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const p2 = await fresh.newPage();
  await p2.goto(BASE);
  await p2.getByText('The campus map isn’t available').waitFor({ timeout: 10000 });
  check((await p2.getByText('Main Block').count()) === 0, 'a configured campus with nothing published shows “map isn’t available”, not the sample');
  await p2.screenshot({ path: 'screenshots/map-missing.png' });
  await p2.getByRole('button', { name: 'Details' }).click();
  await p2.waitForFunction(() => { const el = document.querySelector('[data-testid=info-live]'); return el && !el.textContent.includes('checking'); });
  const why = await p2.getByTestId('info-live').innerText();
  check(/nothing is published/.test(why), '/dev/info explains it', why);
  await fresh.close();

  // 8. "Clear cache and reload" empties the map store and the app caches.
  await page.goto(BASE + 'dev/info');
  await page.getByRole('button', { name: 'Clear cache and reload' }).click();
  await page.waitForLoadState('load');
  await page.getByTestId('info-saved').waitFor();
  await page.waitForTimeout(300);
  const leftAfterClear = await page.evaluate(async () => (await (await caches.open('campus-nav-maps')).keys()).length);
  check(leftAfterClear === 0, '“Clear cache and reload” empties the saved maps', `${leftAfterClear} files left`);
} finally {
  await browser.close();
  rmSync(join(DIST, 'maps'), { recursive: true, force: true });
  if (process.platform === 'win32') execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: 'ignore' });
  else server.kill();
}
console.log(failed ? '\nOFFLINE CHECK FAILED' : '\nOffline check passed.');
process.exit(failed ? 1 : 0);
