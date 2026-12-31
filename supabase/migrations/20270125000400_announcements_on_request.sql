-- MIG-184 (V2.3.9): a show is announced on Discord only when a full administrator asks for that one show (FT-0306, DEC-1114).
--
-- Why. Every new show, a moved date, a restore and a change of the Shows channel queued an announcement by itself. None was ever posted (the
-- bot for them never ran). The owner decided that an announcement exists only on request.
--
-- What.
--   Nothing creates an announcement any more but public.request_show_announcement. The function that created them is dropped.
--   What still follows a show: deleting, moving, recycling, postponing and cancelling it withdraw a waiting request; a changed channel moves it.
--   EVERY WAITING ANNOUNCEMENT IS CANCELLED, FOR GOOD. A cancelled entry can never wait again. No row, show or history is removed.
--   requested_at: an entry without a recorded request cannot be waiting.
--   The bot's claim is a new function, so a bot program of before claims nothing, and the new one claims nothing from a database of before.
--   A request is sent within minutes or not at all (two hours). Nothing is recorded while the bot has not asked for work for an hour.
--   One waiting request per show; announcing a show again names the announcement that was seen.
--
-- Compatibility: the previous application works unchanged and announces nothing.
-- Rollback: forward only. The automatic triggers are not created again, also not in an emergency.
begin;
set local lock_timeout = '5s';

lock table public.shows, public.show_announcement_jobs in share row exclusive mode;

-- 1. Nothing is created by itself.

create or replace function private.apply_show_destination()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_guild text;
  v_channel text;
begin
  select t.guild_id, t.channel_id into v_guild, v_channel from private.discord_destination('shows') t;
  if v_guild is null then
    return null;
  end if;
  update public.show_announcement_jobs set guild_id = v_guild, channel_id = v_channel
    where status = 'pending' and (guild_id, channel_id) is distinct from (v_guild, v_channel);
  return null;
end;
$$;

create or replace function private.sync_show_announcement_job()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $$
begin
  begin
    if tg_op = 'DELETE' then
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'show deleted'
        where show_id = old.id and status = 'pending';
      return old;
    end if;
    -- A start-time change on the same New York date changes nothing: the announcement posts the time it finds at delivery.
    if private.show_announcement_date(new.date_time) <> private.show_announcement_date(old.date_time) then
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'rescheduled'
        where show_id = new.id and status = 'pending';
    end if;
  exception when others then
    raise warning 'show announcement job not maintained for a show write: %', sqlstate;
  end;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
comment on function private.sync_show_announcement_job() is 'Trigger: withdraws a waiting announcement request when its show is deleted or moves to another New York date. Creates nothing.';

drop trigger shows_sync_announcement_job on public.shows;
create trigger shows_sync_announcement_job after delete or update of date_time on public.shows
  for each row execute function private.sync_show_announcement_job();

create or replace function private.sync_show_recycling()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_presale uuid;
begin
  if new.recycled_at is not null and old.recycled_at is null then
    update public.show_announcement_jobs set status = 'cancelled', last_error = 'show recycled'
      where show_id = new.id and status = 'pending';
    -- Reminders and change notices scheduled for the show (topic 'show:<id>', visible later) are withdrawn exactly as the notification
    -- engine withdraws them when a show moves; what a member already received stays in their history.
    update public.notifications set cancelled_at = now()
      where topic = 'show:' || new.id::text and cancelled_at is null and visible_at > now();
    for v_presale in select p.id from public.presales p where p.show_id = new.id and p.cancelled_at is null order by p.id for update loop
      perform private.cancel_presale(v_presale);
    end loop;
  elsif new.recycled_at is null and old.recycled_at is not null then
    -- What the recycle withdrew before it was ever visible (a reminder, a review prompt) is removed, so that the notification engine can
    -- create it again under the same deduplication key; whatever a member had already seen or answered is untouched.
    delete from public.notifications
      where topic = 'show:' || new.id::text and cancelled_at is not null and cancelled_at >= old.recycled_at
        and visible_at > cancelled_at and read_at is null and dismissed_at is null;
  end if;
  return null;
end;
$$;

