// The phone keyboard and the map (npm run check:keyboard). Starts its own viewer on 5202 with the sample campus.
// Opens and closes a simulated keyboard (40% of the screen) on the home, search and navigation screens, in both
// ways phones do it: the page gets shorter (Android Chrome with interactive-widget=resizes-content), or only the
// visible part does (iPhone, older Android). The map must keep its zoom, centre, bearing and pitch, results must
// be readable above the keyboard, and the normal sheet must come back with the search bar. Also: the floor fills
// the free part of the screen in 2D and 3D, can't be zoomed out to a speck, and rotating the phone keeps the view.
// Phone screenshots: screenshots/keyboard-*.png (SHOTS=before writes keyboard-before-*.png).
import { chromium } from 'playwright';
import { pickFloor } from './phone-ui.mjs';
import { mkdirSync } from 'node:fs';
import { browserArgs, checklist, serve, stopServers } from './servers.mjs';

const PORT = 5202;
const BASE = `http://127.0.0.1:${PORT}/`;
const W = 375;
const H = 812;
const KEYBOARD = Math.round(H * 0.4);
const TOP = H - KEYBOARD; // where the keyboard starts
const shots = process.env.SHOTS === 'before' ? 'keyboard-before' : 'keyboard';
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });

await serve('viewer', PORT, { VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' });
const browser = await chromium.launch({ args: browserArgs });

async function phone(kind, { threeD = false, path = '', width = W, height = H } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await context.addInitScript((threeD) => {
    localStorage.setItem('campus-nav:use-sample', '1');
    localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD }));
    localStorage.setItem('campus-nav:nav-mode', 'steps');
    // A keyboard that covers the page without making it shorter.
    const vv = window.visualViewport;
    let covered = 0;
    Object.defineProperty(vv, 'height', { get: () => window.innerHeight - covered });
    window.__cover = (px) => {
      covered = px;
      vv.dispatchEvent(new Event('resize'));
    };
  }, threeD);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(BASE + path);
  await page.waitForFunction(() => window.__map?.loaded(), null, { timeout: 40000 });
  await page.waitForTimeout(500);
  page.keyboardOpen = async (open) => {
    if (kind === 'page') await page.setViewportSize({ width, height: open ? height - KEYBOARD : height });
    else await page.evaluate((px) => window.__cover(px), open ? KEYBOARD : 0);
    await page.waitForTimeout(400);
  };
  return page;
}
const camera = (page) =>
  page.evaluate(() => {
    const m = window.__map;
    const c = m.getCenter();
    return { zoom: m.getZoom(), lng: c.lng, lat: c.lat, bearing: m.getBearing(), pitch: m.getPitch() };
  });
const M = 111319.49; // meters per degree, as in the map adapter
const same = (a, b) => Math.abs(a.zoom - b.zoom) < 1e-6 && Math.hypot(a.lng - b.lng, a.lat - b.lat) * M < 0.01 && Math.abs(a.bearing - b.bearing) < 0.01 && Math.abs(a.pitch - b.pitch) < 0.01;
const text = (c) => `zoom ${c.zoom.toFixed(3)}, centre ${(c.lng * M).toFixed(1)}, ${(c.lat * M).toFixed(1)}`;
/** Sheet and search box on screen, and the results wholly readable above `bottom`. */
const layout = (page, bottom) =>
  page.evaluate((bottom) => {
    const box = (el) => el && (({ top, bottom, height }) => ({ top: Math.round(top), bottom: Math.round(bottom), height: Math.round(height) }))(el.getBoundingClientRect());
    const rows = [...document.querySelectorAll('ul[aria-label="Search results"] li')];
    const list = rows[0]?.closest('ul').parentElement.getBoundingClientRect();
    const readable = rows.filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top >= list.top - 1 && b.bottom <= Math.min(list.bottom, bottom) + 1;
    }).length;
    return { sheet: box(document.querySelector('section[aria-label]')), search: box(document.querySelector('input[type=search]')), readable, rows: rows.length, listBottom: list ? Math.round(Math.min(list.bottom, 9999)) : null, page: Math.round(document.scrollingElement.scrollTop) };
  }, bottom);
/** Where the shown floor is on the screen (its rooms' corners, projected by the map). */
const floorOnScreen = (page) =>
  page.evaluate(() => {
    const m = window.__map;
    const pts = m.getStyle().sources.rooms.data.features.flatMap((f) => f.geometry.coordinates[0]).map((c) => m.project(c));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const obstacles = [...document.querySelectorAll('.map-chrome')].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    const sheet = document.querySelector('section[aria-label]').getBoundingClientRect().top;
    return { ...box, sheet, w: innerWidth, covered: obstacles.some((o) => o.left < box.right && o.right > box.left && o.top < box.bottom && o.bottom > box.top) };
  });
const shot = (page, name) => page.screenshot({ path: `screenshots/${shots}-${name}.png` });

