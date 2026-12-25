-- Show Tracker V2 · V2.1 Task 7 · FT-0304 and FT-0310 · The show recycling bin
--
-- Before: an administrator's deletion of a show destroyed it at once, with every member's RSVP, expense, ticket record and
-- attendance selection (DEC-014). Nothing could be undone.
-- After: every show removal goes to a recycling bin. A recycled show keeps its row and every associated record, and behaves as
-- removed everywhere a member can look. An administrator restores it, or permanently deletes it after an explicit,
-- audited confirmation (DEC-571). Bulk removal (FT-0310) is the same mechanism for up to 100 shows in one transaction.
--
-- HOW A RECYCLED SHOW IS HIDDEN (the dependency contract; read before adding a table that holds a show_id)
--   1. public.shows gains recycled_at, recycled_by and recycle_note. A show is "live" when recycled_at is null. Members cannot
--      write these columns (column grants are unchanged); only the functions below change them.
--   2. The select and update policies of public.shows now require recycled_at is null. Every query that runs under a member's
--      row-level security therefore sees no recycled show: lists, search, calendars, statistics, Recap, Home, the show page.
--   3. Every table that holds a show_id (RSVPs, lineup, expenses, ticket records, attendance, guests, companion data) gets a
--      RESTRICTIVE policy "<table>_hide_recycled_show": its rows are invisible, and cannot be written, while their show is
--      recycled. A restrictive policy is added to the existing policies, so no existing policy is rewritten.
--   4. A before-insert trigger on each of those tables (private.refuse_recycled_show_reference) refuses a new reference to a
--      recycled show from ANY writer, including the SECURITY DEFINER functions that bypass row-level security (set_my_rsvp,
--      set_show_lineup, save_attendance_selection, save_show_presale ...). The refusal is P0002 "Show not found", the same
--      answer a show that does not exist gets. Updates that do not change the reference (an account consolidation, a member
--      removal) are never blocked.
--   5. Code that bypasses row-level security (service role, SECURITY DEFINER) must filter recycled_at itself. The definer
--      functions that read shows for the administrator are redefined below; the server code that uses the service role
--      (badge evaluation) filters in the application. tests/db/features/show-recycling-database.mjs fails when a table with a
--      show_id, or a function that reads public.shows, appears that is not classified there: that is the integration check.
--   6. Notifications: recycling cancels the show's pending announcement jobs and its presales (a posted presale announcement is
--      retracted by the bot as for any cancelled presale); a new announcement job for a recycled show is never created;
--      restoring creates the announcement job again when the show can still be announced. Cancelled presales are NOT revived.
--   7. Achievements and attendance: earned awards are permanent and insert-only (DR-203): recycling revokes nothing and
--      restoring awards nothing by itself. Both bump the badge input epoch (the existing trigger), so the next evaluation counts
--      the show while it is live and does not while it is recycled. RSVPs and attendance selections are kept exactly as they were.
--      Known consequence: the evaluation counts live shows only, so while a show is in the bin the date an already held award is
--      shown as achieved can move or be withdrawn from the display (the award row itself is never touched); restoring the show
--      restores it, and permanently deleting the show leaves what the evaluation then says, exactly as the earlier hard delete did.
--   8. Direct deletes from the API roles are refused (private.guard_show_removal): a show leaves only through
--      recycle_shows, and leaves for good only through purge_recycled_shows.
--
-- WHAT STAYS CONNECTED to a recycled show (its row is still there): its venue, group and lineup artists cannot be deleted
-- (foreign keys, as before); a venue merge and an artist merge move the references of recycled shows too, so a restored show
-- is never left pointing at a merged-away record.
--
-- Why SECURITY DEFINER: the functions read and write rows that row-level security hides on purpose (the recycled shows) and
-- the private audit tables. Each checks private.is_admin() first, has a fixed empty search_path and is executable by
-- authenticated only. The private helpers have no grant.
--
-- Roll forward only. Nothing here copies, moves or removes existing data: existing shows are all live.

begin;

-- ====================================================================================================================
-- 1. Columns
-- ====================================================================================================================
alter table public.shows
  add column recycled_at timestamp with time zone,
  add column recycled_by uuid references auth.users (id) on delete set null,
  add column recycle_note text,
  add constraint shows_recycle_consistent check (recycled_at is not null or (recycled_by is null and recycle_note is null)),
  add constraint shows_recycle_note_length check (recycle_note is null or char_length(recycle_note) <= 500);
comment on column public.shows.recycled_at is
  'When the show was moved to the recycling bin (FT-0304); NULL for a live show. Every member-facing read excludes recycled shows (row-level security); only recycle_shows, restore_recycled_shows and purge_recycled_shows change it.';
comment on column public.shows.recycled_by is 'The administrator who recycled the show; cleared if that account is later removed.';
comment on column public.shows.recycle_note is 'An optional reason the administrator gave, 500 characters at most.';
create index shows_recycled_idx on public.shows (recycled_at desc) where recycled_at is not null;

-- ====================================================================================================================
-- 2. Row-level security: members never see or change a recycled show
-- ====================================================================================================================
alter policy shows_select_members on public.shows using ((select private.is_member()) and recycled_at is null);
alter policy shows_update_members on public.shows
  using ((select private.is_member()) and recycled_at is null)
  with check ((select private.is_member()));

-- Whether a show is in the recycling bin. SECURITY DEFINER because members cannot see a recycled show's row; it answers false for a
-- show that does not exist, so a write to a missing show still fails on its foreign key as before. Reads one row by primary key.
create function private.show_is_recycled(p_show_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- A caller who is not a member is refused by every table policy already; the answer for them is simply false.
  select (select private.is_member()) and exists (select 1 from public.shows s where s.id = p_show_id and s.recycled_at is not null)
$$;

-- One restrictive policy per table that holds a show_id: the rows of a recycled show are invisible, and cannot be changed or
-- deleted, through the API. Inserts are refused by the trigger below (with the same answer a missing show gets).
do $$
declare
  v_table text;
begin
  foreach v_table in array array['rsvps', 'rsvp_guests', 'show_lineup', 'show_costs', 'show_ticket_status', 'show_ticket_private',
                                 'show_attendance_selections', 'show_attendance_entries', 'show_companion', 'show_schedule_items',
                                 'companion_checklist_items', 'attendance_reviews'] loop
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (not private.show_is_recycled(%I.show_id)) with check (true)',
                   v_table || '_hide_recycled_show', v_table, v_table);
  end loop;
end;
$$;

-- Planned-set picks have no show_id: they belong to a schedule item, and a schedule item of a recycled show is invisible, so a pick is
-- visible (and changeable) only while its item is.
create policy companion_set_picks_hide_recycled_show on public.companion_set_picks as restrictive for all to authenticated
  using (exists (select 1 from public.show_schedule_items i where i.id = companion_set_picks.item_id)) with check (true);

-- ====================================================================================================================
-- 3. Guards that hold for every writer
-- ====================================================================================================================
-- A show is not deleted directly by an API role. (The service role and the SECURITY DEFINER purge below are trusted server code.)
create function private.guard_show_removal()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception using errcode = '42501', message = 'Shows are removed through the recycling bin.';
  end if;
  return old;
end;
$$;
create trigger shows_guard_removal before delete on public.shows
  for each row execute function private.guard_show_removal();

-- A new reference to a recycled show is refused, whatever writes it. tg_argv[0] names the column (default show_id).
create function private.refuse_recycled_show_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_column text := coalesce(tg_argv[0], 'show_id');
  v_show uuid := nullif(to_jsonb(new) ->> v_column, '')::uuid;
begin
  if v_show is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and v_show is not distinct from nullif(to_jsonb(old) ->> v_column, '')::uuid then
    return new;
  end if;
  -- Account consolidation re-creates a retired account's own rows for the kept account; those may name a show in the bin.
  -- Only private.consolidate_accounts sets it (section 7c), for the length of that function.
  if coalesce(current_setting('show_tracker.recycled_writes', true), '') = 'consolidation' then
    return new;
  end if;
  if exists (select 1 from public.shows s where s.id = v_show and s.recycled_at is not null) then
    raise exception using errcode = 'P0002', message = 'Show not found';
  end if;
  return new;
end;
$$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['rsvps', 'rsvp_guests', 'show_lineup', 'show_costs', 'show_ticket_status', 'show_ticket_private',
                                 'show_attendance_selections', 'show_attendance_entries', 'show_companion', 'show_schedule_items',
                                 'companion_checklist_items', 'attendance_reviews', 'presales', 'merch_items'] loop
    execute format('create trigger %I before insert or update of show_id on public.%I for each row execute function private.refuse_recycled_show_reference()',
                   v_table || '_refuse_recycled_show', v_table);
  end loop;
end;
$$;

-- No announcement job is ever created for a recycled show (the destination setting creates jobs for every upcoming show).
create function private.skip_recycled_show_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.shows s where s.id = new.show_id and s.recycled_at is not null) then
    return null;
  end if;
  return new;
end;
$$;
create trigger show_announcement_jobs_skip_recycled before insert on public.show_announcement_jobs
  for each row execute function private.skip_recycled_show_job();

-- What recycling and restoring do to the show's notifications. Errors are not swallowed: a recycle that cannot cancel its
-- presales fails whole.
create function private.sync_show_recycling()
returns trigger
language plpgsql
security definer
set search_path = ''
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
    perform private.make_show_announcement_job(new.id, new.date_time);
    -- What the recycle withdrew before it was ever visible (a reminder, a review prompt) is removed, so that the notification engine can
    -- create it again under the same deduplication key; whatever a member had already seen or answered is untouched.
    delete from public.notifications
      where topic = 'show:' || new.id::text and cancelled_at is not null and cancelled_at >= old.recycled_at
        and visible_at > cancelled_at and read_at is null and dismissed_at is null;
  end if;
  return null;
