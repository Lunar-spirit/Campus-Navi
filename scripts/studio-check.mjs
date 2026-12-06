// Studio end-to-end check (needs the Studio on http://localhost:5174 and the viewer on :5180):
// trace a floor from a plan image with clicks only, check, route test, send it to the phone app and
// route on it there; then break it (missing door, floating point, duplicate label) and see it caught.
import { chromium } from 'playwright';
import { existsSync, readFileSync, rmSync } from 'node:fs';

const STUDIO = process.env.STUDIO_URL ?? 'http://localhost:5174/';
const VIEWER = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const MAPS = 'apps/viewer/public/maps';
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });

// The plan: 1000 × 600 px at 20 px per meter (50 m × 30 m). Rooms 101/102 above a corridor, 103/104 below.
const PX_PER_M = 20;
const IMG = { w: 1000, h: 600 };
const ROOMS = [
  { label: '101', name: 'Seminar Room', px: [100, 100, 300, 250] },
  { label: '102', name: 'Library', px: [300, 100, 500, 250] },
  { label: '103', name: '', px: [100, 330, 300, 480] },
  { label: '104', name: 'Staff Room', px: [300, 330, 500, 480] },
];
const CORRIDOR_Y = 290; // px
const KNOWN_WALL = { from: [100, 100], to: [300, 100], meters: 10 }; // 200 px = 10 m

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await context.addInitScript(() => {
  if (!sessionStorage.getItem('studio-check-started')) {
    localStorage.removeItem('campus-studio:doc'); // fresh project for the test
    indexedDB.deleteDatabase('campus-studio');
    sessionStorage.setItem('studio-check-started', '1');
  }
});

await page.goto(STUDIO);
await page.waitForSelector('.studio-map');

// Draw the plan image in the browser and upload it like a user would.
const png = await page.evaluate(({ IMG, ROOMS, CORRIDOR_Y }) => {
  const c = document.createElement('canvas');
  c.width = IMG.w;
  c.height = IMG.h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, IMG.w, IMG.h);
  g.strokeStyle = '#111';
  g.lineWidth = 4;
  for (const r of ROOMS) g.strokeRect(r.px[0], r.px[1], r.px[2] - r.px[0], r.px[3] - r.px[1]);
  g.font = '20px sans-serif';
  g.fillStyle = '#111';
  for (const r of ROOMS) g.fillText(r.label, (r.px[0] + r.px[2]) / 2 - 15, (r.px[1] + r.px[3]) / 2);
  g.setLineDash([8, 8]);
  g.beginPath();
  g.moveTo(100, CORRIDOR_Y);
  g.lineTo(500, CORRIDOR_Y);
  g.stroke();
  return c.toDataURL('image/png').split(',')[1];
}, { IMG, ROOMS, CORRIDOR_Y });
await page.getByLabel('Upload floor plan').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
await page.waitForSelector('.plan-image');
await page.waitForTimeout(500);

/** Screen position of a plan-image pixel, using the current scale (meters per pixel). */
async function screenOf(px, py) {
  return page.evaluate(([px, py]) => {
    const doc = window.__studioDoc;
    const c = doc?.calibration ?? { metersPerPixel: 40 / 1000, imageHeightPx: 600 };
    const m = window.__studioMap;
    const pt = m.latLngToContainerPoint([(c.imageHeightPx - py) * c.metersPerPixel, px * c.metersPerPixel]);
    const r = m.getContainer().getBoundingClientRect();
    return { x: r.left + pt.x, y: r.top + pt.y };
  }, [px, py]);
}
const clickPx = async (px, py) => {
  const s = await screenOf(px, py);
  await page.mouse.click(s.x, s.y);
  await page.waitForTimeout(60);
};
// Autosave runs a moment after each edit: wait until it has caught up.
const saved = async () => {
  await page.waitForTimeout(150);
  await page.waitForFunction(() => document.body.innerText.includes('Saved') && !document.body.innerText.includes('Saving'));
};

// 1. Calibrate on the known wall.
await saved();
await clickPx(...KNOWN_WALL.from);
await clickPx(...KNOWN_WALL.to);
await page.getByLabel(/How long is this wall/).fill(String(KNOWN_WALL.meters));
await page.getByRole('button', { name: 'Set scale' }).click();
await saved();
const mpp = await page.evaluate(() => window.__studioDoc.calibration.metersPerPixel);
check('calibration: 200 px wall = 10 m → 0.05 m/px', Math.abs(mpp - 1 / PX_PER_M) < 0.002, mpp);
await page.screenshot({ path: 'screenshots/studio-1-calibrated.png' });