for (const kind of ['page', 'visible']) {
  const how = kind === 'page' ? 'page gets shorter' : 'only the visible part shrinks';
  const page = await phone(kind);
  const start = await camera(page);
  const normal = await layout(page, H);
  if (kind === 'page') {
    await shot(page, '1-home');
    const f = await floorOnScreen(page);
    const wide = (f.right - f.left) / f.w;
    const tall = (f.bottom - f.top) / f.sheet;
    check('on opening, the floor fills most of the free screen', wide > 0.8 || tall > 0.7, `${Math.round(wide * 100)}% of the width, ${Math.round(tall * 100)}% of the height above the sheet`);
    check('the floor is not under the sheet or the buttons', f.left >= 0 && f.right <= f.w && f.top >= 0 && f.bottom <= f.sheet && !f.covered, JSON.stringify(f));
    check('the map gets at least half of the screen', f.sheet >= H / 2, `sheet starts at ${Math.round(f.sheet)} of ${H}`);
  }

  await page.locator('input[type=search]').tap();
  await page.keyboardOpen(true);
  let l = await layout(page, TOP);
  if (kind === 'page') await shot(page, '2-keyboard-open');
  check(`${how}: the search bar shows above the keyboard`, l.search.top >= 0 && l.search.bottom <= TOP, JSON.stringify(l));
  check(`${how}: opening the keyboard keeps the map view`, same(start, await camera(page)), text(await camera(page)));

  await page.locator('input[type=search]').pressSequentially('la', { delay: 60 });
  await page.waitForTimeout(200);
  const two = (await layout(page, TOP)).rows;
  await page.locator('input[type=search]').pressSequentially('b', { delay: 60 });
  await page.waitForTimeout(200);
  l = await layout(page, TOP);
  await shot(page, `3-typing-${kind}`);
  check(`${how}: results show above the keyboard while typing`, l.readable >= 3, `${l.readable} of ${l.rows} readable`);
  check(`${how}: the sheet ends exactly at the keyboard`, Math.abs(l.sheet.bottom - TOP) <= 1 && l.sheet.top >= 0, JSON.stringify(l.sheet));
  check(`${how}: results follow each letter`, two > 0 && l.rows > 0, `"la" ${two}, "lab" ${l.rows}`);
  check(`${how}: typing keeps the map view`, same(start, await camera(page)), text(await camera(page)));
  const scrolled = await page.evaluate(() => {
    const list = document.querySelector('ul[aria-label="Search results"]')?.parentElement;
    if (!list) return null;
    list.scrollTop = 1e6;
    const last = list.querySelector('li:last-child').getBoundingClientRect();
    return { bottom: Math.round(last.bottom), list: Math.round(list.getBoundingClientRect().bottom) };
  });
  check(`${how}: the last result can be scrolled into view`, scrolled && scrolled.bottom <= TOP + 1, JSON.stringify(scrolled));

  // Android's back arrow hides the keyboard and leaves the cursor in the box.
  await page.keyboardOpen(false);
  l = await layout(page, H);
  await shot(page, `4-closed-${kind}`);
  check(`${how}: closing it brings the normal sheet back`, Math.abs(l.sheet.bottom - H) <= 1 && Math.abs(l.sheet.top - normal.sheet.top) <= 1 && l.page === 0, `${JSON.stringify(l.sheet)}, before ${JSON.stringify(normal.sheet)}`);
  check(`${how}: the search bar is still there`, l.search.top >= 0 && l.search.bottom <= H && l.search.height >= 40, JSON.stringify(l.search));
  check(`${how}: closing it keeps the map view`, same(start, await camera(page)), text(await camera(page)));

  // Again, now ended by tapping the map; and a third time, picking a result.
  await page.locator('input[type=search]').tap();
  await page.keyboardOpen(true);
  l = await layout(page, TOP);
  check(`${how}: opening it again shows the results again`, l.readable >= 3, `${l.readable}`);
  await page.touchscreen.tap(W / 2, 30);
  await page.waitForTimeout(200);
  const focused = await page.evaluate(() => document.activeElement?.tagName);
  await page.keyboardOpen(false);
  l = await layout(page, H);
  check(`${how}: tapping the map closes the search`, focused !== 'INPUT' && Math.abs(l.sheet.top - normal.sheet.top) <= 1, `${focused} ${JSON.stringify(l.sheet)}`);
  await page.locator('input[type=search]').tap();
  await page.keyboardOpen(true);
  await page.locator('ul[aria-label="Search results"] li button').first().tap({ timeout: 3000 }).catch(() => {});
  await page.keyboardOpen(false);
  check(`${how}: a result can be tapped`, new URL(page.url()).pathname.includes('/to/'), page.url());
  await page.waitForTimeout(300);
  l = await layout(page, H);
  check(`${how}: the next sheet is whole`, Math.abs(l.sheet.bottom - H) <= 1 && l.sheet.height > 150, JSON.stringify(l.sheet));
  if (kind === 'page') await shot(page, '5-picked');
  const picked = await floorOnScreen(page);
  check(`${how}: the picked room's floor fills the screen, not the short one`, (picked.right - picked.left) / picked.w > 0.5 && picked.bottom <= picked.sheet && !picked.covered, `${Math.round(((picked.right - picked.left) / picked.w) * 100)}% of the width, ${Math.round(((picked.bottom - picked.top) / picked.sheet) * 100)}% of the height`);
  check(`${how}: no page errors`, page.errors.length === 0, page.errors[0] ?? '');
  await page.context().close();
}

