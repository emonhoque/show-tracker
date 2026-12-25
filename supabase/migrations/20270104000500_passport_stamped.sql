-- MIG-114 (V2.2.1): the Passport stamps a member has already watched being pressed are kept on their account (FT-0381, DEC-892).
--
-- Until now the record was kept in one browser and removed at sign-out. It decides only what is animated. Null or empty means
-- every stamp is still to be pressed, so members who opened the Passport in 2.2.0 see it once more. Compatibility: the previous
-- application does not read the column. Rollback: drop the function and the column.
begin;

alter table public.member_preferences add column passport_stamped text[];
alter table public.member_preferences add constraint member_preferences_passport_stamped_size
  check (passport_stamped is null or cardinality(passport_stamped) <= 5000);
comment on column public.member_preferences.passport_stamped is
  'Venue keys whose Passport stamp the member has seen pressed (FT-0381). Only decides what is animated.';
grant insert (passport_stamped), update (passport_stamped) on table public.member_preferences to authenticated;

create function public.add_my_passport_stamps(p_keys text[])
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_keys text[];
begin
  if p_keys is null or cardinality(p_keys) not between 1 and 500
     or exists (select 1 from unnest(p_keys) k(key) where k.key is null or char_length(k.key) not between 1 and 300) then
    raise exception 'Choose the stamps to record' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  select array_agg(distinct k.key) into v_keys from unnest(p_keys) k(key);
  insert into public.member_preferences as m (user_id, passport_stamped)
  values ((select auth.uid()), v_keys)
  on conflict (user_id) do update set passport_stamped = (
    select array_agg(distinct k.key) from unnest(coalesce(m.passport_stamped, '{}'::text[]) || excluded.passport_stamped) k(key));
end;
$$;
comment on function public.add_my_passport_stamps(text[]) is
  'Adds to the caller''s own passport_stamped record (FT-0381). SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.add_my_passport_stamps(text[]) from public, anon, service_role;
grant execute on function public.add_my_passport_stamps(text[]) to authenticated;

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
