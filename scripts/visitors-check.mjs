// Studio Visitors tab end to end (npm run check:visitors). Starts its own Studio (5193) and viewer (5194,
// reading /maps/): opens the sample campus, closes the corridor by the Science Block stairs with the Closure
// tool until later today, places a fire extinguisher with the Exit tool, builds a two-stop tour, adds an exam
// day and an event, sees Check's Visitors warnings, sends the map to the phone app, and on the phone the
// route goes round the closure by the lift. Maps already sent to the phone app are put back afterwards.
// Screenshots: screenshots/visitors-*.png.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checklist, serve, stopServers } from './servers.mjs';

const STUDIO_PORT = 5193;
const VIEWER_PORT = 5194;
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

/** A date-time box value (the computer's own time) this many hours from now, on the hour. */
const hoursFromNow = (h) => {
  const d = new Date(Date.now() + h * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    if (!sessionStorage.getItem('visitors-check-started')) {
      localStorage.clear();
      localStorage.setItem('campus-studio:guide', 'closed');
      indexedDB.deleteDatabase('campus-studio');
      sessionStorage.setItem('visitors-check-started', '1');
    }
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
  await page.goto(STUDIO);
  await page.waitForSelector('.studio-map');
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  const doc = () => page.evaluate(() => window.__studioDoc);
  const extras = async () => (await doc()).project.extras;
  const screen = (p) =>
    page.evaluate(([x, y]) => {
      const m = window.__studioMap;
      const pt = m.latLngToContainerPoint([y, x]);
      const r = m.getContainer().getBoundingClientRect();
      return { x: r.left + pt.x, y: r.top + pt.y };
    }, [p.x, p.y]);
  const clickAt = async (p) => {
    const s = await screen(p);
    await page.mouse.move(s.x, s.y);
    await page.mouse.click(s.x, s.y);
    await page.waitForTimeout(120);
  };

  // ── Open the sample campus, go to the Science Block ground floor ──
  await tab('Files');
  await page.getByLabel('Open map files').setInputFiles(sampleFiles.map((f) => join(SAMPLES, f)));
  await page.getByText(/^Opened/).first().waitFor({ timeout: 15000 });
  await page.locator('[data-floor="B2-F1"]').click();
  await page.waitForFunction(() => window.__studioDoc.floor.id === 'B2-F1');
  check('the Studio has a Visitors tab and Closure / Exit tools', (await page.getByRole('tab', { name: 'Visitors' }).count()) === 1 && (await page.getByRole('button', { name: /^Closure/ }).count()) === 1 && (await page.getByRole('button', { name: /^Exit/ }).count()) === 1);

  // ── Closure tool: click the corridor line by the stairs ──
  const floor = (await doc()).floor;
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  const stairs = floor.nodes.find((n) => n.kind === 'stairs');
  const stairsEdge = floor.edges.find((e) => e.from === stairs.id || e.to === stairs.id);
  const mid = (e) => ({ x: (byId.get(e.from).x + byId.get(e.to).x) / 2, y: (byId.get(e.from).y + byId.get(e.to).y) / 2 });
  await page.keyboard.press('k');
  await page.getByRole('button', { name: /^Closure/ }).waitFor();
  await clickAt(mid(stairsEdge));
  let x = await extras();
  check('a click with the Closure tool starts a closure with that path line', x?.closures.length === 1 && x.closures[0].edgeIds.includes(stairsEdge.id) && x.closures[0].floorId === 'B2-F1', JSON.stringify(x?.closures));
  check('the closed line is drawn in the closure colour', (await page.locator('.studio-edge--closed').count()) >= 1);
  await page.screenshot({ path: 'screenshots/visitors-closure-tool.png' });

  // Reason and end time in the Visitors tab.
  await tab('Visitors');
  const closureCard = page.locator('[data-closure]').first();
  await closureCard.getByLabel('Reason (phones show it)').fill('Floor cleaning');
  await closureCard.getByLabel('Until').fill(hoursFromNow(3));
  x = await extras();
  check('the reason and end time are saved with the closure', x.closures[0].reason === 'Floor cleaning' && Date.parse(x.closures[0].until) > Date.now() + 2 * 3600 * 1000, JSON.stringify(x.closures[0]));

  // ── Exit tool: a fire extinguisher in the workshop corridor ──
  const before = (await doc()).floor.exits.length;
  await page.getByRole('button', { name: /^Exit/ }).click();
  await page.getByLabel('What to place').selectOption('extinguisher');
  const workshop = floor.rooms.find((r) => r.id === 'B2-F1-R104');
  const c = workshop.polygon.reduce((s, p) => ({ x: s.x + p.x / workshop.polygon.length, y: s.y + p.y / workshop.polygon.length }), { x: 0, y: 0 });
  await clickAt(c);
  const exits = (await doc()).floor.exits;
  check('a click with the Exit tool places the chosen kind', exits.length === before + 1 && exits.at(-1).kind === 'extinguisher', JSON.stringify(exits.at(-1)));
  check('the exit is drawn on the Studio map', (await page.locator('.studio-exit').count()) === exits.length);
  await page.keyboard.press('v');

  // ── Tour, exam day, event ──
  await tab('Visitors');
  await page.getByLabel('New tour name').fill('Lab tour');
  await page.getByLabel('New tour name').press('Enter');
  await page.getByLabel('Add a stop to Lab tour').selectOption('B2-F1-R101');
  await tab('Check');
  check('Check warns about a tour with one stop', await page.getByText(/Lab tour.*at least 2 stops/).isVisible());
  await tab('Visitors');
  await page.getByLabel('Add a stop to Lab tour').selectOption('B2-F2-R201');
  await page.getByLabel('Note at stop 2 of Lab tour').fill('The chemistry lab.');
  await page.getByLabel('Add an exam day').fill('2027-04-05');
  await page.getByRole('button', { name: 'Add day' }).click();
  await page.getByLabel('Add an exam hall').selectOption('B2-F1-R102');
  await page.getByLabel('New event name').fill('Open day');
  await page.getByLabel('New event name').press('Enter');
  await page.getByLabel('Add a place to Open day').selectOption('B2-F1-R101');
  x = await extras();
  const tour = x.tours.find((t) => t.name === 'Lab tour');
  check('the tour has its two stops in order, with the note', tour?.stops.map((s) => s.roomId).join() === 'B2-F1-R101,B2-F2-R201' && tour.stops[1].note === 'The chemistry lab.', JSON.stringify(tour));
  check('the exam day and hall are added', x.exam.days.includes('2027-04-05') && x.exam.hallIds.includes('B2-F1-R102'), JSON.stringify(x.exam));
  check('the event has its place', x.events.some((e) => e.name === 'Open day' && e.places[0]?.roomId === 'B2-F1-R101'));
  await page.screenshot({ path: 'screenshots/visitors-tab.png' });

  // Undo takes the last change back (extras are part of the document).
  await page.locator('body').click({ position: { x: 700, y: 880 } });
  await page.keyboard.press('Control+z');
  check('undo takes back the last Visitors change', !(await extras()).events.find((e) => e.name === 'Open day')?.places.length);
  await page.keyboard.press('Control+y');

  // ── Send to the phone app ──
  rmSync(MAPS, { recursive: true, force: true });
  await tab('Files');
  await page.getByRole('button', { name: /Send to the phone app/ }).click();
  await page.getByRole('status').filter({ hasText: 'Sent to the phone app' }).waitFor({ timeout: 20000 });
  const campus = JSON.parse(readFileSync(`${MAPS}/campus.json`, 'utf8'));
  const b2f1File = readdirSync(MAPS).find((f) => f.startsWith('B2-F1.'));
  const b2f1 = JSON.parse(readFileSync(`${MAPS}/${b2f1File}`, 'utf8'));
  check('campus.json carries the closure, tour, exam day and event', campus.closures.some((cl) => cl.reason === 'Floor cleaning' && cl.edgeIds.includes(stairsEdge.id)) && campus.tours.some((t) => t.name === 'Lab tour') && campus.exam.days.includes('2027-04-05') && campus.events.some((e) => e.name === 'Open day'));
  check('the floor file carries the exits', b2f1.exits.some((e) => e.kind === 'extinguisher'));
  check('studio: no page errors', errors.length === 0, errors.join(' | '));

  // ── On the phone: the route goes round the closure ──
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await phone.addInitScript(() => {
    localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
    localStorage.setItem('campus-nav:nav-mode', 'steps');
  });
  const p = await phone.newPage();
  p.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  await p.goto(`${VIEWER}nav?from=B2-F1-R101&to=B2-F2-R201`);
  await p.getByTestId('detour').waitFor({ timeout: 30000 });
  check('the phone says the route goes round the closure', /Floor cleaning/.test(await p.getByTestId('detour').innerText()));
  await p.getByTestId('step-list-toggle').click();
  const steps = await p.getByTestId('step-list').innerText();
  check('… and takes the lift instead of the closed stairs', /elevator|lift/i.test(steps) && !/stairs/i.test(steps), steps.split('\n').slice(0, 6).join(' / '));
  await p.screenshot({ path: 'screenshots/visitors-phone-detour.png' });
  await p.goto(`${VIEWER}tours`);
  await p.locator('section[aria-label="Tours"]').waitFor({ timeout: 20000 });
  check('the new tour is offered on the phone', /Lab tour/.test(await p.locator('section[aria-label="Tours"]').innerText()));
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
finish('Visitors check passed: closure drawn in the Studio routes phones round it; exits, tour, exam day and event published.');
