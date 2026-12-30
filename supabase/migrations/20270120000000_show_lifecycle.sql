-- MIG-152 (V2.3.4): a show can be postponed, cancelled or given a new date, and stays the same show (FT-0293).
--
-- Only what an administrator decides is stored. Whether a show is ahead, under way or over still follows from its start and its timetable
-- (lib/show-lifecycle.ts), so there is one new state column and no second lifecycle:
--   shows.lifecycle_status      null: the show takes place, and its state is computed from time. 'postponed': it waits for a new date, and
--                               date_time still holds the old one. 'cancelled': it does not take place.
--   shows.lifecycle_changed_at  when an administrator last changed that or moved the show to another day. It stays after a show is restored.
--   shows.rescheduled_from      the start first announced, while the show has another day than that one.
--
-- public.set_show_lifecycle is the only writer (administrators). It never deletes anything: answers, tickets, expenses, notes, artwork, the
-- lineup, the timetable, the group and every member's own records stay with the show, and a new date moves the timetable by the same distance.
-- A change of what members already count (a show in the past) needs the effect that was shown first, exactly as a correction of a past show
-- does (MIG-139), and badge dates already earned are held.
--
-- A show that does not take place counts nowhere: attendance, statistics, goals, badges, the bucket list, reviews and reminders leave it out.
-- So do the Sets of the Night and the Hall of Fame, which keep the choice for its member. The functions below are the newest version of each with that one condition added; their arguments, answers and rights are unchanged. The
-- answers of calendar_feed_events, global_search and admin_show_directory have new fields, and admin_show_directory takes a status filter.
--
-- Members hear about it through the notification for a changed show, which now also fires for this status. What was scheduled for the old
-- date is withdrawn, as when a show is recycled. The day-of post in Discord is not made; the functions the bot calls keep their contract.
--
-- Compatibility: additive. Every existing show has null, so nothing changes until an administrator uses it. The previous application keeps
-- working: it shows a postponed or cancelled show at its stored date and does not count it in what the database counts.
-- Rollback: set lifecycle_status to null everywhere, create the functions, the trigger and the policies from their earlier files again, then
-- drop set_show_lifecycle, sync_show_lifecycle and the three columns.
begin;
set local lock_timeout = '5s';

alter table public.shows
  add column lifecycle_status text,
  add column lifecycle_changed_at timestamp with time zone,
  add column rescheduled_from timestamp with time zone,
  add constraint shows_lifecycle_status_check check (lifecycle_status in ('postponed', 'cancelled')),
  add constraint shows_lifecycle_consistent check (lifecycle_status is null or lifecycle_changed_at is not null);
comment on column public.shows.lifecycle_status is
  'Null: the show takes place and is upcoming, active or over by its time. postponed: it waits for a new date and date_time is the old one. cancelled: it does not take place. Written only by set_show_lifecycle (FT-0293).';
comment on column public.shows.lifecycle_changed_at is
  'When an administrator last postponed, cancelled or restored the show or moved it to another day. An answer given after it was given for the day the show has now. Null when nobody ever did.';
comment on column public.shows.rescheduled_from is
  'The start first announced, kept while the show is on another day at its venue. Null when it was never moved this way.';

-- What counts only the shows that take place: the text of the newest version of each function, with one condition more.

