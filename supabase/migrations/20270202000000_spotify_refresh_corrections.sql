-- Provisional (V2.3.9 corrections, after MIG-195): no number and no pin until it is integrated. Nothing here turns the refresh on.
--
-- Spotify metadata refresh (FT-0414):
--   1. private.spotify_refresh_settings.approved_at: the owner's approval after the review of Spotify's terms (DR-543). Until it is set no run
--      starts, by schedule or by hand, and the refresh cannot be turned on. No function sets it: the activation script does, run by the owner.
--   2. The queue goes by the last attempt instead of the last success, and a failed item is tried again at most once a day.
--   3. paused_at says when a wait began. A wait that Spotify set is kept in full. Only one far beyond Spotify's usual limits can be ended by a
--      full administrator, after its first seven days, and the audit log says so (public.end_spotify_refresh_wait).
--   4. A release whose old date is corrected to a day still to come is announced on that day; one corrected to a day already here stays quiet.
--
-- Replaces five functions of MIG-195 with the same signatures, owners and grants, and adds one. Order: after 20270201000000. Independent of
-- 20270202000100. The application of this release expects it: without it the card shows the refresh as not approved.
begin;
set local lock_timeout = '5s';

alter table private.spotify_refresh_settings
  add column approved_at timestamp with time zone,
  add column paused_at   timestamp with time zone;
comment on column private.spotify_refresh_settings.approved_at is
  'When the owner approved the refresh after the review of Spotify''s terms (DR-543). Null: no run starts. Set only by the owner-run activation script.';
comment on column private.spotify_refresh_settings.paused_at is
  'When the current wait began. Null: no wait.';

