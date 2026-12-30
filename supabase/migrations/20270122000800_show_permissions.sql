-- MIG-164 (V2.3.6, phase 6): shows are managed with a permission (FT-0408, DEC-1019).
--
--   shows.manage    the list of every show, Concert Day details, and any member's presale
--   shows.recycle   shows into the recycling bin and back
-- Stays with full administrators: deleting for good, and postponing, cancelling or rescheduling a show (public.set_show_lifecycle), which moves what
-- members already count and names them in its effect.
--
-- Concert Day details, and a presale changed or cancelled by somebody who did not add it, were in no audit log until now. Each is noted on its show
-- (that it was changed, never the text), for everybody.
--
-- Compatibility: additive; for a full administrator every function and rule answers as before.
-- Rollback: create the nine functions and the two rules of public.show_companion from the baseline and their latest migrations again; drop the trigger
-- show_companion_audit and private.audit_day_of; let private.grantable_permissions answer the permissions of MIG-163.
begin;
set local lock_timeout = '5s';

create or replace function private.grantable_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'venues.manage', 'venues.merge', 'groups.manage', 'groups.delete',
  'shows.manage', 'shows.recycle'] $$;

create or replace function public.admin_show_directory(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_when text := coalesce(p ->> 'when', 'all');
  v_year integer;
  v_venue uuid;
  v_artist uuid;
  v_group uuid;
  v_flag text := p ->> 'flag';
  v_status text := p ->> 'status';
  v_ids uuid[];
  v_sort text := coalesce(p ->> 'sort', 'date_desc');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  perform private.require_permission('shows.manage');
  begin
    v_year := nullif(p ->> 'year', '')::integer;
    v_venue := nullif(p ->> 'venue_id', '')::uuid;
    v_artist := nullif(p ->> 'artist_id', '')::uuid;
    v_group := nullif(p ->> 'group_id', '')::uuid;
    v_ids := array(select jsonb_array_elements_text(p -> 'ids'))::uuid[];
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end;
  if v_when not in ('all', 'upcoming', 'past') or v_sort not in ('date_desc', 'date_asc', 'title', 'venue', 'added')
     or (v_status is not null and v_status not in ('postponed', 'cancelled', 'rescheduled'))
     or (v_flag is not null and v_flag not in ('no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time', 'mirror', 'placeholder', 'no_rsvp', 'no_rsvp_year', 'clock', 'venue_known', 'venue_differs', 'listed'))
     or (coalesce(v_flag, '') = 'listed') <> (p ? 'ids') then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with base as (
      select s.id, s.slug, s.title, s.date_time, s.time_local, s.venue, s.city, s.venue_id, s.poster_url, s.series_id,
             s.created_at, s.lifecycle_status, s.rescheduled_from,
             (select count(*) from public.show_lineup l where l.show_id = s.id)::integer as lineup_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.billing = 'Headliner')::integer as headliner_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.artist_id is null)::integer as unlinked_count,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror_count
        from public.shows s
       where (v_when = 'all' or (v_when = 'upcoming' and s.date_time >= v_now) or (v_when = 'past' and s.date_time < v_now))
         and (v_status is null or s.lifecycle_status = v_status or (v_status = 'rescheduled' and s.lifecycle_status is null and s.rescheduled_from is not null))
         and (v_year is null or extract(year from s.date_time at time zone 'America/New_York')::integer = v_year)
         and (v_venue is null or s.venue_id = v_venue)
         and (v_group is null or s.series_id = v_group)
         and (v_artist is null or exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = v_artist))
         and (v_like is null
              or lower(s.title) like v_like or lower(s.venue) like v_like or lower(s.city) like v_like
              or exists (select 1 from public.venues v where v.id = s.venue_id and lower(v.name) like v_like)
              or exists (select 1 from public.venue_aliases al where al.venue_id = s.venue_id and lower(al.alias) like v_like)
              or exists (select 1 from public.show_series g where g.id = s.series_id and lower(g.name) like v_like)
              or exists (select 1 from public.show_lineup l left join public.artists a on a.id = l.artist_id
                          where l.show_id = s.id and (lower(l.billed_name) like v_like or lower(a.artist_name) like v_like)))
    ), filtered as (
      select * from base b
       where v_flag is null
          or (v_flag = 'listed' and b.id = any (v_ids))
          or (v_flag = 'no_poster' and b.poster_url is null)
          or (v_flag = 'no_lineup' and b.lineup_count = 0)
          or (v_flag = 'no_headliner' and b.lineup_count > 0 and b.headliner_count = 0)
          or (v_flag = 'unlinked' and b.unlinked_count > 0)
          or (v_flag = 'no_venue' and b.venue_id is null and not private.is_placeholder_venue(b.venue))
          or (v_flag = 'venue_known' and b.id in (select private.linkable_shows()))
          or (v_flag = 'venue_differs' and b.venue_id is not null and private.venue_text_differs(b.venue_id, b.venue, b.city))
          or (v_flag = 'clock' and private.show_clock_differs(b.date_time, b.time_local, (select v.time_zone from public.venues v where v.id = b.venue_id)))
          or (v_flag = 'time' and b.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$')
          or (v_flag = 'mirror' and b.lineup_count <> b.mirror_count)
          or (v_flag = 'placeholder' and b.venue_id is null and private.is_placeholder_venue(b.venue))
          or (v_flag in ('no_rsvp', 'no_rsvp_year')
              and (v_flag = 'no_rsvp' or b.date_time < v_now - interval '1 year')
              and not exists (select 1 from public.rsvps r where r.show_id = b.id and r.status is not null))
    ), page as (
      select o.* from (
        select f.*, row_number() over (order by
                 case when v_sort = 'date_asc' then f.date_time end asc,
                 case when v_sort = 'date_desc' then f.date_time end desc,
                 case when v_sort = 'title' then lower(f.title) end asc,
                 case when v_sort = 'venue' then lower(f.venue) end asc,
                 case when v_sort = 'added' then f.created_at end desc nulls last,
                 f.date_time desc, f.id) as ord
          from filtered f) o
       where o.ord > v_offset and o.ord <= v_offset + v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from filtered),
      'offset', v_offset, 'limit', v_limit,
      'shows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'title', pg.title, 'date_time', pg.date_time, 'time_local', pg.time_local,
          'venue', pg.venue, 'city', pg.city, 'venue_id', pg.venue_id, 'poster_url', pg.poster_url, 'created_at', pg.created_at,
          'upcoming', pg.date_time >= v_now, 'lifecycle_status', pg.lifecycle_status, 'rescheduled_from', pg.rescheduled_from,
          'venue_identity', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = pg.venue_id),
          'group', (select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) from public.show_series g where g.id = pg.series_id),
          'lineup', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(a.artist_name, l.billed_name), 'billing', l.billing,
                                                                  'artist_id', l.artist_id, 'artist_slug', a.slug) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 12) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'lineup_count', pg.lineup_count, 'headliner_count', pg.headliner_count, 'unlinked_count', pg.unlinked_count,
          'time_irregular', pg.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$',
          'clock_differs', private.show_clock_differs(pg.date_time, pg.time_local, (select v.time_zone from public.venues v where v.id = pg.venue_id)))
        order by pg.ord) from page pg), '[]'::jsonb),
      'years', coalesce((select jsonb_agg(y.year order by y.year desc) from (
          select distinct extract(year from s.date_time at time zone 'America/New_York')::integer as year from public.shows s) y), '[]'::jsonb)
    )
  );
