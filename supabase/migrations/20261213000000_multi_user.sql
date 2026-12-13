-- 20261213000000_multi_user.sql — several people per campus, and other colleges.
--
--   * Floor locks: one person edits a floor at a time. save_draft() refuses a save that changes a floor
--     someone else has locked. A lock runs out by itself 3 minutes after it was last renewed.
--   * Change history: who did what, when (activity), and the last 40 saved drafts (draft_snapshots).
--   * Reviews: an editor submits the saved draft, a publisher approves it or asks for changes. With
--     "require_review" on, record_publish() refuses anything that isn't an approved review.
--   * Invites by email: the invited person accepts after signing in with that (confirmed) address.
--   * Sticker ids are unique across all campuses (stickers), so /q/<id> finds the right campus.
--   * Student data (exam lookup, exam seats, timetables) is off for every campus until the PLATFORM
--     owner (platform_admins: you, not the college) allows it. A campus's own owner can't.
--
-- Run in Supabase → SQL Editor after 20261208000000_table_grants.sql, once (it is one transaction: if
-- anything fails, nothing changes). Then make yourself the platform owner (docs/SUPABASE.md, step 2):
--   insert into public.platform_admins (user_id) select id from auth.users where email = 'you@example.com';

begin;

-- ─────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────

-- The platform owner(s). Added only by hand in the SQL editor; no function writes to it.
create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

alter table public.campuses
  add column student_data_allowed boolean not null default false, -- only set_student_data() (platform owner) changes it
  add column require_review boolean not null default false; -- publishing needs an approved review

-- Campuses that already use student data keep working (they were set up by the platform owner, before
-- anyone else could sign up). Every other and every new campus starts with it off.
update public.campuses c set student_data_allowed = true
where c.exam_lookup_enabled
   or exists (select 1 from public.timetables t where t.campus_id = c.id)
   or exists (select 1 from public.exam_seats s where s.campus_id = c.id);
-- Exam lookup can't be on without permission, whoever writes the row.
alter table public.campuses add constraint exam_lookup_needs_permission check (not exam_lookup_enabled or student_data_allowed);

create table public.floor_locks (
  campus_id text not null references public.campuses (id) on delete cascade,
  floor_id text not null check (length(floor_id) between 1 and 64),
  user_id uuid not null references auth.users (id) on delete cascade,
  since timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (campus_id, floor_id)
);

-- Change history. Written only by the functions below; nobody can edit or delete it.
create table public.activity (
  id bigint generated always as identity primary key,
  campus_id text not null references public.campuses (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  at timestamptz not null default now(),
  kind text not null,
  details jsonb not null default '{}'
);
create index activity_campus on public.activity (campus_id, id desc);

-- The last saved drafts, to see what a save changed and to bring a floor back.
create table public.draft_snapshots (
  campus_id text not null references public.campuses (id) on delete cascade,
  version int not null,
  doc jsonb not null,
  saved_by uuid references auth.users (id) on delete set null,
  saved_at timestamptz not null default now(),
  primary key (campus_id, version)
);

create table public.reviews (
  id bigint generated always as identity primary key,
  campus_id text not null references public.campuses (id) on delete cascade,
  draft_version int not null,
  doc jsonb, -- a copy of the draft as it was submitted (emptied when a newer one replaces it)
  note text not null default '' check (length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'approved', 'changes', 'superseded', 'withdrawn', 'published')),
  submitted_by uuid references auth.users (id) on delete set null,
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '' check (length(review_note) <= 500),
  published_version int
);
create index reviews_campus on public.reviews (campus_id, id desc);

