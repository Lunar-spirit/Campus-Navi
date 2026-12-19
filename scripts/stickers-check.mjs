// Stickers and analytics (starts its own Studio on 5189 and viewer on 5190 against the stand-in Supabase:
// the project's real SQL in an in-memory Postgres, scripts/stand-in.mjs).
//  1. The Studio prints every sticker to an A4 PDF in one click, marks them printed, and then offers only
//     the one whose label changed.
//  2. The PDF is drawn by a real PDF renderer (pdf.js) and every code is read back (jsQR): measured at
//     8 px/mm (the code must be its sticker's size to ±0.3 mm) and at what a phone camera sees from 1 m
//     (a 1280 px wide frame over 1.39 m: 70° view), where every code must still decode to its link.
//  3. A phone opens a printed link (a scan), goes offline, searches for nonsense: the events wait in the
//     phone and go out when it is back online, carrying no personal data. A route, arrival and "I'm lost".
//  4. The dashboard shows the scan and the failed search; one click adds the term as an alias; after
//     publishing the phone finds the room by it. The reports inbox moves a report through its statuses.
// Screenshots: screenshots/stickers-*.png, the PDF: screenshots/stickers.pdf
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { checklist, serve, stopServers } from './servers.mjs';
import { KEY, openStandIn, SB } from './stand-in.mjs';

const STUDIO = 'http://localhost:5189/';
const VIEWER = 'http://localhost:5190';
const SAMPLES = resolve('packages/core/samples');
const CAMERA = { frameWidthPx: 1280, viewWidthMm: 2 * Math.tan((35 * Math.PI) / 180) * 1000 }; // 1 m away, 70° wide
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });
const OWNER = 'olive@city.edu';
const sb = await openStandIn({ [OWNER]: '00000000-0000-4000-8000-000000000001' });
await serve('studio', 5189, { VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: KEY, VITE_VIEWER_URL: VIEWER });
await serve('viewer', 5190, { VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: KEY, VITE_CAMPUS_ID: 'city-college', VITE_MAPS_URL: '' });

const sampleFiles = ['sample-campus.json', 'sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'];
const stickers = sampleFiles.slice(1).flatMap((f) => JSON.parse(readFileSync(join(SAMPLES, f), 'utf8')).qrRecords ?? []);

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
const studioContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await studioContext.route(`${SB}/**`, sb.handle);
const studio = await studioContext.newPage();
studio.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
studio.on('dialog', (d) => void d.accept());
let page = studio; // for the failure screenshot
const tab = (name) => studio.getByRole('tab', { name, exact: true }).click();
const online = async (name) => (await tab('Online'), await studio.getByRole('navigation', { name: 'Online pages' }).getByRole('button', { name }).click());
const said = (p, text, timeout = 15000) => p.getByText(text).first().waitFor({ timeout });
const printPanel = () => studio.getByRole('region', { name: 'Print stickers' });
async function makePdf(name) {
  const [download] = await Promise.all([studio.waitForEvent('download'), printPanel().getByRole('button', { name: /^Make PDF/ }).click()]);
  const to = `screenshots/${name}`;
  copyFileSync(await download.path(), to);
  return { file: to, suggested: download.suggestedFilename() };
}
async function publish(version) {
  await online('Draft');
  await studio.getByRole('button', { name: 'Save draft' }).click();
  await said(studio, /^Saved as version/);
  await online('Publish');
  await studio.getByRole('button', { name: /^Publish map/ }).click();
  await said(studio, `Published version ${version}`, 30000);
}

