-- Show Tracker V2 · DEC-607 · Administration of the one Discord configuration, and the one stale-claim rule
--
-- Before: the presale bot's commands kept their own settings; show and release destinations had nowhere to be set.
-- After: administrators set the server and destinations and read the delivery ledgers through the admin_ functions; the bot
-- reads the same rows with bot_get_discord_settings and its retained commands write the presale settings with
-- bot_set_presale_settings. public.recover_stale_announcement_claims is here because it spans all three ledgers.
--
-- Contract: docs/operations/BOT-SERVICE-CONTRACT.md version 4, sections 2 and 3A. Nothing here calls Discord.
--
-- Why SECURITY DEFINER: the configuration tables are private and the ledgers deny-all. An admin_ function checks
-- private.is_admin() itself and is executable by authenticated only; a bot function is executable by service_role only. Every one
-- has a fixed empty search_path.

begin;

create function private.require_time_zone(p_time_zone text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if char_length(p_time_zone) not between 1 and 64 then
    raise exception 'Invalid time zone' using errcode = '22023';
  end if;
  begin
    perform now() at time zone p_time_zone;
  exception when others then
    raise exception 'Invalid time zone' using errcode = '22023';
  end;
end;
$$;

-- ====================================================================================================================
-- Administrator functions (contract 3A)
-- ====================================================================================================================
-- {server: {guild_id, time_zone, updated_at} | null,
--  destinations: {shows|presales|releases|birthdays: {channel_id, role_id, announce_from, time_zone, resolved_channel_id, updated_at}},
--  bots: {shows|presales|releases: {last_claim_at, pending, claiming, sent, failed, uncertain, cancelled}}}
create function public.admin_discord_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  with kinds (kind) as (values ('shows'), ('presales'), ('releases'), ('birthdays')),
  ledger (kind, status) as (
    select 'shows', j.status from public.show_announcement_jobs j
    union all select 'presales', d.status from public.presale_deliveries d
    union all select 'releases', r.status from public.discord_release_posts r
  )
  select jsonb_build_object(
      'server', (select jsonb_build_object('guild_id', s.guild_id, 'time_zone', s.time_zone, 'updated_at', s.updated_at)
                   from private.discord_server s),
      'destinations', jsonb_object_agg(k.kind, jsonb_build_object(
        'channel_id', d.channel_id, 'role_id', d.role_id, 'announce_from', d.announce_from, 'time_zone', d.time_zone,
        'resolved_channel_id', (select t.channel_id from private.discord_destination(k.kind) t),
        'updated_at', d.updated_at)),
      'bots', jsonb_object_agg(k.kind, jsonb_build_object(
        'last_claim_at', a.last_claim_at,
        'pending', (select count(*) from ledger x where x.kind = k.kind and x.status = 'pending'),
        'claiming', (select count(*) from ledger x where x.kind = k.kind and x.status = 'claiming'),
        'sent', (select count(*) from ledger x where x.kind = k.kind and x.status = 'sent'),
        'failed', (select count(*) from ledger x where x.kind = k.kind and x.status = 'failed'),
        'uncertain', (select count(*) from ledger x where x.kind = k.kind and x.status = 'uncertain'),
        'cancelled', (select count(*) from ledger x where x.kind = k.kind and x.status = 'cancelled')))
        filter (where k.kind <> 'birthdays'))
    into v_result
    from kinds k
    left join private.discord_destinations d on d.kind = k.kind
    left join private.discord_activity a on a.kind = k.kind;
  return v_result;
end;
$$;

-- Sets the one authorized server. A null time zone keeps the current one (America/New_York on the first set). Nothing is
-- imported from the old bot's settings.
create function public.admin_set_discord_server(p_guild_id text, p_time_zone text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  if p_guild_id is null or p_guild_id !~ '^[0-9]{15,25}$' then
    raise exception 'Invalid server' using errcode = '22023';
  end if;
  if v_zone is not null then
    perform private.require_time_zone(v_zone);
  end if;
  insert into private.discord_server as s (guild_id, time_zone, updated_by)
    values (p_guild_id, coalesce(v_zone, 'America/New_York'), v_user)
    on conflict (singleton) do update
      set guild_id = excluded.guild_id, time_zone = coalesce(v_zone, s.time_zone), updated_by = v_user, updated_at = now();
end;
$$;

-- Sets one destination; a null channel or role clears it. announce_from (releases only) is today in New York when releases are
-- first given a channel, unless a later date is given; it is kept from then on. p_time_zone is for birthdays only, which take
-- no role; null means the server's time zone.
create function public.admin_set_discord_destination(
  p_kind text, p_channel_id text, p_role_id text, p_announce_from date default null, p_time_zone text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'America/New_York')::date;
  v_from date;
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('shows', 'presales', 'releases', 'birthdays')
     or (p_kind = 'birthdays' and p_role_id is not null)
     or (p_kind <> 'birthdays' and v_zone is not null)
     or (p_channel_id is not null and p_channel_id !~ '^[0-9]{15,25}$')
     or (p_role_id is not null and p_role_id !~ '^[0-9]{15,25}$')
     or (p_announce_from is not null and p_kind <> 'releases') then
    raise exception 'Invalid destination' using errcode = '22023';
  end if;
  if v_zone is not null then
    perform private.require_time_zone(v_zone);
  end if;
  select d.announce_from into v_from from private.discord_destinations d where d.kind = p_kind;
  if p_announce_from is not null and p_announce_from < v_today and p_announce_from is distinct from v_from then
    raise exception 'Releases are announced from today or later' using errcode = '22023';
  end if;
  if p_kind = 'releases' then
    v_from := coalesce(p_announce_from, v_from, case when p_channel_id is not null then v_today end);
  end if;
  insert into private.discord_destinations (kind, channel_id, role_id, announce_from, time_zone, updated_by)
    values (p_kind, p_channel_id, p_role_id, v_from, v_zone, v_user)
    on conflict (kind) do update
      set channel_id = excluded.channel_id, role_id = excluded.role_id, announce_from = excluded.announce_from,
          time_zone = excluded.time_zone, updated_by = v_user, updated_at = now();
end;
$$;

-- The three ledgers in one shape, newest first. kind is shows, presales or releases.
create function public.admin_discord_deliveries(p_kind text default null, p_status text default null, p_limit integer default 50)
returns table (
  kind text, title text, status text, scheduled_for timestamptz, next_attempt_at timestamptz, sent_at timestamptz,
  attempts integer, last_error text, channel_id text, message_id text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  if (p_kind is not null and p_kind not in ('shows', 'presales', 'releases'))
     or (p_status is not null and p_status not in ('pending', 'claiming', 'sent', 'failed', 'uncertain', 'cancelled')) then
    raise exception 'Invalid filter' using errcode = '22023';
  end if;
  return query
    select x.kind, x.title, x.status, x.scheduled_for, x.next_attempt_at, x.sent_at, x.attempts, x.last_error, x.channel_id,
           x.message_id
      from (
        select 'presales'::text as kind, coalesce(s.title, p.title) || ' (' || d.kind || ')' as title, d.status, d.scheduled_for,
               d.next_attempt_at, d.sent_at, d.attempts, d.last_error, d.channel_id, d.message_id, d.id
          from public.presale_deliveries d
          join public.presales p on p.id = d.presale_id
          left join public.shows s on s.id = p.show_id
        union all
        select 'shows', coalesce(s.title, 'Deleted show'), j.status, j.scheduled_for, j.next_attempt_at, j.sent_at, j.attempts,
               j.last_error, j.channel_id, j.message_id, j.id
          from public.show_announcement_jobs j
          left join public.shows s on s.id = j.show_id
        union all
        select 'releases', coalesce(r.name, d.release_spotify_id), d.status, coalesce(d.claimed_at, d.posted_at),
               d.next_attempt_at, coalesce(d.sent_at, case when d.status = 'sent' then d.posted_at end), d.attempts,
               d.last_error, d.channel_id, d.message_id, d.id
          from public.discord_release_posts d
          left join public.releases r on r.spotify_id = d.release_spotify_id
      ) x
      where (p_kind is null or x.kind = p_kind) and (p_status is null or x.status = p_status)
      order by x.scheduled_for desc, x.id
      limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

-- ====================================================================================================================
-- Bot configuration functions (contract 3A), service_role only
-- ====================================================================================================================
-- The server and each kind's resolved channel and role. No row while no server is set.
create function public.bot_get_discord_settings()
returns table (
  guild_id text, time_zone text, shows_channel_id text, shows_role_id text, presales_channel_id text, presales_role_id text,
  releases_channel_id text, releases_role_id text, birthdays_channel_id text, birthdays_time_zone text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.guild_id, s.time_zone, a.channel_id, a.role_id, b.channel_id, b.role_id, c.channel_id, c.role_id,
         e.channel_id, coalesce(f.time_zone, s.time_zone)
    from private.discord_server s
    left join private.discord_destination('shows') a on true
    left join private.discord_destination('presales') b on true
    left join private.discord_destination('releases') c on true
    left join private.discord_destination('birthdays') e on true
    left join private.discord_destinations f on f.kind = 'birthdays';
$$;

-- The retained Discord configuration commands: presale channel, mention role and time zone. A null leaves a value unchanged.
create function public.bot_set_presale_settings(
  p_guild_id text, p_actor_user_id text, p_actor_can_manage boolean,
  p_channel_id text default null, p_role_id text default null, p_time_zone text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
begin
  perform private.require_discord_server(p_guild_id);
  if coalesce(btrim(p_actor_user_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if p_actor_can_manage is not true then
    raise exception 'Not allowed to change the presale settings' using errcode = '42501';
  end if;
  if (p_channel_id is not null and p_channel_id !~ '^[0-9]{15,25}$')
     or (p_role_id is not null and p_role_id !~ '^[0-9]{15,25}$') then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if v_zone is not null then
    perform private.require_time_zone(v_zone);
    update private.discord_server set time_zone = v_zone, updated_by = null, updated_at = now() where singleton is true;
  end if;
  if p_channel_id is not null or p_role_id is not null then
    insert into private.discord_destinations as d (kind, channel_id, role_id)
      values ('presales', p_channel_id, p_role_id)
      on conflict (kind) do update
        set channel_id = coalesce(excluded.channel_id, d.channel_id), role_id = coalesce(excluded.role_id, d.role_id),
            updated_by = null, updated_at = now();
  end if;
end;
$$;

-- ====================================================================================================================
-- The one stale-claim rule (contract 2), for every ledger
-- ====================================================================================================================
-- A claim older than 10 minutes. A post or a reminder may have happened: uncertain, never retried. An edit or a retraction
-- of a known message cannot create a second post: tried again, or failed on the fifth attempt. The bot calls this and holds no
-- threshold of its own. Returns how many presale deliveries, show jobs and release announcements it settled.
create function public.recover_stale_announcement_claims()
returns table (presale_announcements integer, show_jobs integer, release_announcements integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_presales integer;
  v_more integer;
  v_jobs integer;
  v_releases integer;
begin
  -- Reminders first: closing one queues its posted announcement.
  update public.presale_deliveries d
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where d.kind = 'reminder' and d.status = 'claiming' and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_presales = row_count;
  update public.presale_deliveries d
    set status = case when d.attempts + 1 >= 5 and not d.requeue then 'failed' else 'pending' end,
        attempts = case when d.requeue then 0 else d.attempts + 1 end,
        next_attempt_at = null, claimed_at = null, requeue = false, last_error = 'claim expired'
    where d.kind = 'announcement' and d.status = 'claiming' and d.message_id is not null
      and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_more = row_count;
  v_presales := v_presales + v_more;
  update public.presale_deliveries d
    set status = 'uncertain', requeue = false, last_error = 'claim expired; outcome uncertain'
    where d.kind = 'announcement' and d.status = 'claiming' and d.message_id is null
      and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_more = row_count;
  v_presales := v_presales + v_more;

  update public.show_announcement_jobs j
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where j.status = 'claiming' and j.claimed_at < now() - interval '10 minutes';
  get diagnostics v_jobs = row_count;

  update public.discord_release_posts d
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where d.status = 'claiming' and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_releases = row_count;

  return query select v_presales, v_jobs, v_releases;
end;
$$;

revoke all on function private.require_time_zone(text)
  from public, anon, authenticated, service_role;
revoke all on function public.admin_discord_settings(), public.admin_set_discord_server(text, text),
  public.admin_set_discord_destination(text, text, text, date, text), public.admin_discord_deliveries(text, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_discord_settings(), public.admin_set_discord_server(text, text),
  public.admin_set_discord_destination(text, text, text, date, text), public.admin_discord_deliveries(text, text, integer)
  to authenticated;
revoke all on function public.bot_get_discord_settings(),
  public.bot_set_presale_settings(text, text, boolean, text, text, text), public.recover_stale_announcement_claims()
  from public, anon, authenticated, service_role;
grant execute on function public.bot_get_discord_settings(),
  public.bot_set_presale_settings(text, text, boolean, text, text, text), public.recover_stale_announcement_claims()
  to service_role;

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
