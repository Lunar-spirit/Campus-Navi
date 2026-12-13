// testDb.ts — only for tests: runs supabase/migrations/*.sql in a real Postgres (PGlite, in memory) with
// a small stand-in for what a fresh Supabase project already has (auth and storage schemas, the anon /
// authenticated roles), and runs SQL as any kind of caller, exactly as the public API would.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const MIGRATIONS = join(__dirname, '../../../../supabase/migrations');

const SUPABASE_STUB = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema extensions; create schema auth; create schema storage;
grant usage on schema public, extensions, storage to anon, authenticated;
grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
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

export const migrationFiles = (): string[] => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();

export interface TestDb {
  /** Runs SQL as a visitor ('anon'), a signed-in user (their id), or the database owner (null). */
  as<T = Record<string, unknown>>(who: string | null, sql: string, params?: unknown[], ip?: string): Promise<T[]>;
  /** The error message of a statement that must fail (throws when it goes through). */
  refused(who: string, sql: string, params?: unknown[]): Promise<string>;
  /** Several statements as the database owner (the SQL editor). */
  admin(sql: string): Promise<void>;
  migrate(file: string): Promise<void>;
}

/** users: id → email (confirmed). upTo: stop before this migration file (to test an upgrade). */
export async function openTestDb(users: Record<string, string>, upTo?: string): Promise<TestDb> {
  const db = new PGlite({ extensions: { pgcrypto } });
  const migrate = async (file: string) => void (await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8')));
  await db.exec(SUPABASE_STUB);
  for (const f of migrationFiles()) {
    if (f === upTo) break;
    await migrate(f);
  }
  for (const [id, email] of Object.entries(users)) await db.query(`insert into auth.users values ($1, $2, now())`, [id, email]);

  const as: TestDb['as'] = async <T>(who: string | null, sql: string, params: unknown[] = [], ip = '203.0.113.7') => {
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
      await db.exec('reset role').catch(() => {}); // inside a failed transaction: its rollback resets the role
    }
  };
  return {
    as,
    migrate,
    admin: async (sql) => void (await db.exec(sql)),
    async refused(who, sql, params = []) {
      try {
        await as(who, sql, params);
      } catch (e) {
        return (e as Error).message;
      }
      throw new Error(`expected refusal: ${sql}`);
    },
  };
}
