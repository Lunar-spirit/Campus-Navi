// Viewer display options, Studio → phone (npm run check:themes). Starts its own Studio (5198) and viewer
// (5199, reading /maps/). In the Studio: opens a campus published before these options (phones show only the
// campus look, no picker), allows 5 looks with every high-contrast look unticked (a note, not a block), sets
// the default, duplicates a look into a custom one and edits it, then sends the map to the phone app. On the
// phone (375 × 812): Display & accessibility shows exactly those 5; picking one restyles the map and the app at
// once and stays after a reload; a look the next map no longer offers falls back to the default with a note
// shown once; with "Follow phone's light/dark setting" the phone's dark / light setting (and prefers-contrast)
// decide until the visitor picks. Then theme choice off and text size hidden: no picker, only the other
// options, a saved larger text dropped with a note once. Then the whole section hidden: no Display &
// accessibility button or link, yet the phone's dark mode and text size still apply. Maps already in
// public/maps are put back afterwards. Screenshots: screenshots/themes-*.png.
import { chromium } from 'playwright';
import { openMore, pressInMore } from './phone-ui.mjs';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { browserArgs, checklist, serve, stopServers } from './servers.mjs';

const STUDIO_PORT = 5198;
const VIEWER_PORT = 5199;
const STUDIO = `http://127.0.0.1:${STUDIO_PORT}/`;
const VIEWER = `http://127.0.0.1:${VIEWER_PORT}/`;
const MAPS = 'apps/viewer/public/maps';
const SAMPLES = resolve('packages/core/samples');
const floorFiles = ['sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'];
const FIVE = ['ocean', 'forest', 'sunset', 'sepia', 'blueprint'];
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });
const savedMaps = existsSync(MAPS) ? Object.fromEntries(readdirSync(MAPS).map((f) => [f, readFileSync(`${MAPS}/${f}`)])) : null;

// The sample campus as an older map: no viewer theme settings.
const tmp = mkdtempSync(join(tmpdir(), 'themes-check-'));
const older = JSON.parse(readFileSync(join(SAMPLES, 'sample-campus.json'), 'utf8'));
delete older.viewerThemes;
writeFileSync(join(tmp, 'sample-campus.json'), JSON.stringify(older));

