// Guidance modes from the Studio to the phone (part of npm run check:camera). Starts its own Studio (5196)
// and viewer (5197, reading /maps/): opens the sample campus, turns the Camera guide off for the campus and
// on for Main Block Floor 2 only (readiness check with "Show me"), sends the map to the phone app, and on
// the phone the Camera button shows on Main Block Floor 2 and not on Floor 1. Maps already sent to the
// phone app are put back afterwards. Screenshots: screenshots/camera-studio-*.png.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checklist, serve, stopServers } from './servers.mjs';

const STUDIO_PORT = 5196;
const VIEWER_PORT = 5197;
const STUDIO = `http://127.0.0.1:${STUDIO_PORT}/`;
const VIEWER = `http://127.0.0.1:${VIEWER_PORT}/`;
const MAPS = 'apps/viewer/public/maps';
const SAMPLES = resolve('packages/core/samples');
const sampleFiles = ['sample-campus.json', 'sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'];
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });
const savedMaps = existsSync(MAPS) ? Object.fromEntries(readdirSync(MAPS).map((f) => [f, readFileSync(`${MAPS}/${f}`)])) : null;

const noCloud = { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' };
await serve('viewer', VIEWER_PORT, noCloud);
await serve('studio', STUDIO_PORT, { ...noCloud, VITE_VIEWER_URL: VIEWER });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    if (!sessionStorage.getItem('camera-studio-check-started')) {
      localStorage.clear();
      localStorage.setItem('campus-studio:guide', 'closed');
      indexedDB.deleteDatabase('campus-studio');
      sessionStorage.setItem('camera-studio-check-started', '1');
    }
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
  await page.goto(STUDIO);
  await page.waitForSelector('.studio-map');
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  const guidance = () => page.evaluate(() => window.__studioDoc.project.guidance);

  await tab('Files');
  await page.getByLabel('Open map files').setInputFiles(sampleFiles.map((f) => join(SAMPLES, f)));
  await page.getByText(/^Opened/).first().waitFor({ timeout: 15000 });
  await tab('Campus');
  await page.getByTestId('guidance-panel').scrollIntoViewIfNeeded();
  check('Campus tab has the Guidance modes switches', (await page.getByTestId('guidance-campus-ar').count()) === 1 && (await page.getByTestId('guidance-campus-camera').count()) === 1);
  check('the opened map keeps its settings (Camera guide on, off on Science Block Floor 2)', (await page.getByTestId('guidance-campus-camera').isChecked()) && (await page.getByTestId('guidance-floor-B2-F2-camera').inputValue()) === 'off');

  // Campus off, Main Block Floor 2 on.
  await page.getByTestId('guidance-campus-camera').uncheck();
  await page.getByTestId('guidance-floor-B1-F2-camera').selectOption('on');
  const g = await guidance();
  check('Camera guide off for the campus, on for Main Block Floor 2', g.camera === false && g.floors['B1-F2']?.camera === true, JSON.stringify(g));
  // Readiness: warns, doesn't block (sticker p4x8 on Floor 2 is 2 m from any wall in the sample).
  const ready = page.getByTestId('guidance-readiness');
  await ready.waitFor({ timeout: 5000 });
  const issues = await page.getByTestId('guidance-issue').allInnerTexts();
  check('switching it on lists what isn’t ready (warning only)', issues.some((t) => /p4x8|wall/i.test(t)), issues.join(' | '));
  await page.getByTestId('guidance-panel').screenshot({ path: 'screenshots/camera-studio-panel.png' });
  await page.getByTestId('guidance-issue').first().getByRole('button', { name: 'Show me' }).click();
  await page.waitForTimeout(400);
  const shown = await page.evaluate(() => window.__studioDoc.floor.id);
  check('“Show me” goes to that floor', shown === 'B1-F2', shown);
  await page.screenshot({ path: 'screenshots/camera-studio-show-me.png' });

  // Send to the phone app.
  rmSync(MAPS, { recursive: true, force: true });
  await tab('Files');
  await page.getByRole('button', { name: /Send to the phone app/ }).click();
  await page.getByRole('status').filter({ hasText: 'Sent to the phone app' }).waitFor({ timeout: 20000 });
  const campus = JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8'));
  check('campus.json carries the guidance settings', campus.guidance?.camera === false && campus.guidance.floors['B1-F2']?.camera === true && campus.guidance.floors['B2-F2']?.camera === false, JSON.stringify(campus.guidance));
  check('studio: no page errors', errors.length === 0, errors.join(' | '));

  // On the phone: the Camera button only on Main Block Floor 2.
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await phone.addInitScript(() => {
    localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
    localStorage.setItem('campus-nav:nav-mode', 'walk');
  });
  const p = await phone.newPage();
  p.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  const cameraButton = async (from, to) => {
    await p.goto(`${VIEWER}nav?from=${from}&to=${to}`);
    await p.waitForSelector('[role="radio"]:has-text("Steps")', { timeout: 30000 });
    await p.waitForTimeout(400);
    return p.locator('[role="radio"]:has-text("Camera")').count();
  };
  check('phone: Camera button on Main Block Floor 2', (await cameraButton('qr:a3f9', 'B1-F2-R214')) === 1);
  await p.screenshot({ path: 'screenshots/camera-studio-phone-on.png' });
  check('phone: no Camera button on Main Block Floor 1', (await cameraButton('B1-F1-R101', 'B1-F1-R104')) === 0);
  await p.goto(`${VIEWER}dev/info`);
  await p.waitForSelector('[data-testid="info-guidance"]', { timeout: 10000 });
  const cam = (id) => p.locator(`[data-testid="info-guidance-${id}"]`).getAttribute('data-camera');
  check('phone /dev/info: on for B1-F2 only', (await cam('B1-F2')) === 'true' && (await cam('B1-F1')) === 'false' && (await cam('B2-F2')) === 'false');
  check('phone: no page errors', errors.filter((e) => e.startsWith('phone')).length === 0, errors.join(' | '));
  await phone.close();
} finally {
  await browser.close();
  stopServers();
  rmSync(MAPS, { recursive: true, force: true });
  if (savedMaps) {
    mkdirSync(MAPS, { recursive: true });
    for (const [file, data] of Object.entries(savedMaps)) writeFileSync(`${MAPS}/${file}`, data);
  }
}
finish('Studio guidance check passed: turned on for one floor, off for another, sent, and the phone shows the Camera button only there.');