create or replace function public.attendance_overrides(p_show_ids uuid[])
 RETURNS TABLE(show_id uuid, user_id uuid, entry_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with chosen as (
    select s.show_id, s.user_id
      from public.show_attendance_selections s
      join public.shows sh on sh.id = s.show_id and sh.date_time < now() and sh.recycled_at is null and sh.lifecycle_status is null
     where (select private.is_member()) and s.show_id = any (p_show_ids)
       and exists (select 1 from public.rsvps r
                    where r.show_id = s.show_id and r.user_id = s.user_id and r.status = 'going')
  ), billed as (
    select l.show_id, l.id as entry_id
      from public.show_lineup l
     where l.show_id in (select c.show_id from chosen c)
       and private.lineup_artist_key(l.artist_id, l.billed_name) is not null
  ), picked as (
    select c.show_id, c.user_id, a.entry_id
      from chosen c
      join public.show_attendance_entries a on a.show_id = c.show_id and a.user_id = c.user_id
      join billed b on b.show_id = a.show_id and b.entry_id = a.entry_id
  ), totals as (
    select b.show_id, count(*) as entries from billed b group by b.show_id
  ), picked_totals as (
    select x.show_id, x.user_id, count(*) as entries from picked x group by x.show_id, x.user_id
  ), partial as (
    select c.show_id, c.user_id
      from chosen c
      join totals t on t.show_id = c.show_id
      left join picked_totals n on n.show_id = c.show_id and n.user_id = c.user_id
     where coalesce(n.entries, 0) < t.entries
  )
  select p.show_id, p.user_id,
         coalesce(array_agg(x.entry_id order by x.entry_id) filter (where x.entry_id is not null), '{}'::uuid[])
    from partial p
    left join picked x on x.show_id = p.show_id and x.user_id = p.user_id
   group by p.show_id, p.user_id
$function$;

create or replace function public.attendance_review_shows(p_show_ids uuid[])
 RETURNS TABLE(show_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.show_id
    from public.show_attendance_selections s
    join public.shows sh on sh.id = s.show_id and sh.date_time < now() and sh.lifecycle_status is null
   where (select private.is_member()) and s.user_id = (select auth.uid())
     and s.show_id = any (p_show_ids) and cardinality(p_show_ids) <= 100
     and exists (select 1 from public.rsvps r
                  where r.show_id = s.show_id and r.user_id = s.user_id and r.status = 'going')
     and exists (
       select 1 from public.show_lineup l
        where l.show_id = s.show_id
        group by private.lineup_artist_key(l.artist_id, l.billed_name) collate "C"
       having private.lineup_artist_key(l.artist_id, l.billed_name) collate "C" is not null
          and min(l.added_revision) > s.reviewed_revision
     )
$function$;

create or replace function public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not (v_starts < v_now and exists (select 1 from public.rsvps r join public.shows s on s.id = r.show_id and s.lifecycle_status is null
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

  -- Only artist-dependent awards can ever be removed here, archived secret definitions included (R-10).
  delete from public.user_badges b
   using jsonb_to_recordset(coalesce(p_revoke, '[]'::jsonb)) as r(badge_key text, scope_year integer)
   where b.user_id = p_user and b.badge_key = r.badge_key and coalesce(b.scope_year, 0) = coalesce(r.scope_year, 0)
     and (private.artist_dependent_badge(b.badge_key)
          or exists (select 1 from public.secret_badge_definitions d where d.key = b.badge_key));

  insert into public.member_attendance_state as m (user_id, version) values (p_user, 1)
    on conflict (user_id) do update set version = m.version + 1 returning version into v_version;
  return v_version;
end;
$function$;

create or replace function public.started_show_years(p_before timestamp with time zone)
 returns setof integer
 language sql
 stable
 set search_path to ''
as $function$
  select distinct extract(year from s.date_time at time zone private.show_zone(v.time_zone))::integer as year
    from public.shows s
    left join public.venues v on v.id = s.venue_id
   where s.date_time < p_before and s.lifecycle_status is null
   order by year desc
$function$;

create or replace function public.relist_bucket_artist(p_artist_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_listed timestamptz;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have a bucket list.';
  end if;
  -- The lock makes two devices one decision: the second finds an entry that starts now and has no show of its own.
  select b.created_at into v_listed from public.artist_bucket_list b where b.user_id = v_user and b.artist_id = p_artist_id for update;
  if v_listed is null or v_listed >= now() or not exists (
    select 1 from public.show_lineup l
      join public.shows s on s.id = l.show_id and s.recycled_at is null and s.lifecycle_status is null and s.date_time >= v_listed and s.date_time <= now()
      join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
     where l.artist_id = p_artist_id) then
    return false;
  end if;
  insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values (v_user, p_artist_id, v_listed, now());
  update public.artist_bucket_list b set created_at = now() where b.user_id = v_user and b.artist_id = p_artist_id;
  return true;
end;
$function$;

create or replace function public.save_journal_card(p_save uuid, p_card uuid, p_show uuid, p_base integer, p_facts jsonb, p_layout jsonb, p_notes text, p_preview uuid, p_photos uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_card public.journal_cards;
  v_new boolean;
  v_other uuid;
  v_names uuid[] := coalesce(p_photos, '{}') || p_preview;
  v_missing uuid[];
  v_before bigint;
  v_after bigint;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Journal' using errcode = '42501';
  end if;
  if p_save is null or p_card is null or p_base is null or p_base < 0 or p_preview is null or p_notes is null or char_length(p_notes) > 10000
     or cardinality(coalesce(p_photos, '{}')) > 12
     or (select count(distinct n) from unnest(v_names) n) <> cardinality(v_names)
     or not coalesce(jsonb_typeof(p_layout) = 'object' and octet_length(p_layout::text) <= 81920, false)
     or not coalesce(jsonb_typeof(p_facts) = 'object' and octet_length(p_facts::text) <= 16384, false) then
    raise exception 'This card cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.journal_lock(v_user);
  select * into v_card from public.journal_cards c where c.id = p_card for update;
  v_new := not found;
  if not v_new then
    if v_card.user_id <> v_user then return jsonb_build_object('status', 'not_found'); end if;
    -- The answer to this very save got lost: it is given again, and nothing is done twice. This holds also after the Journal was turned off.
    if v_card.last_save = p_save then return private.journal_saved(v_card); end if;
    if v_card.revision <> p_base then return jsonb_build_object('status', 'revision', 'revision', v_card.revision); end if;
  elsif p_base <> 0 then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not (select private.journal_open()) then return jsonb_build_object('status', 'off'); end if;

  if v_new then
    -- A new card is for a show the member went to, whose day at the venue has come. The show row is held until the card stands.
    perform 1 from public.shows s where s.id = p_show and s.recycled_at is null for key share;
    if not found or not exists (
      select 1 from public.shows s join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
        left join public.venues v on v.id = s.venue_id
       where s.id = p_show and s.lifecycle_status is null
         and (s.date_time at time zone private.show_zone(v.time_zone))::date <= (now() at time zone private.show_zone(v.time_zone))::date) then
      return jsonb_build_object('status', 'not_attended');
    end if;
    select c.id into v_other from public.journal_cards c where c.user_id = v_user and c.show_id = p_show;
    if found then return jsonb_build_object('status', 'card_exists', 'card', v_other); end if;
  end if;

  -- Every photo the card names must have arrived and be meant for this card. A photo that is gone is sent again under a new number.
  select coalesce(array_agg(n), '{}') into v_missing from unnest(v_names) n
   where not exists (select 1 from public.journal_photos p
                      where p.id = n and p.user_id = v_user and p.meant_for = p_card and p.arrived and p.kind = case when n = p_preview then 'preview' else 'photo' end);
  if cardinality(v_missing) > 0 then return jsonb_build_object('status', 'missing_photos', 'photos', to_jsonb(v_missing)); end if;

  -- The limit counts what the member's photos take after this save. A save that takes no more room than before always passes.
  select coalesce(sum(p.bytes), 0), coalesce(sum(p.bytes) filter (where p.card_id <> p_card or p.id = any (v_names)), 0)
    into v_before, v_after
    from public.journal_photos p where p.user_id = v_user and p.kind = 'photo' and (p.card_id is not null);
  select v_after + coalesce(sum(p.bytes), 0) into v_after
    from public.journal_photos p where p.id = any (v_names) and p.kind = 'photo' and p.card_id is null;
  if v_after > v_before and v_after > (select s.member_mb::bigint * 1048576 from private.journal_settings s) then
    return jsonb_build_object('status', 'member_full');
  end if;

  if v_new then
    insert into public.journal_cards (id, user_id, show_id, facts, layout, notes, last_save)
      values (p_card, v_user, p_show, p_facts, p_layout, p_notes, p_save) returning * into v_card;
  else
    update public.journal_cards c set facts = p_facts, layout = p_layout, notes = p_notes, last_save = p_save,
           revision = c.revision + 1, updated_at = now()
     where c.id = p_card returning * into v_card;
  end if;
  update public.journal_photos p set card_id = p_card where p.id = any (v_names) and p.card_id is null;
  delete from public.journal_photos p where p.card_id = p_card and p.id <> all (v_names);
  return private.journal_saved(v_card);
end;
$$;


-- The Past list: a show that waits for a new date is not over, and nobody went to a cancelled one.

create or replace function public.search_past_show_ids(p_search text, p_rsvp text, p_sort text, p_now timestamp with time zone, p_offset integer, p_limit integer)
 RETURNS TABLE(id uuid, total bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with query as (select private.past_search_fold(p_search) as q),
  matched as (
    select s.id, s.date_time
      from public.shows s, query
     where s.date_time < p_now and s.lifecycle_status is distinct from 'postponed'
       and (query.q = '' or (
              -- One fold of the fields joined by a control character the query cannot hold, so a match never spans two fields.
              -- (A query holding that character matches nothing, as no field of a show holds it.)
              pg_catalog.strpos(query.q, pg_catalog.chr(1)) = 0 and pg_catalog.strpos(private.past_search_fold(
                s.title || pg_catalog.chr(1) || s.city || pg_catalog.chr(1) || s.venue || pg_catalog.chr(1) || coalesce((
                  select pg_catalog.string_agg(a ->> 'artist', pg_catalog.chr(1))
                    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end) a
                   where pg_catalog.jsonb_typeof(a) = 'object'), '')), query.q) > 0))
       and (p_rsvp = 'all'
            or (p_rsvp = 'none' and s.lifecycle_status is null and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = auth.uid()))
            or (p_rsvp in ('going', 'maybe', 'not_going') and exists (
                  select 1 from public.rsvps r where r.show_id = s.id and r.user_id = auth.uid() and r.status = p_rsvp)
                and (p_rsvp <> 'going' or s.lifecycle_status is null)))
  )
  select m.id, pg_catalog.count(*) over () as total
    from matched m
   order by case when p_sort = 'soonest' then m.date_time end asc, case when p_sort <> 'soonest' then m.date_time end desc, m.id asc
   offset greatest(p_offset, 0) limit greatest(p_limit, 0)
$function$;


-- Answers and guests: a cancelled show keeps what members said; one that waits for a new date is still ahead, whatever its old date.

create or replace function public.set_my_rsvp(p_show_id uuid, p_status text)
 RETURNS public.rsvps
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_row public.rsvps;
  v_start timestamptz;
  v_lifecycle text;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- The table check lets a NULL status through, so the allowed values are enforced here.
  if p_status is null or p_status not in ('going', 'maybe', 'not_going') then
    raise exception 'Invalid RSVP status' using errcode = '22023';
  end if;

  -- Row-level security does not apply in here. A caller who is not a member gets the same answer as for a show that
  -- does not exist, which is what reading the show under their own policy gave.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  select s.date_time, s.lifecycle_status into v_start, v_lifecycle from public.shows s where s.id = p_show_id;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if v_lifecycle = 'cancelled' then
    raise exception 'This show was cancelled' using errcode = '55000';
  end if;
  -- Past shows accept only historical attendance. Both sides are absolute instants (timestamptz).
  if v_start < now() and v_lifecycle is null and p_status <> 'going' then
    raise exception 'Cannot RSVP to past shows' using errcode = '55000';
  end if;

  insert into public.rsvps as r (show_id, user_id, status, updated_at)
  values (p_show_id, v_user, p_status, now())
  on conflict (show_id, user_id) do update
    set status = excluded.status, updated_at = excluded.updated_at
  returning r.* into v_row;

  if p_status = 'not_going' then
    delete from public.show_ticket_status where show_id = p_show_id and user_id = v_user;
    -- Reopen the question; the private provider override and access method stay exactly as they are.
    update public.show_ticket_private
      set question_state = 'reopened', updated_at = now()
      where show_id = p_show_id and user_id = v_user and question_state <> 'reopened';
  end if;

  return v_row;
end;
$function$;

create or replace function public.set_my_guests(p_show_id uuid, p_guests integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_start timestamptz;
  v_lifecycle text;
  v_status text;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- Row-level security does not apply in here: a caller who is not a member gets the answer for a show that does not exist.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if p_guests is null or p_guests < 0 or p_guests > 5 then
    raise exception 'Choose between 0 and 5 guests' using errcode = '22023';
  end if;
  select s.date_time, s.lifecycle_status into v_start, v_lifecycle from public.shows s where s.id = p_show_id and s.recycled_at is null;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if v_lifecycle = 'cancelled' then
    raise exception 'This show was cancelled' using errcode = '55000';
  end if;
  if v_start < now() - interval '24 hours' and v_lifecycle is null then
    raise exception 'Guest counts can no longer be changed for this show' using errcode = '55000';
  end if;
  -- Locks the RSVP row, so a concurrent change of status waits for this write (and its trigger clears the row afterwards).
  select r.status into v_status from public.rsvps r where r.show_id = p_show_id and r.user_id = v_user for update;
  if p_guests = 0 then
    delete from public.rsvp_guests g where g.show_id = p_show_id and g.user_id = v_user;
    return 0;
  end if;
  if v_status is distinct from 'going' then
    raise exception 'Say that you are going before adding guests' using errcode = '55000';
  end if;
  insert into public.rsvp_guests as g (show_id, user_id, guests, updated_at)
  values (p_show_id, v_user, p_guests, now())
  on conflict (show_id, user_id) do update set guests = excluded.guests, updated_at = excluded.updated_at;
  return p_guests;
end;
$function$;


-- Favorites (MIG-149, MIG-150): nobody went to a show that does not take place, so a Set of the Night and a choice of the Hall of Fame are hidden while
-- it is postponed or cancelled. Nothing is deleted: the choice is its member's, with the reason, and holds again when the show takes place after all.

create or replace function private.set_of_the_night_state(p_user uuid, p_show_id uuid, p_entry_ids uuid[])
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    when not exists (select 1 from public.shows s where s.id = p_show_id and s.recycled_at is null and s.lifecycle_status is null and s.date_time < now())
      or not exists (select 1 from public.rsvps r where r.show_id = p_show_id and r.user_id = p_user and r.status = 'going') then 'not_attended'
    when not exists (select 1 from private.show_performances(p_show_id) p where p.entry_ids = p_entry_ids) then 'lineup_changed'
    when exists (select 1 from public.show_attendance_selections a where a.user_id = p_user and a.show_id = p_show_id)
     and not exists (select 1 from public.show_attendance_entries e
                      where e.user_id = p_user and e.show_id = p_show_id and e.entry_id = any (p_entry_ids)) then 'not_seen'
    else 'current'
  end
$function$;

create or replace function private.hall_of_fame_kept(p_user uuid, p_value jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with attended as (
    select s.id, s.series_id
      from public.shows s
      join public.rsvps r on r.show_id = s.id and r.user_id = p_user and r.status = 'going'
     where s.date_time < now() and s.recycled_at is null and s.lifecycle_status is null
  )
  select jsonb_build_object(
    'concerts', (select coalesce(jsonb_agg(jsonb_build_object('show', a.id) order by c.n), '[]'::jsonb)
                   from jsonb_array_elements(p_value -> 'concerts') with ordinality c(e, n)
                   join attended a on a.id::text = c.e ->> 'show'),
    'sets', (select coalesce(jsonb_agg(jsonb_build_object('show', c.e -> 'show', 'entries', to_jsonb(p.entry_ids), 'label', p.label) order by c.n), '[]'::jsonb)
               from jsonb_array_elements(p_value -> 'sets') with ordinality c(e, n)
               cross join lateral private.show_performances((c.e ->> 'show')::uuid) p
              where to_jsonb(p.entry_ids) = c.e -> 'entries'
                and private.set_of_the_night_state(p_user, (c.e ->> 'show')::uuid, p.entry_ids) = 'current'),
    'festivals', (select coalesce(jsonb_agg(jsonb_build_object('series', g.id, 'show', a.id) order by c.n), '[]'::jsonb)
                    from jsonb_array_elements(p_value -> 'festivals') with ordinality c(e, n)
                    join attended a on a.id::text = c.e ->> 'show'
                    join public.show_series g on g.id = a.series_id and g.id::text = c.e ->> 'series' and g.type = 'festival'),
    -- A taste, not a memory: it holds while what it names is there.
    'artists', (select coalesce(jsonb_agg(c.e order by c.n), '[]'::jsonb)
                  from jsonb_array_elements(p_value -> 'artists') with ordinality c(e, n)
                 where exists (select 1 from public.artists a where a.id = (c.e ->> 'artist')::uuid)
                    or exists (select 1 from public.music_references r where r.id = (c.e ->> 'music')::uuid and r.kind = 'artist')),
    'songs', (select coalesce(jsonb_agg(c.e order by c.n), '[]'::jsonb)
                from jsonb_array_elements(p_value -> 'songs') with ordinality c(e, n)
               where exists (select 1 from public.music_references r where r.id = (c.e ->> 'music')::uuid and r.kind = 'track')),
    'albums', (select coalesce(jsonb_agg(c.e order by c.n), '[]'::jsonb)
                 from jsonb_array_elements(p_value -> 'albums') with ordinality c(e, n)
                where exists (select 1 from public.releases l where l.id = (c.e ->> 'release')::uuid)
                   or exists (select 1 from public.music_references r where r.id = (c.e ->> 'music')::uuid and r.kind = 'album')))
$$;


-- Notifications: no reminder, alert or review for a show that does not take place. notification_show_audience stays as it is: these are the
-- members who are told that a show was cancelled.

create or replace function public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, title text, date_time timestamp with time zone, venue text, city text, user_id uuid, rsvp_updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, s.title, s.date_time, s.venue, s.city, r.user_id, r.updated_at
    from public.shows s
    join public.rsvps r on r.show_id = s.id
    join public.profiles p on p.id = r.user_id
   where s.recycled_at is null and s.lifecycle_status is null and s.date_time > p_from and s.date_time <= p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$function$;

create or replace function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, r.user_id
    from public.shows s
    join public.rsvps r on r.show_id = s.id
   where s.recycled_at is null and s.lifecycle_status is null and s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
     and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$function$;

create or replace function public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, title text, date_time timestamp with time zone, venue text, city text, series_id uuid, schedule jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, s.title, s.date_time, s.venue, s.city, s.series_id,
         coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at)
                     from public.show_schedule_items i where i.show_id = s.id), '[]'::jsonb)
    from public.shows s
   where s.recycled_at is null and s.lifecycle_status is null and s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and exists (select 1 from public.rsvps r
                  where r.show_id = s.id and r.status = 'going' and r.user_id is not null and private.account_is_active(r.user_id)
                    and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id))
   order by s.date_time, s.id
   limit 2000;
$function$;

create or replace function public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, title text, date_time timestamp with time zone, venue text, city text, series_id uuid, schedule jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, s.title, s.date_time, s.venue, s.city, s.series_id,
         coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at)
                     from public.show_schedule_items i where i.show_id = s.id), '[]'::jsonb)
    from public.shows s
   where s.recycled_at is null and s.lifecycle_status is null and s.series_id = any (coalesce(p_series, '{}'::uuid[])) and cardinality(coalesce(p_series, '{}'::uuid[])) <= 50
     and s.date_time >= p_from - interval '10 days' and s.date_time < p_to + interval '30 days' and p_to - p_from <= interval '14 days'
   order by s.date_time, s.id
   limit 2000;
