-- Show Tracker V2 · Apple Music release matching: a scheduler heartbeat (MIG-083)
--
-- Why: automatic matching (MAINT-21, MIG-051) needs two things to run: an external scheduler that calls
-- /api/cron/apple-music-releases, and the administrator switch. While the switch is off a scheduled call answered
-- "disabled" and recorded nothing, and while no scheduler exists nothing is recorded either, so neither an administrator nor
-- an operator could tell "the scheduler is calling but matching is off" from "nothing is calling at all". With the switch on
-- and no scheduler, Release Management still read as working. New releases then stayed unlinked until an administrator
-- pressed "Run a batch now", which is what was observed.
--
-- What changes:
--   1. private.apple_music_release_matching gains scheduler_called_at: the time of the newest scheduled call, stamped by
--      apple_music_release_worker_begin on EVERY call with trigger 'scheduled', whatever it then answers (disabled, busy
--      or started). It is one row, already locked by the function, so this is one cheap update per call (288 a day at the
--      five-minute schedule). Administrator runs ("Run a batch now") never stamp it.
--   2. public.admin_apple_music_release_status() also returns scheduler_called_at and last_scheduled_run (the newest run
--      started by the scheduler, or null), so the administration pages can say whether automatic matching is really
--      running instead of inferring it from the newest run, which may have been started by an administrator.
--
-- Nothing else changes: the claim order, retry schedule, lease, budget, outcomes and every grant are as MIG-051 left them.
-- The two functions keep their signatures (create or replace keeps their grants; they are restated below as a check).
-- No hosted scheduler, switch or secret is created or changed by this file. A second application fails at "add column".
-- Compatibility: the deployed application ignores the new keys; the new application treats their absence (a database
-- without this migration) as "not recorded", never as "no scheduler".
begin;

alter table private.apple_music_release_matching add column scheduler_called_at timestamp with time zone;
comment on column private.apple_music_release_matching.scheduler_called_at is
  'MIG-083: the newest call by the scheduler (trigger scheduled), whatever it answered. Administrator runs do not stamp it.';

create or replace function public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer,
                                                                   p_started_by uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_settings private.apple_music_release_matching;
  v_run bigint;
  v_items jsonb;
begin
  if p_trigger is null or p_trigger not in ('scheduled', 'administrator')
     or p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception using errcode = '22023', message = 'Invalid worker request.';
  end if;
  select * into v_settings from private.apple_music_release_matching m where m.id for update;
  -- MIG-083: every scheduled call is visible, including the ones that do nothing because the switch is off.
  if p_trigger = 'scheduled' then
    update private.apple_music_release_matching m set scheduler_called_at = v_now where m.id;
  end if;
  if p_trigger = 'scheduled' and not v_settings.enabled then
    return jsonb_build_object('status', 'disabled');
  end if;
  if v_settings.worker_until is not null and v_settings.worker_until > v_now then
    return jsonb_build_object('status', 'busy', 'until', v_settings.worker_until);
  end if;

  insert into private.apple_music_release_runs (trigger, started_by) values (p_trigger, p_started_by) returning id into v_run;
  update private.apple_music_release_matching m set worker_run = v_run, worker_until = v_now + make_interval(secs => p_lease_seconds) where m.id;

  with due as (
    select r.id,
           case when s.searched_at is null and r.created_at >= v_now - interval '7 days' then 0 else 1 end as tier,
           coalesce(s.next_search_at, r.created_at, '-infinity'::timestamptz) as due_at,
           r.release_date
      from public.releases r
      left join private.release_apple_music s on s.release_id = r.id
     where r.apple_music_id is null
       and not coalesce(s.search_disabled, false)
       and (s.next_search_at is null or s.next_search_at <= v_now)
       and (s.claimed_until is null or s.claimed_until <= v_now)
     order by case when s.searched_at is null and r.created_at >= v_now - interval '7 days' then 0 else 1 end,
              coalesce(s.next_search_at, r.created_at, '-infinity'::timestamptz),
              r.release_date desc, r.id
     limit p_limit
       for update of r skip locked
  ), claimed as (
    insert into private.release_apple_music as s (release_id, claim_token, claimed_until)
      select d.id, gen_random_uuid(), v_now + make_interval(secs => p_lease_seconds) from due d
    on conflict (release_id) do update set claim_token = excluded.claim_token, claimed_until = excluded.claimed_until
    returning s.release_id, s.claim_token
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'release_id', r.id, 'claim', c.claim_token, 'name', r.name, 'release_type', r.release_type,
           'release_date', r.release_date, 'total_tracks', r.total_tracks, 'artists', r.artists,
           'artist_name', (select a.artist_name from public.artists a where a.id = r.artist_id),
           'apple_artists', coalesce((select jsonb_agg(distinct a.apple_music_artist_id) from public.artists a
                                       where a.apple_music_artist_id is not null
                                         and (a.id = r.artist_id or (a.spotify_id is not null
                                              and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id))))), '[]'::jsonb))
         order by d.tier, d.due_at, d.release_date desc, r.id), '[]'::jsonb)
    into v_items
    from claimed c join due d on d.id = c.release_id join public.releases r on r.id = c.release_id;

  update private.apple_music_release_runs x set claimed = jsonb_array_length(v_items) where x.id = v_run;
  return jsonb_build_object('status', 'started', 'run', v_run, 'items', v_items);
end;
$$;

create or replace function public.admin_apple_music_release_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_settings private.apple_music_release_matching;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage releases.';
  end if;
  select * into v_settings from private.apple_music_release_matching m where m.id;
  return jsonb_build_object(
    'enabled', coalesce(v_settings.enabled, false),
    'changed_at', v_settings.changed_at,
    'changed_by', (select p.display_name from public.profiles p where p.id = v_settings.changed_by),
    'running', v_settings.worker_until is not null and v_settings.worker_until > v_now,
    'scheduler_called_at', v_settings.scheduler_called_at,
    'last_scheduled_run', (select to_jsonb(x) from (
        select r.id, r.trigger, r.started_at, r.finished_at, r.claimed, r.linked, r.unmatched, r.ambiguous, r.failed, r.stale,
               r.released, r.requests, r.stop_reason
          from private.apple_music_release_runs r where r.trigger = 'scheduled' order by r.started_at desc limit 1) x),
    'counts', private.release_apple_music_counts(v_now),
    'runs', coalesce((select jsonb_agg(to_jsonb(x) order by x.started_at desc) from (
        select r.id, r.trigger, r.started_at, r.finished_at, r.claimed, r.linked, r.unmatched, r.ambiguous, r.failed, r.stale,
               r.released, r.requests, r.stop_reason
          from private.apple_music_release_runs r order by r.started_at desc limit 8) x), '[]'::jsonb),
    'budget', (select jsonb_build_object(
        'total', count(*) filter (where q.kind <> 'penalty'),
        'background', count(*) filter (where q.kind = 'background'),
        'paused', bool_or(q.kind = 'penalty'))
        from private.apple_music_requests q where q.claimed_at > v_now - interval '60 seconds'));
end;
$$;

-- Unchanged privileges (MIG-051), restated: administrators' status on their own session; the worker for the service role only.
revoke all on function public.admin_apple_music_release_status(),
  public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_apple_music_release_status() to authenticated;
grant execute on function public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid)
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