const noCloud = { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' };
await serve('viewer', VIEWER_PORT, noCloud);
await serve('studio', STUDIO_PORT, { ...noCloud, VITE_VIEWER_URL: VIEWER });
const browser = await chromium.launch({ args: browserArgs });
const errors = [];

try {
  // ───────────── Studio ─────────────
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => {
    if (!sessionStorage.getItem('themes-check-started')) {
      localStorage.clear();
      localStorage.setItem('campus-studio:guide', 'closed');
      indexedDB.deleteDatabase('campus-studio');
      sessionStorage.setItem('themes-check-started', '1');
    }
    window.confirm = () => true;
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
  await page.goto(STUDIO);
  await page.waitForSelector('.studio-map');
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  const project = () => page.evaluate(() => window.__studioDoc.project);
  const send = async () => {
    await page.getByRole('tab', { name: 'Map', exact: true }).click().catch(() => {});
    await tab('Files');
    await page.getByRole('button', { name: /Send to the phone app/ }).click();
    await page.getByRole('status').filter({ hasText: 'Sent to the phone app' }).waitFor({ timeout: 20000 });
    return JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8'));
  };

  await tab('Files');
  await page.getByLabel('Open map files').setInputFiles([join(tmp, 'sample-campus.json'), ...floorFiles.map((f) => join(SAMPLES, f))]);
  await page.getByText(/^Opened/).first().waitFor({ timeout: 15000 });
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  const panel = page.getByTestId('viewer-themes');
  await panel.waitFor();
  const offeredText = () => page.getByTestId('offered-count').innerText();
  check('an older map shows only the campus look: no theme picker on phones', /no theme picker/i.test(await offeredText()) && (await project()).viewerThemes === undefined, await offeredText());
  check('the master switches start on', (await page.getByTestId('show-display-settings').isChecked()) && (await page.getByTestId('theme-choice').isChecked()));
  check('the list shows every look with a thumbnail (campus + 15 built-in)', (await panel.locator('li[data-viewer-theme] img').count()) === 16);
  const box = (id) => panel.locator(`li[data-viewer-theme="${id}"] input[type=checkbox]`);
  check('no look is locked: High contrast and Dark are unticked and can be ticked', (await Promise.all(['dark', 'high-contrast', 'high-contrast-dark'].map(async (id) => !(await box(id).isChecked()) && (await box(id).isEnabled())))).every(Boolean));
  check('the last ticked look can’t be unticked (phones need one)', await box('campus').isDisabled());

  // Allow 5 looks, make Ocean the default, then stop offering the campus look.
  for (const id of FIVE) await box(id).check();
  await page.getByTestId('default-theme').selectOption('ocean');
  await box('campus').uncheck();
  let p = await project();
  check('5 looks allowed, Ocean is the default', JSON.stringify([...p.viewerThemes.allowed].sort()) === JSON.stringify([...FIVE].sort()) && p.viewerThemes.default === 'ocean', JSON.stringify(p.viewerThemes));
  check('the default can be unticked like any other look', await box('ocean').isEnabled());
  const hcNote = page.getByTestId('no-high-contrast-note');
  check('no high-contrast look ticked: a gentle note, not a block', (await hcNote.isVisible()) && /Some users with low vision rely on these\./.test(await hcNote.innerText()));
  check('the default list offers only ticked looks', JSON.stringify((await page.getByTestId('default-theme').locator('option').evaluateAll((o) => o.map((x) => x.value))).sort()) === JSON.stringify([...FIVE].sort()));
  await panel.screenshot({ path: 'screenshots/themes-studio-panel.png' });

  // Duplicate Night into a custom look and edit it with the usual controls (not offered yet).
  await panel.getByRole('button', { name: 'Duplicate Night (OLED black)' }).click();
  await page.getByTestId('editing-look').waitFor();
  check('a duplicate opens for editing', /custom look/i.test(await page.getByTestId('editing-look').innerText()));
  await page.getByLabel('Custom look name').fill('Night shift');
  await page.locator('details[data-group="route"]').evaluate((d) => (d.open = true));
  const routeColour = page.locator('[data-path="route.color"] input[type=text], [data-path="route.color"] input:not([type])').first();
  await routeColour.fill('#ff3b30');
  await routeColour.press('Enter');
  await page.waitForTimeout(300);
  p = await project();
  const custom = p.customThemes?.[0];
  check('the custom look is saved with its own name and route colour', custom?.name === 'Night shift' && custom.theme.route?.color === '#ff3b30' && custom.dark === true, JSON.stringify(custom)?.slice(0, 200));
  const customId = custom?.id;
  check('the campus look is untouched', (await page.evaluate(() => window.__studioDoc.theme?.route?.color ?? null)) !== '#ff3b30');
  await page.getByTestId('editing-look').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'screenshots/themes-studio-custom.png' });
  await page.getByRole('button', { name: 'Back to the campus look' }).click();

  let campus = await send();
  check('campus.json carries the 5 looks and the default (custom look not offered, so not published)', JSON.stringify([...campus.viewerThemes.allowed].sort()) === JSON.stringify([...FIVE].sort()) && campus.viewerThemes.default === 'ocean' && campus.viewerThemes.custom.length === 0, JSON.stringify(campus.viewerThemes));

  // ───────────── Phone ─────────────
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  await phone.addInitScript(() => {
    if (!sessionStorage.getItem('phone-started')) {
      localStorage.clear();
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
      localStorage.setItem('campus-nav:nav-mode', 'walk');
      sessionStorage.setItem('phone-started', '1');
    }
  });
  const ph = await phone.newPage();
  ph.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  const NAV = `${VIEWER}nav?from=B1-F2-R201&to=B1-F2-R214`;
  const look = () => ph.evaluate(() => ({ name: window.__look?.name, sheet: getComputedStyle(document.documentElement).getPropertyValue('--ui-sheet').trim(), route: window.__map?.getLayer('route-line') ? window.__map.getPaintProperty('route-line', 'line-color') : null }));
  const openSettings = async () => {
    await pressInMore(ph, 'display');
    await ph.getByTestId('display-settings').waitFor();
  };
  const tiles = () => ph.locator('[data-testid="theme-picker"] [data-theme-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-theme-id')));
  const checked = () => ph.locator('[data-testid="theme-picker"] [aria-checked="true"]').getAttribute('data-theme-id');
  const lookIs = (name) => ph.waitForFunction((n) => window.__look?.name === n, name, { timeout: 5000 }).then(() => true, () => false);
  const waitMap = () => ph.waitForFunction(() => !!window.__map?.getLayer('route-line'), null, { timeout: 30000 });

  await ph.goto(NAV);
  await waitMap();
  await ph.waitForTimeout(600);
  let l = await look();
  check('phone: the default look (Ocean) shows before anything is picked', l.name === 'Ocean', JSON.stringify(l));
  await openSettings();
  const shown = await tiles();
  check('phone: exactly the 5 allowed looks', JSON.stringify([...shown].sort()) === JSON.stringify([...FIVE].sort()), shown.join());
  check('phone: text size, reduce motion and high contrast are there too', (await ph.getByTestId('text-size').count()) === 1 && (await ph.getByTestId('switch-motion').count()) === 1 && (await ph.getByTestId('switch-contrast').count()) === 1);
  check('phone: no “Automatic” without the light/dark pair, Ocean marked', !shown.includes('auto') && (await checked()) === 'ocean');
  check('phone: every look has a thumbnail', (await ph.locator('[data-testid="theme-picker"] [data-theme-id] img').count()) === shown.length);
  await ph.screenshot({ path: 'screenshots/themes-phone-settings.png' });

  // Pick Sunset: the map and the app restyle at once (no reload), smoothly.
  const before = await look();
  const reloads = await ph.evaluate(() => performance.getEntriesByType('navigation').length);
  await ph.locator('[data-theme-id="sunset"]').click();
  const switching = await ph.evaluate(() => document.documentElement.classList.contains('theme-switching'));
  await ph.waitForTimeout(500);
  l = await look();
  check('phone: picking Sunset restyles the app and the map at once', l.name === 'Sunset' && l.sheet === '#fffaf6' && l.route === '#5b21b6' && before.route !== l.route, JSON.stringify(l));
  check('phone: colours glide (transition) and the page did not reload', switching && (await ph.evaluate(() => performance.getEntriesByType('navigation').length)) === reloads);
  check('phone: Sunset is marked as chosen', (await checked()) === 'sunset');
  await ph.screenshot({ path: 'screenshots/themes-phone-picked.png' });
  await ph.getByRole('button', { name: 'Done' }).click();
  await ph.waitForTimeout(400);
  await ph.screenshot({ path: 'screenshots/themes-phone-sunset-nav.png' });
  await ph.reload();
  await waitMap();
  l = await look();
  check('phone: the choice stays after reopening', l.name === 'Sunset' && l.route === '#5b21b6', JSON.stringify(l));

  // A new map no longer offers Sunset: back to the default with a note, shown once.
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await box('sunset').uncheck();
  campus = await send();
  check('Sunset is no longer offered in campus.json', !campus.viewerThemes.allowed.includes('sunset'));
  await ph.reload();
  await waitMap();
  const note = ph.getByTestId('theme-note');
  await note.waitFor({ timeout: 10000 });
  check('phone: a short note says Sunset is gone', /no longer offers “Sunset”.*default/.test(await note.innerText()), await note.innerText());
  l = await look();
  check('phone: back to the campus default (Ocean)', l.name === 'Ocean', JSON.stringify(l));
  await ph.waitForTimeout(1500);
  await ph.screenshot({ path: 'screenshots/themes-phone-fallback-note.png' });
  await note.getByRole('button', { name: 'OK' }).click();
  await ph.reload();
  await waitMap();
  await ph.waitForTimeout(500);
  check('phone: the note is shown only once', (await ph.getByTestId('theme-note').count()) === 0);

  // Follow the phone's light/dark setting: Forest by day, a custom look by night.
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await box(customId).check();
  await page.getByLabel("Follow phone's light/dark setting").check();
  await page.getByLabel('Light look').selectOption('forest');
  await page.getByLabel('Dark look').selectOption(customId);
  campus = await send();
  check('campus.json: the pair and the custom look are published', campus.viewerThemes.followPhone?.light === 'forest' && campus.viewerThemes.followPhone?.dark === customId && campus.viewerThemes.custom[0]?.name === 'Night shift', JSON.stringify(campus.viewerThemes.followPhone));
  await ph.emulateMedia({ colorScheme: 'dark' });
  await ph.reload();
  await waitMap();
  await ph.waitForTimeout(400);
  l = await look();
  check('phone (dark setting, nothing picked): the dark look of the pair', l.name === 'Night shift' && l.route === '#ff3b30', JSON.stringify(l));
  await ph.emulateMedia({ colorScheme: 'light' });
  check('phone switched to light: the light look follows at once', await lookIs('Forest'), JSON.stringify(await look()));
  await openSettings();
  check('phone: “Automatic (follow phone)” is offered and marked', (await tiles()).includes('auto') && (await checked()) === 'auto');
  await ph.screenshot({ path: 'screenshots/themes-phone-automatic.png' });
  await ph.locator('[data-theme-id="blueprint"]').click();
  await ph.waitForTimeout(300);
  await ph.emulateMedia({ colorScheme: 'dark' });
  await ph.waitForTimeout(500);
  check('phone: a picked look stays whatever the phone’s setting', (await look()).name === 'Blueprint');
  await ph.locator('[data-theme-id="auto"]').click();
  check('phone: back to Automatic follows the phone again', await lookIs('Night shift'));
  await ph.getByRole('button', { name: 'Done' }).click();

  // prefers-contrast: more, nothing picked → a high-contrast look matching the phone.
  await ph.evaluate(() => localStorage.setItem('campus-nav:display', JSON.stringify({ themes: {} })));
  await ph.emulateMedia({ colorScheme: 'dark', contrast: 'more' });
  await ph.reload();
  await waitMap();
  check('phone asking for more contrast (dark): High contrast (dark)', await lookIs('High contrast (dark)'), (await look()).name);
  await ph.emulateMedia({ colorScheme: 'light', contrast: 'more' });
  check('…and light: High contrast (light)', await lookIs('High contrast (light)'), (await look()).name);
  await ph.screenshot({ path: 'screenshots/themes-phone-more-contrast.png' });

  // Theme choice off and text size hidden: no picker, only the other options; a saved larger text goes (note once).
  await ph.evaluate(() => localStorage.setItem('campus-nav:display', JSON.stringify({ themes: {}, text: 'largest' })));
  await ph.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await page.getByTestId('theme-choice').uncheck();
  await page.getByTestId('option-largeText').uncheck();
  check('Studio: with theme choice off it says so', /no theme picker/i.test(await offeredText()), await offeredText());
  campus = await send();
  check('campus.json: theme choice off, text size hidden', campus.viewerThemes.themeChoice === false && campus.viewerThemes.options.largeText === false && campus.viewerThemes.showSettings === true, JSON.stringify(campus.viewerThemes.options));
  await ph.reload();
  await waitMap();
  await note.waitFor({ timeout: 10000 });
  check('phone: a note says larger text is gone', /no longer offers larger text/.test(await note.innerText()), await note.innerText());
  check('phone: text back to normal size', (await ph.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--text-scale').trim())) === '1');
  check('phone: the default look (light side of the pair) shows', await lookIs('Forest'), (await look()).name);
  await ph.screenshot({ path: 'screenshots/themes-phone-option-note.png' });
  await note.getByRole('button', { name: 'OK' }).click();
  await openSettings();
  check('phone: no theme picker, no text size; high contrast and reduce motion stay', (await ph.getByTestId('theme-picker').count()) === 0 && (await ph.getByTestId('text-size').count()) === 0 && (await ph.getByTestId('switch-contrast').count()) === 1 && (await ph.getByTestId('switch-motion').count()) === 1);
  await ph.screenshot({ path: 'screenshots/themes-phone-no-choice.png' });
  await ph.getByRole('button', { name: 'Done' }).click();
  await ph.reload();
  await waitMap();
  await ph.waitForTimeout(500);
  check('phone: that note too is shown only once', (await ph.getByTestId('theme-note').count()) === 0);

  // The whole section hidden: no Display & accessibility anywhere, the phone's own settings still apply.
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await page.getByTestId('show-display-settings').uncheck();
  check('Studio: the inner switches are off limits while the section is hidden', await page.getByTestId('theme-choice').isDisabled());
  await panel.screenshot({ path: 'screenshots/themes-studio-hidden.png' });
  campus = await send();
  check('campus.json: section hidden', campus.viewerThemes.showSettings === false);
  await ph.emulateMedia({ colorScheme: 'dark' });
  const cdp = await phone.newCDPSession(ph);
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 20, fixed: 16 } }); // the phone's own larger text
  await ph.reload();
  await waitMap();
  await ph.waitForTimeout(500);
  await openMore(ph);
  check('phone: no Display & accessibility in More', (await ph.getByTestId('more-display').count()) === 0);
  await ph.keyboard.press('Escape');
  check('phone (dark mode): the dark look of the pair', await lookIs('Night shift'), (await look()).name);
  check('phone: its own text size still applies (root 20 px)', (await ph.evaluate(() => getComputedStyle(document.documentElement).fontSize)) === '20px', await ph.evaluate(() => getComputedStyle(document.documentElement).fontSize));
  await ph.screenshot({ path: 'screenshots/themes-phone-hidden-nav.png' });
  await ph.goto(VIEWER);
  await ph.waitForSelector('input[type=search]', { timeout: 30000 }).catch(() => {});
  await ph.waitForTimeout(800);
  await openMore(ph);
  check('phone: no Display & accessibility link on the home screen either', (await ph.getByRole('button', { name: /Display (&|and) accessibility/ }).count()) === 0);
  await ph.keyboard.press('Escape');
  await ph.screenshot({ path: 'screenshots/themes-phone-hidden-home.png' });
  await ph.goto(`${VIEWER}dev/info`);
  await ph.getByTestId('info-display').waitFor({ timeout: 15000 });
  check('/dev/info shows the display settings in effect', (await ph.getByTestId('info-display-section').innerText()) === 'hidden' && /Night shift/.test(await ph.getByTestId('info-display-look').innerText()), await ph.getByTestId('info-display-look').innerText());
  await ph.getByTestId('info-display').screenshot({ path: 'screenshots/themes-dev-info.png' });
  check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
  await phone.close();
} finally {
  await browser.close();
  stopServers();
  rmSync(tmp, { recursive: true, force: true });
  rmSync(MAPS, { recursive: true, force: true });
  if (savedMaps) {
    mkdirSync(MAPS, { recursive: true });
    for (const [file, data] of Object.entries(savedMaps)) writeFileSync(`${MAPS}/${file}`, data);
  }
}
finish('Themes check passed: 5 looks allowed with a default (high contrast unticked: a note, not a block), exactly those on the phone, picked looks apply at once and stay, fallback notes once, phone light/dark and contrast respected; theme choice off shows only the other options; the hidden section leaves no entry but the phone’s dark mode and text size still apply.');
