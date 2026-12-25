// Visitor flow check (needs the dev viewer on http://localhost:5180):
// links that survive refresh, unknown stickers, in-app scanning with a fake camera showing a real
// QR code (camera fully released afterwards), "I'm lost" keeping the destination, the first
// instruction relative to the sticker, typo/alias search, nearest presets, favourites/recents, share.
import { chromium } from 'playwright';
import QRCode from 'qrcode';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.VIEWER_URL ?? 'http://localhost:5180/';
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });

// A one-frame Y4M "camera" video showing the QR code for a sticker link.
function qrVideo(text, file) {
  const W = 640;
  const H = 480;
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const scale = Math.floor(360 / (n + 8));
  const size = (n + 8) * scale;
  const x0 = Math.floor((W - size) / 2);
  const y0 = Math.floor((H - size) / 2);
  const y = Buffer.alloc(W * H, 200); // light grey "wall"
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const mx = Math.floor(px / scale) - 4;
      const my = Math.floor(py / scale) - 4;
      const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.modules.get(mx, my);
      y[(y0 + py) * W + x0 + px] = dark ? 16 : 235;
    }
  }
  const chroma = Buffer.alloc((W / 2) * (H / 2), 128);
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F15:1 Ip A1:1 C420jpeg\n`), Buffer.from('FRAME\n'), y, chroma, chroma]));
}

mkdirSync('screenshots', { recursive: true });
const video = resolve('screenshots/fake-camera-k7m2.y4m');
qrVideo(new URL('q/k7m2', BASE).href, video);

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
});
const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, permissions: ['camera', 'clipboard-read', 'clipboard-write'] });
await context.addInitScript(() => {
  localStorage.setItem('campus-nav:use-sample', '1'); // always test against the built-in sample map
      localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'north', threeD: false }));
  // Remember every camera track the page opens, to prove they are all stopped afterwards.
  window.__tracks = [];
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    const stream = await original(c);
    window.__tracks.push(...stream.getTracks());
    return stream;
  };
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const instruction = () => page.locator('[data-testid="instruction"]').innerText();
const waitMap = () => page.waitForSelector('.maplibregl-canvas', { timeout: 30000 });

// 1. Links open the right screen, also after a refresh.
for (const [path, text] of [
  ['q/a3f9', 'by the stairs'],
  ['to/B1-F2-R214', 'Physics Lab'],
  ['nav?from=qr:a3f9&to=B1-F2-R214', 'Turn right, then walk straight 26 m'],
]) {
  await page.goto(BASE + path);
  await waitMap();
  await page.reload();
  await waitMap();
  await page.waitForTimeout(500);
  const body = await page.locator('main').innerText();
  check(`/${path} works after refresh`, body.includes(text), text);
}

// 2. Unknown sticker → friendly screen.
await page.goto(BASE + 'q/zz99');
await waitMap();
check('unknown sticker shows a friendly screen', await page.getByRole('alert').getByText('Sticker not recognised').waitFor({ timeout: 10000 }).then(() => true, () => false));

// 3. First instruction relative to the sticker's facing direction.
await page.goto(BASE + 'nav?from=qr:k7m2&to=B1-F2-R214');
await waitMap();
check('k7m2 → 214 starts "Turn left"', (await instruction()).startsWith('Turn left, then walk straight 12 m'), await instruction());

// 4. In-app scan from the home screen (fake camera shows sticker k7m2) → "you are here"; camera released.
await page.goto(BASE);
await waitMap();
await page.getByRole('button', { name: 'Scan a sticker to start' }).click();
await page.waitForURL(/\/q\/k7m2$/, { timeout: 20000 });
await page.waitForTimeout(500);
check('scan opens the scanned sticker', (await page.locator('main').innerText()).includes('corner by the water cooler'));
const released1 = await page.evaluate(() => window.__tracks.length > 0 && window.__tracks.every((t) => t.readyState === 'ended'));
check('camera fully released after scanning', released1, await page.evaluate(() => window.__tracks.map((t) => t.readyState).join(',')));
check('scanner closed', (await page.getByRole('dialog').count()) === 0);
await page.screenshot({ path: 'screenshots/scan-you-are-here.png' });

// 5. "I'm lost" mid-route keeps the destination and restarts from the scanned sticker.
await page.goto(BASE + 'nav?from=B1-F2-R201&to=B1-F2-R214');
await waitMap();
await page.evaluate(() => (window.__tracks = []));
await page.getByRole('button', { name: /I.m lost/ }).click();
await page.waitForURL(/from=qr%3Ak7m2&to=B1-F2-R214|from=qr:k7m2&to=B1-F2-R214/, { timeout: 20000 });
await page.waitForTimeout(500);
check("I'm lost keeps the destination", page.url().includes('to=B1-F2-R214'), page.url());
check("I'm lost restarts with a sticker-relative instruction", (await instruction()).startsWith('Turn left'), await instruction());
check('camera released after I’m lost scan', await page.evaluate(() => window.__tracks.length > 0 && window.__tracks.every((t) => t.readyState === 'ended')));
await page.screenshot({ path: 'screenshots/scan-im-lost.png' });

// 6. Search: alias and typo; hidden rooms never shown.
await page.goto(BASE);
await waitMap();
const search = page.getByRole('searchbox');
for (const [q, expect] of [
  ['cafeteria', 'Canteen'],
  ['phisics', 'Physics Lab'],
  ['admisions', 'Admissions Office'],
  ['princpal', "Principal's Office"],
]) {
  await search.fill(q);
  const first = await page.getByRole('list', { name: 'Search results' }).getByRole('listitem').first().innerText();
  check(`search "${q}" finds ${expect}`, first.includes(expect), first);
}
await search.fill('electrical');
check('hidden room never shown', (await page.getByRole('list', { name: 'Search results' }).count()) === 0);

// 7. Presets: nearest restroom from Room 214 is WC2.
await page.goto(BASE + '?from=B1-F2-R214');
await waitMap();
await page.getByRole('button', { name: 'Restrooms' }).click();
await page.waitForURL(/to=B1-F2-RWC2/);
check('Restrooms preset picks the nearest (WC2 from 214)', page.url().includes('B1-F2-RWC2'), page.url());

// 8. Favourites and recents survive a reload; share copies the link.
await page.goto(BASE);
await waitMap();
await page.getByRole('searchbox').fill('216');
await page.getByRole('button', { name: /Add 216 to favourites/ }).click();
await page.reload();
await waitMap();
await page.getByRole('searchbox').click(); // favourites and recents are listed once the search is open
const home = (await page.getByRole('region', { name: 'Choose a destination' }).innerText()).toLowerCase(); // headings are shown in capitals
check('favourite kept after reload', home.includes('favourites') && home.includes("principal's office"), home);
check('recent destination listed', home.includes('recent') && home.includes('restroom'), home);
await page.goto(BASE + 'to/B1-F2-R214');
await waitMap();
await page.evaluate(() => {
  delete Navigator.prototype.share;
});
await page.getByRole('button', { name: 'Share this destination' }).click();
await page.waitForTimeout(300);
const copied = await page.evaluate(() => navigator.clipboard.readText());
check('share copies a /to/ link', copied.endsWith('/to/B1-F2-R214') && (await page.getByText('Link copied').isVisible()), copied);

// 9. Camera blocked → clear message with "Search instead".
const blocked = await browser.newContext({ viewport: { width: 375, height: 812 } });
await blocked.addInitScript(() => {
  navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
});
const p2 = await blocked.newPage();
await p2.goto(BASE);
await p2.waitForSelector('.maplibregl-canvas');
await p2.getByRole('button', { name: 'Scan a sticker to start' }).click();
const alert = await p2.getByRole('alert').innerText({ timeout: 10000 });
check('blocked camera explains and offers search', alert.includes('Camera access is blocked') && alert.includes('Search instead'), alert);
await p2.screenshot({ path: 'screenshots/scan-blocked.png' });
await blocked.close();

await browser.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  (${r.detail})`}`);
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
if (results.some((r) => !r.ok) || errors.length) process.exitCode = 1;
