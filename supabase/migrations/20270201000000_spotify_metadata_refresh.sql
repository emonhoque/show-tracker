-- MIG-195 (V2.3.9, after MIG-194):
-- Spotify Metadata Refresh (FT-0414, DEC-1083): extends FT-0396 (MIG-119) into one unified refresh job for
-- artists (pictures, plus differing Spotify names shown to administrators), releases (name, kind, date, track count,
-- picture and credits, preserving artist_id and Apple Music links), and Top Picks music_references (name, artists,
-- picture, never touching kept_at).
--
-- Starts DISABLED (enabled = false) pending the Spotify terms review (DR-543) and owner activation approval.
-- Keeps check timestamps and failure/mismatch state in private tables so public.artists is only updated when a
-- picture actually changes (avoiding needless badge_input_epoch bumps) and job-triggered picture updates do not
-- record old Spotify image URLs in the permanent audit log.
--
-- Adds service_role contract helper public.bot_mark_spotify_releases_read(text[]) so the Music Bot can pass on
-- releases it already fetched from Spotify, and updates claim_release_announcements so a corrected release date on
-- an older release never triggers a Discord announcement.
begin;
set local lock_timeout = '5s';

create table private.spotify_refresh_settings (
  id           boolean primary key default true check (id),
  enabled      boolean not null default false,
  paused_until timestamp with time zone,
  pause_reason text check (pause_reason is null or pause_reason in ('rate_limited', 'quota_exceeded')),
  changed_at   timestamp with time zone,
  changed_by   uuid references auth.users (id) on delete set null
);
comment on table private.spotify_refresh_settings is
  'FT-0414: switch and Spotify wait window for the unified Spotify metadata refresh. Starts disabled.';
alter table private.spotify_refresh_settings enable row level security;
revoke all on table private.spotify_refresh_settings from public, anon, authenticated, service_role;

insert into private.spotify_refresh_settings default values;

create table private.spotify_refresh_artist_state (
  artist_id    uuid primary key references public.artists (id) on delete cascade,
  status       text not null default 'ok' check (status in ('ok', 'failed', 'gone')),
  error_code   text check (error_code is null or error_code ~ '^[a-z0-9_]{1,40}$'),
  failed_at    timestamp with time zone,
  spotify_name text,
  updated_at   timestamp with time zone not null default now()
);
comment on table private.spotify_refresh_artist_state is
  'FT-0414: latest Spotify refresh outcome and any differing Spotify artist name (shown to administrators; artist_name is never overwritten automatically).';
alter table private.spotify_refresh_artist_state enable row level security;
revoke all on table private.spotify_refresh_artist_state from public, anon, authenticated, service_role;

create table private.spotify_refresh_release_checks (
  release_id            uuid primary key references public.releases (id) on delete cascade,
  checked_at            timestamp with time zone,
  source                text not null default 'job' check (source in ('job', 'bot', 'manual')),
  status                text not null default 'ok' check (status in ('ok', 'failed', 'gone')),
  error_code            text check (error_code is null or error_code ~ '^[a-z0-9_]{1,40}$'),
  failed_at             timestamp with time zone,
  suppress_announcement boolean not null default false,
  updated_at            timestamp with time zone not null default now()
);
comment on table private.spotify_refresh_release_checks is
  'FT-0414: when each release was last refreshed from Spotify (by the refresh job, Music Bot, or manual refresh), failure state, and whether a date correction suppresses Discord announcement.';
alter table private.spotify_refresh_release_checks enable row level security;
revoke all on table private.spotify_refresh_release_checks from public, anon, authenticated, service_role;

create table private.spotify_refresh_reference_checks (
  reference_id uuid primary key references public.music_references (id) on delete cascade,
  checked_at   timestamp with time zone,
  status       text not null default 'ok' check (status in ('ok', 'failed', 'gone')),
  error_code   text check (error_code is null or error_code ~ '^[a-z0-9_]{1,40}$'),
  failed_at    timestamp with time zone,
  updated_at   timestamp with time zone not null default now()
);
comment on table private.spotify_refresh_reference_checks is
  'FT-0414: when each Top Picks music_reference was last refreshed from Spotify and its outcome (kept_at on music_references is never touched).';
