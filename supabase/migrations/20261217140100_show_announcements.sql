-- Show Tracker V2 · FT-0306 · Upcoming-show announcements: the durable job queue (database side)
--
-- Contract: docs/operations/BOT-SERVICE-CONTRACT.md section 4. The application owns scheduling: a trigger on public.shows
-- keeps one job per show and scheduled date, and a bot service (outside this repository) claims due jobs, reads their
-- delivery-time data through public.show_announcement_payload and records the outcome. Nothing here calls Discord.
--
-- Objects
--   public.show_announcement_jobs               the queue. The service role reads it and updates only its delivery columns.
--   private.show_announcement_destination       the owner-configured guild and channel (one row, set in SQL). No row: no job.
--   private.show_announcement_time              12:00 America/New_York, three calendar days before the show's New York date.
--   private.sync_show_announcement_job          trigger on public.shows (insert, date_time change, delete).
--   private.guard_show_announcement_job         rejects illegal status transitions made by an API role.
--   private.backfill_show_announcement_jobs     owner-run, once, after the destination is configured (no API role holds it).
--   public.show_announcement_payload            the delivery-time data; service_role only.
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

create table private.show_announcement_destination (
  singleton     boolean primary key default true check (singleton),
  guild_id      text not null check (guild_id ~ '^[0-9]{15,25}$'),
  channel_id    text not null check (channel_id ~ '^[0-9]{15,25}$'),
  configured_at timestamptz not null default now()
);
comment on table private.show_announcement_destination is
  'Where upcoming-show announcements are posted (FT-0306). Set by the owner in SQL after the production target is verified; copied onto each job when it is made. No row: no job is created.';
alter table private.show_announcement_destination enable row level security;
revoke all on table private.show_announcement_destination from public, anon, authenticated, service_role;

-- No foreign key to shows: a job outlives its show so the bot can finish or cancel one it has already claimed, and a sent job
-- stays as the record that the announcement went out.
create table public.show_announcement_jobs (
  id               uuid primary key default gen_random_uuid(),
  show_id          uuid not null,
  event_at         timestamptz not null,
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
  constraint show_announcement_jobs_idempotency_key_key unique (idempotency_key),
  constraint show_announcement_jobs_status_check check (status in ('pending', 'claiming', 'sent', 'failed', 'cancelled')),
  constraint show_announcement_jobs_attempts_check check (attempts >= 0)
);
comment on table public.show_announcement_jobs is
  'One upcoming-show announcement per show and scheduled date (FT-0306). idempotency_key = show id || ''@'' || event_at as UTC ISO text, so a show and timestamp is never queued twice. Created and cancelled only by the trigger on shows.';
create index show_announcement_jobs_due_idx on public.show_announcement_jobs (scheduled_for)
  where status in ('pending', 'claiming');
create index show_announcement_jobs_show_idx on public.show_announcement_jobs (show_id);

alter table public.show_announcement_jobs enable row level security;
revoke all on table public.show_announcement_jobs from public, anon, authenticated, service_role;
grant select on table public.show_announcement_jobs to service_role;
grant update (status, attempts, next_attempt_at, claimed_at, sent_at, last_error, message_id)
  on table public.show_announcement_jobs to service_role;
-- service_role bypasses row-level security; no other role holds any privilege, so no policy is needed.

