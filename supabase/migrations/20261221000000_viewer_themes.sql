-- Themes for viewers (step 14): which looks visitors may pick on their phone, the default look, the
-- "follow the phone's light/dark setting" pair and "keep campus brand".
--
-- The settings live in the Studio draft (doc.project.viewerThemes) and are published in campus.json like
-- the rest of the map. Editors save drafts too (and may make and edit custom looks in
-- doc.project.customThemes), so the rule "only owners and publishers change what visitors may pick" is
-- enforced here, on every write to a draft: a draft whose viewerThemes differ from the saved one is
-- refused unless the person is a publisher or owner of that campus. Every change is written to the
-- change history (activity, kind 'viewer_themes', with the custom looks' names for the history text).
--
-- Run once in the Supabase SQL editor, after 20261220000000_guidance_modes.sql.

create function public.guard_viewer_themes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before jsonb := case when tg_op = 'UPDATE' then old.doc #> '{project,viewerThemes}' end;
  after jsonb := new.doc #> '{project,viewerThemes}';
  names jsonb;
begin
  if before is not distinct from after then return new; end if;
  -- The database owner (SQL editor, restores by hand) has no user id: allowed, not logged.
  if auth.uid() is null then return new; end if;
  if not public.has_role(new.campus_id, 'publisher') then
    raise exception 'viewer_themes_locked' using errcode = '42501',
      hint = 'Only owners and publishers can change which looks visitors may pick.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c ->> 'id', 'name', c ->> 'name')), '[]'::jsonb)
    into names
    from jsonb_array_elements(case when jsonb_typeof(new.doc #> '{project,customThemes}') = 'array' then new.doc #> '{project,customThemes}' else '[]'::jsonb end) as c;
  perform public.log_activity(new.campus_id, 'viewer_themes',
    jsonb_build_object('before', coalesce(before, 'null'::jsonb), 'after', coalesce(after, 'null'::jsonb), 'custom', names));
  return new;
end $$;

revoke all on function public.guard_viewer_themes() from public, anon, authenticated;

create trigger drafts_guard_viewer_themes
  before insert or update of doc on public.drafts
  for each row execute function public.guard_viewer_themes();
