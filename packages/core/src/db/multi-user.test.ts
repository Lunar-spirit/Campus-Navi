// multi-user.test.ts — the proof for "several people map safely, other colleges can sign up": every
// action of the Studio (and the same writes tried directly on the tables, past the Studio's buttons) as
// each of the four roles, as the owner of another college, as a signed-in person with no campus, and as
// an anonymous visitor. Runs the real migrations in a real Postgres (testDb.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { migrationFiles, openTestDb, type TestDb } from './testDb';

const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const OWNER = id(1), PUBLISHER = id(2), EDITOR = id(3), VIEWER = id(4), OUTSIDER = id(5), NOBODY = id(6), PLATFORM = id(7), EDITOR2 = id(8);
const USERS = {
  [OWNER]: 'owner@a.edu', [PUBLISHER]: 'publisher@a.edu', [EDITOR]: 'editor@a.edu', [VIEWER]: 'viewer@a.edu',
  [OUTSIDER]: 'owner@b.edu', [NOBODY]: 'nobody@c.edu', [PLATFORM]: 'platform@me.com', [EDITOR2]: 'editor2@a.edu',
};
type Who = 'anon' | 'nobody' | 'outsider' | 'viewer' | 'editor' | 'publisher' | 'owner';
const IDS: Record<Who, string> = { anon: 'anon', nobody: NOBODY, outsider: OUTSIDER, viewer: VIEWER, editor: EDITOR, publisher: PUBLISHER, owner: OWNER };
const EVERYONE = Object.keys(IDS) as Who[];

/** A Studio project with two floors (the first one open), each with one sticker. */
const project = (o: { f1?: string; f2?: string; extra?: string; stickers?: [string, string]; open?: 1 | 2; name?: string } = {}) => {
  const floor = (n: 1 | 2, label: string) => ({
    floor: { campusId: 'x', buildingId: 'B1', id: `B1-F${n}`, rooms: [{ id: `B1-F${n}-R001`, label }], qrRecords: [{ shortId: (o.stickers ?? ['aaaa', 'bbbb'])[n - 1] }], decor: [] },
    floorLabel: `Floor ${n}`, elevationM: n * 3.5, calibration: null, counters: {}, plan: { opacity: 0.5, visible: true },
  });
  const one = floor(1, o.f1 ?? '101');
  const two = floor(2, o.f2 ?? '201');
  const [open, parked] = o.open === 2 ? [two, one] : [one, two];
  const more = o.extra ? [{ ...floor(1, '1'), floor: { ...one.floor, id: o.extra, qrRecords: [] }, floorLabel: 'New' }] : [];
  return JSON.stringify({ version: 1, campusName: o.name ?? 'A', ...open, project: { buildings: [], floors: [parked, ...more], connections: [] } });
};
const manifest = (v: number, more: object = {}) => JSON.stringify({ campusId: 'college-a', mapVersion: v, ...more });

let db: TestDb;
const as = <T = Record<string, unknown>>(who: string | null, sql: string, params: unknown[] = []) => db.as<T>(who, sql, params);
const refused = (who: string, sql: string, params: unknown[] = []) => db.refused(who, sql, params);
const one = async <T>(who: string | null, sql: string, params: unknown[] = []): Promise<T> => Object.values((await as(who, sql, params))[0])[0] as T;

/** Tries something and puts everything back. 'ok' = it went through and touched something. */
async function attempt(who: string, sql: string, params: unknown[] = [], setup = ''): Promise<'ok' | 'refused'> {
  await db.admin('begin');
  try {
    if (setup) await db.admin(setup);
    return (await as(who, sql, params)).length ? 'ok' : 'refused';
  } catch {
    return 'refused';
  } finally {
    await db.admin('rollback');
  }
}

