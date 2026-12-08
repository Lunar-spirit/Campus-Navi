# Supabase: accounts, drafts, publishing and student features

What lives where:

| Thing | Where | Who can read | Who can write |
|---|---|---|---|
| Campuses, team (`campuses`, `campus_members`) | database | members of that campus (team list: owner) | owner (via functions) |
| Studio draft (`drafts`, with a version number) | database | campus members | editors and up |
| Floor plan images | storage bucket `blueprints` (private) | campus members | editors and up |
| Versions list (`map_versions`) | database | campus members | publishers (via `record_publish`) |
| Published maps, look, timetables, `campus.json` | storage bucket `published` (public files) | everyone (phones) | publishers |
| Timetable draft (`timetables`) | database | campus members | editors and up |
| Exam seats (`exam_seats`, PINs hashed) | database, locked | **nobody** (only `exam_lookup` returns one student's own seat) | publishers (via `import_exam_seats`) |
| Wrong tries / locks (`lookup_limits`, IPs hashed) | database, locked | nobody | the two public functions |
| Wrong-info reports (`reports`) | database | campus members | anyone via `submit_report` (10 an hour per address); editors close them |

The public ("anon" / publishable) key is inside both apps and is **not** a secret. Every table has Row
Level Security on with no policy for visitors, and visitors have no table rights at all: the only
things the public key can do are `exam_lookup` and `submit_report`, both rate limited. All of this is
in `supabase/migrations/` (`20261207000000_campus_nav.sql`, then `20261208000000_table_grants.sql`), tested against a real
Postgres with no automatic table grants (like a new Supabase project) in `packages/core/src/db/rls.test.ts` (part of `npm test`).

Exam lookup: USN + a college-issued PIN. 5 wrong tries for a USN lock it for 15 minutes (even with the
right PIN); 60 wrong tries from one address (a campus Wi-Fi is one address) lock that address for an
hour. Unknown USNs count as wrong tries. It's off until the owner turns it on (Studio → Online →
Student features), and the server checks that flag itself.

## Dashboard steps (do these once, by hand)

### 1. Project and keys
1. https://supabase.com/dashboard → your project (free plan is fine). Region close to the college.
2. **Project Settings → API** (or **API Keys**): copy the **Project URL** and the **anon / publishable**
   key. Never use the `service_role` / secret key in the apps.
3. On this computer the two files are `apps/studio/.env.local` and `apps/viewer/.env.local` (they were
   saved as `.env.local.txt`; I renamed them — Vite only reads `.env.local`). Each has:
   ```
   VITE_SUPABASE_URL=https://<project>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon / publishable key>
   ```
   Add to **apps/viewer/.env.local** only, after step 5: `VITE_CAMPUS_ID=<your campus id>` (makes the
   dev viewer and your phone on Wi-Fi read the published map from Supabase instead of `public/maps`).

