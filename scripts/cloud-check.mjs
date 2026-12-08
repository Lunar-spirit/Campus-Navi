// Studio Online tab check (starts its own Studio on http://localhost:5183 with a stand-in Supabase):
// sign in, pick the campus, save the draft and get a conflict when someone else saved in between,
// CSV import previews with row errors (rooms, timetable, exam seating), publish uploads the versioned
// files first and campus.json last, rollback re-uploads the old campus.json, the inbox lists reports.
// Then the phone side: a viewer (5184) built with VITE_CAMPUS_ID=city-college reads exactly what the Studio
// uploaded (the stand-in bucket keeps it), and a new publish shows on its next visit.
// The real database rules are tested in packages/core/src/db/rls.test.ts.
// Screenshots: screenshots/cloud-*.png
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const PORT = 5183;
const BASE = `http://localhost:${PORT}/`;
const SB = 'https://stand-in.supabase.test';
const SAMPLES = resolve('packages/core/samples');
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
mkdirSync('screenshots', { recursive: true });

const VIEWER_PORT = 5184;
const VIEWER = `http://localhost:${VIEWER_PORT}/`;
const portOpen = (port = PORT) => new Promise((r) => createConnection(port, '127.0.0.1').on('connect', function () { this.end(); r(true); }).on('error', () => r(false)));
let server = null;
if (!(await portOpen())) {
  server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--bypass-lock'], {
    cwd: resolve('apps/studio'),
    shell: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: 'stand-in-key' },
  });
  for (let i = 0; i < 160 && !(await portOpen()); i++) await new Promise((r) => setTimeout(r, 250));
}
let viewer = null;
if (!(await portOpen(VIEWER_PORT))) {
  viewer = spawn('npx', ['vite', '--mode', 'http', '--port', String(VIEWER_PORT), '--strictPort', '--bypass-lock'], {
    cwd: resolve('apps/viewer'),
    shell: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: 'stand-in-key', VITE_CAMPUS_ID: 'city-college', VITE_MAPS_URL: '' },
  });
  for (let i = 0; i < 160 && !(await portOpen(VIEWER_PORT)); i++) await new Promise((r) => setTimeout(r, 250));
}

// --- Stand-in Supabase state ---
const USER = { id: '00000000-0000-0000-0000-000000000001', email: 'owner@college.edu', aud: 'authenticated', role: 'authenticated' };
const db = {
  campus: { id: 'city-college', name: 'City College', live_version: null, exam_lookup_enabled: false, reports_enabled: true },
  draft: null, // { doc, version }
  versions: [],
  timetable: null,
  examRows: 0,
  reports: [{ id: 1, floor_id: 'B1-F2', room_id: 'B1-F2-R214', message: 'Room 214 is now the staff room', status: 'new', created_at: '2026-12-07T09:00:00Z' }],
};
const log = []; // storage writes + publish records, in order
const bucket = new Map(); // "published/<campus>/<file>" → { body, cacheControl }: what phones can read
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

