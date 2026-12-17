-- Show Tracker V2 · FT-0306 · Upcoming-show announcements: the durable job queue (database side)
--
-- Contract: docs/operations/BOT-SERVICE-CONTRACT.md version 4, section 5. The application owns scheduling: a trigger on public.shows
-- keeps one job per show and New York calendar date, and a bot service (outside this repository) claims due jobs, reads their
-- delivery-time data through public.show_announcement_payload and records the outcome. Nothing here calls Discord.
--
-- Objects
--   public.show_announcement_jobs               the queue. The service role only reads it.
--   public.claim_show_announcement_jobs / finish_show_announcement_job   the only way the bot service changes a job (contract 5.5).
--   The destination is the shows kind of the one configuration (contract 3A). Not set: no job.
--   private.show_announcement_time              12:00 America/New_York, three calendar days before a New York date.
--   private.sync_show_announcement_job          trigger on public.shows (insert, change of the New York date, delete).
--   private.guard_show_announcement_job         rejects illegal status transitions.
--   private.apply_show_destination              a configuration change moves the pending jobs and creates the eligible ones.
--   public.show_announcement_payload            the delivery-time data; service_role only.
-- A stale claim is settled by public.recover_stale_announcement_claims (the next migration).
--
-- Why SECURITY DEFINER: the sync trigger must write a table that nobody with a role used by the application can write, from
-- statements issued by members and administrators; it takes its inputs only from the changed show row. The payload function
-- must read shows, the lineup and attendance that service_role holds no privilege on, and returns only the fields listed.
-- Every definer function has a fixed empty search_path. The sync trigger never blocks a show write: a failure to maintain a
-- job is reported as a warning and the show is saved.
--
-- Compatibility: nothing existing changes. The trigger adds no column and rejects nothing; it fires after each show write and
-- does nothing when no destination is configured. Bulk import, series, admin edits and the demo write shows as before.

begin;

-- No foreign key to shows: a job outlives its show so the bot can finish or cancel one it has already claimed, and a sent job
-- stays as the record that the announcement went out.
create table public.show_announcement_jobs (
  id               uuid primary key default gen_random_uuid(),
  show_id          uuid not null,
  event_date       date not null,
  scheduled_for    timestamptz not null,
  idempotency_key  text not null,
  guild_id         text not null,
  channel_id       text not null,
  status           text not null default 'pending',
  attempts         integer not null default 0,
  next_attempt_at  timestamptz,
  claimed_at       timestamptz,
  sent_at          timestamptz,
  last_error       text,
  message_id       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint show_announcement_jobs_status_check check (status in ('pending', 'claiming', 'sent', 'failed', 'uncertain', 'cancelled')),
  constraint show_announcement_jobs_attempts_check check (attempts >= 0)
);
comment on table public.show_announcement_jobs is
  'One upcoming-show announcement per show and New York calendar date (FT-0306). event_date is the show''s date in America/New_York; idempotency_key = show id || ''@'' || event_date. Created and cancelled only by the trigger on shows. failed means confirmed not posted; uncertain means a post may have happened and is never retried.';
-- A cancelled or confirmed-failed job never blocks a later job for the same date; a pending, claimed, sent or uncertain one does.
create unique index show_announcement_jobs_live_key on public.show_announcement_jobs (idempotency_key)
  where status in ('pending', 'claiming', 'sent', 'uncertain');
create index show_announcement_jobs_due_idx on public.show_announcement_jobs (scheduled_for)
  where status in ('pending', 'claiming');
create index show_announcement_jobs_show_idx on public.show_announcement_jobs (show_id);

alter table public.show_announcement_jobs enable row level security;
revoke all on table public.show_announcement_jobs from public, anon, authenticated, service_role;
grant select on table public.show_announcement_jobs to service_role;
-- service_role reads (row-level security is bypassed for it) and changes jobs only through the functions below; no other role
-- holds any privilege, so no policy is needed.

