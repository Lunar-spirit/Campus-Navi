// Grid + decoration end-to-end check (needs the Studio on http://localhost:5174; starts its own viewer on 5186
// reading /maps, whatever campus .env.local is set to):
// calibrate, turn the grid on, trace on it (Alt = no snapping, corners win), draw a lawn and pillars, colour
// them, copy / paste, undo / redo, a path through a solid pillar is caught, theme presets restyle blocks;
// then on the phone: same route as without decoration, shown in 2D and 3D, and the lawn found by search.
import { spawn, spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const STUDIO = process.env.STUDIO_URL ?? 'http://localhost:5174/';
const PORT = Number(process.env.DECOR_PORT ?? 5186);
const VIEWER = `http://127.0.0.1:${PORT}/`;
const MAPS = 'apps/viewer/public/maps';
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(typeof detail === 'object' ? JSON.stringify(detail) : detail).slice(0, 400) });
const near = (a, b, eps = 0.011) => Math.abs(a - b) < eps;

// Keep maps someone already sent to the phone app, and put them back at the end.
const savedMaps = existsSync(MAPS) ? Object.fromEntries(readdirSync(MAPS).map((f) => [f, readFileSync(`${MAPS}/${f}`)])) : null;
mkdirSync('screenshots', { recursive: true });

