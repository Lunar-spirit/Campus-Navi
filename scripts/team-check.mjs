// Several people, several colleges (starts its own Studio on 5187 and viewer on 5188). The database is the
// project's real SQL in an in-memory Postgres (scripts/stand-in.mjs), so refusals here are real ones.
// Owner, publisher, editor and viewer of one college: invites, floor locks and the lock message, two people
// saving different floors, the same floor changed by both, review with the visual diff, approve, publish,
// history; what each role's direct calls may do. A second college signs up: its own data only, its own
// address in links, sticker ids never shared, student data off until the platform owner allows it.
// Then the practice floor, start to finish, with mouse and keyboard. Screenshots: screenshots/team-*.png
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { checklist, serve, stopServers } from './servers.mjs';
import { KEY, openStandIn, SB } from './stand-in.mjs';

const STUDIO = 'http://localhost:5187/';
const VIEWER = 'http://localhost:5188';
const SAMPLES = resolve('packages/core/samples');
const { check, finish } = checklist();
mkdirSync('screenshots', { recursive: true });
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const PEOPLE = { owner: 'olive@city.edu', publisher: 'priya@city.edu', editor: 'arun@city.edu', viewer: 'vik@city.edu', platform: 'boss@platform.org' };
const sb = await openStandIn(Object.fromEntries(Object.values(PEOPLE).map((e, i) => [e, id(i + 1)])));
await sb.admin('insert into public.platform_admins (user_id) values ($1)', [id(5)]);
await serve('studio', 5187, { VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: KEY, VITE_VIEWER_URL: VIEWER });
await serve('viewer', 5188, { VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: KEY, VITE_CAMPUS_ID: 'city-college', VITE_MAPS_URL: '' });

