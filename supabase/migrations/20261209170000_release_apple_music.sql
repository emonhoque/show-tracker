-- MAINT-21 (MIG-051, DEC-310): optional Apple Music links for Spotify-tracked releases, automatic matching state, a
-- daily background worker's claims and history, administrator overrides, and the MIG-050 request budget shared with them.
-- Apple Music is strictly optional: nothing here changes how a release is discovered, stored or read, and an unlinked
-- release is a normal state.
--
--   public.releases                apple_music_id, apple_music_url, apple_music_kind ('album' or 'song'): all three or none,
--                                  nullable, no default, no backfill. The URL must be Apple's own form for the kind and end
--                                  with the stored id (an album: https://music.apple.com/<sf>/album/[<slug>/]<id>; a song:
--                                  the same album link with ?i=<song id>). NOT unique: one Apple release may legitimately
--                                  belong to several Show Tracker release rows. Members already read releases (table-level
--                                  SELECT); they hold no write privilege on releases at all, so only the functions below and
--                                  the trusted server write these columns. Spotify columns are never touched here.
--   private.release_apple_music    One optional row per release: how the link was made (automatic or manual), "Don't search"
--                                  (search_disabled), the last search and its outcome, consecutive failures, the next due
--                                  time, and a worker's claim (token and lease). Members can never read it.
--   private.apple_music_release_matching
--                                  One row: the administrator's switch for automatic matching (OFF after this migration, so
--                                  applying it or deploying the application starts nothing) and the single worker lease.
--   private.apple_music_release_runs
--                                  Summarized worker history (one row per run, counts only, no raw errors), pruned after 60
--                                  days. Automatic outcomes are recorded here instead of as thousands of audit events.
--   budget                         private.apple_music_requests gains the kind 'background'. The claim logic moves to
--                                  private.claim_apple_music_slot: 15 requests per rolling minute in total; bulk artist
--                                  matching and the background worker together at most 12 (3 always stay for interactive
--                                  administrator searches); the worker alone at most 8; an Apple 403/429 penalty closes the
--                                  budget for a minute. public.claim_apple_music_request keeps its name, signature, grant,
--                                  administrator check and kinds; public.claim_apple_music_worker_request is the
--                                  service-role-only door for the worker ('background' and 'penalty').
--   worker (service_role only)     apple_music_release_worker_begin / _record / _finish: one worker at a time (lease), a
--                                  batch of due releases claimed with FOR UPDATE SKIP LOCKED and a per-release lease, each
--                                  result recorded only while the claim is still valid and the release is still unlinked and
--                                  searchable (so a manual change, a "Don't search" or an unlink made meanwhile always wins),
--                                  and unprocessed claims released. Retries: unmatched or ambiguous after 23 hours; failures
--                                  after 15 min, 30 min, 1 h, 2 h, 4 h, then every 6 h. Never permanently ineligible.
--   administrators                 set_release_apple_music (manual link, change, unlink with "allow automatic again" or
--                                  "Don't search"; compare-and-set on the id the administrator saw),
--                                  set_release_apple_music_search ("Don't search" and re-enable), set_apple_music_release_
--                                  matching (the switch), admin_release_apple_music (paged directory with counts) and
--                                  admin_apple_music_release_status (switch, counts, recent runs, budget use). Each checks
--                                  private.is_admin() itself; every manual change is written to the audit log (entity types
--                                  'release' and 'release_matching').
--
-- Data written by this migration: the one settings row (automatic matching off). No existing release row changes.
-- Apply before deploying the MAINT-21 application. The application tolerates the migration's absence on member pages (no
-- Apple link is shown); the administrator routes answer with an error until it is applied.
-- Recovery (forward, a separately approved migration): set automatic matching off, unlink releases if wanted (the audit log
-- keeps manual history), drop the new public functions, private.claim_apple_music_slot and the three private tables, restore
-- the MIG-050 body of public.claim_apple_music_request and its kind constraint, restore the MIG-050 entity-type constraint,
-- and drop the four release constraints and three columns.

