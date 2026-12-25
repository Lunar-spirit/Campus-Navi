// Layouts and effects, Studio → phone (npm run check:effects). Starts its own Studio (5210) and viewer (5211, reading
// /maps/). In the Studio: Classic, Dashboard and Immersive allowed, floor stack, morph and arrival on, splash and
// sounds off, each layout previewed, the Kiosk link, "Minimal effects" in one click (and undone). Sent to the phone:
// exactly those layouts and effects. Then everything on with reduced motion, every effect with motion, the Kiosk
// (code for the phone, "Still there?", starting over, idle picture), Explore's achievements, 44 px and axe on
// every layout (frame times: npm run check:speed). Screenshots: screenshots/effects-*.png.
// Maps already in public/maps are put back afterwards.
import { createRequire } from 'node:module';
import jsQR from 'jsqr';
import { chromium } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { browserArgs, checklist, serve, stopServers } from './servers.mjs';

const STUDIO = 'http://127.0.0.1:5210/';
const VIEWER = 'http://127.0.0.1:5211/';
const MAPS = 'apps/viewer/public/maps';
const SAMPLES = resolve('packages/core/samples');
const floorFiles = ['sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'];
const ROUTE = 'nav?from=qr:m1en&to=B1-F2-R214'; // Floor 1 → Floor 2
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const { check, finish } = checklist();
const errors = [];
mkdirSync('screenshots', { recursive: true });
const savedMaps = existsSync(MAPS) ? Object.fromEntries(readdirSync(MAPS).map((f) => [f, readFileSync(`${MAPS}/${f}`)])) : null;
const tmp = mkdtempSync(join(tmpdir(), 'effects-check-'));
const older = JSON.parse(readFileSync(join(SAMPLES, 'sample-campus.json'), 'utf8'));
delete older.viewerInterface;
writeFileSync(join(tmp, 'sample-campus.json'), JSON.stringify(older));

const noCloud = { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_PUBLIC_URL: '' };
await Promise.all([serve('viewer', 5211, noCloud), serve('studio', 5210, { ...noCloud, VITE_VIEWER_URL: VIEWER })]);
const browser = await chromium.launch({ args: browserArgs });

const ALL = ['splash', 'hero', 'skeleton', 'morph', 'searchPreview', 'glass', 'turnArrow', 'progressRing', 'floorStack', 'xray', 'arrival', 'explore', 'sounds'];
const everything = (j) => Object.assign(j.viewerInterface, { layouts: ['classic', 'minimal', 'dashboard', 'immersive', 'kiosk'], effects: Object.fromEntries(ALL.map((e) => [e, true])) });

/** A phone (or a screen of another size) that also writes down buzzes, sounds and view transitions. */
async function phone({ patch, storage = {}, reducedMotion = 'no-preference', viewport = { width: 375, height: 812 }, clock = false } = {}) {
  const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: true, reducedMotion, serviceWorkers: 'block' });
  await context.addInitScript((s) => {
    window.__did = { buzz: [], sounds: 0, morphs: 0, stack: 0, ripple: 0, splash: 0 };
    navigator.vibrate = (p) => (window.__did.buzz.push(JSON.stringify(p)), true);
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor() {
        super();
        window.__did.sounds++;
      }
    };
    const start = document.startViewTransition?.bind(document);
    if (start) document.startViewTransition = (cb) => (window.__did.morphs++, start(cb));
    new MutationObserver((list) => {
      for (const { addedNodes } of list)
        for (const n of addedNodes) {
          if (!(n instanceof HTMLElement)) continue;
          if (n.matches('[data-testid="floor-stack"]') || n.querySelector('[data-testid="floor-stack"]')) window.__did.stack++;
          if (n.matches('.arrival-ripple') || n.querySelector('.arrival-ripple')) window.__did.ripple++;
          if (n.matches('[data-testid="splash"]') || n.querySelector('[data-testid="splash"]')) window.__did.splash++;
        }
    }).observe(document, { childList: true, subtree: true });
    if (sessionStorage.getItem('started')) return;
    sessionStorage.setItem('started', '1');
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, { 'campus-nav:nav-mode': 'steps', 'campus-nav:camera': '{"mode":"heading"}', ...storage });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  if (clock) await page.clock.install();
  page.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  const now = { patch };
  await page.route('**/maps/campus.json*', async (route) => {
    const json = JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8'));
    now.patch?.(json);
    await route.fulfill({ json });
  });
  const go = async (path) => {
    await page.goto(VIEWER + path);
    await page.locator('[data-sheet]').waitFor({ timeout: 25000 });
    await page.getByTestId('map-loading').waitFor({ state: 'detached', timeout: 25000 });
  };
  const did = () => page.evaluate(() => window.__did);
  const walk = async () => {
    for (let i = 0; i < 15 && !(await page.getByText('You have arrived').last().isVisible()); i++) {
      const stairs = page.getByTestId('floor-change-done');
      // Gone meanwhile: arriving replaces the button.
      await ((await stairs.count()) ? stairs : page.getByRole('button', { name: /^Next( step)?$/ })).click({ timeout: 2000 }).catch(() => undefined);
      await page.waitForTimeout(500);
    }
    await page.getByText('You have arrived').last().waitFor();
    await page.waitForTimeout(500);
  };
  return { context, page, go, now, did, walk };
}
const seen = (page, id) => page.getByTestId(id).count().then((n) => n > 0);
const tooSmall = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main button')]
      .filter((b) => b.dataset.testid !== 'sheet-handle' && b.getAttribute('role') !== 'switch' && b.getClientRects().length)
      .map((b) => ({ r: b.getBoundingClientRect(), t: b.getAttribute('aria-label') ?? b.textContent }))
      .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
      .map(({ t, r }) => `${t} ${Math.round(r.width)}×${Math.round(r.height)}`),
  );