/** Draws the PDF with pdf.js in a browser and reads every code back with jsQR, at two resolutions. */
async function readPdf(file) {
  const own = await chromium.launch(); // its own browser: big canvases, away from the phone's map
  const p = await own.newPage();
  const files = { '/pdf.mjs': 'node_modules/pdfjs-dist/build/pdf.mjs', '/pdf.worker.mjs': 'node_modules/pdfjs-dist/build/pdf.worker.mjs', '/jsQR.js': 'node_modules/jsqr/dist/jsQR.js', '/stickers.pdf': file };
  await p.route('http://pdf-check.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script src="/jsQR.js"></script><body></body>' });
    const type = path.endsWith('.pdf') ? 'application/pdf' : 'text/javascript';
    return route.fulfill({ contentType: type, body: readFileSync(files[path]) });
  });
  await p.goto('http://pdf-check.test/');
  const out = await p.evaluate(async (camera) => {
    const pdfjs = await import('/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
    const doc = await pdfjs.getDocument({ url: '/stickers.pdf' }).promise;
    const PX_PER_MM = 8;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pg = await doc.getPage(n);
      const vp = pg.getViewport({ scale: (PX_PER_MM * 25.4) / 72 });
      const big = Object.assign(document.createElement('canvas'), { width: Math.round(vp.width), height: Math.round(vp.height) });
      await pg.render({ canvasContext: big.getContext('2d'), viewport: vp }).promise;
      const pageMm = { w: vp.width / PX_PER_MM, h: vp.height / PX_PER_MM };
      // What the phone camera sees: the page shrunk to the camera's pixels per millimetre (smoothed).
      const camPxPerMm = camera.frameWidthPx / camera.viewWidthMm;
      const small = Object.assign(document.createElement('canvas'), { width: Math.round(pageMm.w * camPxPerMm), height: Math.round(pageMm.h * camPxPerMm) });
      const sctx = small.getContext('2d');
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      // shrink in halves (like a camera's sensor averaging), then to the final size
      let src = big;
      while (src.width / 2 > small.width) {
        const half = Object.assign(document.createElement('canvas'), { width: Math.round(src.width / 2), height: Math.round(src.height / 2) });
        const h = half.getContext('2d');
        h.imageSmoothingQuality = 'high';
        h.drawImage(src, 0, 0, half.width, half.height);
        src = half;
      }
      sctx.drawImage(src, 0, 0, small.width, small.height);
      /** Every code found in windows sliding over the page (jsQR reads one code per picture). */
      const scan = (canvas, pxPerMm, winMm, stepMm) => {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const found = new Map();
        for (let y = 0; y < pageMm.h; y += stepMm)
          for (let x = 0; x < pageMm.w; x += stepMm) {
            const w = Math.min(canvas.width - Math.round(x * pxPerMm), Math.round(winMm * pxPerMm));
            const h = Math.min(canvas.height - Math.round(y * pxPerMm), Math.round(winMm * pxPerMm));
            if (w < 20 || h < 20) continue;
            const img = ctx.getImageData(Math.round(x * pxPerMm), Math.round(y * pxPerMm), w, h);
            const code = window.jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
            if (!code || !code.data || found.has(code.data)) continue;
            const l = code.location;
            const side = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) / pxPerMm;
            found.set(code.data, { sizeMm: (side(l.topLeftCorner, l.topRightCorner) + side(l.bottomLeftCorner, l.bottomRightCorner) + side(l.topLeftCorner, l.bottomLeftCorner) + side(l.topRightCorner, l.bottomRightCorner)) / 4 });
          }
        return Object.fromEntries(found);
      };
      pages.push({
        pageMm,
        sharp: { ...scan(big, PX_PER_MM, 150, 20), ...scan(big, PX_PER_MM, 100, 20) },
        camera: scan(small, camPxPerMm, 150, 15),
        cameraPxPerMm: camPxPerMm,
        png: n === 1 ? big.toDataURL('image/png') : null,
        cameraPng: n === 1 ? small.toDataURL('image/png') : null,
      });
    }
    return pages;
  }, CAMERA);
  await own.close();
  const first = out[0];
  if (first?.png) writeFileSync('screenshots/stickers-page1.png', Buffer.from(first.png.split(',')[1], 'base64'));
  if (first?.cameraPng) writeFileSync('screenshots/stickers-page1-at-1m.png', Buffer.from(first.cameraPng.split(',')[1], 'base64'));
  return out;
}