end;
$function$;

create or replace function public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
begin
  perform private.require_permission('shows.manage');
  if p_hidden is null then
    raise exception using errcode = '22023', hint = 'companion', message = 'Choose whether the companion is hidden.';
  end if;
  if v_details is not null and char_length(v_details) > 2000 then
    raise exception using errcode = '22023', hint = 'companion', message = 'Day-of information can be at most 2,000 characters.';
  end if;
  if not exists (select 1 from public.shows s where s.id = p_show_id) then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;
  insert into public.show_companion as c (show_id, details, hidden)
  values (p_show_id, v_details, p_hidden)
  on conflict (show_id) do update set details = excluded.details, hidden = excluded.hidden;
end;
$function$;

create or replace function public.recycle_shows(p_ids uuid[], p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_permission('shows.recycle');
  return private.recycle_show_rows(p_ids, p_note, (select auth.uid()));
end;
$function$;

create or replace function public.restore_recycled_shows(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
  v_unavailable uuid[];
  v_id uuid;
begin
  perform private.require_permission('shows.recycle');
  v_ids := private.recycling_ids(p_ids);
  perform 1 from public.shows s where s.id = any (v_ids) order by s.id for update;
  select coalesce(array_agg(x), '{}') into v_unavailable from unnest(v_ids) x
   where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is not null);
  if cardinality(v_unavailable) > 0 then
    return jsonb_build_object('status', 'stale', 'unavailable', to_jsonb(v_unavailable));
  end if;
  update public.shows set recycled_at = null, recycled_by = null, recycle_note = null where id = any (v_ids);
  foreach v_id in array v_ids loop
    perform private.audit_show_note(v_id, jsonb_build_object('recycled', jsonb_build_object('from', 'In the recycling bin')));
  end loop;
  return jsonb_build_object('status', 'restored', 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids),
    'possible_duplicates', coalesce((select jsonb_agg(s.id order by s.id) from public.shows s
       where s.id = any (v_ids) and exists (
         select 1 from public.shows o
          where o.id <> s.id and o.recycled_at is null and lower(btrim(o.title)) = lower(btrim(s.title))
            and (o.date_time at time zone 'America/New_York')::date = (s.date_time at time zone 'America/New_York')::date)), '[]'::jsonb));