create table public.invites (
  campus_id text not null references public.campuses (id) on delete cascade,
  email text not null check (email = lower(email) and length(email) between 3 and 254),
  role text not null check (role in ('owner', 'publisher', 'editor', 'viewer')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  primary key (campus_id, email)
);
create index invites_email on public.invites (email);

-- Every sticker id ever saved, and whose it is. Never deleted: printed stickers stay on walls.
create table public.stickers (
  short_id text primary key check (short_id ~ '^[a-z0-9]{4,12}$'),
  campus_id text not null references public.campuses (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index stickers_campus on public.stickers (campus_id);

alter table public.platform_admins enable row level security;
alter table public.floor_locks enable row level security;
alter table public.activity enable row level security;
alter table public.draft_snapshots enable row level security;
alter table public.reviews enable row level security;
alter table public.invites enable row level security;
alter table public.stickers enable row level security;

-- ─────────────────────────────────────────────────────────────
-- Helpers
-- ─────────────────────────────────────────────────────────────

create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid())
$$;

-- The caller's email, only once they proved it is theirs (confirmed). Internal.
create function public.my_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null
$$;

-- At least this role AND the platform owner allowed student data here.
create function public.student_role(p_campus text, p_min text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_role(p_campus, p_min)
     and exists (select 1 from public.campuses c where c.id = p_campus and c.student_data_allowed)
$$;

-- Internal (not callable by anyone): one line in the change history.
create function public.log_activity(p_campus text, p_kind text, p_details jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.activity (campus_id, user_id, kind, details) values (p_campus, auth.uid(), p_kind, coalesce(p_details, '{}'))
$$;

-- The floors inside a Studio project, whichever one is open (the open floor's fields are at the top
-- level, the others are in project.floors). "content" is what counts as a change: the drawing, its
-- name, height and scale, not how the plan or the grid was shown.
create function public.draft_floors(p_doc jsonb) returns table (floor_id text, label text, content jsonb)
language sql immutable set search_path = '' as $$
  select f.d #>> '{floor,id}',
         coalesce(f.d ->> 'floorLabel', f.d #>> '{floor,id}'),
         jsonb_build_object(
           'floor', (select jsonb_object_agg(e.key, e.value) from jsonb_each(f.d -> 'floor') e where e.value <> '[]'::jsonb and e.key <> 'campusId'),
           'label', f.d -> 'floorLabel', 'elevationM', f.d -> 'elevationM', 'calibration', coalesce(f.d -> 'calibration', 'null'::jsonb))
  from (
    select p_doc as d
    union all
    select x.value from jsonb_array_elements(case when jsonb_typeof(p_doc #> '{project,floors}') = 'array' then p_doc #> '{project,floors}' else '[]'::jsonb end) x
  ) f
  where jsonb_typeof(f.d -> 'floor') = 'object' and f.d #>> '{floor,id}' is not null
$$;

-- Everything in a project that belongs to the campus, not to one floor (names, places, links, look).
create function public.draft_campus(p_doc jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select (p_doc - array['floor', 'floorLabel', 'elevationM', 'counters', 'calibration', 'plan', 'grid', 'buildingName', 'project'])
      || jsonb_build_object('project', case when jsonb_typeof(p_doc -> 'project') = 'object' then (p_doc -> 'project') - array['floors', 'mapVersion'] else '{}'::jsonb end)
$$;

-- The sticker ids in a project.
create function public.draft_stickers(p_doc jsonb) returns setof text
language sql immutable set search_path = '' as $$
  select distinct q.value ->> 'shortId'
  from public.draft_floors(p_doc) f,
       jsonb_array_elements(case when jsonb_typeof(f.content #> '{floor,qrRecords}') = 'array' then f.content #> '{floor,qrRecords}' else '[]'::jsonb end) q
  where q.value ->> 'shortId' ~ '^[a-z0-9]{4,12}$'
$$;

-- ─────────────────────────────────────────────────────────────
-- Table rights and policies (reads only; every write goes through a function)
-- ─────────────────────────────────────────────────────────────

revoke all on public.platform_admins, public.floor_locks, public.activity, public.draft_snapshots, public.reviews, public.invites, public.stickers from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.draft_snapshots, public.reviews to authenticated;
create policy "members read saved versions" on public.draft_snapshots
  for select to authenticated using (public.has_role(campus_id, 'viewer'));
create policy "members read reviews" on public.reviews
  for select to authenticated using (public.has_role(campus_id, 'viewer'));
-- floor_locks, activity, invites, stickers, platform_admins: no policies, no grants. Functions only.

-- Drafts are now saved ONLY through save_draft(), so nobody can write around the floor locks.
revoke insert, update on public.drafts from authenticated;
drop policy "editors create the draft" on public.drafts;
drop policy "editors save the draft" on public.drafts;

grant update (require_review) on public.campuses to authenticated; -- policy "owners change their campus"

-- Timetables: writing needs the platform owner's permission too.
drop policy "editors create the timetable" on public.timetables;
drop policy "editors change the timetable" on public.timetables;
create policy "editors create the timetable" on public.timetables
  for insert to authenticated with check (public.student_role(campus_id, 'editor'));
create policy "editors change the timetable" on public.timetables
  for update to authenticated using (public.student_role(campus_id, 'editor')) with check (public.student_role(campus_id, 'editor'));

-- Published timetable files ("<campus>/timetable.v7.json"; the phone app reads no other name) likewise.
drop policy "publishers add published files" on storage.objects;
drop policy "publishers replace published files" on storage.objects;
create policy "publishers add published files" on storage.objects
  for insert to authenticated with check (bucket_id = 'published' and public.has_role((storage.foldername(name))[1], 'publisher')
    and (name !~* '/timetable[^/]*$' or public.student_role((storage.foldername(name))[1], 'publisher')));
create policy "publishers replace published files" on storage.objects
  for update to authenticated using (bucket_id = 'published' and public.has_role((storage.foldername(name))[1], 'publisher'))
  with check (bucket_id = 'published' and public.has_role((storage.foldername(name))[1], 'publisher')
    and (name !~* '/timetable[^/]*$' or public.student_role((storage.foldername(name))[1], 'publisher')));

-- ─────────────────────────────────────────────────────────────
-- Floor locks
-- ─────────────────────────────────────────────────────────────

-- Take or renew the lock on a floor for 3 minutes. Never an error when someone else has it: returns
-- { ok, floorId, email, since, expiresAt } of whoever holds it now.
create function public.lock_floor(p_campus text, p_floor text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  if not public.has_role(p_campus, 'editor') then raise exception 'You can''t edit this campus' using errcode = '42501'; end if;
  delete from public.floor_locks where campus_id = p_campus and expires_at <= now(); -- run out: gone for everyone
  insert into public.floor_locks as f (campus_id, floor_id, user_id, expires_at)
  values (p_campus, p_floor, auth.uid(), now() + interval '3 minutes')
  on conflict (campus_id, floor_id) do update set expires_at = excluded.expires_at where f.user_id = auth.uid();
  select f.user_id, u.email, f.since, f.expires_at into l
  from public.floor_locks f join auth.users u on u.id = f.user_id where f.campus_id = p_campus and f.floor_id = p_floor;
  return jsonb_build_object('ok', l.user_id = auth.uid(), 'floorId', p_floor, 'email', l.email, 'since', l.since, 'expiresAt', l.expires_at);
end $$;

-- Give a floor back. Publishers may also free someone else's floor (p_force), which is written down.
create function public.unlock_floor(p_campus text, p_floor text, p_force boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare holder text;
begin
  if not public.has_role(p_campus, 'editor') then raise exception 'You can''t edit this campus' using errcode = '42501'; end if;
  delete from public.floor_locks where campus_id = p_campus and floor_id = p_floor and user_id = auth.uid();
  if found then return true; end if;
  if p_force is not true then return false; end if;
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers can free a floor someone else is editing' using errcode = '42501'; end if;
  select u.email into holder from public.floor_locks f join auth.users u on u.id = f.user_id where f.campus_id = p_campus and f.floor_id = p_floor;
  delete from public.floor_locks where campus_id = p_campus and floor_id = p_floor;
  if not found then return false; end if;
  perform public.log_activity(p_campus, 'unlock', jsonb_build_object('floorId', p_floor, 'email', holder));
  return true;
end $$;

-- What the Studio asks every few seconds: who is editing what, the newest saved draft, open reviews.
create function public.team_status(p_campus text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'viewer') then raise exception 'You''re not on this campus''s team' using errcode = '42501'; end if;
  return jsonb_build_object(
    'draftVersion', coalesce((select d.version from public.drafts d where d.campus_id = p_campus), 0),
    'savedBy', (select u.email from public.drafts d join auth.users u on u.id = d.updated_by where d.campus_id = p_campus),
    'savedAt', (select d.updated_at from public.drafts d where d.campus_id = p_campus),
    'openReviews', (select count(*) from public.reviews r where r.campus_id = p_campus and r.status = 'open'),
    'locks', coalesce((
      select jsonb_agg(jsonb_build_object('floorId', f.floor_id, 'email', u.email, 'mine', f.user_id = auth.uid(), 'since', f.since, 'expiresAt', f.expires_at) order by f.floor_id)
      from public.floor_locks f join auth.users u on u.id = f.user_id where f.campus_id = p_campus and f.expires_at > now()), '[]'::jsonb));
end $$;

-- ─────────────────────────────────────────────────────────────
-- Saving the draft
-- ─────────────────────────────────────────────────────────────

-- As before: refused ('draft_conflict') unless it was based on the newest version. New: refused
-- ('floor_locked') when it changes a floor someone else is editing, and ('sticker_taken') when a
-- sticker id belongs to another campus. Every save is kept in the history.
create or replace function public.save_draft(p_campus text, p_doc jsonb, p_expected int) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v int;
  old jsonb;
  changed jsonb;
  blocked record;
  taken jsonb;
begin
  if not public.has_role(p_campus, 'editor') then raise exception 'You can''t edit this campus' using errcode = '42501'; end if;
  if jsonb_typeof(p_doc) is distinct from 'object' then raise exception 'Not a Studio project'; end if;
  if octet_length(p_doc::text) > 10000000 then raise exception 'This project is too big to save (over 10 MB)'; end if;

  select d.version, d.doc into v, old from public.drafts d where d.campus_id = p_campus for update;
  if coalesce(v, 0) is distinct from p_expected then
    raise exception 'draft_conflict' using errcode = 'P0001', detail = coalesce(v, 0)::text, hint = 'Someone else saved this campus after you opened it.';
  end if;

  with before as (select * from public.draft_floors(coalesce(old, '{}'))),
       after as (select * from public.draft_floors(p_doc)),
       diff as (
         (select b.floor_id, b.content from before b except select a.floor_id, a.content from after a)
         union (select a.floor_id, a.content from after a except select b.floor_id, b.content from before b))
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.floor_id,
      'label', coalesce((select a.label from after a where a.floor_id = x.floor_id limit 1), (select b.label from before b where b.floor_id = x.floor_id limit 1)),
      'change', case when not exists (select 1 from before b where b.floor_id = x.floor_id) then 'added'
                     when not exists (select 1 from after a where a.floor_id = x.floor_id) then 'removed' else 'changed' end) order by x.floor_id), '[]'::jsonb)
    into changed
  from (select distinct d.floor_id from diff d) x;

  select f.floor_id, u.email, f.expires_at into blocked
  from public.floor_locks f join auth.users u on u.id = f.user_id
  where f.campus_id = p_campus and f.user_id <> auth.uid() and f.expires_at > now()
    and f.floor_id in (select c.value ->> 'id' from jsonb_array_elements(changed) c)
  order by f.floor_id limit 1;
  if found then
    raise exception 'floor_locked' using errcode = 'P0001',
      detail = jsonb_build_object('floorId', blocked.floor_id, 'email', blocked.email, 'expiresAt', blocked.expires_at)::text,
      hint = 'Someone else is editing this floor.';
  end if;

  -- Sticker ids: the first campus to save one keeps it for good.
  insert into public.stickers (short_id, campus_id) select s, p_campus from public.draft_stickers(p_doc) s order by s
  on conflict (short_id) do nothing;
  select jsonb_agg(s.short_id) into taken
  from public.stickers s where s.short_id in (select public.draft_stickers(p_doc)) and s.campus_id <> p_campus;
  if taken is not null then
    raise exception 'sticker_taken' using errcode = 'P0001', detail = taken::text, hint = 'These sticker codes belong to another campus.';
  end if;

  if p_expected = 0 then
    insert into public.drafts (campus_id, doc, version, updated_by) values (p_campus, p_doc, 1, auth.uid())
    on conflict (campus_id) do nothing returning version into v;
    if v is null then raise exception 'draft_conflict' using errcode = 'P0001', detail = '1', hint = 'Someone else saved this campus after you opened it.'; end if;
  else
    update public.drafts set doc = p_doc, version = version + 1, updated_by = auth.uid(), updated_at = now()
    where campus_id = p_campus returning version into v;
  end if;

  insert into public.draft_snapshots (campus_id, version, doc, saved_by) values (p_campus, v, p_doc, auth.uid());
  delete from public.draft_snapshots where campus_id = p_campus and version <= v - 40;
  perform public.log_activity(p_campus, 'save', jsonb_build_object('version', v, 'floors', changed,
    'campus', old is not null and public.draft_campus(old) is distinct from public.draft_campus(p_doc)));
  return v;
end $$;

-- The drafts saved before today become the first ones in the history; their stickers are claimed.
insert into public.draft_snapshots (campus_id, version, doc, saved_by, saved_at)
select campus_id, version, doc, updated_by, updated_at from public.drafts;
insert into public.stickers (short_id, campus_id)
select s, d.campus_id
from public.drafts d join public.campuses c on c.id = d.campus_id, public.draft_stickers(d.doc) s
order by c.live_version is null, c.created_at -- if two campuses share one, a published campus keeps it
on conflict (short_id) do nothing;

-- The change history, newest first, with who did it.
create function public.list_activity(p_campus text, p_before bigint default null) returns table (id bigint, at timestamptz, email text, kind text, details jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'viewer') then raise exception 'You''re not on this campus''s team' using errcode = '42501'; end if;
  return query
    select a.id, a.at, u.email::text, a.kind, a.details from public.activity a left join auth.users u on u.id = a.user_id
    where a.campus_id = p_campus and (p_before is null or a.id < p_before) order by a.id desc limit 50;
end $$;

-- ─────────────────────────────────────────────────────────────
-- Reviews: submit → approve / ask for changes → publish
-- ─────────────────────────────────────────────────────────────

-- The server copies the saved draft itself, so what is reviewed is exactly what was saved.
create function public.submit_review(p_campus text, p_version int, p_note text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare d record; rid bigint; n text := left(trim(coalesce(p_note, '')), 500);
begin
  if not public.has_role(p_campus, 'editor') then raise exception 'Only editors can submit a map for review' using errcode = '42501'; end if;
  select version, doc into d from public.drafts where campus_id = p_campus for update;
  if d.version is null then raise exception 'Save the draft first'; end if;
  if d.version is distinct from p_version then raise exception 'draft_conflict' using errcode = 'P0001', detail = d.version::text, hint = 'Someone saved a newer version. Get it first, then submit.'; end if;
  update public.reviews set status = 'superseded', doc = null where campus_id = p_campus and status = 'open';
  insert into public.reviews (campus_id, draft_version, doc, note, submitted_by)
  values (p_campus, d.version, d.doc, n, auth.uid()) returning id into rid;
  -- keep the drawings of the last 10 reviews only
  update public.reviews set doc = null where campus_id = p_campus and doc is not null
    and id not in (select r.id from public.reviews r where r.campus_id = p_campus and r.doc is not null order by r.id desc limit 10);
  perform public.log_activity(p_campus, 'submit', jsonb_build_object('review', rid, 'version', d.version, 'note', n));
  return rid;
end $$;

-- Publishers and owners decide. You can't approve your own map while someone else could.
create function public.decide_review(p_review bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; n text := left(trim(coalesce(p_note, '')), 500);
begin
  select id, campus_id, status, submitted_by, draft_version into r from public.reviews where id = p_review for update;
  if r.id is null or not public.has_role(r.campus_id, 'publisher') then raise exception 'Only publishers can approve a map' using errcode = '42501'; end if;
  if r.status <> 'open' then raise exception 'This review is already closed (%)', r.status; end if;
  if p_approve and r.submitted_by = auth.uid() and exists (
    select 1 from public.campus_members m where m.campus_id = r.campus_id and m.user_id <> auth.uid() and public.role_rank(m.role) >= 3
  ) then raise exception 'You submitted this one: ask another publisher to approve it' using errcode = '42501'; end if;
  update public.reviews set status = case when p_approve then 'approved' else 'changes' end,
    reviewed_by = auth.uid(), reviewed_at = now(), review_note = n where id = p_review;
  perform public.log_activity(r.campus_id, case when p_approve then 'approve' else 'request_changes' end,
    jsonb_build_object('review', p_review, 'version', r.draft_version, 'note', n));
end $$;

create function public.withdraw_review(p_review bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select id, campus_id, status, submitted_by into r from public.reviews where id = p_review for update;
  if r.id is null or not public.has_role(r.campus_id, 'editor') or (r.submitted_by is distinct from auth.uid() and not public.has_role(r.campus_id, 'publisher')) then
    raise exception 'Only the person who submitted it, or a publisher, can withdraw it' using errcode = '42501';
  end if;
  if r.status <> 'open' then raise exception 'This review is already closed (%)', r.status; end if;
  update public.reviews set status = 'withdrawn', doc = null where id = p_review;
  perform public.log_activity(r.campus_id, 'withdraw', jsonb_build_object('review', p_review));
end $$;

create function public.list_reviews(p_campus text) returns table (
  id bigint, draft_version int, note text, status text, submitted_email text, mine boolean, submitted_at timestamptz,
  reviewed_email text, reviewed_at timestamptz, review_note text, published_version int, has_doc boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'viewer') then raise exception 'You''re not on this campus''s team' using errcode = '42501'; end if;
  return query
    select r.id, r.draft_version, r.note, r.status, s.email::text, coalesce(r.submitted_by = auth.uid(), false), r.submitted_at, w.email::text, r.reviewed_at, r.review_note, r.published_version, r.doc is not null
    from public.reviews r left join auth.users s on s.id = r.submitted_by left join auth.users w on w.id = r.reviewed_by
    where r.campus_id = p_campus order by r.id desc limit 30;
end $$;

-- ─────────────────────────────────────────────────────────────
-- Publishing: as before, plus reviews, student data permission and history
-- ─────────────────────────────────────────────────────────────

drop function public.record_publish(text, int, jsonb, text);
create function public.record_publish(p_campus text, p_version int, p_manifest jsonb, p_note text, p_review bigint default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c record; r record;
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers can publish' using errcode = '42501'; end if;
  select * into c from public.campuses where id = p_campus for update;
  if p_version is distinct from coalesce((select max(version) from public.map_versions where campus_id = p_campus), 0) + 1 then
    raise exception 'version_taken' using hint = 'Someone else published just now. Try again.';
  end if;
  if (p_manifest ->> 'campusId') is distinct from p_campus or (p_manifest ->> 'mapVersion')::int is distinct from p_version then
    raise exception 'The manifest doesn''t match this campus and version';
  end if;
  if not c.student_data_allowed and (p_manifest ->> 'timetableFile' is not null or coalesce(p_manifest #>> '{features,examLookup}', 'false') <> 'false') then
    raise exception 'student_data_off' using errcode = '42501', hint = 'Student data is not allowed for this campus.';
  end if;
  if p_review is not null then
    select id, status into r from public.reviews where id = p_review and campus_id = p_campus for update;
    if r.id is null or r.status <> 'approved' then raise exception 'review_required' using errcode = '42501', hint = 'That review isn''t approved.'; end if;
    update public.reviews set status = 'published', published_version = p_version where id = p_review;
  elsif c.require_review then
    raise exception 'review_required' using errcode = '42501', hint = 'This campus only publishes approved reviews.';
  end if;
  insert into public.map_versions (campus_id, version, manifest, note, published_by) values (p_campus, p_version, p_manifest, coalesce(p_note, ''), auth.uid());
  update public.campuses set live_version = p_version where id = p_campus;
  perform public.log_activity(p_campus, 'publish', jsonb_build_object('version', p_version, 'note', coalesce(p_note, ''), 'review', p_review));
end $$;

-- Rolling back to a version from before student data was turned off doesn't bring the data back.
create or replace function public.set_live_version(p_campus text, p_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m jsonb;
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers can publish' using errcode = '42501'; end if;
  select manifest into m from public.map_versions where campus_id = p_campus and version = p_version;
  if m is null then raise exception 'No version %', p_version; end if;
  if not exists (select 1 from public.campuses where id = p_campus and student_data_allowed) then
    m := m - 'timetableFile';
    if m ? 'features' then m := jsonb_set(m, '{features,examLookup}', 'false'); end if;
  end if;
  update public.campuses set live_version = p_version where id = p_campus;
  perform public.log_activity(p_campus, 'rollback', jsonb_build_object('version', p_version));
  return m;
end $$;

-- ─────────────────────────────────────────────────────────────
-- Team and invites
-- ─────────────────────────────────────────────────────────────

-- Change the role of someone already on the team. New people are invited (below) and join themselves.
create or replace function public.set_member(p_campus text, p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can change the team' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('owner', 'publisher', 'editor', 'viewer') then raise exception 'Unknown role %', p_role; end if;
  select m.user_id into uid from public.campus_members m join auth.users u on u.id = m.user_id
  where m.campus_id = p_campus and lower(u.email) = lower(trim(p_email));
  if uid is null then raise exception 'That person isn''t on the team yet. Invite them.'; end if;
  if uid = auth.uid() and p_role <> 'owner' then raise exception 'You can''t remove your own owner role'; end if;
  update public.campus_members set role = p_role where campus_id = p_campus and user_id = uid;
  if p_role = 'viewer' then delete from public.floor_locks where campus_id = p_campus and user_id = uid; end if;
  perform public.log_activity(p_campus, 'role', jsonb_build_object('email', lower(trim(p_email)), 'role', p_role));
end $$;

create or replace function public.remove_member(p_campus text, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can change the team' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You can''t remove yourself'; end if;
  delete from public.campus_members where campus_id = p_campus and user_id = p_user;
  if not found then return; end if;
  delete from public.floor_locks where campus_id = p_campus and user_id = p_user;
  perform public.log_activity(p_campus, 'remove', jsonb_build_object('email', (select lower(u.email) from auth.users u where u.id = p_user)));
end $$;

-- Never says whether the address has an account (one college can't test who uses the Studio).
create function public.invite_member(p_campus text, p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can change the team' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('owner', 'publisher', 'editor', 'viewer') then raise exception 'Unknown role %', p_role; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That isn''t an email address'; end if;
  if exists (select 1 from public.campus_members m join auth.users u on u.id = m.user_id where m.campus_id = p_campus and lower(u.email) = e) then
    raise exception 'They are already on the team. Change their role in the list.';
  end if;
  if (select count(*) from public.invites where campus_id = p_campus and expires_at > now()) >= 100 then raise exception 'Too many open invites (100)'; end if;
  insert into public.invites (campus_id, email, role, invited_by) values (p_campus, e, p_role, auth.uid())
  on conflict (campus_id, email) do update set role = excluded.role, invited_by = excluded.invited_by, created_at = now(), expires_at = excluded.expires_at;
  perform public.log_activity(p_campus, 'invite', jsonb_build_object('email', e, 'role', p_role));
end $$;

create function public.cancel_invite(p_campus text, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can change the team' using errcode = '42501'; end if;
  delete from public.invites where campus_id = p_campus and email = lower(trim(p_email));
end $$;

create function public.list_invites(p_campus text) returns table (email text, role text, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can see the team' using errcode = '42501'; end if;
  return query select i.email, i.role, i.expires_at from public.invites i where i.campus_id = p_campus and i.expires_at > now() order by i.email;
end $$;

-- Invites for the signed-in person's own confirmed address.
create function public.my_invites() returns table (campus_id text, campus_name text, role text, invited_by text)
language sql stable security definer set search_path = '' as $$
  select i.campus_id, c.name, i.role, u.email::text from public.invites i join public.campuses c on c.id = i.campus_id left join auth.users u on u.id = i.invited_by
  where i.email = public.my_email() and i.expires_at > now() order by c.name
$$;

create function public.answer_invite(p_campus text, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  delete from public.invites where campus_id = p_campus and email = public.my_email() and expires_at > now() returning role into r;
  if r is null then raise exception 'There is no invite for you to this campus (it may have run out)' using errcode = '42501'; end if;
  if p_accept is not true then return; end if;
  insert into public.campus_members (campus_id, user_id, role) values (p_campus, auth.uid(), r) on conflict (campus_id, user_id) do nothing;
  perform public.log_activity(p_campus, 'join', jsonb_build_object('role', r));
end $$;

-- ─────────────────────────────────────────────────────────────
-- Other colleges: sign-up, sticker lookup, and the platform owner's switch for student data
-- ─────────────────────────────────────────────────────────────

-- Anyone with a confirmed email can start a campus (at most 5) and owns it. Nobody else's data is touched.
create or replace function public.create_campus(p_id text, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if public.my_email() is null then raise exception 'Confirm your email address first (open the link we sent you)' using errcode = '42501'; end if;
  if (select count(*) from public.campus_members where user_id = auth.uid() and role = 'owner') >= 5 then
    raise exception 'You already own 5 campuses' using errcode = '42501';
  end if;
  if exists (select 1 from public.campuses where id = p_id) then raise exception 'campus_taken' using hint = 'Another campus already uses this address. Add your city or a short name.'; end if;
  insert into public.campuses (id, name) values (p_id, p_name);
  insert into public.campus_members (campus_id, user_id, role) values (p_id, auth.uid(), 'owner');
  perform public.log_activity(p_id, 'create', jsonb_build_object('name', p_name));
end $$;

-- Phones: which campus a scanned sticker belongs to (only published campuses; the id is public anyway).
create function public.sticker_campus(p_short text) returns text
language sql stable security definer set search_path = '' as $$
  select s.campus_id from public.stickers s join public.campuses c on c.id = s.campus_id
  where s.short_id = lower(p_short) and c.live_version is not null
$$;

-- The platform owner sees every college's name, owners and switches, not its maps or students.
create function public.platform_campuses() returns table (id text, name text, created_at timestamptz, live_version int, owners text, members int, student_data_allowed boolean, exam_lookup_enabled boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Only the platform owner can see this' using errcode = '42501'; end if;
  return query
    select c.id, c.name, c.created_at, c.live_version,
      (select string_agg(u.email::text, ', ' order by u.email) from public.campus_members m join auth.users u on u.id = m.user_id where m.campus_id = c.id and m.role = 'owner'),
      (select count(*)::int from public.campus_members m where m.campus_id = c.id), c.student_data_allowed, c.exam_lookup_enabled
    from public.campuses c order by c.created_at;
end $$;

create function public.set_student_data(p_campus text, p_allowed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Only the platform owner can allow student data' using errcode = '42501'; end if;
  update public.campuses set student_data_allowed = p_allowed, exam_lookup_enabled = exam_lookup_enabled and p_allowed where id = p_campus;
  if not found then raise exception 'No such campus'; end if;
  perform public.log_activity(p_campus, 'student_data', jsonb_build_object('allowed', p_allowed));
end $$;

-- Exam seats: as before, only where student data is allowed.
create or replace function public.import_exam_seats(p_campus text, p_rows jsonb, p_replace boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers can upload exam seating' using errcode = '42501'; end if;
  if not public.student_role(p_campus, 'publisher') then raise exception 'student_data_off' using errcode = '42501', hint = 'Student data is not allowed for this campus.'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Send at most 500 rows at a time'; end if;
  if p_replace then delete from public.exam_seats where campus_id = p_campus; end if;
  insert into public.exam_seats (campus_id, usn, pin_hash, exam, hall, seat)
  select p_campus, upper(r ->> 'usn'), extensions.crypt(r ->> 'pin', extensions.gen_salt('bf', 6)),
         coalesce(r ->> 'exam', ''), r ->> 'hall', r ->> 'seat'
  from jsonb_array_elements(p_rows) r
  where length(coalesce(r ->> 'pin', '')) between 4 and 64
  on conflict (campus_id, usn) do update set pin_hash = excluded.pin_hash, exam = excluded.exam, hall = excluded.hall, seat = excluded.seat;
  get diagnostics n = row_count;
  return n;
end $$;

-- ─────────────────────────────────────────────────────────────
-- Who may call what (the complete list; everything not here is refused)
-- ─────────────────────────────────────────────────────────────

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.exam_lookup(text, text, text), public.submit_report(text, text, text, text), public.sticker_campus(text) to anon, authenticated;
grant execute on function
  public.role_rank(text), public.has_role(text, text), public.student_role(text, text), public.create_campus(text, text), public.set_member(text, text, text),
  public.remove_member(text, uuid), public.list_members(text), public.save_draft(text, jsonb, int),
  public.record_publish(text, int, jsonb, text, bigint), public.set_live_version(text, int), public.import_exam_seats(text, jsonb, boolean),
  public.exam_seat_count(text), public.clear_exam_seats(text),
  public.lock_floor(text, text), public.unlock_floor(text, text, boolean), public.team_status(text), public.list_activity(text, bigint),
  public.submit_review(text, int, text), public.decide_review(bigint, boolean, text), public.withdraw_review(bigint), public.list_reviews(text),
  public.invite_member(text, text, text), public.cancel_invite(text, text), public.list_invites(text), public.my_invites(), public.answer_invite(text, boolean),
  public.is_platform_admin(), public.platform_campuses(), public.set_student_data(text, boolean)
  to authenticated;

commit;
