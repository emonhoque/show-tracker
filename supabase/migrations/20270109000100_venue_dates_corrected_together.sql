-- MIG-127 (V2.2.6, FT-0404, DR-519, DEC-957): the time zone of a venue with shows changes only together with their start times, and nothing a
-- corrected date makes newly possible is awarded, or taken away, without a decision.
--
--   private.badge_holds            one line for each badge that waits ('award') and each stored badge date that stays as it is ('date').
--                                  Data about single badges, not a second calculation: a held badge a later concert earns by itself is awarded
--                                  normally (lib/achievements/holds.ts).
--   public.badge_holds_of          the holds of one member, for the badge evaluation (service role).
--   public.record_badge_holds      stores the list the owner approved after the dry run (service role).
--   public.goal_terms_of           what a member's private goals count, so a preview can say how many change (service role).
--   public.admin_badge_holds, public.decide_badge_hold   the list for administrators, and yes or no to one held badge.
--   public.correct_venue_dates     saves a zone, the start times of ALL shows of the venue and the holds in one transaction, and only what the
--                                  administrator saw: every old value is compared, and the badge epoch the effect was worked out under.
--   venues_time_zone_guarded       every other way of changing the clock of a venue with shows is refused (set_venue_time_zone, a directory
--                                  import, a show package). Naming the zone of an Eastern venue stays allowed: it is read as Eastern already,
--                                  so no date and no clock changes.
--   public.merge_venues            refuses two venues on different clocks when the source has shows: with the rest of its change in MIG-128.
--
-- Compatibility: the previous application can still name an Eastern zone and set the zone of a venue without shows; anything else gets an error
-- instead of moving shows silently.
-- Rollback: drop trigger venues_time_zone_guarded on public.venues; drop the functions above; drop table private.badge_holds;
--           revoke select (name, image_url, stamp_design) on public.venues from service_role.
begin;

-- The preview counts a member's shows on the server with the same read as the member's own pages, which names the venue.
grant select (name, image_url, stamp_design) on table public.venues to service_role;

create table private.badge_holds (
  id         uuid default gen_random_uuid() not null,
  user_id    uuid not null,
  badge_key  text not null,
  scope_year integer,
  kind       text not null,
  shows      uuid[] not null,
  reason     text not null,
  awarded    boolean,
  decided_at timestamp with time zone,
  decided_by uuid,
  created_at timestamp with time zone default now() not null,
  constraint badge_holds_pkey primary key (id),
  constraint badge_holds_member foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint badge_holds_kind check (kind in ('award', 'date')),
  constraint badge_holds_reason check (char_length(reason) between 1 and 200),
  constraint badge_holds_decided check ((awarded is null) = (decided_at is null)),
  constraint badge_holds_only_awards_decided check (kind = 'award' or awarded is null)
);
alter table private.badge_holds enable row level security;
revoke all on table private.badge_holds from public, anon, authenticated, service_role;
create unique index badge_holds_one on private.badge_holds (user_id, badge_key, coalesce(scope_year, 0), kind);
comment on table private.badge_holds is
  'MIG-127: badges that only a corrected show date made possible (kind award: not awarded until awarded is true) and stored badge dates that stay as they are (kind date). shows: the shows whose date moved.';
create trigger badge_input_changed before insert or update or delete or truncate on private.badge_holds
  for each statement execute function private.bump_badge_input_epoch();

