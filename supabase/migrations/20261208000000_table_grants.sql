-- 20261208000000_table_grants.sql — table rights for signed-in Studio users.
--
-- Newer Supabase projects no longer give the `anon` / `authenticated` roles rights on new tables
-- automatically. The first migration only had RLS policies, so every Studio read stopped earlier with
-- "permission denied for table campus_members" (no campus list, no "Create campus", nothing to publish).
-- A query needs BOTH: a table grant (may this role touch the table at all?) and an RLS policy (which
-- rows?). These grants are exactly what the policies allow and the Studio uses — nothing more.
--
-- Visitors (anon) get NO table rights: the viewer reads maps from the public storage bucket and only
-- calls two functions, exam_lookup and submit_report (rate limited inside; reports go in through
-- submit_report, never a direct insert). exam_seats and lookup_limits stay closed to everyone; only the
-- security-definer functions touch them.
--
-- Run in Supabase → SQL Editor after 20261207000000_campus_nav.sql. Safe to run more than once.

-- 1. RLS on every table (already on; repeated so this file alone guarantees it)
alter table public.campuses enable row level security;
alter table public.campus_members enable row level security;
alter table public.drafts enable row level security;
alter table public.map_versions enable row level security;
alter table public.timetables enable row level security;
alter table public.exam_seats enable row level security;
alter table public.lookup_limits enable row level security;
alter table public.reports enable row level security;

-- 2. Start from nothing, then grant what each policy allows
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- campuses: members read theirs; owners switch the student features (policy "owners change their campus").
-- New campuses come from create_campus(); the live version only changes through publish / rollback.
grant select on public.campuses to authenticated;
grant update (exam_lookup_enabled, reports_enabled) on public.campuses to authenticated;

-- campus_members: read own membership (owners: the whole team). Changes go through set_member / remove_member.
grant select on public.campus_members to authenticated;

-- drafts: members read it; editors save it through save_draft(), which runs as the caller (security
-- invoker, so the editor policies decide) and checks the version first.
grant select, insert, update on public.drafts to authenticated;

-- map_versions: members read the list. Written only by record_publish() / set_live_version().
grant select on public.map_versions to authenticated;

-- timetables: members read; editors create and replace (policies "editors create / change the timetable").
grant select, insert, update on public.timetables to authenticated;

-- reports: members read; editors mark them done or delete them. Visitors send them with submit_report().
grant select on public.reports to authenticated;
grant update (status) on public.reports to authenticated;
grant delete on public.reports to authenticated;

-- exam_seats, lookup_limits: no grants for anyone (left revoked above).

-- 3. Sequences: reports.id is filled inside submit_report() (security definer), so no role needs one.

-- 4. Functions the apps call (everything else stays revoked)
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.exam_lookup(text, text, text), public.submit_report(text, text, text, text) to anon, authenticated;
grant execute on function
  public.role_rank(text), public.has_role(text, text), public.create_campus(text, text), public.set_member(text, text, text),
  public.remove_member(text, uuid), public.list_members(text), public.save_draft(text, jsonb, int),
  public.record_publish(text, int, jsonb, text), public.set_live_version(text, int), public.import_exam_seats(text, jsonb, boolean),
  public.exam_seat_count(text), public.clear_exam_seats(text)
  to authenticated;

-- 5. Storage (policies are in the first migration): the "published" bucket is public, so anyone reads
-- files by their public URL; publishers and owners (has_role … 'publisher') add and replace files in
-- their own campus folder "<campusId>/…"; nobody can list or delete. Make sure the bucket is public:
update storage.buckets set public = true where id = 'published';
update storage.buckets set public = false where id = 'blueprints';
