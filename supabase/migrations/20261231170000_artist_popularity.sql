-- MIG-100 (WS-H, FT-0355): artist popularity for the Recap "My Festival Lineup" artwork. One annual snapshot per tracked artist
-- (Spotify listeners and followers, 1001Tracklists support, Beatport and Traxsource DJ chart counts), the provider's request budget,
-- and the administrator-only functions that claim a request, record a result and report progress. Additive. Nothing here calls a provider.
-- A value the provider did not return stays null (unknown), never zero. The artwork orders equals by Spotify listeners; the other figures are kept so the metric can change without refetching.
begin;

create table public.artist_popularity (
  artist_id               uuid not null references public.artists (id) on delete cascade,
  year                    smallint not null,
  provider                text not null default 'songstats',
  spotify_id              text not null,
  songstats_artist_id     text,
  retrieved_on            date not null default current_date,
  spotify_listeners       bigint,
  spotify_followers       bigint,
  tracklist_unique_support integer,
  tracklist_total_support integer,
  beatport_dj_charts      integer,
  traxsource_dj_charts    integer,
  constraint artist_popularity_pkey primary key (artist_id, year),
  constraint artist_popularity_year check (year between 2000 and 2100),
  constraint artist_popularity_provider check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  constraint artist_popularity_spotify check (spotify_id ~ '^[A-Za-z0-9]{22}$'),
  constraint artist_popularity_values check (
    coalesce(spotify_listeners, 0) >= 0 and coalesce(spotify_followers, 0) >= 0 and coalesce(tracklist_unique_support, 0) >= 0
    and coalesce(tracklist_total_support, 0) >= 0 and coalesce(beatport_dj_charts, 0) >= 0 and coalesce(traxsource_dj_charts, 0) >= 0)
);
comment on table public.artist_popularity is
  'One provider snapshot of an artist''s popularity per year (WS-H, FT-0355). Read by members (the Recap artwork orders equal billing by it); written only by public.record_artist_popularity (administrators). Null means unknown.';
alter table public.artist_popularity enable row level security;
revoke all on table public.artist_popularity from public, anon, authenticated, service_role;
grant select on table public.artist_popularity to authenticated;
create policy artist_popularity_select on public.artist_popularity
  for select to authenticated using ((select private.is_member()));

-- The provider's request budget: one row per provider, a 24 hour period, a hard cap below the provider's own allowance.
create table private.provider_quota (
  provider     text primary key,
  period_start timestamp with time zone not null,
  attempted    integer not null default 0,
  -- One batch at a time: a batch holds this lease for at most 90 seconds, so two cannot overlap or break the provider's 1 a second limit.
  lease_until  timestamp with time zone,
  constraint provider_quota_attempted check (attempted >= 0)
);
-- A deliberate refresh of one year's snapshots: the day it began. Artists whose snapshot for that year is older than this are stale.
create table private.popularity_refresh (
  year  smallint primary key,
  since date not null
);
alter table private.popularity_refresh enable row level security;
revoke all on table private.popularity_refresh from public, anon, authenticated, service_role;
alter table private.provider_quota enable row level security;
revoke all on table private.provider_quota from public, anon, authenticated, service_role;

-- Counts one attempted request before it is sent (a failure or a retry is an attempt too). The row is locked while it is counted, so
-- overlapping calls and separate invocations share one count, kept in the table and surviving a restart. Returns the attempts still
-- available after this one, or -1 when the period's cap of 18 is spent and nothing may be sent.
create function public.claim_popularity_request() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_start timestamp with time zone;
  v_used integer;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  insert into private.provider_quota (provider, period_start, attempted) values ('songstats', now(), 0) on conflict (provider) do nothing;
  select period_start, attempted into v_start, v_used from private.provider_quota where provider = 'songstats' for update;
  if now() >= v_start + interval '24 hours' then
    v_start := now();
    v_used := 0;
  end if;
  if v_used >= 18 then
    update private.provider_quota set period_start = v_start, attempted = v_used where provider = 'songstats';
    return -1;
  end if;
  update private.provider_quota set period_start = v_start, attempted = v_used + 1 where provider = 'songstats';
  return 17 - v_used;