beforeAll(async () => {
  db = await openTestDb(USERS);
  await db.admin(`insert into public.platform_admins values ('${PLATFORM}')`);
  await as(OWNER, `select public.create_campus('college-a', 'College A')`);
  await as(OUTSIDER, `select public.create_campus('college-b', 'College B')`);
  for (const [uid, role] of [[PUBLISHER, 'publisher'], [EDITOR, 'editor'], [EDITOR2, 'editor'], [VIEWER, 'viewer']]) {
    await as(OWNER, `select public.invite_member('college-a', $1, $2)`, [USERS[uid], role]);
    await as(uid, `select public.answer_invite('college-a', true)`);
  }
  await as(PLATFORM, `select public.set_student_data('college-a', true)`);
  await as(EDITOR, `select public.save_draft('college-a', $1::jsonb, 0)`, [project()]);
  await as(OUTSIDER, `select public.save_draft('college-b', $1::jsonb, 0)`, [project({ stickers: ['cccc', 'dddd'], name: 'B' })]);
  await as(EDITOR, `select public.submit_review('college-a', 1, 'first floor plans')`); // review 1
  await as(PUBLISHER, `select public.decide_review(1, true, 'good')`);
  await as(PUBLISHER, `select public.record_publish('college-a', 1, $1::jsonb, 'one', 1)`, [manifest(1, { timetableFile: 'timetable.v1.json', features: { examLookup: true } })]);
  await as(EDITOR, `select public.submit_review('college-a', 1, 'again')`); // review 2, open
  await as(EDITOR, `insert into public.timetables (campus_id, data) values ('college-a', '{"sections":[]}')`);
  await as(EDITOR, `insert into storage.objects (bucket_id, name) values ('blueprints', 'college-a/B1-F1')`);
  await as(PUBLISHER, `insert into storage.objects (bucket_id, name) values ('published', 'college-a/campus.json')`);
  await as('anon', `select public.submit_report('college-a', null, null, 'Room 101 moved')`);
  await as(OWNER, `select public.invite_member('college-a', 'new@a.edu', 'viewer')`);
}, 60_000);

// ─────────────────────────────────────────────────────────────

const VIEW: Who[] = ['viewer', 'editor', 'publisher', 'owner'];
const EDIT: Who[] = ['editor', 'publisher', 'owner'];
const PUBLISH: Who[] = ['publisher', 'owner'];
const OWN: Who[] = ['owner'];
const NONE: Who[] = [];
const ANY_ACCOUNT: Who[] = EVERYONE.filter((w) => w !== 'anon');

/** [what, SQL, parameters, who may, (optional) SQL run first as the database owner] */
type Case = [string, string, unknown[], Who[], string?];

