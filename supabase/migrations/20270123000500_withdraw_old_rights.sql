-- MIG-176 (V2.3.7): old rights that only kept the way back to 2.3.5 open (DR-545). Nothing the present application or 2.3.6 does uses them.
--
--   The server's key no longer writes secret badges and no longer calls the two functions that revoke and reactivate them: since MIG-157 whoever acts does it
--   on their own session, and the database asks for their permission. It still reads the table to award badges.
--   Venues and groups are deleted only by public.delete_unused_venue and public.delete_group, which check what uses them (MIG-162, MIG-163).
--
-- Compatibility: 2.3.6 and later. A rollback to 2.3.5 is over: there, deleting a venue or a group and every change of a secret badge would be refused.
-- Rollback: give the rights and the two policies back as in the baseline, and private.require_badge_revoker as in MIG-157.
begin;
set local lock_timeout = '5s';

revoke insert, update, delete on table public.secret_badge_definitions from service_role;
revoke all on function public.revoke_secret_badge(uuid, text, integer, integer) from service_role;
revoke all on function public.reactivate_secret_badge(uuid, text) from service_role;

create or replace function private.require_badge_revoker()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('badges.revoke');
end;
$$;

drop policy venues_delete_admins on public.venues;
drop policy show_series_delete_admins on public.show_series;
revoke delete on table public.venues, public.show_series from authenticated;

-- Carriage-return guard (DR-144). Every incremental migration ends with this block, unchanged, just before its `commit;`.
-- It refuses the whole migration if a function this transaction created or replaced holds a carriage return: from a file
-- saved with CRLF endings, or from a paste into the SQL editor (how MIG-061 reached V2 Prod, DR-336). Functions written
-- by earlier transactions are not looked at.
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