end;
$$;

-- The years an import may target: the current calendar year and the one before (an import begun in December finishes in January);
-- one more year of room covers the hours when the database date is already the next year but Eastern time is not. The application offers two.
create function private.popularity_year_ok(p_year integer) returns boolean
language sql immutable set search_path = ''
as $$ select p_year between extract(year from current_date)::integer - 2 and extract(year from current_date)::integer $$;
revoke all on function private.popularity_year_ok(integer) from public, anon, authenticated, service_role;

-- One batch at a time. Returns false while another batch holds the lease.
create function public.begin_popularity_batch() returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_lease timestamp with time zone;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  insert into private.provider_quota (provider, period_start, attempted) values ('songstats', now(), 0) on conflict (provider) do nothing;
  select lease_until into v_lease from private.provider_quota where provider = 'songstats' for update;
  if v_lease is not null and v_lease > now() then
    return false;
  end if;
  update private.provider_quota set lease_until = now() + interval '90 seconds' where provider = 'songstats';
  return true;
end;
$$;

create function public.end_popularity_batch() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  update private.provider_quota set lease_until = null where provider = 'songstats';
end;
$$;

-- Starts (or continues) a deliberate refresh of one year's snapshots. A refresh already under way keeps its start day, so it can be
-- finished across days; once nothing is stale, the next call begins a new one. Returns the start day.
create function public.start_popularity_refresh(p_year integer) returns date
language plpgsql security definer set search_path = ''
as $$
declare
  v_since date;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  if not private.popularity_year_ok(p_year) then
    raise exception 'That year cannot be imported' using errcode = '22023';
  end if;
  select since into v_since from private.popularity_refresh where year = p_year;
  if v_since is not null and exists (select 1 from public.artist_popularity p where p.year = p_year and p.retrieved_on < v_since) then
    return v_since;
  end if;
  insert into private.popularity_refresh (year, since) values (p_year, current_date)
    on conflict (year) do update set since = excluded.since;
  return current_date;
end;
$$;

