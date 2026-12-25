-- MIG-116 (V2.3): the subscribed calendar learns when a show ends (DEC-908, DEC-909).
--
-- Every show in the answer gains "schedule": the kind, start and end of each entry of its timetable, an empty list without one.
-- The application reads the end of the calendar entry from it with the same function as for a single entry. No label, stage,
-- artist or member is included, and nothing of the list itself reaches the calendar file: only the end.
--
-- SECURITY DEFINER as before, and still for the service role alone: the stored credential digest is the authorization. Every
-- member can already see the timetable of a show.
-- Compatibility: same signature; one key more in each show, which the present application ignores, and an application that
-- reads it works without it. Rollback: restore the function from 20270103000100. No stored data changes.
begin;

create or replace function public.calendar_feed_events(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select c.user_id into v_user
    from private.calendar_feed_credentials c
    join public.profiles p on p.id = c.user_id
   where c.token_hash = p_token_hash
     and private.account_is_active(c.user_id);
  if v_user is null then
    return null;
  end if;
  update private.calendar_feed_credentials c
     set last_fetched_at = now()
   where c.user_id = v_user
     and (c.last_fetched_at is null or c.last_fetched_at < now() - interval '30 minutes');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'title', s.title, 'venue', s.venue, 'city', s.city,
             'date_time', s.date_time, 'time_local', s.time_local, 'time_zone', v.time_zone,
             'schedule', coalesce((
               select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at, i.id)
                 from public.show_schedule_items i
                where i.show_id = s.id
             ), '[]'::jsonb)
           ) order by s.date_time, s.id)
      from public.rsvps r
      join public.shows s on s.id = r.show_id and s.recycled_at is null
      left join public.venues v on v.id = s.venue_id
     where r.user_id = v_user
       and r.status = 'going'
       and s.date_time >= ((now() at time zone 'UTC' - interval '12 months') at time zone 'UTC')
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.calendar_feed_events(text) from public, anon, authenticated, service_role;
grant execute on function public.calendar_feed_events(text) to service_role;
comment on function public.calendar_feed_events(p_token_hash text) is
  'The calendar feed route only (service_role): for a stored credential digest of an active member, the Going shows from twelve months ago onward, restricted to id, title, venue, city, start, local start time, time zone and the times of the timetable (kind, start, end). Null for any digest that is not currently valid.';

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
