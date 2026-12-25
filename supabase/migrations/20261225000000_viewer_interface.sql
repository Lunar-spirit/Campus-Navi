-- Interface for viewers (step 17): layouts, density, which optional elements show, buttons, text size,
-- sheet height and fading controls.
--
-- The settings live in the Studio draft (doc.project.viewerInterface) and are published in campus.json like
-- the rest of the map. Editors save drafts too, so the rule "only owners and publishers change what viewers
-- see" is enforced here, on every write to a draft: a draft whose viewerInterface differs from the saved one
-- is refused unless the person is a publisher or owner of that campus. Every change is written to the change
-- history (activity, kind 'viewer_interface').
--
-- Run once in the Supabase SQL editor, after 20261221000000_viewer_themes.sql.

create function public.guard_viewer_interface() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before jsonb := case when tg_op = 'UPDATE' then old.doc #> '{project,viewerInterface}' end;
  after jsonb := new.doc #> '{project,viewerInterface}';
begin
  if before is not distinct from after then return new; end if;
  -- The database owner (SQL editor, restores by hand) has no user id: allowed, not logged.
  if auth.uid() is null then return new; end if;
  if not public.has_role(new.campus_id, 'publisher') then
    raise exception 'viewer_interface_locked' using errcode = '42501',
      hint = 'Only owners and publishers can change the interface visitors see.';
  end if;
  perform public.log_activity(new.campus_id, 'viewer_interface',
    jsonb_build_object('before', coalesce(before, 'null'::jsonb), 'after', coalesce(after, 'null'::jsonb)));
  return new;
end $$;

revoke all on function public.guard_viewer_interface() from public, anon, authenticated;

create trigger drafts_guard_viewer_interface
  before insert or update of doc on public.drafts
  for each row execute function public.guard_viewer_interface();