create or replace function private.sync_show_lifecycle()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_presale uuid;
begin
  if new.lifecycle_status is not null then
    update public.show_announcement_jobs set status = 'cancelled', last_error = 'show ' || new.lifecycle_status
      where show_id = new.id and status = 'pending';
    -- Not yet visible: withdrawn. Visible and unread: a reminder that is no longer true is withdrawn too; news and history stay.
    update public.notifications set cancelled_at = now()
      where topic = 'show:' || new.id::text and cancelled_at is null
        and (visible_at > now() or (kind in ('show.reminder', 'festival.stage_change', 'attendance.review') and read_at is null and dismissed_at is null));
    -- A postponed show can still go on sale; the sale of a cancelled one is called off where it was announced.
    if new.lifecycle_status = 'cancelled' then
      for v_presale in select p.id from public.presales p
                        where p.show_id = new.id and p.cancelled_at is null and p.starts_at > now() order by p.id for update loop
        perform private.cancel_presale(v_presale);
      end loop;
    end if;
  else
    -- What was withdrawn before anybody saw it can be created again under the same deduplication key.
    delete from public.notifications
      where topic = 'show:' || new.id::text and cancelled_at is not null and visible_at > cancelled_at and read_at is null and dismissed_at is null;
  end if;
  return null;
end;
$$;
comment on function private.sync_show_lifecycle() is
  'Trigger: withdraws a waiting announcement request, reminders and (for a cancelled show) coming presales when a show is postponed or cancelled (FT-0293).';

drop function private.make_show_announcement_job(uuid, timestamptz);
drop function private.show_announcement_time(date);

-- 2. What waits today is withdrawn, and only a requested announcement can wait from now on.

update public.show_announcement_jobs set status = 'cancelled', last_error = 'automatic announcement withdrawn'
  where status in ('pending', 'claiming');

alter table public.show_announcement_jobs add column requested_at timestamptz;
alter table public.show_announcement_jobs add constraint show_announcement_jobs_requested
  check (status not in ('pending', 'claiming') or requested_at is not null);
drop index public.show_announcement_jobs_live_key;
-- One waiting request for each show. The index keeps its name; what it held before (one job for each show and date) is no longer a rule.
create unique index show_announcement_jobs_live_key on public.show_announcement_jobs (show_id) where status in ('pending', 'claiming');
comment on table public.show_announcement_jobs is
  'Announcements of shows that an administrator asked for (FT-0306). Created only by public.request_show_announcement. failed means confirmed not posted; uncertain means a post may have happened and is never retried by itself.';

-- 3. The bot's claim.

drop function public.claim_show_announcement_jobs(integer);

create function public.claim_requested_show_announcements(p_limit integer default 5)
 returns table(id uuid, show_id uuid, event_date date, scheduled_for timestamptz, guild_id text, channel_id text, attempts integer)
 language plpgsql
 security definer
 set search_path to ''
as $$
#variable_conflict use_column
begin
  perform private.record_discord_claim('shows');
  update public.show_announcement_jobs j set status = 'cancelled', last_error = 'stale'
    where j.id in (
      select x.id from public.show_announcement_jobs x
        left join public.shows s on s.id = x.show_id
        where x.status = 'pending'
          and (now() > x.requested_at + interval '2 hours' or s.id is null or s.recycled_at is not null or s.lifecycle_status is not null
               or s.date_time <= now() or private.show_announcement_date(s.date_time) <> x.event_date)
        for update of x skip locked);
  return query
    with picked as (
      select j.id from public.show_announcement_jobs j
        where j.status = 'pending' and (j.next_attempt_at is null or j.next_attempt_at <= now())
          and exists (select 1 from private.discord_destination('shows') t where t.guild_id = j.guild_id)
        order by j.requested_at, j.id
        limit least(greatest(coalesce(p_limit, 5), 1), 50)
        for update skip locked
    ), claimed as (
      update public.show_announcement_jobs j set status = 'claiming', claimed_at = now()
        from picked p where j.id = p.id
        returning j.*
    )
    select c.id, c.show_id, c.event_date, c.scheduled_for, c.guild_id, c.channel_id, c.attempts
      from claimed c
      order by c.requested_at, c.id;
end;
$$;

-- 4. The request, and what an administrator sees of it.

