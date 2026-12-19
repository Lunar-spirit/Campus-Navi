// analytics.test.ts — supabase/migrations/20261219000000_stickers_analytics.sql in a real Postgres:
// visitors may only add events through log_events (checked, rate limited, nothing personal kept), only
// the campus's own team reads them back, as daily counts; report statuses with a note.
import { beforeAll, describe, expect, it } from 'vitest';
import { openTestDb, type TestDb } from './testDb';

const OWNER = '00000000-0000-0000-0000-000000000001';
const EDITOR = '00000000-0000-0000-0000-000000000002';
const VIEWER = '00000000-0000-0000-0000-000000000003';
const STRANGER = '00000000-0000-0000-0000-000000000004';
let db: TestDb;
let today = '';

const log = async (events: unknown[], ip = '203.0.113.7', campus = 'city-college') =>
  (await db.as<{ r: Record<string, unknown> }>('anon', 'select public.log_events($1, $2::jsonb) as r', [campus, JSON.stringify(events)], ip))[0].r;
const summary = (who: string, campus = 'city-college') =>
  db.as<{ day: string; kind: string; sticker: string | null; floor_id: string | null; room_id: string | null; term: string | null; n: number; value_sum: number | null }>(
    who,
    `select day::text, kind, sticker, floor_id, room_id, term, n, value_sum from public.event_summary($1, current_date - 30, current_date) order by kind, sticker nulls last, term`,
    [campus],
  );

beforeAll(async () => {
  db = await openTestDb({ [OWNER]: 'owner@college.edu', [EDITOR]: 'editor@college.edu', [VIEWER]: 'viewer@college.edu', [STRANGER]: 'stranger@other.edu' });
  await db.as(OWNER, `select public.create_campus('city-college', 'City College')`);
  await db.as(STRANGER, `select public.create_campus('other-college', 'Other College')`);
  for (const [id, email, role] of [[EDITOR, 'editor@college.edu', 'editor'], [VIEWER, 'viewer@college.edu', 'viewer']]) {
    await db.as(OWNER, `select public.invite_member('city-college', $1, $2)`, [email, role]);
    await db.as(id, `select public.answer_invite('city-college', true)`);
  }
  today = (await db.as<{ d: string }>(null, 'select current_date::text as d'))[0].d;
}, 60_000);

