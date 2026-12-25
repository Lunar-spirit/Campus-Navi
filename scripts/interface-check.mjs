// Interface settings, Studio → phone (npm run check:interface). Starts its own Studio (5207) and viewer (5208,
// reading /maps/). An older map opens with the standard interface. In the Studio's Design tab → Interface:
// Classic and Minimal allowed, Compact, quick chips and progress bar hidden, scale bar shown and hidden again,
// icons only; the phone preview follows without reloading. Sent to the phone (375 × 812): exactly that shows, and
// Display & accessibility switches between Classic and Minimal (kept after a reload). The buttons fade while
// walking and return on a touch. A next map without the choice falls back quietly. Every optional element
// hides; Minimal works in every navigation mode and in several looks; everything to tap is at least 44 px.
// Maps already in public/maps are put back afterwards. Screenshots: screenshots/interface-*.png.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { browserArgs, checklist, serve, stopServers } from './servers.mjs';

const STUDIO = 'http://127.0.0.1:5207/';
const VIEWER = 'http://127.0.0.1:5208/';
const MAPS = 'apps/viewer/public/maps';
const SAMPLES = resolve('packages/core/samples');
const floorFiles = ['sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'];
const ROUTE = 'nav?from=qr:a3f9&to=B1-F2-R214';
const { check, finish } = checklist();
const errors = [];
mkdirSync('screenshots', { recursive: true });
const savedMaps = existsSync(MAPS) ? Object.fromEntries(readdirSync(MAPS).map((f) => [f, readFileSync(`${MAPS}/${f}`)])) : null;
const tmp = mkdtempSync(join(tmpdir(), 'interface-check-'));
const older = JSON.parse(readFileSync(join(SAMPLES, 'sample-campus.json'), 'utf8'));
delete older.viewerInterface;
writeFileSync(join(tmp, 'sample-campus.json'), JSON.stringify(older));

const noCloud = { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' };
await Promise.all([serve('viewer', 5208, noCloud), serve('studio', 5207, { ...noCloud, VITE_VIEWER_URL: VIEWER })]);
const browser = await chromium.launch({ args: browserArgs });

/** A phone; `patch` changes the published settings it receives (as a later Publish would). */
async function phone({ patch, storage = {}, reducedMotion = 'reduce' } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion });
  await context.addInitScript((s) => {
    if (sessionStorage.getItem('started')) return;
    sessionStorage.setItem('started', '1');
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, { 'campus-nav:nav-mode': 'steps', 'campus-nav:camera': '{"mode":"heading"}', ...storage });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  const now = { patch };
  await page.route('**/maps/campus.json*', async (route) => {
    const json = JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8'));
    now.patch?.(json);
    await route.fulfill({ json });
  });
  const go = async (path) => {
    await page.goto(VIEWER + path);
    await page.locator('[data-sheet]').waitFor({ timeout: 20000 });
    await page.locator('.maplibregl-canvas').waitFor({ timeout: 20000 });
  };
  return { context, page, go, now };
}
const seen = (page, id) => page.getByTestId(id).count().then((n) => n > 0);
const sizeOf = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pad').trim());
/** Everything that can be tapped and is under 44 px high or wide (the range slider and links in text aside). */
const tooSmall = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main button')]
      .filter((b) => b.dataset.testid !== 'sheet-handle' && b.getAttribute('role') !== 'switch' && b.getClientRects().length)
      .map((b) => ({ r: b.getBoundingClientRect(), t: b.getAttribute('aria-label') ?? b.textContent }))
      .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
      .map(({ t, r }) => `${t} ${Math.round(r.width)}×${Math.round(r.height)}`),
  );