alter table private.spotify_refresh_reference_checks enable row level security;
revoke all on table private.spotify_refresh_reference_checks from public, anon, authenticated, service_role;

create table private.spotify_refresh_daily_stats (
  day                  date primary key,
  requests             integer not null default 0 check (requests >= 0),
  artists_checked      integer not null default 0 check (artists_checked >= 0),
  artists_changed      integer not null default 0 check (artists_changed >= 0),
  releases_checked     integer not null default 0 check (releases_checked >= 0),
  releases_changed     integer not null default 0 check (releases_changed >= 0),
  references_checked   integer not null default 0 check (references_checked >= 0),
  references_changed   integer not null default 0 check (references_changed >= 0),
  taken_from_bot       integer not null default 0 check (taken_from_bot >= 0),
  gone_count           integer not null default 0 check (gone_count >= 0),
  failed_count         integer not null default 0 check (failed_count >= 0),
  rate_limited_count   integer not null default 0 check (rate_limited_count >= 0),
  quota_exceeded_count integer not null default 0 check (quota_exceeded_count >= 0)
);
comment on table private.spotify_refresh_daily_stats is
  'FT-0414 / FT-0411: small daily totals of Spotify refresh requests and outcomes kept beyond the 30-day job_runs retention.';
alter table private.spotify_refresh_daily_stats enable row level security;
revoke all on table private.spotify_refresh_daily_stats from public, anon, authenticated, service_role;

-- Leave automated Spotify refresh picture updates out of the permanent audit log so old Spotify image URLs are not
-- retained as historical copies; human edits and MIG-119's record_artist_picture remain audited as before.
create or replace function private.audit_row()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_type text := case tg_table_name when 'shows' then 'show' when 'show_series' then 'group'
    when 'artists' then 'artist' when 'secret_badge_definitions' then 'secret_badge' else 'venue' end;
  v_label text := case tg_table_name when 'shows' then 'title' when 'artists' then 'artist_name' else 'name' end;
  v_operation text := case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  v_row jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_rule record;
  v_from jsonb;
  v_to jsonb;