describe('anonymous events', () => {
  it('visitors add events only through log_events, and the checked fields are all that is kept', async () => {
    const r = await log([
      { kind: 'scan', day: today, sticker: 'A3F9K2', floor: 'B1-F1' },
      { kind: 'scan', day: today, sticker: 'a3f9k2', floor: 'B1-F1' },
      { kind: 'search_fail', day: today, term: '  Xerox   SHOP ' },
      { kind: 'search', day: today, room: 'B1-F1-R001' },
      { kind: 'route_start', day: today, room: 'B1-F1-R001' },
      { kind: 'arrive', day: today, room: 'B1-F1-R001' },
      { kind: 'lost', day: today, sticker: 'a3f9k2', floor: 'B1-F1' },
      { kind: 'ar_drift', day: today, sticker: 'a3f9k2', value: 1.5 },
      { kind: 'ar_drift', day: today, sticker: 'a3f9k2', value: 2.5 },
    ]);
    expect(r).toEqual({ status: 'ok', saved: 9, skipped: 0 });
    const cols = await db.as<{ column_name: string }>(null, `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'events' order by ordinal_position`);
    expect(cols.map((c) => c.column_name)).toEqual(['id', 'campus_id', 'day', 'kind', 'sticker', 'floor_id', 'room_id', 'term', 'value']); // no time, user, device or address
    expect(await db.refused('anon', `insert into public.events (campus_id, day, kind) values ('city-college', current_date, 'scan')`)).toMatch(/permission denied/);
    expect(await db.refused('anon', `select * from public.events`)).toMatch(/permission denied/);
    expect(await db.refused('anon', `select * from public.event_summary('city-college', current_date - 1, current_date)`)).toMatch(/permission denied/);
  });

  it('skips anything personal, malformed, old or extra', async () => {
    const r = await log([
      { kind: 'search_fail', day: today, term: 'asha@gmail.com' },
      { kind: 'search_fail', day: today, term: 'call 98450 12345' },
      { kind: 'search_fail', day: today, term: '1AB21CS001' },
      { kind: 'search_fail', day: today, term: 'x' },
      { kind: 'scan', day: '2020-01-01', sticker: 'a3f9k2' }, // too old
      { kind: 'scan', day: today, sticker: 'NOT VALID!' },
      { kind: 'scan', day: `${today}T10:42:00Z`, sticker: 'a3f9k2' }, // a time of day
      { kind: 'scan', day: today, sticker: 'a3f9k2', device: 'pixel-7' }, // an extra field
      { kind: 'ar_drift', day: today, sticker: 'a3f9k2' }, // no value
      { kind: 'sneeze', day: today },
      { kind: 'search', day: today, room: 'B1-F1-R001', term: 'kept nowhere' }, // a term on a found search is dropped
    ]);
    expect(r).toMatchObject({ status: 'ok', saved: 1, skipped: 10 });
    const terms = await db.as<{ term: string | null }>(null, `select term from public.events where kind <> 'search_fail' and term is not null`);
    expect(terms).toEqual([]);
    expect((await log(Array.from({ length: 51 }, () => ({ kind: 'scan', day: today, sticker: 'a3f9k2' })))).status).toBe('invalid'); // batches of 50 at most
    expect((await log([{ kind: 'scan', day: today, sticker: 'a3f9k2' }], undefined, 'no-such-college')).status).toBe('off');
  });

  it('members of the campus read daily counts; other colleges and visitors don’t', async () => {
    const rows = await summary(VIEWER);
    const find = (kind: string, extra: Record<string, unknown> = {}) => rows.find((x) => x.kind === kind && Object.entries(extra).every(([k, v]) => (x as Record<string, unknown>)[k] === v));
    expect(find('scan', { sticker: 'a3f9k2' })).toMatchObject({ day: today, n: 2, floor_id: 'B1-F1' });
    expect(find('search_fail')).toMatchObject({ term: 'xerox shop', n: 1 });
    expect(find('ar_drift')).toMatchObject({ n: 2, value_sum: 4 });
    expect(find('route_start')!.n).toBe(1);
    expect(find('arrive')!.n).toBe(1);
    expect(await summary(OWNER)).toEqual(rows);
    expect(await db.refused(STRANGER, `select * from public.event_summary('city-college', current_date - 1, current_date)`)).toMatch(/not on this campus/);
    expect(await summary(STRANGER, 'other-college')).toEqual([]);
    expect(await db.refused(EDITOR, `select * from public.events`)).toMatch(/permission denied/); // single rows: no one
    expect(await db.refused(VIEWER, `select * from public.event_summary('city-college', current_date - 500, current_date)`)).toMatch(/400 days/);
  });

  it('one address is held back after 600 batches an hour', async () => {
    await db.admin(`insert into public.lookup_limits (key, fails, window_start) values ('events:' || encode(extensions.digest('192.0.2.200', 'sha256'), 'hex'), 599, now())`);
    expect((await log([{ kind: 'scan', day: today, sticker: 'b7m4p9' }], '192.0.2.200')).status).toBe('ok'); // the 600th
    const r = await log([{ kind: 'scan', day: today, sticker: 'b7m4p9' }], '192.0.2.200');
    expect(r.status).toBe('locked');
    expect(r.retryAfter).toBeGreaterThan(3000);
    expect((await log([{ kind: 'scan', day: today, sticker: 'b7m4p9' }], '192.0.2.201')).status).toBe('ok'); // others go on
  });

  it('the owner can turn analytics off; then nothing is kept', async () => {
    expect(await db.as(VIEWER, `update public.campuses set analytics_enabled = false where id = 'city-college' returning id`)).toEqual([]);
    expect(await db.as(OWNER, `update public.campuses set analytics_enabled = false where id = 'city-college' returning id`)).toEqual([{ id: 'city-college' }]);
    expect((await log([{ kind: 'scan', day: today, sticker: 'a3f9k2' }])).status).toBe('off');
    await db.as(OWNER, `update public.campuses set analytics_enabled = true where id = 'city-college'`);
  });
});

describe('report statuses', () => {
  it('editors move a report through new → seen → done with a note; who and when is filled in by the database', async () => {
    await db.as('anon', `select public.submit_report('city-college', 'B1-F1', 'B1-F1-R001', 'The library moved upstairs')`);
    const [{ id }] = await db.as<{ id: number }>(EDITOR, `select id from public.reports where campus_id = 'city-college'`);
    expect(await db.as(VIEWER, `update public.reports set status = 'seen' where id = $1 returning id`, [id])).toEqual([]);
    const seen = await db.as<{ status: string; note: string; updated_by: string; fresh: boolean }>(EDITOR, `update public.reports set status = 'seen', note = 'Checking with the librarian' where id = $1 returning status, note, updated_by, updated_at > now() - interval '1 minute' as fresh`, [id]);
    expect(seen).toEqual([{ status: 'seen', note: 'Checking with the librarian', updated_by: EDITOR, fresh: true }]);
    expect(await db.as(EDITOR, `update public.reports set status = 'done' where id = $1 returning status`, [id])).toEqual([{ status: 'done' }]);
    expect(await db.refused(EDITOR, `update public.reports set status = 'lost' where id = $1`, [id])).toMatch(/check constraint/);
    expect(await db.refused(EDITOR, `update public.reports set updated_by = null where id = $1`, [id])).toMatch(/permission denied/);
    expect(await db.refused(EDITOR, `update public.reports set note = repeat('x', 501) where id = $1`, [id])).toMatch(/check constraint/);
    expect(await db.as(STRANGER, `update public.reports set status = 'ignored' returning id`)).toEqual([]);
  });
});