end;
$$;
create trigger shows_sync_recycling after update of recycled_at on public.shows
  for each row when (old.recycled_at is distinct from new.recycled_at)
  execute function private.sync_show_recycling();

-- ====================================================================================================================
-- 4. Audit
-- ====================================================================================================================
-- The new columns are recorded by the notes below, not as field changes (a copy of the latest function with three more rows).
create or replace function private.audit_rules() returns table (table_name text, column_name text, rule text)
language sql immutable set search_path = ''
as $$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'), ('shows', 'slug', 'excluded'),
    ('shows', 'recycled_at', 'excluded'), ('shows', 'recycled_by', 'excluded'), ('shows', 'recycle_note', 'excluded'),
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
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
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
$$;

-- One audited note on a show, in the administrator's transaction (merged into the show's change of this event).
create function private.audit_show_note(p_show_id uuid, p_changes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'show', s.id, s.title, private.audit_date(s.date_time), 'updated', p_changes
    from public.shows s where s.id = p_show_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;

-- ====================================================================================================================
-- 5. What a show holds, as counts (no member is named)
-- ====================================================================================================================
create function private.show_dependency_counts(p_ids uuid[])
returns table (show_id uuid, rsvps integer, going integer, expenses integer, ticket_records integer, attendance_selections integer,
               guests integer, companion_records integer, presales integer, merchandise_links integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id,
         (select count(*)::integer from public.rsvps r where r.show_id = s.id),
         (select count(*)::integer from public.rsvps r where r.show_id = s.id and r.status = 'going'),
         (select count(*)::integer from public.show_costs c where c.show_id = s.id),
         (select count(*)::integer from public.show_ticket_status t where t.show_id = s.id)
           + (select count(*)::integer from public.show_ticket_private t where t.show_id = s.id),
         (select count(*)::integer from public.show_attendance_selections a where a.show_id = s.id)
           + (select count(*)::integer from public.attendance_reviews v where v.show_id = s.id),
         (select count(*)::integer from public.rsvp_guests g where g.show_id = s.id),
         (select count(*)::integer from public.show_schedule_items i where i.show_id = s.id)
           + (select count(*)::integer from public.show_companion k where k.show_id = s.id)
           + (select count(*)::integer from public.companion_checklist_items m where m.show_id = s.id),
         (select count(*)::integer from public.presales p where p.show_id = s.id),
         (select count(*)::integer from public.merch_items m where m.show_id = s.id)
    from public.shows s
   where s.id = any (p_ids)
$$;

-- ====================================================================================================================
-- 6. The administrator's functions
-- ====================================================================================================================
-- A normalized id list: 1 to 100 distinct, non-null ids.
create function private.recycling_ids(p_ids uuid[])
returns uuid[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if p_ids is null or cardinality(p_ids) = 0 or array_position(p_ids, null) is not null then
    raise exception using errcode = '22023', message = 'Choose at least one show.';
  end if;
  select array_agg(distinct x order by x) into v_ids from unnest(p_ids) x;
  if cardinality(v_ids) > 100 then
    raise exception using errcode = '22023', message = 'Choose 100 shows or fewer at a time.';
  end if;
  return v_ids;
end;
$$;

-- Preview before recycling: what each live show holds, and what is no longer available.
create function public.admin_show_recycle_preview(p_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage the recycling bin.';
  end if;
  v_ids := private.recycling_ids(p_ids);
  return jsonb_build_object(
    'shows', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'slug', s.slug, 'title', s.title, 'date_time', s.date_time,
                 'venue', s.venue, 'city', s.city, 'upcoming', s.date_time >= now(),
                 'rsvps', d.rsvps, 'going', d.going, 'expenses', d.expenses, 'ticket_records', d.ticket_records,
                 'attendance_selections', d.attendance_selections, 'guests', d.guests, 'companion_records', d.companion_records,
                 'presales', d.presales, 'merchandise_links', d.merchandise_links) order by s.date_time desc, s.id)
               from public.shows s join private.show_dependency_counts(v_ids) d on d.show_id = s.id
              where s.recycled_at is null), '[]'::jsonb),
    'unavailable', coalesce((select jsonb_agg(x) from unnest(v_ids) x
                              where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is null)), '[]'::jsonb));
end;
$$;

-- Moves shows to the recycling bin, all or none. A show that is missing or already recycled makes the call 'stale' and changes
-- nothing, so the confirmation always matches what the administrator saw. FT-0058 (creator deletion) will call
-- private.recycle_show_rows after its own authorization check; nothing else may.
create function private.recycle_show_rows(p_ids uuid[], p_note text, p_actor uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := private.recycling_ids(p_ids);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_unavailable uuid[];
  v_id uuid;
begin
  if v_note is not null and char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'A reason is 500 characters or fewer.';
  end if;
  perform 1 from public.shows s where s.id = any (v_ids) order by s.id for update;
  select coalesce(array_agg(x), '{}') into v_unavailable from unnest(v_ids) x
   where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is null);
  if cardinality(v_unavailable) > 0 then
    return jsonb_build_object('status', 'stale', 'unavailable', to_jsonb(v_unavailable));
  end if;
  update public.shows set recycled_at = now(), recycled_by = p_actor, recycle_note = v_note where id = any (v_ids);
  foreach v_id in array v_ids loop
    perform private.audit_show_note(v_id, jsonb_build_object('recycled', jsonb_build_object('to', 'In the recycling bin')));
  end loop;
  return jsonb_build_object('status', 'recycled', 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids));
end;
$$;

create function public.recycle_shows(p_ids uuid[], p_note text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can delete shows.';
  end if;
  return private.recycle_show_rows(p_ids, p_note, (select auth.uid()));
end;
$$;

-- Restores recycled shows exactly as they were: the row, its lineup and every record that was kept. A show that is not in the
-- bin makes the call 'stale'. The result flags a restored show that now looks like another live show (same title, same New York
-- date) so the administrator can review it; nothing is merged or changed.
create function public.restore_recycled_shows(p_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_unavailable uuid[];
  v_id uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage the recycling bin.';
  end if;
  v_ids := private.recycling_ids(p_ids);
  perform 1 from public.shows s where s.id = any (v_ids) order by s.id for update;
  select coalesce(array_agg(x), '{}') into v_unavailable from unnest(v_ids) x
   where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is not null);
  if cardinality(v_unavailable) > 0 then
    return jsonb_build_object('status', 'stale', 'unavailable', to_jsonb(v_unavailable));
  end if;
  update public.shows set recycled_at = null, recycled_by = null, recycle_note = null where id = any (v_ids);
  foreach v_id in array v_ids loop
    perform private.audit_show_note(v_id, jsonb_build_object('recycled', jsonb_build_object('from', 'In the recycling bin')));
  end loop;
  return jsonb_build_object('status', 'restored', 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids),
    'possible_duplicates', coalesce((select jsonb_agg(s.id order by s.id) from public.shows s
       where s.id = any (v_ids) and exists (
         select 1 from public.shows o
          where o.id <> s.id and o.recycled_at is null and lower(btrim(o.title)) = lower(btrim(s.title))
            and (o.date_time at time zone 'America/New_York')::date = (s.date_time at time zone 'America/New_York')::date)), '[]'::jsonb));
end;
$$;

-- Permanent deletion of recycled shows: only a show that is in the bin can be deleted for good, all or none. The deletion
-- cascades to the records the show held, exactly as the earlier direct deletion did (the audit trigger records the show and
-- its lineup first). The confirmation is the administrator's; the audit note says it was a permanent deletion.
create function public.purge_recycled_shows(p_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_unavailable uuid[];
  v_id uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can delete shows permanently.';
  end if;
  v_ids := private.recycling_ids(p_ids);
  perform 1 from public.shows s where s.id = any (v_ids) order by s.id for update;
  select coalesce(array_agg(x), '{}') into v_unavailable from unnest(v_ids) x
   where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is not null);
  if cardinality(v_unavailable) > 0 then
    return jsonb_build_object('status', 'stale', 'unavailable', to_jsonb(v_unavailable));
  end if;
  foreach v_id in array v_ids loop
    perform private.audit_show_note(v_id, jsonb_build_object('purged', jsonb_build_object('to', 'Permanently deleted from the recycling bin')));
  end loop;
  delete from public.shows where id = any (v_ids);
  return jsonb_build_object('status', 'purged', 'count', cardinality(v_ids));
end;
$$;

-- The recycling bin, newest first. p: { q, offset, limit (1..100) }.
create function public.admin_recycled_shows(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_offset integer;
  v_limit integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage the recycling bin.';
  end if;
  begin
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid request.';
  end;
  return (
    with bin as (
      select s.* from public.shows s
       where s.recycled_at is not null
         and (v_like is null or lower(s.title) like v_like or lower(s.venue) like v_like or lower(s.city) like v_like)
    ), page as (
      select b.* from bin b order by b.recycled_at desc, b.id limit v_limit offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from bin), 'offset', v_offset, 'limit', v_limit,
      'shows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'title', pg.title, 'date_time', pg.date_time, 'venue', pg.venue, 'city', pg.city,
          'upcoming', pg.date_time >= now(), 'recycled_at', pg.recycled_at, 'recycle_note', pg.recycle_note,
          'recycled_by', (select jsonb_build_object('name', p2.display_name, 'username', p2.username) from public.profiles p2 where p2.id = pg.recycled_by),
          'lineup', coalesce((select jsonb_agg(coalesce(a.artist_name, l.billed_name) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 6) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'rsvps', d.rsvps, 'going', d.going, 'expenses', d.expenses, 'ticket_records', d.ticket_records,
          'attendance_selections', d.attendance_selections, 'guests', d.guests, 'companion_records', d.companion_records,
          'presales', d.presales, 'merchandise_links', d.merchandise_links,
          'possible_duplicate', exists (select 1 from public.shows o
              where o.id <> pg.id and o.recycled_at is null and lower(btrim(o.title)) = lower(btrim(pg.title))
                and (o.date_time at time zone 'America/New_York')::date = (pg.date_time at time zone 'America/New_York')::date))
        order by pg.recycled_at desc, pg.id)
        from page pg join private.show_dependency_counts((select coalesce(array_agg(x.id), '{}') from page x)) d on d.show_id = pg.id), '[]'::jsonb)));