create function private.keep_badge_holds(p_holds jsonb, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_holds is null or jsonb_typeof(p_holds) <> 'array' or jsonb_array_length(p_holds) > 2000 then
    raise exception using errcode = '22023', message = 'The held badges must be a list.';
  end if;
  insert into private.badge_holds as h (user_id, badge_key, scope_year, kind, shows, reason)
  select x.user_id, x.badge_key, x.scope_year, x.kind, x.shows, p_reason
    from jsonb_to_recordset(p_holds) x(user_id uuid, badge_key text, scope_year integer, kind text, shows uuid[])
  on conflict (user_id, badge_key, coalesce(scope_year, 0), kind) do update
     set shows = (select array_agg(distinct s order by s) from unnest(h.shows || excluded.shows) s);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.keep_badge_holds(jsonb, text) from public, anon, authenticated, service_role;

create function public.record_badge_holds(p_holds jsonb, p_reason text)
returns integer
language sql
security definer
set search_path = ''
as $$
  select private.keep_badge_holds(p_holds, p_reason)
$$;
comment on function public.record_badge_holds(jsonb, text) is
  'MIG-127: stores the approved list of held badges and fixed badge dates: [{user_id, badge_key, scope_year, kind, shows}]. Service role only.';
revoke all on function public.record_badge_holds(jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.record_badge_holds(jsonb, text) to service_role;

create function public.badge_holds_of(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('badge_key', h.badge_key, 'scope_year', h.scope_year, 'kind', h.kind, 'shows', h.shows)), '[]')
    from private.badge_holds h
   where h.user_id = p_user and h.awarded is distinct from true
$$;
comment on function public.badge_holds_of(uuid) is
  'MIG-127: what is held for one member, for the badge evaluation. A hold answered with yes is not in it. Service role only.';
revoke all on function public.badge_holds_of(uuid) from public, anon, authenticated, service_role;
grant execute on function public.badge_holds_of(uuid) to service_role;

create function public.goal_terms_of(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'goals', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'target', g.target, 'artist_id', g.artist_id, 'period_kind', g.period_kind,
                'period_start', g.period_start, 'period_end', g.period_end) order by g.id), '[]') from public.member_goals g where g.user_id = p_user),
    'listed', (select coalesce(jsonb_agg(jsonb_build_object('artist_id', b.artist_id, 'from', b.created_at, 'until', null)), '[]') from public.artist_bucket_list b where b.user_id = p_user)
           || (select coalesce(jsonb_agg(jsonb_build_object('artist_id', b.artist_id, 'from', b.listed_at, 'until', b.ended_at)), '[]') from public.artist_bucket_history b where b.user_id = p_user))
$$;
comment on function public.goal_terms_of(uuid) is
  'MIG-127: what one member''s goals count, so the preview of a date correction can say how many change. Goals are private: only numbers leave the server. Service role only.';
revoke all on function public.goal_terms_of(uuid) from public, anon, authenticated, service_role;
grant execute on function public.goal_terms_of(uuid) to service_role;

create function public.admin_badge_holds()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only an administrator can see the held badges.';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', h.id, 'member', p.display_name, 'badge_key', h.badge_key, 'scope_year', h.scope_year, 'reason', h.reason, 'awarded', h.awarded,
      'created_at', h.created_at, 'decided_at', h.decided_at,
      'shows', (select coalesce(jsonb_agg(s.title order by s.date_time), '[]') from public.shows s where s.id = any (h.shows)))
      order by h.awarded is not null, p.display_name, h.badge_key, h.scope_year), '[]')
    from private.badge_holds h join public.profiles p on p.id = h.user_id where h.kind = 'award');
end;
$$;
comment on function public.admin_badge_holds() is
  'MIG-127: the badges a corrected show date made possible, the undecided first. Administrators only.';
revoke all on function public.admin_badge_holds() from public, anon, authenticated, service_role;
grant execute on function public.admin_badge_holds() to authenticated;