const ACTIONS: Case[] = [
  // look
  ['see the campus', `select id from public.campuses where id = 'college-a'`, [], VIEW],
  ['see their own membership', `select role from public.campus_members where campus_id = 'college-a'`, [], VIEW],
  ['open the draft', `select doc from public.drafts where campus_id = 'college-a'`, [], VIEW],
  ['see who edits what', `select public.team_status('college-a')`, [], VIEW],
  ['see the change history', `select * from public.list_activity('college-a')`, [], VIEW],
  ['open an older saved draft', `select doc from public.draft_snapshots where campus_id = 'college-a'`, [], VIEW],
  ['see the reviews', `select * from public.list_reviews('college-a')`, [], VIEW],
  ['open a submitted map', `select doc from public.reviews where campus_id = 'college-a' and doc is not null`, [], VIEW],
  ['see published versions', `select version from public.map_versions where campus_id = 'college-a'`, [], VIEW],
  ['read the timetable draft', `select data from public.timetables where campus_id = 'college-a'`, [], VIEW],
  ['read wrong-info reports', `select id from public.reports where campus_id = 'college-a'`, [], VIEW],
  ['read the usage dashboard', `select * from public.event_summary('college-a', current_date - 30, current_date)`, [], VIEW, `insert into public.events (campus_id, day, kind, sticker) values ('college-a', current_date, 'scan', 'aaaa')`],
  ['see plan images', `select name from storage.objects where bucket_id = 'blueprints' and name like 'college-a/%'`, [], VIEW],
  // edit
  ['save the draft', `select public.save_draft('college-a', $1::jsonb, 1)`, [project({ f1: '102' })], EDIT],
  ['lock a floor', `select public.lock_floor('college-a', 'B1-F1')`, [], EDIT],
  ['unlock a floor', `select public.unlock_floor('college-a', 'B1-F1')`, [], EDIT],
  ['submit for review', `select public.submit_review('college-a', 1, 'please check')`, [], EDIT],
  ['save timetables', `update public.timetables set data = '{"sections":[1]}' where campus_id = 'college-a' returning campus_id`, [], EDIT],
  ['add timetables', `insert into public.timetables (campus_id, data) values ('college-a', '{}') returning campus_id`, [], EDIT, `delete from public.timetables`],
  ['close a report', `update public.reports set status = 'done' where campus_id = 'college-a' returning id`, [], EDIT],
  ['mark a report seen, with a note', `update public.reports set status = 'seen', note = 'on it' where campus_id = 'college-a' returning id`, [], EDIT],
  ['delete a report', `delete from public.reports where campus_id = 'college-a' returning id`, [], EDIT],
  ['upload a plan image', `insert into storage.objects (bucket_id, name) values ('blueprints', 'college-a/B1-F2') returning id`, [], EDIT],
  ['withdraw the editor’s review', `select public.withdraw_review(2)`, [], EDIT],
  // publish
  ['approve a review', `select public.decide_review(2, true, '')`, [], PUBLISH],
  ['ask for changes', `select public.decide_review(2, false, 'fix room 101')`, [], PUBLISH],
  ['publish', `select public.record_publish('college-a', 2, $1::jsonb, '')`, [manifest(2)], PUBLISH],
  ['upload published files', `insert into storage.objects (bucket_id, name) values ('published', 'college-a/B1-F1.v2.json') returning id`, [], PUBLISH],
  ['replace campus.json', `update storage.objects set owner = null where bucket_id = 'published' and name = 'college-a/campus.json' returning id`, [], PUBLISH],
  ['roll back', `select public.set_live_version('college-a', 1)`, [], PUBLISH],
  ['upload exam seats', `select public.import_exam_seats('college-a', '[]'::jsonb, true)`, [], PUBLISH],
  ['count exam seats', `select public.exam_seat_count('college-a')`, [], PUBLISH],
  ['clear exam seats', `select public.clear_exam_seats('college-a')`, [], PUBLISH],
  // own
  ['see the team', `select * from public.list_members('college-a')`, [], OWN],
  ['invite someone', `select public.invite_member('college-a', 'x@y.edu', 'owner')`, [], OWN],
  ['see open invites', `select * from public.list_invites('college-a')`, [], OWN],
  ['cancel an invite', `select public.cancel_invite('college-a', 'new@a.edu')`, [], OWN],
  ['change a role', `select public.set_member('college-a', 'viewer@a.edu', 'editor')`, [], OWN],
  ['remove a person', `select public.remove_member('college-a', '${EDITOR2}')`, [], OWN],
  ['turn exam lookup on', `update public.campuses set exam_lookup_enabled = true where id = 'college-a' returning id`, [], OWN],
  ['turn reports off', `update public.campuses set reports_enabled = false where id = 'college-a' returning id`, [], OWN],
  ['require reviews', `update public.campuses set require_review = true where id = 'college-a' returning id`, [], OWN],
  // any account
  ['ask for their own role rank', `select public.role_rank('owner')`, [], ANY_ACCOUNT],
  ['start their own campus', `select public.create_campus('college-new', 'New')`, [], ANY_ACCOUNT],
  ['see their own invites', `select * from public.my_invites()`, [], ['nobody'], `insert into public.invites (campus_id, email, role) values ('college-b', 'nobody@c.edu', 'viewer')`],
  ['accept their own invite', `select public.answer_invite('college-b', true)`, [], ['nobody'], `insert into public.invites (campus_id, email, role) values ('college-b', 'nobody@c.edu', 'viewer')`],
  // only the platform owner, who is none of these
  ['allow student data', `select public.set_student_data('college-a', true)`, [], NONE],
  ['see every college', `select * from public.platform_campuses()`, [], NONE],
  ['allow student data by writing the table', `update public.campuses set student_data_allowed = true where id = 'college-a' returning id`, [], NONE],
  ['become the platform owner', `insert into public.platform_admins values (auth.uid()) returning user_id`, [], NONE],
  // anyone, signed in or not
  ['look up an exam seat', `select public.exam_lookup('college-a', 'X', 'Y')`, [], EVERYONE],
  ['report wrong info', `select public.submit_report('college-a', null, null, 'wrong room')`, [], EVERYONE],
  ['find a sticker’s campus', `select public.sticker_campus('aaaa')`, [], EVERYONE],
  ['send usage events (anonymous)', `select r from public.log_events('college-a', ('[{"kind":"scan","day":"' || current_date || '","sticker":"aaaa"}]')::jsonb) r where r ->> 'status' = 'ok'`, [], EVERYONE],
];

