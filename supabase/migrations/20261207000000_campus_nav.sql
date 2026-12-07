-- Campus Navigation — accounts, drafts, publishing, timetables, exam seats, reports.
--
-- Security model (see docs/SUPABASE.md):
--   * The public ("anon") key ships inside the apps, so it protects nothing by itself. Only Row Level
--     Security protects data: every table below has RLS on, and a table without a policy is closed.
--   * Visitors (anon) can't read or write any table. They only get two functions: exam_lookup and
--     submit_report, both rate limited. Maps and timetables reach phones as public files, not tables.
--   * Campus members: viewer < editor < publisher < owner (campus_members). Policies call has_role().
--   * exam_seats and lookup_limits have no policies at all: nobody reads them directly, ever.
--
-- Run this whole file once in the Supabase SQL editor (or `supabase db push`).

create extension if not exists pgcrypto with schema extensions;

-- ─────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────

create table public.campuses (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,62}$'), -- same as campusId in the map files
  name text not null check (length(name) between 1 and 120),
  exam_lookup_enabled boolean not null default false, -- feature flag: only with written college approval
  reports_enabled boolean not null default true,
  live_version int, -- the map version phones get now (campus.json points at it)
  created_at timestamptz not null default now()
);

create table public.campus_members (
  campus_id text not null references public.campuses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'publisher', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (campus_id, user_id)
);
create index campus_members_user on public.campus_members (user_id);

