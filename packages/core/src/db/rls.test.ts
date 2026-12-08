// rls.test.ts — runs supabase/migrations/*.sql in a real Postgres (PGlite, in memory) with a small
// stand-in for Supabase's auth and storage schemas and its anon / authenticated roles, then checks
// what each kind of caller can and can't do. This is the proof that the public key reads no private
// table and that exam lookup locks after 5 wrong tries.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = join(__dirname, '../../../../supabase/migrations');

// What a fresh Supabase project already has (only the parts the migration uses).
const SUPABASE_STUB = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema extensions; create schema auth; create schema storage;
grant usage on schema public, extensions, storage to anon, authenticated;
grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub', '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id bigserial primary key, bucket_id text references storage.buckets, name text, owner uuid);
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated; grant usage on sequence storage.objects_id_seq to anon, authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
-- New Supabase projects do NOT grant new tables to anon / authenticated any more: the migrations must
-- grant what the Studio needs (20261208000000_table_grants.sql), RLS then picks the rows.
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

const OWNER = '00000000-0000-0000-0000-000000000001';
const EDITOR = '00000000-0000-0000-0000-000000000002';
const VIEWER = '00000000-0000-0000-0000-000000000003';
const STRANGER = '00000000-0000-0000-0000-000000000004';
const PUBLISHER = '00000000-0000-0000-0000-000000000005';
const PRIVATE_TABLES = ['campuses', 'campus_members', 'drafts', 'map_versions', 'timetables', 'exam_seats', 'lookup_limits', 'reports'];

let db: PGlite;

/** Runs SQL as a visitor (anon), a signed-in user, or the database owner (null). */
async function as<T = Record<string, unknown>>(who: string | 'anon' | null, sql: string, params: unknown[] = [], ip = '203.0.113.7'): Promise<T[]> {
  await db.exec('reset role');
  await db.query(`select set_config('request.headers', $1, false)`, [JSON.stringify({ 'cf-connecting-ip': ip })]);
  if (who === null) {
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  } else if (who === 'anon') {
    await db.query(`select set_config('request.jwt.claims', '{"role":"anon"}', false)`);
    await db.exec('set role anon');
  } else {
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: who, role: 'authenticated' })]);
    await db.exec('set role authenticated');
  }
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

async function refused(who: string, sql: string, params: unknown[] = []): Promise<string> {
  try {
    await as(who, sql, params);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error(`expected refusal: ${sql}`);
}

const lookup = async (usn: string, pin: string, ip?: string) =>
  (await as<{ r: Record<string, unknown> }>('anon', 'select public.exam_lookup($1, $2, $3) as r', ['city-college', usn, pin], ip))[0].r;

beforeAll(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB);
  for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  await db.exec(`insert into auth.users values
    ('${OWNER}', 'owner@college.edu'), ('${EDITOR}', 'editor@college.edu'), ('${VIEWER}', 'viewer@college.edu'),
    ('${STRANGER}', 'stranger@other.edu'), ('${PUBLISHER}', 'pub@college.edu')`);
  await as(OWNER, `select public.create_campus('city-college', 'City College')`);
  await as(STRANGER, `select public.create_campus('other-college', 'Other College')`);
  await as(OWNER, `select public.set_member('city-college', 'EDITOR@college.edu', 'editor')`);
  await as(OWNER, `select public.set_member('city-college', 'viewer@college.edu', 'viewer')`);
  await as(OWNER, `select public.set_member('city-college', 'pub@college.edu', 'publisher')`);
  await as(EDITOR, `select public.save_draft('city-college', '{"floor":{}}'::jsonb, 0)`);
  await as(EDITOR, `insert into public.timetables (campus_id, data) values ('city-college', '{"sections":[]}')`);
  await as(OWNER, `update public.campuses set exam_lookup_enabled = true where id = 'city-college'`);
  await as(PUBLISHER, `select public.import_exam_seats('city-college', $1::jsonb, true)`, [
    JSON.stringify([
      { usn: '1ab21cs001', pin: '482913', hall: 'Hall 2', seat: 'B14', exam: 'Maths' },
      { usn: '1AB21CS002', pin: '771204', hall: 'Hall 3', seat: 'A02' },
    ]),
  ]);
  await as('anon', `select public.submit_report('city-college', 'B1-F1', 'B1-F1-R001', 'Room 101 is now the staff room')`);
  await as(PUBLISHER, `select public.record_publish('city-college', 1, '{"campusId":"city-college","mapVersion":1}'::jsonb, 'first')`);
}, 60_000);