/** Writes straight at the tables, past every function and button: refused for all of them. */
const BYPASS: Case[] = [
  ['write the draft directly', `update public.drafts set doc = '{}' where campus_id = 'college-a' returning campus_id`],
  ['insert a draft directly', `insert into public.drafts (campus_id, doc) values ('college-a', '{}') returning campus_id`],
  ['delete the draft', `delete from public.drafts returning campus_id`],
  ['make themselves owner', `update public.campus_members set role = 'owner' where user_id = auth.uid() returning user_id`],
  ['add themselves to a campus', `insert into public.campus_members (campus_id, user_id, role) values ('college-a', auth.uid(), 'owner') returning user_id`],
  ['insert a lock', `insert into public.floor_locks (campus_id, floor_id, user_id, expires_at) values ('college-a', 'B1-F1', auth.uid(), now() + interval '1 year') returning floor_id`],
  ['delete someone’s lock', `delete from public.floor_locks returning floor_id`],
  ['read locks directly', `select * from public.floor_locks`],
  ['approve a review directly', `update public.reviews set status = 'approved' returning id`],
  ['insert an approved review', `insert into public.reviews (campus_id, draft_version, status) values ('college-a', 1, 'approved') returning id`],
  ['rewrite history', `update public.activity set kind = 'x' returning id`],
  ['delete history', `delete from public.activity returning id`],
  ['change an old saved draft', `update public.draft_snapshots set doc = '{}' returning version`],
  ['read invites directly', `select * from public.invites`],
  ['invite themselves', `insert into public.invites (campus_id, email, role) values ('college-a', 'nobody@c.edu', 'owner') returning email`],
  ['take over a sticker', `update public.stickers set campus_id = 'college-b' returning short_id`],
  ['change the live version', `update public.campuses set live_version = 9 returning id`],
  ['rename a campus', `update public.campuses set name = 'Hacked' returning id`],
  ['delete a campus', `delete from public.campuses returning id`],
  ['insert a published version', `insert into public.map_versions (campus_id, version, manifest) values ('college-a', 9, '{}') returning version`],
  ['read exam seats', `select * from public.exam_seats`],
  ['read the rate limits', `select * from public.lookup_limits`],
  ['read account emails', `select email from auth.users`],
  ['delete a published file', `delete from storage.objects where bucket_id = 'published' returning id`],
  ['write into another college’s folder', `insert into storage.objects (bucket_id, name) values ('published', 'college-x/campus.json') returning id`],
  ['write a history line', `select public.log_activity('college-a', 'publish', '{}')`],
  ['ask for the internal email helper', `select public.my_email()`],
].map(([what, sql]) => [what, sql, [], NONE] as Case);

describe('each role can do exactly its own actions, and the database refuses the rest', () => {
  it.each([...ACTIONS, ...BYPASS])('%s', async (_what, sql, params, allowed, setup) => {
    const got: Record<string, string> = {};
    for (const who of EVERYONE) got[who] = await attempt(IDS[who], sql, params, setup);
    expect(got).toEqual(Object.fromEntries(EVERYONE.map((w) => [w, allowed.includes(w) ? 'ok' : 'refused'])));
  });

  it('every function and table right the apps have is covered above', async () => {
    const fns = await as<{ name: string; anon: boolean; user: boolean }>(null, `select p.proname as name, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as user
      from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`);
    const sql = [...ACTIONS.map((a) => a[1])].join('\n');
    const open = fns.filter((f) => f.anon || f.user).map((f) => f.name);
    const helpers = ['has_role', 'student_role', 'is_platform_admin']; // answer only yes / no about the caller
    expect(open.filter((n) => !helpers.includes(n) && !sql.includes(`public.${n}(`))).toEqual([]);
    expect(fns.filter((f) => f.anon).map((f) => f.name)).toEqual(['exam_lookup', 'log_events', 'sticker_campus', 'submit_report']);
    const anonTables = await as(null, `select table_name from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'`);
    expect(anonTables).toEqual([]);
  });
});

