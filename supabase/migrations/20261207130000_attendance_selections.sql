-- MAINT-09 (MIG-035): artist attendance and the shared badge write protocol.
--
--   show_attendance_selections   one row per member and show ONLY when customized. No row = default: every artist,
--                                including artists added later. A row with no entries = explicitly saw nobody.
--   show_attendance_entries      the selected lineup entries (MIG-034 ids). The composite foreign key proves the entry
--                                belongs to that show; removing an entry removes the association.
--   member_attendance_state      selection version shown to the member for optimistic edits.
--   private.badge_input_epoch    transaction fence for all persisted badge inputs, including awards.
--
-- No foreign key to rsvps: a selection survives Maybe, Not Going, RSVP removal and restore, and counts again.
--
-- Access: a member reads only their own rows (RLS) and writes none of them directly; administrators get nothing extra.
-- About other members, a signed-in member learns only what public.attendance_overrides returns. The two writing
-- functions are executable by service_role alone: the application passes the id of the session it authenticated, and a
-- member cannot call them through the Data API at all. All functions are SECURITY DEFINER with an empty search_path.
--
-- Apply after MIG-034 in a drained maintenance window. Direct service-role badge writes stop at this migration.
-- Recover with compatible code while preserving selections and awards.

begin;

create table public.show_attendance_selections (
  user_id uuid not null,
  show_id uuid not null,
  reviewed_revision integer not null,
  updated_at timestamptz not null default now(),
  constraint show_attendance_selections_pkey primary key (user_id, show_id),
  constraint show_attendance_selections_user_fkey foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint show_attendance_selections_show_fkey foreign key (show_id) references public.shows (id) on delete cascade
);
create index idx_attendance_selections_show on public.show_attendance_selections using btree (show_id);
comment on table public.show_attendance_selections is
  'Customized artist attendance. No row means every artist on the lineup, including ones added later.';
comment on column public.show_attendance_selections.reviewed_revision is
  'shows.lineup_revision when the member last saved; entries added later are marked as new.';

create table public.show_attendance_entries (
  user_id uuid not null,
  show_id uuid not null,
  entry_id uuid not null,
  constraint show_attendance_entries_pkey primary key (user_id, show_id, entry_id),
  constraint show_attendance_entries_selection_fkey foreign key (user_id, show_id)
    references public.show_attendance_selections (user_id, show_id) on delete cascade,
  constraint show_attendance_entries_entry_fkey foreign key (show_id, entry_id)
    references public.show_lineup (show_id, id) on delete cascade
);
create index idx_attendance_entries_entry on public.show_attendance_entries using btree (show_id, entry_id);

create table public.member_attendance_state (
  user_id uuid not null,
  version bigint not null default 0,
  constraint member_attendance_state_pkey primary key (user_id),
  constraint member_attendance_state_user_fkey foreign key (user_id) references public.profiles (id) on delete cascade
);

alter table public.show_attendance_selections enable row level security;
alter table public.show_attendance_entries enable row level security;
alter table public.member_attendance_state enable row level security;
revoke all on table public.show_attendance_selections from public, anon, authenticated, service_role;
revoke all on table public.show_attendance_entries from public, anon, authenticated, service_role;
revoke all on table public.member_attendance_state from public, anon, authenticated, service_role;

-- service_role reads: the badge evaluator uses the elevated client and must see selections (the MIG-033 lesson).
grant select on table public.show_attendance_selections to authenticated, service_role;
grant select on table public.show_attendance_entries to authenticated, service_role;
grant select on table public.member_attendance_state to authenticated, service_role;

create policy show_attendance_selections_select_own on public.show_attendance_selections
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_attendance_entries_select_own on public.show_attendance_entries
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy member_attendance_state_select_own on public.member_attendance_state
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

create table private.badge_input_epoch (
  singleton boolean primary key default true check (singleton),
  epoch bigint not null default 0
);
alter table private.badge_input_epoch enable row level security;
revoke all on private.badge_input_epoch from public, anon, authenticated, service_role;
insert into private.badge_input_epoch default values;

-- Take the same lock before each input statement. The increment and the write commit or roll back together.
-- Statement triggers also cover cascade DML, multi-row imports and owner-side corrections.
create function private.bump_badge_input_epoch() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update private.badge_input_epoch set epoch = epoch + 1 where singleton;
  return null;