describe('the public (anon) key', () => {
  it.each(PRIVATE_TABLES)('reads nothing from %s', async (table) => {
    const owner = await as(null, `select count(*)::int as n from public.${table}`);
    expect((owner[0] as { n: number }).n).toBeGreaterThan(0); // there is data to hide...
    const msg = await refused('anon', `select * from public.${table}`); // ...and the visitor gets none of it
    expect(msg).toMatch(/permission denied/);
  });

  it('writes nothing', async () => {
    expect(await refused('anon', `insert into public.reports (campus_id, message) values ('city-college', 'spam spam')`)).toMatch(/permission denied/);
    expect(await refused('anon', `update public.campuses set exam_lookup_enabled = false`)).toMatch(/permission denied/);
    expect(await refused('anon', `delete from public.exam_seats`)).toMatch(/permission denied/);
  });

  it('may call only exam_lookup and submit_report', async () => {
    for (const call of [
      `select public.create_campus('x-college', 'X')`,
      `select public.import_exam_seats('city-college', '[]'::jsonb, true)`,
      `select public.set_live_version('city-college', 1)`,
      `select public.exam_seat_count('city-college')`,
      `select public.has_role('city-college', 'viewer')`,
      `select public.note_failure('exam:usn:city-college:x', 5, interval '1 minute')`,
    ])
      expect(await refused('anon', call)).toMatch(/permission denied/);
  });

  it('sees no stored files', async () => {
    await as(EDITOR, `insert into storage.objects (bucket_id, name) values ('blueprints', 'city-college/B1-F1.png')`);
    expect(await as('anon', `select * from storage.objects`)).toEqual([]);
    expect(await refused('anon', `insert into storage.objects (bucket_id, name) values ('published', 'city-college/campus.json')`)).toMatch(/row-level security/);
  });
});