end;
$function$;

create or replace function public.admin_recycled_shows(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_offset integer;
  v_limit integer;
begin
  perform private.require_permission('shows.recycle');
  begin
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid request.';
  end;
  return (
    with bin as (
      select s.* from public.shows s
       where s.recycled_at is not null
         and (v_like is null or lower(s.title) like v_like or lower(s.venue) like v_like or lower(s.city) like v_like)
    ), page as (
      select b.* from bin b order by b.recycled_at desc, b.id limit v_limit offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from bin), 'offset', v_offset, 'limit', v_limit,
      'shows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'title', pg.title, 'date_time', pg.date_time, 'venue', pg.venue, 'city', pg.city,
          'upcoming', pg.date_time >= now(), 'recycled_at', pg.recycled_at, 'recycle_note', pg.recycle_note,
          'recycled_by', (select jsonb_build_object('name', p2.display_name, 'username', p2.username) from public.profiles p2 where p2.id = pg.recycled_by),
          'lineup', coalesce((select jsonb_agg(coalesce(a.artist_name, l.billed_name) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 6) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'rsvps', d.rsvps, 'going', d.going, 'expenses', d.expenses, 'ticket_records', d.ticket_records,
          'attendance_selections', d.attendance_selections, 'guests', d.guests, 'companion_records', d.companion_records,
          'presales', d.presales, 'merchandise_links', d.merchandise_links,
          'possible_duplicate', exists (select 1 from public.shows o
              where o.id <> pg.id and o.recycled_at is null and lower(btrim(o.title)) = lower(btrim(pg.title))
                and (o.date_time at time zone 'America/New_York')::date = (pg.date_time at time zone 'America/New_York')::date))
        order by pg.recycled_at desc, pg.id)
        from page pg join private.show_dependency_counts((select coalesce(array_agg(x.id), '{}') from page x)) d on d.show_id = pg.id), '[]'::jsonb)));
end;
$function$;