end;
$$;

-- ====================================================================================================================
-- 7. Definer functions that read shows for the administrator, now recycled-aware
-- ====================================================================================================================
-- The data overview counts live shows only, reports the recycling bin, and no longer counts a recycled show's lineup or attendance.
create or replace function public.admin_data_overview() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_samples constant integer := 10;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review data.';
  end if;
  return (
    with show_card as (
      select s.id, jsonb_build_object('id', s.id, 'slug', s.slug, 'title', s.title, 'date_time', s.date_time,
                                      'venue', s.venue, 'city', s.city) as j, s.date_time
        from public.shows s where s.recycled_at is null
    ), lineup as (
      select s.id, count(l.slot)::integer as entries, count(*) filter (where l.billing = 'Headliner')::integer as headliners,
             count(l.slot) filter (where l.artist_id is null)::integer as unlinked,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror
        from public.shows s left join public.show_lineup l on l.show_id = s.id
       where s.recycled_at is null
       group by s.id
    ), artist_groups as (
      select private.venue_loose_key(a.artist_name) as key,
             jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.artist_name, 'disambiguation', a.disambiguation,
                                          'spotify_linked', a.spotify_id is not null) order by a.artist_name, a.id) as artists
        from public.artists a where private.venue_loose_key(a.artist_name) <> ''
       group by 1 having count(*) > 1
    ), unused_artists as (
      select a.id, a.slug, a.artist_name from public.artists a
       where a.is_active is not true
         and not exists (select 1 from public.show_lineup l where l.artist_id = a.id)
         and not exists (select 1 from public.releases r where r.artist_id = a.id)
    ), venue_pairs as (
      select * from private.venue_duplicate_pairs()
    ), check_rows as (
      select 'artist_duplicates' as id, (select count(*) from artist_groups)::integer as count,
             coalesce((select jsonb_agg(jsonb_build_object('key', g.key, 'artists', g.artists)) from (select * from artist_groups order by key limit v_samples) g), '[]'::jsonb) as samples
      union all
      select 'venue_duplicates', (select count(*) from venue_pairs)::integer,
             coalesce((select jsonb_agg(jsonb_build_object('reasons', to_jsonb(x.reasons),
                 'a', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = x.a),
                 'b', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = x.b)))
               from (select * from venue_pairs order by a, b limit v_samples) x), '[]'::jsonb)
      union all
      select 'shows_without_venue', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join public.shows s on s.id = c.id
               where s.venue_id is null and not private.is_placeholder_venue(s.venue)) sc
      union all
      select 'shows_placeholder_venue', count(*)::integer, '[]'::jsonb
        from public.shows s where s.recycled_at is null and s.venue_id is null and private.is_placeholder_venue(s.venue)
      union all
      select 'shows_without_lineup', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id where l.entries = 0) sc
      union all
      select 'shows_without_headliner', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id
               where l.entries > 0 and l.headliners = 0) sc
      union all
      select 'lineup_unlinked', coalesce(sum(l.unlinked), 0)::integer,
             coalesce((select jsonb_agg(sc.j order by sc.date_time desc) from (
                 select c.* from show_card c join lineup l2 on l2.id = c.id where l2.unlinked > 0 order by c.date_time desc limit v_samples) sc), '[]'::jsonb)
        from lineup l
      union all
      select 'lineup_mirror_mismatch', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id
               where l.entries <> l.mirror) sc
      union all
      select 'show_time_irregular', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join public.shows s on s.id = c.id
               where s.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$') sc
      union all
      select 'shows_without_poster', count(*)::integer, '[]'::jsonb from public.shows s where s.recycled_at is null and s.poster_url is null
      union all
      select 'unused_venues', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) order by v.name)
                       filter (where v.rn <= v_samples)), '[]'::jsonb)
        from (select v.*, row_number() over (order by v.name, v.id) rn from public.venues v
               where not exists (select 1 from public.shows s where s.venue_id = v.id)) v
      union all
      select 'empty_groups', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) order by g.name)
                       filter (where g.rn <= v_samples)), '[]'::jsonb)
        from (select g.*, row_number() over (order by g.name, g.id) rn from public.show_series g
               where not exists (select 1 from public.shows s where s.series_id = g.id)) g
      union all
      select 'unused_artists', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', u.id, 'slug', u.slug, 'name', u.artist_name) order by u.artist_name)
                       filter (where u.rn <= v_samples)), '[]'::jsonb)
        from (select u.*, row_number() over (order by u.artist_name, u.id) rn from unused_artists u) u
      union all
      select 'artists_without_spotify', count(*)::integer, '[]'::jsonb
        from public.artists a where a.spotify_id is null and exists (select 1 from public.show_lineup l join public.shows s on s.id = l.show_id
                                                         where l.artist_id = a.id and s.recycled_at is null)
      union all
      select 'legacy_unclaimed', count(*)::integer, '[]'::jsonb from public.legacy_identities li where li.user_id is null
      union all
      select 'recycled_shows', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', r.id, 'slug', r.slug, 'title', r.title, 'date_time', r.date_time, 'venue', r.venue, 'city', r.city)
                                 order by r.recycled_at desc) filter (where r.rn <= v_samples)), '[]'::jsonb)
        from (select s.*, row_number() over (order by s.recycled_at desc, s.id) rn from public.shows s where s.recycled_at is not null) r
    )
    select jsonb_build_object(
      'generated_at', clock_timestamp(),
      'counts', jsonb_build_object(
        'shows', (select count(*) from public.shows s where s.recycled_at is null),
        'shows_recycled', (select count(*) from public.shows s where s.recycled_at is not null),
        'shows_upcoming', (select count(*) from public.shows s where s.recycled_at is null and s.date_time >= v_now),
        'shows_past', (select count(*) from public.shows s where s.recycled_at is null and s.date_time < v_now),
        'lineup_entries', (select count(*) from public.show_lineup l join public.shows s on s.id = l.show_id where s.recycled_at is null),
        'artists', (select count(*) from public.artists),
        'artists_spotify', (select count(*) from public.artists a where a.spotify_id is not null),
        'artists_apple_music', (select count(*) from public.artists a where a.apple_music_artist_id is not null),
        'artists_tracked', (select count(*) from public.artists a where a.is_active is true),
        'releases', (select count(*) from public.releases),
        'releases_apple_music', (select count(*) from public.releases r where r.apple_music_id is not null),
        'venues', (select count(*) from public.venues),
        'venue_aliases', (select count(*) from public.venue_aliases),
        'groups', (select count(*) from public.show_series),
        'member_accounts', (select count(*) from public.profiles),
        'legacy_identities', (select count(*) from public.legacy_identities),
        'attendance_going', (select count(*) from public.rsvps r join public.shows s on s.id = r.show_id where r.status = 'going' and s.recycled_at is null),
        'achievement_records', (select count(*) from public.user_badges)),
      'checks', (select jsonb_object_agg(c.id, jsonb_build_object('count', c.count, 'samples', c.samples)) from check_rows c)
    )
  );
end;
$$;

