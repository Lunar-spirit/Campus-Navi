// A stand-in Supabase for the browser checks: the project's real SQL (supabase/migrations) in a real
// Postgres in memory (PGlite), behind the same web addresses the apps call. So a check exercises the
// real rules: roles, floor locks, reviews, sticker ids. Sign-in accepts any password for a known user.
//   const sb = await openStandIn({ 'owner@college.edu': …id }); await context.route(`${SB}/**`, sb.handle)
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const core = createRequire(resolve('packages/core/package.json'));
const { PGlite } = await import(pathToFileURL(core.resolve('@electric-sql/pglite')).href);
const { pgcrypto } = await import(pathToFileURL(core.resolve('@electric-sql/pglite/contrib/pgcrypto')).href);

export const SB = 'https://stand-in.supabase.test';
export const KEY = 'stand-in-key';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const ident = (s) => {
  if (!/^[a-z_]+$/.test(s)) throw new Error(`bad name ${s}`);
  return `"${s}"`;
};

/** users: email → id (confirmed accounts). */
export async function openStandIn(users) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(readFileSync('packages/core/src/db/supabase-stub.sql', 'utf8'));
  for (const f of readdirSync('supabase/migrations').filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(join('supabase/migrations', f), 'utf8'));
  const addUser = (email, id) => db.query('insert into auth.users values ($1, $2, now())', [id, email]);
  for (const [email, id] of Object.entries(users)) await addUser(email, id);

  const log = []; // storage writes and calls that change something, in order
  const mails = []; // sign-in links "sent"
  const bucket = new Map(); // "published/<campus>/<file>" → { body: Buffer, type, cacheControl }
  const state = { offline: false };

  // One at a time: the role is a setting of the (single) connection.
  let queue = Promise.resolve();
  const turn = (work) => {
    const r = queue.then(work);
    queue = r.catch(() => {});
    return r;
  };
  const as = (who, sql, params = []) =>
    turn(async () => {
      await db.exec('reset role');
      await db.query(`select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.7"}', false), set_config('request.jwt.claims', $1, false)`, [JSON.stringify(who ? { sub: who, role: 'authenticated' } : { role: 'anon' })]);
      await db.exec(`set role ${who ? 'authenticated' : 'anon'}`);
      try {
        return (await db.query(sql, params)).rows;
      } finally {
        await db.exec('reset role').catch(() => {});
      }
    });
  /** SQL as the database owner. */
  const admin = (sql, params = []) => turn(async () => (await db.exec('reset role'), (await db.query(sql, params)).rows));
  const userOf = async (email) => (await admin('select id, email from auth.users where lower(email) = lower($1)', [email]))[0];
  const asUser = (u) => ({ id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', email_confirmed_at: '2026-01-01T00:00:00Z' });
  const sessionOf = (u) => {
    const now = Math.floor(Date.now() / 1000);
    return { access_token: `user-${u.id}`, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: `user-${u.id}`, user: asUser(u) };
  };

  async function rest(who, method, table, q, body) {
    const where = [];
    const params = [];
    for (const [k, v] of q) {
      if (['select', 'order', 'limit', 'on_conflict', 'columns'].includes(k)) continue;
      params.push(v.replace(/^eq\./, ''));
      where.push(`t.${ident(k)}::text = $${params.length}`);
    }
    const on = where.length ? ` where ${where.join(' and ')}` : '';
    if (table === 'campus_members' && method === 'GET')
      return as(who, `select t.role, (select to_jsonb(c) from public.campuses c where c.id = t.campus_id) as campuses from public.campus_members t${on}`, params);
    const cols = q.get('select')?.split(',').map((c) => `t.${ident(c.trim())}`).join(', ') || '*';
    if (method === 'GET') {
      const order = q.get('order') && ` order by t.${ident(q.get('order').split('.')[0])} ${q.get('order').endsWith('.desc') ? 'desc' : 'asc'}`;
      return as(who, `select ${cols} from public.${ident(table)} t${on}${order || ''}${q.get('limit') ? ` limit ${Number(q.get('limit'))}` : ''}`, params);
    }
    const names = Object.keys(body);
    const values = names.map((n) => body[n]);
    if (method === 'PATCH') {
      const set = names.map((n, i) => `${ident(n)} = $${params.length + i + 1}`).join(', ');
      return as(who, `update public.${ident(table)} t set ${set}${on}${q.get('select') ? ` returning ${cols}` : ''}`, [...params, ...values]);
    }
    const keys = { timetables: 'campus_id' }[table];
    return as(who, `insert into public.${ident(table)} (${names.map(ident).join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')}) on conflict (${keys}) do update set ${names.map((n) => `${ident(n)} = excluded.${ident(n)}`).join(', ')}`, values);
  }

  async function rpc(who, name, body) {
    const [fn] = await admin(`select proretset as many, prorettype::regtype::text as type from pg_proc where pronamespace = 'public'::regnamespace and proname = $1`, [name]);
    if (!fn) throw Object.assign(new Error(`Could not find the function public.${name}`), { code: 'PGRST202' });
    const names = Object.keys(body);
    const call = `public.${ident(name)}(${names.map((n, i) => `${ident(n)} => $${i + 1}`).join(', ')})`;
    const rows = await as(who, fn.many ? `select * from ${call}` : `select ${call} as value`, names.map((n) => body[n]));
    return fn.many ? rows : fn.type === 'void' ? undefined : rows[0].value;
  }

  /** The file inside a multipart upload (supabase-js sends Blobs that way). */
  function uploaded(req) {
    const raw = (req.postDataBuffer() ?? Buffer.alloc(0)).toString('latin1');
    const type = req.headers()['content-type'] ?? '';
    const boundary = /boundary=(.+)$/.exec(type)?.[1];
    if (!boundary) return { body: Buffer.from(raw, 'latin1'), type, cacheControl: '3600' };
    const out = { body: Buffer.alloc(0), type: 'application/octet-stream', cacheControl: '3600' };
    for (const part of raw.split(`--${boundary}`)) {
      const at = part.indexOf('\r\n\r\n');
      if (at < 0) continue;
      const head = part.slice(0, at);
      const content = part.slice(at + 4).replace(/\r\n$/, '');
      if (/name="cacheControl"/.test(head)) out.cacheControl = content;
      else if (/name=""/.test(head)) Object.assign(out, { body: Buffer.from(content, 'latin1'), type: /content-type: (.+)/i.exec(head)?.[1].trim() ?? out.type });
    }
    return out;
  }

  async function storage(who, req, path) {
    const open = path.startsWith('public/');
    const file = decodeURIComponent(open ? path.slice(7) : path);
    const [, box, name] = /^([^/]+)\/(.+)$/.exec(file) ?? [];
    if (req.method() === 'GET') {
      const may = open ? box === 'published' : (await as(who, 'select 1 from storage.objects where bucket_id = $1 and name = $2', [box, name])).length > 0;
      const stored = may && bucket.get(file);
      if (!stored) return { status: 400, json: { statusCode: '404', error: 'not_found', message: 'Object not found' } };
      return { status: 200, headers: { ...CORS, 'content-type': stored.type, 'cache-control': `max-age=${stored.cacheControl}` }, body: stored.body };
    }
    const exists = bucket.has(file);
    if (exists && req.headers()['x-upsert'] !== 'true') return { status: 400, json: { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' } };
    const ok = exists
      ? (await as(who, 'update storage.objects set name = name where bucket_id = $1 and name = $2 returning 1', [box, name])).length
      : await as(who, 'insert into storage.objects (bucket_id, name) values ($1, $2)', [box, name]).then(() => 1);
    if (!ok) throw Object.assign(new Error('new row violates row-level security policy'), { code: '42501' });
    log.push(`upload ${file}`);
    bucket.set(file, uploaded(req));
    return { status: 200, json: { Key: file } };
  }

  async function answer(req) {
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const token = /^Bearer user-(.+)$/.exec(req.headers().authorization ?? '')?.[1] ?? null;
    const body = () => JSON.parse(req.postData() || '{}');
    if (path === '/auth/v1/token') {
      const b = body();
      const u = b.refresh_token ? (await admin('select id, email from auth.users where id = $1', [b.refresh_token.slice(5)]))[0] : await userOf(b.email);
      return u ? { status: 200, json: sessionOf(u) } : { status: 400, json: { code: 'invalid_credentials', message: 'Invalid login credentials' } };
    }
    if (path === '/auth/v1/signup') {
      const { email } = body();
      if (!(await userOf(email))) await addUser(email, crypto.randomUUID()); // the link in the mail was "opened" right away
      mails.push(email);
      return { status: 200, json: asUser(await userOf(email)) };
    }
    if (path === '/auth/v1/otp') return (mails.push(body().email), { status: 200, json: {} });
    if (path === '/auth/v1/user') return { status: 200, json: asUser((await admin('select id, email from auth.users where id = $1', [token]))[0]) };
    if (path === '/auth/v1/logout') return { status: 204 };
    if (path.startsWith('/rest/v1/rpc/')) {
      const name = path.split('/').pop();
      const value = await rpc(token, name, body());
      if (!/^(team_status|lock_floor|list_|my_|is_|platform_campuses|exam_seat_count)/.test(name)) log.push(name);
      return value === undefined ? { status: 204 } : { status: 200, json: value };
    }
    if (path.startsWith('/rest/v1/')) return { status: 200, json: await rest(token, method, path.split('/').pop(), url.searchParams, method === 'GET' ? null : body()) };
    if (path.startsWith('/storage/v1/object/')) return storage(token, req, path.slice('/storage/v1/object/'.length));
    return { status: 404, json: { message: `stand-in has no ${method} ${path}` } };
  }

  async function handle(route) {
    const req = route.request();
    if (state.offline) return route.abort();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    try {
      const r = await answer(req);
      await route.fulfill(r.json === undefined ? { status: r.status, headers: r.headers ?? CORS, body: r.body ?? '' } : { status: r.status, contentType: 'application/json', headers: CORS, body: JSON.stringify(r.json) });
    } catch (e) {
      log.push(`refused: ${e.message}`);
      await route.fulfill({ status: e.code === '42501' ? 403 : 400, contentType: 'application/json', headers: CORS, body: JSON.stringify({ code: e.code ?? 'XX000', message: e.message, details: e.detail ?? null, hint: e.hint ?? null }) }).catch(() => {});
    }
  }
  return { handle, admin, as, log, mails, bucket, state, addUser, userOf };
}
