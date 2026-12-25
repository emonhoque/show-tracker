-- Show Tracker V2 · attendance-name sharing preference (FT-0305, shared with FT-0306)
--
-- A member may keep their name out of anything that names who is going or who went: the optional names on a show image
-- (FT-0305) and the Discord reminder (FT-0306). Members are included unless they opt out, so the stored default is "share".
--
-- 1. public.member_preferences.share_attendance_names: the member's own choice, owner-only like the rest of the table (RLS).
-- 2. public.set_my_attendance_name_sharing(boolean): the member saves their own choice (SECURITY INVOKER, as
--    set_my_expense_visibility).
-- 3. public.show_attendance_public_summary: the ONE place the opt-out is applied. A view with one row per show that has a
--    Going member: going_count (every active member who is Going, anonymously, opt-outs included) and shared_names (display
--    names in RSVP order, without members who opted out). Unclaimed historical names (no account) and accounts that are no
--    longer active are in neither. It is evaluated whenever it is read, so a changed preference applies at once. A show with
--    nobody Going has no row. It runs with its owner's rights (it is NOT security_invoker) because member_preferences is
--    owner-only and the Discord bot service reads it as service_role: the only grant is SELECT to service_role, nothing to
--    anon, authenticated or PUBLIC. A filter on show_id reaches the show's RSVP rows (idx_rsvps_show_status).
-- 4. public.show_attendee_summary(uuid): what members' own sessions call (show images): the same two figures for one show,
--    always one row (0 and an empty list when nobody is Going). It reads the view, so the two cannot disagree. SECURITY
--    DEFINER for the same reason; it checks private.is_member() inside, has a fixed search_path and takes one show id. It
--    returns the bare count and the shared display names: no identifier and no choice, so a caller learns how many Going
--    members keep their name out (going_count minus the names), never which.
--
-- Every object is revoked from PUBLIC and the API roles before its minimal grant (DATABASE §2, DEC-081).
--
-- Compatibility: the application in production does not read the column or call either function, so it keeps working. The
-- column has a default and no existing writer names it.

-- One transaction: a failure leaves nothing applied.
begin;

alter table public.member_preferences
  add column share_attendance_names boolean not null default true;
comment on column public.member_preferences.share_attendance_names is
  'Whether the member''s name may be shown outside the application as going to, or having been at, a show (show images, Discord reminders). True unless the member opts out. Enforced by public.show_attendance_public_summary.';

grant insert (share_attendance_names), update (share_attendance_names)
  on table public.member_preferences to authenticated;

create function public.set_my_attendance_name_sharing(p_share boolean)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_saved boolean;
begin
  if p_share is null then
    raise exception 'Choose whether your name may be shared' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, share_attendance_names)
  values ((select auth.uid()), p_share)
  on conflict (user_id) do update set share_attendance_names = excluded.share_attendance_names
  returning m.share_attendance_names into v_saved;
  return v_saved;
end;
$$;
comment on function public.set_my_attendance_name_sharing(p_share boolean) is
  'Saves the caller''s own share_attendance_names preference. SECURITY INVOKER: grants and RLS apply.';

create view public.show_attendance_public_summary with (security_invoker = false) as
select r.show_id,
       count(*)::integer as going_count,
       coalesce(array_agg(p.display_name order by r.updated_at nulls last, r.id)
                  filter (where coalesce(m.share_attendance_names, true)), '{}'::text[]) as shared_names
  from public.rsvps r
  join public.profiles p on p.id = r.user_id
  left join public.member_preferences m on m.user_id = r.user_id
 -- Going is the single definition of attendance (DEC-117): for a past show it is who went.
 where r.status = 'going'
   and r.user_id is not null
   -- The activity test of private.account_is_active(), written out: a function called by a view is checked against whoever
   -- reads the view, and the bot's role must not be given that function. Keep the two in step (tested).
   and not exists (select 1 from auth.users u where u.id = r.user_id and u.banned_until > statement_timestamp())
   and not exists (select 1 from private.account_consolidations c
                    where c.secondary_sha256 = encode(sha256(convert_to(r.user_id::text, 'UTF8')), 'hex'))
 group by r.show_id;
comment on view public.show_attendance_public_summary is
  'Going members per show, for the Discord bot service: going_count counts every active Going member anonymously; shared_names lists display names in RSVP order without members who opted out (member_preferences.share_attendance_names). Evaluated at read time. Owner-rights view (member_preferences is owner-only): service_role select only.';

create function public.show_attendee_summary(p_show_id uuid)
returns table (going_count integer, shared_names text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_member()) then
    raise exception 'Only members can read who is going' using errcode = '42501';
  end if;
  return query
  select coalesce(max(s.going_count), 0), coalesce(max(s.shared_names), '{}'::text[])
    from public.show_attendance_public_summary s
   where s.show_id = p_show_id;
end;
$$;
comment on function public.show_attendee_summary(p_show_id uuid) is
  'For one show: how many active members are Going (opt-outs counted anonymously) and the display names of those who share their name, in RSVP order: the row of public.show_attendance_public_summary, or 0 and an empty list. SECURITY DEFINER: member_preferences is owner-only. Members only.';

revoke all on table public.show_attendance_public_summary from public, anon, authenticated, service_role;
grant select on table public.show_attendance_public_summary to service_role;

revoke all on function public.set_my_attendance_name_sharing(p_share boolean),
  public.show_attendee_summary(p_show_id uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.set_my_attendance_name_sharing(p_share boolean),
  public.show_attendee_summary(p_show_id uuid)
  to authenticated;

do $guard$
declare
  v_functions text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into v_functions
    from pg_catalog.pg_proc p
   where p.xmin = pg_catalog.pg_current_xact_id()::xid
     and position(pg_catalog.chr(13) in p.prosrc) > 0;
  if v_functions is not null then
    raise exception 'carriage returns in function bodies, nothing was applied: %', v_functions;
  end if;
end;
$guard$;

commit;