-- Only the live shows are counted for the preview the administrator confirmed; every show that uses the venue moves.
create or replace function public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_source public.venues;
  v_target public.venues;
  v_shows integer;
  v_moved integer;
  v_before jsonb;
  v_alias record;
  v_moved_aliases integer := 0;
  v_dropped text[] := '{}';
  v_kept_name boolean := false;
  v_key text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge venues.';
  end if;
  if p_source is null or p_target is null or p_source = p_target or p_expected_shows is null or p_expected_shows < 0 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  -- Both rows, always in the same order, so two opposite merges cannot deadlock.
  perform 1 from public.venues v where v.id in (p_source, p_target) order by v.id for update;
  select * into v_source from public.venues v where v.id = p_source;
  select * into v_target from public.venues v where v.id = p_target;
  if v_source.id is null or v_target.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- The count the administrator saw is the live shows; the update below moves recycled shows too, so a restored show never
  -- points at the removed venue.
  select count(*)::integer into v_shows from public.shows s where s.venue_id = p_source and s.recycled_at is null;
  if v_shows <> p_expected_shows then
    return jsonb_build_object('status', 'stale', 'show_count', v_shows);
  end if;

  v_before := private.venue_alias_list(p_target);

  -- Shows: only the venue identity moves. Each show keeps its own venue and city text (the historical record); the
  -- existing row triggers audit each change in this transaction's event.
  update public.shows s set venue_id = p_target where s.venue_id = p_source;
  get diagnostics v_moved = row_count;

  -- Aliases of the source move when the destination does not already answer to them and no other venue in the
  -- destination's city does; the rest are dropped and reported.
  for v_alias in select al.id, al.alias, al.alias_key from public.venue_aliases al where al.venue_id = p_source order by al.alias loop
    if v_alias.alias_key = private.venue_key(v_target.name)
       or exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_alias.alias_key) then
      delete from public.venue_aliases al where al.id = v_alias.id;
    elsif private.venue_name_taken(v_target.city, v_alias.alias_key, array[p_source, p_target]) is not null then
      delete from public.venue_aliases al where al.id = v_alias.id;
      v_dropped := v_dropped || v_alias.alias;
    else
      update public.venue_aliases al set venue_id = p_target where al.id = v_alias.id;
      v_moved_aliases := v_moved_aliases + 1;
    end if;
  end loop;

  -- The source's own name becomes an alias of the destination, so imports and searches still find it.
  v_key := private.venue_key(v_source.name);
  if v_key <> private.venue_key(v_target.name)
     and not exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_key)
     and private.venue_name_taken(v_target.city, v_key, array[p_source, p_target]) is null
     and char_length(btrim(v_source.name)) between 1 and 200 then
    insert into public.venue_aliases (venue_id, alias, alias_key) values (p_target, btrim(v_source.name), v_key);
    v_kept_name := true;
  end if;

  -- Old links: every slug the source ever had now opens the destination.
  update public.entity_slugs es set entity_id = p_target where es.entity_type = 'venue' and es.entity_id = p_source;

  perform private.audit_venue_note(p_target, jsonb_build_object(
    'merged_venue', jsonb_build_object('to', v_source.name || ', ' || v_source.city),
    'shows_moved', jsonb_build_object('to', v_moved))
    || case when private.venue_alias_list(p_target) is distinct from v_before
         then jsonb_build_object('aliases', jsonb_build_object('from', v_before, 'to', private.venue_alias_list(p_target)))
         else '{}'::jsonb end);

  delete from public.venues v where v.id = p_source;

  return jsonb_build_object('status', 'merged', 'target', p_target, 'shows_moved', v_moved,
    'aliases_moved', v_moved_aliases, 'aliases_dropped', to_jsonb(v_dropped), 'name_kept_as_alias', v_kept_name,
    'aliases', private.venue_alias_list(p_target));
end;
$$;

-- The directory (SECURITY INVOKER) already hides recycled shows through row-level security. New flag: the saved lineup and its
-- copy on the show differ in size (the Data Management finding "Lineup copies out of step", FT-0239).
create or replace function public.admin_show_directory(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_when text := coalesce(p ->> 'when', 'all');
  v_year integer;
  v_venue uuid;
  v_artist uuid;
  v_group uuid;
  v_flag text := p ->> 'flag';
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
     or (v_flag is not null and v_flag not in ('no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time', 'mirror', 'placeholder')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with base as (
      select s.id, s.slug, s.title, s.date_time, s.time_local, s.venue, s.city, s.venue_id, s.poster_url, s.series_id,
             s.created_at,
             (select count(*) from public.show_lineup l where l.show_id = s.id)::integer as lineup_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.billing = 'Headliner')::integer as headliner_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.artist_id is null)::integer as unlinked_count,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror_count
        from public.shows s
       where (v_when = 'all' or (v_when = 'upcoming' and s.date_time >= v_now) or (v_when = 'past' and s.date_time < v_now))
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
          or (v_flag = 'no_venue' and b.venue_id is null)
          or (v_flag = 'time' and b.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$')
          or (v_flag = 'mirror' and b.lineup_count <> b.mirror_count)
          or (v_flag = 'placeholder' and b.venue_id is null and private.is_placeholder_venue(b.venue))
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
          'upcoming', pg.date_time >= v_now,
          'venue_identity', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = pg.venue_id),
          'group', (select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) from public.show_series g where g.id = pg.series_id),
          'lineup', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(a.artist_name, l.billed_name), 'billing', l.billing,
                                                                  'artist_id', l.artist_id, 'artist_slug', a.slug) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 12) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'lineup_count', pg.lineup_count, 'headliner_count', pg.headliner_count, 'unlinked_count', pg.unlinked_count,
          'time_irregular', pg.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$')
        order by pg.ord) from page pg), '[]'::jsonb),
      'years', coalesce((select jsonb_agg(y.year order by y.year desc) from (
          select distinct extract(year from s.date_time at time zone 'America/New_York')::integer as year from public.shows s) y), '[]'::jsonb)
    )
  );
end;
$$;


-- ====================================================================================================================
-- 7b. Definer functions and a view that a member can reach with a show id, now recycled-aware
-- ====================================================================================================================
-- A lineup cannot be rewritten for a recycled show: it is "not found", exactly as a show that does not exist (the lineup editor
-- is a member function that runs as the owner, so row-level security would not stop it). Everything else is the baseline text.
create or replace function public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_slot integer := 0;
  v_name text;
  v_position text;
  v_artist_id uuid;
  v_artist record;
  v_old record;
  v_id uuid;
  v_kept uuid[] := '{}';
  v_element jsonb;
  v_url text;
  v_image text;
  v_result jsonb := '[]'::jsonb;
  v_billing jsonb;
  v_revision integer;
  v_changed boolean;
  v_replaced uuid;
  v_flags boolean;
  v_tag text;
  v_tag_given boolean;
  v_label smallint;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a lineup.';
  end if;
  if p_lineup is null or jsonb_typeof(p_lineup) <> 'array' then
    raise exception using errcode = '22023', message = 'The lineup must be a list.';
  end if;
  if jsonb_array_length(p_lineup) > 200 then
    raise exception using errcode = '22023', message = 'A lineup can list at most 200 artists.';
  end if;

  -- Proves the show exists and serializes concurrent saves of one lineup.
  select s.lineup_revision, s.show_artists into v_revision, v_billing
    from public.shows s where s.id = p_show_id and s.recycled_at is null for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  -- The editor sends b2b_group on every entry (a number shared by the entries of one back-to-back set, null for a set of its own); a
  -- caller that sends the key on no entry leaves the groups as they are. A set_tag key sets or clears that entry's tag; without the
  -- key it is kept. Which numbers are used does not matter, only which entries share one, so the change check compares the
  -- partition: each entry by the first position of its group, a group of one counting as none.
  v_flags := exists (select 1 from jsonb_array_elements(p_lineup) e where jsonb_typeof(e.value) = 'object' and e.value ? 'b2b_group');

  v_changed :=
    (select coalesce(jsonb_agg(jsonb_build_array(c.billed_name, c.billing, c.artist_id, c.set_tag, c.canon) order by c.rn), '[]'::jsonb)
       from (select o.rn, o.billed_name, o.billing, o.artist_id, o.set_tag,
                    case when o.b2b_group is not null and count(*) over (partition by o.b2b_group) > 1 then min(o.rn) over (partition by o.b2b_group) end as canon
               from (select row_number() over (order by l.slot) as rn, l.billed_name, l.billing, l.artist_id, l.set_tag, l.b2b_group
                       from public.show_lineup l where l.show_id = p_show_id) o) c)
    is distinct from
    (select coalesce(jsonb_agg(jsonb_build_array(c.name, c.position, c.artist_id, c.tag, c.canon) order by c.ord), '[]'::jsonb)
       from (select n.ord, n.name, n.position, n.artist_id, n.tag,
                    case when n.label is not null and count(*) over (partition by n.label) > 1 then min(n.ord) over (partition by n.label) end as canon
               from (select e.ord, btrim(coalesce(e.value ->> 'name', '')) as name, e.value ->> 'position' as position,
                            nullif(e.value ->> 'artist_id', '')::uuid as artist_id,
                            case when e.value ? 'set_tag' then nullif(btrim(coalesce(e.value ->> 'set_tag', '')), '') else old.set_tag end as tag,
                            case when v_flags then nullif(e.value ->> 'b2b_group', '')::smallint else old.b2b_group end as label
                       from jsonb_array_elements(p_lineup) with ordinality e(value, ord)
                       left join (select row_number() over (order by l.slot) as rn, l.set_tag, l.b2b_group
                                    from public.show_lineup l where l.show_id = p_show_id) old on old.rn = e.ord) n) c);

  if not v_changed then
    -- Nothing to change. A caller that has not seen the current revision must not rewrite anything.
    if p_expected_revision is distinct from v_revision then
      return coalesce(v_billing, '[]'::jsonb);
    end if;
  else
    -- A page that has not seen the current lineup may not replace it, including one that was deliberately cleared.
    if p_expected_revision is distinct from v_revision
       and (v_revision > 0 or exists (select 1 from public.show_lineup l where l.show_id = p_show_id)) then
      raise exception using errcode = 'PT409', message = 'The lineup changed since you opened it. Reload and try again.';
    end if;
    v_revision := v_revision + 1;
  end if;

  for v_entry in select e.value from jsonb_array_elements(p_lineup) with ordinality as e(value, ord) order by e.ord loop
    if jsonb_typeof(v_entry) <> 'object' then
      raise exception using errcode = '22023', message = 'Each lineup entry must be an object.';
    end if;
    v_name := btrim(coalesce(v_entry ->> 'name', ''));
    if char_length(v_name) not between 1 and 200 then
      raise exception using errcode = '22023', message = 'Each artist needs a billed name of 1 to 200 characters.';
    end if;
    v_position := v_entry ->> 'position';
    if v_position is null or v_position not in ('Headliner', 'Support', 'Local') then
      raise exception using errcode = '22023', message = 'Each artist needs a billing position: Headliner, Support or Local.';
    end if;
    v_tag_given := v_entry ? 'set_tag';
    v_tag := case when v_tag_given then nullif(btrim(coalesce(v_entry ->> 'set_tag', '')), '') end;
    if v_tag is not null and char_length(v_tag) > 40 then
      raise exception using errcode = '22023', message = 'A set label can be at most 40 characters.';
    end if;
    v_artist_id := nullif(v_entry ->> 'artist_id', '')::uuid;

    if v_artist_id is not null then
      select a.id, a.spotify_id, a.spotify_url, a.image_url into v_artist from public.artists a where a.id = v_artist_id;
      if not found then
        raise exception using errcode = '23503', message = 'An artist in this lineup no longer exists.';
      end if;
      v_element := jsonb_build_object('artist', v_name, 'position', v_position, 'artist_id', v_artist.id,
        'spotify_id', coalesce(v_artist.spotify_id, ''), 'spotify_url', coalesce(v_artist.spotify_url, ''));
      if v_artist.image_url is not null then
        v_element := v_element || jsonb_build_object('image_url', v_artist.image_url);
      end if;
    else
      -- Unresolved: keep the entry's own Spotify fields and artwork only when they have a trusted shape.
      v_url := nullif(v_entry ->> 'spotify_url', '');
      v_image := nullif(v_entry ->> 'image_url', '');
      v_element := jsonb_build_object('artist', v_name, 'position', v_position,
        'spotify_id', case when coalesce(v_entry ->> 'spotify_id', '') ~ '^[A-Za-z0-9]{22}$' then v_entry ->> 'spotify_id' else '' end,
        'spotify_url', case when v_url ~ '^https://open\.spotify\.com/artist/[A-Za-z0-9]{22}$' then v_url else '' end);
      if char_length(v_image) <= 2048 and (v_image ~* '^https://i\.scdn\.co/[^[:space:]]*$'
          or v_image ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$') then
        v_element := v_element || jsonb_build_object('image_url', v_image);
      end if;
    end if;

    -- Which existing entry is this? An unchanged lineup matches in order (historical slots may have gaps); an edit by
    -- the id the editor sent.
    v_id := null;
    v_replaced := null;
    if not v_changed then
      -- Earlier turns have already renumbered the first v_slot rows to 0..v_slot-1, so order still holds.
      select l.id into v_id from public.show_lineup l where l.show_id = p_show_id order by l.slot offset v_slot limit 1;
    elsif nullif(v_entry ->> 'entry_id', '') is not null then
      select l.id, l.billed_name, l.artist_id into v_old from public.show_lineup l
       where l.show_id = p_show_id and l.id = (v_entry ->> 'entry_id')::uuid;
      if not found then
        raise exception using errcode = 'PT409', message = 'The lineup changed since you opened it. Reload and try again.';
      end if;
      if v_old.id = any (v_kept) then
        raise exception using errcode = '22023', message = 'A lineup entry was sent twice.';
      end if;
      -- Same act: spelling, billing, order, linking and unlinking keep the entry. A different name, or a move from one
      -- artist to another, keeps it only when the editor says it is the same act.
      if coalesce((v_entry ->> 'same_act')::boolean, false)
         or (private.artist_name_key(v_old.billed_name) collate "C" = private.artist_name_key(v_name) collate "C"
             and not coalesce(v_old.artist_id <> v_artist_id, false))
         or coalesce(v_old.artist_id = v_artist_id, false) then
        v_id := v_old.id;
      else
        v_replaced := v_old.id;
      end if;
    end if;

    if v_id is null then
      insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id, added_revision, set_tag)
        values (p_show_id, v_slot, v_name, v_position, v_artist_id, v_revision, v_tag)
        returning id into v_id;
      if v_replaced is not null then
        perform private.audit_note_replacement(p_show_id, v_replaced, v_id);
      end if;
    else
      update public.show_lineup set slot = v_slot, billed_name = v_name, billing = v_position, artist_id = v_artist_id,
             set_tag = case when v_tag_given then v_tag else set_tag end
       where id = v_id;
    end if;
    if v_flags then
      -- The group the editor sent; a group left with one entry is cleared after the loop.
      v_label := nullif(v_entry ->> 'b2b_group', '')::smallint;
      update public.show_lineup set b2b_group = v_label where id = v_id and b2b_group is distinct from v_label;
    end if;
    v_kept := v_kept || v_id;
    v_result := v_result || jsonb_build_array(v_element || jsonb_build_object('entry_id', v_id));
    v_slot := v_slot + 1;
  end loop;

  delete from public.show_lineup l where l.show_id = p_show_id and not (l.id = any (v_kept));
  -- A group of one is not a back-to-back set (the other entry was removed or replaced).
  update public.show_lineup l set b2b_group = null
   where l.show_id = p_show_id and l.b2b_group is not null
     and (select count(*) from public.show_lineup m where m.show_id = l.show_id and m.b2b_group = l.b2b_group) < 2;
  select coalesce(jsonb_agg(e.value || jsonb_strip_nulls(jsonb_build_object('set_tag', l.set_tag, 'b2b_group', l.b2b_group)) order by e.ord), '[]'::jsonb)
    into v_result
    from jsonb_array_elements(v_result) with ordinality as e(value, ord)
    join public.show_lineup l on l.id = (e.value ->> 'entry_id')::uuid;
  update public.shows set show_artists = v_result, lineup_revision = v_revision where id = p_show_id;
  return v_result;
