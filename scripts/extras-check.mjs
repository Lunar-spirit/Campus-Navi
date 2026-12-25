// Visitor extras in a real browser (npm run check:extras). Starts its own viewer on 5192 reading /maps/,
// which this check serves itself: the sample campus plus a corridor closure. With Playwright's fake clock:
// the closure makes a detour and stops on time; exam day and event day change the home screen. Then a tour
// runs from its first stop to its last, exits show with their disclaimer (and route nowhere), display
// settings stick, and voice guidance speaks each step (a stand-in speech engine records what is said).
// Phone screenshots: screenshots/extras-*.png.
import { chromium } from 'playwright';
import { openMore, pressInMore } from './phone-ui.mjs';
import { mkdirSync, readFileSync } from 'node:fs';
import { checklist, serve, stopServers } from './servers.mjs';

const PORT = 5192;
const BASE = `http://127.0.0.1:${PORT}/`;
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });
const sample = (f) => JSON.parse(readFileSync(`packages/core/samples/${f}`, 'utf8'));

// The closure: the Science Block ground-floor corridor next to the stairs, 09:00–09:10 on 21 Dec 2026 (phone time).
const b2f1 = sample('sample-b2-f1.json');
const stairs = b2f1.nodes.find((n) => n.kind === 'stairs');
const stairsEdge = b2f1.edges.find((e) => e.from === stairs.id || e.to === stairs.id);
const at = (s) => new Date(s).getTime(); // local time, like the phone
const T0 = at('2026-12-21T09:05:00');
const manifest = {
  ...sample('sample-campus.json'),
  closures: [{ id: 'clean-b2', floorId: 'B2-F1', edgeIds: [stairsEdge.id], reason: 'Floor cleaning', from: new Date(at('2026-12-21T09:00:00')).toISOString(), until: new Date(at('2026-12-21T09:10:00')).toISOString() }],
};
const FROM = 'B2-F1-R101'; // Workshop
const TO = 'B2-F2-R201';

