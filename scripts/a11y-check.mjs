// Accessibility check (npm run check:a11y). Starts its own viewer on 5191 with the sample campus and runs
// axe-core (WCAG 2.0/2.1 A + AA rules) on every visitor screen in three looks: default, high contrast and
// largest text. Fails on any "serious" or "critical" finding. Then reads the route screen's accessibility
// tree the way TalkBack / VoiceOver would and checks it makes sense read aloud (saved to
// screenshots/a11y-route-read-aloud.txt). Phone screenshots: screenshots/a11y-*.png.
import { chromium } from 'playwright';
import { openModes, openMore, pressInMore } from './phone-ui.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { browserArgs, checklist, serve, stopServers } from './servers.mjs';

const PORT = 5191;
const BASE = `http://127.0.0.1:${PORT}/`;
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });

await serve('viewer', PORT, { VITE_CAMPUS_ID: '', VITE_MAPS_URL: '/maps/', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' });

const LOOKS = {
  default: { contrast: false, text: 'normal' },
  'high-contrast': { contrast: true, text: 'normal' },
  'large-text': { contrast: false, text: 'largest' },
};

// Every visitor screen (the sample campus has a tour, exits with a sign-off and exam days).
const SCREENS = [
  { id: 'home', path: '' },
  { id: 'sticker', path: 'q/k7m2' },
  { id: 'to', path: 'to/B1-F2-R214' },
  { id: 'nav', path: 'nav?from=qr:a3f9&to=B1-F2-R214' },
  { id: 'nav-steps', path: 'nav?from=qr:a3f9&to=B1-F2-R214', act: async (p) => p.getByTestId('step-list-toggle').click() },
  { id: 'nav-arrived', path: 'nav?from=B1-F2-R201&to=B1-F2-R202', act: async (p) => arrive(p) },
  { id: 'nav-floors', path: 'nav?from=B1-F1-R101&to=B2-F2-R201' },
  { id: 'tour-arrived', path: 'nav?from=B1-F1-R102&to=B1-F1-R103&tour=campus-tour&stop=1', act: async (p) => arrive(p) },
  { id: 'tours', path: 'tours' },
  { id: 'tour', path: 'tour/campus-tour' },
  { id: 'exits', path: 'exits' },
  { id: 'display', path: '', act: async (p) => pressInMore(p, 'display') },
  { id: 'more', path: 'nav?from=qr:a3f9&to=B1-F2-R214', act: async (p) => openMore(p) },
  { id: 'modes', path: 'nav?from=qr:a3f9&to=B1-F2-R214', act: async (p) => openModes(p) },
  { id: 'minimal-home', path: '', act: async (p) => minimal(p) },
  { id: 'minimal-more', path: 'nav?from=qr:a3f9&to=B1-F2-R214', act: async (p) => minimal(p).then(() => openMore(p)) },
  { id: 'unknown-sticker', path: 'q/zzzz9' },
  { id: 'unknown-room', path: 'to/NOPE' },
];

/** Picks the Minimal layout, as a visitor does. */
async function minimal(page) {
  await pressInMore(page, 'display');
  await page.getByTestId('layout-picker').getByRole('radio', { name: 'Minimal' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByTestId('floor-chip').waitFor({ state: 'detached' });
}

async function arrive(page) {
  // Steps mode: press Next until arrived (a small pause each time, like a person reading).
  for (let i = 0; i < 12; i++) {
    const done = await page.getByText('You have arrived', { exact: false }).first().isVisible().catch(() => false);
    if (done) break;
    const floor = page.getByTestId('floor-change-done');
    if (await floor.isVisible().catch(() => false)) await floor.click();
    else await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.waitForTimeout(500);
  }
}

const browser = await chromium.launch({ args: browserArgs });
let serious = 0;
const report = [];
try {
  for (const [look, display] of Object.entries(LOOKS)) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    await context.addInitScript((d) => {
      localStorage.setItem('campus-nav:use-sample', '1');
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
      localStorage.setItem('campus-nav:nav-mode', 'steps');
      localStorage.setItem('campus-nav:display', JSON.stringify(d));
    }, display);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const s of SCREENS) {
      await page.goto(BASE + s.path);
      await page.locator('section[aria-label]').first().waitFor({ timeout: 20000 });
      await page.waitForTimeout(800); // map and labels settle
      if (s.act) await s.act(page);
      await page.waitForTimeout(300);
      await page.addScriptTag({ content: axeSource });
      const result = await page.evaluate(async () => {
        // eslint-disable-next-line no-undef
        const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
        return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} ${n.failureSummary?.split('\n')[1] ?? ''}`.trim()) }));
      });
      const bad = result.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      serious += bad.length;
      for (const v of result) report.push(`${look} / ${s.id}: [${v.impact}] ${v.id} — ${v.help}\n    ${v.nodes.join('\n    ')}`);
      check(`${look}: ${s.id} has no serious or critical accessibility issues`, bad.length === 0, bad.map((v) => `${v.id}: ${v.nodes[0]}`).join(' | '));
      await page.screenshot({ path: `screenshots/a11y-${look}-${s.id}.png` });
    }
    check(`${look}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));

    if (look === 'large-text') {
      const size = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
      check('largest text makes everything written bigger', size >= 22, `${size}px root text`);
    }
    if (look === 'high-contrast') {
      const route = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-text').trim());
      check('high contrast uses the high-contrast preset', route === '#000000', route);
    }
    await context.close();
  }
  writeFileSync('screenshots/a11y-report.txt', report.join('\n') + '\n');

  // ── The route screen read aloud: the accessibility tree in reading order ──
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await context.addInitScript(() => {
    localStorage.setItem('campus-nav:use-sample', '1');
    localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
    localStorage.setItem('campus-nav:nav-mode', 'steps');
  });
  const page = await context.newPage();
  await page.goto(BASE + 'nav?from=qr:a3f9&to=B1-F2-R214');
  const sheet = page.locator('section[aria-label="Directions"]');
  await sheet.waitFor();
  await page.getByTestId('step-list-toggle').click();
  const tree = await sheet.ariaSnapshot();
  const live = await page.getByTestId('live-step').innerText();
  const steps = await page.getByTestId('step-list').locator('li').allInnerTexts();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.waitForFunction(() => /^Step 2/.test(document.querySelector('[data-testid="live-step"]')?.textContent ?? ''), null, { timeout: 8000 }).catch(() => {});
  const liveAfter = await page.getByTestId('live-step').innerText();
  writeFileSync(
    'screenshots/a11y-route-read-aloud.txt',
    `Live region on opening: ${live}\nLive region after Next: ${liveAfter}\n\nAccessibility tree of the directions sheet (what TalkBack / VoiceOver walk through):\n${tree}\n`,
  );
  check('the live region says the step number and the instruction', /^Step 1 of \d+: \S/.test(live), live);
  check('pressing Next announces the next step', /^Step 2 of \d+: \S/.test(liveAfter), liveAfter);
  check('the step list is a list named "All steps" with every step in order', /list "All steps"/.test(tree) && steps.length >= 2, `${steps.length} items`);
  check('each step reads as "Step n: …" and the last says where you arrive', steps.slice(0, -1).every((t, i) => t.replace(/\s+/g, ' ').includes(`${i + 1}.`)) && /Arrive at/.test(steps.at(-1)), steps.at(-1));
  check('the current step is marked for screen readers', (await page.locator('[aria-current="step"]').count()) === 1);
  const unnamed = await sheet.locator('button').evaluateAll((bs) => bs.filter((b) => !(b.getAttribute('aria-label') || b.textContent?.trim() || b.getAttribute('aria-labelledby'))).length);
  check('every button in the directions sheet has a name', unnamed === 0, `${unnamed} without`);
  const distances = steps.filter((t) => / m\b/.test(t)).length;
  check('steps give distances and turns in words (no arrows or symbols only)', distances >= 1 && steps.every((t) => /[a-z]{3}/i.test(t)));
  await page.screenshot({ path: 'screenshots/a11y-route-step-list.png' });
  await context.close();
} finally {
  await browser.close();
  stopServers();
}
console.log(`\nAll findings (any impact): screenshots/a11y-report.txt · read-aloud tree: screenshots/a11y-route-read-aloud.txt`);
finish(serious === 0 ? 'Accessibility check passed: no serious or critical issues on any screen in any look.' : '');