$function$;

create or replace function public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(user_id uuid, item_id uuid, show_id uuid, label text, stage text, starts_at timestamp with time zone, prev_stage text, prev_label text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with picks as (
    select p.user_id, i.id as item_id, i.show_id, i.label, i.stage, i.starts_at,
           lag(i.stage) over w as prev_stage, lag(i.label) over w as prev_label, lag(i.starts_at) over w as prev_start
      from public.companion_set_picks p
      join public.show_schedule_items i on i.id = p.item_id and i.kind = 'set'
      join public.shows s on s.id = i.show_id and s.recycled_at is null and s.lifecycle_status is null
     where p_to - p_from <= interval '48 hours'
       and i.starts_at >= p_from - interval '12 hours' and i.starts_at < p_to
    window w as (partition by p.user_id order by i.starts_at, i.id)
  )
  select k.user_id, k.item_id, k.show_id, k.label, k.stage, k.starts_at, k.prev_stage, k.prev_label
    from picks k
   where k.starts_at >= p_from
     and k.stage is not null and k.prev_stage is not null and k.prev_stage <> k.stage
     and k.prev_start > k.starts_at - interval '12 hours'
     and private.account_is_active(k.user_id)
   order by k.starts_at, k.user_id
   limit 5000;
$function$;

create or replace function public.notification_bucket_list_candidates(p_now timestamp with time zone)
returns table (user_id uuid, artist_id uuid, artist_name text, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct b.user_id, b.artist_id, a.artist_name, s.id, s.title, s.venue, s.city, s.date_time
    from public.artist_bucket_list b
    join public.artists a on a.id = b.artist_id
    join public.show_lineup l on l.artist_id = b.artist_id
    join public.shows s on s.id = l.show_id and s.recycled_at is null and s.lifecycle_status is null
                       and s.date_time > p_now and s.date_time < p_now + interval '1 year'
   where b.alerts
     and private.account_is_active(b.user_id)
     and not exists (select 1 from public.member_preferences m where m.user_id = b.user_id and m.feature_visibility -> 'bucket_list' = 'false'::jsonb)
     and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = b.user_id and r.status in ('going', 'maybe'))
     and not exists (select 1 from private.bucket_list_alerts x where x.user_id = b.user_id and x.artist_id = b.artist_id and x.show_id = s.id)
   order by s.date_time, b.user_id
   limit 5000;
$$;

create or replace function public.notification_new_shows(p_now timestamp with time zone)
returns table (batch timestamp with time zone, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone, user_ids uuid[])
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_now is null then
    raise exception 'A time is required' using errcode = '22023';
  end if;

  with waiting as materialized (
    select s.id, s.created_at
      from public.shows s
     where s.recycled_at is null and s.lifecycle_status is null and s.date_time > p_now and s.created_at > p_now - interval '1 day'
       and not exists (select 1 from private.new_show_notices n where n.show_id = s.id)
  ), state as materialized (
    select min(w.created_at) as oldest, max(w.created_at) as newest,
           coalesce(min(w.created_at) <= (select max(n.announced_at) from private.new_show_notices n) + interval '30 minutes', false) as following
      from waiting w
  )
  insert into private.new_show_notices (show_id, announced_at)
  select w.id, p_now
    from waiting w cross join state t
   where case when t.following
              then w.created_at <= p_now - interval '15 minutes'
                   and (t.newest <= p_now - interval '15 minutes' or t.oldest <= p_now - interval '2 hours')
              else w.created_at <= p_now - interval '2 minutes' end
  on conflict do nothing;

  return query
    select n.announced_at, s.id, s.title, s.venue, s.city, s.date_time,
           array(
             select p.id from public.profiles p
              where private.account_is_active(p.id)
                and not exists (select 1 from private.show_creators c where c.show_id = s.id and c.created_by = p.id)
                and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = p.id)
                and not exists (select 1 from private.bucket_list_alerts b where b.show_id = s.id and b.user_id = p.id)
              order by p.id)
      from private.new_show_notices n
      join public.shows s on s.id = n.show_id and s.recycled_at is null and s.lifecycle_status is null and s.date_time > p_now
     where n.announced_at > p_now - interval '15 minutes'
     order by n.announced_at, s.date_time, s.id;
