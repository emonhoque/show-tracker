-- MIG-112 (V2.2.1): a member may leave the "Show Tracker" name off the images they export (FT-0388).
--
-- The Tally mark stays. The choice is a private preference like the others in member_preferences; a missing row means the name is
-- written. Compatibility: the previous application does not read the column. Rollback: drop the function and the column.
begin;

alter table public.member_preferences add column export_brand_name boolean default true not null;
comment on column public.member_preferences.export_brand_name is
  'Whether images the member exports carry the "Show Tracker" name beside the Tally mark (FT-0388). True unless the member turns it off.';
grant insert (export_brand_name), update (export_brand_name) on table public.member_preferences to authenticated;

create function public.set_my_export_brand_name(p_show boolean)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_saved boolean;
begin
  if p_show is null then
    raise exception 'Choose whether the name is shown' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, export_brand_name)
  values ((select auth.uid()), p_show)
  on conflict (user_id) do update set export_brand_name = excluded.export_brand_name
  returning m.export_brand_name into v_saved;
  return v_saved;
end;
$$;
comment on function public.set_my_export_brand_name(boolean) is
  'Saves the caller''s own export_brand_name preference. SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.set_my_export_brand_name(boolean) from public, anon, service_role;
grant execute on function public.set_my_export_brand_name(boolean) to authenticated;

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
