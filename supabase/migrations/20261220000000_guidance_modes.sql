-- Guidance modes (step 13): which phones get AR and the Camera guide, per campus, building and floor.
--
-- The settings live in the Studio draft (doc.project.guidance) and are published in campus.json like
-- the rest of the map. Editors save drafts too, so the rule "only owners and publishers can change the
-- guidance modes" is enforced here, on every write to a draft (save_draft and anything else): a draft
-- whose guidance differs from the saved one is refused unless the person is a publisher or owner of
-- that campus. Every change is written to the change history (activity, kind 'guidance').
--
-- Run once in the Supabase SQL editor, after 20261219000000_stickers_analytics.sql.

create function public.guard_guidance() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before jsonb := case when tg_op = 'UPDATE' then old.doc #> '{project,guidance}' end;
  after jsonb := new.doc #> '{project,guidance}';
begin
  if before is not distinct from after then return new; end if;
  -- The database owner (SQL editor, restores by hand) has no user id: allowed, not logged.
  if auth.uid() is null then return new; end if;
  if not public.has_role(new.campus_id, 'publisher') then
    raise exception 'guidance_locked' using errcode = '42501',
      hint = 'Only owners and publishers can change the guidance modes (AR and Camera guide).';
  end if;
  perform public.log_activity(new.campus_id, 'guidance',
    jsonb_build_object('before', coalesce(before, 'null'::jsonb), 'after', coalesce(after, 'null'::jsonb)));
  return new;
end $$;

revoke all on function public.guard_guidance() from public, anon, authenticated;

create trigger drafts_guard_guidance
  before insert or update of doc on public.drafts
  for each row execute function public.guard_guidance();