end;
$$;


-- The day-of post in Discord. The answers and arguments the running bot knows stay as they are.

create or replace function private.make_show_announcement_job(p_show_id uuid, p_event_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_guild text;
  v_channel text;
  v_date date := private.show_announcement_date(p_event_at);
  v_for timestamptz := private.show_announcement_time(v_date);
begin
  select t.guild_id, t.channel_id into v_guild, v_channel from private.discord_destination('shows') t;
  if v_guild is null or v_for <= now() or exists (select 1 from public.shows s where s.id = p_show_id and s.lifecycle_status is not null) then
    return;
  end if;
  insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id)
    values (p_show_id, v_date, v_for, p_show_id::text || '@' || v_date::text, v_guild, v_channel)
    on conflict (idempotency_key) where status in ('pending', 'claiming', 'sent', 'uncertain') do nothing;
end;
$function$;

create or replace function public.claim_show_announcement_jobs(p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, show_id uuid, event_date date, scheduled_for timestamp with time zone, guild_id text, channel_id text, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  perform private.record_discord_claim('shows');
  update public.show_announcement_jobs j set status = 'cancelled', last_error = 'stale'
    where j.id in (
      select x.id from public.show_announcement_jobs x
        left join public.shows s on s.id = x.show_id
        where x.status = 'pending' and x.scheduled_for <= now()
          and (now() > x.scheduled_for + interval '12 hours' or s.id is null or s.recycled_at is not null or s.lifecycle_status is not null or s.date_time <= now()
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
$function$;

create or replace function public.show_announcement_payload(p_job_id uuid)
 RETURNS TABLE(job_id uuid, show_id uuid, starts_at timestamp with time zone, show_date text, show_time text, title text, venue text, city text, poster_url text, show_path text, lineup_names text[], going_count integer, shared_names text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
    select j.id, s.id, s.date_time,
           to_char(s.date_time at time zone 'America/New_York', 'YYYY-MM-DD'),
           to_char(s.date_time at time zone 'America/New_York', 'HH24:MI'),
           private.discord_text(s.title), private.discord_text(s.venue), coalesce(private.discord_text(s.city), ''),
           s.poster_url, '/shows/' || s.slug,
           private.show_lineup_names(s.show_artists),
           coalesce(a.going_count, 0)::integer, coalesce(a.shared_names, '{}'::text[])
      from public.show_announcement_jobs j
      join public.shows s on s.id = j.show_id and s.recycled_at is null and s.lifecycle_status is null and private.show_announcement_date(s.date_time) = j.event_date
      left join public.show_attendance_public_summary a on a.show_id = s.id
     where j.id = p_job_id and j.status = 'claiming';
end;
$function$;


-- Reads that show such a show, marked: the subscribed calendar, search and Show Management.

create or replace function public.calendar_feed_events(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select c.user_id into v_user
    from private.calendar_feed_credentials c
    join public.profiles p on p.id = c.user_id
   where c.token_hash = p_token_hash
     and private.account_is_active(c.user_id);
  if v_user is null then
    return null;
  end if;
  update private.calendar_feed_credentials c
     set last_fetched_at = now()
   where c.user_id = v_user
     and (c.last_fetched_at is null or c.last_fetched_at < now() - interval '30 minutes');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'title', s.title, 'venue', s.venue, 'city', s.city,
             'date_time', s.date_time, 'time_local', s.time_local, 'time_zone', v.time_zone,
             'region', v.region, 'country', v.country,
             'lifecycle_status', s.lifecycle_status,
             'schedule', coalesce((
               select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at, i.id)
                 from public.show_schedule_items i
                where i.show_id = s.id
             ), '[]'::jsonb)
           ) order by s.date_time, s.id)
      from public.rsvps r
      join public.shows s on s.id = r.show_id and s.recycled_at is null
      left join public.venues v on v.id = s.venue_id
     where r.user_id = v_user
       and r.status = 'going'
       and s.date_time >= ((now() at time zone 'UTC' - interval '12 months') at time zone 'UTC')
  ), '[]'::jsonb);