create or replace function public.spotify_refresh_begin(p_trigger text, p_retry_failed boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamp with time zone := clock_timestamp();
  v_settings private.spotify_refresh_settings;
  v_run_id uuid;
  v_items jsonb;
  v_artist_cap integer := 0;
  v_release_cap integer := 0;
  v_ref_cap integer := 0;
  -- A little less than a day, so the next daily run may try again.
  v_retry_after constant interval := interval '20 hours';
begin
  if p_trigger is null or p_trigger not in ('scheduled', 'administrator') or p_retry_failed is null then
    raise exception using errcode = '22023', message = 'Invalid Spotify refresh trigger.';
  end if;

  select * into v_settings from private.spotify_refresh_settings s where s.id for update;
  if p_trigger = 'scheduled' and not v_settings.enabled then
    return jsonb_build_object('status', 'disabled');
  end if;
  -- By hand as well: nothing is asked of Spotify before its terms were reviewed and the owner approved the refresh.
  if v_settings.approved_at is null then
    return jsonb_build_object('status', 'not_approved');
  end if;

  if v_settings.paused_until is not null then
    if v_settings.paused_until > v_now then
      return jsonb_build_object('status', 'waiting', 'paused_until', v_settings.paused_until, 'pause_reason', v_settings.pause_reason);
    end if;
    update private.spotify_refresh_settings s set paused_until = null, pause_reason = null, paused_at = null where s.id;
  end if;

  v_run_id := public.start_job_run('artist-pictures', 90);
  if v_run_id is null then
    return jsonb_build_object('status', 'busy');
  end if;

  if p_retry_failed then
    with failed_items as (
      select 'artist'::text as kind, a.id, a.spotify_id, a.image_url, a.artist_name, null::text as ref_kind,
             null::text as release_name, null::text as release_type, null::date as release_date, null::integer as total_tracks, null::jsonb as release_artists,
             s.failed_at as sort_at
        from public.artists a
        join private.spotify_refresh_artist_state s on s.artist_id = a.id
       where s.status = 'failed' and a.spotify_id ~ '^[A-Za-z0-9]{22}$'
      union all
      select 'release'::text, r.id, r.spotify_id, r.image_url, null::text, null::text,
             r.name, r.release_type, r.release_date, r.total_tracks, r.artists,
             c.failed_at
        from public.releases r
        join private.spotify_refresh_release_checks c on c.release_id = r.id
       where c.status = 'failed' and r.spotify_id ~ '^[A-Za-z0-9]{22}$'
      union all
      select 'reference'::text, m.id, m.spotify_id, m.image_url, m.name, m.kind,
             m.artists, null::text, null::date, null::integer, null::jsonb,
             c.failed_at
        from public.music_references m
        join private.spotify_refresh_reference_checks c on c.reference_id = m.id
       where c.status = 'failed' and m.spotify_id ~ '^[A-Za-z0-9]{22}$'
       order by sort_at nulls first, kind, id
       limit 200
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'kind', f.kind, 'id', f.id, 'spotify_id', f.spotify_id, 'image_url', f.image_url,
             'artist_name', f.artist_name, 'ref_kind', f.ref_kind,
             'name', f.release_name, 'release_type', f.release_type, 'release_date', f.release_date,
             'total_tracks', f.total_tracks, 'artists', f.release_artists)
           order by f.sort_at nulls first, f.kind, f.id), '[]'::jsonb)
      into v_items
      from failed_items f;
    return jsonb_build_object('status', 'started', 'run_id', v_run_id, 'items', v_items);
  end if;

  select least(100, greatest(10, ceil(count(*) / 6.0)::integer)) into v_artist_cap
    from public.artists a where a.spotify_id ~ '^[A-Za-z0-9]{22}$';
  select least(200, greatest(10, ceil(count(*) / 6.0)::integer)) into v_release_cap
    from public.releases r where r.spotify_id ~ '^[A-Za-z0-9]{22}$';
  select least(100, greatest(5, ceil(count(*) / 6.0)::integer)) into v_ref_cap
    from public.music_references m where m.spotify_id ~ '^[A-Za-z0-9]{22}$';

  -- The queue goes by the last attempt, whether it worked or not: an item that failed waits behind everything that was not tried since, and is
  -- tried again at most once a day, so items that fail every time never keep the others from their turn.
  with due_artists as (
    select 'artist'::text as kind, a.id, a.spotify_id, a.image_url, a.artist_name, null::text as ref_kind,
           null::text as release_name, null::text as release_type, null::date as release_date, null::integer as total_tracks, null::jsonb as release_artists,
           coalesce(greatest(c.checked_at, s.failed_at), '-infinity'::timestamptz) as sort_at
      from public.artists a
      left join private.artist_picture_checks c on c.artist_id = a.id
      left join private.spotify_refresh_artist_state s on s.artist_id = a.id
     where a.spotify_id ~ '^[A-Za-z0-9]{22}$'
       and (c.checked_at is null or c.checked_at < v_now - interval '6 days 12 hours')
       and (s.failed_at is null or s.failed_at < v_now - v_retry_after)
     order by greatest(c.checked_at, s.failed_at) asc nulls first, a.id
     limit v_artist_cap
  ), due_releases as (
    select 'release'::text as kind, r.id, r.spotify_id, r.image_url, null::text as artist_name, null::text as ref_kind,
           r.name as release_name, r.release_type, r.release_date, r.total_tracks, r.artists as release_artists,
           coalesce(greatest(coalesce(c.checked_at, r.created_at), c.failed_at), '-infinity'::timestamptz) as sort_at
      from public.releases r
      left join private.spotify_refresh_release_checks c on c.release_id = r.id
     where r.spotify_id ~ '^[A-Za-z0-9]{22}$'
       and coalesce(c.checked_at, r.created_at) < v_now - interval '6 days 12 hours'
       and (c.failed_at is null or c.failed_at < v_now - v_retry_after)
     order by greatest(coalesce(c.checked_at, r.created_at), c.failed_at) asc nulls first, r.id
     limit v_release_cap
  ), due_references as (
    select 'reference'::text as kind, m.id, m.spotify_id, m.image_url, m.name as artist_name, m.kind as ref_kind,
           m.artists as release_name, null::text as release_type, null::date as release_date, null::integer as total_tracks, null::jsonb as release_artists,
           coalesce(greatest(c.checked_at, c.failed_at), '-infinity'::timestamptz) as sort_at
      from public.music_references m
      left join private.spotify_refresh_reference_checks c on c.reference_id = m.id
     where m.spotify_id ~ '^[A-Za-z0-9]{22}$'
       and (c.checked_at is null or c.checked_at < v_now - interval '6 days 12 hours')
       and (c.failed_at is null or c.failed_at < v_now - v_retry_after)
     order by greatest(c.checked_at, c.failed_at) asc nulls first, m.id
     limit v_ref_cap
  ), combined as (
    select * from due_artists
    union all
    select * from due_releases
    union all
    select * from due_references
    order by sort_at asc, kind, id
    limit 250
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', c.kind, 'id', c.id, 'spotify_id', c.spotify_id, 'image_url', c.image_url,
           'artist_name', c.artist_name, 'ref_kind', c.ref_kind,
           'name', c.release_name, 'release_type', c.release_type, 'release_date', c.release_date,
           'total_tracks', c.total_tracks, 'artists', c.release_artists)
         order by c.sort_at asc, c.kind, c.id), '[]'::jsonb)
    into v_items
    from combined c;

  return jsonb_build_object('status', 'started', 'run_id', v_run_id, 'items', v_items);