begin
  if tg_table_name = 'artists' and tg_op = 'UPDATE'
     and current_setting('role', true) = 'service_role'
     and nullif(current_setting('show_tracker.spotify_refresh', true), '') = '1' then
    return null;
  end if;

  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  v_row := case when tg_op = 'DELETE' then v_old else v_new end;

  for v_rule in select r.column_name, r.rule from private.audit_rules() r
                 where r.table_name = tg_table_name and r.rule <> 'excluded' loop
    v_from := nullif(nullif(v_old -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    v_to := nullif(nullif(v_new -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    continue when v_from is not distinct from v_to;
    v_changes := v_changes || jsonb_build_object(v_rule.column_name, private.audit_change(v_rule.rule, v_from, v_to));
  end loop;

  if (tg_op <> 'UPDATE' or v_changes <> '{}'::jsonb) and not private.audit_count_import(tg_table_name, v_operation) then
    insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    values (private.audit_event(), v_type, (v_row ->> 'id')::uuid, coalesce(nullif(v_row ->> v_label, ''), 'Untitled'),
            case when v_type = 'show' then private.audit_date((v_row ->> 'date_time')::timestamptz) end,
            v_operation, v_changes)
    on conflict (event_id, entity_type, entity_id) do update set
      entity_label = excluded.entity_label,
      entity_detail = excluded.entity_detail,
      operation = case when c.operation = 'created' and excluded.operation <> 'deleted' then 'created' else excluded.operation end,
      changes = private.audit_merge(c.changes, excluded.changes);
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return null;
end;
$function$;

-- Never announce an old release just because Spotify corrected its release_date into the 2-day announcement window.
create or replace function public.claim_release_announcements(p_limit integer default 1)
 returns table(id uuid, guild_id text, channel_id text, attempts integer, release_spotify_id text, name text, release_type text, release_date date, spotify_url text, apple_music_url text, image_url text, total_tracks integer, artists jsonb)
 language plpgsql
 security definer
 set search_path to ''
as $function$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_limit integer := least(greatest(coalesce(p_limit, 1), 1), 50);
  v_guild text;
  v_channel text;
  v_from date;
  v_ids uuid[];
  v_new uuid[];
begin
  perform private.record_discord_claim('releases');
  perform pg_advisory_xact_lock(hashtext('public.claim_release_announcements'));

  update public.discord_release_posts d set status = 'cancelled', next_attempt_at = null, last_error = 'obsolete'
    where d.status = 'pending' and not exists (
      select 1 from public.releases r
        where r.spotify_id = d.release_spotify_id and r.release_date between v_today - 2 and v_today
          and private.release_credits_tracked_artist(r.artist_id, r.artists)
          and not exists (select 1 from private.spotify_refresh_release_checks c where c.release_id = r.id and c.suppress_announcement));

  select t.guild_id, t.channel_id, t.announce_from into v_guild, v_channel, v_from from private.discord_destination('releases') t;
  if v_guild is null or v_channel is null or v_from is null then
    return;
  end if;

  with picked as (
    select d.id from public.discord_release_posts d
      where d.status = 'pending' and (d.next_attempt_at is null or d.next_attempt_at <= now())
      order by d.posted_at, d.id
      limit v_limit
      for update skip locked
  ), claimed as (
    update public.discord_release_posts d
      set status = 'claiming', claimed_at = now(), guild_id = v_guild, channel_id = v_channel
      from picked where d.id = picked.id
      returning d.id
  )
  select coalesce(array_agg(c.id), '{}'::uuid[]) into v_ids from claimed c;

  with fresh as (
    insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, release_id, status, claimed_at)
      select v_guild, v_channel, r.spotify_id, r.id, 'claiming', now()
        from public.releases r
        where r.release_date between greatest(v_from, v_today - 2) and v_today
          and private.release_credits_tracked_artist(r.artist_id, r.artists)
          and not exists (select 1 from public.discord_release_posts h where h.release_spotify_id = r.spotify_id)
          and not exists (select 1 from private.spotify_refresh_release_checks c where c.release_id = r.id and c.suppress_announcement)
        order by r.release_date, r.created_at, r.spotify_id
        limit v_limit - cardinality(v_ids)
      on conflict (guild_id, channel_id, release_spotify_id) do nothing
      returning id
  )
  select coalesce(array_agg(f.id), '{}'::uuid[]) into v_new from fresh f;

  return query
    select d.id, d.guild_id, d.channel_id, d.attempts, d.release_spotify_id, private.discord_text(r.name), r.release_type,
           r.release_date,
           case when r.spotify_url like 'https://%' then r.spotify_url end,
           r.apple_music_url,
           case when r.image_url like 'https://%' then r.image_url end,
           r.total_tracks,
           coalesce((select jsonb_agg(case when jsonb_typeof(e.value) = 'object' and e.value ? 'name'
                                        then e.value || jsonb_build_object('name', private.discord_text(e.value ->> 'name'))
                                        else e.value end order by e.ord)
                       from jsonb_array_elements(case when jsonb_typeof(r.artists) = 'array' then r.artists else '[]'::jsonb end)
                              with ordinality e(value, ord)), '[]'::jsonb)
      from public.discord_release_posts d
      join public.releases r on r.spotify_id = d.release_spotify_id
      where d.id = any (v_ids || v_new)
      order by r.release_date, d.release_spotify_id;
end;
$function$;

create function public.spotify_refresh_begin(p_trigger text, p_retry_failed boolean default false)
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
begin
  if p_trigger is null or p_trigger not in ('scheduled', 'administrator') or p_retry_failed is null then
    raise exception using errcode = '22023', message = 'Invalid Spotify refresh trigger.';
  end if;

  select * into v_settings from private.spotify_refresh_settings s where s.id for update;
  if p_trigger = 'scheduled' and not v_settings.enabled then
    return jsonb_build_object('status', 'disabled');
  end if;

  if v_settings.paused_until is not null then
    if v_settings.paused_until > v_now then
      return jsonb_build_object('status', 'waiting', 'paused_until', v_settings.paused_until, 'pause_reason', v_settings.pause_reason);
    end if;
    update private.spotify_refresh_settings s set paused_until = null, pause_reason = null where s.id;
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

  with due_artists as (
    select 'artist'::text as kind, a.id, a.spotify_id, a.image_url, a.artist_name, null::text as ref_kind,
           null::text as release_name, null::text as release_type, null::date as release_date, null::integer as total_tracks, null::jsonb as release_artists,
           coalesce(c.checked_at, s.failed_at, '-infinity'::timestamptz) as sort_at
      from public.artists a
      left join private.artist_picture_checks c on c.artist_id = a.id
      left join private.spotify_refresh_artist_state s on s.artist_id = a.id
     where a.spotify_id ~ '^[A-Za-z0-9]{22}$'
       and (c.checked_at is null or c.checked_at < v_now - interval '6 days 12 hours')
     order by coalesce(c.checked_at, s.failed_at) asc nulls first, a.id
     limit v_artist_cap
  ), due_releases as (
    select 'release'::text as kind, r.id, r.spotify_id, r.image_url, null::text as artist_name, null::text as ref_kind,
           r.name as release_name, r.release_type, r.release_date, r.total_tracks, r.artists as release_artists,
           coalesce(c.checked_at, c.failed_at, r.created_at, '-infinity'::timestamptz) as sort_at
      from public.releases r
      left join private.spotify_refresh_release_checks c on c.release_id = r.id
     where r.spotify_id ~ '^[A-Za-z0-9]{22}$'
       and coalesce(c.checked_at, r.created_at) < v_now - interval '6 days 12 hours'
     order by coalesce(c.checked_at, c.failed_at, r.created_at) asc nulls first, r.id
     limit v_release_cap
  ), due_references as (
    select 'reference'::text as kind, m.id, m.spotify_id, m.image_url, m.name as artist_name, m.kind as ref_kind,
           m.artists as release_name, null::text as release_type, null::date as release_date, null::integer as total_tracks, null::jsonb as release_artists,
           coalesce(c.checked_at, c.failed_at, '-infinity'::timestamptz) as sort_at
      from public.music_references m
      left join private.spotify_refresh_reference_checks c on c.reference_id = m.id
     where m.spotify_id ~ '^[A-Za-z0-9]{22}$'
       and (c.checked_at is null or c.checked_at < v_now - interval '6 days 12 hours')
     order by coalesce(c.checked_at, c.failed_at) asc nulls first, m.id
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
comment on function public.spotify_refresh_begin(text, boolean) is
  'FT-0414 (service_role): opens one bounded Spotify metadata refresh run, respecting the enabled switch, Spotify wait window, single-flight lease and weekly cadence.';

create function public.record_spotify_artist_refresh(
  p_artist_id      uuid,
  p_spotify_id     text,
  p_expected_image text,
  p_image          text,
  p_spotify_name   text,
  p_outcome        text,
  p_error_code     text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_artist record;
  v_result text := 'unchanged';
  v_name text := nullif(btrim(p_spotify_name), '');
  v_mismatch text;
begin
  if p_outcome is null or p_outcome not in ('ok', 'gone', 'failed') then
    raise exception using errcode = '22023', message = 'Invalid artist refresh outcome.';
  end if;
  if p_error_code is not null and p_error_code !~ '^[a-z0-9_]{1,40}$' then
    raise exception using errcode = '22023', message = 'Invalid error code.';
  end if;
  if p_outcome = 'failed' then
    if exists (select 1 from public.artists a where a.id = p_artist_id) then
      insert into private.spotify_refresh_artist_state as s (artist_id, status, error_code, failed_at, updated_at)
      values (p_artist_id, 'failed', coalesce(p_error_code, 'spotify_error'), now(), now())
      on conflict (artist_id) do update set status = 'failed', error_code = excluded.error_code, failed_at = excluded.failed_at, updated_at = excluded.updated_at;
    end if;
    return 'failed';
  end if;

  if p_image is not null and p_image !~* '^https://i\.scdn\.co/[^[:space:]]+$' then
    raise exception using errcode = '22023', message = 'That is not a Spotify picture.';
  end if;

  select a.spotify_id, a.image_url, a.artist_name into v_artist from public.artists a where a.id = p_artist_id for update;
  if not found or v_artist.spotify_id is distinct from p_spotify_id then
    return 'moved_on';
  end if;

  if p_outcome = 'gone' then
    insert into private.artist_picture_checks as c (artist_id, checked_at) values (p_artist_id, now())
      on conflict (artist_id) do update set checked_at = excluded.checked_at;
    insert into private.spotify_refresh_artist_state as s (artist_id, status, error_code, failed_at, updated_at)
      values (p_artist_id, 'gone', 'not_found', null, now())
      on conflict (artist_id) do update set status = 'gone', error_code = 'not_found', failed_at = null, updated_at = excluded.updated_at;
    return 'gone';
  end if;

  if p_image is not null
     and v_artist.image_url is not distinct from p_expected_image
     and (v_artist.image_url is null or v_artist.image_url ~* '^https://i\.scdn\.co/')
     and p_image is distinct from v_artist.image_url then
    perform set_config('show_tracker.spotify_refresh', '1', true);
    update public.artists set image_url = p_image where id = p_artist_id;
    v_result := 'changed';
  end if;

  v_mismatch := case when v_name is not null and v_name is distinct from v_artist.artist_name then left(v_name, 200) else null end;
  insert into private.artist_picture_checks as c (artist_id, checked_at) values (p_artist_id, now())
    on conflict (artist_id) do update set checked_at = excluded.checked_at;
  insert into private.spotify_refresh_artist_state as s (artist_id, status, error_code, failed_at, spotify_name, updated_at)
    values (p_artist_id, 'ok', null, null, v_mismatch, now())
    on conflict (artist_id) do update set status = 'ok', error_code = null, failed_at = null, spotify_name = excluded.spotify_name, updated_at = excluded.updated_at;

  return v_result;
end;
$$;
comment on function public.record_spotify_artist_refresh(uuid, text, text, text, text, text, text) is
  'FT-0414 (service_role): records one Spotify artist refresh outcome. Updates image_url only when changed and not uploaded, records differing Spotify name without changing artist_name, and avoids audit log copies.';

create function public.record_spotify_release_refresh(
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
      v_suppress := true;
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
    suppress_announcement = c.suppress_announcement or excluded.suppress_announcement,
    updated_at = excluded.updated_at;

  return v_result;
end;
$$;
comment on function public.record_spotify_release_refresh(uuid, text, text, text, date, integer, text, text, jsonb, text, text) is
  'FT-0414 (service_role): updates stored release metadata from Spotify while preserving artist_id and Apple Music links, and suppresses Discord re-announcement when an old release date changes.';

create function public.record_spotify_reference_refresh(
  p_reference_id uuid,
  p_spotify_id   text,
  p_name         text,
  p_artists      text,
  p_image        text,
  p_outcome      text,
  p_error_code   text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref record;
  v_result text := 'unchanged';
  v_name text := left(nullif(btrim(p_name), ''), 300);
  v_artists text := left(nullif(btrim(p_artists), ''), 500);
  v_image text;
begin
  if p_outcome is null or p_outcome not in ('ok', 'gone', 'failed') then
    raise exception using errcode = '22023', message = 'Invalid reference refresh outcome.';
  end if;
  if p_error_code is not null and p_error_code !~ '^[a-z0-9_]{1,40}$' then
    raise exception using errcode = '22023', message = 'Invalid error code.';
  end if;
  if p_outcome = 'failed' then
    if exists (select 1 from public.music_references m where m.id = p_reference_id) then
      insert into private.spotify_refresh_reference_checks as c (reference_id, status, error_code, failed_at, updated_at)
      values (p_reference_id, 'failed', coalesce(p_error_code, 'spotify_error'), now(), now())
      on conflict (reference_id) do update set status = 'failed', error_code = excluded.error_code, failed_at = excluded.failed_at, updated_at = excluded.updated_at;
    end if;
    return 'failed';
  end if;

  select m.kind, m.spotify_id, m.name, m.artists, m.image_url into v_ref from public.music_references m where m.id = p_reference_id for update;
  if not found or v_ref.spotify_id is distinct from p_spotify_id then
    return 'moved_on';
  end if;

  if p_outcome = 'gone' then
    insert into private.spotify_refresh_reference_checks as c (reference_id, checked_at, status, error_code, failed_at, updated_at)
    values (p_reference_id, now(), 'gone', 'not_found', null, now())
    on conflict (reference_id) do update set checked_at = excluded.checked_at, status = 'gone', error_code = 'not_found', failed_at = null, updated_at = excluded.updated_at;
    return 'gone';
  end if;

  if v_name is null or (v_ref.kind <> 'artist' and v_artists is null) then
    raise exception using errcode = '22023', message = 'Incomplete music reference metadata.';
  end if;
  if p_image is not null and p_image !~ '^https://i\.scdn\.co/image/[A-Za-z0-9]{1,200}$' then
    raise exception using errcode = '22023', message = 'That is not a Spotify reference picture.';
  end if;

  v_image := coalesce(p_image, v_ref.image_url);
  if v_ref.kind = 'artist' then
    v_artists := null;
  end if;

  if v_ref.name is distinct from v_name or v_ref.artists is distinct from v_artists or v_ref.image_url is distinct from v_image then
    -- kept_at is intentionally untouched so refresh never alters reference retention lifetime.
    update public.music_references set name = v_name, artists = v_artists, image_url = v_image where id = p_reference_id;
    v_result := 'changed';
  end if;

  insert into private.spotify_refresh_reference_checks as c (reference_id, checked_at, status, error_code, failed_at, updated_at)
  values (p_reference_id, now(), 'ok', null, null, now())
  on conflict (reference_id) do update set checked_at = excluded.checked_at, status = 'ok', error_code = null, failed_at = null, updated_at = excluded.updated_at;

  return v_result;
end;
$$;
comment on function public.record_spotify_reference_refresh(uuid, text, text, text, text, text, text) is
  'FT-0414 (service_role): updates Top Picks music_references metadata from Spotify without touching kept_at.';

create function public.spotify_refresh_finish(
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
           pause_reason = p_pause_reason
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
comment on function public.spotify_refresh_finish(uuid, text, jsonb, text, integer, text, integer, jsonb) is
  'FT-0414 (service_role): finishes the job_runs lease, records any Spotify rate-limit/quota wait window, and adds daily request totals.';

create function public.mark_spotify_releases_checked(p_spotify_ids text[], p_source text default 'manual')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_marked integer := 0;
  v_newly_from_bot integer := 0;
  v_day date := (now() at time zone 'America/New_York')::date;
begin
  if p_source is null or p_source not in ('bot', 'manual') then
    raise exception using errcode = '22023', message = 'Invalid check source.';
  end if;
  if p_spotify_ids is null or cardinality(p_spotify_ids) = 0 then
    return 0;
  end if;
  if cardinality(p_spotify_ids) > 1000 then
    raise exception using errcode = '22023', message = 'At most 1,000 releases may be marked at once.';
  end if;

  with target as (
    select distinct r.id,
           (c.release_id is null or c.checked_at is null or c.checked_at < now() - interval '12 hours') as count_bot
      from public.releases r
      left join private.spotify_refresh_release_checks c on c.release_id = r.id
     where r.spotify_id = any (p_spotify_ids)
  ), upserted as (
    insert into private.spotify_refresh_release_checks as c (release_id, checked_at, source, status, error_code, failed_at, updated_at)
    select t.id, now(), p_source, 'ok', null, null, now() from target t
    on conflict (release_id) do update set
      checked_at = excluded.checked_at,
      source = excluded.source,
      status = 'ok',
      error_code = null,
      failed_at = null,
      updated_at = excluded.updated_at
    returning 1
  )
  select (select count(*) from upserted)::integer,
         (select count(*) from target t where p_source = 'bot' and t.count_bot)::integer
    into v_marked, v_newly_from_bot;

  if p_source = 'bot' and v_newly_from_bot > 0 then
    insert into private.spotify_refresh_daily_stats (day, taken_from_bot)
    values (v_day, v_newly_from_bot)
    on conflict (day) do update set taken_from_bot = spotify_refresh_daily_stats.taken_from_bot + excluded.taken_from_bot;
  end if;
  return v_marked;
end;
$$;
comment on function public.mark_spotify_releases_checked(text[], text) is
  'FT-0414 (service_role): marks releases already read from Spotify (manual refresh or Music Bot) so the weekly refresh skips re-fetching them.';

create function public.bot_mark_spotify_releases_read(p_spotify_ids text[])
returns integer
language sql
security definer
set search_path = ''
as $$ select public.mark_spotify_releases_checked(p_spotify_ids, 'bot') $$;
comment on function public.bot_mark_spotify_releases_read(text[]) is
  'Bot service contract §4A (service_role): marks releases the Music Bot just read from Spotify as fresh, counting results taken over from the bot.';

create function public.admin_spotify_refresh_status()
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
    'paused_until', case when v_settings.paused_until is not null and v_settings.paused_until > v_now then v_settings.paused_until else null end,
    'pause_reason', case when v_settings.paused_until is not null and v_settings.paused_until > v_now then v_settings.pause_reason else null end,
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
comment on function public.admin_spotify_refresh_status() is
  'FT-0414: full administrators read Spotify metadata refresh coverage, freshness, wait window, recent runs, daily request totals and differing artist names.';

create function public.set_spotify_refresh_enabled(p_enabled boolean)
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
comment on function public.set_spotify_refresh_enabled(boolean) is
  'FT-0414: full administrators pause or resume the scheduled Spotify metadata refresh, recorded in the audit log.';

create function public.admin_spotify_refresh_daily_totals(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 90);
  v_today date := (now() at time zone 'America/New_York')::date;
  v_requests integer := 0;
  v_taken integer := 0;
  v_daily jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read Spotify refresh totals.';
  end if;
  select coalesce(sum(d.requests), 0)::integer,
         coalesce(sum(d.taken_from_bot), 0)::integer,
         coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'requests', d.requests, 'taken_from_bot', d.taken_from_bot) order by d.day asc), '[]'::jsonb)
    into v_requests, v_taken, v_daily
    from private.spotify_refresh_daily_stats d
   where d.day >= v_today - (v_days - 1);
  return jsonb_build_object('days', v_days, 'requests', v_requests, 'taken_from_bot', v_taken, 'daily', v_daily);
end;
$$;
comment on function public.admin_spotify_refresh_daily_totals(integer) is
  'FT-0414 / FT-0411: small daily totals of Spotify refresh requests for the Infrastructure page (full administrators only).';

revoke all on function
  public.spotify_refresh_begin(text, boolean),
  public.record_spotify_artist_refresh(uuid, text, text, text, text, text, text),
  public.record_spotify_release_refresh(uuid, text, text, text, date, integer, text, text, jsonb, text, text),
  public.record_spotify_reference_refresh(uuid, text, text, text, text, text, text),
  public.spotify_refresh_finish(uuid, text, jsonb, text, integer, text, integer, jsonb),
  public.mark_spotify_releases_checked(text[], text),
  public.bot_mark_spotify_releases_read(text[]),
  public.admin_spotify_refresh_status(),
  public.set_spotify_refresh_enabled(boolean),
  public.admin_spotify_refresh_daily_totals(integer)
  from public, anon, authenticated, service_role;

grant execute on function
  public.spotify_refresh_begin(text, boolean),
  public.record_spotify_artist_refresh(uuid, text, text, text, text, text, text),
  public.record_spotify_release_refresh(uuid, text, text, text, date, integer, text, text, jsonb, text, text),
  public.record_spotify_reference_refresh(uuid, text, text, text, text, text, text),
  public.spotify_refresh_finish(uuid, text, jsonb, text, integer, text, integer, jsonb),
  public.mark_spotify_releases_checked(text[], text),
  public.bot_mark_spotify_releases_read(text[])
  to service_role;

grant execute on function
  public.admin_spotify_refresh_status(),
  public.set_spotify_refresh_enabled(boolean),
  public.admin_spotify_refresh_daily_totals(integer)
  to authenticated;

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