async function handle(route) {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname;
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  const body = () => JSON.parse(req.postData() || '{}');
  if (path === '/auth/v1/token') {
    const now = Math.floor(Date.now() / 1000);
    return json(route, { access_token: 'stand-in-token', token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'r', user: USER });
  }
  if (path === '/auth/v1/user') return json(route, USER);
  if (path === '/auth/v1/logout') return route.fulfill({ status: 204 });
  if (path === '/rest/v1/campus_members') return json(route, [{ role: 'owner', campuses: db.campus }]);
  if (path === '/rest/v1/drafts') return json(route, db.draft ? [{ doc: db.draft.doc, version: db.draft.version, updated_at: '2026-12-07T10:00:00Z' }] : []);
  if (path === '/rest/v1/map_versions') {
    const rows = [...db.versions].sort((a, b) => b.version - a.version);
    return json(route, url.searchParams.get('limit') ? rows.slice(0, 1) : rows);
  }
  if (path === '/rest/v1/timetables') {
    if (req.method() === 'POST') return (db.timetable = body().data, json(route, []));
    return json(route, db.timetable ? [{ data: db.timetable }] : []);
  }
  if (path === '/rest/v1/reports') {
    if (req.method() === 'PATCH') return (db.reports[0].status = body().status, json(route, [{ id: 1 }]));
    return json(route, db.reports);
  }
  if (path === '/rest/v1/campuses') return (Object.assign(db.campus, body()), json(route, [{ id: db.campus.id }]));
  if (path.startsWith('/rest/v1/rpc/')) {
    const fn = path.split('/').pop();
    const a = body();
    if (fn === 'save_draft') {
      const current = db.draft?.version ?? 0;
      if (a.p_expected !== current) return json(route, { code: 'P0001', message: 'draft_conflict', details: String(current), hint: 'Someone else saved this campus after you opened it.' }, 400);
      db.draft = { doc: a.p_doc, version: current + 1 };
      return json(route, db.draft.version);
    }
    if (fn === 'record_publish') {
      log.push(`record v${a.p_version}`);
      db.versions.push({ version: a.p_version, note: a.p_note, published_at: new Date().toISOString(), manifest: a.p_manifest });
      db.campus.live_version = a.p_version;
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    }
    if (fn === 'set_live_version') {
      db.campus.live_version = a.p_version;
      return json(route, db.versions.find((v) => v.version === a.p_version).manifest);
    }
    if (fn === 'list_members') return json(route, [{ user_id: USER.id, email: USER.email, role: 'owner' }]);
    if (fn === 'exam_seat_count') return json(route, db.examRows);
    if (fn === 'import_exam_seats') return (db.examRows = (a.p_replace ? 0 : db.examRows) + a.p_rows.length, json(route, a.p_rows.length));
  }
  if (path.startsWith('/storage/v1/object/public/')) {
    // What phones read: the public URL of a published file, exactly as uploaded.
    const file = decodeURIComponent(path.replace('/storage/v1/object/public/', ''));
    const stored = bucket.get(file);
    if (req.method() === 'GET' && stored) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'cache-control': `max-age=${stored.cacheControl}` }, body: stored.body });
    return json(route, { statusCode: '404', error: 'not_found', message: 'Object not found' }, 400); // what Supabase answers for a missing file
  }
  if (path.startsWith('/storage/v1/object/')) {
    if (req.method() === 'GET') return json(route, { error: 'not_found', message: 'Object not found' }, 404);
    const file = decodeURIComponent(path.replace('/storage/v1/object/', ''));
    log.push(`upload ${file}`);
    // supabase-js sends a Blob as multipart form data: cacheControl, then the file.
    const boundary = /boundary=(.+)$/.exec(req.headers()['content-type'] ?? '')?.[1];
    const raw = req.postDataBuffer()?.toString('utf8') ?? '';
    const parts = {};
    if (boundary)
      for (const part of raw.split(`--${boundary}`)) {
        const at = part.indexOf('\r\n\r\n');
        const name = /name="([^"]*)"/.exec(part.slice(0, at))?.[1];
        if (at >= 0 && name !== undefined) parts[name] = part.slice(at + 4).replace(/\r\n$/, '');
      }
    if (file.startsWith('published/')) bucket.set(file,{ body: boundary ? parts[''] : raw, cacheControl: parts.cacheControl ?? '3600' });
    return json(route, { Key: file });
  }
  return json(route, { message: `stand-in has no ${req.method()} ${path}` }, 404);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route(`${SB}/**`, handle);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => void d.accept());