-- What an import of the chosen year still has to fetch. Resume (the default) takes only the tracked artists with no snapshot for that
-- year. Refresh also takes the year's snapshots older than the refresh start day, oldest first. No other year is ever touched.
create function public.next_popularity_artists(p_year integer, p_limit integer default 6, p_refresh boolean default false)
returns table (artist_id uuid, spotify_id text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_since date;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  if not private.popularity_year_ok(p_year) then
    raise exception 'That year cannot be imported' using errcode = '22023';
  end if;
  if p_refresh then
    select since into v_since from private.popularity_refresh where year = p_year;
  end if;
  return query
    select a.id, a.spotify_id
      from public.artists a
      left join public.artist_popularity p on p.artist_id = a.id and p.year = p_year
     where a.spotify_id is not null
       and (p.artist_id is null or (v_since is not null and p.retrieved_on < v_since))
     order by (p.artist_id is not null), p.retrieved_on, a.artist_name, a.id
     limit greatest(1, least(coalesce(p_limit, 6), 10));
end;
$$;

-- Records one result. The Spotify identity must be the artist's own, so a result can never be filed under the wrong artist.
-- An empty value object (the provider does not know the artist) records the attempt without overwriting an earlier snapshot, and a refresh keeps
-- the last known figure where the provider now returns none. Only the named year's row changes.
create function public.record_artist_popularity(p_artist_id uuid, p_year integer, p_spotify_id text, p_values jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_known boolean;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  if not private.popularity_year_ok(p_year) then
    raise exception 'That year cannot be imported' using errcode = '22023';
  end if;
  if not exists (select 1 from public.artists a where a.id = p_artist_id and a.spotify_id = p_spotify_id) then
    raise exception 'The Spotify identity is not this artist''s' using errcode = '22023';
  end if;
  v_known := p_values is not null and p_values <> '{}'::jsonb;
  insert into public.artist_popularity as t (artist_id, year, spotify_id, songstats_artist_id, retrieved_on, spotify_listeners, spotify_followers,
      tracklist_unique_support, tracklist_total_support, beatport_dj_charts, traxsource_dj_charts)
  values (p_artist_id, p_year, p_spotify_id, nullif(p_values ->> 'songstats_artist_id', ''), current_date,
      (p_values ->> 'spotify_listeners')::bigint, (p_values ->> 'spotify_followers')::bigint,
      (p_values ->> 'tracklist_unique_support')::integer, (p_values ->> 'tracklist_total_support')::integer,
      (p_values ->> 'beatport_dj_charts')::integer, (p_values ->> 'traxsource_dj_charts')::integer)
  on conflict (artist_id, year) do update set
      spotify_id = excluded.spotify_id, songstats_artist_id = coalesce(excluded.songstats_artist_id, t.songstats_artist_id), retrieved_on = excluded.retrieved_on,
      spotify_listeners = coalesce(excluded.spotify_listeners, t.spotify_listeners), spotify_followers = coalesce(excluded.spotify_followers, t.spotify_followers),
      tracklist_unique_support = coalesce(excluded.tracklist_unique_support, t.tracklist_unique_support),
      tracklist_total_support = coalesce(excluded.tracklist_total_support, t.tracklist_total_support),
      beatport_dj_charts = coalesce(excluded.beatport_dj_charts, t.beatport_dj_charts),
      traxsource_dj_charts = coalesce(excluded.traxsource_dj_charts, t.traxsource_dj_charts)
   where v_known;
end;
$$;

-- Progress for the year and the request budget of the current period.
create function public.popularity_status(p_year integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_start timestamp with time zone;
  v_used integer;
  v_since date;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  select since into v_since from private.popularity_refresh where year = p_year;
  select period_start, attempted into v_start, v_used from private.provider_quota where provider = 'songstats';
  if v_start is null or now() >= v_start + interval '24 hours' then
    v_start := null;
    v_used := 0;
  end if;
  return jsonb_build_object(
    'year', p_year,
    'tracked', (select count(*) from public.artists a where a.spotify_id is not null),
    'done', (select count(*) from public.artist_popularity p join public.artists a on a.id = p.artist_id where p.year = p_year),
    'refresh_since', v_since,
    'stale', case when v_since is null then 0 else (select count(*) from public.artist_popularity p where p.year = p_year and p.retrieved_on < v_since) end,
    'unavailable', (select count(*) from public.artist_popularity p where p.year = p_year and p.spotify_listeners is null),
    'attempted', v_used,
    'cap', 18,
    'period_ends', case when v_start is null then null else v_start + interval '24 hours' end,
    'last_retrieved', (select max(p.retrieved_on) from public.artist_popularity p));
end;
$$;

revoke all on function public.claim_popularity_request() from public, anon, authenticated, service_role;
revoke all on function public.next_popularity_artists(integer, integer, boolean) from public, anon, authenticated, service_role;
revoke all on function public.begin_popularity_batch() from public, anon, authenticated, service_role;
revoke all on function public.end_popularity_batch() from public, anon, authenticated, service_role;
revoke all on function public.start_popularity_refresh(integer) from public, anon, authenticated, service_role;
revoke all on function public.record_artist_popularity(uuid, integer, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.popularity_status(integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_popularity_request() to authenticated;
grant execute on function public.next_popularity_artists(integer, integer, boolean) to authenticated;
grant execute on function public.begin_popularity_batch() to authenticated;
grant execute on function public.end_popularity_batch() to authenticated;
grant execute on function public.start_popularity_refresh(integer) to authenticated;
grant execute on function public.record_artist_popularity(uuid, integer, text, jsonb) to authenticated;
grant execute on function public.popularity_status(integer) to authenticated;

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