-- 12:00 America/New_York three calendar days before a New York date. Noon always exists in New York, so the result does not
-- depend on the daylight saving change (which happens at 02:00).
create function private.show_announcement_time(p_event_date date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select ((p_event_date - 3)::timestamp + interval '12 hours') at time zone 'America/New_York';
$$;

create function private.show_announcement_date(p_event_at timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$
  select (p_event_at at time zone 'America/New_York')::date;
$$;

-- Creates the job for a show's New York date when it still has time to be announced and no live job holds the key. A cancelled
-- or confirmed-failed job for the date does not block it; a pending, claimed, sent or uncertain one does (the date is announced
-- at most once).
create function private.make_show_announcement_job(p_show_id uuid, p_event_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guild text;
  v_channel text;
  v_date date := private.show_announcement_date(p_event_at);
  v_for timestamptz := private.show_announcement_time(v_date);
begin
  select t.guild_id, t.channel_id into v_guild, v_channel from private.discord_destination('shows') t;
  if v_guild is null or v_for <= now() then
    return;
  end if;
  insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id)
    values (p_show_id, v_date, v_for, p_show_id::text || '@' || v_date::text, v_guild, v_channel)
    on conflict (idempotency_key) where status in ('pending', 'claiming', 'sent', 'uncertain') do nothing;
end;
$$;

create function private.sync_show_announcement_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'DELETE' then
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'show deleted'
        where show_id = old.id and status = 'pending';
      return old;
    end if;
    if tg_op = 'UPDATE' then
      -- A start-time change on the same New York date changes nothing: the job posts the current time at delivery.
      if private.show_announcement_date(new.date_time) = private.show_announcement_date(old.date_time) then
        return new;
      end if;
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'rescheduled'
        where show_id = new.id and status = 'pending';
    end if;
    perform private.make_show_announcement_job(new.id, new.date_time);
  exception when others then
    raise warning 'show announcement job not maintained for a show write: %', sqlstate;
  end;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
create trigger shows_sync_announcement_job after insert or update of date_time or delete on public.shows
  for each row execute function private.sync_show_announcement_job();

-- The legal status moves of a job, for every writer (contract 5.3): nothing leaves sent or cancelled or a confirmed failure;
-- an uncertain job leaves only to sent or failed (the owner settling it in SQL).
create function private.guard_show_announcement_job()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status and not (
       (old.status = 'pending' and new.status in ('claiming', 'cancelled'))
    or (old.status = 'claiming' and new.status in ('sent', 'failed', 'pending', 'uncertain', 'cancelled'))
    or (old.status = 'uncertain' and new.status in ('sent', 'failed'))) then
    raise exception 'Illegal announcement job status change: % to %', old.status, new.status using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger show_announcement_jobs_guard before update on public.show_announcement_jobs
  for each row execute function private.guard_show_announcement_job();

-- A change of the server or of the shows channel moves the jobs not yet claimed, and creates the jobs of the upcoming shows
-- that have none and can still be announced (a date is never given a second live job).
create function private.apply_show_destination()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guild text;
  v_channel text;
  v_show record;
begin
  select t.guild_id, t.channel_id into v_guild, v_channel from private.discord_destination('shows') t;
  if v_guild is null then
    return null;
  end if;
  update public.show_announcement_jobs set guild_id = v_guild, channel_id = v_channel
    where status = 'pending' and (guild_id, channel_id) is distinct from (v_guild, v_channel);
  for v_show in select s.id, s.date_time from public.shows s where s.date_time > now() order by s.date_time, s.id loop
    perform private.make_show_announcement_job(v_show.id, v_show.date_time);
  end loop;
  return null;
end;
$$;
create trigger discord_server_apply_shows after insert or update of guild_id on private.discord_server
  for each row execute function private.apply_show_destination();
create trigger discord_destinations_apply_shows after insert or update of channel_id on private.discord_destinations
  for each row when (new.kind = 'shows') execute function private.apply_show_destination();

-- What the bot may know about a claimed job's show, at delivery time. No row when the job is not claiming, the show is gone,
-- or its New York date is no longer the job's event_date (the bot then cancels the job). Text that goes into a Discord message is
-- sanitized here (no mention or channel syntax). Attendance comes from public.show_attendance_public_summary, which applies
-- every member's name-sharing choice as it is now (FT-0305); the function reads it when called, so a choice made after the
-- job was scheduled is honoured.
create function public.show_announcement_payload(p_job_id uuid)
returns table (
  job_id uuid, show_id uuid, starts_at timestamptz, show_date text, show_time text, title text, venue text, city text,
  poster_url text, show_path text, lineup_names text[], going_count integer, shared_names text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
    select j.id, s.id, s.date_time,
           to_char(s.date_time at time zone 'America/New_York', 'YYYY-MM-DD'),
           to_char(s.date_time at time zone 'America/New_York', 'HH24:MI'),
           private.discord_text(s.title), private.discord_text(s.venue), coalesce(private.discord_text(s.city), ''),
           s.poster_url, '/shows/' || s.slug,
           coalesce((select array_agg(left(private.discord_text(e.value ->> 'artist'), 200) order by e.ord)
                       from jsonb_array_elements(case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end)
                              with ordinality e(value, ord)
                      where jsonb_typeof(e.value) = 'object' and coalesce(btrim(e.value ->> 'artist'), '') <> ''), '{}'::text[]),
           coalesce(a.going_count, 0)::integer, coalesce(a.shared_names, '{}'::text[])
      from public.show_announcement_jobs j
      join public.shows s on s.id = j.show_id and private.show_announcement_date(s.date_time) = j.event_date
      left join public.show_attendance_public_summary a on a.show_id = s.id
     where j.id = p_job_id and j.status = 'claiming';
end;
$$;

-- Claim of due jobs (contract 5.3, 5.5): one statement with skip locked. Before it, the stale guard cancels a job that may no
-- longer be posted: more than 12 hours after its time, after the show started, or whose show is gone or moved to another date.
-- With no server or shows channel nothing is claimed, so clearing either stops announcements; a job of another server is
-- never claimed.
create function public.claim_show_announcement_jobs(p_limit integer default 5)
returns table (
  id uuid, show_id uuid, event_date date, scheduled_for timestamptz, guild_id text, channel_id text, attempts integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.record_discord_claim('shows');
  update public.show_announcement_jobs j set status = 'cancelled', last_error = 'stale'
    where j.id in (
      select x.id from public.show_announcement_jobs x
        left join public.shows s on s.id = x.show_id
        where x.status = 'pending' and x.scheduled_for <= now()
          and (now() > x.scheduled_for + interval '12 hours' or s.id is null or s.date_time <= now()
               or private.show_announcement_date(s.date_time) <> x.event_date)
        for update of x skip locked);
  return query
    with picked as (
      select j.id from public.show_announcement_jobs j
        where j.status = 'pending' and j.scheduled_for <= now() and (j.next_attempt_at is null or j.next_attempt_at <= now())
          and exists (select 1 from private.discord_destination('shows') t where t.guild_id = j.guild_id)
        order by j.scheduled_for, j.id
        limit least(greatest(coalesce(p_limit, 5), 1), 50)
        for update skip locked
    ), claimed as (
      update public.show_announcement_jobs j set status = 'claiming', claimed_at = now()
        from picked p where j.id = p.id
        returning j.*
    )
    select c.id, c.show_id, c.event_date, c.scheduled_for, c.guild_id, c.channel_id, c.attempts
      from claimed c
      order by c.scheduled_for, c.id;
end;
$$;

-- The outcome of a claimed job: sent (with the message id), retry (a confirmed failure: nothing was posted), uncertain (a post
-- may have happened; never retried) or cancelled. The retry and backoff rules live here only: the fifth confirmed failure ends
-- failed, earlier ones wait 1, 5, 15 and 60 minutes. Returns the new status.
create function public.finish_show_announcement_job(p_id uuid, p_outcome text, p_message_id text default null, p_error text default null)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.show_announcement_jobs;
  v_status text;
  v_attempts integer;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'uncertain', 'cancelled')
     or (p_message_id is not null and p_message_id !~ '^[0-9]{15,25}$')
     or (p_outcome = 'sent' and p_message_id is null) then
    raise exception 'Invalid announcement outcome' using errcode = '22023';
  end if;
  select * into v_row from public.show_announcement_jobs j where j.id = p_id for update;
  if not found then
    raise exception 'Job not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'claiming' then
    raise exception 'The job is not claimed' using errcode = '55000';
  end if;
  v_attempts := v_row.attempts + case when p_outcome = 'retry' then 1 else 0 end;
  v_status := case
    when p_outcome <> 'retry' then p_outcome
    when v_attempts >= 5 then 'failed'
    else 'pending' end;
  update public.show_announcement_jobs
    set status = v_status,
        attempts = v_attempts,
        next_attempt_at = case when v_status = 'pending'
          then now() + (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[v_attempts] end,
        claimed_at = case when v_status = 'pending' then null else claimed_at end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        message_id = coalesce(p_message_id, message_id),
        last_error = case when p_outcome = 'sent' then null else left(p_error, 500) end
    where id = p_id;
  return v_status;
end;
$$;

revoke all on function private.show_announcement_time(date), private.show_announcement_date(timestamptz),
  private.make_show_announcement_job(uuid, timestamptz), private.sync_show_announcement_job(),
  private.guard_show_announcement_job(), private.apply_show_destination()
  from public, anon, authenticated, service_role;
revoke all on function public.show_announcement_payload(uuid),
  public.claim_show_announcement_jobs(integer), public.finish_show_announcement_job(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.show_announcement_payload(uuid),
  public.claim_show_announcement_jobs(integer), public.finish_show_announcement_job(uuid, text, text, text) to service_role;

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
