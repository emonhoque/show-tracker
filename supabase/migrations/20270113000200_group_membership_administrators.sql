-- MIG-143 (V2.3.2): only administrators change which group an existing show is in (FT-0162).
--
-- Why: a show's group decides what a festival, tour or series counts, lists and opens in Festival Mode for everybody, so adding an existing show
-- to a group, moving it to another one or taking it out is an administrator's decision. Every route already asks for one; this makes it hold for any
-- write, also a direct one through the Data API, and inside save_show, save_show_checked and save_show_details, which run as the caller.
--
-- What does not change: a member still adds a new show, with or without a group, and still edits every other field of a show, also of one in a
-- group (a save that names the group the show already has changes nothing and is let through). Policies and grants stay as they are.
--
-- Who is let through: an administrator, and a write with no signed-in person behind it (the service role, a migration, the SQL editor). Deleting a
-- group sets the group of its shows to null as that administrator; members cannot delete groups.
--
-- Compatibility: additive, no row is changed. The previous application gets a refusal with the message below where a member moves a show.
-- Rollback: drop trigger shows_group_administrators on public.shows; drop function private.require_group_administrator();
begin;

create function private.require_group_administrator()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is not null and not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change the group of an existing show.', hint = 'group_administrators';
  end if;
  return new;
end;
$function$;
comment on function private.require_group_administrator() is
  'MIG-143 (FT-0162): refuses a signed-in person who is not an administrator when the group of an existing show would change.';
revoke all on function private.require_group_administrator() from public, anon, authenticated, service_role;

create trigger shows_group_administrators
  before update of series_id on public.shows
  for each row when (old.series_id is distinct from new.series_id)
  execute function private.require_group_administrator();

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