const browser = await chromium.launch();
const errors = [];
/** A person's own computer. */
async function computer(name, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  await context.route(`${SB}/**`, sb.handle);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d) => void d.accept());
  page.name = name;
  return page;
}
const tab = (page, name) => page.getByRole('tab', { name, exact: true }).click();
const online = async (page, name) => (await tab(page, 'Online'), await page.getByRole('navigation', { name: 'Online pages' }).getByRole('button', { name }).click());
const floor = (page, fid) => page.locator(`[data-floor="${fid}"]`).click();
const said = (page, text) => page.getByText(text).first().waitFor({ timeout: 15000 });
const look = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus'))); // instead of waiting 10 s for the next look at the server
async function signIn(page, email) {
  await page.goto(STUDIO);
  await tab(page, 'Online');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('stand-in-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).waitFor();
}
/** Clicks on the drawing at a place in meters. */
async function clickAt(page, p) {
  const at = await page.evaluate((q) => {
    const m = window.__studioMap;
    const c = m.latLngToContainerPoint([q.y, q.x]);
    const r = m.getContainer().getBoundingClientRect();
    return { x: c.x + r.left, y: c.y + r.top };
  }, p);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
}
/** Draws a decoration block (a real edit of the open floor). */
async function drawBlock(page, a, b) {
  await page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: /^Decor/ }).click();
  await clickAt(page, a);
  await clickAt(page, b);
}
const decorOn = (page, fid) => page.evaluate((f) => [window.__studioDoc, ...window.__studioDoc.project.floors].find((x) => x.floor.id === f).floor.decor.length, fid);
const draft = async (campus = 'city-college') => (await sb.admin('select version, doc from public.drafts where campus_id = $1', [campus]))[0];
const draftDecor = async (fid) => {
  const { doc } = await draft();
  return [doc, ...doc.project.floors].find((x) => x.floor.id === fid).floor.decor.length;
};
/** Calls the database directly with a person's key, past the Studio. */
const direct = (page, path, body) =>
  page.evaluate(
    async ([url, b, key]) => {
      const token = JSON.parse(localStorage.getItem('campus-studio:auth')).access_token;
      const r = await fetch(url, { method: b ? 'POST' : 'GET', headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [`${SB}/rest/v1/${path}`, body ?? null, KEY],
  );
const openSample = async (page) => {
  await tab(page, 'Files');
  const files = ['sample-campus.json', 'sample-b1-f1.json', 'sample-floor.json', 'sample-b2-f1.json', 'sample-b2-f2.json', 'sample-outdoor.json'].map((f) => join(SAMPLES, f));
  await page.getByLabel('Open map files').setInputFiles(files);
  await said(page, /^Opened/);
};

let page; // the one being used, for the failure screenshot
try {
  // ── A college signs up its campus and invites its team ──
  const owner = (page = await computer('owner'));
  await signIn(owner, PEOPLE.owner);
  await openSample(owner);
  await tab(owner, 'Online');
  await owner.getByLabel('College / campus name').fill('City College');
  check('the address in links is made from the name', (await owner.getByLabel('Address in links').inputValue()) === 'city-college');
  await owner.getByRole('button', { name: 'Create campus' }).click();
  await said(owner, 'Created City College');
  await owner.getByRole('button', { name: 'Save draft' }).click();
  await said(owner, 'Saved as version 1');
  await online(owner, 'Publish');
  await owner.getByRole('button', { name: /^Publish map/ }).click();
  await said(owner, 'Published version 1');
  await online(owner, 'Team');
  for (const role of ['publisher', 'editor', 'viewer']) {
    await owner.getByLabel('Email to invite').fill(PEOPLE[role]);
    await owner.getByLabel('Role', { exact: true }).selectOption(role);
    await owner.getByRole('button', { name: 'Invite', exact: true }).click();
    await said(owner, `Invited ${PEOPLE[role]}`);
  }
  check('invites were emailed', sb.mails.join() === [PEOPLE.publisher, PEOPLE.editor, PEOPLE.viewer].join(), sb.mails.join(', '));
  await owner.screenshot({ path: 'screenshots/team-invites.png' });

  const join2 = async (role) => {
    const p = (page = await computer(role));
    await signIn(p, PEOPLE[role]);
    await p.getByRole('group', { name: 'Invite to City College' }).getByRole('button', { name: 'Accept' }).click();
    await said(p, /You’re on City College now/);
    await p.getByRole('button', { name: 'Open saved draft' }).click();
    await said(p, 'Opened version 1');
    return p;
  };
  const editor = await join2('editor');
  const publisher = await join2('publisher');
  const viewer = await join2('viewer');
  check('each person sees the campus with their role', (await Promise.all([editor, publisher, viewer].map((p) => p.getByLabel('Campus', { exact: true }).locator('option:checked').innerText()))).join() === 'City College (editor),City College (publisher),City College (viewer)');

  const atStart = await decorOn(viewer, 'B1-F2');

  // ── Two people, one floor ──
  page = owner;
  await floor(owner, 'B1-F2');
  await drawBlock(owner, { x: 1, y: -3 }, { x: 5, y: -1 });
  await owner.getByRole('status', { name: 'Floor lock' }).getByText(/You’re editing Main Block, Floor 2/).waitFor();
  page = editor;
  await floor(editor, 'B1-F2');
  await look(editor);
  const bar = editor.getByRole('status', { name: 'Floor lock' });
  await bar.waitFor();
  const lockText = await bar.innerText();
  check('the second person on the floor gets the lock message', lockText.includes('olive@city.edu is editing Main Block, Floor 2 since'), lockText.replaceAll('\n', ' '));
  check('… and the drawing tools are off, with a mark on the floor button', (await editor.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: /^Room/ }).isDisabled()) && (await editor.locator('[data-floor="B1-F2"]').innerText()).includes('🔒'));
  await editor.screenshot({ path: 'screenshots/team-lock.png' });
  const forced = await editor.evaluate(() => JSON.parse(JSON.stringify(window.__studioDoc)));
  forced.floor.decor = [];
  forced.floor.rooms[0].name = 'Changed past the lock';
  const past = await direct(editor, 'rpc/save_draft', { p_campus: 'city-college', p_doc: forced, p_expected: 1 });
  check('saving that floor past the Studio is refused by the database', past.status === 400 && past.body.message === 'floor_locked' && JSON.parse(past.body.details).email === PEOPLE.owner, JSON.stringify(past.body));

  // Both start at the same second: the one who was later gets the change taken back.
  await floor(editor, 'B1-F1');
  await look(editor);
  let arrive;
  const slow = new Promise((done) => (arrive = done)); // the editor's news is slow, so the change is made before it
  const hold = (r) => slow.then(() => r.fallback()).catch(() => undefined);
  await editor.context().route('**/rpc/team_status', hold);
  await floor(owner, 'B1-F1');
  await drawBlock(owner, { x: 1, y: -3 }, { x: 5, y: -1 });
  await owner.getByText(/You’re editing Main Block, Floor 1/).waitFor();
  const before = await decorOn(editor, 'B1-F1');
  await drawBlock(editor, { x: 6, y: -3 }, { x: 9, y: -1 });
  arrive();
  await said(editor, /Your change was taken back/);
  await editor.context().unroute('**/rpc/team_status', hold);
  check('a change made before the message arrived is taken back', (await decorOn(editor, 'B1-F1')) === before);
  await editor.screenshot({ path: 'screenshots/team-lock-late.png' });
  await editor.getByRole('button', { name: 'OK', exact: true }).click();

  // ── Different floors: both keep their work ──
  await floor(editor, 'B2-F2');
  await drawBlock(editor, { x: 1, y: -3 }, { x: 5, y: -1 });
  await editor.getByText(/You’re editing Science Block, Floor 2/).waitFor();
  await online(editor, 'Draft');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await said(editor, 'Saved as version 2');
  page = owner;
  await online(owner, 'Draft');
  await owner.getByRole('button', { name: 'Save draft' }).click();
  await said(owner, /Saved as version 3.*Science Block, Floor 2/);
  check('two people saved different floors: the draft has both', (await draftDecor('B2-F2')) === 1 && (await draftDecor('B1-F2')) > 0 && (await decorOn(owner, 'B2-F2')) === 1);
  await owner.getByRole('region', { name: 'Draft' }).getByRole('button', { name: 'Save and finish' }).first().click();
  await said(owner, /is free for others now/);
  await look(editor);
  await said(editor, /Brought in new work on/);
  check('others’ saved work arrives by itself', (await decorOn(editor, 'B1-F2')) === (await decorOn(owner, 'B1-F2')));
  await editor.getByRole('button', { name: 'OK', exact: true }).click();

  // ── The same floor, changed by both while one was offline ──
  for (const [p, name] of [[owner, 'owner'], [editor, 'editor']]) {
    page = p;
    await p.evaluate(() => undefined);
    await floor(p, 'B2-F1');
    if (name === 'editor') {
      await editor.context().route(`${SB}/**`, (r) => r.abort());
      await drawBlock(editor, { x: 6, y: -3 }, { x: 9, y: -1 });
      await editor.waitForTimeout(600);
      continue;
    }
    await drawBlock(owner, { x: 1, y: -3 }, { x: 5, y: -1 });
    await owner.getByText(/You’re editing Science Block, Floor 1/).waitFor();
    await owner.getByRole('status', { name: 'Floor lock' }).getByRole('button', { name: 'Save and finish' }).click();
    await said(owner, /Saved as version 4/);
  }
  await editor.context().unroute(`${SB}/**`);
  await editor.context().route(`${SB}/**`, sb.handle);
  await look(editor);
  await online(editor, 'Draft');
  const both = editor.getByRole('group', { name: 'Changed by both' });
  await both.waitFor();
  await editor.screenshot({ path: 'screenshots/team-conflict.png' });
  await both.getByRole('radiogroup', { name: 'Science Block, Floor 1' }).getByLabel('Theirs').check();
  await both.getByRole('button', { name: /^Keep these/ }).click();
  await both.waitFor({ state: 'detached' });
  const kept = await editor.evaluate(() => window.__studioDoc.floor.decor.at(-1).shape.points.map((p) => p.x));
  check('a floor changed by both is a question, and the answer is followed', Math.min(...kept) === 1, kept.join());

  // ── Review with the visual diff ──
  page = editor;
  await floor(editor, 'B2-F2');
  const room = await editor.evaluate(() => window.__studioDoc.floor.rooms.find((r) => r.type !== 'stairs' && r.type !== 'elevator'));
  const middle = room.polygon.reduce((s, p) => ({ x: s.x + p.x / room.polygon.length, y: s.y + p.y / room.polygon.length }), { x: 0, y: 0 });
  await editor.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: /^Select/ }).click();
  await clickAt(editor, { x: middle.x + 0.6, y: middle.y + 0.9 });
  await editor.getByLabel(/^Name/).first().fill('Rocket Lab');
  await editor.getByRole('button', { name: 'Save room' }).click();
  await editor.waitForFunction(() => window.__studioDoc.floor.rooms.some((r) => r.name === 'Rocket Lab'));
  await online(editor, 'Draft');
  await editor.getByLabel('Review note').fill('New rocket lab and a lawn outside');
  await editor.getByRole('button', { name: 'Save and send for review' }).click();
  await said(editor, /was sent for review/);
  await online(editor, /^Review/);
  check('the editor can’t approve or publish', !(await editor.getByRole('navigation', { name: 'Online pages' }).innerText()).includes('Publish') && (await editor.getByRole('button', { name: 'Approve' }).count()) === 0);
  page = publisher;
  await look(publisher);
  await online(publisher, /^Review/);
  await publisher.getByRole('button', { name: 'Look at the changes' }).click();
  const review = publisher.getByRole('dialog', { name: /^Review of version/ });
  await review.getByRole('tab', { name: /Science Block, Floor 2/ }).click();
  const items = await review.innerText();
  check('the review lists what changed, compared with the map on phones', items.includes('the map on phones now (version 1)') && items.includes('Rocket Lab') && /Decoration \(1\)/.test(items), items.slice(0, 300).replaceAll('\n', ' | '));
  await review.getByRole('button', { name: /Rocket Lab/ }).click();
  await publisher.waitForTimeout(900);
  check('… and shows it on the map', (await publisher.locator('.studio-change--changed.is-selected').count()) === 1 && (await publisher.locator('.studio-change--added').count()) >= 1);
  await publisher.screenshot({ path: 'screenshots/team-review.png' });
  await review.getByRole('tab', { name: /Main Block, Floor 2/ }).click();
  await publisher.waitForTimeout(300);
  await publisher.screenshot({ path: 'screenshots/team-review-floor.png' });
  await review.getByLabel('Your note').fill('Looks right');
  await review.getByRole('button', { name: 'Approve' }).click();
  await said(publisher, /is approved/);
  await publisher.getByRole('button', { name: 'Publish this version' }).click();
  await said(publisher, 'Published version 2');
  const v2 = JSON.parse(sb.bucket.get('published/city-college/campus.json').body.toString());
  check('the approved version was published', v2.mapVersion === 2 && sb.bucket.get('published/city-college/B2-F2.v2.json').body.toString().includes('Rocket Lab'));

  // ── History: look at a version, take one floor back from it ──
  page = owner;
  await look(owner);
  await online(owner, 'Draft');
  const history = owner.getByRole('region', { name: 'Change history' });
  await history.getByText(/published map version 2/).waitFor();
  const lines = await history.innerText();
  check('the history says who did what', /olive invited arun@city\.edu as editor/.test(lines) && /arun joined as editor/.test(lines) && /priya approved version \d+: “Looks right”/.test(lines) && /arun changed Floor 2/.test(lines), lines.slice(0, 260).replaceAll('\n', ' | '));
  await owner.screenshot({ path: 'screenshots/team-history.png' });
  await history.getByRole('button', { name: 'Look at version 2' }).click();
  const old = owner.getByRole('dialog', { name: 'Version 2' });
  await old.getByRole('tab', { name: /Main Block, Floor 2/ }).click();
  await old.getByRole('button', { name: /Put this floor back to version 2/ }).click();
  await owner.waitForFunction((n) => [window.__studioDoc, ...window.__studioDoc.project.floors].find((x) => x.floor.id === 'B1-F2').floor.decor.length === n, atStart, { timeout: 5000 }).catch(() => {});
  check('one floor can be put back to an older version', (await decorOn(owner, 'B1-F2')) === atStart);

  // ── Every role’s direct calls (past the Studio) ──
  const { version } = await draft();
  const doc = (await draft()).doc;
  const calls = {
    save: ['rpc/save_draft', { p_campus: 'city-college', p_doc: doc, p_expected: version }],
    approve: ['rpc/decide_review', { p_review: 1, p_approve: true, p_note: '' }],
    publish: ['rpc/record_publish', { p_campus: 'city-college', p_version: 99, p_manifest: {}, p_note: '' }],
    invite: ['rpc/invite_member', { p_campus: 'city-college', p_email: 'x@y.zz', p_role: 'owner' }],
    student: ['rpc/set_student_data', { p_campus: 'city-college', p_allowed: true }],
  };
  const may = { viewer: [], editor: ['save'], publisher: ['save', 'approve', 'publish'], owner: ['save', 'approve', 'publish', 'invite'] };
  for (const [role, p] of Object.entries({ viewer, editor, publisher, owner })) {
    const allowed = [];
    for (const [name, [path, body]] of Object.entries(calls)) {
      if (name === 'save') body.p_expected = (await draft()).version;
      const r = await direct(p, path, body);
      if (r.status !== 403) allowed.push(name); // not refused for lack of rights (it may still fail for another reason)
    }
    check(`direct calls as ${role}: only ${may[role].join(', ') || 'nothing'}`, allowed.join() === may[role].join(), allowed.join());
  }
  page = viewer;
  await look(viewer);
  await viewer.getByText('You can look at this campus but not change it').waitFor();
  check('a viewer has no save button and no tools', (await viewer.getByRole('button', { name: 'Save draft' }).count()) === 0 && (await viewer.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: /^Room/ }).isDisabled()));

  // ── A second college ──
  const hill = (page = await computer('hill'));
  await hill.goto(STUDIO);
  await openSample(hill); // started from a copy of the same map: same sticker codes
  await tab(hill, 'Online');
  await hill.getByRole('button', { name: /Create an account for your college/ }).click();
  await hill.getByLabel('Email').fill('hana@hill.edu');
  await hill.getByLabel('Password').fill('stand-in-password');
  await hill.screenshot({ path: 'screenshots/team-signup.png' });
  await hill.getByRole('button', { name: 'Create account', exact: true }).click();
  await said(hill, /open the link to confirm/);
  await hill.getByRole('button', { name: 'I already have an account' }).click();
  await hill.getByRole('button', { name: 'Sign in', exact: true }).click();
  await hill.getByText('You aren’t on any campus yet').waitFor();
  await hill.getByLabel('College / campus name').fill('Hill College');
  await hill.getByLabel('Address in links').fill('city-college');
  await hill.getByRole('button', { name: 'Create campus' }).click();
  await said(hill, 'Another campus already uses this address');
  await hill.getByLabel('Address in links').fill('hill-college');
  await hill.getByRole('button', { name: 'Create campus' }).click();
  await said(hill, 'Created Hill College');
  await hill.getByRole('button', { name: 'Save draft' }).click();
  await said(hill, /Saved as version 1.*got new ones/);
  const codes = (d) => [d, ...d.project.floors].flatMap((f) => f.floor.qrRecords.map((q) => q.shortId));
  const [ours, theirs] = [codes((await draft()).doc), codes((await draft('hill-college')).doc)];
  check('the copied map got its own sticker codes', theirs.length === ours.length && !theirs.some((c) => ours.includes(c)), `${ours.join()} / ${theirs.join()}`);
  check('the new college sees only itself', (await hill.getByLabel('Campus', { exact: true }).locator('option').allInnerTexts()).join() === 'Hill College (owner)');
  const peek = await Promise.all(['drafts?select=doc&campus_id=eq.city-college', 'reviews?select=doc', 'draft_snapshots?select=doc&campus_id=eq.city-college', 'map_versions?select=version&campus_id=eq.city-college', 'reports?select=id&campus_id=eq.city-college'].map((q) => direct(hill, q)));
  check('… also with direct reads of the other college’s tables', peek.every((r) => r.status === 200 && r.body.length === 0), peek.map((r) => `${r.status}:${r.body?.length}`).join(' '));
  const pry = await Promise.all([['rpc/team_status', { p_campus: 'city-college' }], ['rpc/list_members', { p_campus: 'city-college' }], ['rpc/save_draft', { p_campus: 'city-college', p_doc: doc, p_expected: version }], ['rpc/lock_floor', { p_campus: 'city-college', p_floor: 'B1-F1' }]].map(([q, b]) => direct(hill, q, b)));
  check('… and its functions', pry.every((r) => r.status === 403), pry.map((r) => r.status).join(' '));
  await online(hill, 'Team');
  check('student data is off for a new college, and its owner can’t turn it on', (await hill.getByLabel(/Exam hall & seat lookup/).isDisabled()) && (await direct(hill, 'rpc/set_student_data', { p_campus: 'hill-college', p_allowed: true })).status === 403);
  await hill.screenshot({ path: 'screenshots/team-student-data-off.png' });
  await online(hill, 'Publish');
  await hill.getByRole('button', { name: 'Publish map and look' }).click();
  await said(hill, 'Published version 1');

  const boss = (page = await computer('platform'));
  await signIn(boss, PEOPLE.platform);
  await boss.getByRole('region', { name: 'Colleges' }).waitFor();
  await boss.getByRole('listitem', { name: 'Hill College' }).getByLabel(/Student data allowed/).click();
  await said(boss, 'Hill College may use timetables and exam seating now');
  await boss.screenshot({ path: 'screenshots/team-colleges.png' });
  check('the platform owner allows student data, per college', (await sb.admin('select id, student_data_allowed as ok from public.campuses order by id')).map((c) => `${c.id}:${c.ok}`).join() === 'city-college:false,hill-college:true');
  await Promise.all([boss, viewer].map((p) => p.context().close()));

  // ── Phones: one app, every college at its own address ──
  const phoneContext = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await phoneContext.route(`${SB}/**`, sb.handle);
  const phone = (page = await phoneContext.newPage());
  phone.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  const open = async (path) => {
    await phone.goto(new URL(path, VIEWER).href);
    await phone.locator('#root > *').first().waitFor();
  };
  const at = () => new URL(phone.url()).pathname + new URL(phone.url()).search;
  const saved = () => phone.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.includes('recents'))));
  await open(`/q/${ours[0]}`);
  await phone.getByText('You are here').first().waitFor();
  check('a sticker printed before there were several colleges still works', at() === `/q/${ours[0]}`, at());
  await open(`/c/city-college/q/${ours[0]}`);
  await phone.getByText('You are here').first().waitFor();
  check('… and so does the same sticker with the college in the link', at() === `/c/city-college/q/${ours[0]}`, at());
  await open(`/q/${theirs[0]}`);
  await phone.waitForURL(/hill-college/);
  await phone.getByText('You are here').first().waitFor();
  check('another college’s sticker opens that college’s map', at() === `/c/hill-college/q/${theirs[0]}`, at());
  await phone.locator('.room-label').first().waitFor();
  await phone.waitForTimeout(1500);
  await phone.screenshot({ path: 'screenshots/team-phone-hill.png' });
  await phone.getByRole('searchbox').or(phone.getByRole('combobox')).or(phone.getByPlaceholder(/search/i)).first().fill('214');
  await phone.getByRole('button', { name: /214/ }).first().click();
  await phone.waitForURL(/\/nav\?/);
  check('every next screen stays on that college', at().startsWith('/c/hill-college/nav?'), at());
  await phone.waitForTimeout(1500);
  await phone.screenshot({ path: 'screenshots/team-phone-hill-nav.png' });
  await open('/');
  check('recent rooms are kept per college', Object.keys(await saved()).join() === 'campus-nav:recents:hill-college', JSON.stringify(await saved()));
  const folders = async () => [...new Set(await phone.evaluate(async () => (await (await caches.open('campus-nav-maps')).keys()).map((r) => r.url.split('/').at(-2))))].sort().join();
  check('both colleges’ maps stay saved for offline use', (await folders()) === 'city-college,hill-college', await folders());
  await open('/c/nowhere-college/');
  await phone.getByText('No map for “nowhere-college” yet').waitFor();
  check('an unknown college says so instead of showing another map', true);
  await phone.screenshot({ path: 'screenshots/team-phone-unknown.png' });
  await open('/q/zzzz99');
  await phone.getByText('Sticker not recognised').waitFor();
  check('an unknown sticker is still not recognised', at() === '/q/zzzz99', at());
  await phoneContext.close();

  // ── Practice floor, as a newcomer would do it: read the card, click where it points ──
  const learner = (page = await computer('learner'));
  await learner.goto(STUDIO);
  await learner.getByRole('button', { name: 'Draw without a plan' }).click();
  const guide = learner.getByRole('region', { name: 'Guide for Floor 1' });
  check('a new floor starts with a guide', (await guide.innerText()).includes('Choose Room and click each corner'));
  await learner.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: /^QR sticker/ }).hover();
  await learner.waitForTimeout(800);
  check('tools explain themselves', await learner.getByRole('tooltip').filter({ hasText: 'Click the wall where the sticker will hang' }).isVisible());
  await learner.screenshot({ path: 'screenshots/team-guide.png' });
  await learner.getByRole('button', { name: 'Practise' }).click();
  const card = learner.getByRole('region', { name: 'Practice' });
  await card.waitFor();
  /** Clicks on the practice plan at an image pixel. */
  const px = async (x, y) => clickAt(learner, await learner.evaluate(([a, b]) => ((s) => ({ x: a * s, y: (800 - b) * s }))(window.__studioDoc.calibration.metersPerPixel), [x, y]));
  const task = () => card.locator('[aria-current=step]').innerText();
  const choose = (name) => card.getByRole('button', { name }).click();
  const order = [await task()];
  await learner.waitForTimeout(500);
  await learner.screenshot({ path: 'screenshots/team-practice-start.png' });
  await choose('Choose Calibrate');
  await px(100, 740);
  await px(600, 740);
  await learner.getByLabel(/How long is this wall/).fill('10');
  await learner.getByRole('button', { name: 'Set scale' }).click();
  for (const [label, l, r] of [['101', 100, 400], ['102', 400, 700]]) {
    await learner.waitForTimeout(100);
    order.push(await task());
    for (const [x, y] of [[l, 100], [r, 100], [r, 340], [l, 340], [l, 100]]) await px(x, y);
    const form = learner.getByRole('dialog', { name: 'New room' });
    await form.getByLabel(/^Label/).fill(label);
    await form.getByRole('button', { name: 'Add room' }).click();
    if (label === '101') await learner.screenshot({ path: 'screenshots/team-practice-room.png' });
  }
  order.push(await task());
  await choose('Choose Path');
  await px(150, 400);
  await px(1050, 400);
  await learner.keyboard.press('Enter');
  order.push(await task());
  await choose('Choose Door');
  await learner.getByRole('button', { name: /^Accept all 2 doors/ }).click();
  order.push(await task());
  await choose('Choose QR sticker');
  await px(330, 340);
  order.push(await task());
  await learner.screenshot({ path: 'screenshots/team-practice-check.png' });
  await learner.getByRole('tab', { name: /^Route test/ }).click();
  await learner.getByLabel('Route from').selectOption({ label: '101' });
  await learner.getByLabel('Route to').selectOption({ label: '102' });
  await learner.getByRole('button', { name: 'Show route' }).click();
  await card.getByText('Well done!').waitFor({ timeout: 5000 });
  check('the practice floor can be finished step by step', order.join() === 'Set the scale,Draw room 101,Draw room 102,Draw the corridor,Add the doors,Place a QR sticker,Try a route', order.join());
  await learner.screenshot({ path: 'screenshots/team-practice-done.png' });
  await card.getByRole('button', { name: 'Back to my map' }).click();
  await learner.getByRole('button', { name: 'Draw without a plan' }).waitFor();
  check('practice never touches the real map', (await learner.evaluate(() => window.__studioDoc.floor.rooms.length + window.__studioDoc.floor.nodes.length)) === 0);
} catch (e) {
  check('no unexpected failure', false, String(e?.stack ?? e).split('\n').filter((l) => !l.includes('node_modules')).slice(0, 9).join(' ¦ '));
  await page?.screenshot({ path: 'screenshots/team-failure.png' }).catch(() => {});
}
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
stopServers();
finish('All team checks passed');