try {
  await page.goto(BASE);
  // Open the sample campus as the project (Files tab → Open map files)
  await page.getByRole('tab', { name: 'Files' }).click();
  const files = ['sample-campus.json', 'sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'].map((f) => join(SAMPLES, f));
  await page.getByLabel('Open map files').setInputFiles(files);
  await page.getByText(/^Opened/).waitFor();

  // Sign in
  await page.getByRole('tab', { name: 'Online' }).click();
  await page.getByLabel('Email').fill(USER.email);
  await page.getByLabel('Password').fill('stand-in-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('region', { name: 'Draft' }).waitFor();
  check('signed in, campus picked with the role', (await page.getByLabel('Campus').inputValue()) === 'city-college');

  // Draft: first save, then a conflict when someone else saved in between
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByText(/Saved as version 1/).waitFor();
  check('first save is version 1', !!db.draft && db.draft.version === 1);
  db.draft.version = 2; // someone else saves
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('alert').filter({ hasText: 'Someone else saved' }).waitFor();
  check('a save based on an old version is refused with a conflict', db.draft.version === 2 && (await page.getByRole('button', { name: 'Keep mine' }).isVisible()));
  await page.screenshot({ path: 'screenshots/cloud-conflict.png' });
  await page.getByRole('button', { name: 'Keep mine' }).click();
  await page.getByText(/Saved as version 3/).waitFor();
  check('“Keep mine” saves on top of their version', db.draft.version === 3);

  // CSV imports: preview with row errors
  await page.getByRole('button', { name: 'Room names & aliases…' }).click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles(join(SAMPLES, 'csv/rooms.csv'));
  await page.getByRole('dialog').getByText(/rows? ready/).waitFor();
  const roomsText = await page.getByRole('dialog').innerText();
  check('rooms CSV: preview + unknown room reported by line', roomsText.includes('Line 5: no room "999"') && roomsText.includes('Physics Lab'), roomsText.match(/\d+ rows? ready[^.]*/)?.[0]);
  await page.screenshot({ path: 'screenshots/cloud-import-rooms.png' });
  await page.getByRole('button', { name: 'Apply to the map' }).click();
  await page.getByText(/Changed \d+ rooms?/).waitFor();
  const aliases = await page.evaluate(() => window.__studioDoc.project.floors.flatMap((f) => f.floor.rooms).concat(window.__studioDoc.floor.rooms).find((r) => r.id === 'B1-F2-R214')?.aliases ?? []);
  const libName = await page.evaluate(() => window.__studioDoc.project.floors.flatMap((f) => f.floor.rooms).concat(window.__studioDoc.floor.rooms).find((r) => r.id === 'B1-F1-R103')?.name);
  check('rooms CSV applied to every floor', aliases.includes('Phy lab') && libName === 'Central Library', `${aliases.join(';')} / ${libName}`);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Section timetables…' }).click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles(join(SAMPLES, 'csv/timetable.csv'));
  await page.getByRole('dialog').getByText(/rows? ready/).waitFor();
  check('timetable CSV: rows ready, room not on the map warned', (await page.getByRole('dialog').innerText()).includes('"Main Lab 2" isn’t on the map'));
  await page.screenshot({ path: 'screenshots/cloud-import-timetable.png' });
  await page.getByRole('button', { name: 'Save timetables' }).click();
  await page.getByText(/Saved 2 sections/).waitFor();
  check('timetable saved for the next publish', db.timetable?.sections?.length === 2);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Exam seating…' }).click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles(join(SAMPLES, 'csv/exam-seats.csv'));
  await page.getByRole('dialog').getByText(/rows? ready/).waitFor();
  const examText = await page.getByRole('dialog').innerText();
  check('exam CSV: PINs masked in the preview, short PIN rejected', examText.includes('48••••') && !examText.includes('482913') && examText.includes('Line 5: PIN must be 4–64 characters'), examText.slice(0, 900).replaceAll('\n', ' | '));
  await page.screenshot({ path: 'screenshots/cloud-import-exam.png' });
  await page.getByRole('button', { name: 'Upload seats' }).click();
  await page.getByText(/Uploaded 3 seats/).waitFor();
  check('exam seats uploaded (write-only)', db.examRows === 3);
  await page.getByRole('button', { name: 'Close' }).click();

  // Publish twice, then roll back
  await page.getByLabel('Publish note').fill('First map');
  await page.getByRole('button', { name: 'Publish map, look and timetables' }).click();
  await page.getByText(/Published version 1/).waitFor();
  const first = log.filter((l) => l.startsWith('upload published/') || l.startsWith('record'));
  check(
    'publish: versioned files, then the record, then campus.json last',
    first.at(-1) === 'upload published/city-college/campus.json' && first.at(-2) === 'record v1' && first.includes('upload published/city-college/B1-F2.v1.json') && first.includes('upload published/city-college/timetable.v1.json'),
    first.join(', '),
  );
  const m1 = db.versions[0].manifest;
  check('published manifest: this campus, timetable file, features', m1.campusId === 'city-college' && m1.timetableFile === 'timetable.v1.json' && m1.features?.reports === true, JSON.stringify({ campusId: m1.campusId, t: m1.timetableFile, f: m1.features }));
  await page.getByLabel('Publish note').fill('Second map');
  await page.getByRole('button', { name: 'Publish map, look and timetables' }).click();
  await page.getByText(/Published version 2/).waitFor();
  log.length = 0;
  await page.getByRole('button', { name: 'Roll back to this' }).click();
  await page.getByText(/Version 1 is live again/).waitFor();
  check('rollback re-uploads only campus.json, pointing at version 1', log.join() === 'upload published/city-college/campus.json' && db.campus.live_version === 1, log.join());
  await page.getByRole('region', { name: 'Publish' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'screenshots/cloud-publish.png' });

  // Publish → phone: a viewer built with VITE_CAMPUS_ID=city-college reads what the Studio uploaded.
  const cc = bucket.get('published/city-college/campus.json');
  check(
    'campus.json uploaded uncached (cacheControl 0), versioned files cached for a year',
    cc?.cacheControl === '0' && bucket.get('published/city-college/B1-F2.v1.json')?.cacheControl === '31536000',
    `campus.json ${cc?.cacheControl}, B1-F2.v1.json ${bucket.get('published/city-college/B1-F2.v1.json')?.cacheControl}`,
  );
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 375, height: 812 });
  phone.on('pageerror', (e) => errors.push(`viewer: ${e.message}`));
  const phoneInfo = async () => {
    await phone.goto(VIEWER + 'dev/info');
    await phone.waitForFunction(() => document.querySelector('[data-testid=info-live]') && !document.querySelector('[data-testid=info-live]').textContent.includes('checking'), null, { timeout: 60000 });
    const out = {};
    for (const id of ['info-campus', 'info-manifest-url', 'info-live', 'info-version', 'info-source']) out[id] = await phone.getByTestId(id).innerText();
    return out;
  };
  let info = await phoneInfo();
  check(
    'phone reads the Studio’s published folder for its campus',
    info['info-manifest-url'] === `${SB}/storage/v1/object/public/published/city-college/campus.json` && /city-college/.test(info['info-campus']),
    info['info-manifest-url'],
  );
  check('phone shows the live version (1, after the rollback) from the Supabase bucket', /version 1 .*city-college/.test(info['info-version']) && /Supabase published bucket/.test(info['info-source']), `${info['info-version']} · ${info['info-source']}`);
  await page.getByLabel('Publish note').fill('Third map');
  await page.getByRole('button', { name: 'Publish map, look and timetables' }).click();
  await page.getByText(/Published version 3, and checked/).waitFor();
  info = await phoneInfo();
  check('a new publish shows on the phone’s next visit', /version 3 .*city-college/.test(info['info-version']) && /map version 3/.test(info['info-live']), `${info['info-version']} · ${info['info-live']}`);
  await phone.screenshot({ path: 'screenshots/cloud-phone-info.png', fullPage: true });
  await phone.goto(VIEWER);
  await phone.locator('input[type=search], input[placeholder]').first().waitFor({ timeout: 30000 });
  await phone.screenshot({ path: 'screenshots/cloud-phone-published.png' });
  await phone.close();

  // Inbox
  const inbox = page.getByRole('region', { name: 'Inbox' });
  await inbox.scrollIntoViewIfNeeded();
  check('inbox lists the anonymous report', (await inbox.innerText()).includes('Room 214 is now the staff room'));
  await inbox.getByRole('button', { name: 'Fixed' }).click();
  await page.waitForTimeout(300);
  check('editors close reports', db.reports[0].status === 'done');
  await page.getByRole('region', { name: 'Team and features' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'screenshots/cloud-team.png' });
} catch (e) {
  check('no unexpected failure', false, String(e?.message ?? e).split('\n')[0]);
  await page.screenshot({ path: 'screenshots/cloud-failure.png' }).catch(() => {});
}
check('no page errors', errors.length === 0, errors.join(' | '));

await browser.close();
for (const proc of [server, viewer]) {
  proc?.kill();
  if (proc && process.platform === 'win32') spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
}
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed` : '\nAll Studio online checks passed');
process.exit(failed ? 1 : 0);
