// testDb.ts — only for tests: runs supabase/migrations/*.sql in a real Postgres (PGlite, in memory) with
// a small stand-in for what a fresh Supabase project already has (auth and storage schemas, the anon /
// authenticated roles), and runs SQL as any kind of caller, exactly as the public API would.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const MIGRATIONS = join(__dirname, '../../../../supabase/migrations');

const SUPABASE_STUB = readFileSync(join(__dirname, 'supabase-stub.sql'), 'utf8');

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