const section = async (name, body) => {
  try {
    await body();
  } catch (e) {
    check(`${name}: ran to the end`, false, e.message.split('\n')[0]);
  }
};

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
    page.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
    page.on('dialog', (d) => d.accept());
    await page.goto(STUDIO);
    await page.waitForSelector('.studio-map');
    const project = () => page.evaluate(() => window.__studioDoc.project);
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    await page.getByLabel('Open map files').setInputFiles([join(tmp, 'sample-campus.json'), ...floorFiles.map((f) => join(SAMPLES, f))]);
    await page.getByText(/^Opened/).first().waitFor({ timeout: 15000 });
    await page.getByRole('tab', { name: 'Design', exact: true }).click();
    const panel = page.getByTestId('interface-panel');
    await panel.waitFor();
    check('an older map has no interface settings: Classic ticked, the rest standard', (await project()).viewerInterface === undefined && (await panel.getByLabel('Offer Classic').isChecked()) && !(await panel.getByLabel('Offer Minimal').isChecked()));

    const frame = page.frameLocator('iframe[title="Phone preview"]');
    await page.getByRole('button', { name: 'Choosing a room' }).click();
    await frame.getByRole('group', { name: 'Quick destinations' }).waitFor({ timeout: 20000 });
    const preview = page.frames().find((f) => f.url().includes('preview=1'));
    await preview.evaluate(() => (window.__sameFrame = true));
    await panel.getByLabel('Offer Minimal').check();
    await panel.getByRole('radio', { name: 'Compact' }).click();
    await panel.getByTestId('show-quickChips').uncheck();
    await panel.getByTestId('show-scaleBar').check();
    await frame.getByTestId('scale-bar').waitFor({ timeout: 5000 });
    await panel.getByTestId('show-scaleBar').uncheck();
    await panel.getByRole('radio', { name: 'Icons only' }).click();
    await frame.getByTestId('scale-bar').waitFor({ state: 'detached', timeout: 5000 });
    await frame.getByRole('group', { name: 'Quick destinations' }).waitFor({ state: 'detached', timeout: 5000 });
    const pad = await preview.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pad').trim());
    check('the phone preview follows every change without reloading', pad === '12px' && (await preview.evaluate(() => window.__sameFrame === true)), pad);
    await panel.getByLabel('Minimal is the default').check();
    await frame.getByPlaceholder('Where do you want to go?').waitFor({ timeout: 5000 });
    check('…the layout too', true);
    await panel.getByLabel('Classic is the default').check();
    await page.screenshot({ path: 'screenshots/interface-studio.png' });

    await page.getByRole('tab', { name: 'Map', exact: true }).click();
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    await page.getByRole('button', { name: /Send to the phone app/ }).click();
    await page.getByRole('status').filter({ hasText: 'Sent to the phone app' }).waitFor({ timeout: 20000 });
    const sent = JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8')).viewerInterface;
    check('the published map carries the settings', sent?.layouts.join() === 'classic,minimal' && sent.defaultLayout === 'classic' && sent.density === 'compact' && sent.buttons === 'icons' && !sent.show.quickChips && !sent.show.scaleBar, JSON.stringify(sent));
    await context.close();
  });

  if (existsSync(`${MAPS}/campus.json`)) await Promise.all([
    section('Phone', async () => {
      const { context, page, go, now } = await phone();
      await go('');
      check('phone: Classic, compact, no quick chips, no scale bar', (await seen(page, 'floor-chip')) && (await sizeOf(page)) === '12px' && !(await page.getByRole('group', { name: 'Quick destinations' }).count()) && !(await seen(page, 'scale-bar')));
      await page.screenshot({ path: 'screenshots/interface-home.png' });
      await go(ROUTE);
      const lost = page.getByRole('button', { name: 'I’m lost' });
      check('phone: icons only, still named for screen readers', (await lost.innerText()).trim() === '' && (await lost.boundingBox()).width < 50);
      check('phone: everything to tap is at least 44 px (Classic)', (await tooSmall(page)).length === 0, (await tooSmall(page)).join(', '));
      await page.screenshot({ path: 'screenshots/interface-nav.png' });
      const pickLayout = async (name) => {
        await page.getByTestId('more-button').tap();
        await page.getByTestId('more-display').tap();
        await page.getByTestId('layout-picker').getByRole('radio', { name }).tap();
        await page.getByRole('button', { name: 'Done' }).tap();
      };
      await pickLayout('Minimal');
      await page.getByTestId('floor-chip').waitFor({ state: 'detached', timeout: 5000 });
      check('the visitor switches to Minimal: only the instruction, the buttons and More', !(await seen(page, 'step-list-toggle')) && !(await lost.count()) && (await seen(page, 'more-button')) && (await seen(page, 'instruction')));
      await page.screenshot({ path: 'screenshots/interface-minimal.png' });
      await page.reload();
      await page.locator('[data-sheet]').waitFor();
      check('…kept after a reload', !(await seen(page, 'floor-chip')));
      await page.getByTestId('more-button').tap();
      await page.getByTestId('floor-list').waitFor();
      check('…and everything else is behind More', (await seen(page, 'mode-switch')) && (await seen(page, 'step-list')) && (await seen(page, 'more-lost')) && (await seen(page, 'more-overview')) && (await seen(page, 'more-3d')));
      await page.keyboard.press('Escape');
      await pickLayout('Classic');
      await page.getByTestId('floor-chip').waitFor({ timeout: 5000 });
      check('back to Classic', true);

      await pickLayout('Minimal');
      now.patch = (j) => Object.assign(j.viewerInterface, { layouts: ['classic'], viewerChoices: false });
      await go(ROUTE);
      check('a map that no longer offers Minimal: Classic again, with no message', (await seen(page, 'floor-chip')) && !(await seen(page, 'theme-note')));
      await page.getByTestId('more-button').tap();
      await page.getByTestId('more-display').tap();
      await page.getByTestId('display-settings').waitFor();
      check('…and nothing to choose: no layout, density or text size', !(await seen(page, 'layout-picker')) && !(await seen(page, 'density-picker')) && !(await seen(page, 'text-size')));
      await page.keyboard.press('Escape');
      now.patch = undefined;
      await go(ROUTE);
      check('offered again: the saved choice is back', !(await seen(page, 'floor-chip')));
      now.patch = (j) => (j.viewerThemes.showSettings = false);
      await go(ROUTE);
      check('Display & accessibility hidden: the campus’s layout', await seen(page, 'floor-chip'));
      await context.close();
    }),

    section('Fading', async () => {
      const { context, page, go } = await phone({ patch: (j) => (j.viewerInterface.fadeDelayS = 1), storage: { 'campus-nav:nav-mode': 'walk' }, reducedMotion: 'no-preference' });
      await go(ROUTE);
      const opacity = () => page.locator('.fades').first().evaluate((e) => Number(getComputedStyle(e).opacity));
      const before = await opacity();
      const b = await page.getByRole('button', { name: 'Walk forward (hold)' }).boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.locator('main[data-faded]').waitFor({ timeout: 8000 });
      await page.waitForTimeout(600);
      const walking = await opacity();
      await page.screenshot({ path: 'screenshots/interface-faded.png' });
      await page.mouse.up();
      await page.touchscreen.tap(120, 250);
      await page.waitForTimeout(700);
      check('the map’s buttons fade back while walking and return on a touch', before === 1 && walking < 0.6 && (await opacity()) === 1, `${before} → ${walking} → ${await opacity()}`);
      await context.close();
    }),

    section('Hidden elements', async () => {
      const all = (json, on) => Object.keys(json.viewerInterface.show).forEach((k) => (json.viewerInterface.show[k] = on));
      const { context, page, go, now } = await phone({ patch: (j) => (all(j, false), Object.assign(j.viewerInterface, { buttons: 'labels', instructionText: 'large', sheetStart: 'small' })) });
      await go(ROUTE);
      const ids = ['floor-chip', 'mode-chip', 'compass-button', 'scale-bar', 'next-turn', 'distance-left'];
      const left = [];
      for (const id of ids) if (await seen(page, id)) left.push(id);
      if (await page.getByRole('button', { name: '3D view' }).count()) left.push('3D');
      if (await page.locator('.nav-scrubber').count()) left.push('progress');
      const large = parseFloat(await page.getByTestId('instruction').locator('p').first().evaluate((e) => getComputedStyle(e).fontSize));
      const small = (await page.locator('[data-sheet]').boundingBox()).height;
      await page.getByTestId('sheet-handle').tap();
      await page.getByTestId('step-list-toggle').waitFor({ timeout: 3000 });
      const full = (await page.locator('[data-sheet]').boundingBox()).height;
      check('the sheet starts small and the handle opens it', full > small + 20, `${small} → ${full}`);
      await page.getByTestId('more-button').tap();
      await page.getByTestId('more-sheet').waitFor();
      for (const id of ['more-share', 'more-favourite', 'mode-switch', 'floor-list', 'more-3d']) if (await seen(page, id)) left.push(id);
      check('every optional element hides, from the screen and from More', left.length === 0, left.join(', '));
      now.patch = (j) => (all(j, true), Object.assign(j.viewerInterface, { buttons: 'labels' }));
      await go(ROUTE);
      await page.getByTestId('scale-bar').waitFor({ timeout: 10000 });
      const there = [];
      for (const id of ids) if (!(await seen(page, id))) there.push(id);
      const normal = parseFloat(await page.getByTestId('instruction').locator('p').first().evaluate((e) => getComputedStyle(e).fontSize));
      check('turned on again they all show; large instruction text was larger', there.length === 0 && large > normal, `${there.join(', ')} ${large} vs ${normal}`);
      await page.screenshot({ path: 'screenshots/interface-everything.png' });
      await context.close();
    }),

    section('Minimal everywhere', async () => {
      const { context, page, go } = await phone({ patch: (j) => Object.assign(j.viewerInterface, { defaultLayout: 'minimal', density: 'spacious' }) });
      await go('');
      check('Minimal home: a search bar and More', (await page.getByRole('searchbox').count()) === 1 && (await page.locator('main button').count()) === 1);
      const problems = [];
      const set = (key, value) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
      for (const [mode, look] of [['steps', 'campus'], ['walk', 'dark'], ['auto', 'high-contrast'], ['camera', 'blueprint']]) {
        await set('campus-nav:nav-mode', mode);
        await set('campus-nav:display', JSON.stringify({ themes: { [older.campusId]: look } }));
        await go(ROUTE);
        const text = await page.locator('[data-sheet]').innerText();
        if (!/m to go/.test(text)) problems.push(`${mode}: ${text.slice(0, 60)}`);
        const small = await tooSmall(page);
        if (small.length) problems.push(`${mode}: ${small.join(', ')}`);
        await page.waitForTimeout(600);
        await page.screenshot({ path: `screenshots/interface-minimal-${mode}.png` });
      }
      check('Minimal works in every mode and look, nothing under 44 px', problems.length === 0, problems.join(' | '));
      await context.close();
    }),
  ]);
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
finish('The interface settings reach the phone exactly.');