// Scanned sticker: the map follows "you are here"; the same rules hold.
for (const [name, path] of [['sticker', 'q/k7m2'], ['navigation', 'nav?from=qr:k7m2&to=B1-F2-R214']]) {
  for (const kind of ['page', 'visible']) {
    const page = await phone(kind, { path });
    const start = await camera(page);
    const before = await layout(page, H);
    if (kind === 'page') await shot(page, `6-${name}`);
    const search = page.locator('input[type=search]');
    if (await search.count()) await search.tap();
    await page.keyboardOpen(true);
    const open = await camera(page);
    if (kind === 'page') await shot(page, `7-${name}-open`);
    await page.keyboardOpen(false);
    const after = await layout(page, H);
    check(`${name} (${kind}): the keyboard keeps zoom, bearing and pitch`, same({ ...start, lng: 0, lat: 0 }, { ...open, lng: 0, lat: 0 }), text(open));
    check(`${name} (${kind}): afterwards view and sheet are as before`, same(start, await camera(page)) && Math.abs(after.sheet.top - before.sheet.top) <= 1 && Math.abs(after.sheet.bottom - H) <= 1, `${text(await camera(page))} ${JSON.stringify(after.sheet)}`);
    await page.context().close();
  }
}

// Picked from the search after a scan: the route starts with the keyboard still up, and looks like any other route.
for (const kind of ['page', 'visible']) {
  const marker = (page) => page.evaluate(() => (({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.querySelector('.nav-marker').getBoundingClientRect()));
  const page = await phone(kind, { path: 'q/k7m2' });
  await page.locator('input[type=search]').tap();
  await page.keyboardOpen(true);
  await page.locator('input[type=search]').pressSequentially('214');
  await page.locator('ul[aria-label="Search results"] li button').first().tap();
  await page.waitForTimeout(400);
  await page.keyboardOpen(false);
  await page.waitForTimeout(500);
  const got = { cam: await camera(page), at: await marker(page) };
  await page.reload();
  await page.waitForFunction(() => window.__map?.loaded(), null, { timeout: 40000 });
  await page.waitForTimeout(700);
  const want = { cam: await camera(page), at: await marker(page) };
  check(`route picked with the keyboard up (${kind}): same view as opening it directly`, page.url().includes('/nav') && same(got.cam, want.cam) && Math.hypot(got.at.x - want.at.x, got.at.y - want.at.y) < 3, `${JSON.stringify(got.at)} / ${JSON.stringify(want.at)}`);
  await page.context().close();
}

// 3D fit, furthest zoom out, another floor, rotating the phone.
{
  const page = await phone('page', { threeD: true });
  await shot(page, '8-home-3d');
  const f = await floorOnScreen(page);
  const wide = (f.right - f.left) / f.w;
  check('3D: the floor fills most of the free screen too', wide > 0.75 || (f.bottom - f.top) / f.sheet > 0.7, `${Math.round(wide * 100)}% of the width`);
  check('3D: nothing of it is cut off', f.left >= 0 && f.right <= f.w && f.top >= 0 && f.bottom <= f.sheet, JSON.stringify(f));
  await page.context().close();
}
{
  const page = await phone('page');
  await page.evaluate(() => window.__map.jumpTo({ zoom: 0 }));
  await page.waitForTimeout(200);
  const f = await floorOnScreen(page);
  await shot(page, '9-furthest-out');
  check('zoomed out as far as it goes, the floor is no speck', (f.right - f.left) / f.w > 0.35, `${Math.round(((f.right - f.left) / f.w) * 100)}% of the width`);
  const zoomed = await camera(page);
  await pickFloor(page, 'Floor 2');
  await page.waitForTimeout(500);
  const g = await floorOnScreen(page);
  check('another floor is fitted again', (g.right - g.left) / g.w > 0.75 && !same(zoomed, await camera(page)), `${Math.round(((g.right - g.left) / g.w) * 100)}% of the width`);
  const before = await camera(page);
  await page.setViewportSize({ width: H, height: W });
  await page.waitForTimeout(400);
  check('turning the phone keeps the view', same(before, await camera(page)), text(await camera(page)));
  await shot(page, '10-landscape');
  await page.setViewportSize({ width: W, height: H });
  await page.waitForTimeout(400);
  check('…and back', same(before, await camera(page)), text(await camera(page)));
  await page.context().close();
}
await browser.close();
stopServers();
finish('The keyboard leaves the map and the sheet alone.');