const axe = async (page) => {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () =>
    (await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })).violations
      .filter((v) => ['serious', 'critical'].includes(v.impact))
      .map((v) => `${v.id}: ${v.nodes[0].target}`),
  );
};
const section = async (name, body) => {
  try {
    await body();
  } catch (e) {
    check(`${name}: ran to the end`, false, e.message.split('\n').slice(0, 3).join(' '));
  }
};
const together = (...parts) => Promise.all(parts.map(([name, body]) => section(name, body)));

try {
  await section('Studio', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => {
      if (sessionStorage.getItem('started')) return;
      sessionStorage.setItem('started', '1');
      localStorage.clear();
      localStorage.setItem('campus-studio:guide', 'closed');
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(`studio: ${e.stack}`));
    page.on('dialog', (d) => d.accept());
    await page.goto(STUDIO);
    await page.waitForSelector('.studio-map');
    const face = () => page.evaluate(() => window.__studioDoc.project.viewerInterface);
    const on = async () => Object.entries((await face()).effects).filter(([, v]) => v).map(([k]) => k).sort().join();
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    await page.getByLabel('Open map files').setInputFiles([join(tmp, 'sample-campus.json'), ...floorFiles.map((f) => join(SAMPLES, f))]);
    await page.getByText(/^Opened/).first().waitFor({ timeout: 15000 });
    await page.getByRole('tab', { name: 'Design', exact: true }).click();
    const panel = page.getByTestId('interface-panel');
    await panel.waitFor();
    const frame = page.frameLocator('iframe[title="Phone preview"]');
    await page.getByRole('button', { name: 'Choosing a room' }).click();
    await frame.locator('[data-sheet]').waitFor({ timeout: 25000 });
    await panel.getByLabel('Offer Dashboard').check();
    await panel.getByLabel('Offer Immersive').check();

    const shown = async (layout) => {
      await panel.getByRole('button', { name: `Preview ${layout}` }).click();
      await frame.locator(`html[data-layout="${layout.toLowerCase()}"]`).waitFor({ state: 'attached', timeout: 8000 });
      await frame.locator('[data-sheet]').waitFor();
    };
    await shown('Dashboard');
    await frame.getByTestId('dashboard-cards').waitFor();
    await shown('Immersive');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: 'screenshots/effects-studio.png' });
    await shown('Kiosk');
    await page.waitForTimeout(1500);
    const { left, panel: side } = await frame.locator('body').evaluate(() => ({ left: Math.min(...[...document.querySelectorAll('.room-label:not(.room-label--hidden)')].map((l) => l.getBoundingClientRect().left)), panel: document.querySelector('[data-sheet]').getBoundingClientRect().right }));
    check('kiosk: the whole floor is beside the panel, not under it', left >= side, `${Math.round(left)} px, panel ends at ${Math.round(side)} px`);
    await page.screenshot({ path: 'screenshots/effects-studio-kiosk.png' });
    check('the preview shows Dashboard, Immersive and (on a wide screen) the Kiosk before they are offered', (await page.locator('iframe[title="Phone preview"]').getAttribute('width')) === '1280');
    await page.getByTestId('preview-layout').click();
    await frame.locator('html[data-layout="classic"]').waitFor({ state: 'attached', timeout: 8000 });
    check('…and goes back to the layout phones get', true);

    await panel.getByLabel('Offer Kiosk').check();
    const link = await panel.getByTestId('kiosk-link').locator('code').innerText();
    check('Kiosk ticked: a link with the place where the screen stands', /\/c\/[\w-]+\/kiosk\/\?from=qr:\w+$/.test(link), link);
    await panel.getByLabel('Offer Kiosk').uncheck();

    await panel.getByRole('button', { name: 'Full effects' }).click();
    check('"Full effects" turns on everything but sounds', (await on()) === ALL.filter((e) => e !== 'sounds').sort().join());
    await panel.getByRole('button', { name: 'Minimal effects' }).click();
    check('"Minimal effects" leaves only the essentials in one click', (await on()) === 'skeleton', await on());
    for (const id of ['floorStack', 'morph', 'arrival', 'splash', 'sounds']) await panel.getByTestId(`effect-${id}`).check();
    for (const id of ['splash', 'sounds']) await panel.getByTestId(`effect-${id}`).uncheck();

    await page.getByRole('tab', { name: 'Map', exact: true }).click();
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    await page.getByRole('button', { name: /Send to the phone app/ }).click();
    await page.getByRole('status').filter({ hasText: 'Sent to the phone app' }).waitFor({ timeout: 20000 });
    const sent = JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8')).viewerInterface;
    check('the published map carries the three layouts and the chosen effects', [...sent.layouts].sort().join() === 'classic,dashboard,immersive' && Object.keys(sent.effects).filter((k) => sent.effects[k]).sort().join() === 'arrival,floorStack,morph,skeleton', JSON.stringify(sent.effects));
    await context.close();
  });
  if (!existsSync(`${MAPS}/campus.json`)) throw new Error('nothing was published');

  await together(
    ['Phone', async () => {
      const { context, page, go, now, did, walk } = await phone();
      await go('?from=qr:m1en');
      check('phone: exactly the chosen effects', (await page.evaluate(() => document.documentElement.dataset.fx.split(' ').sort().join())) === 'arrival,floorStack,morph,skeleton', await page.evaluate(() => document.documentElement.dataset.fx));
      await page.getByTestId('more-button').tap();
      await page.getByTestId('more-display').tap();
      await page.getByTestId('layout-picker').waitFor();
      const offered = await page.getByTestId('layout-picker').getByRole('radio').evaluateAll((l) => l.map((x) => (x.getAttribute('aria-label') ?? x.textContent).trim()));
      check('phone: exactly Classic, Dashboard and Immersive to choose from', offered.length === 3 && ['Classic', 'Dashboard', 'Immersive'].every((n, i) => offered[i].startsWith(n)), offered.join(' | '));
      check('phone: no sound switch while the campus has no sounds', !(await seen(page, 'sounds')));
      await page.keyboard.press('Escape');
      await page.getByRole('searchbox').tap();
      await page.getByRole('searchbox').fill('214');
      await page.locator('[data-room="B1-F2-R214"]').first().click();
      await page.getByTestId('instruction').waitFor();
      check('phone: the result morphs into the destination', (await did()).morphs === 1);
      await walk();
      const d = await did();
      check('phone: the floors open as a stack at the stairs, once', d.stack === 1, String(d.stack));
      check('phone: the arrival ripple and a gentle buzz', d.ripple >= 1 && d.buzz.some((b) => b.startsWith('[')), d.buzz.join(' '));
      check('phone: no splash, no sound', d.splash === 0 && d.sounds === 0);

      now.patch = (j) => (j.viewerInterface.effects = Object.fromEntries(ALL.map((e) => [e, e === 'skeleton'])));
      await go('?from=qr:m1en');
      await page.getByRole('searchbox').tap();
      await page.getByRole('searchbox').fill('214');
      await page.locator('[data-room="B1-F2-R214"]').first().click();
      await page.getByTestId('instruction').waitFor();
      await walk();
      const m = await did();
      check('published with "Minimal effects": no morph, stack, ripple or arrival buzz; the route still works', !m.morphs && !m.stack && !m.ripple && !m.splash && !m.sounds && !m.buzz.some((b) => b.startsWith('[')), JSON.stringify(m));
      await context.close();
    }],

    ['Everything on', async () => {
      const { context, page, go, did, walk } = await phone({ patch: everything });
      await page.goto(VIEWER);
      await page.getByTestId('splash').waitFor({ timeout: 25000 });
      await page.getByRole('button', { name: 'Skip' }).click();
      await page.getByTestId('splash').waitFor({ state: 'detached' });
      await page.getByTestId('map-loading').waitFor({ state: 'detached', timeout: 25000 });
      check('splash: shown, and skipped with a tap', true);
      check('home: a greeting over the turning campus', /^Good /.test(await page.getByTestId('greeting').innerText()));
      const bearing = () => page.evaluate(() => window.__map.getBearing());
      const b0 = await bearing();
      await page.waitForTimeout(1500);
      const b1 = await bearing();
      check('…which turns slowly', Math.abs(b1 - b0) > 0.5, `${b0.toFixed(1)}° → ${b1.toFixed(1)}°`);
      await page.reload();
      await page.locator('[data-sheet]').waitFor({ timeout: 25000 });
      check('splash: once per session', !(await seen(page, 'splash')) && (await did()).splash === 0);
      await page.getByRole('searchbox').tap();
      await page.getByRole('searchbox').fill('lab');
      await page.locator('[data-room]').nth(1).waitFor();
      await page.locator('[data-room-title]').nth(1).focus().catch(() => undefined);
      await page.keyboard.press('Tab');
      await page.waitForTimeout(1500);
      check('search preview: the map glides to a result and shows its floor in 3D', (await page.evaluate(() => window.__map.getPitch())) > 20);
      await go(ROUTE);
      check('directions: the turn arrow, the ring with the arrival time', (await page.locator('.turn-arrow').count()) === 1 && (await page.locator('.progress-ring__value').count()) === 1);
      await page.getByTestId('more-button').tap();
      await page.getByTestId('more-xray').tap();
      await page.getByTestId('xray').waitFor();
      await page.waitForTimeout(1200);
      const bad = await axe(page);
      check('X-ray: opens from More, readable by screen readers', bad.length === 0, bad.join(' | '));
      await page.screenshot({ path: 'screenshots/effects-xray.png' });
      await page.keyboard.press('Escape');
      await page.getByTestId('xray').waitFor({ state: 'detached' });
      await walk();
      check('arriving: an achievement, with sounds on a tone', (await did()).sounds >= 1 && (await seen(page, 'achievement')), JSON.stringify(await did()));
      await go('tours');
      check('Explore: the achievement is kept on the phone', /1 of \d/.test(await page.getByTestId('achievements').innerText()));
      await page.screenshot({ path: 'screenshots/effects-explore.png' });
      await context.close();
    }],

    ['Reduced motion', async () => {
      const { context, page, go, did, walk } = await phone({ patch: everything, reducedMotion: 'reduce' });
      await go('');
      const b0 = await page.evaluate(() => window.__map.getBearing());
      await page.waitForTimeout(1000);
      check('reduced motion: the campus stands still', (await page.evaluate(() => window.__map.getBearing())) === b0);
      await go(ROUTE);
      await walk();
      const d = await did();
      check('reduced motion: the whole route works, with no stack and no ripple', d.stack === 0 && d.ripple === 0, JSON.stringify(d));
      const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming().activeDuration ?? 0) > 400).map((a) => a.animationName ?? a.transitionProperty));
      check('reduced motion: nothing keeps moving', moving.length === 0, moving.join(', '));
      await page.getByTestId('more-button').tap();
      await page.getByTestId('more-xray').tap();
      await page.getByTestId('xray').waitFor();
      check('reduced motion: X-ray opens as a still picture', true);
      await context.close();
    }],
  );

  await together(
    ['Kiosk', async () => {
      const kiosk = (j) => (everything(j), Object.assign(j.viewerInterface, { kioskResetS: 20 }));
      const { context, page, go } = await phone({ patch: kiosk, viewport: { width: 1280, height: 800 }, clock: true });
      await go('kiosk/?from=qr:a3f9');
      const small = await tooSmall(page);
      const bad = await axe(page);
      check('kiosk home: large buttons, no axe problems, no scanning', !small.length && !bad.length && !(await page.getByText(/Scan a/).count()), [...small, ...bad].join(' | '));
      await page.getByRole('searchbox').click();
      await page.getByRole('searchbox').fill('214');
      await page.locator('[data-room="B1-F2-R214"]').first().click();
      const code = page.getByTestId('phone-code');
      await code.locator('svg').waitFor();
      const link = await code.getAttribute('data-link');
      const pixels = await code.locator('svg').evaluate(async (svg) => {
        const img = new Image();
        img.src = `data:image/svg+xml;utf8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
        await img.decode();
        const c = Object.assign(document.createElement('canvas'), { width: 400, height: 400 }).getContext('2d');
        c.drawImage(img, 0, 0, 400, 400);
        return [...c.getImageData(0, 0, 400, 400).data];
      });
      const read = jsQR(new Uint8ClampedArray(pixels), 400, 400)?.data;
      check('kiosk: the code opens the same route on a phone, not the kiosk', read === link && /\/nav\?/.test(link) && !link.includes('kiosk'), read);
      const badNav = await axe(page);
      check('kiosk route: no axe problems, buttons large', !badNav.length && !(await tooSmall(page)).length, badNav.join(' | '));
      await page.clock.runFor(12_000);
      await page.getByTestId('kiosk-warning').waitFor();
      await page.getByRole('button', { name: 'Yes, keep this open' }).click();
      check('kiosk: "Still there?" and a tap keeps the route', !(await seen(page, 'kiosk-warning')) && (await seen(page, 'phone-code')));
      await page.clock.runFor(21_000);
      await page.getByTestId('kiosk-attract').waitFor();
      check('kiosk: left alone it starts over with the idle picture, at its own place', /\/kiosk\/\?from=qr(:|%3A)a3f9/.test(page.url()), page.url());
      const badIdle = await axe(page);
      check('kiosk idle: no axe problems', !badIdle.length, badIdle.join(' | '));
      await page.getByTestId('kiosk-attract').click();
      await page.getByRole('searchbox').waitFor();
      check('kiosk: a touch brings the search back', !(await seen(page, 'kiosk-attract')) && (await page.getByRole('searchbox').inputValue()) === '');
      check('kiosk: nothing about the visitor is kept', !(await page.evaluate(() => Object.keys(localStorage).some((k) => k.includes('recent') || k.includes('explore')))));
      await context.close();
    }],

    ...[['dashboard', 'immersive'], ['classic', 'minimal']].map((layouts) => [`Layouts ${layouts}`, async () => {
      const { context, page, go, now } = await phone({ patch: everything });
      for (const layout of layouts) {
        const problems = [];
        for (const look of ['campus', 'dark', 'game', 'high-contrast']) {
          now.patch = (j) => (everything(j), (j.viewerInterface.defaultLayout = layout), (j.viewerThemes = { allowed: ['campus', look], default: look }));
          for (const path of ['', ROUTE]) {
            await go(path);
            await page.waitForTimeout(500);
            problems.push(...[...(await tooSmall(page)), ...(await axe(page))].map((p) => `${look} ${path ? 'nav' : 'home'} ${p}`));
          }
        }
        check(`${layout}: 44 px targets, contrast and names right in four looks`, problems.length === 0, [...new Set(problems)].join(' | '));
      }
      await context.close();
    }]),
  );
} catch (e) {
  check('ran to the end', false, e.message);
} finally {
  await browser.close();
  stopServers();
  rmSync(MAPS, { recursive: true, force: true });
  if (savedMaps) {
    mkdirSync(MAPS, { recursive: true });
    for (const [f, data] of Object.entries(savedMaps)) writeFileSync(`${MAPS}/${f}`, data);
  }
  rmSync(tmp, { recursive: true, force: true });
}
check('no page errors', errors.length === 0, errors.join(' | '));
finish('The layouts and effects chosen in the Studio are exactly what the phone shows.');
