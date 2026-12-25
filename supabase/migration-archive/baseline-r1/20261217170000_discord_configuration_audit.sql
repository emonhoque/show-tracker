-- Show Tracker V2 · FT-0317 · Discord configuration in the Audit Log, and a paged delivery history
--
-- Before: an administrator could set the authorized Discord server and each announcement destination (20261217140300) but nothing
-- recorded what changed, and the delivery history returned one unpaged page (at most 200 rows).
-- After: every change to the server or a destination is written to the administrative audit log (record type
-- 'discord_configuration') in the change's own transaction: which setting changed, from what to what, and who. An unchanged
-- save leaves nothing. admin_discord_deliveries takes an offset and returns the size of the filtered history, so the screen can
-- page it.
--
-- The three configuration functions keep their signatures, privileges and results. admin_discord_deliveries gains p_offset and a
-- final `total` column, so it is dropped and created again: it is new in the unapplied 20261217140300, only administrators
-- call it, and the bot repository does not.
--
-- What is recorded: the Discord ids an administrator typed (server, channel, mention role), the release boundary date and a time zone.
-- They are identifiers, not credentials: no token, secret or bot setting exists in the application's database. Only the
-- fields that changed are stored.
--
-- Contract: docs/operations/BOT-SERVICE-CONTRACT.md version 4, section 3A. Nothing here calls Discord.
--
-- Why SECURITY DEFINER: the configuration tables are private and the audit tables deny every API role. Each admin_ function checks
-- private.is_admin() itself and is executable by authenticated only; the private helper has no grant. Fixed empty search_path.

begin;

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist',
  'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation', 'member_history',
  'account_consolidation', 'discord_configuration'));

-- Writes one audit change for the Discord configuration: only the fields whose value differs. p_before is null when nothing was
-- set before (the change is then 'created'). Nothing is written when nothing differs.
create function private.audit_discord_configuration(p_entity_id uuid, p_label text, p_before jsonb, p_after jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_changes jsonb;
begin
  select coalesce(jsonb_object_agg(a.key, jsonb_strip_nulls(jsonb_build_object(
           'from', nullif(p_before -> a.key, 'null'::jsonb), 'to', nullif(a.value, 'null'::jsonb)))), '{}'::jsonb)
    into v_changes
    from jsonb_each(p_after) a
   where nullif(p_before -> a.key, 'null'::jsonb) is distinct from nullif(a.value, 'null'::jsonb);
  if v_changes = '{}'::jsonb then
    return;
  end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'discord_configuration', p_entity_id, p_label,
            case when p_before is null then 'created' else 'updated' end, v_changes)
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;

-- ====================================================================================================================
-- The two configuration functions, now audited (bodies as 20261217140300 plus the audit call)
-- ====================================================================================================================
create or replace function public.admin_set_discord_server(p_guild_id text, p_time_zone text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
  v_before jsonb;
  v_after jsonb;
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
  select jsonb_build_object('guild_id', s.guild_id, 'time_zone', s.time_zone) into v_before
    from private.discord_server s for update;
  insert into private.discord_server as s (guild_id, time_zone, updated_by)
    values (p_guild_id, coalesce(v_zone, 'America/New_York'), v_user)
    on conflict (singleton) do update
      set guild_id = excluded.guild_id, time_zone = coalesce(v_zone, s.time_zone), updated_by = v_user, updated_at = now();
  select jsonb_build_object('guild_id', s.guild_id, 'time_zone', s.time_zone) into v_after from private.discord_server s;
  perform private.audit_discord_configuration('00000000-0000-4000-8000-000000003170', 'Discord server', v_before, v_after);
end;
$$;

create or replace function public.admin_set_discord_destination(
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
  v_before jsonb;
  v_after jsonb;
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
  select d.announce_from,
         jsonb_build_object('channel_id', d.channel_id, 'role_id', d.role_id, 'announce_from', d.announce_from::text, 'time_zone', d.time_zone)
    into v_from, v_before
    from private.discord_destinations d where d.kind = p_kind for update;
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
  v_after := jsonb_build_object('channel_id', p_channel_id, 'role_id', p_role_id, 'announce_from', v_from::text, 'time_zone', v_zone);
  perform private.audit_discord_configuration(
    case p_kind when 'shows' then '00000000-0000-4000-8000-000000003171'::uuid when 'presales' then '00000000-0000-4000-8000-000000003172'::uuid
                when 'releases' then '00000000-0000-4000-8000-000000003173'::uuid else '00000000-0000-4000-8000-000000003174'::uuid end,
    'Discord ' || p_kind || ' destination', v_before, v_after);
end;
$$;

-- ====================================================================================================================
-- The delivery history: paged, with the size of the filtered history
-- ====================================================================================================================
-- The three ledgers in one shape, newest first. kind is shows, presales or releases. p_offset skips that many rows of the
-- filtered, ordered history; total is the number of rows the filters match, the same on every row.
drop function public.admin_discord_deliveries(text, text, integer);
create function public.admin_discord_deliveries(
  p_kind text default null, p_status text default null, p_limit integer default 50, p_offset integer default 0)
returns table (
  kind text, title text, status text, scheduled_for timestamptz, next_attempt_at timestamptz, sent_at timestamptz,
  attempts integer, last_error text, channel_id text, message_id text, total bigint)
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
    with ledger as (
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
    ),
    filtered as (
      select l.*, count(*) over () as total
        from ledger l
       where (p_kind is null or l.kind = p_kind) and (p_status is null or l.status = p_status)
    )
    select f.kind, f.title, f.status, f.scheduled_for, f.next_attempt_at, f.sent_at, f.attempts, f.last_error, f.channel_id,
           f.message_id, f.total
      from filtered f
      order by f.scheduled_for desc nulls last, f.id
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
      offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function private.audit_discord_configuration(uuid, text, jsonb, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.admin_discord_deliveries(text, text, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_discord_deliveries(text, text, integer, integer) to authenticated;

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