end;
$$;

-- A recycled show lists no presales (their links and codes are not shown). The presales were already cancelled when it was recycled.
create or replace function public.list_show_presales(p_show_id uuid)
returns table (
  id uuid, show_id uuid, presale_type text, starts_at timestamptz, time_zone text, provider text, link text,
  shareable_code text, cancelled_at timestamptz, can_manage boolean, reminder_state text, reminder_at timestamptz,
  announcement_state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  return query
    select p.id, p.show_id, p.presale_type, p.starts_at, p.time_zone, p.provider, p.link, p.shareable_code, p.cancelled_at,
           coalesce(p.created_by = auth.uid(), false) or (select private.is_admin()),
           case when p.cancelled_at is not null then 'cancelled'
                when r.id is null then 'none'
                when r.status = 'pending' then 'scheduled'
                when r.status = 'claiming' then 'delivering'
                when r.status = 'cancelled' then 'not_sent'
                else r.status end,
           r.scheduled_for,
           case when a.id is null then null
                when a.status = 'pending' and a.message_id is null then 'pending'
                when a.status = 'pending' and p.cancelled_at is not null then 'cancel_pending'
                when a.status = 'pending' then 'update_pending'
                when a.status = 'sent' then 'announced'
                when a.status = 'cancelled' and a.message_id is null then null
                else a.status end
      from public.presales p
      left join public.presale_deliveries r on r.presale_id = p.id and r.kind = 'reminder'
      left join public.presale_deliveries a on a.presale_id = p.id and a.kind = 'announcement'
      where p.show_id = p_show_id
        and not exists (select 1 from public.shows s where s.id = p.show_id and s.recycled_at is not null)
      order by (p.cancelled_at is not null), p.starts_at, p.created_at;
end;
$$;

-- Who is going, for the Discord bot service and the member function show_attendee_summary: a recycled show has no attendance
-- to report. Same columns and grants as before; only the show must be live.
create or replace view public.show_attendance_public_summary with (security_invoker = false) as
select r.show_id,
       count(*)::integer as going_count,
       coalesce(array_agg(p.display_name order by r.updated_at nulls last, r.id)
                  filter (where coalesce(m.share_attendance_names, true)), '{}'::text[]) as shared_names
  from public.rsvps r
  join public.shows sh on sh.id = r.show_id and sh.recycled_at is null
  join public.profiles p on p.id = r.user_id
  left join public.member_preferences m on m.user_id = r.user_id
 where r.status = 'going'
   and r.user_id is not null
   and not exists (select 1 from auth.users u where u.id = r.user_id and u.banned_until > statement_timestamp())
   and not exists (select 1 from private.account_consolidations c
                    where c.secondary_sha256 = encode(sha256(convert_to(r.user_id::text, 'UTF8')), 'hex'))
 group by r.show_id;

-- ====================================================================================================================
-- 7c. A claimed announcement job, a guest count and an account consolidation meet a show in the bin
-- A job that was already claimed when the show was recycled and is retried later must not post it: the claim cancels it and the
-- bot's payload read returns nothing. Setting guests to zero is a delete that the insert guard does not see, so it refuses too.
create or replace function public.claim_show_announcement_jobs(p_limit integer default 5)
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
          and (now() > x.scheduled_for + interval '12 hours' or s.id is null or s.recycled_at is not null or s.date_time <= now()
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

create or replace function public.show_announcement_payload(p_job_id uuid)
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
           private.show_lineup_names(s.show_artists),
           coalesce(a.going_count, 0)::integer, coalesce(a.shared_names, '{}'::text[])
      from public.show_announcement_jobs j
      join public.shows s on s.id = j.show_id and s.recycled_at is null and private.show_announcement_date(s.date_time) = j.event_date
      left join public.show_attendance_public_summary a on a.show_id = s.id
     where j.id = p_job_id and j.status = 'claiming';
end;
$$;

create or replace function public.set_my_guests(p_show_id uuid, p_guests integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_start timestamptz;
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
  select s.date_time into v_start from public.shows s where s.id = p_show_id and s.recycled_at is null;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if v_start < now() - interval '24 hours' then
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
$$;

-- Consolidation moves a retired account's selections, entries and guest counts by inserting them for the kept account. A show in
-- the bin does not block that (the rows come with it and stay hidden). Below is the 20261221100000 definition of the function,
-- unchanged except for the two set_config lines that open and close the exception the insert guard honours. Its grants (none)
-- and comment are kept by CREATE OR REPLACE.
create or replace function private.consolidate_accounts(
  p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text,
  p_adopt_photo boolean default false, p_adopt_bio boolean default false) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_plan    jsonb;
  v_counts  jsonb;
  v_id      uuid;
  v_event   bigint;
  v_b_wins  uuid[];
  v_guests  jsonb;
  v_touched uuid[];
  v_before  jsonb;
  v_after   jsonb;
  v_dropped jsonb;
  b         public.profiles;
begin
  if p_administrator is null or p_administrator in (p_canonical, p_secondary)
     or not exists (select 1 from public.app_admins x where x.user_id = p_administrator) then
    raise exception using errcode = '42501', message = 'Name the administrator doing this. It cannot be either of the two accounts.';
  end if;
  if p_ownership_basis is null or p_ownership_basis not in ('signed_in_to_both', 'requested_from_both_addresses') then
    raise exception using errcode = '22023', message = 'State how common ownership was verified.', hint = 'ownership';
  end if;

  -- Locks, in the order every writer meets them: removals, claims, the award epoch, the accounts, then the rows.
  perform pg_advisory_xact_lock(hashtextextended('show_tracker.member_removal', 0));
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || least(p_canonical, p_secondary)::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || greatest(p_canonical, p_secondary)::text, 0));
  perform 1 from private.badge_input_epoch e where e.singleton for update;
  perform 1 from auth.users u where u.id in (p_canonical, p_secondary) order by u.id for update;
  perform 1 from public.profiles p where p.id in (p_canonical, p_secondary) order by p.id for update;
  perform 1 from public.app_admins x for update;
  -- A change to an existing row takes no lock on the account, so the rows themselves are held too.
  perform 1 from public.member_preferences x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.rsvps x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.rsvp_guests x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_ticket_status x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_ticket_private x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_attendance_selections x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_costs x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.merch_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_artists x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_badges x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.legacy_identities x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_set_picks x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_checklist_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.attendance_reviews x where x.user_id in (p_canonical, p_secondary) for update;

  v_plan := private.consolidation_plan(p_canonical, p_secondary, p_adopt_photo, p_adopt_bio);
  -- Running it again changes nothing and returns what was done.
  if v_plan ->> 'status' = 'already_consolidated' then return v_plan; end if;
  -- A show in the recycling bin does not stop its rows moving: the insert guard honours this setting until the function ends.
  perform set_config('show_tracker.recycled_writes', 'consolidation', true);
  if v_plan ->> 'status' <> 'ok' then
    raise exception using errcode = 'P0002', message = 'These two accounts cannot be consolidated.', hint = v_plan ->> 'status';
  end if;
  if v_plan ->> 'blocked' is not null then
    raise exception using errcode = '23503', message = 'Consolidation is refused: ' || (v_plan ->> 'blocked') || '.', hint = v_plan ->> 'blocked';
  end if;
  if p_digest is distinct from encode(sha256(convert_to(v_plan::text, 'UTF8')), 'hex') then
    raise exception using errcode = 'PT409', message = 'Something changed after the preview. Preview again.', hint = 'stale';
  end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> (v_plan ->> 'confirm_with') then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;

  v_counts := v_plan - array['status', 'blocked', 'confirm_with', 'state', 'offer'];
  insert into private.account_consolidations (canonical_user_id, secondary_sha256, performed_by, ownership_basis, counts)
  values (p_canonical, encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex'), p_administrator, p_ownership_basis, v_counts)
  returning id into v_id;

  -- Rows held by the two accounts before, per table: every one is afterwards on the kept account or in the archive.
  select jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id in (p_canonical, p_secondary)),
      'rsvp_guests', (select count(*) from public.rsvp_guests where user_id in (p_canonical, p_secondary)),
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id in (p_canonical, p_secondary)),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id in (p_canonical, p_secondary)),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id in (p_canonical, p_secondary)),
      'show_costs', (select count(*) from public.show_costs where user_id in (p_canonical, p_secondary)),
      'merch_items', (select count(*) from public.merch_items where user_id in (p_canonical, p_secondary)),
      'user_artists', (select count(*) from public.user_artists where user_id in (p_canonical, p_secondary)),
      'user_badges', (select count(*) from public.user_badges where user_id in (p_canonical, p_secondary)),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id in (p_canonical, p_secondary)),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id in (p_canonical, p_secondary)),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id in (p_canonical, p_secondary)),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id in (p_canonical, p_secondary)))
    into v_before;

  -- The shows where the duplicate has anything, and those where its answer wins (or it is the only one that answered).
  select coalesce(array_agg(distinct s), '{}') into v_touched from (
    select show_id as s from public.rsvps where user_id = p_secondary
    union all select show_id from public.show_ticket_status where user_id = p_secondary
    union all select show_id from public.show_ticket_private where user_id = p_secondary
    union all select show_id from public.show_attendance_selections where user_id = p_secondary) t;
  select coalesce(array_agg(x.show_id), '{}') into v_b_wins from public.rsvps x
    left join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
   where x.user_id = p_secondary and (y.id is null or coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'));

  -- Guest counts (FT-0315), decided now, while both accounts' answers are as they were. For each show the standing answer is the
  -- duplicate's where it wins (v_b_wins) and the kept account's otherwise; a count survives only on a Going answer, and is that
  -- answer's own count, else the other account's. Both accounts' counts are taken off before the answers move (the trigger
  -- on rsvps would otherwise clear them, unrecorded); the chosen ones are put back on the kept account after the answers have moved.
  select coalesce(jsonb_agg(jsonb_build_object('show_id', k.show_id, 'user_id', k.user_id, 'guests', k.guests, 'updated_at', k.updated_at)
                            order by k.show_id), '[]'::jsonb)
    into v_guests
    from (
      select distinct on (g.show_id) g.show_id, g.user_id, g.guests, g.updated_at
        from public.rsvp_guests g
        join public.rsvps r on r.show_id = g.show_id and r.status = 'going'
         and r.user_id = case when g.show_id = any (v_b_wins) then p_secondary else p_canonical end
       where g.user_id in (p_canonical, p_secondary)
       order by g.show_id, (g.user_id = case when g.show_id = any (v_b_wins) then p_secondary else p_canonical end) desc) k;
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvp_guests', case when c.show_id is not null then 'moved' else 'superseded' end,
         case when c.show_id is not null then jsonb_build_object('show_id', g.show_id, 'guests', g.guests) else to_jsonb(g) end
    from public.rsvp_guests g
    left join jsonb_to_recordset(v_guests) as c(show_id uuid, user_id uuid) on c.show_id = g.show_id and c.user_id = g.user_id
   where g.user_id in (p_canonical, p_secondary) and not (c.show_id is not null and g.user_id = p_canonical);
  delete from public.rsvp_guests g where g.user_id in (p_canonical, p_secondary);

  -- Ticket details first: which side "secured" is decided by the statuses as they are now. A secured side wins; otherwise the
  -- more recently changed details, the kept account's on a tie.
  with clash as (
    select x.show_id,
           case when coalesce(sb.status, '') = 'secured' and coalesce(sa.status, '') <> 'secured' then true
                when coalesce(sa.status, '') = 'secured' and coalesce(sb.status, '') <> 'secured' then false
                else x.updated_at > y.updated_at end as b_wins
      from public.show_ticket_private x
      join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical
      left join public.show_ticket_status sa on sa.show_id = x.show_id and sa.user_id = p_canonical
      left join public.show_ticket_status sb on sb.show_id = x.show_id and sb.user_id = p_secondary
     where x.user_id = p_secondary
  ), gone as (
    delete from public.show_ticket_private t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_private', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.show_ticket_private set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_private', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Ticket status: secured beats not yet; equal values keep the kept account's row.
  with clash as (
    select x.show_id, (x.status = 'secured' and y.status <> 'secured') as b_wins
      from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical
     where x.user_id = p_secondary
  ), gone as (
    delete from public.show_ticket_status t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.show_ticket_status set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Attendance choices follow the winning answer. A choice made on only one side is kept whichever answer won.
  with gone as (
    select x.user_id, x.show_id from public.show_attendance_selections x
     where x.user_id in (p_canonical, p_secondary)
       and x.user_id = case when x.show_id = any (v_b_wins) then p_canonical else p_secondary end
       and exists (select 1 from public.show_attendance_selections o where o.show_id = x.show_id
                    and o.user_id = case when x.user_id = p_canonical then p_secondary else p_canonical end)
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_attendance_selections', 'superseded', to_jsonb(x) || jsonb_build_object('entries',
           coalesce((select jsonb_agg(e.entry_id order by e.entry_id) from public.show_attendance_entries e where e.user_id = x.user_id and e.show_id = x.show_id), '[]'::jsonb))
    from gone g join public.show_attendance_selections x on x.user_id = g.user_id and x.show_id = g.show_id;
  delete from public.show_attendance_selections x
   using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'show_attendance_selections' and k.reason = 'superseded'
     and x.user_id = (k.row_data ->> 'user_id')::uuid and x.show_id = (k.row_data ->> 'show_id')::uuid;
  -- Entries point at their selection, so the selection is created for the kept account before they are.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_attendance_selections', 'moved', jsonb_build_object('show_id', x.show_id) from public.show_attendance_selections x where x.user_id = p_secondary;
  insert into public.show_attendance_selections (user_id, show_id, reviewed_revision, updated_at)
  select p_canonical, x.show_id, x.reviewed_revision, x.updated_at from public.show_attendance_selections x where x.user_id = p_secondary;
  insert into public.show_attendance_entries (user_id, show_id, entry_id)
  select p_canonical, e.show_id, e.entry_id from public.show_attendance_entries e where e.user_id = p_secondary;
  delete from public.show_attendance_selections where user_id = p_secondary;

  -- Answers. The loser of a show both answered is archived; a historical one stays as history under its name, a native one goes.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvps', 'superseded', to_jsonb(x) from public.rsvps x
   where x.user_id in (p_canonical, p_secondary)
     and x.user_id = case when x.show_id = any (v_b_wins) then p_canonical else p_secondary end
     and exists (select 1 from public.rsvps o where o.show_id = x.show_id and o.user_id = case when x.user_id = p_canonical then p_secondary else p_canonical end);
  update public.rsvps r set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'rsvps' and k.reason = 'superseded' and r.id = (k.row_data ->> 'id')::uuid and r.name is not null;
  delete from public.rsvps r using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'rsvps' and k.reason = 'superseded' and r.id = (k.row_data ->> 'id')::uuid and r.name is null;
  with moved as (update public.rsvps set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvps', 'moved', jsonb_build_object('id', m.id) from moved m;
  -- The chosen guest counts go back on the kept account's one answer for each show (a Going one, by the choice above).
  insert into public.rsvp_guests (show_id, user_id, guests, updated_at)
  select c.show_id, p_canonical, c.guests, c.updated_at
    from jsonb_to_recordset(v_guests) as c(show_id uuid, guests smallint, updated_at timestamptz);

  -- Not going and a ticket status cannot both stand (the same rule as answering Not going in the app).
  with gone as (
    delete from public.show_ticket_status t using public.rsvps r
     where t.user_id = p_canonical and t.show_id = any (v_touched) and r.user_id = p_canonical and r.show_id = t.show_id and r.status = 'not_going'
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'superseded', to_jsonb(g) from gone g;
  update public.show_ticket_private t set question_state = 'reopened', updated_at = now() from public.rsvps r
   where t.user_id = p_canonical and t.show_id = any (v_touched) and t.question_state <> 'reopened'
     and r.user_id = p_canonical and r.show_id = t.show_id and r.status = 'not_going';

  -- Expenses and merchandise are all kept. Likely double entries are noted for the member, never removed.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_costs', 'possible_duplicate', jsonb_build_object('moved_id', x.id, 'kept_id', y.id)
    from public.show_costs x join public.show_costs y on y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
      and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')
   where x.user_id = p_secondary;
  with moved as (update public.show_costs set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_costs', 'moved', jsonb_build_object('id', m.id) from moved m;
  with moved as (update public.merch_items set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'merch_items', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Followed artists: the earlier follow stands.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_artists', 'superseded', to_jsonb(case when coalesce(x.added_at, 'infinity') < coalesce(y.added_at, 'infinity') then y else x end)
    from public.user_artists x join public.user_artists y on y.user_id = p_canonical and y.artist_id = x.artist_id
   where x.user_id = p_secondary;
  update public.user_artists t set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_artists' and k.reason = 'superseded' and t.id = (k.row_data ->> 'id')::uuid and t.legacy_user_name is not null;
  delete from public.user_artists t using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_artists' and k.reason = 'superseded' and t.id = (k.row_data ->> 'id')::uuid and t.legacy_user_name is null;
  with moved as (update public.user_artists set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_artists', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Awards: the earlier one stands; one the account earned once is never taken away here. Counting awards that rested on the
  -- duplicate are judged by the existing reconciliation, which runs again because its markers are cleared below.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_badges', 'superseded', to_jsonb(case when x.unlocked_at < y.unlocked_at then y else x end)
    from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
      and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0)
   where x.user_id = p_secondary;
  update public.user_badges t set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_badges' and k.reason = 'superseded' and t.legacy_user_name is not null
     and t.user_id = (k.row_data ->> 'user_id')::uuid and t.badge_key = k.row_data ->> 'badge_key'
     and coalesce(t.scope_year, 0) = coalesce((k.row_data ->> 'scope_year')::int, 0);
  delete from public.user_badges t using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_badges' and k.reason = 'superseded' and t.legacy_user_name is null
     and t.user_id = (k.row_data ->> 'user_id')::uuid and t.badge_key = k.row_data ->> 'badge_key'
     and coalesce(t.scope_year, 0) = coalesce((k.row_data ->> 'scope_year')::int, 0);
  with moved as (update public.user_badges set user_id = p_canonical where user_id = p_secondary returning badge_key, scope_year)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_badges', 'moved', jsonb_build_object('badge_key', m.badge_key, 'scope_year', m.scope_year) from moved m;

  with moved as (update public.legacy_identities set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'legacy_identities', 'moved', jsonb_build_object('id', m.id) from moved m;
  delete from private.legacy_reconciliations where user_id in (p_canonical, p_secondary);
  insert into private.history_releases (user_id, legacy_identity_id, released_by, released_at)
  select p_canonical, r.legacy_identity_id, r.released_by, r.released_at from private.history_releases r
   where r.user_id = p_secondary
     and not exists (select 1 from public.legacy_identities li where li.id = r.legacy_identity_id and li.user_id = p_canonical)
  on conflict (user_id, legacy_identity_id) do nothing;
  delete from private.history_releases where user_id = p_secondary;

  -- Event Companion (MIG-067, DR-404). Planned sets and checklists are all kept. A set both accounts planned stays once. A
  -- built-in checklist item both hold, or an own reminder with the same words (ignoring case) for the same show, stays once
  -- as the kept account's row (its earliest, on a tie the lowest id), ticked if either was ticked. Every other row moves,
  -- even past the 20-reminder limit, which applies to adding reminders, not to moving them. Planned sets are never
  -- attendance (DEC-117), so nothing here touches statistics.
  with gone as (
    delete from public.companion_set_picks x using public.companion_set_picks y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.item_id = x.item_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_set_picks', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_set_picks set user_id = p_canonical where user_id = p_secondary returning item_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_set_picks', 'moved', jsonb_build_object('item_id', m.item_id) from moved m;

  with clash as (
    select distinct on (x.id) x.id as b_id, x.done as b_done, y.id as a_id
      from public.companion_checklist_items x
      join public.companion_checklist_items y on y.user_id = p_canonical and y.show_id = x.show_id
       and (case when x.builtin is not null then y.builtin = x.builtin
                 else y.builtin is null and lower(y.label) = lower(x.label) end)
     where x.user_id = p_secondary
     order by x.id, y.created_at, y.id
  ), ticked as (
    update public.companion_checklist_items t set done = true
     where not t.done and t.id in (select c.a_id from clash c where c.b_done)
    returning t.id
  ), gone as (
    delete from public.companion_checklist_items t using clash c where t.id = c.b_id
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_checklist_items', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_checklist_items set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_checklist_items', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Post-show review (FT-0074, MIG-076). A review answer only stops a prompt: it is not attendance and changes none (DEC-117), so
  -- nothing here touches the answers, the selections or statistics. Both accounts are one person, so what either answered stands:
  -- a show reviewed on one side only is moved to the kept account, and where both answered the stronger answer stays (confirmed
  -- over dismissed; the kept account's on a tie). The kept account is therefore never asked again about a show either account
  -- already answered, and never twice about one show. A not yet visible review notification of the duplicate is withdrawn below
  -- with its other waiting notifications; the notification job withdraws the kept account's own once a review row exists.
  with clash as (
    select x.show_id, (x.status = 'confirmed' and y.status = 'dismissed') as b_wins
      from public.attendance_reviews x join public.attendance_reviews y on y.show_id = x.show_id and y.user_id = p_canonical
     where x.user_id = p_secondary
  ), gone as (
    delete from public.attendance_reviews t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'attendance_reviews', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.attendance_reviews set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'attendance_reviews', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Preferences are the kept account's, with three exceptions: the marks that stop old news being shown again carry over
  -- (the introduction, and the account checklist a member hid, FT-0018), and a name-sharing opt-out on either account stays (FT-0305).
  insert into public.member_preferences (user_id) values (p_canonical) on conflict (user_id) do nothing;
  update public.member_preferences t set badges_acknowledged_through = greatest(t.badges_acknowledged_through, o.badges_acknowledged_through),
         introduction_claimed_at = coalesce(t.introduction_claimed_at, o.introduction_claimed_at),
         account_checklist_dismissed_at = coalesce(t.account_checklist_dismissed_at, o.account_checklist_dismissed_at),
         share_attendance_names = t.share_attendance_names and o.share_attendance_names
    from public.member_preferences o where t.user_id = p_canonical and o.user_id = p_secondary;
  insert into public.member_attendance_state as s (user_id, version) values (p_canonical, 1)
  on conflict (user_id) do update set version = s.version + 1;

  -- Profile: the kept account's. The duplicate's username is retired for good.
  select * into b from public.profiles where id = p_secondary;
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data) values (v_id, 'profiles', 'superseded', to_jsonb(b));
  if p_adopt_photo then
    update public.profiles set avatar_url = b.avatar_url where id = p_canonical;
    -- Removing the duplicate later deletes its stored photo: it must no longer name the one now in use.
    update public.profiles set avatar_url = null where id = p_secondary;
  end if;
  if p_adopt_bio then
    update public.profiles set bio = b.bio where id = p_canonical;
  end if;
  update public.profiles set username = null where id = p_secondary and username is not null;
  update public.member_usernames set user_id = null, retired_at = now() where user_id = p_secondary;

  -- Calendar feed (FT-0053): the retired duplicate's subscription link is revoked for good. The duplicate is frozen, which already
  -- ends its feed, but a link must not come back to life if the account is ever thawed. Only a digest is stored: nothing to archive.
  delete from private.calendar_feed_credentials where user_id = p_secondary;

  -- Notifications (FT-0226, FT-0227): the retired duplicate's devices and choices go, and anything still waiting for it is
  -- withdrawn. Devices and pending notifications are never moved to the kept account: a device registered by the duplicate may
  -- be someone else's, and what was waiting was written for that account. The kept account's choices stand. The duplicate's
  -- history of notifications it already received stays with it, unread by anyone, and is not merged.
  delete from public.push_subscriptions where user_id = p_secondary;
  delete from public.notification_preferences where user_id = p_secondary;
  delete from public.notification_settings where user_id = p_secondary;
  update public.notifications set cancelled_at = now()
   where user_id = p_secondary and cancelled_at is null and visible_at > now();
  update public.notification_deliveries set status = 'cancelled', leased_until = null
   where user_id = p_secondary and status in ('pending', 'sending');

  -- Reconciliation. Anything that does not add up undoes the whole consolidation.
  select coalesce(jsonb_object_agg(source, n), '{}') into v_dropped from (
    select source, count(*) as n from private.consolidation_archive k
     where k.consolidation_id = v_id and k.reason = 'superseded' and k.source <> 'profiles' group by source) d;
  select jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_canonical),
      'rsvp_guests', (select count(*) from public.rsvp_guests where user_id = p_canonical),
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id = p_canonical),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id = p_canonical),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_canonical),
      'show_costs', (select count(*) from public.show_costs where user_id = p_canonical),
      'merch_items', (select count(*) from public.merch_items where user_id = p_canonical),
      'user_artists', (select count(*) from public.user_artists where user_id = p_canonical),
      'user_badges', (select count(*) from public.user_badges where user_id = p_canonical),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id = p_canonical),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id = p_canonical),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id = p_canonical),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id = p_canonical))
    into v_after;
  if exists (select 1 from jsonb_each_text(v_before) t
              where t.value::bigint <> (v_after ->> t.key)::bigint + coalesce((v_dropped ->> t.key)::bigint, 0))
     or exists (select 1 from public.rsvps where user_id = p_secondary)
     or exists (select 1 from public.rsvp_guests where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_status where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_private where user_id = p_secondary)
     or exists (select 1 from public.show_attendance_selections where user_id = p_secondary)
     or exists (select 1 from public.show_costs where user_id = p_secondary)
     or exists (select 1 from public.merch_items where user_id = p_secondary)
     or exists (select 1 from public.user_artists where user_id = p_secondary)
     or exists (select 1 from public.user_badges where user_id = p_secondary)
     or exists (select 1 from public.legacy_identities where user_id = p_secondary)
     or exists (select 1 from public.companion_set_picks where user_id = p_secondary)
     or exists (select 1 from public.companion_checklist_items where user_id = p_secondary)
     or exists (select 1 from public.attendance_reviews where user_id = p_secondary)
     or exists (select 1 from public.member_usernames where user_id = p_secondary) then
    raise exception using errcode = 'PT409', hint = 'reconciliation',
      message = 'The rows do not add up after consolidating. Nothing was changed.';
  end if;

  -- A distinct event. Earlier events and their actors are left exactly as they were.
  insert into private.audit_events (actor_kind, actor_id, actor_name, actor_username, actor_is_admin)
  select 'member', p.id, p.display_name, p.username, true from public.profiles p where p.id = p_administrator
  returning id into v_event;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  values (v_event, 'account_consolidation', v_id, 'Duplicate account', null, 'updated', jsonb_build_object(
    'basis', jsonb_build_object('to', p_ownership_basis),
    'accounts', jsonb_build_object('from', encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex'),
                                   'to', encode(sha256(convert_to(p_canonical::text, 'UTF8')), 'hex'))));

  perform set_config('show_tracker.recycled_writes', '', true);
  return jsonb_build_object('status', 'consolidated', 'consolidation_id', v_id, 'counts', v_counts,
    'superseded_rows', v_dropped);
end;
$$;

-- The calendar feed, the notification engine's read functions and the post-show review's read functions each read shows and answers through
-- the definer role, where row-level security does not apply. A show in the bin is left out of every one of them: the calendar link
-- drops it (it returns when restored), no reminder, change notice or review request is created for it, and the audit of who attended
-- does not reveal who was there. The bodies are the latest definitions (20261219150000, 20261220100000, 20261221100000) with the one
-- condition added; CREATE OR REPLACE keeps their grants and comments.
create or replace function public.calendar_feed_events(p_token_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
  -- An unknown, replaced or revoked digest and an inactive account all answer the same: null.
  if v_user is null then
    return null;
  end if;
  update private.calendar_feed_credentials c
     set last_fetched_at = now()
   where c.user_id = v_user
     and (c.last_fetched_at is null or c.last_fetched_at < now() - interval '30 minutes');
  -- An active credential with nothing to show is an empty array, distinguishable from null.
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'title', s.title, 'venue', s.venue, 'city', s.city,
             'date_time', s.date_time, 'time_local', s.time_local
           ) order by s.date_time, s.id)
      from public.rsvps r
      join public.shows s on s.id = r.show_id and s.recycled_at is null
     where r.user_id = v_user
       and r.status = 'going'
       and s.date_time >= ((now() at time zone 'UTC' - interval '12 months') at time zone 'UTC')
  ), '[]'::jsonb);
