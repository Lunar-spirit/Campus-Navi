// Live check of YOUR Supabase project with the public (anon) key, exactly as a stranger with the
// key from the app would use it: every private table refused, no storage listing, and exam lookup
// locking after 5 wrong tries. Reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY / VITE_CAMPUS_ID from
// apps/viewer/.env.local (or the environment). Never prints the key.
//   npm run check:supabase
import { existsSync, readFileSync } from 'node:fs';

const env = { ...process.env };
for (const f of ['apps/viewer/.env.local', 'apps/viewer/.env.local.txt']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(VITE_[A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  break;
}
const URL_ = env.VITE_SUPABASE_URL?.replace(/\/+$/, '');
const KEY = env.VITE_SUPABASE_ANON_KEY;
const CAMPUS = env.VITE_CAMPUS_ID;
if (!URL_ || !KEY) {
  console.log('Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in apps/viewer/.env.local first.');
  process.exit(1);
}
const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: ok === true ? true : ok === null ? null : false, detail });

// 1. Private tables: the anon key must get an error (no grants) or, at worst, nothing.
let migrated = true;
for (const t of ['campuses', 'campus_members', 'drafts', 'map_versions', 'timetables', 'exam_seats', 'lookup_limits', 'reports']) {
  const res = await fetch(`${URL_}/rest/v1/${t}?select=*&limit=5`, { headers });
  const body = await res.text();
  if (res.status === 404 || /does not exist|schema cache/i.test(body)) {
    migrated = false;
    check(`table ${t} exists`, false, 'not found: run supabase/migrations/*.sql in the SQL editor');
    continue;
  }
  const rows = res.ok ? JSON.parse(body) : null;
  check(`public key can't read ${t}`, !res.ok || (Array.isArray(rows) && rows.length === 0), `HTTP ${res.status}${res.ok ? `, ${rows.length} rows` : ''}`);
}
// 2. Writes and private functions
const ins = await fetch(`${URL_}/rest/v1/reports`, { method: 'POST', headers, body: JSON.stringify({ campus_id: CAMPUS ?? 'x', message: 'anon direct insert' }) });
check("public key can't write tables directly", !ins.ok, `HTTP ${ins.status}`);
for (const [fn, args] of [
  ['import_exam_seats', { p_campus: CAMPUS ?? 'x', p_rows: [], p_replace: true }],
  ['set_live_version', { p_campus: CAMPUS ?? 'x', p_version: 1 }],
  ['create_campus', { p_id: 'anon-test', p_name: 'x' }],
]) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
  check(`public key can't call ${fn}`, !r.ok, `HTTP ${r.status}`);
}
// 3. Storage: plans private, published bucket not listable
for (const bucket of ['blueprints', 'published']) {
  const r = await fetch(`${URL_}/storage/v1/object/list/${bucket}`, { method: 'POST', headers, body: JSON.stringify({ prefix: CAMPUS ? `${CAMPUS}/` : '', limit: 10 }) });
  const j = r.ok ? await r.json() : null;
  check(`public key can't list ${bucket}`, !r.ok || (Array.isArray(j) && j.length === 0), `HTTP ${r.status}${j ? `, ${j.length} files` : ''}`);
}
// 4. The published map phones read
if (CAMPUS) {
  const r = await fetch(`${URL_}/storage/v1/object/public/published/${CAMPUS}/campus.json?t=${Date.now()}`);
  const m = r.ok ? await r.json() : null;
  // The phone app built with this VITE_CAMPUS_ID reads exactly this file: missing means phones can't get the map.
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(CAMPUS) ? ' This UUID looks like a user id, not a campus id: compare it with Studio → Online → “Campus id”.' : '';
  check(
    `published campus.json for VITE_CAMPUS_ID=${CAMPUS}`,
    r.ok && m?.campusId === CAMPUS,
    r.ok ? `map version ${m.mapVersion}, campus ${m.campusId}, features ${JSON.stringify(m.features ?? {})}` : `HTTP ${r.status}: nothing is published at published/${CAMPUS}/campus.json — publish from Studio → Online to this campus, or set VITE_CAMPUS_ID to the campus you publish to.${uuid}`,
  );
} else check('VITE_CAMPUS_ID set', null, 'add VITE_CAMPUS_ID=<your campus id> to apps/viewer/.env.local to check the published map and exam lookup');
// 5. Exam lookup lockout (a made-up USN, so no real student is locked)
if (CAMPUS && migrated) {
  const usn = `ZZTEST${Math.floor(Math.random() * 1e6)}`;
  const answers = [];
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`${URL_}/rest/v1/rpc/exam_lookup`, { method: 'POST', headers, body: JSON.stringify({ p_campus: CAMPUS, p_usn: usn, p_pin: `wrong${i}` }) });
    answers.push(r.ok ? (await r.json()).status : `HTTP ${r.status}`);
  }
  if (answers[0] === 'off') check('exam lookup locks after 5 wrong tries', null, 'exam lookup is off for this campus (turn it on in Studio → Online → Student features, then run again)');
  else check('exam lookup locks after 5 wrong tries', answers.join() === 'wrong,wrong,wrong,wrong,locked,locked', answers.join(', '));
}

for (const r of results) console.log(`${r.ok === null ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => r.ok === false).length;
console.log(failed ? `\n${failed} check(s) failed` : '\nSupabase project check passed');
process.exit(failed ? 1 : 0);