try {
  // ── The Studio: a campus with the sample map, published ──
  await studio.goto(STUDIO);
  await tab('Online');
  await studio.getByLabel('Email').fill(OWNER);
  await studio.getByLabel('Password').fill('stand-in-password');
  await studio.getByRole('button', { name: 'Sign in', exact: true }).click();
  await studio.getByRole('button', { name: 'Sign out' }).waitFor();
  await tab('Files');
  await studio.getByLabel('Open map files').setInputFiles(sampleFiles.map((f) => join(SAMPLES, f)));
  await said(studio, /^Opened/);
  await tab('Online');
  await studio.getByLabel('College / campus name').fill('City College');
  await studio.getByRole('button', { name: 'Create campus' }).click();
  await said(studio, 'Created City College');
  await publish(1);

  // ── 1. Print every sticker in one click ──
  await tab('Campus');
  await printPanel().waitFor();
  const counts = await printPanel().innerText();
  check('the Campus tab counts the stickers to print', counts.includes(`${stickers.length} stickers on the campus · ${stickers.length} new · 0 changed`), counts.split('\n')[1]);
  const all = await makePdf('stickers.pdf');
  const status = await printPanel().getByRole('status').innerText();
  check('one click makes an A4 PDF of every sticker', status.includes(`Saved ${stickers.length} stickers`) && all.suggested.endsWith('.pdf'), status.split('\n')[0]);
  await printPanel().screenshot({ path: 'screenshots/stickers-print-panel.png' });
  await printPanel().getByRole('button', { name: /^Mark these/ }).click();
  check('after "mark as printed" nothing is new or changed', (await printPanel().innerText()).includes('0 new · 0 changed'));
  const floorSticker = (await studio.getByRole('list', { name: 'Stickers on this floor' }).getByRole('listitem').first().getByRole('button').first().innerText()).trim();
  await studio.getByLabel(`Sticker ${floorSticker} label`).fill('Main Block entrance, by the notice board');
  await studio.getByLabel(`Sticker ${floorSticker} label`).blur();
  check('a changed label makes that sticker "reprint"', (await printPanel().innerText()).includes('0 new · 1 changed') && (await studio.getByRole('list', { name: 'Stickers on this floor' }).getByText('reprint').count()) === 1);
  await printPanel().getByLabel(/Only new or changed/).check();
  await makePdf('stickers-changed.pdf');
  check('"only new or changed" prints just that one', (await printPanel().getByRole('status').innerText()).includes('Saved 1 sticker on 1 A4 page'));
  await studio.screenshot({ path: 'screenshots/stickers-studio-print.png' });

  // ── 2. Read the PDF back: sizes with a "ruler", and codes at 1 m ──
  const pdfPages = await readPdf('screenshots/stickers.pdf');
  const text = readFileSync('screenshots/stickers.pdf', 'latin1');
  check('the PDF pages are A4 (210 × 297 mm)', pdfPages.every((p) => Math.abs(p.pageMm.w - 210) < 0.2 && Math.abs(p.pageMm.h - 297) < 0.2) && text.includes('/PrintScaling /None'), pdfPages.map((p) => `${p.pageMm.w.toFixed(1)}×${p.pageMm.h.toFixed(1)}`).join(', '));
  const link = (q) => `${VIEWER}/c/city-college/q/${q.shortId}`;
  const sharp = Object.assign({}, ...pdfPages.map((p) => p.sharp));
  const atOneMetre = Object.assign({}, ...pdfPages.map((p) => p.camera));
  const sizes = stickers.map((q) => [q.shortId, q.sizeMm, sharp[link(q)]?.sizeMm]);
  check('every printed code holds its sticker’s link', stickers.every((q) => sharp[link(q)]) && Object.keys(sharp).every((t) => stickers.some((q) => link(q) === t)), `${Object.keys(sharp).length} codes read: ${Object.keys(sharp).map((t) => t.split('/').pop()).join(', ')}`);
  check('every code measures its sticker’s size (±0.3 mm)', sizes.every(([, want, got]) => got !== undefined && Math.abs(got - want) <= 0.3), sizes.map(([id, w, g]) => `${id} ${w}→${g?.toFixed(2)}`).join(', '));
  check(
    'every code still reads at what a phone sees from 1 m (1280 px over 1.39 m)',
    stickers.every((q) => atOneMetre[link(q)]),
    `${Object.keys(atOneMetre).length} of ${stickers.length} at ${pdfPages[0].cameraPxPerMm.toFixed(2)} px/mm = ${(80 * pdfPages[0].cameraPxPerMm).toFixed(0)} px for an 80 mm code`,
  );

  // ── 3. The phone: scan a printed code, search for nonsense offline, back online ──
  const phoneContext = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await phoneContext.addInitScript(() => {
    localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
    localStorage.setItem('campus-nav:nav-mode', 'steps');
  });
  const sent = [];
  await phoneContext.route(`${SB}/**`, (route) => {
    const req = route.request();
    if (req.url().endsWith('/rpc/log_events') && req.method() === 'POST') sent.push({ body: JSON.parse(req.postData()), headers: req.headers() });
    return sb.handle(route);
  });
  const phone = (page = await phoneContext.newPage());
  phone.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  phone.on('crash', () => console.log('phone page crashed at', phone.url()));
  const scanned = stickers.find((q) => q.shortId === floorSticker) ?? stickers[0];
  await phone.goto(link(scanned)); // what the camera app opens
  await phone.getByText('You are here').first().waitFor({ timeout: 20000 });
  const queued = () =>
    phone.evaluate(
      () =>
        new Promise((res) => {
          const r = indexedDB.open('campus-nav-events');
          r.onsuccess = () => {
            const db = r.result;
            if (!db.objectStoreNames.contains('queue')) return res([]);
            const all = db.transaction('queue').objectStore('queue').getAll();
            all.onsuccess = () => res(all.result.map((x) => x.event));
          };
          r.onerror = () => res([]);
        }),
    );
  await phone.waitForTimeout(500);
  await phoneContext.setOffline(true);
  const search = phone.getByRole('searchbox').first();
  await search.fill('xyzzy hall');
  await said(phone, 'No rooms match');
  await phone.waitForTimeout(2000);
  await phone.screenshot({ path: 'screenshots/stickers-phone-failed-search.png' });
  const waiting = await queued();
  check('offline, the scan and the failed search wait on the phone', waiting.some((e) => e.kind === 'scan' && e.sticker === scanned.shortId) && waiting.some((e) => e.kind === 'search_fail' && e.term === 'xyzzy hall') && sent.length === 0, JSON.stringify(waiting));
  await phoneContext.setOffline(false);
  await phone.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 40 && !(await sb.admin("select count(*)::int as n from public.events where kind = 'search_fail'"))[0].n; i++) await phone.waitForTimeout(250);
  const stored = await sb.admin('select day::text, kind, sticker, floor_id, room_id, term from public.events order by id');
  check('back online they are sent in one batch and stored', sent.length === 1 && stored.length === 2 && stored[0].kind === 'scan' && stored[1].term === 'xyzzy hall', `${sent.length} request(s), ${JSON.stringify(stored)}`);
  check('the phone’s queue is empty again', (await queued()).length === 0);

  // a route to a room on the same floor, Next until arrived, then "I'm lost"
  await search.fill('103');
  await phone.getByRole('list', { name: 'Search results' }).getByRole('button').first().click();
  await phone.waitForURL(/\/nav\?/);
  const arrived = phone.getByText('You have arrived');
  await phone.waitForTimeout(1500);
  for (let i = 0; i < 12 && !(await arrived.isVisible()); i++) {
    await phone.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Next' && !b.disabled)?.click()); // a step at walking pace
    await phone.waitForTimeout(1600);
  }
  check('the route was followed to the end', await arrived.isVisible());
  await phone.getByRole('button', { name: /I’m lost/ }).click();
  await phone.getByRole('button', { name: 'Search instead' }).click();
  await phone.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange')); // the phone locks: what's waiting goes out
  });
  for (let i = 0; i < 40 && !(await sb.admin("select count(*)::int as n from public.events where kind = 'lost'"))[0].n; i++) await phone.waitForTimeout(250);
  const kinds = (await sb.admin('select kind from public.events order by id')).map((r) => r.kind);
  check('a search, route start, arrival and "I’m lost" are counted', ['search', 'route_start', 'arrive', 'lost'].every((k) => kinds.includes(k)), kinds.join(', '));
  const allEvents = sent.flatMap((s) => s.body.p_events);
  const allowed = ['kind', 'day', 'sticker', 'floor', 'room', 'term', 'value'];
  check(
    'events carry no personal data: allowed fields only, the day without a time, the anonymous key',
    allEvents.every((e) => Object.keys(e).every((k) => allowed.includes(k)) && /^\d{4}-\d{2}-\d{2}$/.test(e.day)) &&
      sent.every((s) => Object.keys(s.body).sort().join() === 'p_campus,p_events' && s.headers.authorization === `Bearer ${KEY}` && !s.headers.cookie),
    `${allEvents.length} events in ${sent.length} requests`,
  );
  const cols = (await sb.admin(`select column_name from information_schema.columns where table_name = 'events' order by ordinal_position`)).map((c) => c.column_name);
  check('the database keeps no time, user, device or address with them', cols.join() === 'id,campus_id,day,kind,sticker,floor_id,room_id,term,value', cols.join());

  // a report for the inbox
  await phone.goto(`${VIEWER}/report?room=B1-F2-R214`);
  await phone.getByLabel('What’s wrong?').fill('The projector in 214 is gone');
  await phone.getByRole('button', { name: 'Send report' }).click();
  await said(phone, 'Thanks!');

  // ── 4. The dashboard: the scan and the failed search; add it as an alias ──
  page = studio;
  await online('Dashboard');
  const summary = studio.getByRole('region', { name: 'Dashboard summary' });
  await summary.getByText('Scans').waitFor();
  await summary.screenshot({ path: 'screenshots/stickers-dashboard-summary.png' });
  await summary.getByRole('button', { name: 'Open the dashboard' }).click();
  const dash = studio.getByRole('dialog', { name: 'Dashboard' });
  await dash.getByRole('region', { name: 'Totals' }).waitFor();
  const totals = await dash.getByRole('region', { name: 'Totals' }).innerText();
  check('the dashboard shows the scan', /Sticker scans\s*1\b/.test(totals), totals.replace(/\n/g, ' '));
  const row = dash.getByRole('row', { name: `Sticker ${scanned.shortId}` });
  check('sticker health: the scanned sticker works, the others were never scanned', (await row.innerText()).includes('Working') && (await dash.getByRole('region', { name: 'Sticker health' }).getByText('Never scanned').count()) === stickers.length - 1);
  const failed = dash.getByRole('listitem', { name: 'Failed search “xyzzy hall”' });
  check('the failed search is listed', (await failed.innerText()).includes('1×'), (await failed.innerText()).replace(/\n/g, ' '));
  check('route completion is shown', (await dash.getByRole('region', { name: 'Routes' }).innerText()).includes('100%'));
  await studio.screenshot({ path: 'screenshots/stickers-dashboard.png' });
  await failed.getByRole('combobox').selectOption({ label: '214 · Physics Lab' }).catch(async () => failed.getByRole('combobox').selectOption('B1-F2-R214'));
  await failed.getByRole('button', { name: 'Add as alias' }).click();
  await dash.getByRole('status').waitFor();
  check('one click adds the term as an alias', (await dash.getByRole('status').innerText()).includes('Added “xyzzy hall”') && (await failed.innerText()).includes('Found now'), await dash.getByRole('status').innerText());
  const alias = await studio.evaluate(() => [window.__studioDoc, ...window.__studioDoc.project.floors].flatMap((f) => f.floor.rooms).find((r) => r.id === 'B1-F2-R214')?.aliases);
  check('the room now has the alias in the map', alias?.includes('xyzzy hall'), JSON.stringify(alias));
  await studio.screenshot({ path: 'screenshots/stickers-dashboard-alias.png' });
  await dash.getByRole('button', { name: 'Close' }).click();
  await publish(2);

  // the phone finds the room by it after the update
  page = phone;
  await phone.goto(`${VIEWER}/`);
  await phone.getByRole('heading', { name: 'Where do you want to go?' }).waitFor();
  await phone.getByRole('searchbox').first().fill('xyzzy hall');
  const hit = phone.getByRole('list', { name: 'Search results' }).getByRole('button').first();
  await hit.waitFor();
  check('after publishing, the phone finds room 214 by the new alias', (await hit.innerText()).includes('214'), (await hit.innerText()).replace(/\n/g, ' '));
  await phone.screenshot({ path: 'screenshots/stickers-phone-alias-found.png' });

  // ── Reports inbox statuses ──
  page = studio;
  await online('Reports');
  const inbox = studio.getByRole('region', { name: 'Inbox' });
  const report = inbox.getByRole('listitem').filter({ hasText: 'The projector in 214 is gone' });
  await report.waitFor();
  check('the report arrives as New, with the room’s name', (await report.innerText()).includes('New') && (await report.innerText()).includes('214'));
  await report.getByRole('button', { name: 'Looking into it' }).click();
  await report.getByText('Looking into it').first().waitFor();
  await report.getByRole('button', { name: 'Add note' }).click();
  await report.getByLabel('Note for the team').fill('Asked the lab assistant');
  await report.getByRole('button', { name: 'Save note' }).click();
  await report.getByText('Note: Asked the lab assistant').waitFor();
  await inbox.screenshot({ path: 'screenshots/stickers-inbox.png' });
  await report.getByRole('button', { name: 'Fixed' }).click();
  await inbox.getByRole('button', { name: 'Open (0)' }).waitFor();
  await inbox.getByRole('button', { name: 'Fixed (1)' }).click();
  const fixed = await inbox.getByRole('listitem').first().innerText();
  const row2 = (await sb.admin('select status, note, updated_by is not null as by from public.reports'))[0];
  check('statuses: new → looking into it → fixed, with the note and who changed it', fixed.includes('Fixed') && row2.status === 'done' && row2.note === 'Asked the lab assistant' && row2.by, JSON.stringify(row2));
  check('no errors in the pages', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('no unexpected failure', false, String(e?.message ?? e).split('\n')[0]);
  await page.screenshot({ path: 'screenshots/stickers-failure.png' }).catch(() => {});
}
await browser.close();
stopServers();
finish('All sticker and analytics checks passed');