end;
$function$;

create or replace function public.global_search(p_query text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with query as (
    -- Each word also as a LIKE pattern, its own %, _ and \ escaped: rows are filtered on these, then ranked.
    select q, array(select '%' || regexp_replace(w, '([\\%_])', '\\\1', 'g') || '%'
                    from unnest(string_to_array(q, ' ')) w) as patterns
    from (select btrim(regexp_replace(private.search_key(left(p_query, 60)), '\s+', ' ', 'g')) as q) input
    where char_length(q) >= 2
  ),
  billed as (
    select l.show_id, string_agg(l.billed_name, ' ' order by l.slot) as names
    from public.show_lineup l group by l.show_id
  ),
  -- Shows: title and billed artists rank above a venue or city match; then upcoming (soonest first), then past
  -- (most recent first).
  shows as (
    select m.id, m.slug, m.title, m.venue, m.city, m.date_time, m.lifecycle_status, m.poster_url, m.rank,
           row_number() over (order by m.rank, m.date_time < now(),
             case when m.date_time >= now() then m.date_time end, m.date_time desc, m.id) as position
    from (
      select s.id, s.slug, s.title, s.venue, s.city, s.date_time, s.lifecycle_status, s.poster_url,
             coalesce(private.search_rank(s.title, b.names, query.q),
                      private.search_rank(s.title, concat_ws(' ', b.names, s.venue, s.city), query.q) + 1) as rank
      from query cross join public.shows s left join billed b on b.show_id = s.id
      where private.search_key(concat_ws(' ', s.title, b.names, s.venue, s.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  artists as (
    select m.id, m.slug, m.name, m.disambiguation, m.on_spotify, m.image_url, m.rank, m.show_count, m.cancelled_count, m.postponed_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select a.id, a.slug, a.artist_name as name, a.disambiguation, a.spotify_id is not null as on_spotify, a.image_url,
             private.search_rank(a.artist_name, a.disambiguation, query.q) as rank,
             n.show_count, n.cancelled_count, n.postponed_count
      from query cross join public.artists a cross join lateral (
        select count(distinct s.id) filter (where s.lifecycle_status is null) as show_count, count(distinct s.id) filter (where s.lifecycle_status = 'cancelled') as cancelled_count,
               count(distinct s.id) filter (where s.lifecycle_status = 'postponed') as postponed_count
          from public.show_lineup l join public.shows s on s.id = l.show_id where l.artist_id = a.id) n
      where private.search_key(concat_ws(' ', a.artist_name, a.disambiguation)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  venues as (
    select m.id, m.slug, m.name, m.city, m.image_url, m.rank, m.show_count, m.cancelled_count, m.postponed_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select v.id, v.slug, v.name, v.city, v.image_url, private.search_rank(v.name, v.city, query.q) as rank,
             n.show_count, n.cancelled_count, n.postponed_count
      from query cross join public.venues v cross join lateral (
        select count(*) filter (where s.lifecycle_status is null) as show_count, count(*) filter (where s.lifecycle_status = 'cancelled') as cancelled_count,
               count(*) filter (where s.lifecycle_status = 'postponed') as postponed_count
          from public.shows s where s.venue_id = v.id) n
      where private.search_key(concat_ws(' ', v.name, v.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  series as (
    select m.id, m.slug, m.name, m.image_url, m.rank, m.show_count, m.cancelled_count, m.postponed_count,
           row_number() over (order by m.rank, m.latest desc nulls last, lower(m.name), m.id) as position
    from (
      select g.id, g.slug, g.name, g.artwork_url as image_url, private.search_rank(g.name, null, query.q) as rank,
             n.show_count, n.cancelled_count, n.postponed_count, n.latest
      from query cross join public.show_series g cross join lateral (
        select count(*) filter (where s.lifecycle_status is null) as show_count, count(*) filter (where s.lifecycle_status = 'cancelled') as cancelled_count,
               count(*) filter (where s.lifecycle_status = 'postponed') as postponed_count, max(s.date_time) as latest
          from public.shows s where s.series_id = g.id) n
      where private.search_key(g.name) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  -- Members are accounts with a username. Unclaimed imported names have no account and are never read.
  members as (
    select m.id, m.name, m.username, m.image_url, m.rank,
           row_number() over (order by m.rank, lower(m.name), m.id) as position
    from (
      select p.id, p.display_name as name, p.username, p.avatar_url as image_url,
             least(private.search_rank(p.display_name, p.username, query.q),
                   private.search_rank(p.username, p.display_name, query.q)) as rank
      from query cross join public.profiles p
      where p.username is not null and private.search_key(concat_ws(' ', p.display_name, p.username)) like all (query.patterns)
    ) m
    order by position limit 6
  )
  select jsonb_build_object(
    'shows', coalesce((select jsonb_agg(to_jsonb(r) - 'position' order by r.position) from shows r), '[]'::jsonb),
    'artists', coalesce((select jsonb_agg(to_jsonb(r) - 'position' order by r.position) from artists r), '[]'::jsonb),
    'venues', coalesce((select jsonb_agg(to_jsonb(r) - 'position' order by r.position) from venues r), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(to_jsonb(r) - 'position' order by r.position) from series r), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(to_jsonb(r) - 'position' order by r.position) from members r), '[]'::jsonb)
  )
$function$;

create or replace function public.admin_show_directory(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_when text := coalesce(p ->> 'when', 'all');
  v_year integer;
  v_venue uuid;
  v_artist uuid;
  v_group uuid;
  v_flag text := p ->> 'flag';
  v_status text := p ->> 'status';
  v_sort text := coalesce(p ->> 'sort', 'date_desc');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage shows.';
  end if;
  begin
    v_year := nullif(p ->> 'year', '')::integer;
    v_venue := nullif(p ->> 'venue_id', '')::uuid;
    v_artist := nullif(p ->> 'artist_id', '')::uuid;
    v_group := nullif(p ->> 'group_id', '')::uuid;
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end;
  if v_when not in ('all', 'upcoming', 'past') or v_sort not in ('date_desc', 'date_asc', 'title', 'venue', 'added')
     or (v_status is not null and v_status not in ('postponed', 'cancelled', 'rescheduled'))
     or (v_flag is not null and v_flag not in ('no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time', 'mirror', 'placeholder', 'no_rsvp', 'no_rsvp_year', 'clock', 'venue_known', 'venue_differs')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with base as (
      select s.id, s.slug, s.title, s.date_time, s.time_local, s.venue, s.city, s.venue_id, s.poster_url, s.series_id,
             s.created_at, s.lifecycle_status, s.rescheduled_from,
             (select count(*) from public.show_lineup l where l.show_id = s.id)::integer as lineup_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.billing = 'Headliner')::integer as headliner_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.artist_id is null)::integer as unlinked_count,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror_count
        from public.shows s
       where (v_when = 'all' or (v_when = 'upcoming' and s.date_time >= v_now) or (v_when = 'past' and s.date_time < v_now))
         and (v_status is null or s.lifecycle_status = v_status or (v_status = 'rescheduled' and s.lifecycle_status is null and s.rescheduled_from is not null))
         and (v_year is null or extract(year from s.date_time at time zone 'America/New_York')::integer = v_year)
         and (v_venue is null or s.venue_id = v_venue)
         and (v_group is null or s.series_id = v_group)
         and (v_artist is null or exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = v_artist))
         and (v_like is null
              or lower(s.title) like v_like or lower(s.venue) like v_like or lower(s.city) like v_like
              or exists (select 1 from public.venues v where v.id = s.venue_id and lower(v.name) like v_like)
              or exists (select 1 from public.venue_aliases al where al.venue_id = s.venue_id and lower(al.alias) like v_like)
              or exists (select 1 from public.show_series g where g.id = s.series_id and lower(g.name) like v_like)
              or exists (select 1 from public.show_lineup l left join public.artists a on a.id = l.artist_id
                          where l.show_id = s.id and (lower(l.billed_name) like v_like or lower(a.artist_name) like v_like)))
    ), filtered as (
      select * from base b
       where v_flag is null
          or (v_flag = 'no_poster' and b.poster_url is null)
          or (v_flag = 'no_lineup' and b.lineup_count = 0)
          or (v_flag = 'no_headliner' and b.lineup_count > 0 and b.headliner_count = 0)
          or (v_flag = 'unlinked' and b.unlinked_count > 0)
          or (v_flag = 'no_venue' and b.venue_id is null and not private.is_placeholder_venue(b.venue))
          or (v_flag = 'venue_known' and b.id in (select private.linkable_shows()))
          or (v_flag = 'venue_differs' and b.venue_id is not null and private.venue_text_differs(b.venue_id, b.venue, b.city))
          or (v_flag = 'clock' and private.show_clock_differs(b.date_time, b.time_local, (select v.time_zone from public.venues v where v.id = b.venue_id)))
          or (v_flag = 'time' and b.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$')
          or (v_flag = 'mirror' and b.lineup_count <> b.mirror_count)
          or (v_flag = 'placeholder' and b.venue_id is null and private.is_placeholder_venue(b.venue))
          or (v_flag in ('no_rsvp', 'no_rsvp_year')
              and (v_flag = 'no_rsvp' or b.date_time < v_now - interval '1 year')
              and not exists (select 1 from public.rsvps r where r.show_id = b.id and r.status is not null))
    ), page as (
      select o.* from (
        select f.*, row_number() over (order by
                 case when v_sort = 'date_asc' then f.date_time end asc,
                 case when v_sort = 'date_desc' then f.date_time end desc,
                 case when v_sort = 'title' then lower(f.title) end asc,
                 case when v_sort = 'venue' then lower(f.venue) end asc,
                 case when v_sort = 'added' then f.created_at end desc nulls last,
                 f.date_time desc, f.id) as ord
          from filtered f) o
       where o.ord > v_offset and o.ord <= v_offset + v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from filtered),
      'offset', v_offset, 'limit', v_limit,
      'shows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'title', pg.title, 'date_time', pg.date_time, 'time_local', pg.time_local,
          'venue', pg.venue, 'city', pg.city, 'venue_id', pg.venue_id, 'poster_url', pg.poster_url, 'created_at', pg.created_at,
          'upcoming', pg.date_time >= v_now, 'lifecycle_status', pg.lifecycle_status, 'rescheduled_from', pg.rescheduled_from,
          'venue_identity', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = pg.venue_id),
          'group', (select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) from public.show_series g where g.id = pg.series_id),
          'lineup', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(a.artist_name, l.billed_name), 'billing', l.billing,
                                                                  'artist_id', l.artist_id, 'artist_slug', a.slug) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 12) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'lineup_count', pg.lineup_count, 'headliner_count', pg.headliner_count, 'unlinked_count', pg.unlinked_count,
          'time_irregular', pg.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$',
          'clock_differs', private.show_clock_differs(pg.date_time, pg.time_local, (select v.time_zone from public.venues v where v.id = pg.venue_id)))
        order by pg.ord) from page pg), '[]'::jsonb),
      'years', coalesce((select jsonb_agg(y.year order by y.year desc) from (
          select distinct extract(year from s.date_time at time zone 'America/New_York')::integer as year from public.shows s) y), '[]'::jsonb)
    )
  );