end;
$$;

create or replace function public.notification_show_audience(p_show uuid)
returns table (user_id uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.user_id, r.status
    from public.rsvps r
    join public.profiles p on p.id = r.user_id
   where r.show_id = p_show and not exists (select 1 from public.shows s where s.id = p_show and s.recycled_at is not null)
     and r.status in ('going', 'maybe') and r.user_id is not null
     and private.account_is_active(r.user_id);
$$;

create or replace function public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
returns table (show_id uuid, title text, date_time timestamp with time zone, venue text, city text, user_id uuid, rsvp_updated_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.title, s.date_time, s.venue, s.city, r.user_id, r.updated_at
    from public.shows s
    join public.rsvps r on r.show_id = s.id
    join public.profiles p on p.id = r.user_id
   where s.recycled_at is null and s.date_time > p_from and s.date_time <= p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$$;

create or replace function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
returns table (show_id uuid, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, r.user_id
    from public.shows s
    join public.rsvps r on r.show_id = s.id
   where s.recycled_at is null and s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
     and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$$;

create or replace function public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone)
returns table (show_id uuid, title text, date_time timestamp with time zone, venue text, city text, series_id uuid, schedule jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.title, s.date_time, s.venue, s.city, s.series_id,
         coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at)
                     from public.show_schedule_items i where i.show_id = s.id), '[]'::jsonb)
    from public.shows s
   where s.recycled_at is null and s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and exists (select 1 from public.rsvps r
                  where r.show_id = s.id and r.status = 'going' and r.user_id is not null and private.account_is_active(r.user_id)
                    and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id))
   order by s.date_time, s.id
   limit 2000;