create or replace function public.admin_show_recycle_preview(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
begin
  perform private.require_permission('shows.recycle');
  v_ids := private.recycling_ids(p_ids);
  return jsonb_build_object(
    'shows', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'slug', s.slug, 'title', s.title, 'date_time', s.date_time,
                 'venue', s.venue, 'city', s.city, 'upcoming', s.date_time >= now(),
                 'rsvps', d.rsvps, 'going', d.going, 'expenses', d.expenses, 'ticket_records', d.ticket_records,
                 'attendance_selections', d.attendance_selections, 'guests', d.guests, 'companion_records', d.companion_records,
                 'presales', d.presales, 'merchandise_links', d.merchandise_links) order by s.date_time desc, s.id)
               from public.shows s join private.show_dependency_counts(v_ids) d on d.show_id = s.id
              where s.recycled_at is null), '[]'::jsonb),
    'unavailable', coalesce((select jsonb_agg(x) from unnest(v_ids) x
                              where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is null)), '[]'::jsonb));
end;
$function$;

create or replace function public.list_show_presales(p_show_id uuid)
 RETURNS TABLE(id uuid, show_id uuid, presale_type text, starts_at timestamp with time zone, time_zone text, provider text, link text, shareable_code text, cancelled_at timestamp with time zone, can_manage boolean, reminder_state text, reminder_at timestamp with time zone, announcement_state text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  return query
    select p.id, p.show_id, p.presale_type, p.starts_at, p.time_zone, p.provider, p.link, p.shareable_code, p.cancelled_at,
           coalesce(p.created_by = auth.uid(), false) or (select private.may('shows.manage')),
           case when p.cancelled_at is not null then 'cancelled'
                when r.id is null then 'none'
                when r.status = 'pending' then 'scheduled'
                when r.status = 'claiming' then 'delivering'
                when r.status = 'cancelled' then 'not_sent'
                else r.status end,
           r.scheduled_for,
           case when a.id is null then null
                when a.status = 'pending' and a.message_id is null then 'pending'
                when a.status = 'pending' and p.cancelled_at is not null then 'cancel_pending'
                when a.status = 'pending' then 'update_pending'
                when a.status = 'sent' then 'announced'
                when a.status = 'cancelled' and a.message_id is null then null
                else a.status end
      from public.presales p
      left join public.presale_deliveries r on r.presale_id = p.id and r.kind = 'reminder'
      left join public.presale_deliveries a on a.presale_id = p.id and a.kind = 'announcement'
      where p.show_id = p_show_id
        and not exists (select 1 from public.shows s where s.id = p.show_id and s.recycled_at is not null)
      order by (p.cancelled_at is not null), p.starts_at, p.created_at;
end;
$function$;

create or replace function public.save_show_presale(p_show_id uuid, p_presale_id uuid, p_type text, p_starts_at timestamp with time zone, p_time_zone text, p_provider text, p_link text, p_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_zone text := btrim(p_time_zone);
  v_provider text := btrim(p_provider);
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_code text := nullif(btrim(coalesce(p_code, '')), '');
  v_row public.presales;
  v_reminder public.presale_deliveries;
  v_announcement public.presale_deliveries;
  v_moved boolean := false;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- Row-level security does not apply in here: a caller who is not a member gets the answer for a show that is not there.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  perform 1 from public.shows s where s.id = p_show_id;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if p_type is null or p_type not in ('artist', 'fan_club', 'venue', 'card', 'general_sale', 'other')
     or p_starts_at is null or v_zone is null or v_zone = '' or v_provider is null or v_provider = '' then
    raise exception 'Invalid presale' using errcode = '22023';
  end if;
  begin
    perform now() at time zone v_zone;
  exception when others then
    raise exception 'Invalid time zone' using errcode = '22023';
  end;

  if p_presale_id is null then
    -- The reminder goes out 15 minutes before the start.
    if p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    insert into public.presales (show_id, presale_type, starts_at, time_zone, provider, link, shareable_code, created_by)
      values (p_show_id, p_type, p_starts_at, v_zone, v_provider, v_link, v_code, v_user)
      returning * into v_row;
  else
    select * into v_row from public.presales p where p.id = p_presale_id and p.show_id = p_show_id for update;
    if not found then
      raise exception 'Presale not found' using errcode = 'P0002';
    end if;
    if v_row.created_by is distinct from v_user then
      if not (select private.may('shows.manage')) then
        raise exception 'Forbidden' using errcode = '42501';
      end if;
      perform private.require_permission('shows.manage');
      perform private.audit_show_note(v_row.show_id, jsonb_build_object('presale', jsonb_build_object('to', 'Changed')));
    end if;
    if v_row.cancelled_at is not null or v_row.starts_at <= now() then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
    select * into v_reminder from public.presale_deliveries d where d.presale_id = v_row.id and d.kind = 'reminder' for update;
    select * into v_announcement from public.presale_deliveries d where d.presale_id = v_row.id and d.kind = 'announcement' for update;
    if (v_reminder.id is not null and v_reminder.status <> 'pending') or v_announcement.status = 'claiming' then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
    v_moved := p_starts_at is distinct from v_row.starts_at;
    if v_moved and p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    update public.presales
      set presale_type = p_type, starts_at = p_starts_at, time_zone = v_zone, provider = v_provider, link = v_link,
          shareable_code = v_code
      where id = v_row.id;
  end if;

  if p_presale_id is null then
    perform private.schedule_presale_deliveries(v_row.id, p_starts_at);
  else
    -- The reminder moves with the start; its retry state is cleared when the start moved.
    update public.presale_deliveries
      set scheduled_for = p_starts_at - interval '15 minutes',
          attempts = case when v_moved then 0 else attempts end,
          next_attempt_at = case when v_moved then null else next_attempt_at end,
          last_error = case when v_moved then null else last_error end
      where id = v_reminder.id;
    -- A posted announcement is queued as an edit and a confirmed failed one as a new post; one not yet posted stays
    -- pending, and an uncertain post without a message is never queued again.
    update public.presale_deliveries
      set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null,
          guild_id = case when message_id is null then null else guild_id end,
          channel_id = case when message_id is null then null else channel_id end
      where id = v_announcement.id
        and (status in ('sent', 'failed') or (status = 'uncertain' and message_id is not null));
  end if;

  return v_row.id;
end;
$function$;

create or replace function public.cancel_show_presale(p_presale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_row public.presales;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.presales p where p.id = p_presale_id for update;
  if not found then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  if v_row.created_by is distinct from v_user then
    if not (select private.may('shows.manage')) then
      raise exception 'Forbidden' using errcode = '42501';
    end if;
    perform private.require_permission('shows.manage');
    if v_row.cancelled_at is null then
      perform private.audit_show_note(v_row.show_id, jsonb_build_object('presale', jsonb_build_object('to', 'Cancelled')));
    end if;
  end if;
  if v_row.cancelled_at is null then
    perform private.cancel_presale(v_row.id);
  end if;
end;
$function$;

create function private.audit_day_of()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (old.details, old.hidden) is not distinct from (new.details, new.hidden) then return null; end if;
  if (select auth.uid()) is not null then
    perform private.require_permission('shows.manage');
  end if;
  perform private.audit_show_note(new.show_id, jsonb_build_object('day_of', jsonb_build_object('to', 'Changed')));
  return null;
end;
$$;
revoke all on function private.audit_day_of() from public, anon, authenticated, service_role;
create trigger show_companion_audit after insert or update on public.show_companion for each row execute function private.audit_day_of();

drop policy show_companion_insert_admins on public.show_companion;
create policy show_companion_insert_managers on public.show_companion for insert to authenticated
  with check ((select private.is_member()) and (select private.may('shows.manage')));
drop policy show_companion_update_admins on public.show_companion;
create policy show_companion_update_managers on public.show_companion for update to authenticated
  using ((select private.is_member()) and (select private.may('shows.manage')))
  with check ((select private.is_member()) and (select private.may('shows.manage')));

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
