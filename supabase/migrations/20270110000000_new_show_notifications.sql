-- MIG-131 (V2.2.7): the shows the notification job announces to every member (FT-0403).
--
-- Why: a member learns about a show somebody added only by looking. The job needs to know which shows are new, once, and who did not
-- add them; private.show_creators is reached by no API role.
--
-- private.new_show_notices keeps, for each show, when it was announced. public.notification_new_shows(now) marks what is due and returns
-- one row per show with the members to tell. A show is due when it is upcoming and 15 minutes old, and nobody has added another one in
-- the last 15 minutes: an import, or an evening of adding shows, is one announcement. After two hours it no longer waits for the rest.
-- An announcement is returned again for 15 minutes, so a run that stops halfway is repaired by the next one: the notification key holds
-- the announcement. Shows that exist now are recorded with no time and are never announced, nor is a show added more than a day ago.
--
-- Left out for each show: who added it, who answered it, and who was already told that an artist on their bucket list plays it.
--
-- Compatibility: additive. The previous application does not call it; nothing changes for it.
-- Rollback: drop the function and the table.
begin;

create table private.new_show_notices (
  show_id      uuid primary key references public.shows (id) on delete cascade,
  announced_at timestamp with time zone
);
alter table private.new_show_notices enable row level security;
revoke all on table private.new_show_notices from public, anon, authenticated, service_role;
comment on table private.new_show_notices is
  'When each show was announced to the members as new, so it is announced once (FT-0403, MIG-131). No time: the show existed before the feature. No API role reaches it.';

insert into private.new_show_notices (show_id) select s.id from public.shows s;

-- SECURITY DEFINER: it reads who added a show and who answered it, which the job's role cannot. It returns member ids to the job only.
create function public.notification_new_shows(p_now timestamp with time zone)
returns table (batch timestamp with time zone, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone, user_ids uuid[])
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_now is null then
    raise exception 'A time is required' using errcode = '22023';
  end if;

  with waiting as materialized (
    select s.id, s.created_at
      from public.shows s
     where s.recycled_at is null and s.date_time > p_now and s.created_at > p_now - interval '1 day'
       and not exists (select 1 from private.new_show_notices n where n.show_id = s.id)
  )
  insert into private.new_show_notices (show_id, announced_at)
  select w.id, p_now
    from waiting w
   where w.created_at <= p_now - interval '15 minutes'
     and ((select max(x.created_at) from waiting x) <= p_now - interval '15 minutes'
          or (select min(x.created_at) from waiting x) <= p_now - interval '2 hours')
  on conflict do nothing;

  return query
    select n.announced_at, s.id, s.title, s.venue, s.city, s.date_time,
           array(
             select p.id from public.profiles p
              where private.account_is_active(p.id)
                and not exists (select 1 from private.show_creators c where c.show_id = s.id and c.created_by = p.id)
                and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = p.id)
                and not exists (select 1 from private.bucket_list_alerts b where b.show_id = s.id and b.user_id = p.id)
              order by p.id)
      from private.new_show_notices n
      join public.shows s on s.id = n.show_id and s.recycled_at is null and s.date_time > p_now
     where n.announced_at > p_now - interval '15 minutes'
     order by n.announced_at, s.date_time, s.id;
end;
$$;
revoke all on function public.notification_new_shows(timestamp with time zone) from public, anon, authenticated;
grant execute on function public.notification_new_shows(timestamp with time zone) to service_role;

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