end;
$function$;

create or replace function private.audit_rules()
 RETURNS TABLE(table_name text, column_name text, rule text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'), ('shows', 'slug', 'excluded'),
    ('shows', 'recycled_at', 'excluded'), ('shows', 'recycled_by', 'excluded'), ('shows', 'recycle_note', 'excluded'),
    ('shows', 'lifecycle_status', 'value'), ('shows', 'lifecycle_changed_at', 'excluded'), ('shows', 'rescheduled_from', 'excluded'),
    ('show_series', 'id', 'excluded'), ('show_series', 'name', 'value'), ('show_series', 'type', 'value'),
    ('show_series', 'description', 'value'), ('show_series', 'artwork_url', 'image'), ('show_series', 'created_at', 'excluded'),
    ('show_series', 'slug', 'excluded'),
    ('artists', 'id', 'excluded'), ('artists', 'artist_name', 'value'), ('artists', 'disambiguation', 'value'),
    ('artists', 'spotify_id', 'value'), ('artists', 'spotify_url', 'link'), ('artists', 'image_url', 'image'),
    ('artists', 'is_active', 'value'), ('artists', 'genres', 'excluded'), ('artists', 'popularity', 'excluded'),
    ('artists', 'followers_count', 'excluded'), ('artists', 'last_checked', 'excluded'), ('artists', 'created_by', 'excluded'),
    ('artists', 'created_at', 'excluded'), ('artists', 'slug', 'excluded'),
    ('artists', 'apple_music_artist_id', 'value'), ('artists', 'apple_music_url', 'link'),
    ('artists', 'soundcloud_url', 'link'),
    ('artists', 'apple_music_absent', 'value'), ('artists', 'soundcloud_absent', 'value'), ('artists', 'spotify_absent', 'value'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('venues', 'time_zone', 'value'), ('venues', 'region', 'value'), ('venues', 'country', 'value'),
    ('venues', 'stamp_design', 'value'),
    ('venues', 'latitude', 'value'), ('venues', 'longitude', 'value'), ('venues', 'coordinates_source', 'value'), ('venues', 'coordinates_point', 'value'), ('venues', 'coordinates_checked_on', 'excluded'),
    ('venues', 'website_url', 'link'), ('venues', 'directions_url', 'link'), ('venues', 'stations', 'value'), ('venues', 'parking_places', 'value'), ('venues', 'places_source', 'value'),
    ('venues', 'transit_note', 'presence'), ('venues', 'parking_note', 'presence'), ('venues', 'entry_note', 'presence'), ('venues', 'access_note', 'presence'),
    ('venues', 'guide_checked_on', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded'),
    ('show_lineup', 'set_tag', 'excluded'), ('show_lineup', 'b2b_group', 'excluded'),
    ('secret_badge_definitions', 'id', 'excluded'), ('secret_badge_definitions', 'key', 'excluded'),
    ('secret_badge_definitions', 'spotify_id', 'value'), ('secret_badge_definitions', 'name', 'value'),
    ('secret_badge_definitions', 'description', 'presence'), ('secret_badge_definitions', 'image_url', 'image'),
    ('secret_badge_definitions', 'created_at', 'excluded'), ('secret_badge_definitions', 'scope', 'value'),
    ('secret_badge_definitions', 'archived_at', 'value'), ('secret_badge_definitions', 'first_awarded_at', 'excluded'),
    ('secret_badge_definitions', 'revoked_at', 'value'), ('secret_badge_definitions', 'revoked_reason', 'value')
$function$;


-- The post-show review and the check-in at the show: only for a show that takes place.
alter policy attendance_reviews_insert_own on public.attendance_reviews
  with check (user_id = (select auth.uid()) and (select private.is_member())
    and exists (select 1 from public.shows s where s.id = attendance_reviews.show_id and s.date_time < now() and s.lifecycle_status is null)
    and exists (select 1 from public.rsvps r where r.show_id = attendance_reviews.show_id and r.user_id = attendance_reviews.user_id and r.status = 'going'));
alter policy attendance_reviews_update_own on public.attendance_reviews
  with check (user_id = (select auth.uid()) and (select private.is_member())
    and exists (select 1 from public.shows s where s.id = attendance_reviews.show_id and s.date_time < now() and s.lifecycle_status is null)
    and exists (select 1 from public.rsvps r where r.show_id = attendance_reviews.show_id and r.user_id = attendance_reviews.user_id and r.status = 'going'));
alter policy companion_arrivals_insert_own on public.companion_arrivals
  with check (user_id = (select auth.uid()) and (select private.is_member())
    and exists (select 1 from public.shows s where s.id = companion_arrivals.show_id and s.lifecycle_status is null
                 and now() >= s.date_time - interval '24 hours' and now() <= s.date_time + interval '72 hours'));

-- The outbox event of a changed show also carries the status before the change and since when it held, and is written for a change of status. A show that was
-- postponed or cancelled is announced again when it gets a date, whatever its old date was.
create or replace function private.record_show_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.notification_events (kind, subject_id, actor_id, payload, process_after)
  values ('show.changed', new.id, (select auth.uid()),
          jsonb_build_object('date_time', old.date_time, 'venue', old.venue, 'city', old.city, 'lifecycle_status', old.lifecycle_status,
            'lifecycle_changed_at', old.lifecycle_changed_at),
          now() + interval '10 minutes');
  return new;
end;
$$;
drop trigger shows_record_change on public.shows;
create trigger shows_record_change after update of date_time, venue, city, lifecycle_status on public.shows for each row
  when ((old.date_time > now() or old.lifecycle_status is not null)
    and (old.date_time is distinct from new.date_time or old.venue is distinct from new.venue or old.city is distinct from new.city
         or old.lifecycle_status is distinct from new.lifecycle_status))
  execute function private.record_show_change();

-- What was planned for a show follows its status, as sync_show_recycling does for a recycled one.
create function private.sync_show_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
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
    perform private.make_show_announcement_job(new.id, new.date_time);
    -- What was withdrawn before anybody saw it can be created again under the same deduplication key.
    delete from public.notifications
      where topic = 'show:' || new.id::text and cancelled_at is not null and visible_at > cancelled_at and read_at is null and dismissed_at is null;
  end if;
  return null;
end;
$$;
comment on function private.sync_show_lifecycle() is
  'Trigger: withdraws the day-of post, reminders and (for a cancelled show) coming presales when a show is postponed or cancelled, and plans the day-of post again when it takes place after all (FT-0293).';
revoke all on function private.sync_show_lifecycle() from public, anon, authenticated, service_role;
create trigger shows_sync_lifecycle after update of lifecycle_status on public.shows for each row
  when (old.lifecycle_status is distinct from new.lifecycle_status) execute function private.sync_show_lifecycle();

create function public.set_show_lifecycle(p_show_id uuid, p_action text, p_expected jsonb, p_start timestamp with time zone default null,
  p_time_local text default null, p_holds jsonb default '[]'::jsonb, p_badge_epoch text default null)
returns public.shows
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_show public.shows;
  v_status text;
  v_start timestamptz;
  v_from timestamptz;
  v_zone text;
  v_moved boolean := false;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can postpone, cancel or reschedule a show.';
  end if;
  if p_action is null or p_action not in ('postpone', 'cancel', 'reschedule', 'restore') then
    raise exception using errcode = '22023', message = 'Choose what happens to the show.';
  end if;
  if (p_action = 'reschedule') <> (p_start is not null) or (p_action = 'reschedule') <> (p_time_local is not null)
     or p_time_local !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception using errcode = '22023', message = 'A new date needs its day and its start time.';
  end if;

  -- The state badges are worked out from is locked before the show, in the order every other writer uses.
  if p_badge_epoch is not null then
    perform private.check_import_epoch(p_badge_epoch);
  else
    perform private.lock_checked_show_write();
  end if;
  select * into v_show from public.shows s where s.id = p_show_id and s.recycled_at is null for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;
  if p_expected is null or jsonb_typeof(p_expected) <> 'object' or not p_expected ? 'lifecycle_status' or not p_expected ? 'date_time'
     or (p_expected ->> 'lifecycle_status') is distinct from v_show.lifecycle_status
     or (p_expected ->> 'date_time')::timestamptz is distinct from v_show.date_time then
    raise exception using errcode = 'PT409', message = 'The show changed since you opened it. Reload it and try again.', detail = 'show_details_changed';
  end if;

  v_status := case p_action when 'postpone' then 'postponed' when 'cancel' then 'cancelled' end;
  v_start := coalesce(p_start, v_show.date_time);
  if v_status is not distinct from v_show.lifecycle_status and v_start = v_show.date_time then
    raise exception using errcode = '55000', message = case p_action when 'postpone' then 'This show is already postponed.'
      when 'cancel' then 'This show is already cancelled.' when 'reschedule' then 'This show is already on that date.'
      else 'This show already takes place as planned.' end;
  end if;

  -- What members already count changes only after its effect was shown (MIG-139).
  if p_badge_epoch is null and ((v_show.lifecycle_status is null and v_show.date_time < now()) or (v_status is null and v_start < now())) then
    raise exception using errcode = 'PT409', message = 'This changes what members already count. Check the effect first. Nothing was saved.', detail = 'import_effect_changed';
  end if;

  if v_start <> v_show.date_time then
    select private.show_zone(v.time_zone) into v_zone from public.venues v where v.id = v_show.venue_id;
    v_zone := coalesce(v_zone, private.show_zone(null));
    v_from := coalesce(v_show.rescheduled_from, v_show.date_time);
    v_moved := (v_show.date_time at time zone v_zone)::date <> (v_start at time zone v_zone)::date;
    if (v_from at time zone v_zone)::date = (v_start at time zone v_zone)::date then
      v_from := null;
    end if;
    -- The timetable keeps its distance from the start, so its entries and what members planned stay theirs.
    update public.show_schedule_items i
       set starts_at = i.starts_at + (v_start - v_show.date_time), ends_at = i.ends_at + (v_start - v_show.date_time)
     where i.show_id = p_show_id;
  else
    v_from := v_show.rescheduled_from;
  end if;

  update public.shows s
     -- Another start on the same day is no other day: nobody is asked again whether they can come.
     set lifecycle_status = v_status, date_time = v_start,
         lifecycle_changed_at = case when v_moved or v_status is distinct from s.lifecycle_status then now() else s.lifecycle_changed_at end,
         time_local = coalesce(p_time_local, s.time_local), rescheduled_from = v_from
   where s.id = p_show_id
  returning * into v_show;

  if p_holds is distinct from '[]'::jsonb then
    if p_badge_epoch is null then
      raise exception using errcode = '22023', message = 'Held badges need the effect they belong to.';
    end if;
    perform private.keep_import_holds('shows', array[p_show_id], p_holds, case p_action when 'postpone' then 'Marked as postponed'
      when 'cancel' then 'Marked as cancelled' when 'reschedule' then 'Moved to another date' else 'Marked as taking place' end);
  end if;
  return v_show;
end;
$$;
comment on function public.set_show_lifecycle(uuid, text, jsonb, timestamp with time zone, text, jsonb, text) is
  'Administrators: postpones, cancels, reschedules or restores a show without deleting anything. p_expected is the status and start the administrator saw. A change of a show in the past needs p_badge_epoch, the state its effect on members was worked out from (FT-0293).';
revoke all on function public.set_show_lifecycle(uuid, text, jsonb, timestamp with time zone, text, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.set_show_lifecycle(uuid, text, jsonb, timestamp with time zone, text, jsonb, text) to authenticated;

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