end;
$$;

create or replace function public.record_spotify_release_refresh(
  p_release_id   uuid,
  p_spotify_id   text,
  p_name         text,
  p_release_type text,
  p_release_date date,
  p_total_tracks integer,
  p_image        text,
  p_spotify_url  text,
  p_artists      jsonb,
  p_outcome      text,
  p_error_code   text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rel record;
  v_result text := 'unchanged';
  v_name text := nullif(btrim(p_name), '');
  v_image text;
  v_url text;
  v_suppress boolean := false;
  v_today date := (now() at time zone 'America/New_York')::date;
begin
  if p_outcome is null or p_outcome not in ('ok', 'gone', 'failed') then
    raise exception using errcode = '22023', message = 'Invalid release refresh outcome.';
  end if;
  if p_error_code is not null and p_error_code !~ '^[a-z0-9_]{1,40}$' then
    raise exception using errcode = '22023', message = 'Invalid error code.';
  end if;
  if p_outcome = 'failed' then
    if exists (select 1 from public.releases r where r.id = p_release_id) then
      insert into private.spotify_refresh_release_checks as c (release_id, status, error_code, failed_at, updated_at)
      values (p_release_id, 'failed', coalesce(p_error_code, 'spotify_error'), now(), now())
      on conflict (release_id) do update set status = 'failed', error_code = excluded.error_code, failed_at = excluded.failed_at, updated_at = excluded.updated_at;
    end if;
    return 'failed';
  end if;

  select r.spotify_id, r.name, r.release_type, r.release_date, r.total_tracks, r.image_url, r.spotify_url, r.artists, r.created_at
    into v_rel from public.releases r where r.id = p_release_id for update;
  if not found or v_rel.spotify_id is distinct from p_spotify_id then
    return 'moved_on';
  end if;

  if p_outcome = 'gone' then
    insert into private.spotify_refresh_release_checks as c (release_id, checked_at, source, status, error_code, failed_at, updated_at)
    values (p_release_id, now(), 'job', 'gone', 'not_found', null, now())
    on conflict (release_id) do update set checked_at = excluded.checked_at, source = 'job', status = 'gone', error_code = 'not_found', failed_at = null, updated_at = excluded.updated_at;
    return 'gone';
  end if;

  if v_name is null or p_release_type is null or p_release_type not in ('album', 'single', 'compilation', 'ep') or p_release_date is null then
    raise exception using errcode = '22023', message = 'Incomplete release metadata.';
  end if;
  if p_image is not null and p_image !~* '^https://i\.scdn\.co/[^[:space:]]+$' then
    raise exception using errcode = '22023', message = 'That is not a Spotify picture.';
  end if;
  if p_spotify_url is not null and p_spotify_url !~ '^https://open\.spotify\.com/album/[A-Za-z0-9]{22}$' then
    raise exception using errcode = '22023', message = 'That is not a Spotify album link.';
  end if;

  v_image := coalesce(p_image, v_rel.image_url);
  v_url := coalesce(p_spotify_url, v_rel.spotify_url);

  if v_rel.name is distinct from v_name
     or v_rel.release_type is distinct from p_release_type
     or v_rel.release_date is distinct from p_release_date
     or v_rel.total_tracks is distinct from p_total_tracks
     or v_rel.image_url is distinct from v_image
     or v_rel.spotify_url is distinct from v_url
     or (p_artists is not null and v_rel.artists is distinct from p_artists) then
    if v_rel.release_date is distinct from p_release_date and v_rel.release_date < v_today - 2 then
      v_suppress := p_release_date <= v_today;
    end if;
    update public.releases
       set name = v_name,
           release_type = p_release_type,
           release_date = p_release_date,
           total_tracks = p_total_tracks,
           image_url = v_image,
           spotify_url = v_url,
           artists = coalesce(p_artists, v_rel.artists)
     where id = p_release_id;
    v_result := 'changed';
  end if;

  insert into private.spotify_refresh_release_checks as c (release_id, checked_at, source, status, error_code, failed_at, suppress_announcement, updated_at)
  values (p_release_id, now(), 'job', 'ok', null, null, v_suppress, now())
  on conflict (release_id) do update set
    checked_at = excluded.checked_at,
    source = 'job',
    status = 'ok',
    error_code = null,
    failed_at = null,
    suppress_announcement = (c.suppress_announcement or excluded.suppress_announcement) and p_release_date <= v_today,
    updated_at = excluded.updated_at;

  return v_result;
end;
$$;

create or replace function public.spotify_refresh_finish(
  p_run_id        uuid,
  p_status        text,
  p_summary       jsonb default '{}'::jsonb,
  p_error         text default null,
  p_pause_seconds integer default null,
  p_pause_reason  text default null,
  p_requests      integer default 0,
  p_stats         jsonb default '{}'::jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_done boolean;
  v_day date := (now() at time zone 'America/New_York')::date;
  v_num constant text := '^[0-9]+$';
  v_s jsonb := coalesce(p_stats, '{}'::jsonb);
  v_req integer := greatest(0, coalesce(p_requests, 0));
begin
  if p_pause_reason is not null and p_pause_reason not in ('rate_limited', 'quota_exceeded') then
    raise exception using errcode = '22023', message = 'Invalid pause reason.';
  end if;
  -- Begin locks settings before taking a lease. Use the same order when finishing.
  perform 1 from private.spotify_refresh_settings s where s.id for update;
  if not exists (select 1 from public.job_runs r where r.id = p_run_id and r.job = 'artist-pictures') then
    return false;
  end if;
  v_done := public.finish_job_run(p_run_id, p_status, p_summary, p_error);
  if not v_done then
    return false;
  end if;
  if p_pause_reason is not null and p_pause_seconds is not null and p_pause_seconds > 0 then
    update private.spotify_refresh_settings s
       set paused_until = greatest(coalesce(s.paused_until, '-infinity'::timestamptz), now() + make_interval(secs => p_pause_seconds)),
           pause_reason = p_pause_reason,
           paused_at = now()
     where s.id;
  end if;
  if v_req > 0 or coalesce((v_s ->> 'failed_count')::integer, 0) > 0 or coalesce((v_s ->> 'gone_count')::integer, 0) > 0
     or p_pause_reason is not null then
    insert into private.spotify_refresh_daily_stats as d (
      day, requests, artists_checked, artists_changed, releases_checked, releases_changed,
      references_checked, references_changed, gone_count, failed_count, rate_limited_count, quota_exceeded_count
    ) values (
      v_day,
      v_req,
      case when (v_s ->> 'artists_checked') ~ v_num then (v_s ->> 'artists_checked')::integer else 0 end,
      case when (v_s ->> 'artists_changed') ~ v_num then (v_s ->> 'artists_changed')::integer else 0 end,
      case when (v_s ->> 'releases_checked') ~ v_num then (v_s ->> 'releases_checked')::integer else 0 end,
      case when (v_s ->> 'releases_changed') ~ v_num then (v_s ->> 'releases_changed')::integer else 0 end,
      case when (v_s ->> 'references_checked') ~ v_num then (v_s ->> 'references_checked')::integer else 0 end,
      case when (v_s ->> 'references_changed') ~ v_num then (v_s ->> 'references_changed')::integer else 0 end,
      case when (v_s ->> 'gone_count') ~ v_num then (v_s ->> 'gone_count')::integer else 0 end,
      case when (v_s ->> 'failed_count') ~ v_num then (v_s ->> 'failed_count')::integer else 0 end,
      case when p_pause_reason = 'rate_limited' then 1 else 0 end,
      case when p_pause_reason = 'quota_exceeded' then 1 else 0 end
    )
    on conflict (day) do update set
      requests = d.requests + excluded.requests,
      artists_checked = d.artists_checked + excluded.artists_checked,
      artists_changed = d.artists_changed + excluded.artists_changed,
      releases_checked = d.releases_checked + excluded.releases_checked,
      releases_changed = d.releases_changed + excluded.releases_changed,
      references_checked = d.references_checked + excluded.references_checked,
      references_changed = d.references_changed + excluded.references_changed,
      gone_count = d.gone_count + excluded.gone_count,
      failed_count = d.failed_count + excluded.failed_count,
      rate_limited_count = d.rate_limited_count + excluded.rate_limited_count,
      quota_exceeded_count = d.quota_exceeded_count + excluded.quota_exceeded_count;
  end if;
  return v_done;
end;
$$;

create or replace function public.admin_spotify_refresh_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamp with time zone := clock_timestamp();
  v_today date := (v_now at time zone 'America/New_York')::date;
  v_settings private.spotify_refresh_settings;
  v_changed_by text;
  v_running boolean;
  v_last_success timestamp with time zone;
  v_bot_claim timestamp with time zone;
  v_artists jsonb;
  v_releases jsonb;
  v_references jsonb;
  v_mismatches jsonb;
  v_runs jsonb;
  v_daily jsonb;
  v_req_today integer := 0;
  v_req_7d integer := 0;
  v_bot_today integer := 0;
  v_bot_7d integer := 0;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can inspect Spotify refresh.';
  end if;

  select * into v_settings from private.spotify_refresh_settings s where s.id;
  if v_settings.changed_by is not null then
    select p.display_name into v_changed_by from public.profiles p where p.id = v_settings.changed_by;
  end if;

  select exists (
    select 1 from public.job_runs r
     where r.job = 'artist-pictures' and r.status = 'running' and r.lease_until > v_now
  ) into v_running;

  select max(r.finished_at) into v_last_success
    from public.job_runs r
   where r.job = 'artist-pictures' and r.status = 'succeeded';

  select d.last_claim_at into v_bot_claim
    from private.discord_activity d
   where d.kind = 'releases';

  select jsonb_build_object(
           'total', count(*)::integer,
           'fresh_7d', count(*) filter (where c.checked_at >= v_now - interval '7 days')::integer,
           'overdue', count(*) filter (where c.checked_at is null or c.checked_at < v_now - interval '8 days')::integer,
           'failed', count(*) filter (where s.status = 'failed')::integer,
           'gone', count(*) filter (where s.status = 'gone')::integer,
           'name_mismatches', count(*) filter (where s.spotify_name is not null)::integer
         )
    into v_artists
    from public.artists a
    left join private.artist_picture_checks c on c.artist_id = a.id
    left join private.spotify_refresh_artist_state s on s.artist_id = a.id
   where a.spotify_id ~ '^[A-Za-z0-9]{22}$';

  select jsonb_build_object(
           'total', count(*)::integer,
           'fresh_7d', count(*) filter (where coalesce(c.checked_at, r.created_at) >= v_now - interval '7 days')::integer,
           'overdue', count(*) filter (where coalesce(c.checked_at, r.created_at) < v_now - interval '8 days')::integer,
           'failed', count(*) filter (where c.status = 'failed')::integer,
           'gone', count(*) filter (where c.status = 'gone')::integer,
           'from_bot_7d', count(*) filter (where c.source = 'bot' and c.checked_at >= v_now - interval '7 days')::integer
         )
    into v_releases
    from public.releases r
    left join private.spotify_refresh_release_checks c on c.release_id = r.id
   where r.spotify_id ~ '^[A-Za-z0-9]{22}$';

  select jsonb_build_object(
           'total', count(*)::integer,
           'fresh_7d', count(*) filter (where c.checked_at >= v_now - interval '7 days')::integer,
           'overdue', count(*) filter (where c.checked_at is null or c.checked_at < v_now - interval '8 days')::integer,
           'failed', count(*) filter (where c.status = 'failed')::integer,
           'gone', count(*) filter (where c.status = 'gone')::integer
         )
    into v_references
    from public.music_references m
    left join private.spotify_refresh_reference_checks c on c.reference_id = m.id
   where m.spotify_id ~ '^[A-Za-z0-9]{22}$';

  select coalesce(jsonb_agg(jsonb_build_object(
           'artist_id', m.id, 'slug', m.slug, 'artist_name', m.artist_name, 'spotify_name', m.spotify_name
         ) order by m.artist_name, m.id), '[]'::jsonb)
    into v_mismatches
    from (
      select a.id, a.slug, a.artist_name, s.spotify_name
        from public.artists a
        join private.spotify_refresh_artist_state s on s.artist_id = a.id
       where s.spotify_name is not null
       order by a.artist_name, a.id
       limit 20
    ) m;

  select coalesce(jsonb_agg(jsonb_build_object(
           'job', r.job, 'status', r.status, 'started_at', r.started_at,
           'finished_at', r.finished_at, 'error_code', r.error_code, 'summary', r.summary
         ) order by r.started_at desc), '[]'::jsonb)
    into v_runs
    from (
      select j.job, j.status, j.started_at, j.finished_at, j.error_code, j.summary
        from public.job_runs j
       where j.job = 'artist-pictures'
       order by j.started_at desc
       limit 5
    ) r;

  select coalesce(sum(d.requests) filter (where d.day = v_today), 0)::integer,
         coalesce(sum(d.requests) filter (where d.day >= v_today - 6), 0)::integer,
         coalesce(sum(d.taken_from_bot) filter (where d.day = v_today), 0)::integer,
         coalesce(sum(d.taken_from_bot) filter (where d.day >= v_today - 6), 0)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'day', d.day, 'requests', d.requests, 'taken_from_bot', d.taken_from_bot, 'failed_count', d.failed_count
         ) order by d.day desc), '[]'::jsonb)
    into v_req_today, v_req_7d, v_bot_today, v_bot_7d, v_daily
    from private.spotify_refresh_daily_stats d
   where d.day >= v_today - 29;

  return jsonb_build_object(
    'enabled', v_settings.enabled,
    'approved', v_settings.approved_at is not null,
    'paused_until', case when v_settings.paused_until is not null and v_settings.paused_until > v_now then v_settings.paused_until else null end,
    'pause_reason', case when v_settings.paused_until is not null and v_settings.paused_until > v_now then v_settings.pause_reason else null end,
    'paused_at', case when v_settings.paused_until is not null and v_settings.paused_until > v_now then v_settings.paused_at else null end,
    'changed_at', v_settings.changed_at,
    'changed_by', v_changed_by,
    'running', v_running,
    'last_success_at', v_last_success,
    'bot_last_claim_at', v_bot_claim,
    'coverage', jsonb_build_object('artists', v_artists, 'releases', v_releases, 'references', v_references),
    'name_mismatches', v_mismatches,
    'runs', v_runs,
    'requests', jsonb_build_object('today', v_req_today, 'last_7d', v_req_7d, 'taken_from_bot_today', v_bot_today, 'taken_from_bot_7d', v_bot_7d, 'daily', v_daily)
  );
