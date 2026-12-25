// Studio Online tab check (starts its own Studio on http://localhost:5183 with a stand-in Supabase running the real SQL):
// sign in, pick the campus, save the draft and get a conflict when someone else saved in between,
// CSV import previews with row errors (rooms, timetable, exam seating), publish uploads the versioned
// files first and campus.json last, rollback re-uploads the old campus.json, the inbox lists reports.
// Then the phone side: a viewer (5184) built with VITE_CAMPUS_ID=city-college reads exactly what the Studio
// uploaded (the stand-in bucket keeps it), and a new publish shows on its next visit.
// The real database rules are tested in packages/core/src/db/rls.test.ts.
// Screenshots: screenshots/cloud-*.png
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { checklist, serve, stopServers } from './servers.mjs';
import { KEY, openStandIn, SB } from './stand-in.mjs';

const BASE = 'http://localhost:5183/';
const VIEWER = 'http://localhost:5184/';
const SAMPLES = resolve('packages/core/samples');
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });

const USER = { id: '00000000-0000-4000-8000-000000000001', email: 'owner@college.edu' };
const OTHER = { id: '00000000-0000-4000-8000-000000000002', email: 'other@college.edu' };
const sb = await openStandIn({ [USER.email]: USER.id, [OTHER.email]: OTHER.id });
await sb.as(USER.id, `select public.create_campus('city-college', 'City College')`);
await sb.admin(`insert into public.campus_members (campus_id, user_id, role) values ('city-college', $1, 'editor')`, [OTHER.id]);
await sb.admin(`update public.campuses set reports_enabled = true, student_data_allowed = true where id = 'city-college'`);
await sb.admin(`insert into public.reports (campus_id, floor_id, room_id, message) values ('city-college', 'B1-F2', 'B1-F2-R214', 'Room 214 is now the staff room')`);
const { log, bucket } = sb;
const one = async (sql) => (await sb.admin(sql))[0];
const version = async () => (await one('select version from public.drafts'))?.version ?? 0;
await serve('studio', 5183, { VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: KEY });
await serve('viewer', 5184, { VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: KEY, VITE_CAMPUS_ID: 'city-college', VITE_MAPS_URL: '' });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route(`${SB}/**`, sb.handle);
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
  check('signed in, campus picked with the role', (await page.getByLabel('Campus', { exact: true }).inputValue()) === 'city-college');

  // Draft: first save, then a conflict when someone else saved in between
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByText(/Saved as version 1/).waitFor();
  check('first save is version 1', (await version()) === 1);
  // Someone else saves the whole project from a copy that isn't based on this one, and it stops being comparable.
  const saved = (await one('select doc from public.drafts')).doc;
  await sb.as(OTHER.id, 'select public.save_draft($1, $2, 1)', ['city-college', { ...saved, campusName: 'Renamed by someone else' }]);
  await sb.admin('delete from public.draft_snapshots where version = 1');
  await page.evaluate(() => new Promise((done) => (indexedDB.open('campus-studio').onsuccess = (e) => (e.target.result.transaction('files', 'readwrite').objectStore('files').clear().onsuccess = done))));
  await page.reload();
  await page.getByRole('tab', { name: 'Online' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('alert').filter({ hasText: 'Someone else saved' }).waitFor();
  check('a save based on an old version is refused with a conflict', (await version()) === 2 && (await page.getByRole('button', { name: 'Keep mine' }).isVisible()));
  await page.screenshot({ path: 'screenshots/cloud-conflict.png' });
  await page.getByRole('button', { name: 'Keep mine' }).click();
  await page.getByText(/Saved as version 3/).waitFor();
  check('“Keep mine” saves on top of their version', (await version()) === 3);

  // CSV imports: preview with row errors
  const go = (name) => page.getByRole('navigation', { name: 'Online pages' }).getByRole('button', { name }).click();
  await go('Import');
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
  check('timetable saved for the next publish', (await one('select data from public.timetables')).data.sections.length === 2);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Exam seating…' }).click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles(join(SAMPLES, 'csv/exam-seats.csv'));
  await page.getByRole('dialog').getByText(/rows? ready/).waitFor();
  const examText = await page.getByRole('dialog').innerText();
  check('exam CSV: PINs masked in the preview, short PIN rejected', examText.includes('48••••') && !examText.includes('482913') && examText.includes('Line 5: PIN must be 4–64 characters'), examText.slice(0, 900).replaceAll('\n', ' | '));
  await page.screenshot({ path: 'screenshots/cloud-import-exam.png' });
  await page.getByRole('button', { name: 'Upload seats' }).click();
  await page.getByText(/Uploaded 3 seats/).waitFor();
  check('exam seats uploaded (write-only)', (await one('select count(*)::int as n from public.exam_seats')).n === 3);
  await page.getByRole('button', { name: 'Close' }).click();

  // Publish twice, then roll back
  await go('Publish');
  await page.getByLabel('Publish note').fill('First map');
  await page.getByRole('button', { name: 'Publish map, look and timetables' }).click();
  await page.getByText(/Published version 1/).waitFor();
  const first = log.filter((l) => l.startsWith('upload published/') || l === 'record_publish');
  check(
    'publish: versioned files, then the record, then campus.json last',
    first.at(-1) === 'upload published/city-college/campus.json' && first.at(-2) === 'record_publish' && first.includes('upload published/city-college/B1-F2.v1.json') && first.includes('upload published/city-college/timetable.v1.json'),
    first.join(', '),
  );
  const m1 = (await one('select manifest from public.map_versions')).manifest;
  check('published manifest: this campus, timetable file, features', m1.campusId === 'city-college' && m1.timetableFile === 'timetable.v1.json' && m1.features?.reports === true, JSON.stringify({ campusId: m1.campusId, t: m1.timetableFile, f: m1.features }));
  await page.getByLabel('Publish note').fill('Second map');
  await page.getByRole('button', { name: 'Publish map, look and timetables' }).click();
  await page.getByText(/Published version 2/).waitFor();
  log.length = 0;
  await page.getByRole('button', { name: 'Roll back to this' }).click();
  await page.getByText(/Version 1 is live again/).waitFor();
  check('rollback re-uploads only campus.json, pointing at version 1', log.join() === 'set_live_version,upload published/city-college/campus.json' && (await one('select live_version as v from public.campuses')).v === 1, log.join());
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
  await go('Reports');
  const inbox = page.getByRole('region', { name: 'Inbox' });
  await inbox.scrollIntoViewIfNeeded();
  check('inbox lists the anonymous report', (await inbox.innerText()).includes('Room 214 is now the staff room'));
  await inbox.getByRole('listitem').getByRole('button', { name: 'Fixed' }).click();
  await page.waitForTimeout(300);
  check('editors close reports', (await one('select status from public.reports')).status === 'done');
  await go('Team');
  await page.screenshot({ path: 'screenshots/cloud-team.png' });
} catch (e) {
  check('no unexpected failure', false, String(e?.message ?? e).split('\n')[0]);
  await page.screenshot({ path: 'screenshots/cloud-failure.png' }).catch(() => {});
}
check('no page errors', errors.length === 0, errors.join(' | '));

await browser.close();
stopServers();
finish('All Studio online checks passed');