describe('two colleges can’t see each other’s data', () => {
  const tables = ['campuses', 'campus_members', 'drafts', 'draft_snapshots', 'reviews', 'map_versions', 'timetables', 'reports'];
  it.each(tables)('%s: the other college’s owner sees none of it', async (t) => {
    const column = t === 'campuses' ? 'id' : 'campus_id';
    expect(await one<number>(null, `select count(*)::int from public.${t} where ${column} = 'college-a'`)).toBeGreaterThan(0);
    expect(await as(OUTSIDER, `select * from public.${t} where ${column} = 'college-a'`)).toEqual([]);
    expect((await as<Record<string, string>>(OWNER, `select ${column} from public.${t}`)).every((r) => r[column] === 'college-a')).toBe(true);
  });

  it('the platform owner is on neither team and reads no map, only the list of colleges', async () => {
    for (const t of tables) expect(await as(PLATFORM, `select * from public.${t}`)).toEqual([]);
    const list = await as<Record<string, unknown>>(PLATFORM, `select * from public.platform_campuses()`);
    expect(list.map((c) => [c.id, c.owners, c.student_data_allowed])).toEqual([['college-a', 'owner@a.edu', true], ['college-b', 'owner@b.edu', false]]);
  });

  it('a review number of another college can’t be opened, decided or withdrawn', async () => {
    expect(await refused(OUTSIDER, `select public.decide_review(2, true, '')`)).toMatch(/Only publishers/);
    expect(await refused(OUTSIDER, `select public.withdraw_review(2)`)).toMatch(/Only the person/);
    expect(await attempt(OUTSIDER, `select public.record_publish('college-b', 1, $1::jsonb, '', 1)`, [JSON.stringify({ campusId: 'college-b', mapVersion: 1 })])).toBe('refused'); // college A's approved review
  });

  it('a campus id that is taken is refused without touching the campus', async () => {
    expect(await refused(NOBODY, `select public.create_campus('college-a', 'Mine now')`)).toBe('campus_taken');
    expect(await one(null, `select name from public.campuses where id = 'college-a'`)).toBe('College A');
  });
});

describe('floor locks', () => {
  const lock = (who: string, floor: string) => one<{ ok: boolean; email: string }>(who, `select public.lock_floor('college-a', $1)`, [floor]);
  const version = () => one<number>(null, `select version from public.drafts where campus_id = 'college-a'`);
  const save = async (who: string, doc: string) => one<number>(who, `select public.save_draft('college-a', $1::jsonb, $2)`, [doc, await version()]);

  it('two people on one floor: the second one is told who has it', async () => {
    expect(await lock(EDITOR, 'B1-F1')).toMatchObject({ ok: true, email: 'editor@a.edu' });
    expect(await lock(EDITOR2, 'B1-F1')).toMatchObject({ ok: false, email: 'editor@a.edu' });
    expect(await lock(EDITOR2, 'B1-F2')).toMatchObject({ ok: true, email: 'editor2@a.edu' });
    const status = await one<{ locks: Array<{ floorId: string; email: string; mine: boolean }> }>(EDITOR2, `select public.team_status('college-a')`);
    expect(status.locks.map((l) => [l.floorId, l.email, l.mine])).toEqual([['B1-F1', 'editor@a.edu', false], ['B1-F2', 'editor2@a.edu', true]]);
  });

  it('a save that changes someone else’s floor is refused by the database, whoever asks', async () => {
    const before = await version();
    expect(await refused(EDITOR2, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ f1: '999' }), before])).toBe('floor_locked');
    expect(await refused(OWNER, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ f1: '999', open: 2 }), before])).toBe('floor_locked'); // also while another floor is open
    expect(await version()).toBe(before);
    const gone = JSON.parse(project({ open: 2 })) as { project: { floors: unknown[] } };
    gone.project.floors = []; // deleting the locked floor
    expect(await refused(OWNER, `select public.save_draft('college-a', $1::jsonb, $2)`, [JSON.stringify(gone), before])).toBe('floor_locked');
  });

  it('two people save their own floors one after the other; opening another floor is no change', async () => {
    await save(EDITOR, project({ f1: '111' }));
    await save(EDITOR2, project({ f1: '111', f2: '222', open: 2 }));
    const doc = await one<{ floor: { id: string; rooms: Array<{ label: string }> }; project: { floors: Array<{ floor: { rooms: Array<{ label: string }> } }> } }>(VIEWER, `select doc from public.drafts`);
    expect([doc.floor.rooms[0].label, doc.project.floors[0].floor.rooms[0].label]).toEqual(['222', '111']);
    const log = await as<{ email: string; kind: string; details: { floors: Array<{ id: string; change: string }> } }>(VIEWER, `select * from public.list_activity('college-a') where kind = 'save'`);
    expect(log.slice(0, 2).map((l) => [l.email, l.details.floors.map((f) => `${f.id} ${f.change}`).join()])).toEqual([['editor2@a.edu', 'B1-F2 changed'], ['editor@a.edu', 'B1-F1 changed']]);
  });

  it('a lock runs out by itself, can be given back, and freed by a publisher but not an editor', async () => {
    expect(await one(EDITOR2, `select public.unlock_floor('college-a', 'B1-F1')`)).toBe(false); // not theirs
    expect(await refused(EDITOR2, `select public.unlock_floor('college-a', 'B1-F1', true)`)).toMatch(/Only publishers/);
    await db.admin(`update public.floor_locks set expires_at = now() - interval '1 second' where floor_id = 'B1-F1'`);
    expect(await lock(EDITOR2, 'B1-F1')).toMatchObject({ ok: true, email: 'editor2@a.edu' });
    expect(await one(PUBLISHER, `select public.unlock_floor('college-a', 'B1-F1', true)`)).toBe(true);
    expect(await lock(EDITOR, 'B1-F1')).toMatchObject({ ok: true });
    expect(await one(EDITOR, `select public.unlock_floor('college-a', 'B1-F1')`)).toBe(true);
    expect((await as<{ kind: string; email: string }>(VIEWER, `select * from public.list_activity('college-a')`))[0]).toMatchObject({ kind: 'unlock', email: 'publisher@a.edu' });
  });

  it('a person made viewer, or removed, loses their locks and can’t save any more', async () => {
    await db.admin('begin');
    expect(await lock(EDITOR2, 'B1-F2')).toMatchObject({ ok: true });
    await as(OWNER, `select public.set_member('college-a', 'editor2@a.edu', 'viewer')`);
    expect(await lock(EDITOR, 'B1-F2')).toMatchObject({ ok: true });
    await db.admin('rollback');
    expect(await attempt(EDITOR2, `select public.save_draft('college-a', '{}'::jsonb, 1)`, [], `delete from public.campus_members where user_id = '${EDITOR2}'`)).toBe('refused');
    await db.admin(`delete from public.floor_locks`);
  });

  it('a missing version number is a conflict, never an overwrite', async () => {
    expect(await refused(EDITOR, `select public.save_draft('college-a', $1::jsonb, null)`, [project()])).toBe('draft_conflict');
    expect(await refused(EDITOR, `select public.save_draft('college-a', '[]'::jsonb, 1)`)).toMatch(/Not a Studio project/);
  });

  it('keeps the last 40 saved drafts', async () => {
    await db.admin('begin');
    for (let i = 0; i < 45; i++) await save(EDITOR, project({ f1: `r${i}` }));
    expect(await one(null, `select count(*)::int from public.draft_snapshots where campus_id = 'college-a'`)).toBe(40);
    await db.admin('rollback');
  });
});