// A new Supabase project grants no table rights by default: each of these needs a GRANT as well as a
// policy (missing grants showed up as "permission denied for table campus_members" in the Studio).
describe('every query the Studio makes works for a signed-in member (table grants)', () => {
  it('my campuses: membership joined with the campus (Online tab)', async () => {
    const rows = await as<{ role: string; id: string }>(OWNER, `select m.role, c.id from public.campus_members m join public.campuses c on c.id = m.campus_id where m.user_id = $1`, [OWNER]);
    expect(rows).toEqual([{ role: 'owner', id: 'city-college' }]);
  });

  it('owners switch student features, but cannot rewrite other campus fields directly', async () => {
    expect(await as(OWNER, `update public.campuses set reports_enabled = true where id = 'city-college' returning id`)).toEqual([{ id: 'city-college' }]);
    expect(await refused(OWNER, `update public.campuses set live_version = 99 where id = 'city-college'`)).toMatch(/permission denied/);
    expect(await refused(OWNER, `update public.campuses set name = 'X' where id = 'city-college'`)).toMatch(/permission denied/);
  });

  it('draft, versions, timetable and reports read and write as the Studio does', async () => {
    expect(await as(EDITOR, `select doc, version, updated_at from public.drafts where campus_id = 'city-college'`)).toHaveLength(1);
    expect((await as(OWNER, `select version, note, published_at, manifest from public.map_versions where campus_id = 'city-college' order by version desc`)).length).toBeGreaterThan(0);
    await as(EDITOR, `insert into public.timetables (campus_id, data, updated_at) values ('city-college', '{"sections":[]}', now())
      on conflict (campus_id) do update set data = excluded.data, updated_at = excluded.updated_at`); // supabase-js upsert
    expect(await as(EDITOR, `select data from public.timetables where campus_id = 'city-college'`)).toHaveLength(1);
    expect(await as(EDITOR, `select id, floor_id, room_id, message, status, created_at from public.reports where campus_id = 'city-college'`)).not.toHaveLength(0);
    expect(await as(EDITOR, `update public.reports set status = 'done' where campus_id = 'city-college' returning id`)).not.toHaveLength(0);
    expect(await refused(EDITOR, `update public.reports set message = 'changed' where campus_id = 'city-college'`)).toMatch(/permission denied/);
    expect(await as(EDITOR, `update public.reports set status = 'new' where campus_id = 'city-college' returning id`)).not.toHaveLength(0);
  });

  it('publishers and owners publish into their campus folder; nobody reads exam seats', async () => {
    await as(OWNER, `insert into storage.objects (bucket_id, name) values ('published', 'city-college/owner-check.json')`);
    await as(PUBLISHER, `insert into storage.objects (bucket_id, name) values ('published', 'city-college/pub-check.json')`);
    expect(await refused(EDITOR, `insert into storage.objects (bucket_id, name) values ('published', 'city-college/x.json')`)).toMatch(/row-level security/);
    expect(await refused(OWNER, `insert into storage.objects (bucket_id, name) values ('published', 'other-college/x.json')`)).toMatch(/row-level security/);
    expect(await refused(OWNER, `select * from public.exam_seats`)).toMatch(/permission denied/);
    expect(await refused(OWNER, `select * from public.lookup_limits`)).toMatch(/permission denied/);
  });

  it('RLS is on for every table', async () => {
    const rows = await as<{ relname: string; relrowsecurity: boolean }>(null, `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`);
    expect(rows.map((r) => r.relname).sort()).toEqual([...PRIVATE_TABLES].sort());
    expect(rows.every((r) => r.relrowsecurity)).toBe(true);
  });
});

