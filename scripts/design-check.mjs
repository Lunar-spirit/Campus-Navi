// Design Studio check (needs the Studio on http://localhost:5174 and the viewer on :5180):
// every control reaches the live phone preview, presets look right (phone screenshots of each),
// readability warnings + "Fix for me", custom room kinds, undo/redo, autosave, theme files, and the
// chosen look showing in the phone app after "Send to the phone app".
import { chromium } from 'playwright';
import { browserArgs } from './servers.mjs';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const STUDIO = process.env.STUDIO_URL ?? 'http://localhost:5174/';
const VIEWER = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const MAPS = 'apps/viewer/public/maps';
const PRESETS = ['Light', 'Dark', 'High contrast (light)', 'Pastel', 'Game', 'Minimal', 'Blueprint', 'Sepia paper', 'Colour-blind safe'];
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(detail).slice(0, 400) });
mkdirSync('screenshots', { recursive: true });
// Leave public/maps exactly as it was (the check publishes into it).
const savedMaps = existsSync(MAPS) ? Object.fromEntries(readdirSync(MAPS).map((f) => [f, readFileSync(`${MAPS}/${f}`)])) : null;
rmSync(MAPS, { recursive: true, force: true });

const browser = await chromium.launch({ args: browserArgs });
// Tall enough that the phone frame is shown at 100 %, so iframe screenshots are true 375 × 812.
const context = await browser.newContext({ viewport: { width: 1500, height: 1080 }, acceptDownloads: true });
await context.addInitScript(() => {
  if (location.port === '5174' && !sessionStorage.getItem('design-check-started')) {
    localStorage.removeItem('campus-studio:doc');
    sessionStorage.setItem('design-check-started', '1');
    sessionStorage.setItem('campus-studio:mode', 'design');
  }
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
page.on('frameattached', () => {});

const at = (obj, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), obj);
const frame = async () => {
  for (let i = 0; i < 300; i++) {
    const fr = page.frames().find((x) => x.url().includes('preview=1'));
    if (fr && (await fr.evaluate(() => !!window.__campusTheme).catch(() => false))) return fr;
    await page.waitForTimeout(50);
  }
  throw new Error('The phone preview did not start');
};
const viewerTheme = async () => (await frame()).evaluate(() => window.__campusTheme);
const studioTheme = () => page.evaluate(() => window.__studioDoc.theme ?? null);
const waitPreviewReady = async () => {
  const f = await frame();
  await f.waitForFunction(() => window.__map?.getStyle()?.layers.length > 3 && document.querySelector('.room-label'), null, { timeout: 20000 });
  return f;
};

await page.goto(STUDIO);
await page.getByRole('tab', { name: 'Design' }).click();
let f = await waitPreviewReady();
check('Design tab shows the real phone app walking a demo route', await f.evaluate(() => location.pathname === '/nav' && !!document.querySelector('[aria-label="Floor map"]')));
const d0 = await f.evaluate(() => window.__map && window.__map.getCenter().toArray().join());
await page.waitForTimeout(1500);
const d1 = await f.evaluate(() => window.__map.getCenter().toArray().join());
check('the demo route plays by itself', d0 !== d1, `${d0} → ${d1}`);

// 1. Every control changes the preview instantly.
await page.evaluate(() => document.querySelectorAll('details[data-group]').forEach((d) => (d.open = true)));
const controls = await page.$$eval('[data-path]', (els) => els.map((e) => ({ path: e.dataset.path, kind: e.dataset.kind })));
// Work per change = the Studio's (input event → theme sent) + the phone app's (theme received → map
// restyled). The hop between them is the browser's; under this test's software GPU it can queue
// behind drawing, which real Chrome with a GPU doesn't.
await page.evaluate(() => document.addEventListener('input', () => (window.__inputAt = Date.now()), true));
const failedControls = [];
const delays = [];
for (const { path, kind } of controls) {
  const wrap = page.locator(`[data-path="${path}"]`);
  const before = at(await studioTheme(), path) ?? at(await viewerTheme(), path);
  let expected;
  if (kind === 'color') {
    // A linked colour ("theme:…") shows its source, which this loop has already set to the first colour: type another.
    expected = before === '#13579b' || String(before).startsWith('theme:') ? '#2468ac' : '#13579b';
    await wrap.locator('input[aria-label$="(text)"]').fill(expected);
  } else if (kind === 'number') {
    const n = Number(before);
    const box = wrap.locator('input[aria-label$="(number)"]');
    const range = wrap.locator('input[type=range]');
    const max = Number(await range.getAttribute('max'));
    const step = Math.max(Number(await range.getAttribute('step')), 0.05);
    expected = +(n + step <= max ? n + step : n - step).toFixed(4);
    if (path === 'labels.fontWeight') expected = n >= 900 ? 800 : n + 100;
    await box.fill(String(expected));
  } else if (kind === 'boolean') {
    expected = !before;
    await wrap.getByRole('checkbox').click();
  } else if (kind === 'text') {
    expected = `${before} 2`;
    await wrap.getByRole('textbox').fill(expected);
  } else if (kind === 'font') {
    const options = await wrap.locator('select option').evaluateAll((os) => os.map((o) => o.value));
    expected = options.find((v) => v !== before && v !== '__custom');
    await wrap.locator('select').selectOption(expected);
  } else if (kind === 'shadow') {
    expected = before === 'none' ? '0 0 0 2px #000000' : 'none';
    await wrap.locator('input[aria-label$="(CSS)"]').fill(expected);
  } else if (kind === 'dash') {
    expected = [before[0] + 1, before[1]];
    await wrap.getByRole('spinbutton').first().fill(String(expected[0]));
  }
  let got;
  for (let i = 0; i < 40; i++) {
    got = at(await viewerTheme(), path);
    if (JSON.stringify(got) === JSON.stringify(expected)) break;
    await page.waitForTimeout(25);
  }
  if (JSON.stringify(got) !== JSON.stringify(expected)) failedControls.push(`${path}: wanted ${JSON.stringify(expected)}, preview has ${JSON.stringify(got)}`);
  else {
    const fr = await frame();
    await fr.waitForFunction(() => window.__restyledAt >= window.__themeReceivedAt, null, { timeout: 3000 }).catch(() => {});
    const studioMs = await page.evaluate(() => window.__previewSentAt - window.__inputAt);
    const viewerMs = await fr.evaluate(() => window.__restyledAt - window.__themeReceivedAt);
    delays.push({ path, ms: Math.round(studioMs + viewerMs), studioMs, viewerMs: Math.round(viewerMs) });
  }
}
delays.sort((a, b) => a.ms - b.ms);
const median = delays[Math.floor(delays.length / 2)]?.ms ?? 0;
const worst = delays.at(-1);
check(`all ${controls.length} controls reach the preview`, controls.length >= 80 && failedControls.length === 0, failedControls.join('; '));
// Timed through this test's own polling on a software-rendered browser, so real phones are faster.
check(`...instantly (work per change: typical ${median} ms, slowest ${worst?.ms} ms)`, median <= 50 && worst?.ms <= 200, JSON.stringify(worst));

// The map really redraws (not just the data): route colour and panel colours.
await page.locator('[data-path="route.color"] input[aria-label$="(text)"]').fill('#ff00aa');
await page.waitForTimeout(200);
const paint = await f.evaluate(() => window.__map.getPaintProperty('route-line', 'line-color'));
check('route colour changes on the map itself', paint === '#ff00aa', paint);
await page.locator('[data-path="ui.primary"] input[aria-label$="(text)"]').fill('#008855');
await page.waitForTimeout(100);
const cssPrimary = await f.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-primary').trim());
check('panel colours change in the phone app', cssPrimary === '#008855', cssPrimary);
const sameMap = await f.evaluate(() => {
  window.__mapBefore ??= window.__map;
  return true;
});
await page.locator('[data-path="map.floor"] input[aria-label$="(text)"]').fill('#fafafa');
await page.waitForTimeout(150);
check('restyling keeps the same map (no reload, no camera jump)', sameMap && (await f.evaluate(() => window.__mapBefore === window.__map)));

// 2. Undo / redo (merged edits) and autosave.
const beforeUndo = (await studioTheme()).map.floor;
await page.locator('body').click({ position: { x: 5, y: 600 } });
await page.keyboard.press('Control+z');
await page.waitForTimeout(150);
const afterUndo = (await studioTheme()).map.floor;
check('undo takes back the last design change', beforeUndo === '#fafafa' && afterUndo !== '#fafafa', `${beforeUndo} → ${afterUndo}`);
check('...and the preview follows', (await viewerTheme()).map.floor === afterUndo);
await page.keyboard.press('Control+y');
await page.waitForTimeout(150);
check('redo puts it back', (await studioTheme()).map.floor === '#fafafa');

// 3. Readability warnings and "Fix for me".
await page.getByRole('button', { name: 'Reset to default' }).click();
await page.locator('[data-path="ui.textMuted"] input[aria-label$="(text)"]').fill('#d4d4d4');
await page.locator('[data-path="labels.fontSizePx"] input[aria-label$="(number)"]').fill('8');
await page.waitForTimeout(100);
const warnings = await page.getByTestId('readability').innerText();
check('grey-on-white text is flagged', /Hard to read: grey text/.test(warnings), warnings);
check('tiny labels are flagged', /tiny/.test(warnings), warnings);
await page.screenshot({ path: 'screenshots/design-1-warnings.png' });
await page.locator('[data-issue="ui-muted"]').getByRole('button', { name: 'Fix for me' }).click();
await page.waitForTimeout(100);
check('"Fix for me" fixes one warning', (await page.locator('[data-issue="ui-muted"]').count()) === 0 && (await page.locator('[data-issue="labels-size"]').count()) === 1);
await page.locator('[data-path="route.color"] input[aria-label$="(text)"]').fill('#bfd7ff'); // same as classrooms
await page.waitForTimeout(100);
check('route colour too close to the rooms is flagged', (await page.locator('[data-issue="route-colour"]').count()) === 1);
await page.getByRole('button', { name: 'Fix all for me' }).click();
await page.waitForTimeout(150);
check('"Fix all for me" clears every warning', (await page.getByTestId('readability').innerText()).includes('Everything is easy to read'));

// 4. Custom room kind with an icon.
await page.getByLabel('New room kind').fill('Gym');
await page.getByRole('button', { name: 'Add kind' }).click();
await page.getByLabel('Gym icon', { exact: true }).selectOption('🏀');
await page.waitForTimeout(150);
const gym = (await viewerTheme()).rooms.types.gym;
check('a new room kind (Gym 🏀) reaches the preview', gym?.icon === '🏀' && gym?.name === 'Gym', JSON.stringify(gym));
await page.getByLabel('Restroom icon', { exact: true }).selectOption('');
await page.waitForTimeout(200);
const wcLabel = await f.evaluate(() => [...document.querySelectorAll('.room-label')].map((l) => l.textContent).find((t) => t.includes('WC')));
check('room icons follow the theme on the map labels', wcLabel && !wcLabel.includes('🚻'), wcLabel);

// 5. Autosave: reload keeps the look.
await page.waitForTimeout(600);
await page.reload();
await page.getByRole('tab', { name: 'Design' }).waitFor();
const kept = await studioTheme();
check('the look is saved with the campus (survives a reload)', kept?.rooms.types.gym?.name === 'Gym');
f = await waitPreviewReady();
check('the preview gets the saved look after a reload', (await viewerTheme()).rooms.types.gym?.icon === '🏀');

// 6. Theme file export → reset → import.
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export theme' }).click()]);
const themePath = 'screenshots/.exported.theme.json';
await dl.saveAs(themePath);
const exported = JSON.parse(readFileSync(themePath, 'utf8'));
check('export theme downloads the whole look', exported.rooms?.types?.gym?.icon === '🏀', dl.suggestedFilename());
await page.getByRole('button', { name: 'Reset to default' }).click();
await page.getByLabel('Import theme').setInputFiles(themePath);
await page.waitForFunction(() => window.__studioDoc.theme?.rooms.types.gym, null, { timeout: 5000 }).catch(() => {});
check('import theme brings it back', (await studioTheme()).rooms.types.gym?.icon === '🏀');
writeFileSync(themePath, JSON.stringify({ fading: { opacity: 5 } }));
await page.getByLabel('Import theme').setInputFiles(themePath);
const importError = await page.getByRole('alert').innerText();
check('a broken theme file is refused with a reason', /fading\.opacity/.test(importError), importError);
rmSync(themePath, { force: true });

// 7. Every preset: checked in the Studio, then photographed at phone size (375 × 812) walking in 2D
// and 3D, and choosing a room. The photos use a plain page around the preview frame, fed the
// preset by the same messages the Studio sends.
const previewSrc = await page.locator('iframe[title="Phone preview"]').getAttribute('src');
const navUrl = previewSrc.replace('&3d=1', '');
const homeUrl = `${new URL(VIEWER).origin}/?preview=1`;
const harness = await context.newPage();
await harness.setViewportSize({ width: 375, height: 812 });
harness.on('pageerror', (e) => errors.push(`phone shot: ${e.message}`));
const phoneShot = async (theme, url, file, settleMs) => {
  await harness.goto(`${STUDIO}__publish`); // any plain page on the Studio's address (answers "POST only")
  await harness.setContent(
    `<body style="margin:0;overflow:hidden"><iframe src="${url}" style="border:0;width:375px;height:812px;display:block"></iframe><script>
      const theme = ${JSON.stringify(theme)};
      addEventListener('message', (e) => { if (e.data && e.data.type === 'campus-nav:preview-ready') e.source.postMessage({ type: 'campus-nav:preview-init', theme }, '${new URL(url).origin}'); });
    </script></body>`,
  );
  let fr;
  for (let i = 0; i < 300 && !fr; i++) {
    const c = harness.frames().find((x) => x.url().includes('preview=1'));
    if (c && (await c.evaluate(() => !!(window.__map?.getStyle()?.layers.length > 3 && document.querySelector('.room-label'))).catch(() => false))) fr = c;
    else await harness.waitForTimeout(50);
  }
  await harness.waitForTimeout(settleMs);
  const shown = await fr.evaluate(() => window.__campusTheme.name);
  await harness.screenshot({ path: file });
  return shown;
};
const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
for (const name of PRESETS) {
  await page.getByRole('button', { name, exact: true }).click();
  await page.waitForTimeout(250);
  const t = await viewerTheme();
  const want = await studioTheme();
  check(`${name}: preview shows the preset`, JSON.stringify(t) === JSON.stringify(want) && t.name === name);
  check(`${name}: no readability warnings`, (await page.getByTestId('readability').innerText()).includes('Everything is easy to read'));
  const shots = [
    await phoneShot(want, navUrl, `screenshots/design-preset-${slug(name)}-2d.png`, 3200),
    await phoneShot(want, `${navUrl}&3d=1`, `screenshots/design-preset-${slug(name)}-3d.png`, 3200),
    await phoneShot(want, homeUrl, `screenshots/design-preset-${slug(name)}-home.png`, 600),
  ];
  check(`${name}: phone screenshots (2D, 3D, choosing a room)`, shots.every((n) => n === name), shots.join());
}
await harness.close();

// 8. The chosen look on the phone after "Send to the phone app".
// a) No finished floor yet: the look alone (sample floor shown in it).
await page.getByRole('button', { name: 'Game', exact: true }).click();
await page.getByRole('button', { name: 'Send to the phone app (this computer)' }).click();
await page.getByText(/Sent this look/).waitFor();
check('send without a finished floor writes the look', existsSync(`${MAPS}/theme.json`) && !existsSync(`${MAPS}/campus.json`));
const phone = await context.newPage();
await phone.setViewportSize({ width: 375, height: 812 });
phone.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
const phoneLook = async (url) => {
  await phone.goto(url);
  await phone.waitForFunction(() => window.__map?.getStyle()?.layers.length > 3 && window.__campusTheme, null, { timeout: 20000 });
  await phone.waitForTimeout(500);
  return phone.evaluate(() => ({ name: window.__campusTheme.name, route: window.__map.getPaintProperty('route-line', 'line-color'), primary: getComputedStyle(document.documentElement).getPropertyValue('--ui-primary').trim() }));
};
const game = await studioTheme();
let look = await phoneLook(`${VIEWER}nav?from=B1-F2-R201&to=B1-F2-R214`);
check('the phone app shows the Game look', look.name === 'Game' && look.route === game.route.color && look.primary === game.ui.primary, JSON.stringify(look));
await phone.screenshot({ path: 'screenshots/design-on-phone-sample.png' });

// b) With a finished floor (the sample floor opened in the Studio): campus.json carries the look.
await page.getByRole('tab', { name: 'Map' }).click();
await page.getByRole('tab', { name: 'Files' }).click();
await page.getByLabel('Open map files').setInputFiles(['packages/core/samples/sample-floor.json', 'packages/core/samples/sample-campus.json']);
await page.getByText('Opened sample-floor.json').waitFor();
await page.getByRole('tab', { name: 'Design' }).click();
await page.getByText('Your floor', { exact: true }).waitFor({ timeout: 10000 });
check('the preview switches to your own floor once it passes Check', true);
check('opening a campus.json brings its look (with its own room kind)', (await studioTheme())?.rooms.types.utility?.icon === '⚡');
await page.getByRole('button', { name: 'Pastel', exact: true }).click();
await page.getByRole('button', { name: 'Send to the phone app (this computer)' }).click();
await page.getByText(/Sent your map and this look/).waitFor();
const campusJson = JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8'));
check('campus.json carries the look (only what differs from the default)', campusJson.theme?.name === 'Pastel' && !('camera' in campusJson.theme) && !existsSync(`${MAPS}/theme.json`), JSON.stringify(campusJson.theme).slice(0, 120));
look = await phoneLook(`${VIEWER}nav?from=B1-F2-R201&to=B1-F2-R214`);
check('the phone app shows the Pastel look on the published floor', look.name === 'Pastel' && look.route === '#7c3aed', JSON.stringify(look));
await phone.screenshot({ path: 'screenshots/design-on-phone-published.png' });
await page.screenshot({ path: 'screenshots/design-2-studio.png' });

rmSync(MAPS, { recursive: true, force: true });
if (savedMaps) {
  mkdirSync(MAPS, { recursive: true });
  for (const [file, data] of Object.entries(savedMaps)) writeFileSync(`${MAPS}/${file}`, data);
}

await browser.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  (${r.detail})`}`);
const realErrors = errors.filter((e) => !/xr-spatial-tracking|vibrate/.test(e));
if (realErrors.length) console.log('Page errors:\n' + realErrors.join('\n'));
if (results.some((r) => !r.ok) || realErrors.length) process.exitCode = 1;
