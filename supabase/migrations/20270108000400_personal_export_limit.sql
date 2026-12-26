-- V2.2.5 (FT-0250, DEC-951): a member's export of their own data is limited to 5 in an hour.
--
-- private.personal_exports keeps one row per member with the times of their last exports, never what was in them. It goes with the account.
-- public.begin_personal_export() notes an export for the signed-in member and answers 0, or, at the limit, how many seconds to wait and notes
-- nothing. It takes no member id: an administrator cannot use it for somebody else.
--
-- Compatibility: additive; the previous application does not call it. Rollback: drop the function and the table.
begin;

create table private.personal_exports (
  user_id uuid not null,
  made_at timestamp with time zone[] not null,
  constraint personal_exports_pkey primary key (user_id),
  constraint personal_exports_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade,
  constraint personal_exports_few check (cardinality(made_at) between 1 and 5)
);
alter table private.personal_exports enable row level security;
revoke all on table private.personal_exports from public, anon, authenticated, service_role;
comment on table private.personal_exports is
  'When each member last exported their own data, only to limit how often (V2.2.5). Never what was exported. Written only by begin_personal_export.';

create function public.begin_personal_export()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_recent timestamp with time zone[];
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can export their data.';
  end if;
  -- One at a time per member, so that two requests at once cannot both take the last place.
  perform pg_advisory_xact_lock(hashtextextended('show_tracker.personal_export', 0) # hashtextextended(v_user::text, 0));
  select coalesce(array_agg(t.at order by t.at), '{}') into v_recent
    from private.personal_exports p cross join lateral unnest(p.made_at) t(at)
   where p.user_id = v_user and t.at > now() - interval '1 hour';
  if cardinality(v_recent) >= 5 then
    return greatest(1, ceil(extract(epoch from v_recent[1] + interval '1 hour' - now())))::integer;
  end if;
  insert into private.personal_exports as p (user_id, made_at) values (v_user, v_recent || now())
  on conflict (user_id) do update set made_at = excluded.made_at;
  return 0;
end;
$$;
comment on function public.begin_personal_export() is
  'Members: notes an export of their own data and answers 0, or the seconds to wait after 5 in an hour (V2.2.5). No parameter for anyone else.';
revoke all on function public.begin_personal_export() from public, anon, service_role;
grant execute on function public.begin_personal_export() to authenticated;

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