-- 12:00 America/New_York three calendar days before the show's date there. Noon always exists in New York, so the result does
-- not depend on the daylight saving change (which happens at 02:00).
create function private.show_announcement_time(p_event_at timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (((p_event_at at time zone 'America/New_York')::date - 3)::timestamp + interval '12 hours') at time zone 'America/New_York';
$$;

create function private.show_announcement_key(p_show_id uuid, p_event_at timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_show_id::text || '@' || to_char(p_event_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

-- Creates the job for a show's current date_time when it still has time to be announced. A cancelled job for the same
-- timestamp (the show was moved away and back before it was posted) is made pending again; a sent, failed or claimed one is
-- never touched, so a show and timestamp is announced at most once.
create function private.make_show_announcement_job(p_show_id uuid, p_event_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dest private.show_announcement_destination;
  v_for timestamptz := private.show_announcement_time(p_event_at);
begin
  select * into v_dest from private.show_announcement_destination;
  if not found or v_for <= now() then
    return;
  end if;
  insert into public.show_announcement_jobs as j (show_id, event_at, scheduled_for, idempotency_key, guild_id, channel_id)
    values (p_show_id, p_event_at, v_for, private.show_announcement_key(p_show_id, p_event_at), v_dest.guild_id, v_dest.channel_id)
    on conflict (idempotency_key) do update
      set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null,
          scheduled_for = excluded.scheduled_for, guild_id = excluded.guild_id, channel_id = excluded.channel_id, updated_at = now()
      where j.status = 'cancelled';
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
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'show deleted', updated_at = now()
        where show_id = old.id and status = 'pending';
      return old;
    end if;
    if tg_op = 'UPDATE' then
      if new.date_time is not distinct from old.date_time then
        return new;
      end if;
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'rescheduled', updated_at = now()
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

-- The legal status moves for an API role (the bot). The owner (this migration, the sync trigger, a repair) is not restricted.
-- A claiming job may be cancelled by the bot when the show is gone, moved or past (contract 4.3, 4.4).
create function private.guard_show_announcement_job()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if current_user in ('service_role', 'authenticated', 'anon') and new.status is distinct from old.status then
    if not ((old.status = 'pending' and new.status in ('claiming', 'cancelled'))
         or (old.status = 'claiming' and new.status in ('sent', 'failed', 'pending', 'cancelled'))) then
      raise exception 'Illegal announcement job status change: % to %', old.status, new.status using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;
create trigger show_announcement_jobs_guard before update on public.show_announcement_jobs
  for each row execute function private.guard_show_announcement_job();

-- Owner-run once after the destination row is set: creates the jobs of the shows that are already in the future.
create function private.backfill_show_announcement_jobs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_show record;
  v_before integer;
  v_after integer;
begin
  select count(*) into v_before from public.show_announcement_jobs;
  for v_show in select s.id, s.date_time from public.shows s where s.date_time > now() loop
    perform private.make_show_announcement_job(v_show.id, v_show.date_time);
  end loop;
  select count(*) into v_after from public.show_announcement_jobs;
  return v_after - v_before;
end;
$$;

-- What the bot may know about a claimed job's show, at delivery time. No row when the job is not claiming, the show is gone,
-- or its date_time is no longer the job's event_at (the bot then cancels the job). Text that goes into a Discord message is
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
           private.presale_discord_text(s.title), private.presale_discord_text(s.venue), private.presale_discord_text(s.city),
           s.poster_url, '/shows/' || s.slug,
           coalesce((select array_agg(left(private.presale_discord_text(e.value ->> 'artist'), 200) order by e.ord)
                       from jsonb_array_elements(case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end)
                              with ordinality e(value, ord)
                      where jsonb_typeof(e.value) = 'object' and coalesce(btrim(e.value ->> 'artist'), '') <> ''), '{}'::text[]),
           coalesce(a.going_count, 0)::integer, coalesce(a.shared_names, '{}'::text[])
      from public.show_announcement_jobs j
      join public.shows s on s.id = j.show_id and s.date_time = j.event_at
      left join public.show_attendance_public_summary a on a.show_id = s.id
     where j.id = p_job_id and j.status = 'claiming';
end;
$$;

revoke all on function private.show_announcement_time(timestamptz), private.show_announcement_key(uuid, timestamptz),
  private.make_show_announcement_job(uuid, timestamptz), private.sync_show_announcement_job(),
  private.guard_show_announcement_job(), private.backfill_show_announcement_jobs()
  from public, anon, authenticated, service_role;
revoke all on function public.show_announcement_payload(uuid) from public, anon, authenticated, service_role;
grant execute on function public.show_announcement_payload(uuid) to service_role;

commit;