describe('reviews', () => {
  it('you can’t approve your own map while another publisher could; alone you can', async () => {
    const own = `insert into public.reviews (id, campus_id, draft_version, submitted_by) overriding system value values (900, 'college-a', 1, '${PUBLISHER}')`;
    expect(await attempt(PUBLISHER, `select public.decide_review(900, true, '')`, [], own)).toBe('refused');
    expect(await attempt(OWNER, `select public.decide_review(900, true, '')`, [], own)).toBe('ok');
    expect(await attempt(OUTSIDER, `select public.decide_review(901, true, '')`, [], `insert into public.reviews (id, campus_id, draft_version, submitted_by) overriding system value values (901, 'college-b', 1, '${OUTSIDER}')`)).toBe('ok');
  });

  it('with “require review” on, nothing is published without an approved review', async () => {
    const publish = (review: string) => attempt(OWNER, `select public.record_publish('college-a', 2, $1::jsonb, '', ${review})`, [manifest(2)], `update public.campuses set require_review = true where id = 'college-a'`);
    expect(await publish('null')).toBe('refused');
    expect(await publish('2')).toBe('refused'); // still open
    expect(await publish('1')).toBe('refused'); // already published once
    expect(await attempt(OWNER, `select public.record_publish('college-a', 2, $1::jsonb, '', 2)`, [manifest(2)], `update public.campuses set require_review = true; update public.reviews set status = 'approved' where id = 2`)).toBe('ok');
  });

  it('a new submission replaces the open one, and needs the newest saved version', async () => {
    expect(await refused(EDITOR, `select public.submit_review('college-a', 1, '')`)).toBe('draft_conflict');
    const v = await one<number>(null, `select version from public.drafts where campus_id = 'college-a'`);
    await as(EDITOR, `select public.submit_review('college-a', $1, 'newer')`, [v]);
    const list = await as<{ status: string; has_doc: boolean; mine: boolean; published_version: number | null }>(EDITOR, `select * from public.list_reviews('college-a')`);
    expect(list.map((r) => [r.status, r.has_doc, r.published_version])).toEqual([['open', true, null], ['superseded', false, null], ['published', true, 1]]);
    expect(await refused(PUBLISHER, `select public.decide_review(2, true, '')`)).toMatch(/already closed/);
  });
});