create function public.decide_badge_hold(p_id uuid, p_award boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only an administrator can decide about a held badge.';
  end if;
  if p_award is null then
    raise exception using errcode = '22023', message = 'Answer with yes or no.';
  end if;
  -- A yes can already have been acted on, so only a no can be answered again.
  update private.badge_holds h set awarded = p_award, decided_at = now(), decided_by = (select auth.uid())
   where h.id = p_id and h.kind = 'award' and h.awarded is distinct from true;
  return case when found then 'decided' else 'not_found' end;
end;
$$;
comment on function public.decide_badge_hold(uuid, boolean) is
  'MIG-127: yes awards the badge at the member''s next evaluation, no keeps it held. Administrators only.';
revoke all on function public.decide_badge_hold(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.decide_badge_hold(uuid, boolean) to authenticated;

create function private.guard_venue_time_zone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.show_zone(old.time_zone) <> private.show_zone(new.time_zone)
     and coalesce(current_setting('show_tracker.venue_dates', true), '') <> new.id::text
     and exists (select 1 from public.shows s where s.venue_id = new.id) then
    raise exception using errcode = 'PT409',
      message = format('%s has shows. Change its time zone on the venue in Administration, where their start times are checked with it. Nothing was saved.', new.name);
  end if;
  return new;
end;
$$;
revoke all on function private.guard_venue_time_zone() from public, anon, authenticated, service_role;
create trigger venues_time_zone_guarded before update of time_zone on public.venues for each row execute function private.guard_venue_time_zone();

create function public.correct_venue_dates(p_venue_id uuid, p_from_zone text, p_to_zone text, p_shows jsonb, p_holds jsonb, p_badge_epoch text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor record;
  v_epoch text;
  v_venue public.venues;
  v_moved integer;
begin
  select a.kind, a.is_admin into v_actor from private.audit_actor() a;
  if v_actor.kind is distinct from 'member' or not coalesce(v_actor.is_admin, false) then
    raise exception using errcode = '42501', message = 'Only an administrator can correct the dates of a venue.';
  end if;
  if p_shows is null or jsonb_typeof(p_shows) <> 'array' or jsonb_array_length(p_shows) > 5000 then
    raise exception using errcode = '22023', message = 'The shows must be a list.';
  end if;
  -- The effect on badges was worked out under this epoch: any change since then means it has to be shown again.
  select e.epoch::text into strict v_epoch from private.badge_input_epoch e where e.singleton for update;
  select * into v_venue from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  create temporary table venue_dates_given on commit drop as
    select * from jsonb_to_recordset(p_shows) x(id uuid, from_start timestamp with time zone, from_time text, start timestamp with time zone, "time" text, sets boolean);
  perform 1 from public.shows s where s.venue_id = p_venue_id for update;
  if v_epoch is distinct from p_badge_epoch or v_venue.time_zone is distinct from p_from_zone
     or (select count(*) <> count(distinct g.id) from pg_temp.venue_dates_given g)
     or exists (select 1 from (select s.id, s.date_time, s.time_local::text as "time" from public.shows s where s.venue_id = p_venue_id) s
                  full join pg_temp.venue_dates_given g on g.id = s.id
                 where s.id is null or g.id is null or s.date_time <> g.from_start or s."time" is distinct from g.from_time or g.start is null or g."time" is null) then
    return jsonb_build_object('status', 'changed');
  end if;

  perform set_config('show_tracker.venue_dates', p_venue_id::text, true);
  update public.shows s set date_time = g.start, time_local = g."time"
    from pg_temp.venue_dates_given g
   where g.id = s.id and (s.date_time <> g.start or s.time_local::text is distinct from g."time");
  get diagnostics v_moved = row_count;
  -- A timetable entered on the old clock is moved to the new one with its show; the written times stay.
  update public.show_schedule_items i
     set starts_at = (i.starts_at at time zone private.show_zone(p_from_zone)) at time zone private.show_zone(p_to_zone),
         ends_at = (i.ends_at at time zone private.show_zone(p_from_zone)) at time zone private.show_zone(p_to_zone)
    from pg_temp.venue_dates_given g
   where g.id = i.show_id and g.sets and private.show_zone(p_from_zone) <> private.show_zone(p_to_zone);
  -- Where the date and time members read stay the same, there is no change to tell them about.
  delete from private.notification_events e using pg_temp.venue_dates_given g
   where e.kind = 'show.changed' and e.subject_id = g.id and e.xmin = pg_catalog.pg_current_xact_id()::xid
     and (g.from_start at time zone private.show_zone(p_from_zone))::date = (g.start at time zone private.show_zone(p_to_zone))::date
     and g.from_time = g."time";
  update public.venues v set time_zone = nullif(btrim(p_to_zone), '') where v.id = p_venue_id and v.time_zone is distinct from nullif(btrim(p_to_zone), '');
  perform private.keep_badge_holds(p_holds, 'The dates at ' || left(v_venue.name, 160) || ' were corrected');
  perform set_config('show_tracker.venue_dates', '', true);
  drop table pg_temp.venue_dates_given;
  return jsonb_build_object('status', 'saved', 'time_zone', nullif(btrim(p_to_zone), ''), 'shows', v_moved);
end;
$$;
comment on function public.correct_venue_dates(uuid, text, text, jsonb, jsonb, text) is
  'MIG-127: a venue''s time zone and the start of every show there, saved together or not at all, with the badges held because of it. p_shows: [{id, from_start, from_time, start, time, sets}] for every show of the venue. Service role with an administrator as the audited actor.';
revoke all on function public.correct_venue_dates(uuid, text, text, jsonb, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.correct_venue_dates(uuid, text, text, jsonb, jsonb, text) to service_role;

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
