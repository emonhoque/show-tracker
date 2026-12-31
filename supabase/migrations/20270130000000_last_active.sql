-- MIG-193: when a member last used Show Tracker, for full administrators (FT-0416, DEC-1105, DEC-1106). Registration & Members shows it beside the last sign-in.
--
-- private.member_activity               one row for each member: the latest time and nothing else. No history, page, device or count.
-- public.note_my_activity()             the open page says "somebody is here". The member is the session's and the time the database's. Written only when the last one is at
--                                       least 15 minutes old, so all devices of a member together write once in that time. Suspended, leaving and joined accounts are not noted.
-- public.my_last_active()               the caller's own time, for the export of their own data.
-- public.admin_member_directory(...)    the member list with this time, and sorted by it over all members when asked. Full administrators only.
-- private.join_member_activity()        two accounts become one: the later time stays.
--
-- It is apart from Feature Usage (MIG-192), which never reads it. Nothing is filled in from the last sign-in: that would claim an activity nobody recorded.
-- The row goes with the account: both ways an account goes (private.erase_account, private.remove_member_data) delete it from auth.users, and this follows.
--
-- Compatibility: additive. public.list_registration_members stays as it is for the version before and can go in a later release.
-- Rollback: drop the trigger, the five functions and the table.
begin;
set local lock_timeout = '5s';

create table private.member_activity (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_active_at timestamptz not null
);
comment on table private.member_activity is 'The latest time a member opened Show Tracker or came back to it (MIG-193). One time for each member, no history.';
alter table private.member_activity enable row level security;
revoke all on private.member_activity from public, anon, authenticated, service_role;

create function public.note_my_activity()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  -- Asked first, so that the usual call writes and locks nothing.
  if exists (select 1 from private.member_activity a where a.user_id = v_user and a.last_active_at > statement_timestamp() - interval '15 minutes') then return; end if;
  if not (private.is_account_holder() and private.account_is_active(v_user)) then return; end if;
  -- Two at once: the second waits for the first, finds its time and leaves it.
  insert into private.member_activity as a (user_id, last_active_at) values (v_user, statement_timestamp())
  on conflict (user_id) do update set last_active_at = excluded.last_active_at where a.last_active_at <= excluded.last_active_at - interval '15 minutes';
end;
$$;
comment on function public.note_my_activity() is 'Notes that the caller is using Show Tracker now, at most once in 15 minutes on all their devices together (MIG-193).';
revoke all on function public.note_my_activity() from public, anon, authenticated, service_role;
grant execute on function public.note_my_activity() to authenticated;

create function public.my_last_active()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$ select a.last_active_at from private.member_activity a where a.user_id = auth.uid() and private.is_member() $$;
comment on function public.my_last_active() is 'The caller''s own latest time, for the export of their own data (MIG-193). No page shows it.';
revoke all on function public.my_last_active() from public, anon, authenticated, service_role;
grant execute on function public.my_last_active() to authenticated;

-- 25 at a time. joined: the newest member first. recent and longest_ago: by the latest time over all members; one without a time comes last in both.
create function public.admin_member_directory(p_offset integer, p_order text default 'joined')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_offset is null or p_offset < 0 or p_order is null or p_order not in ('joined', 'recent', 'longest_ago') then
    raise exception using errcode = '22023', message = 'Invalid member list request.';
  end if;
  return (
    with chosen as (
      select p.id, x.last_active_at, u.last_sign_in_at, u.email_confirmed_at,
        row_number() over (order by case p_order when 'recent' then x.last_active_at end desc nulls last, case p_order when 'longest_ago' then x.last_active_at end asc nulls last,
                                    p.created_at desc, p.id desc) as place
      from public.profiles p
      join auth.users u on u.id = p.id
      left join private.member_activity x on x.user_id = p.id
      where not u.is_anonymous
      order by place
      limit 26 offset p_offset
    ), page as (
      select c.place, jsonb_build_object(
        'id', p.id, 'display_name', p.display_name, 'username', p.username, 'avatar_url', p.avatar_url, 'joined_at', p.created_at,
        'last_sign_in_at', c.last_sign_in_at, 'last_active_at', c.last_active_at, 'email_verified', c.email_confirmed_at is not null,
        'is_admin', exists (select 1 from public.app_admins a where a.user_id = p.id),
        'condition', private.account_condition(p.id), 'is_self', p.id = (select auth.uid()),
        'providers', (select coalesce(jsonb_agg(distinct i.provider order by i.provider), '[]'::jsonb) from auth.identities i where i.user_id = p.id and i.provider in ('email', 'google', 'discord'))) as member
      from (select * from chosen order by place limit 25) c
      join public.profiles p on p.id = c.id
    )
    select jsonb_build_object('has_more', (select count(*) > 25 from chosen), 'members', coalesce(jsonb_agg(page.member order by page.place), '[]'::jsonb)) from page
  );
end;
$$;
comment on function public.admin_member_directory(integer, text) is 'Full administrators: 25 members with their latest activity, in the order asked for (MIG-193). Takes the place of public.list_registration_members.';
revoke all on function public.admin_member_directory(integer, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_member_directory(integer, text) to authenticated;

-- The record of joining names the other account only by its hash. An own trigger, so that the long function that joins two accounts stays as it is.
create function private.join_member_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with gone as (
    delete from private.member_activity a where encode(sha256(convert_to(a.user_id::text, 'UTF8')), 'hex') = new.secondary_sha256 returning a.last_active_at)
  insert into private.member_activity as a (user_id, last_active_at) select new.canonical_user_id, g.last_active_at from gone g
  on conflict (user_id) do update set last_active_at = greatest(a.last_active_at, excluded.last_active_at);
  return null;
end;
$$;
revoke all on function private.join_member_activity() from public, anon, authenticated, service_role;
create trigger account_consolidations_join_activity after insert on private.account_consolidations for each row execute function private.join_member_activity();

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
