-- MIG-134 (V2.2.7): one new show is announced after 2 minutes instead of 15 (FT-0403, DEC-988).
--
-- Why: the 15 minutes of MIG-131 held up every single show to gather what is added together. An import needs no wait: it is one transaction.
--
-- Only the rule in public.notification_new_shows changes. A show is due when it is 2 minutes old. What is added up to 30 minutes after an
-- announcement (or was too young for it) follows it and is gathered: it is due together when nobody has added another one for 15 minutes,
-- or after two hours at most. So shows added by hand one after another are two announcements: the first one soon, the rest together.
-- Unchanged: who is told, once per show, the repeat for 15 minutes that repairs a stopped run, what is never announced, and the grants.
--
-- Compatibility: the same arguments and columns. The application of MIG-131 works with it, and nothing older calls it.
-- Rollback: run the create function statement of MIG-131 as create or replace.
begin;

-- SECURITY DEFINER: it reads who added a show and who answered it, which the job's role cannot. It returns member ids to the job only.
create or replace function public.notification_new_shows(p_now timestamp with time zone)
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
  ), state as materialized (
    select min(w.created_at) as oldest, max(w.created_at) as newest,
           coalesce(min(w.created_at) <= (select max(n.announced_at) from private.new_show_notices n) + interval '30 minutes', false) as following
      from waiting w
  )
  insert into private.new_show_notices (show_id, announced_at)
  select w.id, p_now
    from waiting w cross join state t
   where case when t.following
              then w.created_at <= p_now - interval '15 minutes'
                   and (t.newest <= p_now - interval '15 minutes' or t.oldest <= p_now - interval '2 hours')
              else w.created_at <= p_now - interval '2 minutes' end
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