begin;

-- 1. The association on the release ----------------------------------------------------------------------------------
alter table public.releases
  add column apple_music_id text,
  add column apple_music_url text,
  add column apple_music_kind text;

alter table public.releases
  add constraint releases_apple_music_id_format
    check (apple_music_id is null or apple_music_id ~ '^[1-9][0-9]{0,14}$'),
  add constraint releases_apple_music_kind_check
    check (apple_music_kind is null or apple_music_kind in ('album', 'song')),
  add constraint releases_apple_music_complete
    check ((apple_music_id is null) = (apple_music_url is null) and (apple_music_id is null) = (apple_music_kind is null)),
  add constraint releases_apple_music_url_matches
    check (apple_music_url is null
      or (apple_music_kind = 'album'
          and apple_music_url ~ '^https://music\.apple\.com/[a-z]{2}/album/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}$'
          and substring(apple_music_url from '([0-9]+)$') = apple_music_id)
      or (apple_music_kind = 'song'
          and apple_music_url ~ '^https://music\.apple\.com/[a-z]{2}/album/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}\?i=[0-9]{1,15}$'
          and substring(apple_music_url from 'i=([0-9]+)$') = apple_music_id));

comment on column public.releases.apple_music_id is
  'Optional Apple Music identifier of the same release (MIG-051): a collection id for an album, single or EP, a track id for a song. Spotify stays the source of the release.';
comment on column public.releases.apple_music_url is
  'Apple Music link for apple_music_id: https://music.apple.com/<sf>/album/[<slug>/]<id>, or for a song the album link with ?i=<id> (MIG-051).';
comment on column public.releases.apple_music_kind is 'album or song: what apple_music_id identifies (MIG-051).';

-- 2. Matching state, the switch and worker history -------------------------------------------------------------------
create table private.release_apple_music (
  release_id      uuid primary key references public.releases (id) on delete cascade,
  link_method     text constraint release_apple_music_method check (link_method in ('automatic', 'manual')),
  search_disabled boolean not null default false,
  searched_at     timestamptz,
  search_outcome  text constraint release_apple_music_outcome check (search_outcome in ('matched', 'unmatched', 'ambiguous', 'failed')),
  failures        integer not null default 0 constraint release_apple_music_failures check (failures >= 0),
  next_search_at  timestamptz,
  claim_token     uuid,
  claimed_until   timestamptz,
  changed_at      timestamptz not null default now()
);
create index release_apple_music_next on private.release_apple_music (next_search_at);
comment on table private.release_apple_music is
  'MAINT-21 (MIG-051): per-release Apple Music matching state. No row means never searched. Written only by the MIG-051 functions.';
alter table private.release_apple_music enable row level security;
revoke all on table private.release_apple_music from public, anon, authenticated, service_role;

create table private.apple_music_release_matching (
  id           boolean primary key default true constraint apple_music_release_matching_one check (id),
  enabled      boolean not null default false,
  changed_at   timestamptz,
  changed_by   uuid,
  worker_run   bigint,
  worker_until timestamptz
);
comment on table private.apple_music_release_matching is
  'MAINT-21 (MIG-051): the administrator switch for automatic Apple Music release matching (off by default) and the one worker lease.';
alter table private.apple_music_release_matching enable row level security;
revoke all on table private.apple_music_release_matching from public, anon, authenticated, service_role;
insert into private.apple_music_release_matching (id, enabled) values (true, false);

create table private.apple_music_release_runs (
  id          bigint generated always as identity primary key,
  trigger     text not null constraint apple_music_release_runs_trigger check (trigger in ('scheduled', 'administrator')),
  started_by  uuid,
  started_at  timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  claimed     integer not null default 0,
  linked      integer not null default 0,
  unmatched   integer not null default 0,
  ambiguous   integer not null default 0,
  failed      integer not null default 0,
  stale       integer not null default 0,
  released    integer not null default 0,
  requests    integer not null default 0,
  stop_reason text constraint apple_music_release_runs_stop check (stop_reason in ('done', 'time', 'budget', 'rate_limited', 'error'))
);
create index apple_music_release_runs_started on private.apple_music_release_runs (started_at desc);
comment on table private.apple_music_release_runs is
  'MAINT-21 (MIG-051): one row per Apple Music release matching run, counts only. Pruned after 60 days.';