-- The Studio project (all floors, buildings, theme). version goes up by 1 on every save; a save
-- that was based on an older version is refused (someone else saved in between).
create table public.drafts (
  campus_id text primary key references public.campuses (id) on delete cascade,
  doc jsonb not null,
  version int not null default 1 check (version >= 1),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Every publish. The files themselves live in the public storage bucket "published" and never
-- change; rollback points campus.json at an older version's files again.
create table public.map_versions (
  campus_id text not null references public.campuses (id) on delete cascade,
  version int not null check (version >= 1),
  manifest jsonb not null, -- the campus.json of this version
  note text not null default '' check (length(note) <= 300),
  published_by uuid default auth.uid() references auth.users (id) on delete set null,
  published_at timestamptz not null default now(),
  primary key (campus_id, version)
);

-- Section timetables (public once published; the draft is for members).
create table public.timetables (
  campus_id text primary key references public.campuses (id) on delete cascade,
  data jsonb not null,
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Exam seating. Locked: no policies, no grants. Only exam_lookup (one student) and the publisher
-- functions below touch it. No names, no dates of birth: USN, a hashed college PIN, hall and seat.
create table public.exam_seats (
  campus_id text not null references public.campuses (id) on delete cascade,
  usn text not null check (usn ~ '^[A-Z0-9/-]{3,20}$'),
  pin_hash text not null,
  exam text not null default '' check (length(exam) <= 80),
  hall text not null check (length(hall) between 1 and 40),
  seat text not null check (length(seat) between 1 and 20),
  primary key (campus_id, usn)
);

-- Wrong tries and locks for exam_lookup and submit_report. Keys hold hashes, never raw IPs.
create table public.lookup_limits (
  key text primary key,
  fails int not null default 0,
  window_start timestamptz not null default now(),
  locked_until timestamptz
);

-- "Report wrong info" from visitors (anonymous; no IP or device stored).
create table public.reports (
  id bigint generated always as identity primary key,
  campus_id text not null references public.campuses (id) on delete cascade,
  floor_id text check (length(floor_id) <= 64),
  room_id text check (length(room_id) <= 64),
  message text not null check (length(message) between 3 and 500),
  status text not null default 'new' check (status in ('new', 'done', 'ignored')),
  created_at timestamptz not null default now()
);
create index reports_campus on public.reports (campus_id, created_at desc);

alter table public.campuses enable row level security;
alter table public.campus_members enable row level security;
alter table public.drafts enable row level security;
alter table public.map_versions enable row level security;
alter table public.timetables enable row level security;
alter table public.exam_seats enable row level security;
alter table public.lookup_limits enable row level security;
alter table public.reports enable row level security;

-- Defence in depth on top of RLS: visitors get no table rights at all, and the locked tables none
-- for signed-in users either.
revoke all on all tables in schema public from anon;
revoke all on public.exam_seats, public.lookup_limits from authenticated;

-- ─────────────────────────────────────────────────────────────
-- Roles
-- ─────────────────────────────────────────────────────────────

create function public.role_rank(r text) returns int
language sql immutable set search_path = '' as $$
  select case r when 'viewer' then 1 when 'editor' then 2 when 'publisher' then 3 when 'owner' then 4 else 0 end
$$;

-- Does the signed-in user have at least this role on the campus? (security definer so policies on
-- campus_members don't call themselves)
create function public.has_role(p_campus text, p_min text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.campus_members m
    where m.campus_id = p_campus and m.user_id = auth.uid()
      and public.role_rank(m.role) >= public.role_rank(p_min)
  )
$$;

-- ─────────────────────────────────────────────────────────────
-- Policies (anything not allowed here is refused)
-- ─────────────────────────────────────────────────────────────

create policy "members read their campus" on public.campuses
  for select to authenticated using (public.has_role(id, 'viewer'));
create policy "owners change their campus" on public.campuses
  for update to authenticated using (public.has_role(id, 'owner')) with check (public.has_role(id, 'owner'));

create policy "see own membership, owners see all" on public.campus_members
  for select to authenticated using (user_id = auth.uid() or public.has_role(campus_id, 'owner'));

create policy "members read the draft" on public.drafts
  for select to authenticated using (public.has_role(campus_id, 'viewer'));
create policy "editors create the draft" on public.drafts
  for insert to authenticated with check (public.has_role(campus_id, 'editor'));
create policy "editors save the draft" on public.drafts
  for update to authenticated using (public.has_role(campus_id, 'editor')) with check (public.has_role(campus_id, 'editor'));

create policy "members read versions" on public.map_versions
  for select to authenticated using (public.has_role(campus_id, 'viewer'));

create policy "members read the timetable" on public.timetables
  for select to authenticated using (public.has_role(campus_id, 'viewer'));
create policy "editors create the timetable" on public.timetables
  for insert to authenticated with check (public.has_role(campus_id, 'editor'));
create policy "editors change the timetable" on public.timetables
  for update to authenticated using (public.has_role(campus_id, 'editor')) with check (public.has_role(campus_id, 'editor'));

create policy "members read reports" on public.reports
  for select to authenticated using (public.has_role(campus_id, 'viewer'));
create policy "editors mark reports" on public.reports
  for update to authenticated using (public.has_role(campus_id, 'editor')) with check (public.has_role(campus_id, 'editor'));
create policy "editors delete reports" on public.reports
  for delete to authenticated using (public.has_role(campus_id, 'editor'));

-- ─────────────────────────────────────────────────────────────
-- Functions for signed-in Studio users
-- ─────────────────────────────────────────────────────────────

-- New campus; the caller becomes its owner.
create function public.create_campus(p_id text, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if (select count(*) from public.campus_members where user_id = auth.uid() and role = 'owner') >= 5 then
    raise exception 'You already own 5 campuses' using errcode = '42501';
  end if;
  insert into public.campuses (id, name) values (p_id, p_name);
  insert into public.campus_members (campus_id, user_id, role) values (p_id, auth.uid(), 'owner');
end $$;

-- Owners add a person who already has a Studio account (Authentication → Users → Invite).
create function public.set_member(p_campus text, p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can change the team' using errcode = '42501'; end if;
  if p_role not in ('owner', 'publisher', 'editor', 'viewer') then raise exception 'Unknown role %', p_role; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'No Studio account with that email yet. Invite them in Supabase first.'; end if;
  if uid = auth.uid() and p_role <> 'owner' then raise exception 'You can''t remove your own owner role'; end if;
  insert into public.campus_members (campus_id, user_id, role) values (p_campus, uid, p_role)
  on conflict (campus_id, user_id) do update set role = excluded.role;
end $$;

create function public.remove_member(p_campus text, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can change the team' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You can''t remove yourself'; end if;
  delete from public.campus_members where campus_id = p_campus and user_id = p_user;
end $$;

-- The team with email addresses (owners only).
create function public.list_members(p_campus text) returns table (user_id uuid, email text, role text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'owner') then raise exception 'Only the owner can see the team' using errcode = '42501'; end if;
  return query
    select m.user_id, u.email::text, m.role from public.campus_members m join auth.users u on u.id = m.user_id
    where m.campus_id = p_campus order by public.role_rank(m.role) desc, u.email;
end $$;

-- Save the draft only if nobody saved since we loaded it (p_expected = the version we loaded, 0 for
-- the first save). Returns the new version; raises 'draft_conflict' otherwise.
create function public.save_draft(p_campus text, p_doc jsonb, p_expected int) returns int
language plpgsql security invoker set search_path = '' as $$
declare v int;
begin
  if not public.has_role(p_campus, 'editor') then raise exception 'You can''t edit this campus' using errcode = '42501'; end if;
  if p_expected = 0 then
    insert into public.drafts (campus_id, doc, version, updated_by) values (p_campus, p_doc, 1, auth.uid())
    on conflict (campus_id) do nothing returning version into v;
  else
    update public.drafts set doc = p_doc, version = version + 1, updated_by = auth.uid(), updated_at = now()
    where campus_id = p_campus and version = p_expected returning version into v;
  end if;
  if v is null then
    select version into v from public.drafts where campus_id = p_campus;
    raise exception 'draft_conflict' using errcode = 'P0001', detail = coalesce(v, 0)::text,
      hint = 'Someone else saved this campus after you opened it.';
  end if;
  return v;
end $$;

-- Record a publish after its files are uploaded (before campus.json is replaced). The version must be
-- the next one; two publishers at once can't both get it.
create function public.record_publish(p_campus text, p_version int, p_manifest jsonb, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers can publish' using errcode = '42501'; end if;
  if p_version <> coalesce((select max(version) from public.map_versions where campus_id = p_campus), 0) + 1 then
    raise exception 'version_taken' using hint = 'Someone else published just now. Try again.';
  end if;
  if (p_manifest ->> 'campusId') is distinct from p_campus or (p_manifest ->> 'mapVersion')::int is distinct from p_version then
    raise exception 'The manifest doesn''t match this campus and version';
  end if;
  insert into public.map_versions (campus_id, version, manifest, note, published_by) values (p_campus, p_version, p_manifest, coalesce(p_note, ''), auth.uid());
  update public.campuses set live_version = p_version where id = p_campus;
end $$;

-- Rollback (or roll forward): make an earlier version live again. Returns its campus.json to upload.
create function public.set_live_version(p_campus text, p_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m jsonb;
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers can publish' using errcode = '42501'; end if;
  select manifest into m from public.map_versions where campus_id = p_campus and version = p_version;
  if m is null then raise exception 'No version %', p_version; end if;
  update public.campuses set live_version = p_version where id = p_campus;
  return m;
end $$;

-- Exam seating upload, in batches (a CSV of thousands of rows is sent 200 rows at a time).
-- p_rows: [{ "usn": "1AB21CS001", "pin": "4821", "hall": "Hall 2", "seat": "B14", "exam": "" }]
create function public.import_exam_seats(p_campus text, p_rows jsonb, p_replace boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers can upload exam seating' using errcode = '42501'; end if;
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

create function public.exam_seat_count(p_campus text) returns int
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers' using errcode = '42501'; end if;
  return (select count(*) from public.exam_seats where campus_id = p_campus);
end $$;

create function public.clear_exam_seats(p_campus text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'publisher') then raise exception 'Only publishers' using errcode = '42501'; end if;
  delete from public.exam_seats where campus_id = p_campus;
end $$;

-- ─────────────────────────────────────────────────────────────
-- Functions for visitors (no login), rate limited
-- ─────────────────────────────────────────────────────────────

-- A hash of the caller's address (from the request headers PostgREST passes in), never the address.
create function public.client_key() returns text
language sql stable set search_path = '' as $$
  select encode(extensions.digest(coalesce(
    nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
    split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1),
    'unknown'), 'sha256'), 'hex')
$$;

-- Seconds until the key may try again (0 = not locked).
create function public.locked_for(p_key text) returns int
language sql stable set search_path = '' as $$
  select coalesce((
    select ceil(extract(epoch from (l.locked_until - now())))::int
    from public.lookup_limits l where l.key = p_key and l.locked_until > now()
  ), 0)
$$;

-- One wrong try. After p_max wrong tries within p_window the key is locked for p_window.
-- Returns the tries left (0 = now locked).
create function public.note_failure(p_key text, p_max int, p_window interval) returns int
language plpgsql set search_path = '' as $$
declare f int;
begin
  insert into public.lookup_limits as l (key, fails, window_start) values (p_key, 1, now())
  on conflict (key) do update set
    fails = case when l.window_start < now() - p_window then 1 else l.fails + 1 end,
    window_start = case when l.window_start < now() - p_window then now() else l.window_start end
  returning fails into f;
  if f >= p_max then
    update public.lookup_limits set locked_until = now() + p_window, fails = 0, window_start = now() where key = p_key;
    return 0;
  end if;
  return p_max - f;
end $$;

-- Exam hall and seat for ONE student: USN + college PIN. 5 wrong tries for a USN lock it for 15
-- minutes (also with the right PIN); 60 wrong tries from one address (a whole campus Wi-Fi can share
-- one) lock that address for an hour.
-- Returns { status: ok | wrong | locked | off, hall?, seat?, exam?, triesLeft?, retryAfter? }.
create function public.exam_lookup(p_campus text, p_usn text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u text := upper(regexp_replace(coalesce(p_usn, ''), '\s', '', 'g'));
  k_usn text := 'exam:usn:' || coalesce(p_campus, '') || ':' || encode(extensions.digest(u, 'sha256'), 'hex');
  k_ip text := 'exam:ip:' || coalesce(p_campus, '') || ':' || public.client_key();
  wait int;
  rec record;
  left_usn int;
  left_ip int;
begin
  if not exists (select 1 from public.campuses c where c.id = p_campus and c.exam_lookup_enabled) then
    return jsonb_build_object('status', 'off');
  end if;
  wait := greatest(public.locked_for(k_usn), public.locked_for(k_ip));
  if wait > 0 then return jsonb_build_object('status', 'locked', 'retryAfter', wait); end if;
  select s.pin_hash, s.hall, s.seat, s.exam into rec from public.exam_seats s where s.campus_id = p_campus and s.usn = u;
  if rec.pin_hash is not null and length(coalesce(p_pin, '')) between 1 and 64
     and rec.pin_hash = extensions.crypt(p_pin, rec.pin_hash) then
    delete from public.lookup_limits where key = k_usn;
    return jsonb_build_object('status', 'ok', 'hall', rec.hall, 'seat', rec.seat, 'exam', rec.exam);
  end if;
  if rec.pin_hash is null then perform extensions.crypt(coalesce(p_pin, ''), extensions.gen_salt('bf', 6)); end if; -- same time for unknown USNs
  left_usn := public.note_failure(k_usn, 5, interval '15 minutes');
  left_ip := public.note_failure(k_ip, 60, interval '1 hour');
  if least(left_usn, left_ip) = 0 then
    return jsonb_build_object('status', 'locked', 'retryAfter', greatest(public.locked_for(k_usn), public.locked_for(k_ip)));
  end if;
  return jsonb_build_object('status', 'wrong', 'triesLeft', least(left_usn, left_ip));
end $$;

-- Anonymous "report wrong info". At most 10 reports an hour from one address.
create function public.submit_report(p_campus text, p_floor text, p_room text, p_message text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text := 'report:' || public.client_key();
begin
  if not exists (select 1 from public.campuses c where c.id = p_campus and c.reports_enabled) then
    return jsonb_build_object('status', 'off');
  end if;
  if length(trim(coalesce(p_message, ''))) not between 3 and 500 then return jsonb_build_object('status', 'invalid'); end if;
  if public.locked_for(k) > 0 then return jsonb_build_object('status', 'locked', 'retryAfter', public.locked_for(k)); end if;
  perform public.note_failure(k, 10, interval '1 hour'); -- every report counts towards the limit
  insert into public.reports (campus_id, floor_id, room_id, message)
  values (p_campus, left(p_floor, 64), left(p_room, 64), trim(p_message));
  return jsonb_build_object('status', 'ok');
end $$;

-- Who may call which function (Supabase lets everyone call new functions by default).
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.exam_lookup(text, text, text), public.submit_report(text, text, text, text) to anon, authenticated;
grant execute on function
  public.role_rank(text), public.has_role(text, text), public.create_campus(text, text), public.set_member(text, text, text),
  public.remove_member(text, uuid), public.list_members(text), public.save_draft(text, jsonb, int),
  public.record_publish(text, int, jsonb, text), public.set_live_version(text, int), public.import_exam_seats(text, jsonb, boolean),
  public.exam_seat_count(text), public.clear_exam_seats(text)
  to authenticated;

-- ─────────────────────────────────────────────────────────────
-- Storage: published files (public) and floor plan images (private)
-- Paths always start with the campus id: "<campusId>/B1-F2.v3.json", "<campusId>/B1-F2.png".
-- ─────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('published', 'published', true, 5242880, array['application/json']),
  ('blueprints', 'blueprints', false, 20971520, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- Anyone can download published files by their public URL (that needs no policy). Listing the
-- bucket and every write is for the campus's publishers only; nothing is ever deleted (rollback).
create policy "publishers see published files" on storage.objects
  for select to authenticated using (bucket_id = 'published' and public.has_role((storage.foldername(name))[1], 'publisher'));
create policy "publishers add published files" on storage.objects
  for insert to authenticated with check (bucket_id = 'published' and public.has_role((storage.foldername(name))[1], 'publisher'));
create policy "publishers replace published files" on storage.objects
  for update to authenticated using (bucket_id = 'published' and public.has_role((storage.foldername(name))[1], 'publisher'))
  with check (bucket_id = 'published' and public.has_role((storage.foldername(name))[1], 'publisher'));

create policy "members see plans" on storage.objects
  for select to authenticated using (bucket_id = 'blueprints' and public.has_role((storage.foldername(name))[1], 'viewer'));
create policy "editors add plans" on storage.objects
  for insert to authenticated with check (bucket_id = 'blueprints' and public.has_role((storage.foldername(name))[1], 'editor'));
create policy "editors replace plans" on storage.objects
  for update to authenticated using (bucket_id = 'blueprints' and public.has_role((storage.foldername(name))[1], 'editor'))
  with check (bucket_id = 'blueprints' and public.has_role((storage.foldername(name))[1], 'editor'));
create policy "editors remove plans" on storage.objects
  for delete to authenticated using (bucket_id = 'blueprints' and public.has_role((storage.foldername(name))[1], 'editor'));