end;
$$;
revoke all on function private.bump_badge_input_epoch() from public, anon, authenticated, service_role;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'artists', 'legacy_identities', 'merch_items', 'member_attendance_state', 'profiles', 'rsvps',
    'secret_badge_definitions', 'show_attendance_entries', 'show_attendance_selections', 'show_lineup',
    'shows', 'user_badges'
  ] loop
    execute format('create trigger badge_input_changed before insert or update or delete or truncate on public.%I
      for each statement execute function private.bump_badge_input_epoch()', v_table);
  end loop;
end;
$$;

-- Old workers can read awards, but only the version-checked RPC may write from the Data API.
-- Owner writes and the existing SECURITY DEFINER legacy claim path still participate through the trigger.
revoke insert, update, delete on public.user_badges from service_role;

create function public.read_badge_input_epoch() returns text
language sql stable security definer set search_path = ''
as $$
  select e.epoch::text from private.badge_input_epoch e where e.singleton
$$;
revoke all on function public.read_badge_input_epoch() from public, anon, authenticated, service_role;
grant execute on function public.read_badge_input_epoch() to service_role;

create function private.lineup_artist_key(p_artist uuid, p_name text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case when p_artist is not null then 'artist:' || p_artist::text
              else 'name:' || nullif(private.artist_name_key(p_name) collate "C", '') end
$$;
revoke all on function private.lineup_artist_key(uuid, text) from public, anon, authenticated, service_role;

-- When an entry is removed but the same artist is still billed on the show (a second set, or the artist added again in
-- the same save), the selection moves to that entry. A different artist never inherits it.
create function private.carry_attendance_to_duplicate() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- The whole show is being deleted: nothing to carry.
  if not exists (select 1 from public.shows s where s.id = old.show_id) then
    return old;
  end if;
  insert into public.show_attendance_entries (user_id, show_id, entry_id)
  select a.user_id, a.show_id, other.id
    from public.show_attendance_entries a
   cross join lateral (
     select l.id from public.show_lineup l
      where l.show_id = old.show_id and l.id <> old.id
        and private.lineup_artist_key(l.artist_id, l.billed_name) collate "C"
          = private.lineup_artist_key(old.artist_id, old.billed_name) collate "C"
      order by l.slot limit 1
   ) other
   where a.show_id = old.show_id and a.entry_id = old.id
  on conflict do nothing;
  return old;
end;
$$;
revoke all on function private.carry_attendance_to_duplicate() from public, anon, authenticated, service_role;
create trigger show_lineup_carry_attendance before delete on public.show_lineup
  for each row execute function private.carry_attendance_to_duplicate();

-- What a member may learn about attendance selections: for past shows, for members who are Going, the lineup entries of
-- the artists they saw, and only when that is not every artist. Artists are compared the way statistics count them
-- (identity, otherwise normalized billed name), so a duplicate billing reveals nothing. No mode, no timestamp, nothing
-- upcoming; a customization that selects everyone looks exactly like the default.
create function public.attendance_overrides(p_show_ids uuid[])
returns table (show_id uuid, user_id uuid, entry_ids uuid[])
language sql stable security definer set search_path = ''
as $$
  with chosen as (
    select s.show_id, s.user_id
      from public.show_attendance_selections s
      join public.shows sh on sh.id = s.show_id and sh.date_time < now()
     where (select private.is_member()) and s.show_id = any (p_show_ids)
       and exists (select 1 from public.rsvps r
                    where r.show_id = s.show_id and r.user_id = s.user_id and r.status = 'going')
  ), billed as (
    select l.show_id, l.id as entry_id,
           private.lineup_artist_key(l.artist_id, l.billed_name) collate "C" as artist_key
      from public.show_lineup l
     where l.show_id in (select c.show_id from chosen c)
  ), seen as (
    select distinct c.show_id, c.user_id, b.artist_key
      from chosen c
      join public.show_attendance_entries a on a.show_id = c.show_id and a.user_id = c.user_id
      join billed b on b.show_id = a.show_id and b.entry_id = a.entry_id
     where b.artist_key is not null
  ), totals as (
    select b.show_id, count(distinct b.artist_key) as artists from billed b group by b.show_id
  ), seen_totals as (
    select x.show_id, x.user_id, count(*) as artists from seen x group by x.show_id, x.user_id
  ), partial as (
    select c.show_id, c.user_id
      from chosen c
      join totals t on t.show_id = c.show_id
      left join seen_totals n on n.show_id = c.show_id and n.user_id = c.user_id
     where coalesce(n.artists, 0) < t.artists
  )
  select p.show_id, p.user_id,
         coalesce(array_agg(b.entry_id order by b.entry_id) filter (where b.entry_id is not null), '{}'::uuid[])
    from partial p
    left join seen x on x.show_id = p.show_id and x.user_id = p.user_id
    left join billed b on b.show_id = x.show_id and b.artist_key = x.artist_key
   group by p.show_id, p.user_id
$$;
revoke all on function public.attendance_overrides(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.attendance_overrides(uuid[]) to authenticated;

-- Owner-only action indicator. Qualifying artists have no older billing and no selected billing of that identity.
create function public.attendance_review_shows(p_show_ids uuid[])
returns table (show_id uuid)
language sql stable security definer set search_path = ''
as $$
  select s.show_id
    from public.show_attendance_selections s
    join public.shows sh on sh.id = s.show_id and sh.date_time < now()
   where (select private.is_member()) and s.user_id = (select auth.uid())
     and s.show_id = any (p_show_ids) and cardinality(p_show_ids) <= 100
     and exists (select 1 from public.rsvps r
                  where r.show_id = s.show_id and r.user_id = s.user_id and r.status = 'going')
     and exists (
       select 1 from public.show_lineup l
         left join public.show_attendance_entries a
           on a.user_id = s.user_id and a.show_id = s.show_id and a.entry_id = l.id
        where l.show_id = s.show_id
        group by private.lineup_artist_key(l.artist_id, l.billed_name) collate "C"
       having private.lineup_artist_key(l.artist_id, l.billed_name) collate "C" is not null
          and min(l.added_revision) > s.reviewed_revision and count(a.entry_id) = 0
     )
$$;
revoke all on function public.attendance_review_shows(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.attendance_review_shows(uuid[]) to authenticated;

-- B-81: suppress confirmed duplicate rows within a show. An account RSVP takes precedence in any status.
-- If only claimed aliases remain, keep one, preferring Going, then Maybe, then Not going. Return row IDs only.
create function public.claimed_duplicate_rsvps(p_show_ids uuid[])
returns table (rsvp_id uuid)
language sql stable security definer set search_path = ''
as $$
  with aliases as (
    select r.id, r.show_id, li.user_id,
           row_number() over (partition by r.show_id, li.user_id
             order by case r.status when 'going' then 0 when 'maybe' then 1 else 2 end, r.id) as priority
      from public.rsvps r
      join public.legacy_identities li on li.legacy_name collate "C" = r.name collate "C" and li.user_id is not null
     where (select private.is_member()) and r.show_id = any (p_show_ids) and r.user_id is null
  )
  select a.id from aliases a
   where a.priority > 1 or exists (select 1 from public.rsvps own
                                    where own.show_id = a.show_id and own.user_id = a.user_id)
$$;
revoke all on function public.claimed_duplicate_rsvps(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.claimed_duplicate_rsvps(uuid[]) to authenticated;

-- Server only: p_user is the member the application authenticated, never a value from the request. The selection and
-- any badge it no longer supports change together or not at all.
--   p_custom false     back to the default (the row is removed)
--   p_state_version    the member's counter the caller read; PT409 'attendance_changed' when it moved
--   p_lineup_revision  the lineup the caller showed; PT409 'lineup_changed' when it moved
--   p_badge_epoch      read before evaluating the proposal; PT409 'badges_changed' when any input moved
--   p_evaluated_at     cutoff used to count past Going shows; protect a show starting during the evaluation
--   p_revoke           [{ "badge_key", "scope_year" }], limited here to attendance artist badges
-- Saving exactly what is already stored writes nothing and succeeds, even from a stale page.
create function public.save_attendance_selection(
  p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[],
  p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamptz, p_revoke jsonb)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_version bigint;
  v_epoch text;
  v_now timestamptz;
  v_revision integer;
  v_starts timestamptz;
  v_stored uuid[];
  v_wanted uuid[];
begin
  if p_user is null or p_show_id is null or p_custom is null then
    raise exception using errcode = '22023', message = 'The attendance selection is incomplete.';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Only members can customize attendance.';
  end if;
  if cardinality(coalesce(p_entry_ids, '{}')) > 200 then
    raise exception using errcode = '22023', message = 'A selection can list at most 200 artists.';
  end if;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  v_now := clock_timestamp();
  select coalesce((select m.version from public.member_attendance_state m where m.user_id = p_user), 0) into v_version;
  select s.lineup_revision, s.date_time into v_revision, v_starts from public.shows s where s.id = p_show_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}') into v_wanted
    from unnest(case when p_custom then coalesce(p_entry_ids, '{}') else '{}' end) as x;
  select coalesce(array_agg(a.entry_id order by a.entry_id), '{}') into v_stored
    from public.show_attendance_entries a where a.user_id = p_user and a.show_id = p_show_id;
  if p_custom = exists (select 1 from public.show_attendance_selections x
                         where x.user_id = p_user and x.show_id = p_show_id)
     and v_wanted = v_stored then
    return v_version;
  end if;

  if v_version is distinct from p_state_version then
    raise exception using errcode = 'PT409', message = 'attendance_changed';
  end if;
  if v_revision is distinct from p_lineup_revision then
    raise exception using errcode = 'PT409', message = 'lineup_changed';
  end if;
  if v_epoch is distinct from p_badge_epoch or p_evaluated_at is null
     or (coalesce(p_revoke, '[]'::jsonb) <> '[]'::jsonb and (
       p_evaluated_at > v_now or exists (
         select 1 from public.rsvps r join public.shows s on s.id = r.show_id
          where r.user_id = p_user and r.status = 'going'
            and s.date_time >= p_evaluated_at and s.date_time < v_now
       )
     )) then
    raise exception using errcode = 'PT409', message = 'badges_changed';
  end if;
  if not (v_starts < v_now and exists (select 1 from public.rsvps r
            where r.show_id = p_show_id and r.user_id = p_user and r.status = 'going')) then
    raise exception using errcode = '22023', message = 'Only a past show you marked Going can be customized.';
  end if;

  if p_custom then
    insert into public.show_attendance_selections (user_id, show_id, reviewed_revision)
      values (p_user, p_show_id, v_revision)
      on conflict (user_id, show_id) do update set reviewed_revision = excluded.reviewed_revision, updated_at = now();
    delete from public.show_attendance_entries e where e.user_id = p_user and e.show_id = p_show_id;
    insert into public.show_attendance_entries (user_id, show_id, entry_id)
      select p_user, p_show_id, x from unnest(v_wanted) as x;
  else
    delete from public.show_attendance_selections x where x.user_id = p_user and x.show_id = p_show_id;
  end if;

  -- Only attendance artist badges can ever be removed here.
  delete from public.user_badges b
   using jsonb_to_recordset(coalesce(p_revoke, '[]'::jsonb)) as r(badge_key text, scope_year integer)
   where b.user_id = p_user and b.badge_key = r.badge_key and coalesce(b.scope_year, 0) = coalesce(r.scope_year, 0)
     and (b.badge_key ~ '^(diverse_taste(_[0-9]+)?|artist_devotee|artist_fan|headliner_collector|local_champion)$'
          or exists (select 1 from public.secret_badge_definitions d where d.key = b.badge_key));

  insert into public.member_attendance_state as m (user_id, version) values (p_user, 1)
    on conflict (user_id) do update set version = m.version + 1 returning version into v_version;
  return v_version;
end;
$$;
revoke all on function public.save_attendance_selection(uuid, uuid, boolean, uuid[], integer, bigint, text, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_attendance_selection(uuid, uuid, boolean, uuid[], integer, bigint, text, timestamptz, jsonb)
  to service_role;

-- False: an input changed during evaluation. Read again before trying to insert. Existing awards are never rewritten.
create function public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_epoch text;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Badges are awarded to members only.';
  end if;
  if p_awards is null or jsonb_typeof(p_awards) <> 'array' then
    raise exception using errcode = '22023', message = 'The awards must be a list.';
  end if;
  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  if v_epoch is distinct from p_badge_epoch then
    return false;
  end if;
  insert into public.user_badges (user_id, badge_key, scope_year, metadata)
    select p_user, a.badge_key, a.scope_year, a.metadata
      from jsonb_to_recordset(p_awards) as a(badge_key text, scope_year integer, metadata jsonb)
    on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.award_badges(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.award_badges(uuid, text, jsonb) to service_role;

commit;