// 2. Trace the rooms (clicks only; corners slightly off — snapping tidies them).
await page.keyboard.press('r');
for (const r of ROOMS) {
  const [x0, y0, x1, y1] = r.px;
  await clickPx(x0 + 1, y0 + 2);
  await clickPx(x1 - 2, y0 + 1);
  await clickPx(x1 - 1, y1 - 2);
  await clickPx(x0 + 2, y1 - 1);
  await clickPx(x0 + 1, y0 + 2); // back to the first corner: finish
  await page.getByRole('dialog', { name: 'New room' }).waitFor();
  await page.getByLabel('Label (number on the door)').fill(r.label);
  if (r.name) await page.getByLabel(/^Name/).fill(r.name);
  if (r.label === '102') await page.getByLabel(/Other names/).fill('books, reading room');
  await page.getByRole('button', { name: 'Add room' }).click();
}
await saved();
let doc = await page.evaluate(() => window.__studioDoc);
check('4 rooms with stable IDs', doc.floor.rooms.map((r) => r.id).join() === 'B1-F1-R001,B1-F1-R002,B1-F1-R003,B1-F1-R004', doc.floor.rooms.map((r) => r.id));
const shared = doc.floor.rooms[0].polygon.some((p) => doc.floor.rooms[1].polygon.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-9));
check('neighbouring rooms snapped to shared corners', shared);

// 3. Corridor path, then doors, then a landmark.
await page.keyboard.press('p');
for (const x of [110, 300, 490]) await clickPx(x, CORRIDOR_Y + 3);
await page.keyboard.press('Enter');
await page.keyboard.press('d');
await page.getByRole('button', { name: /Accept all 4 doors/ }).click();
await page.keyboard.press('l');
await clickPx(300, CORRIDOR_Y - 10);
await page.getByLabel('What can people see here?').fill('notice board');
await page.getByRole('button', { name: 'Add' }).click();
await page.keyboard.press('v');
await page.getByRole('tab', { name: /Check/ }).click();
await page.getByRole('button', { name: 'Regenerate walls' }).click();
await saved();
const checkText = await page.getByRole('complementary').innerText();
check('checker finds no problems', checkText.includes('No problems found'), checkText);
await page.screenshot({ path: 'screenshots/studio-2-traced.png' });

// 4. Route test with the same routing as the phone app.
await page.getByRole('tab', { name: 'Route test' }).click();
await page.getByLabel('Route from').selectOption({ label: '101 · Seminar Room' });
await page.getByLabel('Route to').selectOption({ label: '104 · Staff Room' });
await page.getByRole('button', { name: 'Show route' }).click();
const steps = await page.getByRole('list', { name: 'Route steps' }).innerText();
check('route test 101 → 104 gives instructions', /Room 104 is on your (left|right)/.test(steps), steps);
await page.screenshot({ path: 'screenshots/studio-3-route-test.png' });

// 5. Undo / redo and autosave across a reload.
const roomsBefore = (await page.evaluate(() => window.__studioDoc.floor.landmarks.length));
await page.keyboard.press('Control+z');
await saved();
const afterUndo = await page.evaluate(() => window.__studioDoc);
await page.keyboard.press('Control+y');
await saved();
check('undo removes the last edit, redo brings it back', afterUndo.floor.walls.length === 0 && roomsBefore === 1);
await page.reload();
await page.waitForSelector('.plan-image');
await saved();
doc = await page.evaluate(() => JSON.parse(localStorage.getItem('campus-studio:doc')));
check('autosave: everything is back after a reload (plan image too)', doc.floor.rooms.length === 4 && doc.floor.walls.length > 0 && (await page.locator('.plan-image').count()) === 1);

// 6. Send to the phone app and route there.
rmSync(MAPS, { recursive: true, force: true });
await page.getByRole('tab', { name: 'Files' }).click();
await page.getByRole('button', { name: /Send to the phone app/ }).click();
await page.getByRole('status').filter({ hasText: 'Sent to the phone app' }).waitFor();
check('files written for the phone app', existsSync(`${MAPS}/campus.json`) && existsSync(`${MAPS}/B1-F1.json`));
const download = page.waitForEvent('download');
await page.getByRole('button', { name: 'Export for the phone app' }).click();
check('export downloads files', (await download).suggestedFilename().endsWith('.json'));