describe('campus members', () => {
  it('see only their own campus', async () => {
    expect((await as(VIEWER, `select id from public.campuses`)).map((r) => r.id)).toEqual(['city-college']);
    expect((await as(STRANGER, `select id from public.campuses`)).map((r) => r.id)).toEqual(['other-college']);
    expect(await as(STRANGER, `select * from public.drafts`)).toEqual([]);
    expect(await as(STRANGER, `select * from public.reports`)).toEqual([]);
    expect(await as(STRANGER, `select * from storage.objects where bucket_id = 'blueprints'`)).toEqual([]);
    expect(await refused(STRANGER, `select public.save_draft('city-college', '{}'::jsonb, 1)`)).toMatch(/can't edit/);
  });

  it('viewers read but cannot save; only owners see the team', async () => {
    expect(await as(VIEWER, `select version from public.drafts`)).toHaveLength(1);
    expect(await refused(VIEWER, `select public.save_draft('city-college', '{}'::jsonb, 1)`)).toMatch(/can't edit/);
    expect(await as(VIEWER, `select user_id from public.campus_members`)).toEqual([{ user_id: VIEWER }]);
    expect(await as(OWNER, `select * from public.list_members('city-college')`)).toHaveLength(4);
    expect(await refused(EDITOR, `select * from public.list_members('city-college')`)).toMatch(/Only the owner/);
    expect(await refused(EDITOR, `select public.set_member('city-college', 'stranger@other.edu', 'owner')`)).toMatch(/Only the owner/);
    expect(await as(EDITOR, `update public.campuses set exam_lookup_enabled = false where id = 'city-college' returning id`)).toEqual([]); // owners only
  });

  it('a draft saved from an old version is refused (conflict), the current one goes through', async () => {
    const [{ v }] = await as<{ v: number }>(OWNER, `select version as v from public.drafts where campus_id = 'city-college'`);
    expect((await as<{ n: number }>(EDITOR, `select public.save_draft('city-college', '{"a":1}'::jsonb, $1) as n`, [v]))[0].n).toBe(v + 1);
    const msg = await refused(OWNER, `select public.save_draft('city-college', '{"a":2}'::jsonb, $1)`, [v]);
    expect(msg).toBe('draft_conflict');
    expect((await as(OWNER, `select doc from public.drafts`))[0].doc).toEqual({ a: 1 });
    expect(await refused(OWNER, `select public.save_draft('city-college', '{}'::jsonb, 0)`)).toBe('draft_conflict'); // a second "first save"
  });

  it('only publishers publish, versions go up by one, rollback returns the old manifest', async () => {
    expect(await refused(EDITOR, `select public.record_publish('city-college', 2, '{"campusId":"city-college","mapVersion":2}'::jsonb, '')`)).toMatch(/Only publishers/);
    expect(await refused(PUBLISHER, `select public.record_publish('city-college', 1, '{"campusId":"city-college","mapVersion":1}'::jsonb, '')`)).toBe('version_taken');
    expect(await refused(PUBLISHER, `select public.record_publish('city-college', 2, '{"campusId":"other-college","mapVersion":2}'::jsonb, '')`)).toMatch(/doesn't match/);
    await as(PUBLISHER, `select public.record_publish('city-college', 2, '{"campusId":"city-college","mapVersion":2}'::jsonb, 'second')`);
    expect((await as(VIEWER, `select live_version from public.campuses`))[0].live_version).toBe(2);
    const [{ m }] = await as<{ m: unknown }>(PUBLISHER, `select public.set_live_version('city-college', 1) as m`);
    expect(m).toEqual({ campusId: 'city-college', mapVersion: 1 });
    expect((await as(VIEWER, `select live_version from public.campuses`))[0].live_version).toBe(1);
    expect(await as(VIEWER, `select version from public.map_versions order by version`)).toEqual([{ version: 1 }, { version: 2 }]);
    expect(await refused(STRANGER, `select public.set_live_version('city-college', 2)`)).toMatch(/Only publishers/);
  });

  it('storage: publishers write published files, editors write plans, each only for their campus', async () => {
    await as(PUBLISHER, `insert into storage.objects (bucket_id, name) values ('published', 'city-college/B1-F1.v2.json')`);
    expect(await refused(EDITOR, `insert into storage.objects (bucket_id, name) values ('published', 'city-college/campus.json')`)).toMatch(/row-level security/);
    expect(await refused(STRANGER, `insert into storage.objects (bucket_id, name) values ('blueprints', 'city-college/B1-F2.png')`)).toMatch(/row-level security/);
    expect(await refused(VIEWER, `insert into storage.objects (bucket_id, name) values ('blueprints', 'city-college/B1-F2.png')`)).toMatch(/row-level security/);
    expect(await as(VIEWER, `select name from storage.objects where bucket_id = 'blueprints'`)).toEqual([{ name: 'city-college/B1-F1.png' }]);
    expect(await as(PUBLISHER, `delete from storage.objects where bucket_id = 'published' returning id`)).toEqual([]); // published files are never deleted
  });

  it('nobody reads exam seats directly, not even the owner; publishers only count them', async () => {
    expect(await refused(OWNER, `select * from public.exam_seats`)).toMatch(/permission denied/);
    expect(await refused(PUBLISHER, `select * from public.lookup_limits`)).toMatch(/permission denied/);
    expect((await as<{ n: number }>(PUBLISHER, `select public.exam_seat_count('city-college') as n`))[0].n).toBe(2);
    expect(await refused(EDITOR, `select public.import_exam_seats('city-college', '[]'::jsonb, true)`)).toMatch(/Only publishers/);
    const [{ pin_hash }] = await as<{ pin_hash: string }>(null, `select pin_hash from public.exam_seats where usn = '1AB21CS001'`);
    expect(pin_hash).not.toContain('482913'); // stored hashed
  });

  it('reports: visitors send them, members read them, editors close them', async () => {
    const rows = await as(VIEWER, `select room_id, message, status from public.reports`);
    expect(rows).toEqual([{ room_id: 'B1-F1-R001', message: 'Room 101 is now the staff room', status: 'new' }]);
    expect(await as(VIEWER, `update public.reports set status = 'done' returning id`)).toEqual([]);
    expect(await as(EDITOR, `update public.reports set status = 'done' returning status`)).toEqual([{ status: 'done' }]);
  });
});

describe('exam lookup', () => {
  it('returns only that student’s hall and seat', async () => {
    expect(await lookup('1ab21 cs001', '482913', '198.51.100.1')).toEqual({ status: 'ok', hall: 'Hall 2', seat: 'B14', exam: 'Maths' });
    expect(await lookup('1AB21CS002', '482913', '198.51.100.1')).toEqual({ status: 'wrong', triesLeft: 4 });
  });

  it('locks a USN after 5 wrong tries, even for the right PIN', async () => {
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await lookup('1AB21CS001', `00000${i}`, `198.51.100.${10 + i}`)); // even from different addresses
    expect(answers.map((a) => a.status)).toEqual(['wrong', 'wrong', 'wrong', 'wrong', 'locked']);
    expect(answers.slice(0, 4).map((a) => a.triesLeft)).toEqual([4, 3, 2, 1]);
    const sixth = await lookup('1AB21CS001', '482913', '198.51.100.99');
    expect(sixth.status).toBe('locked');
    expect(sixth.retryAfter).toBeGreaterThan(800);
    expect(sixth).not.toHaveProperty('hall');
    // ...until the lock runs out
    await as(null, `update public.lookup_limits set locked_until = now() - interval '1 second' where key like 'exam:usn:%'`);
    expect((await lookup('1AB21CS001', '482913', '198.51.100.99')).status).toBe('ok');
  });

  it('unknown USNs count as wrong tries, and one address is locked after 60', async () => {
    const ip = '192.0.2.50';
    const statuses = [];
    for (let i = 0; i < 60; i++) statuses.push((await lookup(`9XX99XX${String(i).padStart(3, '0')}`, '1111', ip)).status);
    expect(statuses.slice(0, 59).every((s) => s === 'wrong')).toBe(true);
    expect(statuses[59]).toBe('locked');
    expect((await lookup('1AB21CS002', '771204', ip)).status).toBe('locked');
    expect((await lookup('1AB21CS002', '771204', '192.0.2.51')).status).toBe('ok'); // other phones are fine
    const keys = await as<{ key: string }>(null, `select key from public.lookup_limits`);
    expect(keys.some((k) => k.key.includes('192.0.2'))).toBe(false); // addresses are stored only as hashes
  });

  it('is off unless the campus turned it on', async () => {
    await as(OWNER, `update public.campuses set exam_lookup_enabled = false where id = 'city-college'`);
    expect(await lookup('1AB21CS002', '771204', '192.0.2.60')).toEqual({ status: 'off' });
    await as(OWNER, `update public.campuses set exam_lookup_enabled = true where id = 'city-college'`);
  });

  it('reports are rate limited too', async () => {
    const out = [];
    for (let i = 0; i < 11; i++)
      out.push((await as<{ r: { status: string } }>('anon', `select public.submit_report('city-college', null, null, $1) as r`, [`report number ${i}`], '192.0.2.77'))[0].r.status);
    expect(out.slice(0, 10).every((s) => s === 'ok')).toBe(true);
    expect(out[10]).toBe('locked');
    expect((await as<{ r: { status: string } }>('anon', `select public.submit_report('city-college', null, null, 'x') as r`, [], '192.0.2.78'))[0].r.status).toBe('invalid');
  });
});