alter table private.apple_music_release_runs enable row level security;
revoke all on table private.apple_music_release_runs from public, anon, authenticated, service_role;
revoke all on sequence private.apple_music_release_runs_id_seq from public, anon, authenticated, service_role;

-- 3. The shared request budget ---------------------------------------------------------------------------------------
alter table private.apple_music_requests drop constraint apple_music_requests_kind;
alter table private.apple_music_requests add constraint apple_music_requests_kind
  check (kind in ('interactive', 'bulk', 'background', 'penalty'));

-- Returns 0 when a request may be sent now (the claim is recorded), otherwise the seconds to wait. Not granted to anyone:
-- reached only through the two checked doors below.
create function private.claim_apple_music_slot(p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  c_window constant interval := interval '60 seconds';
  c_total constant integer := 15;
  c_shared constant integer := 12;     -- bulk artist matching and the background worker together
  c_background constant integer := 8;  -- the background worker alone
  v_now timestamptz := clock_timestamp();
  v_total integer;
  v_shared integer;
  v_background integer;
  v_wait numeric := 0;
  v_at timestamptz;
  v_penalty timestamptz;
begin
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'background', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;

  perform pg_advisory_xact_lock(hashtext('show_tracker.apple_music_requests'));
  delete from private.apple_music_requests r where r.claimed_at < v_now - interval '10 minutes';

  if p_kind = 'penalty' then
    select max(r.claimed_at) into v_penalty from private.apple_music_requests r
     where r.kind = 'penalty' and r.claimed_at > v_now - c_window;
    if v_penalty is null then
      insert into private.apple_music_requests (kind, claimed_at)
        select 'penalty', v_now from generate_series(1, c_total);
      return 60;
    end if;
    return greatest(1, ceil(extract(epoch from (v_penalty + c_window - v_now)))::integer);
  end if;

  select count(*)::integer,
         (count(*) filter (where r.kind in ('bulk', 'background')))::integer,
         (count(*) filter (where r.kind = 'background'))::integer
    into v_total, v_shared, v_background
    from private.apple_music_requests r where r.claimed_at > v_now - c_window;

  if v_total >= c_total then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.claimed_at > v_now - c_window order by r.claimed_at offset (v_total - c_total) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;
  if p_kind in ('bulk', 'background') and v_shared >= c_shared then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.kind in ('bulk', 'background') and r.claimed_at > v_now - c_window
     order by r.claimed_at offset (v_shared - c_shared) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;
  if p_kind = 'background' and v_background >= c_background then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.kind = 'background' and r.claimed_at > v_now - c_window
     order by r.claimed_at offset (v_background - c_background) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;

  if v_wait > 0 then
    return greatest(1, ceil(v_wait)::integer);
  end if;
  insert into private.apple_music_requests (kind, claimed_at) values (p_kind, v_now);
  return 0;
end;
$$;
revoke all on function private.claim_apple_music_slot(text) from public, anon, authenticated, service_role;

-- The MIG-050 administrator door, same name, signature, kinds and check; the limits now count the background worker too.
create or replace function public.claim_apple_music_request(p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can search Apple Music.';
  end if;
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
end;
$$;
revoke all on function public.claim_apple_music_request(text) from public, anon, authenticated, service_role;
grant execute on function public.claim_apple_music_request(text) to authenticated;

-- The worker's door: SECURITY DEFINER because the table is private; executable by the service role only (the scheduled
-- job and the administrator's "run now" on the trusted server). No API session can reach it.
create function public.claim_apple_music_worker_request(p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
begin
  if p_kind is null or p_kind not in ('background', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
end;
$$;
revoke all on function public.claim_apple_music_worker_request(text) from public, anon, authenticated, service_role;
grant execute on function public.claim_apple_music_worker_request(text) to service_role;

-- 4. Audit: manual release changes and the switch --------------------------------------------------------------------
alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type
  check (entity_type in ('show', 'lineup', 'group', 'artist', 'venue', 'secret_badge', 'badge_backfill', 'show_import',
                         'release', 'release_matching'));

-- One audited change of a release's Apple Music link or search setting, in the administrator's transaction (the actor is
-- the signed-in administrator). Automatic changes are not audited (they are summarized in apple_music_release_runs).
create function private.audit_release_apple_music(p_release_id uuid, p_changes jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'release', r.id, coalesce(nullif(r.name, ''), 'Untitled'), r.release_date::text, 'updated', p_changes
    from public.releases r where r.id = p_release_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;
revoke all on function private.audit_release_apple_music(uuid, jsonb) from public, anon, authenticated, service_role;

-- 5. Administrators ----------------------------------------------------------------------------------------------------
-- Manual link, change or unlink. p_expected_id is the Apple Music id the administrator saw (null: none). p_id null unlinks;
-- p_search_disabled then chooses between "allow automatic matching again" (false, the release is due at once) and "Don't
-- search" (true). A link made here is manual and is never replaced by automatic matching. Any change cancels a worker's
-- claim on the release, so a search already running cannot write over it. Returns jsonb with "status": linked, unlinked, updated,
-- unchanged, stale, invalid or not_found, and the stored values.
create function public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text,
                                               p_search_disabled boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_id text;
  v_url text;
  v_kind text;
  v_state private.release_apple_music;
  v_status text;
  v_changes jsonb := '{}'::jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change a release''s Apple Music link.';
  end if;
  if p_release_id is null then
    raise exception using errcode = '22023', message = 'Choose a release.';
  end if;

  select r.apple_music_id, r.apple_music_url, r.apple_music_kind into v_id, v_url, v_kind
    from public.releases r where r.id = p_release_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_id is distinct from p_expected_id then
    return jsonb_build_object('status', 'stale', 'apple_music_id', v_id, 'apple_music_url', v_url, 'apple_music_kind', v_kind);
  end if;
  insert into private.release_apple_music (release_id) values (p_release_id) on conflict (release_id) do nothing;
  select * into v_state from private.release_apple_music s where s.release_id = p_release_id for update;

  if p_id is null then
    if v_id is null and v_state.search_disabled = coalesce(p_search_disabled, false) then
      v_status := 'unchanged';
    else
      update public.releases set apple_music_id = null, apple_music_url = null, apple_music_kind = null where id = p_release_id;
      update private.release_apple_music s set link_method = null, search_disabled = coalesce(p_search_disabled, false),
             search_outcome = null, failures = 0, next_search_at = null, claim_token = null, claimed_until = null, changed_at = now()
       where s.release_id = p_release_id;
      if v_url is not null then
        v_changes := v_changes || jsonb_build_object('apple_music_url', private.audit_change('link', to_jsonb(v_url), null));
      end if;
      if v_state.search_disabled is distinct from coalesce(p_search_disabled, false) then
        v_changes := v_changes || jsonb_build_object('apple_music_search', jsonb_build_object(
          'from', case when v_state.search_disabled then 'off' else 'automatic' end,
          'to', case when coalesce(p_search_disabled, false) then 'off' else 'automatic' end));
      end if;
      v_status := case when v_id is not null then 'unlinked' else 'updated' end;
    end if;
  else
    if p_kind is null or p_kind not in ('album', 'song') or p_id !~ '^[1-9][0-9]{0,14}$' or p_url is null then
      return jsonb_build_object('status', 'invalid');
    end if;
    if p_id = v_id and p_url = v_url and p_kind = v_kind then
      v_status := 'unchanged';
    else
      begin
        update public.releases set apple_music_id = p_id, apple_music_url = p_url, apple_music_kind = p_kind where id = p_release_id;
      exception when check_violation then
        return jsonb_build_object('status', 'invalid');
      end;
      update private.release_apple_music s set link_method = 'manual', failures = 0, next_search_at = null,
             claim_token = null, claimed_until = null, changed_at = now()
       where s.release_id = p_release_id;
      v_changes := jsonb_build_object('apple_music_url', private.audit_change('link', to_jsonb(v_url), to_jsonb(p_url)));
      v_status := 'linked';
    end if;
  end if;

  perform private.audit_release_apple_music(p_release_id, v_changes);
  return jsonb_build_object('status', v_status) || (select jsonb_build_object('apple_music_id', r.apple_music_id,
    'apple_music_url', r.apple_music_url, 'apple_music_kind', r.apple_music_kind) from public.releases r where r.id = p_release_id);
end;
$$;
revoke all on function public.set_release_apple_music(uuid, text, text, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_release_apple_music(uuid, text, text, text, text, boolean) to authenticated;

-- "Don't search" (true) and re-enable (false). Re-enabling makes the release due at once. Turning it on cancels a worker's
-- claim, so a search already running cannot link it. A manual link is still allowed while "Don't search" is on.
create function public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change Apple Music searching.';
  end if;
  if p_release_id is null or p_disabled is null then
    raise exception using errcode = '22023', message = 'Choose a release and a setting.';
  end if;
  perform 1 from public.releases r where r.id = p_release_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  insert into private.release_apple_music (release_id) values (p_release_id) on conflict (release_id) do nothing;
  select s.search_disabled into v_before from private.release_apple_music s where s.release_id = p_release_id for update;
  if v_before = p_disabled then
    return jsonb_build_object('status', 'unchanged', 'search_disabled', p_disabled);
  end if;
  update private.release_apple_music s
     set search_disabled = p_disabled, claim_token = null, claimed_until = null, changed_at = now(),
         next_search_at = case when p_disabled then s.next_search_at else null end,
         failures = case when p_disabled then s.failures else 0 end
   where s.release_id = p_release_id;
  perform private.audit_release_apple_music(p_release_id, jsonb_build_object('apple_music_search', jsonb_build_object(
    'from', case when v_before then 'off' else 'automatic' end, 'to', case when p_disabled then 'off' else 'automatic' end)));
  return jsonb_build_object('status', 'updated', 'search_disabled', p_disabled);
end;
$$;
revoke all on function public.set_release_apple_music_search(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_release_apple_music_search(uuid, boolean) to authenticated;

-- The switch. Off stops further automatic work at the next run (a run in progress finishes its current release); nothing
-- already linked is undone. Recorded in the audit log under a fixed record id.
create function public.set_apple_music_release_matching(p_enabled boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change automatic Apple Music matching.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  select m.enabled into v_before from private.apple_music_release_matching m where m.id for update;
  if v_before = p_enabled then
    return jsonb_build_object('status', 'unchanged', 'enabled', p_enabled);
  end if;
  update private.apple_music_release_matching m set enabled = p_enabled, changed_at = now(), changed_by = (select auth.uid()) where m.id;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'release_matching', '00000000-0000-4000-8000-000000000051', 'Automatic Apple Music matching', 'updated',
            jsonb_build_object('enabled', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$$;
revoke all on function public.set_apple_music_release_matching(boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_apple_music_release_matching(boolean) to authenticated;

-- "Retry failed searches now": releases whose last search failed (Apple unreachable or busy) become due at the next run
-- instead of waiting out their back-off. Only the schedule changes: no link, outcome or "Don't search" choice is touched,
-- so it is not an audited change. Returns how many releases became due.
create function public.retry_failed_release_apple_music()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage releases.';
  end if;
  update private.release_apple_music s set next_search_at = null
    from public.releases r
   where r.id = s.release_id and r.apple_music_id is null and not s.search_disabled
     and s.search_outcome = 'failed' and s.next_search_at is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.retry_failed_release_apple_music() from public, anon, authenticated, service_role;
grant execute on function public.retry_failed_release_apple_music() to authenticated;

-- The derived status of a release, for the directory: automatic, manual, disabled, failed, unmatched or not_searched.
create function private.release_apple_music_status(p_id text, p_method text, p_disabled boolean, p_outcome text)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when p_id is not null then coalesce(p_method, 'automatic')
    when coalesce(p_disabled, false) then 'disabled'
    when p_outcome = 'failed' then 'failed'
    when p_outcome in ('unmatched', 'ambiguous') then 'unmatched'
    else 'not_searched'
  end
$$;
revoke all on function private.release_apple_music_status(text, text, boolean, text) from public, anon, authenticated, service_role;

create function private.release_apple_music_counts(p_now timestamptz)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'all', count(*),
    'linked', count(*) filter (where r.apple_music_id is not null),
    'automatic', count(*) filter (where r.apple_music_id is not null and coalesce(s.link_method, 'automatic') = 'automatic'),
    'manual', count(*) filter (where r.apple_music_id is not null and s.link_method = 'manual'),
    'unmatched', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false) and s.search_outcome in ('unmatched', 'ambiguous')),
    'failed', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false) and s.search_outcome = 'failed'),
    'not_searched', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false) and s.search_outcome is null),
    'disabled', count(*) filter (where coalesce(s.search_disabled, false)),
    'due', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false)
                               and (s.next_search_at is null or s.next_search_at <= p_now)))
  from public.releases r left join private.release_apple_music s on s.release_id = r.id
$$;
revoke all on function private.release_apple_music_counts(timestamptz) from public, anon, authenticated, service_role;

-- The Release Management directory: filtered, sorted and paged in the database.
-- p_filter: search (title or credited artist), status (all, linked, automatic, manual, unmatched, failed, not_searched,
-- disabled), sort (newest, oldest, title, artist, searched), offset (0+), limit (1 to 100); release_id narrows the answer
-- to one release (the row read back after a change).
create function public.admin_release_apple_music(p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_search text := nullif(btrim(coalesce(p_filter ->> 'search', '')), '');
  v_status text := coalesce(nullif(p_filter ->> 'status', ''), 'all');
  v_sort text := coalesce(nullif(p_filter ->> 'sort', ''), 'newest');
  v_offset integer := greatest(0, coalesce((p_filter ->> 'offset')::integer, 0));
  v_limit integer := least(100, greatest(1, coalesce((p_filter ->> 'limit')::integer, 50)));
  v_release uuid := nullif(p_filter ->> 'release_id', '')::uuid;
  v_pattern text;
  v_total integer;
  v_rows jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage releases.';
  end if;
  if v_status not in ('all', 'linked', 'automatic', 'manual', 'unmatched', 'failed', 'not_searched', 'disabled')
     or v_sort not in ('newest', 'oldest', 'title', 'artist', 'searched') or char_length(coalesce(v_search, '')) > 100 then
    raise exception using errcode = '22023', message = 'Unknown filter.';
  end if;
  v_pattern := '%' || regexp_replace(coalesce(v_search, ''), '([\\%_])', '\\\1', 'g') || '%';

  with base as (
    select r.id, r.name, r.release_type, r.release_date, r.total_tracks, r.image_url, r.spotify_url, r.artists, r.created_at,
           r.apple_music_id, r.apple_music_url, r.apple_music_kind,
           s.link_method, coalesce(s.search_disabled, false) as search_disabled, s.searched_at, s.search_outcome, s.next_search_at,
           a.id as artist_id, a.artist_name, a.slug as artist_slug,
           coalesce((select string_agg(e ->> 'name', ', ' order by e.ordinality)
                       from jsonb_array_elements(case when jsonb_typeof(r.artists) = 'array' then r.artists else '[]'::jsonb end)
                            with ordinality e(e, ordinality)), a.artist_name, '') as credit_names,
           private.release_apple_music_status(r.apple_music_id, s.link_method, s.search_disabled, s.search_outcome) as status
      from public.releases r
      left join private.release_apple_music s on s.release_id = r.id
      left join public.artists a on a.id = r.artist_id
  ), filtered as (
    select b.* from base b
     where (v_search is null or b.name ilike v_pattern or b.credit_names ilike v_pattern)
       and (v_release is null or b.id = v_release)
       and case v_status
             when 'all' then true
             when 'linked' then b.apple_music_id is not null
             when 'disabled' then b.search_disabled
             else b.status = v_status end
  )
  select count(*)::integer,
         coalesce((select jsonb_agg((to_jsonb(p) - 'credit_names' - 'artists' - 'rn') || jsonb_build_object('credits', p.credit_names)
                                    order by p.rn)
                     from (select f.*, row_number() over (order by
                             case when v_sort = 'newest' then f.release_date end desc nulls last,
                             case when v_sort = 'oldest' then f.release_date end asc nulls last,
                             case when v_sort = 'title' then lower(f.name) end asc,
                             case when v_sort = 'artist' then lower(f.credit_names) end asc,
                             case when v_sort = 'searched' then f.searched_at end desc nulls last,
                             f.release_date desc, f.id) as rn
                             from filtered f) p
                    where p.rn > v_offset and p.rn <= v_offset + v_limit), '[]'::jsonb)
    into v_total, v_rows
    from filtered;

  return jsonb_build_object('releases', v_rows, 'total', v_total, 'offset', v_offset, 'limit', v_limit,
                            'counts', private.release_apple_music_counts(clock_timestamp()));
end;
$$;
revoke all on function public.admin_release_apple_music(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.admin_release_apple_music(jsonb) to authenticated;

-- The matching panel: the switch, counts, the worker lease, the last runs and this minute's budget use.
create function public.admin_apple_music_release_status()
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
revoke all on function public.admin_apple_music_release_status() from public, anon, authenticated, service_role;
grant execute on function public.admin_apple_music_release_status() to authenticated;

-- 6. The worker (service role only) -----------------------------------------------------------------------------------
-- Starts a run and claims up to p_limit due releases for p_lease_seconds. A scheduled run does nothing while the switch is
-- off; an administrator's run is allowed (a deliberate action). Only one run at a time: another invocation while the lease
-- holds answers "busy". Due: unlinked, not "Don't search", next_search_at reached (or never searched), not claimed. Order:
-- releases discovered in the last 7 days and never searched first, then the rest by when they became due (oldest first:
-- a never-searched release counts from when it was stored), so no retry is starved.
create function public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer,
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
revoke all on function public.apple_music_release_worker_begin(text, integer, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function public.apple_music_release_worker_begin(text, integer, integer, uuid) to service_role;

-- Records one result. Written only while the claim is still this run's, the release still exists, is still unlinked and is
-- not "Don't search"; otherwise "stale" and nothing but the claim is cleared. p_outcome: matched (with id, url and kind),
-- unmatched, ambiguous or failed. Returns linked, recorded, stale or invalid.
create function public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text,
                                                         p_id text default null, p_url text default null, p_kind text default null)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_state private.release_apple_music;
  v_current text;
  v_result text;
begin
  if p_outcome is null or p_outcome not in ('matched', 'unmatched', 'ambiguous', 'failed') or p_release_id is null or p_claim is null then
    raise exception using errcode = '22023', message = 'Invalid worker result.';
  end if;
  select r.apple_music_id into v_current from public.releases r where r.id = p_release_id for update;
  if not found then
    v_result := 'stale';
  else
    select * into v_state from private.release_apple_music s where s.release_id = p_release_id for update;
    if v_state.claim_token is distinct from p_claim then
      v_result := 'stale';
    elsif v_current is not null or v_state.search_disabled then
      update private.release_apple_music s set claim_token = null, claimed_until = null where s.release_id = p_release_id;
      v_result := 'stale';
    elsif p_outcome = 'matched' then
      begin
        if p_kind is null or p_kind not in ('album', 'song') or p_id is null or p_url is null then
          raise exception using errcode = '23514';
        end if;
        update public.releases set apple_music_id = p_id, apple_music_url = p_url, apple_music_kind = p_kind where id = p_release_id;
        update private.release_apple_music s set link_method = 'automatic', searched_at = v_now, search_outcome = 'matched',
               failures = 0, next_search_at = null, claim_token = null, claimed_until = null, changed_at = v_now
         where s.release_id = p_release_id;
        v_result := 'linked';
      exception when check_violation then
        update private.release_apple_music s set searched_at = v_now, search_outcome = 'failed', failures = s.failures + 1,
               next_search_at = v_now + interval '6 hours', claim_token = null, claimed_until = null, changed_at = v_now
         where s.release_id = p_release_id;
        v_result := 'invalid';
      end;
    elsif p_outcome = 'failed' then
      update private.release_apple_music s set searched_at = v_now, search_outcome = 'failed', failures = s.failures + 1,
             next_search_at = v_now + least(interval '6 hours', interval '15 minutes' * power(2, least(s.failures, 5))),
             claim_token = null, claimed_until = null, changed_at = v_now
       where s.release_id = p_release_id;
      v_result := 'recorded';
    else
      update private.release_apple_music s set searched_at = v_now, search_outcome = p_outcome, failures = 0,
             next_search_at = v_now + interval '23 hours', claim_token = null, claimed_until = null, changed_at = v_now
       where s.release_id = p_release_id;
      v_result := 'recorded';
    end if;
  end if;

  update private.apple_music_release_runs x set
    linked = x.linked + (v_result = 'linked')::integer,
    unmatched = x.unmatched + (v_result = 'recorded' and p_outcome = 'unmatched')::integer,
    ambiguous = x.ambiguous + (v_result = 'recorded' and p_outcome = 'ambiguous')::integer,
    failed = x.failed + (v_result = 'invalid' or (v_result = 'recorded' and p_outcome = 'failed'))::integer,
    stale = x.stale + (v_result = 'stale')::integer
   where x.id = p_run;
  return v_result;
end;
$$;
revoke all on function public.apple_music_release_worker_record(bigint, uuid, uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.apple_music_release_worker_record(bigint, uuid, uuid, text, text, text, text) to service_role;

-- Ends a run: releases the claims it did not use (only where they are still its own, without touching any outcome), records
-- the request count and why it stopped, gives up the worker lease and prunes history older than 60 days.
create function public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_released integer := 0;
  v_run private.apple_music_release_runs;
begin
  if p_run is null or p_stop is null or p_stop not in ('done', 'time', 'budget', 'rate_limited', 'error')
     or (p_unprocessed is not null and jsonb_typeof(p_unprocessed) <> 'array') then
    raise exception using errcode = '22023', message = 'Invalid worker summary.';
  end if;
  with mine as (
    select (e ->> 'release_id')::uuid as release_id, (e ->> 'claim')::uuid as claim
      from jsonb_array_elements(coalesce(p_unprocessed, '[]'::jsonb)) e
  ), cleared as (
    update private.release_apple_music s set claim_token = null, claimed_until = null
      from mine m where s.release_id = m.release_id and s.claim_token = m.claim
    returning s.release_id
  )
  select count(*)::integer into v_released from cleared;

  update private.apple_music_release_runs x set finished_at = clock_timestamp(), released = v_released,
         requests = greatest(0, coalesce(p_requests, 0)), stop_reason = p_stop
   where x.id = p_run returning * into v_run;
  update private.apple_music_release_matching m set worker_run = null, worker_until = null where m.id and m.worker_run = p_run;
  delete from private.apple_music_release_runs x where x.started_at < now() - interval '60 days';
  return to_jsonb(v_run);
end;
$$;
revoke all on function public.apple_music_release_worker_finish(bigint, jsonb, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.apple_music_release_worker_finish(bigint, jsonb, integer, text) to service_role;

commit;