end;
$$;

create or replace function public.set_spotify_refresh_enabled(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change Spotify metadata refresh.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  select s.enabled into v_before from private.spotify_refresh_settings s where s.id for update;
  if p_enabled and exists (select 1 from private.spotify_refresh_settings s where s.id and s.approved_at is null) then
    raise exception using errcode = '55000', message = 'spotify_refresh_not_approved';
  end if;
  if v_before = p_enabled then
    return jsonb_build_object('status', 'unchanged', 'enabled', p_enabled);
  end if;
  update private.spotify_refresh_settings s
     set enabled = p_enabled, changed_at = now(), changed_by = (select auth.uid())
   where s.id;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting', md5('spotify_metadata_refresh')::uuid, 'Spotify metadata refresh', 'updated',
            jsonb_build_object('spotify_refresh', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$$;

create function public.end_spotify_refresh_wait()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings private.spotify_refresh_settings;
  v_now timestamp with time zone := clock_timestamp();
  -- Spotify counts over 30 seconds, and its quota over a day. What lasts longer than this is not one of its usual waits.
  v_usual constant interval := interval '7 days';
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change Spotify metadata refresh.';
  end if;
  select * into v_settings from private.spotify_refresh_settings s where s.id for update;
  if v_settings.paused_until is null or v_settings.paused_until <= v_now then
    return jsonb_build_object('status', 'no_wait');
  end if;
  if v_settings.paused_at is null or v_settings.paused_until - v_settings.paused_at <= v_usual or v_now < v_settings.paused_at + v_usual then
    raise exception using errcode = '55000', message = 'spotify_wait_holds';
  end if;
  update private.spotify_refresh_settings s set paused_until = null, pause_reason = null, paused_at = null where s.id;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting', md5('spotify_metadata_refresh')::uuid, 'Spotify metadata refresh', 'updated',
            jsonb_build_object('spotify_wait', jsonb_build_object('from', v_settings.paused_until, 'to', null)));
  return jsonb_build_object('status', 'ended');
end;
$$;
comment on function public.end_spotify_refresh_wait() is
  'FT-0414: full administrators end a Spotify wait that is far longer than its usual limits, after its first seven days. The next run asks once and stops again if Spotify still refuses. Recorded in the audit log.';
revoke all on function public.end_spotify_refresh_wait() from public, anon, authenticated, service_role;
grant execute on function public.end_spotify_refresh_wait() to authenticated;

-- Carriage-return guard (DR-144).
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
