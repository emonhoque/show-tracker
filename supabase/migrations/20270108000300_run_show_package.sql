-- V2.2.5 (DEC-946, DEC-951): one import of an AI show package, in one transaction or not at all.
--
-- public.run_show_package replaces public.run_show_import for the new importer. It creates and changes venues, artists and groups through
-- private.apply_directory_change, creates shows and changes existing ones through public.save_show_details, adds doors and other timetable entries, and
-- adds the presales the administrator chose through public.save_show_presale. All checks of those functions apply.
--
-- p_batch:
--   venues, artists, groups: [{ "key", "id"?, "expected"?, "set"? }]   no id: created from "set"; id without "set": only used
--   shows:   [{ "import_id", "date", "show", "venue", "zone", "group", "poster", "lineup": [{ "artist", "name", "position", "set_tag", "b2b_group" }],
--               "sets": [{ "slot", "starts_at", "ends_at", "stage" }], "schedule": [{ "kind", "label", "starts_at", "ends_at", "stage" }],
--               "presales": [{ "type", "starts_at", "time_zone", "provider", "link", "code" }], "separate" }]
--   updates: [{ "import_id", "id", "match", "zone", "revision", "expected", "set", "poster",
--               "lineup": [… and "distinct"], "sets": [{ "entry_id" | "added", … }], "schedule", "presales" }]
--
-- Never overwritten: every replaced value carries the one seen in the review, and another value by now refuses the whole import. Never deleted: a lineup
-- only grows, a set time is only added where there is none unless the seen one is named, doors are only added where there are none. The lineup and timetable
-- of a show that has started stay as they are.
--
-- SECURITY INVOKER; administrators only. Compatibility: additive. run_show_import and its functions stay for the previous application.
-- Rollback: drop function public.run_show_package(uuid, text, jsonb); drop function private.add_import_extras(uuid, jsonb, jsonb);
begin;

-- Doors, other timetable entries and presales of one show in an import.
create function private.add_import_extras(p_show_id uuid, p_schedule jsonb, p_presales jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_show public.shows;
  v_item jsonb;
  v_label text;
  v_stage text;
  v_starts timestamp with time zone;
  v_ends timestamp with time zone;
begin
  select * into v_show from public.shows s where s.id = p_show_id for no key update;
  for v_item in select e.value from jsonb_array_elements(coalesce(nullif(p_schedule, 'null'::jsonb), '[]'::jsonb)) e loop
    v_label := btrim(coalesce(v_item ->> 'label', ''));
    v_stage := nullif(btrim(coalesce(v_item ->> 'stage', '')), '');
    v_starts := (v_item ->> 'starts_at')::timestamp with time zone;
    v_ends := nullif(v_item ->> 'ends_at', '')::timestamp with time zone;
    if coalesce(v_item ->> 'kind', '') not in ('doors', 'other') or char_length(v_label) not between 1 and 200 or char_length(v_stage) > 80 or v_starts is null then
      raise exception using errcode = '22023', message = format('%s: a timetable entry is not valid.', v_show.title);
    end if;
    if v_starts < v_show.date_time - interval '24 hours' or v_starts > v_show.date_time + interval '36 hours'
       or v_ends <= v_starts or v_ends - v_starts > interval '24 hours' then
      raise exception using errcode = '22023', message = format('%s: "%s" must be within a day of the show and end after it starts.', v_show.title, v_label);
    end if;
    if exists (select 1 from public.show_schedule_items i where i.show_id = p_show_id and i.kind = v_item ->> 'kind'
                and (i.kind = 'doors' or (lower(i.label) = lower(v_label) and i.starts_at = v_starts))) then
      raise exception using errcode = 'PT409', message = format('The timetable of "%s" changed. Check the package again. Nothing was imported.', v_show.title);
    end if;
    insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at, ends_at)
    values (p_show_id, v_item ->> 'kind', v_label, null, v_stage, v_starts, v_ends);
  end loop;
  if (select count(*) from public.show_schedule_items i where i.show_id = p_show_id) > 300 then
    raise exception using errcode = '22023', message = 'A schedule can list at most 300 entries.';
  end if;

  for v_item in select e.value from jsonb_array_elements(coalesce(nullif(p_presales, 'null'::jsonb), '[]'::jsonb)) e loop
    if exists (select 1 from public.list_show_presales(p_show_id) p where p.cancelled_at is null
                and p.starts_at = (v_item ->> 'starts_at')::timestamp with time zone and lower(p.provider) = lower(btrim(v_item ->> 'provider'))) then
      raise exception using errcode = 'PT409', message = format('"%s" already has one of these presales. Check the package again. Nothing was imported.', v_show.title);
    end if;
    perform public.save_show_presale(p_show_id, null, v_item ->> 'type', (v_item ->> 'starts_at')::timestamp with time zone, v_item ->> 'time_zone',
      v_item ->> 'provider', v_item ->> 'link', v_item ->> 'code');
  end loop;
