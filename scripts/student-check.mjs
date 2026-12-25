// Student features check (starts its own viewer on http://localhost:5182 with a stand-in Supabase):
// the published manifest is loaded (timetable file + feature flags), section picker remembered,
// today's classes with the current/next class highlighted and Navigate, exam lookup locking after
// 5 wrong tries (the stand-in follows the same rules as the database function, which is tested for
// real in packages/core/src/db/rls.test.ts), "report wrong info", and a rollback reaching the phone.
// Screenshots: screenshots/student-*.png (375×812).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { openMore, pressInMore } from './phone-ui.mjs';

const PORT = 5182;
const BASE = `http://localhost:${PORT}/`;
const FAKE_SUPABASE = 'https://stand-in.supabase.test';
const SAMPLES = resolve('packages/core/samples');
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
mkdirSync('screenshots', { recursive: true });

const portOpen = () => new Promise((r) => createConnection(PORT, '127.0.0.1').on('connect', function () { this.end(); r(true); }).on('error', () => r(false)));
let server = null;
if (!(await portOpen())) {
  server = spawn('npx', ['vite', '--mode', 'http', '--port', String(PORT), '--strictPort', '--bypass-lock'], {
    cwd: resolve('apps/viewer'),
    shell: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_SUPABASE_URL: FAKE_SUPABASE, VITE_SUPABASE_ANON_KEY: 'stand-in-key', VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/' },
  });
  for (let i = 0; i < 120 && !(await portOpen()); i++) await new Promise((r) => setTimeout(r, 250));
}

// --- What the publish put in the bucket (two versions, to roll back between) ---
const sampleCampus = JSON.parse(readFileSync(join(SAMPLES, 'sample-campus.json'), 'utf8'));
const v2 = { ...sampleCampus, mapVersion: 2, timetableFile: 'timetable.v2.json', features: { examLookup: true, reports: true } };
const v1 = { ...sampleCampus, mapVersion: 1 }; // before timetables and student features
let live = v2;

// --- Stand-in for the two public database functions ---
const seats = { '1AB21CS001': { pin: '482913', hall: 'Hall 2 (S102)', seat: 'B14', exam: 'Maths III' } };
const fails = new Map();
const lockedUntil = new Map();
const reports = [];
function examLookup({ p_usn, p_pin }) {
  const usn = String(p_usn).toUpperCase().replace(/\s/g, '');
  const until = lockedUntil.get(usn) ?? 0;
  if (until > Date.now()) return { status: 'locked', retryAfter: Math.ceil((until - Date.now()) / 1000) };
  const s = seats[usn];
  if (s && s.pin === p_pin) return (fails.delete(usn), { status: 'ok', hall: s.hall, seat: s.seat, exam: s.exam });
  const n = (fails.get(usn) ?? 0) + 1;
  fails.set(usn, n);
  if (n >= 5) return (lockedUntil.set(usn, Date.now() + 15 * 60_000), fails.delete(usn), { status: 'locked', retryAfter: 900 });
  return { status: 'wrong', triesLeft: 5 - n };
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
await context.addInitScript(() => localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false })));
await context.route('**/maps/**', (route) => {
  const file = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop());
  const json = file === 'campus.json' ? live : file.startsWith('timetable.') ? JSON.parse(readFileSync(join(SAMPLES, 'sample-timetable.json'), 'utf8')) : JSON.parse(readFileSync(join(SAMPLES, file), 'utf8'));
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
});
await context.route(`${FAKE_SUPABASE}/**`, async (route) => {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
  const body = JSON.parse(req.postData() ?? '{}');
  const fn = new URL(req.url()).pathname.split('/').pop();
  const ok = (j) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(j) });
  if (fn === 'exam_lookup') return ok(examLookup(body));
  if (fn === 'submit_report') return (reports.push(body), ok({ status: 'ok' }));
  return route.fulfill({ status: 404, body: 'unknown' });
});

const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.clock.setFixedTime(new Date(2026, 11, 8, 10, 30)); // Tuesday 10:30: Maths III is on