$$;

create or replace function public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone)
returns table (show_id uuid, title text, date_time timestamp with time zone, venue text, city text, series_id uuid, schedule jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.title, s.date_time, s.venue, s.city, s.series_id,
         coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at)
                     from public.show_schedule_items i where i.show_id = s.id), '[]'::jsonb)
    from public.shows s
   where s.recycled_at is null and s.series_id = any (coalesce(p_series, '{}'::uuid[])) and cardinality(coalesce(p_series, '{}'::uuid[])) <= 50
     and s.date_time >= p_from - interval '10 days' and s.date_time < p_to + interval '30 days' and p_to - p_from <= interval '14 days'
   order by s.date_time, s.id
   limit 2000;
$$;

create or replace function public.attendance_overrides(p_show_ids uuid[])
returns table (show_id uuid, user_id uuid, entry_ids uuid[])
language sql stable security definer set search_path = ''
as $$
  with chosen as (
    select s.show_id, s.user_id
      from public.show_attendance_selections s
      join public.shows sh on sh.id = s.show_id and sh.date_time < now() and sh.recycled_at is null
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
$$;

-- A group is never deleted while a show in the bin belongs to it: deleting it would set the show's group to none, and restoring
-- the show would not put it back. (Live shows keep the earlier behaviour: they stay and leave the group.) The administrator
-- restores or deletes those shows first.
create function private.guard_series_with_recycled_shows()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.shows s where s.series_id = old.id and s.recycled_at is not null) then
    raise exception using errcode = '23503', message = 'A show in the recycling bin still belongs to this group.';
  end if;
  return old;