const portOpen = () => new Promise((r) => createConnection(PORT, '127.0.0.1').on('connect', function () { this.end(); r(true); }).on('error', () => r(false)));
let server = null;
if (!(await portOpen())) {
  server = spawn('npx', ['vite', '--mode', 'http', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock'], {
    cwd: resolve('apps/viewer'),
    shell: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' },
  });
  for (let i = 0; i < 120 && !(await portOpen()); i++) await new Promise((r) => setTimeout(r, 250));
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
  await context.addInitScript(() => {
    if (!sessionStorage.getItem('decor-check-started')) {
      localStorage.removeItem('campus-studio:doc');
      indexedDB.deleteDatabase('campus-studio');
      sessionStorage.setItem('decor-check-started', '1');
    }
  });
  await page.goto(STUDIO);
  await page.waitForSelector('.studio-map');

  const doc = () => page.evaluate(() => window.__studioDoc);
  const decor = async () => (await doc()).floor.decor;
  /** Screen position of a spot on the map, in meters. */
  const at = (x, y) =>
    page.evaluate(([x, y]) => {
      const m = window.__studioMap;
      const pt = m.latLngToContainerPoint([y, x]);
      const r = m.getContainer().getBoundingClientRect();
      return { x: r.left + pt.x, y: r.top + pt.y };
    }, [x, y]);
  const click = async (x, y) => {
    const s = await at(x, y);
    await page.mouse.move(s.x, s.y);
    await page.mouse.click(s.x, s.y);
    await page.waitForTimeout(60);
  };
  /** Drags a small block by its move handle, which floats above it. */
  const drag = async (from, to) => {
    const [a, b] = [await at(...from), await at(...to)].map((p) => ({ x: p.x, y: p.y - 32 }));
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(80);
  };
  const form = page.getByTestId('decor-form');
  const problems = async () => {
    await page.getByRole('tab', { name: /Check/ }).click();
    const text = await page.getByRole('complementary').innerText();
    await page.getByRole('tab', { name: 'Edit' }).click();
    return text;
  };

  // 1. A 50 × 30 m plan at 20 px per meter, calibrated; the grid waits for that.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1000;
    c.height = 600;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 1000, 600);
    g.strokeStyle = '#111';
    g.lineWidth = 3;
    g.strokeRect(100, 100, 200, 140);
    g.strokeRect(100, 340, 200, 140);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Upload floor plan').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForSelector('.plan-image');
  await page.waitForTimeout(500);
  check('no grid before calibration', (await page.getByRole('group', { name: 'Grid' }).innerText()).includes('calibrate the plan first'));
  const mpp = (await doc()).calibration.metersPerPixel;
  await click(100 * mpp, 500 * mpp);
  await click(300 * mpp, 500 * mpp);
  await page.getByLabel(/How long is this wall/).fill('10');
  await page.getByRole('button', { name: 'Set scale' }).click();
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__studioMap.fitBounds([[0, 0], [30, 50]], { animate: false }));

  // 2. Grid: spacing, show, snap.
  const grid = page.getByRole('group', { name: 'Grid' });
  await grid.getByLabel('Grid', { exact: true }).check();
  await grid.getByLabel('Grid spacing').selectOption('0.5');
  check('the grid is drawn', (await page.locator('path.studio-grid').count()) === 2);
  await grid.getByLabel('Snap to grid').check();

  // Two rooms clicked a little off the grid.
  await page.keyboard.press('r');
  for (const [label, x0, y0, x1, y1] of [['101', 5, 18, 15, 25], ['102', 5, 6, 15, 13]]) {
    for (const [x, y] of [[x0 + 0.12, y0 - 0.1], [x1 - 0.1, y0 + 0.12], [x1 + 0.1, y1 + 0.1], [x0 - 0.12, y1 - 0.1], [x0, y0]]) await click(x, y);
    await page.getByRole('dialog', { name: 'New room' }).waitFor();
    await page.getByLabel('Label (number on the door)').fill(label);
    await page.getByRole('button', { name: 'Add room' }).click();
  }
  const rooms = (await doc()).floor.rooms;
  check('room corners land exactly on the grid', rooms.length === 2 && rooms.every((r) => r.polygon.every((p) => near(p.x * 2, Math.round(p.x * 2), 1e-6) && near(p.y * 2, Math.round(p.y * 2), 1e-6))), rooms.map((r) => r.polygon));
  await page.keyboard.press('p');
  await click(5.1, 15.45);
  await click(34.1, 15.6);
  await page.keyboard.press('Enter');
  const ends = (await doc()).floor.nodes;
  check('path points land on the grid', ends.length === 2 && ends.every((n) => near(n.y, 15.5)), ends);
  await page.keyboard.press('d');
  await page.getByRole('button', { name: /Accept all 2 doors/ }).click();
  await page.keyboard.press('v');

  // The same map without decoration, for the route comparison later.
  const sendToPhone = async () => {
    rmSync(MAPS, { recursive: true, force: true });
    await page.getByRole('tab', { name: 'Files' }).click();
    await page.getByRole('button', { name: /Send to the phone app/ }).click();
    await page.getByRole('status').filter({ hasText: 'Sent to the phone app' }).waitFor();
    await page.getByRole('tab', { name: 'Edit' }).click();
  };
  const phoneContext = async (threeD = false) => {
    const c = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await c.addInitScript((threeD) => {
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD }));
      localStorage.setItem('campus-nav:nav-mode', 'steps');
    }, threeD);
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
    p.on('console', (m) => m.type() === 'error' && errors.push(`phone: ${m.text()}`));
    return p;
  };
  const ROUTE = 'nav?from=B1-F1-R001&to=B1-F1-R002';
  const routeOnPhone = async () => {
    const p = await phoneContext();
    await p.goto(VIEWER + ROUTE);
    await p.waitForSelector('.nav-marker', { state: 'attached', timeout: 30000 });
    await p.waitForTimeout(800);
    const line = await p.evaluate(async () => JSON.stringify(await window.__map.getSource('route').getData()));
    const text = await p.locator('[data-testid="instruction"]').first().innerText();
    await p.context().close();
    return { line, text };
  };
  await sendToPhone();
  const plain = await routeOnPhone();

  // 3. A lawn and a pillar on the grid.
  await page.keyboard.press('b');
  await page.getByRole('button', { name: 'Lawn', exact: true }).click();
  await click(18.1, 2.9);
  const corner = await at(30.1, 12.1);
  await page.mouse.move(corner.x, corner.y);
  await page.waitForTimeout(80);
  check('the size shows while drawing', (await page.locator('.studio-size').innerText()) === '12 × 9 m', await page.locator('.studio-size').innerText());
  await page.mouse.click(corner.x, corner.y);
  let blocks = await decor();
  check('the lawn lands on the grid', JSON.stringify(blocks[0]?.shape.points) === JSON.stringify([{ x: 18, y: 3 }, { x: 30, y: 3 }, { x: 30, y: 12 }, { x: 18, y: 12 }]), blocks);
  await form.getByLabel(/^Label/).fill('Main Lawn');
  await form.getByLabel(/Show in search/).check();

  await page.getByRole('button', { name: 'Pillar', exact: true }).click();
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  await click(20.1, 18.1);
  await click(20.6, 18);
  await page.keyboard.press('v');
  blocks = await decor();
  check('a pillar is solid and drawn over rooms', blocks[1]?.preset === 'pillar' && blocks[1].solid && blocks[1].layer === 'over' && near(blocks[1].shape.radiusM, 0.5), blocks[1]);

  // Colours: a theme colour, then a custom one; height.
  await form.getByRole('button', { name: 'Colour: Stage', exact: true }).click();
  check('a theme colour stays linked to the theme', (await decor())[1].fill === 'theme:decor.presets.stage.fill');
  await form.getByLabel('Colour: custom (text)').fill('#b5651d');
  await form.getByLabel('Height in 3D (number)').fill('3');
  check('custom colour and height', (await decor())[1].fill === '#b5651d' && (await decor())[1].heightM === 3, (await decor())[1]);

  // The corridor only has points at its ends: people would be guided past the lawn.
  check('warns that people are guided past the lawn', (await problems()).includes('A path runs past “Main Lawn”'));
  await page.keyboard.press('p');
  await click(24, 15.4);
  await page.keyboard.press('Enter');
  await page.keyboard.press('v');
  check('a path point next to it fixes that', !(await problems()).includes('A path runs past'));
  await click(20, 18); // the pillar again

  // 4. Copy / paste, undo / redo.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Control+v');
  blocks = await decor();
  check('copy and paste make new blocks with their own IDs', blocks.map((d) => d.id).join() === 'B1-F1-D001,B1-F1-D002,B1-F1-D003,B1-F1-D004' && blocks[3].fill === '#b5651d', blocks.map((d) => d.id));
  await page.keyboard.press('Control+z');
  const undone = (await decor()).length;
  await page.keyboard.press('Control+y');
  check('undo and redo', undone === 3 && (await decor()).length === 4);

  // Move the pasted copies: the centre lands on the grid; with Alt, exactly where it is dropped.
  await drag([22, 16], [26.1, 18.1]);
  blocks = await decor();
  check('a dragged block lands on the grid', near(blocks[3].shape.center.x, 26) && near(blocks[3].shape.center.y, 18), blocks[3].shape);
  await page.keyboard.down('Alt');
  await drag([26, 18], [26.2, 19.2]);
  await page.keyboard.up('Alt');
  blocks = await decor();
  check('holding Alt ignores the grid', !near(blocks[3].shape.center.x * 2, Math.round(blocks[3].shape.center.x * 2)) || !near(blocks[3].shape.center.y * 2, Math.round(blocks[3].shape.center.y * 2)), blocks[3].shape);
  await page.screenshot({ path: 'screenshots/decor-1-studio.png' });

  // 5. A solid pillar on the path is caught; off the path it is fine.
  check('no solid warning yet', !(await problems()).includes('which is solid'));
  await click(21, 17);
  await drag([21, 17], [23, 15.5]);
  const warned = await problems();
  check('a path through a solid pillar shows a warning', warned.includes('A path runs through') && warned.includes('which is solid') && !/\d+ problems? to fix.*[1-9] problem/.test(warned), warned);
  await page.getByRole('tab', { name: /Check/ }).click();
  await page.screenshot({ path: 'screenshots/decor-2-solid-warning.png' });
  await page.getByRole('tab', { name: 'Edit' }).click();
  await form.getByLabel(/^Solid/).uncheck();
  check('switching off Solid clears it', !(await problems()).includes('which is solid'));
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  check('undo moves it back off the path', near((await decor())[2].shape.center.y, 17) && !(await problems()).includes('which is solid'), (await decor())[2]);

  // 6. Turned grid, saved per floor; corners win over the grid.
  await grid.getByRole('button', { name: 'Match plan' }).click();
  await click(5, 2);
  await click(15, 1);
  const turned = (await doc()).grid;
  check('the grid turns to match a wall', near(turned.rotationDeg, 5.71, 0.6), turned);
  await page.keyboard.press('b');
  await page.getByRole('button', { name: 'Floor marking', exact: true }).click();
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await click(15.2, 17.8); // next to room 101's corner (15, 18)
  await click(40, 22);
  await page.keyboard.press('Enter');
  const line = (await decor())[4];
  check('existing corners win over the grid', line?.shape.kind === 'line' && near(line.shape.points[0].x, 15) && near(line.shape.points[0].y, 18), line);
  await page.keyboard.press('v');
  await page.getByRole('button', { name: /Add floor to/ }).click();
  const above = (await doc()).grid;
  await page.getByRole('button', { name: /^Floor 1/ }).click();
  check('each floor has its own grid', !above && (await doc()).grid.rotationDeg === turned.rotationDeg, above);
  await page.keyboard.press('Control+z'); // back to ...
  await page.keyboard.press('Control+z'); // ... before Floor 2 was added
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForSelector('.plan-image');
  check('grid and decoration are saved', (await decor()).length === 5 && (await doc()).grid.rotationDeg === turned.rotationDeg);

  // 7. Presets in the Design tab restyle the blocks that follow them, and are checked for readability.
  await page.getByRole('tab', { name: 'Design' }).click();
  await page.locator('[data-group="decor"] summary').click();
  const lawn = page.locator('[data-decor-preset="lawn"]');
  await lawn.getByLabel('Lawn fill (text)').fill((await page.locator('[data-path="route.color"] input').nth(1).inputValue()));
  check('a preset too close to the route colour is flagged', (await page.getByTestId('readability').innerText()).includes('Lawn'));
  await lawn.getByLabel('Lawn fill (text)').fill('#a8dd8a');
  check('…and is fine again in green', (await page.getByTestId('readability').innerText()).includes('Everything is easy to read'), await page.getByTestId('readability').innerText());
  await page.getByLabel('New decoration preset').fill('Flower bed');
  await page.getByRole('button', { name: 'Add preset' }).click();
  check('a campus can add its own preset', (await doc()).theme.decor.presets['flower-bed']?.name === 'Flower bed');
  await page.locator('[data-decor-preset="flower-bed"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'screenshots/decor-3-design.png' });
  await page.getByRole('tab', { name: 'Map' }).click();
  await page.waitForSelector('.plan-image');

  // 8. On the phone.
  await sendToPhone();
  const published = JSON.parse(readFileSync(`${MAPS}/${readdirSync(MAPS).find((f) => f.startsWith('B1-F1'))}`, 'utf8'));
  check('published with the map, without the grid', published.decor.length === 5 && !('grid' in published));
  const decorated = await routeOnPhone();
  check('the route is exactly the same with decoration', decorated.line === plain.line && decorated.text === plain.text && plain.line.length > 80, decorated.text);

  for (const threeD of [false, true]) {
    const p = await phoneContext(threeD);
    await p.goto(VIEWER + ROUTE);
    await p.waitForSelector('.nav-marker', { state: 'attached', timeout: 30000 });
    await p.waitForTimeout(1500);
    const shown = await p.evaluate(() => {
      const m = window.__map;
      const visible = m.getStyle().layers.filter((l) => l.source === 'decor' && m.getLayoutProperty(l.id, 'visibility') !== 'none').map((l) => l.id);
      return { visible, states: ['B1-F1-D001', 'B1-F1-D002'].map((id) => m.getFeatureState({ source: 'decor', id }).fade ?? 0) };
    });
    check(`drawn in ${threeD ? '3D' : '2D'}`, threeD ? shown.visible.includes('decor-3d') && shown.visible.includes('decor-ground-fill') : shown.visible.includes('decor-under-fill') && shown.visible.includes('decor-over-fill'), shown);
    await p.context().close();
  }

  const p = await phoneContext(true);
  await p.goto(`${VIEWER}?from=B1-F1-R001`);
  await p.getByRole('searchbox').fill('lawn');
  const hit = p.getByRole('list', { name: 'Search results' });
  check('the lawn is found by search', (await hit.innerText()).includes('Main Lawn'), await hit.innerText());
  await p.screenshot({ path: 'screenshots/decor-4-search.png' });
  await hit.getByRole('button', { name: /Main Lawn/ }).first().click();
  await p.waitForFunction(() => location.pathname === '/nav' && location.search.includes('B1-F1-D001'), null, { timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(2500);
  check('and people are guided to it', p.url().includes('to=B1-F1-D001') && (await p.locator('[data-testid="instruction"]').first().innerText()).length > 5, p.url());
  await p.screenshot({ path: 'screenshots/decor-5-phone-3d-start.png' });
  for (let i = 0; i < 8; i++) {
    const next = p.getByRole('button', { name: 'Next', exact: true });
    if (!(await next.count()) || (await next.isDisabled())) break;
    await next.click();
    await p.waitForTimeout(1500);
  }
  await p.waitForTimeout(1500);
  await p.screenshot({ path: 'screenshots/decor-6-phone-3d-arrived.png' });
  check('arrives at the lawn', /arrived/i.test(await p.locator('body').innerText()), await p.locator('[data-testid="instruction"]').first().innerText());
  const states = await p.evaluate(() => ({ lawn: window.__map.getFeatureState({ source: 'decor', id: 'B1-F1-D001' }).arrived, far: window.__map.getFeatureState({ source: 'rooms', id: 'B1-F1-R002' }).fade }));
  check('the lawn is highlighted on arrival', states.lawn === true, states);
  await p.getByRole('button', { name: 'Overview' }).click();
  await p.waitForTimeout(1500);
  await p.screenshot({ path: 'screenshots/decor-7-phone-3d-overview.png' });
  await p.context().close();
  const flat = await phoneContext(false);
  await flat.goto(`${VIEWER}to/B1-F1-D001`);
  await flat.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
  await flat.waitForTimeout(1500);
  await flat.screenshot({ path: 'screenshots/decor-8-phone-2d.png' });
  await flat.context().close();
} catch (e) {
  check('the check ran to the end', false, e.message);
} finally {
  rmSync(MAPS, { recursive: true, force: true });
  if (savedMaps) {
    mkdirSync(MAPS, { recursive: true });
    for (const [f, data] of Object.entries(savedMaps)) writeFileSync(`${MAPS}/${f}`, data);
  }
  await browser.close();
  // On Windows the whole tree first: killing only the outer shell would leave the server running.
  if (server && process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else server?.kill();
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  (${r.detail})`}`);
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
if (results.some((r) => !r.ok) || errors.length) process.exitCode = 1;