try {
  // Home: the published manifest turned the student links on
  await page.goto(BASE);
  await page.getByTestId('more-button').waitFor({ timeout: 20000 });
  await openMore(page);
  const links = await page.getByRole('region', { name: 'Campus and settings' }).getByRole('button').allInnerTexts();
  await page.keyboard.press('Escape');
  check('More shows the student links from the published manifest', links.join('|').startsWith('My timetable|Exam seat|Report wrong info'), links.join('|'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'screenshots/student-home.png' });

  // Timetable: pick a section once
  await pressInMore(page, 'timetable');
  await page.getByRole('combobox').selectOption('cse-3a');
  const rows = page.getByRole('list', { name: 'Today’s classes' }).getByRole('listitem');
  await rows.first().waitFor();
  check('today’s classes for the section (Tuesday)', (await rows.count()) === 5, `${await rows.count()} rows`);
  const current = page.locator('[aria-current="true"]');
  check('the class on now is highlighted', (await current.innerText()).includes('NOW') && (await current.innerText()).includes('10:00'), await current.innerText());
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'screenshots/student-timetable.png' });
  await page.reload();
  await page.getByRole('list', { name: 'Today’s classes' }).waitFor();
  check('the phone remembers the section', (await page.getByRole('combobox').inputValue()) === 'cse-3a');
  await page.clock.setFixedTime(new Date(2026, 11, 8, 10, 58)); // in the break: the next class is highlighted
  await page.reload();
  await page.locator('[aria-current="true"]').waitFor();
  check('in a break the next class is highlighted', (await page.locator('[aria-current="true"]').innerText()).includes('NEXT'));
  await page.locator('[aria-current="true"]').getByRole('button', { name: /Navigate/ }).click();
  await page.waitForURL(/\/to\//);
  check('Navigate opens the route to the class room', page.url().includes('/to/'), page.url());

  // Exam lookup: 5 wrong tries lock, the right PIN works only after the lock
  await page.goto(`${BASE}exam`);
  await page.getByLabel('USN').fill('1ab21cs001');
  const notes = [];
  for (let i = 0; i < 5; i++) {
    await page.getByLabel('Exam PIN').fill(`00000${i}`);
    const before = notes.at(-1) ?? null;
    await page.getByRole('button', { name: 'Show my seat' }).click();
    await page.waitForFunction((b) => { const a = document.querySelector('[role=alert]'); return !!a && a.innerText !== b; }, before);
    notes.push(await page.getByRole('alert').innerText());
    if (i === 1) await page.screenshot({ path: 'screenshots/student-exam-wrong.png' });
  }
  check('wrong PINs count down', notes[0].includes('4 tries left') && notes[3].includes('1 try left'), notes.slice(0, 4).join(' / '));
  check('the 5th wrong PIN locks the USN', notes[4].includes('Locked for 15'), notes[4]);
  await page.screenshot({ path: 'screenshots/student-exam-locked.png' });
  await page.getByLabel('Exam PIN').fill('482913');
  await page.getByRole('button', { name: 'Show my seat' }).click();
  await page.waitForTimeout(300);
  check('even the right PIN is refused while locked', (await page.getByRole('alert').innerText()).includes('Locked'));
  lockedUntil.clear(); // 15 minutes later
  await page.getByRole('button', { name: 'Show my seat' }).click();
  await page.getByRole('status').waitFor();
  const seat = await page.getByRole('status').innerText();
  check('after the lock: only that student’s hall and seat', seat.includes('Hall 2 (S102)') && seat.includes('B14'), seat.replace(/\n/g, ' '));
  check('the hall is a room on the map: Navigate offered', await page.getByRole('button', { name: 'Navigate to S102' }).isVisible());
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'screenshots/student-exam-seat.png' });

  // Report wrong info (from the room's own sheet)
  await page.goto(`${BASE}to/B1-F2-R214`);
  await pressInMore(page, 'report');
  await page.waitForURL((u) => u.pathname === '/report' && u.searchParams.get('room') === 'B1-F2-R214');
  await page.waitForTimeout(1500);
  await page.getByLabel('What’s wrong?').fill('214 is now the physics staff room');
  await page.screenshot({ path: 'screenshots/student-report.png' });
  await page.getByRole('button', { name: 'Send report' }).click();
  await page.getByText('Thanks!').waitFor();
  check('report sent anonymously with the room', reports.length === 1 && reports[0].p_room === 'B1-F2-R214' && Object.keys(reports[0]).sort().join(',') === 'p_campus,p_floor,p_message,p_room', JSON.stringify(reports[0]));

  // Rollback: the bucket's campus.json points at version 1 again (no timetables, features off)
  live = v1;
  await page.goto(BASE);
  await page.getByRole('heading', { name: 'Where do you want to go?' }).waitFor();
  await page.waitForTimeout(500);
  await openMore(page);
  check('after rollback the phone shows version 1 (student links gone)', (await page.getByRole('button', { name: /My timetable|Exam seat|Report wrong info/ }).count()) === 0);
  await page.goto(`${BASE}exam`);
  await page.waitForTimeout(500);
  check('exam page is not offered when the feature is off', (await page.getByLabel('Exam PIN').count()) === 0);
} catch (e) {
  check('no unexpected failure', false, String(e?.message ?? e).split('\n')[0]);
  await page.screenshot({ path: 'screenshots/student-failure.png' }).catch(() => {});
}
check('no page errors', errors.length === 0, errors.join(' | '));

await browser.close();
server?.kill();
if (server && process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed` : '\nAll student checks passed');
process.exit(failed ? 1 : 0);