### 2. Create the tables, rules and buckets
1. **SQL Editor → New query**. Paste the whole of `supabase/migrations/20261207000000_campus_nav.sql`, press
   **Run**. It should say "Success. No rows returned". (Run it once; a second run fails with "already
   exists", which is harmless.)
   Then **New query** again: paste the whole of `supabase/migrations/20261208000000_table_grants.sql`, **Run**
   (safe to run again). New Supabase projects give signed-in users no table rights by default; without it
   the Studio says "permission denied for table campus_members".
2. **Storage**: you should now see two buckets, `published` (Public) and `blueprints` (Private). If
   `published` isn't marked Public, open it → **Edit bucket** → turn on **Public bucket**.
3. **Table Editor**: every table shows the green **RLS enabled** badge. Don't add policies here.
4. Run `npm run check:supabase`: every line should be PASS (SKIP lines tell you what's missing).

### 3. Sign-in settings (Authentication)
1. **Authentication → Sign In / Providers → Email**: keep **Email** on. Turn **off "Allow new users to
   sign up"** — only people you invite get a Studio account. (Optional: turn off "Confirm email"; invited
   users confirm by accepting the invite anyway.)
2. **Authentication → URL Configuration**:
   - **Site URL**: the Studio's live address, e.g. `https://campus-navi-studio.<you>.workers.dev`.
   - **Redirect URLs**: add `http://localhost:5174/**` and the Studio address with `/**`.
3. **Authentication → Users → Invite user**: invite yourself (and later each team member). Open the
   email, follow the link (it opens the Studio signed in), then set a password in the Studio or always
   use **Email me a sign-in link**. The free plan sends only a few auth emails an hour; for more, set up
   SMTP under **Authentication → Emails → SMTP Settings**.

### 4. Create your campus (in the Studio, not the dashboard)
1. `npm run dev:studio` → **Online** tab → sign in → **+ New campus** → the college name. Its id (shown
   under the name, e.g. `city-engineering-college`) is permanent: it's in every published link.
2. **Save draft** uploads the project and every floor's plan image.
3. Team: invite people in Supabase first (step 3.3), then add them by email in **Online → Team** with a
   role: viewer (look), editor (draw, save, import rooms/timetables), publisher (also publish, roll back,
   upload exam seats), owner (also team and student features).

### 5. Point the phones at the published map
1. In the Studio: fix everything in **Check**, then **Online → Publish map, look and timetables**.
2. Local: add `VITE_CAMPUS_ID=<campus id>` to `apps/viewer/.env.local` and restart `npm run dev:viewer`.
3. Live viewer (Cloudflare → Workers & Pages → `campus-navi` → **Settings → Build → Variables and
   secrets**): add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_CAMPUS_ID` (plain text is
   fine: they are public), then **Deployments → Retry/redeploy** (they are read at build time). Leave
   `VITE_MAPS_URL` empty (it would win over Supabase).
4. Live Studio (`campus-navi-studio` Worker): add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`,
   redeploy. The Studio stays behind Cloudflare Access too.
5. `VITE_CAMPUS_ID` is the short id shown in **Studio → Online → “Campus id”** (e.g. `city-college`), the
   one you typed when creating the campus — not your user id or a project id (those are UUIDs). After
   publishing, the Studio says “Published version N, and checked” only once phones can read it.

**Phone still shows the old or sample map?** Open `<viewer>/dev/info` on the phone. It shows whether
`VITE_SUPABASE_URL` / `VITE_CAMPUS_ID` were set when the app was built, the exact manifest URL, what is
there right now, the map version on screen and where it came from (Supabase bucket / offline cache /
bundled sample), and the app build. “HTTP 400 — nothing is published” means the campus id the viewer
was built with is not the one you publish to: fix `VITE_CAMPUS_ID` in Cloudflare and redeploy (or
publish to that campus). An old app build means the redeploy hasn't reached the phone: tap **Clear
cache and reload**. `npm run check:supabase` checks the same URL from your computer. With `SUPABASE_TEST_EMAIL` +
`SUPABASE_TEST_PASSWORD` (or `SUPABASE_TEST_TOKEN`) in `apps/viewer/.env.local` it also signs in as an owner:
reads their membership and every table the Studio uses, and uploads `published/<campus>/publish-check.json`.

### 6. Student data (only with the college's written approval)
- Timetables: **Online → Import → Section timetables…**, then publish. They are public files.
- Exam seats: **Online → Import → Exam seating…** (columns `usn,pin,hall,seat,exam`; never names or
  dates of birth; PINs of 6+ digits). Then the owner ticks **Exam hall & seat lookup** and you publish
  (phones show the button from the published file; the server checks the flag on every lookup).
  After the exams: untick it and use **Exam seating… → Clear stored seats** — or run in SQL Editor
  `delete from exam_seats where campus_id = '<id>';`.

### 7. Backups and limits (free plan)
- Free projects pause after a week without use: open the dashboard to wake it. Published files keep
  working from phones' offline copy meanwhile, but publishing and exam lookup need it awake.
- **Database → Backups** shows daily backups on paid plans only. On free, download the draft now and
  then with **Files → Save project file**.

## Commands
- `npm test` — includes the database rules test (PGlite, no Supabase account needed).
- `npm run check:supabase` — your live project with the public key: private tables refused, exam
  lookup locks after 5 wrong tries (uses a made-up USN).
- `npm run check:cloud` — Studio Online tab end to end against a stand-in (conflict, imports, publish
  order, rollback, inbox). Screenshots `screenshots/cloud-*.png`.
- `npm run check:student` — phone screens (timetable, exam lookup lockout, report, rollback) against a
  stand-in. Screenshots `screenshots/student-*.png`.