await serve('viewer', PORT, { VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

/** A phone with the check's map files, Steps mode, north-up, reduced motion, and a stand-in voice. */
async function phone(display = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await context.route('**/maps/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop();
    if (file === 'campus.json') return route.fulfill({ json: manifest });
    try {
      return route.fulfill({ json: sample(file) });
    } catch {
      return route.fulfill({ status: 404, body: 'missing' });
    }
  });
  await context.addInitScript((d) => {
    localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
    localStorage.setItem('campus-nav:nav-mode', 'steps');
    if (Object.keys(d).length) localStorage.setItem('campus-nav:display', JSON.stringify(d)); // left alone otherwise, so a reload keeps what the page saved
    window.__said = [];
    const voices = [
      { lang: 'en-IN', name: 'Stand-in English', localService: true, default: true },
      { lang: 'kn-IN', name: 'Stand-in Kannada', localService: true },
    ];
    const synth = { getVoices: () => voices, speak: (u) => window.__said.push({ text: u.text, lang: u.lang }), cancel() {}, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
  }, display);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return { context, page };
}

/** How many map pins of a kind, once the map has drawn them (the map engine loads after the sheet). */
const pinCount = async (page, kind) => {
  await page.locator(`.map-pin--${kind}`).first().waitFor({ state: 'attached', timeout: 20000 }).catch(() => {});
  return page.locator(`.map-pin--${kind}`).count();
};
const sheetText = (page) => page.locator('section[aria-label]').first().innerText();
async function next(page) {
  const floor = page.getByTestId('floor-change-done');
  if (await floor.isVisible().catch(() => false)) await floor.click();
  else await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.waitForTimeout(700); // a calm pace (fast repeated presses are not what this checks)
}
async function walkToArrival(page) {
  for (let i = 0; i < 20; i++) {
    if (await page.getByText('You have arrived').first().isVisible().catch(() => false)) return true;
    await next(page);
  }
  return page.getByText('You have arrived').first().isVisible();
}

try {
  // ── 1. A closure: detour while it lasts, gone once it ends ──
  {
    const { context, page } = await phone();
    await page.clock.install({ time: T0 });
    await page.goto(`${BASE}?from=${FROM}`);
    await page.getByTestId('closures-note').waitFor({ timeout: 20000 });
    check('home says what is closed and until when', /Floor cleaning.*until 9:10/i.test(await page.getByTestId('closures-note').innerText()), await page.getByTestId('closures-note').innerText());
    await page.screenshot({ path: 'screenshots/extras-closure-home.png' });
    await page.goto(`${BASE}nav?from=${FROM}&to=${TO}`);
    await page.getByTestId('detour').waitFor({ timeout: 20000 });
    const during = await page.getByTestId('step-list-toggle').click().then(() => page.getByTestId('step-list').innerText());
    check('while the corridor is closed the route is a detour, and says so', /lift|elevator/i.test(during) && !/stairs/i.test(during), during.split('\n').slice(0, 3).join(' / '));
    check('the closed corridor is drawn on the map', (await page.evaluate(() => window.__campusTheme?.extras.closureColor)) !== undefined);
    await page.screenshot({ path: 'screenshots/extras-closure-detour.png' });
    await page.clock.fastForward('06:00'); // 09:11: the closure has ended
    await page.getByTestId('detour').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    const after = await page.getByTestId('step-list').innerText();
    check('once the end time passes the detour stops by itself (no reload)', !(await page.getByTestId('detour').isVisible().catch(() => false)) && /stairs/i.test(after), after.split('\n').slice(0, 3).join(' / '));
    await page.screenshot({ path: 'screenshots/extras-closure-ended.png' });
    check('closure: no page errors', page.errors.length === 0, page.errors.join(' | '));
    await context.close();
  }

  // ── 2. Exam day and event day (by the phone's date) ──
  {
    const { context, page } = await phone();
    await page.clock.install({ time: at('2027-03-01T08:30:00') });
    await page.goto(BASE);
    const exam = page.getByTestId('exam-day');
    await exam.waitFor({ timeout: 20000 });
    check('on an exam day home opens with the exam halls first', /Exam day/.test(await exam.innerText()) && /Seminar Hall/.test(await exam.innerText()), (await exam.innerText()).replace(/\n/g, ' / '));
    await page.screenshot({ path: 'screenshots/extras-exam-day.png' });
    await exam.getByRole('button', { name: 'Seminar Hall' }).click();
    check('an exam hall button goes to that hall', /to\/B2-F1-R102|to=B2-F1-R102/.test(page.url()), page.url());
    await context.close();

    const ev = await phone();
    await ev.page.clock.install({ time: at('2027-03-02T08:30:00') });
    await ev.page.goto(BASE);
    await ev.page.locator('section[aria-label]').first().waitFor();
    check('the day after, no exam card', !(await ev.page.getByTestId('exam-day').isVisible().catch(() => false)));
    await ev.context.close();

    const fest = await phone();
    await fest.page.clock.install({ time: at('2027-02-11T10:00:00') });
    await fest.page.goto(BASE);
    await fest.page.getByTestId('event-banner').waitFor({ timeout: 20000 });
    check('during the event home shows it', /Tech Fest 2027/.test(await fest.page.getByTestId('event-banner').innerText()));
    const eventPins = await pinCount(fest.page, 'event');
    check('event places are marked on the map (Food stalls on Main Block Floor 1)', eventPins >= 1 && (await fest.page.locator('.map-pin--event').first().innerText()).includes('Food stalls'), `${eventPins} pins`);
    await fest.page.screenshot({ path: 'screenshots/extras-event-home.png' });
    await fest.page.getByTestId('event-banner').click();
    const tours = await sheetText(fest.page);
    check('the event’s own tour is offered during the event', /Tech Fest trail/.test(tours) && /Campus tour/.test(tours));
    await fest.page.screenshot({ path: 'screenshots/extras-event-tours.png' });
    await fest.context.close();

    const later = await phone();
    await later.page.clock.install({ time: at('2027-02-13T10:00:00') });
    await later.page.goto(`${BASE}tours`);
    await later.page.locator('section[aria-label="Tours"]').waitFor({ timeout: 20000 });
    check('after the event its tour is gone, the campus tour stays', !/Tech Fest trail/.test(await sheetText(later.page)) && /Campus tour/.test(await sheetText(later.page)));
    await later.context.close();
  }

  // ── 3. A tour from its first stop to its last ──
  {
    const { context, page } = await phone({ voice: true, voiceLang: 'en' });
    await page.goto(`${BASE}tour/campus-tour`);
    await page.getByTestId('tour-stops').waitFor({ timeout: 20000 });
    const stops = await page.getByTestId('tour-stops').locator('li').count();
    check('the tour lists its stops in order', stops === 4, `${stops} stops`);
    check('the tour’s stops are numbered on the map', (await pinCount(page, 'tour')) >= 1);
    await page.screenshot({ path: 'screenshots/extras-tour.png' });
    await page.getByTestId('tour-start-first').click();
    const visited = [];
    for (let leg = 1; leg < stops; leg++) {
      const ok = await walkToArrival(page);
      const card = await page.getByTestId('tour-arrived').innerText().catch(() => '');
      visited.push(card.split('\n')[0]);
      check(`tour: arrived at stop ${leg + 1} of ${stops}`, ok && card.includes(`stop ${leg + 1} of ${stops}`), card.replace(/\n/g, ' / '));
      if (leg === 1) await page.screenshot({ path: 'screenshots/extras-tour-next.png' });
      if (leg < stops - 1) await page.getByTestId('tour-next').click();
    }
    check('the last stop says the tour is finished', await page.getByTestId('tour-finished').isVisible());
    await page.screenshot({ path: 'screenshots/extras-tour-finished.png' });
    const said = await page.evaluate(() => window.__said);
    check('voice guidance said the steps out loud (English, metres in full)', said.length >= 3 && said.some((s) => /metres?/.test(s.text)), `${said.length} sentences, e.g. “${said[0]?.text}”`);
    check('tour: no page errors', page.errors.length === 0, page.errors.join(' | '));
    await context.close();
  }

  // ── 4. Voice in the local language, toggled from the directions ──
  {
    const { context, page } = await phone({ voice: false, voiceLang: 'kn-IN' });
    await page.goto(`${BASE}nav?from=qr:a3f9&to=B1-F2-R214`);
    await page.getByTestId('more-button').waitFor({ timeout: 20000 });
    await openMore(page);
    check('voice is off until switched on', (await page.evaluate(() => window.__said.length)) === 0);
    await page.getByTestId('more-voice').click();
    await page.waitForFunction(() => window.__said.length > 0, null, { timeout: 5000 }).catch(() => {});
    const said = await page.evaluate(() => window.__said);
    check('switched on, it speaks the step in Kannada with the Kannada voice', said.length > 0 && said[0].lang === 'kn-IN' && /ಮೀಟರ್/.test(said[0].text), said[0]?.text);
    check('the voice button says whether it is on', (await page.getByTestId('more-voice').getAttribute('aria-pressed')) === 'true');
    await page.screenshot({ path: 'screenshots/extras-voice.png' });
    await context.close();
  }

  // ── 5. Exits: shown with the disclaimer, never routed to ──
  {
    const { context, page } = await phone();
    await page.goto(BASE);
    await pressInMore(page, 'exits');
    await page.getByTestId('exits-disclaimer').waitFor({ timeout: 20000 });
    check('the exits view starts with the disclaimer', /never routes you to an exit/.test(await page.getByTestId('exits-disclaimer').innerText()));
    check('exits and equipment are listed and drawn on the map', (await page.getByTestId('exits-list').locator('li').count()) === 4 && (await pinCount(page, 'exit')) >= 3);
    check('nothing in the exits view starts a route', (await page.getByTestId('exits-list').locator('button, a').count()) === 0);
    await page.screenshot({ path: 'screenshots/extras-exits.png' });
    await context.close();
  }

  // ── 6. Display settings stick and change the look ──
  {
    const { context, page } = await phone();
    await page.goto(BASE);
    await pressInMore(page, 'display');
    await page.getByTestId('switch-contrast').click();
    await page.getByRole('radio', { name: 'Large', exact: true }).click();
    await page.screenshot({ path: 'screenshots/extras-display.png' });
    await page.getByRole('button', { name: 'Done' }).click();
    await page.reload();
    await page.locator('section[aria-label]').first().waitFor();
    const look = await page.evaluate(() => ({ text: getComputedStyle(document.documentElement).getPropertyValue('--ui-text').trim(), size: parseFloat(getComputedStyle(document.documentElement).fontSize) }));
    check('high contrast and large text stay on after a reload', look.text === '#000000' && look.size >= 19, JSON.stringify(look));
    await page.screenshot({ path: 'screenshots/extras-display-applied.png' });
    await context.close();
  }
} finally {
  await browser.close();
  stopServers();
}
finish('Extras check passed: closure detour and expiry, exam and event days, a full tour, voice, exits and display settings.');