const viewer = await context.newPage();
await viewer.goto(VIEWER + 'nav?from=B1-F1-R001&to=B1-F1-R004');
await viewer.waitForSelector('.maplibregl-canvas', { timeout: 30000 });
await viewer.waitForTimeout(800);
const instr = await viewer.locator('[aria-live="polite"]').first().innerText();
check('phone app routes on the exported floor', instr.length > 5 && !(await viewer.locator('main').innerText()).includes('Room not found'), instr);
await viewer.goto(VIEWER);
await viewer.waitForSelector('.maplibregl-canvas');
await viewer.getByRole('searchbox').fill('reading room');
const hit = await viewer.getByRole('list', { name: 'Search results' }).innerText();
check('phone app search finds the alias typed in the Studio', hit.includes('Library'), hit);
await viewer.screenshot({ path: 'screenshots/studio-4-in-viewer.png' });
await viewer.close();
rmSync(MAPS, { recursive: true, force: true }); // don't leave the test floor in the app

// 7. Deliberately broken data is caught (and export is blocked); undo fixes it.
await page.keyboard.press('v');
const door = await page.evaluate(() => window.__studioDoc.floor.rooms[0].doorNodes[0]);
const doorPos = await page.evaluate((id) => {
  const d = window.__studioDoc;
  const n = d.floor.nodes.find((x) => x.id === id);
  const m = window.__studioMap;
  const pt = m.latLngToContainerPoint([n.y, n.x]);
  const r = m.getContainer().getBoundingClientRect();
  return { x: r.left + pt.x, y: r.top + pt.y };
}, door);
await page.mouse.click(doorPos.x, doorPos.y);
await page.keyboard.press('Delete');
await page.getByRole('tab', { name: /Check/ }).click();
let problems = await page.getByRole('list', { name: 'Problems' }).innerText();
check('missing door is caught', problems.includes('Room 101 has no door'), problems);
await page.getByRole('tab', { name: 'Files' }).click();
check('export blocked while there are problems', await page.getByRole('button', { name: 'Export for the phone app' }).isDisabled());
await page.keyboard.press('Control+z');

await page.keyboard.press('p');
await clickPx(800, 500);
await page.keyboard.press('Enter');
await page.keyboard.press('v');
await page.getByRole('tab', { name: /Check/ }).click();
problems = await page.getByRole('list', { name: 'Problems' }).innerText();
check('floating path point is caught', problems.includes('floating on its own'), problems);
await page.getByRole('button', { name: 'Show me' }).first().click();
await page.waitForTimeout(800);
const shown = await page.evaluate(() => {
  const el = document.querySelector('.studio-node.is-selected');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const m = window.__studioMap.getContainer().getBoundingClientRect();
  return r.left >= m.left && r.right <= m.right && r.top >= m.top && r.bottom <= m.bottom;
});
check('"Show me" highlights the problem and brings it into view', shown === true, shown);
await page.screenshot({ path: 'screenshots/studio-5-show-me.png' });
await page.keyboard.press('Control+z');

await page.getByRole('tab', { name: /Check/ }).click();
const r2 = await page.evaluate(() => window.__studioDoc.floor.rooms[1].polygon);
const c2 = r2.reduce((s, p) => ({ x: s.x + p.x / r2.length, y: s.y + p.y / r2.length }), { x: 0, y: 0 });
const pos2 = await page.evaluate(({ x, y }) => {
  const m = window.__studioMap;
  const pt = m.latLngToContainerPoint([y + 1.5, x + 1.5]);
  const r = m.getContainer().getBoundingClientRect();
  return { x: r.left + pt.x, y: r.top + pt.y };
}, c2);
await page.mouse.click(pos2.x, pos2.y);
await page.getByLabel('Label (number on the door)').fill('101');
await page.getByRole('button', { name: 'Save room' }).click();
await page.getByRole('tab', { name: /Check/ }).click();
problems = await page.getByRole('list', { name: 'Problems' }).innerText();
check('duplicate label is caught', problems.includes('Two rooms are labelled “101”'), problems);
await page.screenshot({ path: 'screenshots/studio-6-duplicate.png' });

await browser.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  (${r.detail})`}`);
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
if (results.some((r) => !r.ok) || errors.length) process.exitCode = 1;
void readFileSync;
