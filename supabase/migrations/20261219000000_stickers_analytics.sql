-- Stickers and analytics (step 11): anonymous usage events from phones, read back only as daily counts
-- by the campus's own team; and statuses with a staff note for the "report wrong info" inbox.
--
-- What an event holds (nothing else exists to fill): its kind, the day (no time), and only what that kind
-- needs: the sticker scanned, the floor, the room picked or headed for, a cleaned search term that found
-- nothing, or AR drift in metres. No user, device, session, address or time of day: the address is used
-- only, hashed, for the rate limit in lookup_limits (as for reports), never stored with the events.
--
-- Visitors (anon) can't touch the table: log_events() checks and inserts (50 events a call, 600 calls an
-- hour from one address, 100 000 events a day per campus). Campus members read daily counts through
-- event_summary(); no one reads single rows through the API. Run once in the SQL editor, after the others.

-- ─────────────────────────────────────────────────────────────
-- Events
-- ─────────────────────────────────────────────────────────────
alter table public.campuses add column analytics_enabled boolean not null default true; -- owners can turn it off
grant update (analytics_enabled) on public.campuses to authenticated; -- policy "owners change their campus"

create table public.events (
  id bigint generated always as identity primary key,
  campus_id text not null references public.campuses (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('scan', 'search', 'search_fail', 'route_start', 'arrive', 'lost', 'ar_drift')),
  sticker text check (sticker ~ '^[a-z0-9]{4,12}$'),
  floor_id text check (floor_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  room_id text check (room_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  term text check (length(term) between 2 and 60),
  value real check (value between 0 and 1000)
);
create index events_campus_day on public.events (campus_id, day);
alter table public.events enable row level security; -- and no policies: no one reads or writes rows directly
revoke all on public.events from public, anon, authenticated;

-- A search term the database is willing to keep (the phone cleans it the same way first): lower case,
-- 2–60 characters, no email or web address, no run of 5+ digits (phone or roll numbers), no student number.
create function public.clean_term(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when t is null or length(t) < 2 then null
    when t ~ '@|https?:|www\.|\.(com|in|org|edu|net)\y' then null
    when length(regexp_replace(t, '[^0-9]', '', 'g')) >= 5 and t ~ '[0-9][0-9 -]{3,}[0-9]' then null
    when replace(t, ' ', '') ~ '[0-9][a-z]{2}[0-9]{2}[a-z]{2,3}[0-9]{3}' then null
    when t !~ '[[:alnum:]]' then null
    else left(t, 60)
  end
  from (select lower(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'))) as t) x
$$;

-- Phones send queued events in batches. Returns { status: ok, saved, skipped } | { status: off } |
-- { status: locked, retryAfter }. Events that break a rule are skipped, never stored.
create function public.log_events(p_campus text, p_events jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k text := 'events:' || public.client_key();
  e jsonb;
  saved int := 0;
  skipped int := 0;
  d date;
  t text;
  today int;
begin
  if not exists (select 1 from public.campuses c where c.id = p_campus and c.analytics_enabled) then
    return jsonb_build_object('status', 'off');
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) > 50 then
    return jsonb_build_object('status', 'invalid');
  end if;
  if public.locked_for(k) > 0 then return jsonb_build_object('status', 'locked', 'retryAfter', public.locked_for(k)); end if;
  perform public.note_failure(k, 600, interval '1 hour'); -- every call counts
  select count(*) into today from public.events where campus_id = p_campus and day = current_date;
  for e in select * from jsonb_array_elements(p_events) loop
    begin
      d := case when e ->> 'day' ~ '^\d{4}-\d{2}-\d{2}$' then (e ->> 'day')::date end; -- a day, never a time
      t := case when e ->> 'kind' = 'search_fail' then public.clean_term(e ->> 'term') end;
      if today + saved >= 100000
         or d not between current_date - 30 and current_date + 1
         or (e ->> 'kind' = 'search_fail' and t is null)
         or (e ->> 'kind' = 'ar_drift' and jsonb_typeof(e -> 'value') is distinct from 'number')
         or exists (select 1 from jsonb_object_keys(e) key where key not in ('kind', 'day', 'sticker', 'floor', 'room', 'term', 'value')) then
        skipped := skipped + 1;
        continue;
      end if;
      insert into public.events (campus_id, day, kind, sticker, floor_id, room_id, term, value)
      values (p_campus, d, e ->> 'kind', lower(e ->> 'sticker'), e ->> 'floor', e ->> 'room', t,
              case when e ->> 'kind' = 'ar_drift' then abs((e ->> 'value')::real) end);
      saved := saved + 1;
    exception when others then -- a broken field (bad date, wrong kind, too long): skip that event
      skipped := skipped + 1;
    end;
  end loop;
  if random() < 0.01 then delete from public.events where campus_id = p_campus and day < current_date - 400; end if; -- keep about a year
  return jsonb_build_object('status', 'ok', 'saved', saved, 'skipped', skipped);
end $$;

-- Daily counts for the Studio dashboard (any member of the campus; at most 400 days at a time).
create function public.event_summary(p_campus text, p_from date, p_to date)
returns table (day date, kind text, sticker text, floor_id text, room_id text, term text, n int, value_sum real)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(p_campus, 'viewer') then raise exception 'You''re not on this campus''s team' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Choose at most 400 days' using errcode = '22023'; end if;
  return query
    select e.day, e.kind, e.sticker, e.floor_id, e.room_id, e.term, count(*)::int, sum(e.value)::real
    from public.events e
    where e.campus_id = p_campus and e.day between p_from and p_to
    group by e.day, e.kind, e.sticker, e.floor_id, e.room_id, e.term
    order by e.day;
end $$;

-- ─────────────────────────────────────────────────────────────
-- Reports inbox: new → seen ("looking into it") → done / ignored, with a note for the team
-- ─────────────────────────────────────────────────────────────
alter table public.reports drop constraint reports_status_check;
alter table public.reports
  add constraint reports_status_check check (status in ('new', 'seen', 'done', 'ignored')),
  add column note text check (length(note) <= 500),
  add column updated_at timestamptz,
  add column updated_by uuid references auth.users (id) on delete set null;

-- Who changed a report and when is filled in here, never by the browser.
create function public.report_touched() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
create trigger reports_touched before update on public.reports for each row execute function public.report_touched();
grant update (status, note) on public.reports to authenticated; -- policy "editors mark reports"

-- ─────────────────────────────────────────────────────────────
-- Who may call what
-- ─────────────────────────────────────────────────────────────
revoke execute on function public.clean_term(text), public.log_events(text, jsonb), public.event_summary(text, date, date), public.report_touched() from public, anon, authenticated;
grant execute on function public.log_events(text, jsonb) to anon, authenticated;
grant execute on function public.event_summary(text, date, date) to authenticated;
