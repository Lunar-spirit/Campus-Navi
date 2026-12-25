// Studio editor end to end (npm run check:editor). Starts its own Studio (5200); the viewer isn't needed.
// Opens the sample campus and works like a person would: box and lasso selection, Shift+click, find, select
// by kind, copy a wing with its corridor and doors to a new floor with +100 and stairs linked, route there,
// drag floors into another order, "Fix" the broken stair link, undo every step; then move, nudge, turn, flip,
// line up, scale (asks first), bulk edit, groups, lock and hide, right-click menu, palette, shortcuts, measure,
// overview, a second Studio tab with the same clipboard, and the time a drag takes with 500+ things selected.
// Screenshots: screenshots/editor-*.png.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checklist, serve, stopServers } from './servers.mjs';

const PORT = 5200;
const STUDIO = `http://127.0.0.1:${PORT}/`;
const SAMPLES = resolve('packages/core/samples');
const sampleFiles = ['sample-campus.json', 'sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'];
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });
const near = (a, b, eps = 0.02) => Math.abs(a - b) < eps;

await serve('studio', PORT, { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_VIEWER_URL: 'http://127.0.0.1:5201/' });
const browser = await chromium.launch();
const errors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    if (!localStorage.getItem('editor-check-started')) {
      localStorage.clear();
      localStorage.setItem('campus-studio:guide', 'closed');
      localStorage.setItem('editor-check-started', '1');
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => (errors.push(e.message), process.env.DEBUG && console.log('ERR', e.stack.split('\n').slice(0, 12).join('\n'))));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && (errors.push(m.text().slice(0, 300)), process.env.DEBUG && console.log('ERR', m.text())));
  await page.goto(STUDIO);
  await page.waitForSelector('.studio-map');
  const tab = (name) => page.getByRole('tab', { name }).click();
  const doc = () => page.evaluate(() => window.__studioDoc);
  const floor = async () => (await doc()).floor;
  const room = async (label) => (await floor()).rooms.find((r) => r.label === label);
  const spot = (x, y) =>
    page.evaluate(([x, y]) => {
      const m = window.__studioMap;
      const pt = m.latLngToContainerPoint([y, x]);
      const r = m.getContainer().getBoundingClientRect();
      return { x: r.left + pt.x, y: r.top + pt.y };
    }, [x, y]);
  const click = async (x, y, o = {}) => {
    const s = await spot(x, y);
    await page.mouse.move(s.x, s.y);
    await page.mouse.click(s.x, s.y, o);
    await page.waitForTimeout(60);
  };
  const shiftClick = async (x, y) => {
    await page.keyboard.down('Shift');
    await click(x, y);
    await page.keyboard.up('Shift');
  };
  const dragAlong = async (points) => {
    const s = await Promise.all(points.map(([x, y]) => spot(x, y)));
    await page.mouse.move(s[0].x, s[0].y);
    await page.mouse.down();
    for (const p of s.slice(1)) await page.mouse.move(p.x, p.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(80);
  };
  const press = async (keys) => {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press(keys);
    await page.waitForTimeout(80);
  };
  const footer = () => page.locator('footer').innerText();
  const counts = async () => ((await page.getByTestId('selection-panel').count()) ? page.getByRole('list', { name: 'Selected, by kind' }).innerText() : '');
  const open = async (id) => {
    await page.locator(`button[data-floor="${id}"]`).click();
    await page.waitForFunction((x) => window.__studioDoc.floor.id === x, id);
  };
  const fitFloor = async () => {
    await press('Shift+Digit1');
    await page.waitForTimeout(500);
  };
  const shot = (name) => page.screenshot({ path: `screenshots/editor-${name}.png` });

  await tab('Files');
  await page.getByLabel('Open map files').setInputFiles(sampleFiles.map((f) => join(SAMPLES, f)));
  await page.getByText(/^Opened/).first().waitFor({ timeout: 15000 });
  await open('B1-F2');
  await tab('Edit');
  await fitFloor();
  const original = JSON.stringify((await floor()).rooms);

  // ── 1. Selecting ──
  await click(7, 2);
  check('a click selects a room', (await page.getByRole('heading', { name: 'Room', exact: true }).count()) === 1);
  await shiftClick(14, 2);
  check('Shift + click adds', (await counts()).includes('2 rooms'), await counts());
  await shiftClick(14, 2);
  check('Shift + click again takes out', (await page.getByRole('heading', { name: 'Room', exact: true }).count()) === 1);
  await press('Escape');
  await dragAlong([[-1, -1], [26.5, 14.5]]);
  const boxed = (await counts()).replace(/\n/g, ' ');
  check('a box selects rooms, corridor and doors inside it', /7 rooms/.test(boxed) && /6 doors/.test(boxed) && /path line/.test(boxed), boxed);
  await shot('1-box');
  await press('Escape');
  await page.keyboard.down('Alt');
  await dragAlong([[-1, -1], [26.5, 14.5]]);
  await page.keyboard.up('Alt');
  check('Alt also takes what the box touches', /10 rooms/.test(await counts()), (await counts()).replace(/\n/g, ' '));
  await press('Escape');
  await press('o');
  await dragAlong([[3, -1], [10.6, -1], [10.6, 4.4], [3.4, 4.4], [3, -0.8]]);
  check('the lasso selects what is inside it', (await footer()).startsWith('Selected 1 room, 1 door'), await footer());
  await press('o');
  await press('Escape');
  await page.getByRole('searchbox', { name: 'Find and select' }).fill('physics');
  await page.getByRole('list', { name: 'Found' }).getByRole('button').first().click();
  await page.waitForTimeout(400);
  check('find selects by name', (await page.locator('aside').innerText()).includes('B1-F2-R214'));
  await page.getByRole('searchbox', { name: 'Find and select' }).fill('');
  await page.getByLabel('Select all…').selectOption('type:classroom');
  check('select all rooms of a type', (await counts()).includes('3 rooms'), await counts());
  await page.getByLabel('Select all…').selectOption('same');
  check('same as selected', (await counts()).includes('3 rooms'), await counts());

  // ── 2. The wing goes to a new floor with +100 ──
  await fitFloor();
  await press('Escape');
  await dragAlong([[-1, -1], [26.5, 14.5]]);
  await press('Control+c');
  check('copying says what stays behind', /Not copied: 1 path line/.test(await page.getByTestId('notes').innerText()), await page.getByTestId('notes').innerText());
  await page.getByRole('button', { name: 'Add floor to Main Block' }).click();
  await page.waitForFunction(() => window.__studioDoc.floor.id === 'B1-F3');
  await press('Control+Shift+v');
  const ask = page.getByRole('dialog', { name: /^Paste on/ });
  check('pasting on the next floor offers +100 and the same staircase', (await ask.getByLabel('Add to room numbers').inputValue()) === '100' && (await ask.innerText()).includes('Link as same staircase') && (await ask.innerText()).includes('201 → 301'), await ask.innerText());
  await shot('2-paste-dialog');
  await ask.getByRole('button', { name: 'Paste' }).click();
  await page.waitForTimeout(300);
  let f3 = await floor();
  check('rooms arrive renumbered with new IDs', ['301', '302', '303', '304', '305'].every((l) => f3.rooms.some((r) => r.label === l && r.id.startsWith('B1-F3'))), f3.rooms.map((r) => `${r.label} ${r.id}`).join(', '));
  check('at the same position', JSON.stringify(f3.rooms.find((r) => r.label === '301').polygon) === JSON.stringify(JSON.parse(original).find((r) => r.label === '201').polygon));
  check('stickers get new codes', f3.qrRecords.length === 1 && f3.qrRecords[0].shortId !== 'a3f9', f3.qrRecords.map((q) => q.shortId).join());
  await fitFloor();
  await shot('3-pasted');
  const route = async (from, to) => {
    await tab('Route test');
    const pickRoom = async (label, r) => {
      const s = page.getByLabel(label, { exact: true });
      await s.selectOption(await s.locator('option').evaluateAll((os, r) => os.find((o) => o.value.startsWith(r[0]) && o.textContent.trim().startsWith(r[1]))?.value, r));
    };
    await pickRoom('Route from', from);
    await pickRoom('Route to', to);
    await page.getByRole('button', { name: /^(Show|Test|Find) / }).click();
    await page.waitForTimeout(200);
    return page.locator('aside').innerText();
  };
  let r = await route(['B1-F3|', '301'], ['B1-F3|', '304']);
  check('the copy routes on its own floor', /Turn|Walk|Arrive|arrive|Go/.test(r) && !/No route/.test(r), r.slice(-160).replace(/\n/g, ' '));
  r = await route(['B1-F1|', '101'], ['B1-F3|', '304']);
  check('and from the ground floor by the same staircase', !/No route/.test(r) && /Floor 3/.test(r), r.slice(-200).replace(/\n/g, ' '));
  await shot('4-route');

  // ── 3. Floors in another order ──
  const links = async () => (await doc()).project.connections.map((c) => `${c.id}:${c.from.floorId}>${c.to.floorId}`);
  await tab('Campus');
  const order = () => page.locator('[data-building="B1"] [data-floor-row]').evaluateAll((l) => l.map((x) => x.dataset.floorRow));
  check('the Floors panel lists the top floor first', (await order()).join() === 'B1-F3,B1-F2,B1-F1', await order());
  await shot('5-floors');
  const beforeOrder = JSON.stringify(await links());
  await page.locator('[data-floor-row="B1-F3"] [draggable]').dragTo(page.locator('[data-floor-row="B1-F2"]'));
  await page.waitForTimeout(200);
  check('dragging a floor changes the order', (await order()).join() === 'B1-F2,B1-F3,B1-F1', await order());
  await page.getByRole('tab', { name: /^Check/ }).click();
  let problems = page.getByRole('list', { name: 'Problems' });
  check('Check finds the link that skips a floor', /no longer neighbours/.test(await problems.innerText()), (await problems.innerText()).slice(0, 300));
  await shot('6-check');
  const fixes = problems.locator('li', { hasText: 'no longer neighbours' });
  for (let i = 0; i < 6 && (await fixes.count()); i++) await fixes.first().getByRole('button', { name: /^Fix/ }).click();
  await page.waitForTimeout(100);
  check('Fix links floor by floor', (await fixes.count()) === 0, (await links()).join(' '));
  r = await route(['B1-F1|', '101'], ['B1-F2|', '214']);
  check('routes still go up after the fix', !/No route/.test(r));
  for (let i = 0; i < 12 && (await order().catch(() => [])).join() !== 'B1-F3,B1-F2,B1-F1'; i++) {
    await tab('Campus');
    await press('Control+z');
  }
  check('undo puts the order and the links back', (await order()).join() === 'B1-F3,B1-F2,B1-F1' && JSON.stringify(await links()) === beforeOrder, (await links()).join(' '));
  for (let i = 0; i < 6 && (await floor()).id !== 'B1-F2'; i++) await press('Control+z');
  check('undo takes the paste and the new floor away', (await doc()).project.floors.every((f) => f.floor.id !== 'B1-F3') && JSON.stringify((await floor()).rooms) === original);

  // ── 4. Moving and turning ──
  await tab('Edit');
  await fitFloor();
  await click(35, 16); // 214
  const before = await room('214');
  await dragAlong([[35, 15], [40, 15]]);
  let after = await room('214');
  const moved = after.polygon[0].x - before.polygon[0].x;
  const door = async (id) => (await floor()).nodes.find((n) => n.id === id);
  check('dragging moves a room with its door', moved > 3 && near((await door('B1-F2-N017')).x, 31 + moved), `${moved}`);
  await press('Control+z');
  check('one undo puts it back', JSON.stringify(await room('214')) === JSON.stringify(before));
  await press('ArrowRight');
  await press('Shift+ArrowUp');
  after = await room('214');
  check('arrow keys nudge by a grid step, Shift by ten', near(after.polygon[0].x, before.polygon[0].x + 1) && near(after.polygon[0].y, before.polygon[0].y + 10), after.polygon[0]);
  while ((await room('214')).polygon[0].y !== before.polygon[0].y || (await room('214')).polygon[0].x !== before.polygon[0].x) await press('Control+z');
  await dragAlong([[-1, -1], [26.5, 14.5]]);
  await press(']');
  const turned = (await floor()).qrRecords.find((q) => q.shortId === 'a3f9');
  check('turning turns the stickers too', turned.bearing === 270, turned);
  await shot('7-turned');
  await press('Control+z');
  await press('Shift+H');
  check('flipping mirrors', (await floor()).qrRecords.find((q) => q.shortId === 'a3f9').bearing === 180 && !near((await room('201')).polygon[0].x, 4));
  await press('Control+z');
  check('undo after each', JSON.stringify((await floor()).rooms) === original);
  const handle = await page.locator('.studio-turn').boundingBox();
  await page.mouse.move(handle.x + 12, handle.y + 12);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(handle.x + 40, handle.y + 120, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.waitForTimeout(80);
  const deg = ((await floor()).qrRecords.find((q) => q.shortId === 'a3f9').bearing - 180 + 360) % 360;
  check('the turn handle with Shift goes in steps of 15°', deg > 0 && deg % 15 === 0, deg);
  await press('Control+z');
  await page.getByRole('button', { name: 'Scale…' }).click();
  const scale = page.getByRole('dialog', { name: 'Scale' });
  check('scaling warns first', /real meters/.test(await scale.innerText()));
  await scale.getByRole('button', { name: 'Cancel' }).click();

  // ── 5. Bulk edit, align, groups, lock, hide ──
  await press('Escape');
  await click(7, 2);
  await shiftClick(14, 2);
  await shiftClick(22, 2);
  const panel = page.getByTestId('selection-panel');
  check('different types show as mixed', (await panel.getByLabel('Type').locator('option:checked').innerText()) === 'mixed');
  await panel.getByLabel('Type').selectOption('office');
  await panel.getByLabel('Hidden from search').check();
  await panel.getByLabel('Label prefix').fill('A-');
  await panel.getByRole('button', { name: 'Set' }).click();
  let rs = (await floor()).rooms.filter((x) => /^A-20/.test(x.label));
  check('bulk edit changes all of them', rs.length === 3 && rs.every((x) => x.type === 'office' && x.hidden), rs.map((x) => x.label).join());
  await shot('8-bulk');
  while (JSON.stringify((await floor()).rooms) !== original) await press('Control+z');
  await press('Control+g');
  await press('Escape');
  await click(7, 2);
  check('a group is picked as one', (await counts()).includes('3 rooms'), await counts());
  const s7 = await spot(7, 2);
  await page.mouse.dblclick(s7.x, s7.y);
  await page.waitForTimeout(80);
  check('double-click edits inside the group', (await page.getByRole('heading', { name: 'Room', exact: true }).count()) === 1);
  await press('Escape');
  check('Esc goes back to the group', (await counts()).includes('3 rooms'));
  await press('Control+Shift+g');
  await press('Escape');
  await click(7, 2);
  await press('Control+Shift+l');
  await click(7, 2);
  check('a locked room can’t be picked', (await page.getByRole('heading', { name: 'Room', exact: true }).count()) === 0);
  await page.getByRole('button', { name: 'Layers' }).click();
  const layers = page.getByRole('dialog', { name: 'Layers' });
  check('Layers lists what is locked', /Locked things \(1\)/.test(await layers.innerText()) && /201/.test(await layers.innerText()));
  await layers.getByLabel('Show Rooms').uncheck();
  check('a layer can be hidden', (await page.locator('.studio-room').count()) === 0);
  await shot('9-layers');
  await layers.getByLabel('Show Rooms').check();
  await layers.getByRole('button', { name: 'Unlock all' }).click();
  await page.getByRole('button', { name: 'Layers', exact: true }).click();

  // ── 6. Menu, palette, shortcuts, measure, overview ──
  await click(14, 2, { button: 'right' });
  const menu = page.getByRole('menu');
  check('right-click opens a menu for the room', /203/.test(await menu.innerText()) && /Duplicate/.test(await menu.innerText()));
  await shot('10-menu');
  await menu.getByRole('menuitem', { name: /^Duplicate/ }).click();
  check('duplicate gives a copy with its own label', (await floor()).rooms.length === 14 && (await floor()).rooms.some((x) => x.label === '203 copy'), (await floor()).rooms.map((x) => x.label).join());
  await press('Control+z');
  await press('Control+k');
  await page.getByLabel('Search actions').fill('all rest');
  await page.getByLabel('Search actions').fill('all doors');
  await shot('11-palette');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(80);
  check('the palette runs an action', /12 doors/.test(await counts()), await counts());
  await press('?');
  check('? shows the shortcuts', /Ctrl\+K/.test(await page.getByRole('dialog', { name: 'Keyboard and mouse' }).innerText()));
  await shot('12-shortcuts');
  await page.keyboard.press('Escape');
  await press('m');
  await page.keyboard.down('Alt');
  await click(4, 0);
  await page.keyboard.up('Alt');
  await click(10, 0);
  await click(10, 4);
  await click(4, 4);
  await click(4, 0);
  check('measuring gives distance and area', /Area 2(3\.9\d*|4(\.0\d*)?) m²/.test(await footer()), await footer());
  await shot('13-measure');
  await press('v');
  await press('Escape');
  const view = page.getByTestId('overview-view');
  const was = await view.getAttribute('x');
  const mini = await page.getByRole('img', { name: 'Overview of the floor' }).boundingBox();
  await page.mouse.click(mini.x + mini.width - 20, mini.y + 20);
  await page.waitForTimeout(150);
  check('the overview moves the map', (await view.getAttribute('x')) !== was);
  const c0 = await page.evaluate(() => window.__studioMap.getCenter());
  await page.mouse.move(600, 400);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(700, 450, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const c1 = await page.evaluate(() => window.__studioMap.getCenter());
  check('Space + drag moves the map', c0.lng !== c1.lng && !(await counts()));

  // ── 7. Another Studio tab has the same clipboard ──
  await fitFloor();
  await click(14, 2);
  await press('Control+c');
  await page.waitForTimeout(600); // autosave
  const two = await context.newPage();
  await two.goto(STUDIO);
  await two.waitForSelector('.studio-room');
  await two.keyboard.press('Control+v');
  await two.waitForTimeout(200);
  const there = await two.evaluate(() => window.__studioDoc.floor.rooms.map((r) => r.label).join());
  check('paste works in another Studio tab', there.endsWith('203 copy'), there);
  await two.close();

  // ── 8. Duplicate a floor, 500+ things ──
  await tab('Campus');
  await page.locator('[data-floor-row="B1-F2"]').getByRole('button', { name: /^More/ }).click();
  await page.locator('[data-floor-row="B1-F2"]').getByRole('button', { name: 'Duplicate…' }).click();
  await page.getByRole('dialog', { name: /^Duplicate/ }).getByRole('button', { name: 'Duplicate' }).click();
  await page.waitForTimeout(200);
  check('a floor can be duplicated with new numbers', (await floor()).id === 'B1-F3' && !!(await room('314')), (await doc()).floorLabel);
  await page.locator('[data-floor-row="B1-F3"]').getByRole('button', { name: /^More/ }).click();
  await page.locator('[data-floor-row="B1-F3"]').getByRole('button', { name: 'Delete…' }).click();
  const del = page.getByRole('dialog', { name: /^Delete/ });
  check('deleting a floor says what goes', /13 rooms/.test(await del.innerText()), await del.innerText());
  await shot('14-delete-floor');
  await del.getByRole('button', { name: 'Delete floor' }).click();
  check('and deletes it', (await order()).join() === 'B1-F2,B1-F1', await order());
  await open('B1-F2');
  await tab('Edit');
  await press('Escape');
  for (let i = 0; i < 3; i++) {
    await press('Control+a');
    await press('Control+d');
  }
  await press('Control+a');
  const n = Number(/(\d+) selected/.exec(await page.getByTestId('selection-panel').innerText())?.[1]);
  await page.waitForTimeout(300);
  await fitFloor();
  const s = await spot(35.5, 15.3);
  const frames = page.evaluate(
    () =>
      new Promise((done) => {
        const gaps = [];
        let last = performance.now();
        const tick = (t) => {
          gaps.push(t - last);
          last = t;
          if (gaps.length < 45) requestAnimationFrame(tick);
          else done(gaps.slice(3).sort((a, b) => a - b));
        };
        requestAnimationFrame(tick);
      }),
  );
  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  await page.mouse.move(s.x + 90, s.y + 40, { steps: 40 });
  const gaps = await frames;
  await shot('15-many');
  const t0 = Date.now();
  await page.mouse.up();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const dropMs = Date.now() - t0;
  check(`dragging ${n} things is smooth`, n >= 500 && gaps[Math.floor(gaps.length * 0.9)] < 40 && dropMs < 700, `90% of frames under ${gaps[Math.floor(gaps.length * 0.9)].toFixed(0)} ms, drop ${dropMs} ms`);
  const t1 = Date.now();
  await press('ArrowRight');
  check('nudging them too', Date.now() - t1 < 700, `${Date.now() - t1} ms`);
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForSelector('.studio-room');
  check('everything is saved', (await floor()).rooms.length > 60, (await floor()).rooms.length);
  check('no errors in the browser', !errors.length, errors.join(' | '));
} catch (e) {
  if (errors.length) console.log('Browser errors:', errors.join(' | '));
  for (const p of browser.contexts().flatMap((c) => c.pages()).slice(0, 1)) await p.screenshot({ path: 'screenshots/editor-failed.png' }).catch(() => {});
  check('the check ran to the end', false, e.stack.slice(0, 900));
} finally {
  await browser.close();
  stopServers();
}
finish('The Studio editor works.');