describe('invites', () => {
  it('only the invited, confirmed address can accept, once, with the role the owner chose', async () => {
    await db.admin(`insert into auth.users values ('${id(9)}', 'new@a.edu', null)`); // signed up, address not confirmed
    expect(await as(id(9), `select * from public.my_invites()`)).toEqual([]);
    expect(await refused(id(9), `select public.answer_invite('college-a', true)`)).toMatch(/no invite/);
    expect(await refused(id(9), `select public.create_campus('college-z', 'Z')`)).toMatch(/Confirm your email/);
    expect(await refused(NOBODY, `select public.answer_invite('college-a', true)`)).toMatch(/no invite/);
    await db.admin(`update auth.users set email_confirmed_at = now() where id = '${id(9)}'`);
    expect(await as(id(9), `select * from public.my_invites()`)).toEqual([{ campus_id: 'college-a', campus_name: 'College A', role: 'viewer', invited_by: 'owner@a.edu' }]);
    await as(id(9), `select public.answer_invite('college-a', true)`);
    expect(await as(id(9), `select role from public.campus_members`)).toEqual([{ role: 'viewer' }]);
    expect(await refused(id(9), `select public.answer_invite('college-a', true)`)).toMatch(/no invite/);
    await as(OWNER, `select public.remove_member('college-a', '${id(9)}')`);
    expect(await as(id(9), `select id from public.campuses`)).toEqual([]);
  });

  it('run out after 14 days; inviting never tells whether an address has an account', async () => {
    expect(await attempt(NOBODY, `select public.answer_invite('college-a', true)`, [], `insert into public.invites (campus_id, email, role, expires_at) values ('college-a', 'nobody@c.edu', 'owner', now() - interval '1 second')`)).toBe('refused');
    expect(await as(OWNER, `select public.invite_member('college-a', 'nobody@c.edu', 'viewer')`)).toEqual(await as(OWNER, `select public.invite_member('college-a', 'no-account@c.edu', 'viewer')`));
    expect(await refused(OWNER, `select public.set_member('college-a', 'nobody@c.edu', 'viewer')`)).toBe(await refused(OWNER, `select public.set_member('college-a', 'no-account@c.edu', 'viewer')`));
    expect(await refused(OWNER, `select public.invite_member('college-a', 'not-an-address', 'viewer')`)).toMatch(/isn't an email/);
  });
});

describe('stickers are unique across colleges', () => {
  it('the first college keeps an id for good; a scan finds it', async () => {
    const msg = refused(OUTSIDER, `select public.save_draft('college-b', $1::jsonb, 1)`, [project({ stickers: ['aaaa', 'eeee'] })]);
    expect(await msg).toBe('sticker_taken');
    expect(await one(null, `select count(*)::int from public.stickers where short_id = 'eeee'`)).toBe(0); // nothing half-saved
    expect(await one('anon', `select public.sticker_campus('AAAA')`)).toBe('college-a');
    expect(await one('anon', `select public.sticker_campus('cccc')`)).toBeNull(); // college B hasn't published yet
    // removed from A's map: still A's (it may be printed)
    const v = await one<number>(null, `select version from public.drafts where campus_id = 'college-a'`);
    await as(EDITOR, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ stickers: ['ffff', 'bbbb'] }), v]);
    expect(await refused(OUTSIDER, `select public.save_draft('college-b', $1::jsonb, 1)`, [project({ stickers: ['aaaa', 'dddd'] })])).toBe('sticker_taken');
  });
});

