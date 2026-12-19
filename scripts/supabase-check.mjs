// Live check of YOUR Supabase project with the public (anon) key, exactly as a stranger with the
// key from the app would use it: every private table refused, no storage listing, and exam lookup
// locking after 5 wrong tries. Optionally also as a signed-in owner (SUPABASE_TEST_* below): their
// membership, every table the Studio reads, and a publish write into their campus folder. Reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY / VITE_CAMPUS_ID from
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
// The newest SQL (several people, other colleges): private tables closed, and the sticker lookup phones use.
const lookup = await fetch(`${URL_}/rest/v1/rpc/sticker_campus`, { method: 'POST', headers, body: JSON.stringify({ p_short: 'zzzz9999' }) });
const teamReady = lookup.ok;
check('database is ready for several people and colleges', teamReady, teamReady ? '' : 'run supabase/migrations/20261213000000_multi_user.sql in the SQL editor (docs/SUPABASE.md, step 2)');
if (teamReady) {
  for (const t of ['platform_admins', 'floor_locks', 'activity', 'draft_snapshots', 'reviews', 'invites', 'stickers']) {
    const r = await fetch(`${URL_}/rest/v1/${t}?select=*&limit=5`, { headers });
    check(`public key can't read ${t}`, !r.ok, `HTTP ${r.status}`);
  }
  for (const [fn, args] of [
    ['team_status', { p_campus: CAMPUS ?? 'x' }],
    ['set_student_data', { p_campus: CAMPUS ?? 'x', p_allowed: true }],
    ['invite_member', { p_campus: CAMPUS ?? 'x', p_email: 'nobody@example.com', p_role: 'viewer' }],
  ]) {
    const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
    check(`public key can't call ${fn}`, !r.ok, `HTTP ${r.status}`);
  }
}
// Step 11 (stickers and analytics): phones may send events (an empty batch here: nothing is stored), nobody reads them.
const events = await fetch(`${URL_}/rest/v1/rpc/log_events`, { method: 'POST', headers, body: JSON.stringify({ p_campus: CAMPUS ?? 'x', p_events: [] }) });
const eventsReady = events.status !== 404;
check('database is ready for usage counts (step 11)', eventsReady, eventsReady ? `log_events: ${(await events.json().catch(() => ({}))).status ?? events.status}` : 'run supabase/migrations/20261219000000_stickers_analytics.sql in the SQL editor (docs/SUPABASE.md, step 2)');
if (eventsReady) {
  const r = await fetch(`${URL_}/rest/v1/events?select=*&limit=5`, { headers });
  check("public key can't read events", !r.ok, `HTTP ${r.status}`);
  const sum = await fetch(`${URL_}/rest/v1/rpc/event_summary`, { method: 'POST', headers, body: JSON.stringify({ p_campus: CAMPUS ?? 'x', p_from: '2026-01-01', p_to: '2026-01-02' }) });
  check("public key can't call event_summary", !sum.ok, `HTTP ${sum.status}`);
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

// 6. Signed in as a campus owner/publisher (optional): every table the Studio reads, and a publish write.
//    Put SUPABASE_TEST_EMAIL + SUPABASE_TEST_PASSWORD (a Studio user with a password) or SUPABASE_TEST_TOKEN
//    (an access token, valid 1 hour) in apps/viewer/.env.local or the environment. Never printed.
let token = env.SUPABASE_TEST_TOKEN;
if (!token && env.SUPABASE_TEST_EMAIL && env.SUPABASE_TEST_PASSWORD) {
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: 'POST', headers, body: JSON.stringify({ email: env.SUPABASE_TEST_EMAIL, password: env.SUPABASE_TEST_PASSWORD }) });
  const j = await r.json().catch(() => ({}));
  if (r.ok) token = j.access_token;
  else check('owner signs in', false, `HTTP ${r.status} ${j.error_description ?? j.msg ?? ''}`.trim());
}
if (!token) {
  check('signed-in owner can read and publish', null, 'add SUPABASE_TEST_EMAIL + SUPABASE_TEST_PASSWORD (or SUPABASE_TEST_TOKEN) to apps/viewer/.env.local to check as an owner');
} else {
  const auth = { ...headers, Authorization: `Bearer ${token}` };
  const me = await (await fetch(`${URL_}/auth/v1/user`, { headers: auth })).json();
  // Exactly the Studio's "my campuses" query.
  const r = await fetch(`${URL_}/rest/v1/campus_members?select=role,campuses(id,name,live_version)&user_id=eq.${me.id}`, { headers: auth });
  const body = await r.text();
  const mine = r.ok ? JSON.parse(body) : [];
  check('owner can read their membership (Studio campus list)', r.ok, r.ok ? mine.map((m) => `${m.campuses?.id} (${m.role})`).join(', ') || 'no campuses yet' : `HTTP ${r.status} ${body.slice(0, 160)}`);
  const target = mine.find((m) => m.campuses?.id === CAMPUS) ?? mine.find((m) => ['owner', 'publisher'].includes(m.role));
  if (CAMPUS && r.ok) check(`owner is a member of VITE_CAMPUS_ID=${CAMPUS}`, mine.some((m) => m.campuses?.id === CAMPUS), `their campuses: ${mine.map((m) => m.campuses?.id).join(', ') || 'none'} — set VITE_CAMPUS_ID to one of these`);
  if (target) {
    const c = target.campuses.id;
    for (const [what, path] of [
      ['campus', `campuses?select=id,name,live_version,exam_lookup_enabled,reports_enabled&id=eq.${c}`],
      ['draft', `drafts?select=version,updated_at&campus_id=eq.${c}`],
      ['map versions', `map_versions?select=version,note,published_at&campus_id=eq.${c}&order=version.desc&limit=3`],
      ['timetable', `timetables?select=updated_at&campus_id=eq.${c}`],
      ['reports', `reports?select=id,status&campus_id=eq.${c}&limit=5`],
    ]) {
      const q = await fetch(`${URL_}/rest/v1/${path}`, { headers: auth });
      check(`owner can read ${what} of ${c}`, q.ok, q.ok ? `${(await q.json()).length} rows` : `HTTP ${q.status} ${(await q.text()).slice(0, 160)}`);
    }
    const seats = await fetch(`${URL_}/rest/v1/exam_seats?select=*&limit=1`, { headers: auth });
    const seatRows = seats.ok ? await seats.json() : null;
    check("owner can't read exam seats directly", !seats.ok || seatRows.length === 0, `HTTP ${seats.status}`);
    // A publish write into their folder, the way the Studio uploads (a check file phones never look at).
    if (['owner', 'publisher'].includes(target.role)) {
      const stamp = new Date().toISOString();
      const up = await fetch(`${URL_}/storage/v1/object/published/${c}/publish-check.json`, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-upsert': 'true', 'cache-control': 'max-age=0' },
        body: JSON.stringify({ check: stamp }),
      });
      const upText = await up.text();
      const back = up.ok ? await fetch(`${URL_}/storage/v1/object/public/published/${c}/publish-check.json?t=${Date.now()}`) : null;
      const read = back?.ok ? await back.json() : null;
      check(`owner can publish into published/${c}/ and anyone can read it`, up.ok && read?.check === stamp, up.ok ? `public read HTTP ${back.status}` : `upload HTTP ${up.status} ${upText.slice(0, 160)}`);
    } else check('owner can publish', null, `role on ${c} is ${target.role}: publishing needs publisher or owner`);
  }
}

for (const r of results) console.log(`${r.ok === null ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => r.ok === false).length;
console.log(failed ? `\n${failed} check(s) failed` : '\nSupabase project check passed');
process.exit(failed ? 1 : 0);
