-- Show Tracker V2 · account completion checklist dismissal (FT-0018)
--
-- The optional checklist on Home lists a member's genuinely unfinished, optional account items (profile photo, bio, a tracked
-- artist). It never blocks anything, and a member can close it for good. Closing it is stored with the account, not in the
-- browser, so it stays closed on every device.
--
-- 1. public.member_preferences.account_checklist_dismissed_at: when the member closed the checklist. Null: still offered.
--    Owner-only like the rest of the table (RLS). The unfinished items themselves are never stored: they are read from the
--    profile and tracked artists each time, so there is nothing to keep in step.
-- 2. public.dismiss_my_account_checklist(): the member saves their own dismissal (SECURITY INVOKER, as
--    set_my_attendance_name_sharing). Idempotent: the first dismissal time is kept.
--
-- Every object is revoked from PUBLIC and the API roles before its minimal grant (DATABASE §2, DEC-081).
--
-- Compatibility: the application in production does not read the column or call the function, so it keeps working. The column
-- has no default and no existing writer names it.

-- One transaction: a failure leaves nothing applied.
begin;

alter table public.member_preferences
  add column account_checklist_dismissed_at timestamp with time zone;
comment on column public.member_preferences.account_checklist_dismissed_at is
  'When the member closed the optional account checklist on Home (FT-0018). Null: still offered. Written only by the member, through public.dismiss_my_account_checklist().';

grant insert (account_checklist_dismissed_at), update (account_checklist_dismissed_at)
  on table public.member_preferences to authenticated;

create function public.dismiss_my_account_checklist()
returns timestamp with time zone
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_saved timestamp with time zone;
begin
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, account_checklist_dismissed_at)
  values ((select auth.uid()), now())
  on conflict (user_id) do update
    set account_checklist_dismissed_at = coalesce(m.account_checklist_dismissed_at, excluded.account_checklist_dismissed_at)
  returning m.account_checklist_dismissed_at into v_saved;
  return v_saved;
end;
$$;
comment on function public.dismiss_my_account_checklist() is
  'Records that the caller closed the optional account checklist (FT-0018) and returns when. SECURITY INVOKER: grants and RLS apply.';

revoke all on function public.dismiss_my_account_checklist() from public, anon, authenticated, service_role;
grant execute on function public.dismiss_my_account_checklist() to authenticated;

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