describe('student data is off unless the platform owner allows it', () => {
  const b = (sql: string, params: unknown[] = []) => attempt(OUTSIDER, sql, params); // owner of college B: not allowed
  it('a college’s own owner can’t turn on or store any of it', async () => {
    expect(await b(`select public.set_student_data('college-b', true)`)).toBe('refused');
    expect(await b(`update public.campuses set student_data_allowed = true where id = 'college-b' returning id`)).toBe('refused');
    expect(await b(`update public.campuses set exam_lookup_enabled = true where id = 'college-b' returning id`)).toBe('refused');
    expect(await b(`select public.import_exam_seats('college-b', '[]'::jsonb, true)`)).toBe('refused');
    expect(await b(`insert into public.timetables (campus_id, data) values ('college-b', '{}') returning campus_id`)).toBe('refused');
    expect(await b(`insert into storage.objects (bucket_id, name) values ('published', 'college-b/timetable.v1.json') returning id`)).toBe('refused');
    expect(await b(`insert into storage.objects (bucket_id, name) values ('published', 'college-b/B1-F1.v1.json') returning id`)).toBe('ok');
    const m = (more: object) => JSON.stringify({ campusId: 'college-b', mapVersion: 1, ...more });
    expect(await b(`select public.record_publish('college-b', 1, $1::jsonb, '')`, [m({ timetableFile: 'timetable.v1.json' })])).toBe('refused');
    expect(await b(`select public.record_publish('college-b', 1, $1::jsonb, '')`, [m({ features: { examLookup: true } })])).toBe('refused');
    expect(await b(`select public.record_publish('college-b', 1, $1::jsonb, '')`, [m({ features: { examLookup: false, reports: true } })])).toBe('ok');
    expect(await one('anon', `select public.exam_lookup('college-b', 'X', 'Y')`)).toEqual({ status: 'off' });
  });

  it('the platform owner turns it on and off for one college; off stops exam lookup at once', async () => {
    await as(OWNER, `update public.campuses set exam_lookup_enabled = true where id = 'college-a'`);
    expect(await one<{ status: string }>('anon', `select public.exam_lookup('college-a', 'X', 'Y')`)).toMatchObject({ status: 'wrong' });
    await as(PLATFORM, `select public.set_student_data('college-a', false)`);
    expect(await one('anon', `select public.exam_lookup('college-a', 'X', 'Y')`)).toEqual({ status: 'off' });
    // going back to version 1 doesn't bring its timetable or exam button back
    expect(await one(OWNER, `select public.set_live_version('college-a', 1)`)).toEqual({ campusId: 'college-a', mapVersion: 1, features: { examLookup: false } });
    expect(await attempt(EDITOR, `update public.timetables set data = '{}' where campus_id = 'college-a' returning campus_id`)).toBe('refused');
    expect(await one(null, `select student_data_allowed from public.campuses where id = 'college-b'`)).toBe(false);
  });
});

describe('upgrading a project that is already in use', () => {
  it('keeps the draft, its history starts there, stickers are claimed, student data stays on only where it was used', async () => {
    const last = '20261213000000_multi_user.sql';
    expect(migrationFiles()).toContain(last);
    const old = await openTestDb(USERS, last);
    await old.as(OWNER, `select public.create_campus('college-a', 'A')`);
    await old.as(OUTSIDER, `select public.create_campus('college-b', 'B')`);
    await old.as(OWNER, `select public.save_draft('college-a', $1::jsonb, 0)`, [project()]);
    await old.as(OUTSIDER, `select public.save_draft('college-b', $1::jsonb, 0)`, [project()]); // the same stickers, e.g. the sample map
    await old.as(OWNER, `update public.campuses set exam_lookup_enabled = true where id = 'college-a'`);
    await old.migrate(last);
    expect(await old.as(null, `select id, student_data_allowed, exam_lookup_enabled from public.campuses order by id`)).toEqual([
      { id: 'college-a', student_data_allowed: true, exam_lookup_enabled: true },
      { id: 'college-b', student_data_allowed: false, exam_lookup_enabled: false },
    ]);
    expect(await old.as(null, `select short_id, campus_id from public.stickers order by short_id`)).toEqual([{ short_id: 'aaaa', campus_id: 'college-a' }, { short_id: 'bbbb', campus_id: 'college-a' }]);
    expect(await old.as(OWNER, `select version from public.draft_snapshots`)).toEqual([{ version: 1 }]);
    // the Studio from before this change (same function, same arguments) still saves and publishes
    expect(await old.as(OWNER, `select public.save_draft(p_campus => 'college-a', p_doc => $1::jsonb, p_expected => 1) as v`, [project({ f1: '5' })])).toEqual([{ v: 2 }]);
    await old.as(OWNER, `select public.record_publish(p_campus => 'college-a', p_version => 1, p_manifest => $1::jsonb, p_note => '')`, [manifest(1)]);
  }, 60_000);
});