end;
$$;
create trigger show_series_guard_recycled before delete on public.show_series
  for each row execute function private.guard_series_with_recycled_shows();

-- 8. Privileges (least privilege: nothing is granted to anon or service_role)
-- ====================================================================================================================
revoke all on function private.show_is_recycled(uuid), private.guard_show_removal(), private.refuse_recycled_show_reference(), private.skip_recycled_show_job(),
  private.sync_show_recycling(), private.audit_show_note(uuid, jsonb), private.show_dependency_counts(uuid[]),
  private.recycling_ids(uuid[]), private.recycle_show_rows(uuid[], text, uuid), private.guard_series_with_recycled_shows() from public, anon, authenticated, service_role;
revoke all on function public.admin_show_recycle_preview(uuid[]), public.recycle_shows(uuid[], text),
  public.restore_recycled_shows(uuid[]), public.purge_recycled_shows(uuid[]), public.admin_recycled_shows(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_show_recycle_preview(uuid[]), public.recycle_shows(uuid[], text),
  public.restore_recycled_shows(uuid[]), public.purge_recycled_shows(uuid[]), public.admin_recycled_shows(jsonb)
  to authenticated;

-- The restrictive policies call this helper as the signed-in role.
grant execute on function private.show_is_recycled(uuid) to authenticated;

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