-- The announcement that counts for a show: the waiting one, else the newest that was posted, may have been posted or failed.
create function private.show_announcement_of(p_show_id uuid)
 returns public.show_announcement_jobs
 language sql
 stable
 set search_path to ''
as $$
  select j.* from public.show_announcement_jobs j
   where j.show_id = p_show_id and j.status <> 'cancelled'
   order by (j.status in ('pending', 'claiming')) desc, coalesce(j.sent_at, j.requested_at, j.created_at) desc, j.id
   limit 1;
$$;

-- {available: the bot for announcements has run at least once; online: it asked for work within the last hour; channel: a Shows channel is
--  set; upcoming: this show can be announced; job: {id, status, requested_at, sent_at} | null}
create function public.show_announcement_state(p_show_id uuid default null)
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to ''
as $$
declare
  v_job public.show_announcement_jobs;
  v_claim timestamptz;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can announce shows' using errcode = '42501';
  end if;
  select a.last_claim_at into v_claim from private.discord_activity a where a.kind = 'shows';
  v_job := private.show_announcement_of(p_show_id);
  return jsonb_build_object(
    'available', v_claim is not null,
    'online', coalesce(v_claim > now() - interval '1 hour', false),
    'channel', exists (select 1 from private.discord_destination('shows')),
    'upcoming', exists (select 1 from public.shows s where s.id = p_show_id and s.recycled_at is null and s.lifecycle_status is null and s.date_time > now()),
    'job', case when v_job.id is not null then jsonb_build_object('id', v_job.id, 'status', v_job.status,
      'requested_at', v_job.requested_at, 'sent_at', v_job.sent_at) end);
end;
$$;

-- p_again_of names the announcement (posted, or perhaps posted) that the administrator saw and wants to send again.
-- {result: requested | waiting | announced | uncertain, job: {id, status, sent_at}}
create function public.request_show_announcement(p_show_id uuid, p_again_of uuid default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_show public.shows;
  v_job public.show_announcement_jobs;
  v_guild text;
  v_channel text;
  v_date date;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can announce shows' using errcode = '42501';
  end if;
  -- Locks the show: two requests at once follow each other.
  select * into v_show from public.shows s where s.id = p_show_id for update;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if v_show.recycled_at is not null or v_show.lifecycle_status is not null or v_show.date_time <= now() then
    raise exception 'Only an upcoming show that takes place can be announced' using errcode = '55000';
  end if;
  v_job := private.show_announcement_of(p_show_id);
  if v_job.status in ('pending', 'claiming') then
    return jsonb_build_object('result', 'waiting', 'job', jsonb_build_object('id', v_job.id, 'status', v_job.status, 'sent_at', v_job.sent_at));
  end if;
  if v_job.status in ('sent', 'uncertain') and p_again_of is distinct from v_job.id then
    return jsonb_build_object('result', case v_job.status when 'sent' then 'announced' else 'uncertain' end,
      'job', jsonb_build_object('id', v_job.id, 'status', v_job.status, 'sent_at', v_job.sent_at));
  end if;
  select t.guild_id, t.channel_id into v_guild, v_channel from private.discord_destination('shows') t;
  if v_guild is null or not exists (select 1 from private.discord_activity a where a.kind = 'shows' and a.last_claim_at > now() - interval '1 hour') then
    raise exception 'Discord announcements are not available right now' using errcode = '55000';
  end if;
  v_date := private.show_announcement_date(v_show.date_time);
  insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id, requested_at)
    values (p_show_id, v_date, now(), p_show_id::text || '@' || v_date::text, v_guild, v_channel, now())
    returning * into v_job;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'show', v_show.id, v_show.title, 'updated', jsonb_build_object('discord_announcement', jsonb_build_object('to', 'requested')))
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
  return jsonb_build_object('result', 'requested', 'job', jsonb_build_object('id', v_job.id, 'status', v_job.status, 'sent_at', null));
end;
$$;

revoke all on function private.show_announcement_of(uuid), public.claim_requested_show_announcements(integer), public.show_announcement_state(uuid),
  public.request_show_announcement(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.claim_requested_show_announcements(integer) to service_role;
grant execute on function public.show_announcement_state(uuid), public.request_show_announcement(uuid, uuid) to authenticated;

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