end;
$$;
revoke all on function private.add_import_extras(uuid, jsonb, jsonb) from public, anon, service_role;
grant execute on function private.add_import_extras(uuid, jsonb, jsonb) to authenticated;

create function public.run_show_package(p_id uuid, p_digest text, p_batch jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_op jsonb;
  v_kind text;
  v_item jsonb;
  v_entry jsonb;
  v_ids jsonb := '{"venues": {}, "artists": {}, "groups": {}}'::jsonb;
  v_new jsonb := '{"venues": 0, "artists": 0, "groups": 0}'::jsonb;
  v_details integer := 0;
  v_id uuid;
  v_venue public.venues;
  v_date date;
  v_lineup jsonb;
  v_sets jsonb;
  v_keys text[];
  v_artist uuid;
  v_existing record;
  v_duplicate text;
  v_created jsonb := '{}'::jsonb;
  v_poster text;
  v_posters text[] := '{}';
  v_row public.shows;
  v_match jsonb;
  v_set jsonb;
  v_count integer;
  v_b2b integer;
  v_shows jsonb := '[]'::jsonb;
  v_updated integer := 0;
  v_presales integer := 0;
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if p_digest is null or p_batch is null or jsonb_typeof(p_batch) <> 'object' or jsonb_typeof(p_batch -> 'shows') is distinct from 'array' or jsonb_typeof(p_batch -> 'updates') is distinct from 'array'
     or jsonb_array_length(p_batch -> 'shows') + jsonb_array_length(p_batch -> 'updates') not between 1 and 100 then
    raise exception using errcode = '22023', message = 'The import has no shows or too many.';
  end if;

  -- One import at a time, shared with the directory imports; then the operation itself, locked until commit.
  perform pg_advisory_xact_lock(4170171);
  v_op := private.claim_show_import(p_id, p_digest);
  if v_op ->> 'status' = 'completed' then
    return (v_op -> 'result') || jsonb_build_object('replayed', true);
  end if;
  perform private.lock_checked_show_write();

  foreach v_kind in array array['venues', 'artists', 'groups'] loop
    for v_item in select value from jsonb_array_elements(coalesce(p_batch -> v_kind, '[]'::jsonb)) loop
      v_id := nullif(v_item ->> 'id', '')::uuid;
      if v_id is null or coalesce(nullif(v_item -> 'set', 'null'::jsonb), '{}'::jsonb) <> '{}'::jsonb then
        v_artist := private.apply_directory_change(v_kind, v_id, v_item -> 'expected', v_item -> 'set');
        if v_id is null then v_new := jsonb_set(v_new, array[v_kind], to_jsonb((v_new ->> v_kind)::integer + 1));
        else v_details := v_details + 1; end if;
        v_id := v_artist;
      elsif not (case v_kind when 'venues' then exists (select 1 from public.venues v where v.id = v_id)
                             when 'artists' then exists (select 1 from public.artists a where a.id = v_id)
                             else exists (select 1 from public.show_series g where g.id = v_id) end) then
        raise exception using errcode = 'PT409', message = 'A venue, artist or group chosen for this import no longer exists. Check the package again. Nothing was imported.';
      end if;
      v_ids := jsonb_set(v_ids, array[v_kind, v_item ->> 'key'], to_jsonb(v_id));
    end loop;
  end loop;

  if exists (select 1 from (select value from jsonb_array_elements(p_batch -> 'shows') union all select value from jsonb_array_elements(p_batch -> 'updates')) s,
               lateral jsonb_array_elements(coalesce(s.value -> 'lineup', '[]'::jsonb)) l
              where l.value ->> 'artist' is not null and not (v_ids -> 'artists' ? (l.value ->> 'artist'))) then
    raise exception using errcode = '22023', message = 'A show in this import names an artist that is not part of it.';
  end if;

  -- New shows, in package order. Each one is checked against every show of its day, including the ones created just before it.
  for v_item in select value from jsonb_array_elements(p_batch -> 'shows') loop
    v_date := (v_item ->> 'date')::date;
    select * into v_venue from public.venues v where v.id = (v_ids -> 'venues' ->> (v_item ->> 'venue'))::uuid;
    if not found then
      raise exception using errcode = '22023', message = 'A show in this import has no venue.';
    end if;
    if (v_venue.name, v_venue.city) is distinct from (v_item -> 'show' ->> 'venue', v_item -> 'show' ->> 'city') or v_venue.time_zone is distinct from (v_item ->> 'zone') then
      raise exception using errcode = 'PT409', message = format('%s changed. Check the package again. Nothing was imported.', v_venue.name);
    end if;
    if v_item ->> 'group' is not null and not (v_ids -> 'groups' ? (v_item ->> 'group')) then
      raise exception using errcode = '22023', message = 'A show in this import names a group that is not part of it.';
    end if;

    v_lineup := '[]'::jsonb;
    v_keys := '{}';
    for v_entry in select value from jsonb_array_elements(coalesce(v_item -> 'lineup', '[]'::jsonb)) loop
      v_artist := (v_ids -> 'artists' ->> (v_entry ->> 'artist'))::uuid;
      v_lineup := v_lineup || jsonb_build_array(jsonb_build_object('name', v_entry ->> 'name', 'position', v_entry ->> 'position', 'artist_id', v_artist,
        'set_tag', v_entry ->> 'set_tag', 'b2b_group', v_entry -> 'b2b_group'));
      v_keys := v_keys || ('n:' || private.import_name_key(v_entry ->> 'name')) || case when v_artist is not null then array['a:' || v_artist] else '{}' end;
    end loop;

    for v_existing in
      select s.id, s.title, s.time_local, s.venue_id, s.venue, s.city,
             (select coalesce(array_agg(k), '{}') from (
                select 'n:' || private.import_name_key(l.billed_name) k from public.show_lineup l where l.show_id = s.id
                union all select 'a:' || l.artist_id from public.show_lineup l where l.show_id = s.id and l.artist_id is not null) keys) as artist_keys
        from public.shows s
       where s.recycled_at is null
         and s.date_time >= (v_date::timestamp at time zone 'America/New_York') and s.date_time < ((v_date + 1)::timestamp at time zone 'America/New_York')
    loop
      v_duplicate := private.import_duplicate_kind(v_item -> 'show' ->> 'title', v_item -> 'show' ->> 'time_local', v_venue.id, v_venue.name, v_venue.city, v_keys,
        v_existing.title, v_existing.time_local, v_existing.venue_id, v_existing.venue, v_existing.city, v_existing.artist_keys);
      if v_duplicate = 'confirmed' then
        raise exception using errcode = 'PT409', message = format('"%s" on %s already exists in Show Tracker. Nothing was imported.', v_item -> 'show' ->> 'title', v_date);
      end if;
      if v_duplicate = 'possible' and not (coalesce(v_item -> 'separate', '[]'::jsonb) ? v_existing.id::text)
         and not coalesce(coalesce(v_item -> 'separate', '[]'::jsonb) ? ('pkg:' || (v_created ->> v_existing.id::text)), false) then
        raise exception using errcode = 'PT409', message = format('"%s" on %s may duplicate "%s". Review it again. Nothing was imported.', v_item -> 'show' ->> 'title', v_date, v_existing.title);
      end if;
    end loop;

    v_poster := null;
    if v_item ->> 'poster' is not null then
      v_poster := v_op -> 'posters' ->> (v_item ->> 'poster');
      if v_poster is null then raise exception using errcode = '22023', message = 'A poster for this import was not uploaded. Try again.'; end if;
      if not (v_poster = any (v_posters)) then v_posters := v_posters || v_poster; end if;
    end if;

    v_row := public.save_show_details(null, (v_item -> 'show') || jsonb_build_object('venue_id', v_venue.id, 'series_id', v_ids -> 'groups' ->> (v_item ->> 'group'), 'poster_url', v_poster),
      v_lineup, null, null, coalesce(v_item -> 'sets', '[]'::jsonb), null);
    perform private.add_import_extras(v_row.id, v_item -> 'schedule', v_item -> 'presales');
    v_presales := v_presales + jsonb_array_length(coalesce(v_item -> 'presales', '[]'::jsonb));
    v_created := v_created || jsonb_build_object(v_row.id::text, v_item ->> 'import_id');
    v_shows := v_shows || jsonb_build_array(jsonb_build_object('import_id', v_item ->> 'import_id', 'id', v_row.id, 'slug', v_row.slug,
      'title', v_row.title, 'date_time', v_row.date_time, 'poster', v_poster is not null));
  end loop;

  -- Shows that exist.
  for v_item in select value from jsonb_array_elements(p_batch -> 'updates') loop
    v_id := (v_item ->> 'id')::uuid;
    select * into v_row from public.shows s where s.id = v_id and s.recycled_at is null for no key update;
    if not found then raise exception using errcode = 'PT409', message = 'A show to update no longer exists. Check the package again. Nothing was imported.'; end if;
    v_match := v_item -> 'match';
    if (v_row.title, v_row.date_time, v_row.time_local, v_row.venue, v_row.city, v_row.venue_id, v_row.series_id)
       is distinct from (v_match ->> 'title', (v_match ->> 'date_time')::timestamptz, v_match ->> 'time_local',
                         v_match ->> 'venue', v_match ->> 'city', (v_match ->> 'venue_id')::uuid, (v_match ->> 'series_id')::uuid)
       or (select v.time_zone from public.venues v where v.id = v_row.venue_id) is distinct from (v_item ->> 'zone') then
      raise exception using errcode = 'PT409', message = format('"%s" changed. Check the package again. Nothing was imported.', v_row.title);
    end if;
    v_set := coalesce(nullif(v_item -> 'set', 'null'::jsonb), '{}'::jsonb);
    if v_set - array['ticket_url', 'ticket_provider', 'google_photos_url'] <> '{}'::jsonb then
      raise exception using errcode = '22023', message = 'An import cannot change the title, date, venue or city of a show.';
    end if;
    if v_item ->> 'poster' is not null then
      v_poster := v_op -> 'posters' ->> (v_item ->> 'poster');
      if v_poster is null then raise exception using errcode = '22023', message = 'A poster for this import was not uploaded. Try again.'; end if;
      if not (v_poster = any (v_posters)) then v_posters := v_posters || v_poster; end if;
      v_set := v_set || jsonb_build_object('poster_url', v_poster);
    end if;
    -- The ticket link and its provider belong together: both must be the ones seen when either changes.
    perform private.check_import_expected(v_row.title, to_jsonb(v_row), v_item -> 'expected',
      v_set || case when v_set ?| array['ticket_url', 'ticket_provider'] then '{"ticket_url": null, "ticket_provider": null}'::jsonb else '{}'::jsonb end);

    if v_row.date_time <= now() and jsonb_array_length(coalesce(v_item -> 'lineup', '[]'::jsonb)) + jsonb_array_length(coalesce(v_item -> 'sets', '[]'::jsonb))
         + jsonb_array_length(coalesce(v_item -> 'schedule', '[]'::jsonb)) + jsonb_array_length(coalesce(v_item -> 'presales', '[]'::jsonb)) > 0 then
      raise exception using errcode = 'PT409', message = format('"%s" has started. An import does not change its lineup or timetable. Nothing was imported.', v_row.title);
    end if;
    if v_row.lineup_revision is distinct from (v_item ->> 'revision')::integer then
      raise exception using errcode = 'PT409', message = format('The lineup of "%s" changed. Check the package again. Nothing was imported.', v_row.title);
    end if;

    v_lineup := null;
    select count(*), coalesce(max(l.b2b_group), 0) into v_count, v_b2b from public.show_lineup l where l.show_id = v_id;
    if jsonb_array_length(coalesce(v_item -> 'lineup', '[]'::jsonb)) > 0 then
      for v_entry in select value from jsonb_array_elements(v_item -> 'lineup') loop
        v_artist := (v_ids -> 'artists' ->> (v_entry ->> 'artist'))::uuid;
        if exists (select 1 from public.show_lineup l where l.show_id = v_id and (l.artist_id = v_artist
             or (private.import_name_key(l.billed_name) = private.import_name_key(v_entry ->> 'name')
                 and (l.artist_id is null or v_artist is null or not coalesce((v_entry ->> 'distinct')::boolean, false))))) then
          raise exception using errcode = 'PT409', message = format('"%s" already bills %s. Check the package again. Nothing was imported.', v_row.title, v_entry ->> 'name');
        end if;
      end loop;
      -- The saved entries stay exactly as they are; the new ones follow.
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entry_id', l.id, 'name', l.billed_name, 'position', coalesce(l.billing, 'Support'), 'artist_id', l.artist_id,
                 'set_tag', l.set_tag, 'b2b_group', l.b2b_group)
               || case when l.artist_id is null then jsonb_build_object('spotify_id', b.value ->> 'spotify_id', 'spotify_url', b.value ->> 'spotify_url', 'image_url', b.value ->> 'image_url')
                       else '{}'::jsonb end) order by l.slot)
        into v_lineup
        from public.show_lineup l left join lateral (select e.value from jsonb_array_elements(coalesce(nullif(v_row.show_artists, 'null'::jsonb), '[]'::jsonb)) e
                                                      where e.value ->> 'entry_id' = l.id::text limit 1) b on true
       where l.show_id = v_id;
      select coalesce(v_lineup, '[]'::jsonb) || jsonb_agg(jsonb_build_object('name', e.value ->> 'name', 'position', e.value ->> 'position',
               'artist_id', v_ids -> 'artists' ->> (e.value ->> 'artist'), 'set_tag', e.value ->> 'set_tag',
               'b2b_group', (e.value ->> 'b2b_group')::integer + v_b2b) order by e.ordinality)
        into v_lineup from jsonb_array_elements(v_item -> 'lineup') with ordinality e;
    end if;
    select coalesce(jsonb_agg(e.value - 'added' || jsonb_build_object('slot', case when e.value ->> 'added' is not null then v_count + (e.value ->> 'added')::integer
             else (select count(*) from public.show_lineup l join public.show_lineup own on own.id = (e.value ->> 'entry_id')::uuid and own.show_id = v_id
                    where l.show_id = v_id and l.slot < own.slot) end) order by e.ordinality), '[]'::jsonb)
      into v_sets from jsonb_array_elements(coalesce(v_item -> 'sets', '[]'::jsonb)) with ordinality e;

    v_row := public.save_show_details(v_id, v_set, v_lineup, case when v_lineup is not null then v_row.lineup_revision end,
      jsonb_build_object('ticket_url', v_row.ticket_url, 'ticket_provider', v_row.ticket_provider, 'poster_url', v_row.poster_url), v_sets, null);
    perform private.add_import_extras(v_id, v_item -> 'schedule', v_item -> 'presales');
    v_presales := v_presales + jsonb_array_length(coalesce(v_item -> 'presales', '[]'::jsonb));
    v_updated := v_updated + 1;
    v_shows := v_shows || jsonb_build_array(jsonb_build_object('import_id', v_item ->> 'import_id', 'id', v_id, 'slug', v_row.slug,
      'title', v_row.title, 'date_time', v_row.date_time, 'poster', v_row.poster_url is not null, 'updated', true));
  end loop;

  v_result := jsonb_build_object('status', 'completed', 'operation', p_id, 'shows', v_shows,
    'counts', v_new || jsonb_build_object('shows', jsonb_array_length(p_batch -> 'shows'), 'updated', v_updated, 'details', v_details,
      'presales', v_presales, 'posters', cardinality(v_posters)));
  perform private.complete_show_import(p_id, v_result);
  return v_result;
end;
$$;
comment on function public.run_show_package(uuid, text, jsonb) is
  'Administrators: imports the approved shows of a package with their venues, artists, groups, lineups, set times, timetables and chosen presales, and the approved additions to existing shows, in one transaction (V2.2.5). Never deletes, and never replaces a value the review did not show.';
revoke all on function public.run_show_package(uuid, text, jsonb) from public, anon, service_role;
grant execute on function public.run_show_package(uuid, text, jsonb) to authenticated;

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
