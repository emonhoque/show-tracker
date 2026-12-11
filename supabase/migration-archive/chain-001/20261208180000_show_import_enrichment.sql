-- MAINT-17B (MIG-046, DEC-288): mixed imports, upcoming-only lineup append and checked Edit Show saves.
-- MIG-045's installed file, create-only callers and receipt shape are preserved. Operations bind the approved
-- normalized mixed plan; the existing invoker transaction applies it and the existing audit/receipt finishes it.
begin;

alter table private.show_imports add column approved_plan jsonb;

-- Follow the statement triggers' lock order (badge write fence, then show row). This takes the existing lock
-- without advancing the badge input epoch. The actual write continues to use the existing triggers.
create function private.lock_checked_show_write() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can save a show.';
  end if;
  perform 1 from private.badge_input_epoch where singleton for update;
end;
$$;

create function public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb)
returns public.shows
language plpgsql security invoker set search_path = '' as $$
declare
  v_current jsonb;
  v_key text;
begin
  perform private.lock_checked_show_write();
  select to_jsonb(s) into v_current from public.shows s where s.id = p_show_id for no key update;
  if not found then raise exception using errcode = 'P0002', message = 'Show not found.'; end if;
  foreach v_key in array array['ticket_url', 'ticket_provider', 'poster_url'] loop
    if p_show ? v_key and (p_show -> v_key) is distinct from (v_current -> v_key)
       and ((p_expected -> v_key) is distinct from (v_current -> v_key)
         or (v_key in ('ticket_url', 'ticket_provider') and
           ((p_expected -> 'ticket_url') is distinct from (v_current -> 'ticket_url')
             or (p_expected -> 'ticket_provider') is distinct from (v_current -> 'ticket_provider')))) then
      raise exception using errcode = 'PT409', message = 'The ticket information or poster changed. Reload the show before replacing it.',
        detail = 'show_details_changed';
    end if;
  end loop;
  return public.save_show(p_show_id, p_show, p_lineup, p_lineup_revision);
end;
$$;

-- An append uses stable IDs and the next revision. Do not pass the existing lineup through the full replacement
-- writer: that path refreshes old billing JSON and may renumber legacy slots.
create function private.append_show_import_lineup(p_id uuid, p_lineup jsonb, p_revision integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_show public.shows;
  v_billing jsonb;
  v_slot integer;
  v_entry jsonb;
  v_artist public.artists;
  v_artist_id uuid;
  v_name text;
  v_position text;
  v_element jsonb;
  v_entry_id uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import show lineups.';
  end if;
  perform private.lock_checked_show_write();
  select * into v_show from public.shows where id = p_id for no key update;
  if not found then raise exception using errcode = 'PT409', message = 'An existing show no longer exists.'; end if;
  if v_show.date_time <= clock_timestamp() then
    raise exception using errcode = 'PT409', message = format('"%s" has started. Bulk Import can add artists only to upcoming shows.', v_show.title);
  end if;
  if v_show.lineup_revision is distinct from p_revision then
    raise exception using errcode = 'PT409', message = format('The lineup for "%s" changed. Check the package again.', v_show.title);
  end if;
  if jsonb_typeof(p_lineup) is distinct from 'array' or jsonb_array_length(p_lineup) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'An update must add between 1 and 50 lineup entries.';
  end if;
  v_billing := coalesce(nullif(v_show.show_artists, 'null'::jsonb), '[]'::jsonb);
  if jsonb_typeof(v_billing) <> 'array'
     or exists (select 1 from public.show_lineup l where l.show_id = p_id
                and (v_billing -> l.slot ->> 'entry_id') is distinct from l.id::text)
     or exists (select 1 from jsonb_array_elements(v_billing) with ordinality e
        where (coalesce(e.value ->> 'entry_id', '') <> '' or btrim(coalesce(e.value ->> 'artist', '')) <> '')
          and not exists (select 1 from public.show_lineup l where l.show_id = p_id and l.slot = e.ordinality - 1
                          and l.id::text = (e.value ->> 'entry_id'))) then
    raise exception using errcode = 'PT409', message = format('The saved lineup for "%s" must be checked in Edit Show before importing additions.', v_show.title);
  end if;
  v_slot := jsonb_array_length(v_billing);
  if v_slot + jsonb_array_length(p_lineup) > 200 then
    raise exception using errcode = '22023', message = 'A lineup can list at most 200 artists.';
  end if;

  for v_entry in select value from jsonb_array_elements(p_lineup) loop
    v_name := btrim(coalesce(v_entry ->> 'name', ''));
    v_position := v_entry ->> 'position';
    if char_length(v_name) not between 1 and 200 or coalesce(v_position, '') not in ('Headliner', 'Support', 'Local') then
      raise exception using errcode = '22023', message = 'Every lineup addition needs a valid billed name and billing.';
    end if;
    v_artist_id := (v_entry ->> 'artist_id')::uuid;
    if exists (select 1 from public.show_lineup l where l.show_id = p_id and (
      l.artist_id = v_artist_id or
      (private.artist_name_key(l.billed_name) collate "C" = private.artist_name_key(v_name) collate "C"
        and (l.artist_id is null or v_artist_id is null or not coalesce((v_entry ->> 'distinct')::boolean, false))))) then
      raise exception using errcode = 'PT409', message = format('"%s" already bills this artist or has a conflicting billed name.', v_show.title);
    end if;
    v_element := jsonb_build_object('artist', v_name, 'position', v_position, 'spotify_id', '', 'spotify_url', '');
    if v_artist_id is not null then
      select * into v_artist from public.artists where id = v_artist_id;
      if not found then raise exception using errcode = '23503', message = 'An artist in this lineup no longer exists.'; end if;
      v_element := v_element || jsonb_build_object('artist_id', v_artist.id, 'spotify_id', coalesce(v_artist.spotify_id, ''),
        'spotify_url', coalesce(v_artist.spotify_url, ''));
      if v_artist.image_url is not null then v_element := v_element || jsonb_build_object('image_url', v_artist.image_url); end if;
    end if;
    insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id, added_revision)
      values (p_id, v_slot, v_name, v_position, v_artist_id, v_show.lineup_revision + 1) returning id into v_entry_id;
    v_billing := v_billing || jsonb_build_array(v_element || jsonb_build_object('entry_id', v_entry_id));
    v_slot := v_slot + 1;
  end loop;
  update public.shows set show_artists = v_billing, lineup_revision = v_show.lineup_revision + 1 where id = p_id;
end;
$$;

create function public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_op private.show_imports;
  v_digest text;
  v_size integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if p_id is null or octet_length(p_batch::text) > 4000000
     or jsonb_typeof(p_batch -> 'shows') is distinct from 'array'
     or jsonb_typeof(p_batch -> 'updates') is distinct from 'array'
     or jsonb_typeof(p_batch -> 'artists') is distinct from 'array' or jsonb_array_length(p_batch -> 'artists') > 500
     or jsonb_typeof(p_batch -> 'venues') is distinct from 'array' or jsonb_array_length(p_batch -> 'venues') > 100
     or jsonb_typeof(p_batch -> 'groups') is distinct from 'array' or jsonb_array_length(p_batch -> 'groups') > 50 then
    raise exception using errcode = '22023', message = 'The approved import plan is invalid.';
  end if;
  v_size := jsonb_array_length(p_batch -> 'shows') + jsonb_array_length(p_batch -> 'updates');
  if v_size not between 1 and 100 or jsonb_array_length(p_batch -> 'updates') < 1
     or cardinality(coalesce(p_posters, '{}')) > 100
     or exists (select 1 from unnest(coalesce(p_posters, '{}')) h where h is null or h !~ '^[0-9a-f]{64}$')
     or exists (select 1 from jsonb_array_elements(p_batch -> 'updates') u group by (u ->> 'id')::uuid having count(*) > 1)
     or exists (select 1 from jsonb_array_elements(p_batch -> 'updates') u where
        (u ->> 'id') is null or jsonb_typeof(u -> 'match') is distinct from 'object'
        or jsonb_typeof(u -> 'expected') is distinct from 'object'
        or jsonb_typeof(u -> 'lineup') is distinct from 'array'
        or jsonb_array_length(u -> 'lineup') > 50
        or jsonb_typeof(u -> 'patch') is distinct from 'object'
        or (u -> 'patch') - array['ticket_url', 'ticket_provider'] <> '{}'::jsonb
        or ((u -> 'patch') ?| array['ticket_url', 'ticket_provider']
            and not ((u -> 'expected') ?& array['ticket_url', 'ticket_provider']))
        or (u ->> 'poster' is not null and ((u ->> 'poster') !~ '^[0-9a-f]{64}$'
            or not ((u ->> 'poster') = any(coalesce(p_posters, '{}'))) or not ((u -> 'expected') ? 'poster_url')))) then
    raise exception using errcode = '22023', message = 'The approved import plan is invalid.';
  end if;

  v_digest := encode(sha256(convert_to(jsonb_build_array('mixed', auth.uid(), p_batch)::text, 'UTF8')), 'hex');
  insert into private.show_imports (id, created_by, batch_digest, show_count, expected_posters, approved_plan)
    values (p_id, auth.uid(), v_digest, v_size, coalesce(p_posters, '{}'), p_batch) on conflict (id) do nothing;
  select * into v_op from private.show_imports where id = p_id for update;
  if v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.batch_digest <> v_digest then
    raise exception using errcode = 'PT409', message = 'Start a new operation for the revised import.';
  end if;
  if v_op.status <> 'completed' then
    select * into v_op from private.show_imports where batch_digest = v_digest and created_by = auth.uid() and status = 'completed';
    if not found then select * into v_op from private.show_imports where id = p_id; end if;
  end if;
  return jsonb_build_object('status', v_op.status, 'id', v_op.id, 'posters', v_op.posters, 'result', v_op.result);
end;
$$;

create or replace function public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[])
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_op private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if p_id is null or coalesce(p_digest, '') !~ '^[0-9a-f]{64}$' or p_show_count is null or p_show_count not between 1 and 100
     or cardinality(coalesce(p_posters, '{}')) > 100
     or exists (select 1 from unnest(coalesce(p_posters, '{}')) h where h is null or h !~ '^[0-9a-f]{64}$') then
    raise exception using errcode = '22023', message = 'The import request is not valid.';
  end if;

  select * into v_op from private.show_imports i where i.batch_digest = p_digest and i.status = 'completed';
  if found then
    return jsonb_build_object('status', 'completed', 'id', v_op.id, 'result', v_op.result, 'completed_at', v_op.completed_at);
  end if;

  insert into private.show_imports (id, created_by, batch_digest, show_count, expected_posters)
    values (p_id, auth.uid(), p_digest, p_show_count, coalesce(p_posters, '{}'))
    on conflict (id) do nothing;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if v_op.created_by <> auth.uid() then
    raise exception using errcode = '42501', message = 'This import belongs to another administrator.';
  end if;
  if v_op.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'id', v_op.id, 'result', v_op.result, 'completed_at', v_op.completed_at);
  end if;
  if v_op.approved_plan is not null then
    raise exception using errcode = 'PT409', message = 'Start a new operation for the revised import.';
  end if;
  -- A pending operation restarted after the review changed takes the new batch; posters already stored stay recorded.
  update private.show_imports i set batch_digest = p_digest, show_count = p_show_count, expected_posters = coalesce(p_posters, '{}')
   where i.id = p_id
   returning * into v_op;
  return jsonb_build_object('status', 'pending', 'id', v_op.id, 'posters', v_op.posters);
end;
$$;

create or replace function public.record_show_import_poster(p_id uuid, p_hash text, p_url text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_op private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.status <> 'pending' then
    raise exception using errcode = 'PT409', message = 'This import has already finished.';
  end if;
  if coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' or not (p_hash = any (v_op.expected_posters)) then
    raise exception using errcode = '22023', message = 'That poster is not part of this import.';
  end if;
  if coalesce(p_url, '') !~ ('^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/posters/import-'
                             || p_id::text || '-' || case when v_op.approved_plan is null then left(p_hash, 16) else p_hash end || '\.(jpg|png|webp)$') then
    raise exception using errcode = '22023', message = 'That poster address does not belong to this import.';
  end if;
  update private.show_imports i set posters = i.posters || jsonb_build_object(p_hash, p_url) where i.id = p_id;
end;
$$;

create or replace function public.show_import_status(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_op private.show_imports;
  v_done private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.approved_plan is not null then
    select * into v_done from private.show_imports i
     where i.batch_digest = v_op.batch_digest and i.created_by = auth.uid() and i.status = 'completed';
    if found then
      return jsonb_build_object('status', 'completed', 'id', v_done.id, 'result', v_done.result, 'completed_at', v_done.completed_at);
    end if;
  end if;
  return jsonb_build_object('mixed', v_op.approved_plan is not null, 'status', v_op.status, 'id', v_op.id, 'result', v_op.result, 'completed_at', v_op.completed_at,
    'expected', to_jsonb(v_op.expected_posters), 'stored', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(v_op.posters) k));
end;
$$;

create or replace function public.release_show_import_posters(p_id uuid)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_op private.show_imports;
  v_free text[];
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.status <> 'pending' or v_op.approved_plan is not null then
    return '{}';
  end if;
  select coalesce(array_agg(p.value), '{}') into v_free
    from jsonb_each_text(v_op.posters) p
   where not exists (select 1 from public.shows s where s.poster_url = p.value);
  update private.show_imports i
     set posters = (select coalesce(jsonb_object_agg(p.key, p.value), '{}'::jsonb)
                      from jsonb_each_text(i.posters) p where not (p.value = any (v_free)))
   where i.id = p_id;
  return v_free;
end;
$$;

create or replace function private.claim_show_import(p_id uuid, p_digest text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_op private.show_imports;
  v_done private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found. Start the import again.';
  end if;
  if v_op.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'result', v_op.result);
  end if;
  if (p_digest is null and v_op.approved_plan is null)
     or (p_digest is not null and (v_op.approved_plan is not null or v_op.batch_digest <> p_digest)) then
    raise exception using errcode = 'PT409', message = 'The import changed after it started. Start the import again.';
  end if;
  select * into v_done from private.show_imports i where i.batch_digest = v_op.batch_digest and i.status = 'completed'
    and (v_op.approved_plan is null or i.created_by = auth.uid());
  if found then
    return jsonb_build_object('status', 'completed', 'result', v_done.result);
  end if;
  return jsonb_build_object('status', 'pending', 'posters', v_op.posters, 'plan', v_op.approved_plan);
end;
$$;

create or replace function private.complete_show_import(p_id uuid, p_result jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  update private.show_imports i set status = 'completed', completed_at = now(), result = p_result, approved_plan = null
   where i.id = p_id and i.created_by = auth.uid() and i.status = 'pending';
  if not found then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if (p_result -> 'counts' ->> 'shows')::integer = 0
     and coalesce((p_result -> 'counts' ->> 'updated')::integer, 0) = 0 then return; end if;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'show_import', p_id, 'Bulk import', 'created',
          jsonb_build_object(
            'shows', jsonb_build_object('to', (p_result -> 'counts' ->> 'shows')::integer),
            'venues', jsonb_build_object('to', (p_result -> 'counts' ->> 'venues')::integer),
            'artists', jsonb_build_object('to', (p_result -> 'counts' ->> 'artists')::integer),
            'groups', jsonb_build_object('to', (p_result -> 'counts' ->> 'groups')::integer),
            'posters', jsonb_build_object('to', (p_result -> 'counts' ->> 'posters')::integer))
          || case when p_result -> 'counts' ? 'updated'
             then jsonb_build_object('updated', jsonb_build_object('to', (p_result -> 'counts' ->> 'updated')::integer))
             else '{}'::jsonb end);
end;
$$;

create or replace function public.run_show_import(p_id uuid, p_digest text, p_batch jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_op jsonb;
  v_item jsonb;
  v_entry jsonb;
  v_venues jsonb := '{}'::jsonb;
  v_artists jsonb := '{}'::jsonb;
  v_groups jsonb := '{}'::jsonb;
  v_created jsonb := '{}'::jsonb;
  v_shows jsonb := '[]'::jsonb;
  v_new_venues integer := 0;
  v_new_artists integer := 0;
  v_new_groups integer := 0;
  v_id uuid;
  v_date date;
  v_show jsonb;
  v_lineup jsonb;
  v_poster text;
  v_posters text[] := '{}';
  v_venue_id uuid;
  v_artist_keys text[];
  v_existing record;
  v_kind text;
  v_row public.shows;
  v_result jsonb;
  v_updated integer := 0;
  v_created_count integer;
  v_mixed boolean := p_digest is null and p_batch is null;
  v_patch jsonb;
  v_match jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if not v_mixed and (p_batch is null or jsonb_typeof(p_batch -> 'shows') is distinct from 'array'
     or jsonb_array_length(p_batch -> 'shows') not between 1 and 100) then
    raise exception using errcode = '22023', message = 'The import has no shows or too many.';
  end if;

  -- One import at a time; then the operation itself, locked until commit.
  perform pg_advisory_xact_lock(4170171);
  v_op := private.claim_show_import(p_id, p_digest);
  if v_op ->> 'status' = 'completed' then
    return (v_op -> 'result') || jsonb_build_object('replayed', true);
  end if;

  if v_mixed then
    p_batch := v_op -> 'plan';
    perform private.lock_checked_show_write();
  end if;

  -- Venues, artists and groups: existing ones must still exist; approved new ones are created.
  for v_item in select value from jsonb_array_elements(coalesce(p_batch -> 'venues', '[]')) loop
    if v_item ? 'id' then
      select v.id into v_id from public.venues v where v.id = (v_item ->> 'id')::uuid;
      if not found then raise exception using errcode = '23503', message = 'A venue chosen for this import no longer exists.'; end if;
    else
      insert into public.venues (name, city, address)
        values (v_item -> 'create' ->> 'name', v_item -> 'create' ->> 'city', nullif(v_item -> 'create' ->> 'address', ''))
        returning id into v_id;
      v_new_venues := v_new_venues + 1;
    end if;
    v_venues := v_venues || jsonb_build_object(v_item ->> 'key', v_id);
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_batch -> 'artists', '[]')) loop
    if v_item ? 'id' then
      select a.id into v_id from public.artists a where a.id = (v_item ->> 'id')::uuid;
      if not found then raise exception using errcode = '23503', message = 'An artist chosen for this import no longer exists.'; end if;
    else
      insert into public.artists (artist_name, disambiguation, spotify_id, spotify_url, image_url, is_active)
        values (v_item -> 'create' ->> 'name', nullif(v_item -> 'create' ->> 'disambiguation', ''),
                nullif(v_item -> 'create' ->> 'spotify_id', ''), nullif(v_item -> 'create' ->> 'spotify_url', ''),
                nullif(v_item -> 'create' ->> 'image_url', ''), false)
        returning id into v_id;
      v_new_artists := v_new_artists + 1;
    end if;
    v_artists := v_artists || jsonb_build_object(v_item ->> 'key', v_id);
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_batch -> 'groups', '[]')) loop
    if v_item ? 'id' then
      select g.id into v_id from public.show_series g where g.id = (v_item ->> 'id')::uuid;
      if not found then raise exception using errcode = '23503', message = 'A group chosen for this import no longer exists.'; end if;
    else
      insert into public.show_series (name, type, description)
        values (v_item -> 'create' ->> 'name', v_item -> 'create' ->> 'type', nullif(v_item -> 'create' ->> 'description', ''))
        returning id into v_id;
      v_new_groups := v_new_groups + 1;
    end if;
    v_groups := v_groups || jsonb_build_object(v_item ->> 'key', v_id);
  end loop;

  -- Shows, in package order. Each one is checked against every show on its date, including shows created earlier in
  -- this transaction, then created through save_show.
  for v_item in select value from jsonb_array_elements(p_batch -> 'shows') loop
    v_date := (v_item ->> 'date')::date;
    v_venue_id := (v_venues ->> (v_item ->> 'venue'))::uuid;
    if v_venue_id is null then
      raise exception using errcode = '22023', message = 'A show in this import has no venue.';
    end if;
    if v_item ->> 'group' is not null and v_groups ->> (v_item ->> 'group') is null then
      raise exception using errcode = '22023', message = 'A show in this import names a group that is not part of it.';
    end if;

    v_lineup := '[]'::jsonb;
    v_artist_keys := '{}';
    for v_entry in select value from jsonb_array_elements(coalesce(v_item -> 'lineup', '[]')) loop
      if v_entry ->> 'artist' is not null and v_artists ->> (v_entry ->> 'artist') is null then
        raise exception using errcode = '22023', message = 'A show in this import names an artist that is not part of it.';
      end if;
      v_lineup := v_lineup || jsonb_build_array(jsonb_build_object('name', v_entry ->> 'name', 'position', v_entry ->> 'position',
        'artist_id', v_artists ->> (v_entry ->> 'artist')));
      v_artist_keys := v_artist_keys || ('n:' || private.import_name_key(v_entry ->> 'name'))
        || case when v_artists ->> (v_entry ->> 'artist') is not null then array['a:' || (v_artists ->> (v_entry ->> 'artist'))] else '{}' end;
    end loop;

    for v_existing in
      select s.id, s.title, s.time_local, s.venue_id, s.venue, s.city,
             (select coalesce(array_agg(k), '{}') from (
                select 'n:' || private.import_name_key(e.value ->> 'artist') k from jsonb_array_elements(coalesce(s.show_artists, '[]')) e
                 where jsonb_typeof(e.value) = 'object' and e.value ->> 'artist' is not null
                union all
                select 'a:' || (e.value ->> 'artist_id') from jsonb_array_elements(coalesce(s.show_artists, '[]')) e
                 where jsonb_typeof(e.value) = 'object' and coalesce(e.value ->> 'artist_id', '') <> '') keys) as artist_keys
        from public.shows s
       where s.date_time >= (v_date::timestamp at time zone 'America/New_York')
         and s.date_time < ((v_date + 1)::timestamp at time zone 'America/New_York')
    loop
      v_kind := private.import_duplicate_kind(
        v_item -> 'show' ->> 'title', v_item -> 'show' ->> 'time_local', v_venue_id, v_item -> 'show' ->> 'venue', v_item -> 'show' ->> 'city', v_artist_keys,
        v_existing.title, v_existing.time_local, v_existing.venue_id, v_existing.venue, v_existing.city, v_existing.artist_keys);
      if v_kind = 'confirmed' then
        raise exception using errcode = 'PT409', message = format('"%s" on %s already exists in Show Tracker. Nothing was imported.', v_item -> 'show' ->> 'title', v_date);
      end if;
      if v_kind = 'possible'
         and not (v_existing.id::text = any (array(select jsonb_array_elements_text(coalesce(v_item -> 'separate', '[]')))))
         and not (coalesce('pkg:' || (v_created ->> v_existing.id::text), '') = any (array(select jsonb_array_elements_text(coalesce(v_item -> 'separate', '[]'))))) then
        raise exception using errcode = 'PT409', message = format('"%s" on %s may duplicate "%s". Review it again. Nothing was imported.', v_item -> 'show' ->> 'title', v_date, v_existing.title);
      end if;
    end loop;

    v_poster := null;
    if v_item ->> 'poster' is not null then
      v_poster := v_op -> 'posters' ->> (v_item ->> 'poster');
      if v_poster is null then
        raise exception using errcode = '22023', message = 'A poster for this import was not uploaded. Try again.';
      end if;
      if not (v_poster = any (v_posters)) then v_posters := v_posters || v_poster; end if;
    end if;

    if v_mixed and exists (
      select 1 from public.venues where id = v_venue_id
        and (name, city) is distinct from (v_item -> 'show' ->> 'venue', v_item -> 'show' ->> 'city')
    ) then
      raise exception using errcode = 'PT409', message = 'A venue changed. Check the package again.';
    end if;
    v_show := (v_item -> 'show') || jsonb_build_object('venue_id', v_venue_id, 'series_id', v_groups ->> (v_item ->> 'group'), 'poster_url', v_poster);
    v_row := public.save_show(null, v_show, v_lineup);
    v_created := v_created || jsonb_build_object(v_row.id::text, v_item ->> 'import_id');
    v_shows := v_shows || jsonb_build_array(jsonb_build_object('import_id', v_item ->> 'import_id', 'id', v_row.id, 'slug', v_row.slug,
      'title', v_row.title, 'date_time', v_row.date_time, 'poster', v_poster is not null));
  end loop;


  v_created_count := jsonb_array_length(v_shows);
  if v_mixed then
    for v_item in select value from jsonb_array_elements(p_batch -> 'updates') loop
      v_id := (v_item ->> 'id')::uuid;
      select * into v_row from public.shows where id = v_id for no key update;
      if not found then raise exception using errcode = 'PT409', message = 'An existing show no longer exists. Check the package again.'; end if;
      v_match := v_item -> 'match';
      if (v_row.title, v_row.date_time, v_row.time_local, v_row.venue, v_row.city, v_row.venue_id, v_row.series_id)
         is distinct from (v_match ->> 'title', (v_match ->> 'date_time')::timestamptz, v_match ->> 'time_local',
                           v_match ->> 'venue', v_match ->> 'city', (v_match ->> 'venue_id')::uuid, (v_match ->> 'series_id')::uuid)
         or (v_row.date_time at time zone 'America/New_York')::date is distinct from (v_item ->> 'date')::date then
        raise exception using errcode = 'PT409', message = format('"%s" changed. Check the package again.', v_row.title);
      end if;

      v_patch := v_item -> 'patch';
      if v_patch ? 'ticket_url' and (coalesce(v_patch ->> 'ticket_url', '') !~* '^https?://[^/?#[:space:]]+'
          or char_length(v_patch ->> 'ticket_url') > 500 or v_patch ->> 'ticket_url' ~ '[[:cntrl:]]') then
        raise exception using errcode = '22023', message = 'An update needs a valid HTTP or HTTPS ticket link.';
      end if;
      if v_patch ? 'ticket_provider' and coalesce(v_patch ->> 'ticket_provider', '') not in
         ('ticketmaster', 'axs', 'dice', 'eventbrite', 'ticketweb', 'universe') then
        raise exception using errcode = '22023', message = 'An update names an unknown ticket provider.';
      end if;
      if v_patch ?| array['ticket_url', 'ticket_provider']
         and (v_row.ticket_url, v_row.ticket_provider) is distinct from (v_item -> 'expected' ->> 'ticket_url', v_item -> 'expected' ->> 'ticket_provider') then
        raise exception using errcode = 'PT409', message = format('The ticket information for "%s" changed. Check the package again.', v_row.title);
      end if;

      if v_item ->> 'poster' is not null then
        if v_row.poster_url is distinct from (v_item -> 'expected' ->> 'poster_url') then
          raise exception using errcode = 'PT409', message = format('The poster for "%s" changed. Check the package again.', v_row.title);
        end if;
        if not coalesce(v_row.poster_url ~ ('^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/posters/import-[0-9a-f-]{36}-'
                || (v_item ->> 'poster') || '\.(jpg|png|webp)$'), false) then
          v_poster := v_op -> 'posters' ->> (v_item ->> 'poster');
          if v_poster is null then raise exception using errcode = '22023', message = 'A poster for this import was not uploaded. Try again.'; end if;
          v_patch := v_patch || jsonb_build_object('poster_url', v_poster);
          if not (v_poster = any (v_posters)) then v_posters := v_posters || v_poster; end if;
        end if;
      end if;
      if (v_patch ->> 'ticket_url') = v_row.ticket_url then v_patch := v_patch - 'ticket_url'; end if;
      if (v_patch ->> 'ticket_provider') = v_row.ticket_provider then v_patch := v_patch - 'ticket_provider'; end if;
      if v_patch <> '{}'::jsonb then
        v_row := public.save_show(v_id, v_patch, null);
      end if;

      select coalesce(jsonb_agg(jsonb_build_object('name', e.value ->> 'name', 'position', e.value ->> 'position',
               'artist_id', v_artists ->> (e.value ->> 'artist'), 'distinct', e.value -> 'distinct') order by e.ordinality), '[]')
        into v_lineup from jsonb_array_elements(v_item -> 'lineup') with ordinality e;
      if exists (select 1 from jsonb_array_elements(v_item -> 'lineup') e
                 where e ->> 'artist' is not null and not (v_artists ? (e ->> 'artist'))) then
        raise exception using errcode = '22023', message = 'A show in this import names an artist that is not part of it.';
      end if;
      if jsonb_array_length(v_lineup) > 0 then
        perform private.append_show_import_lineup(v_id, v_lineup, (v_item ->> 'revision')::integer);
      elsif v_patch = '{}'::jsonb then
        continue;
      end if;
      v_updated := v_updated + 1;
      v_shows := v_shows || jsonb_build_array(jsonb_build_object('import_id', v_item ->> 'import_id', 'id', v_id, 'slug', v_row.slug,
        'title', v_row.title, 'date_time', v_row.date_time, 'poster', v_row.poster_url is not null, 'updated', true));
    end loop;
  end if;

  v_result := jsonb_build_object('status', 'completed', 'operation', p_id, 'shows', v_shows,
    'counts', jsonb_build_object('shows', v_created_count, 'venues', v_new_venues, 'artists', v_new_artists,
      'groups', v_new_groups, 'posters', cardinality(v_posters))
      || case when v_mixed then jsonb_build_object('updated', v_updated) else '{}'::jsonb end);
  perform private.complete_show_import(p_id, v_result);
  return v_result;
end;
$$;

revoke all on function private.lock_checked_show_write() from public, anon, authenticated, service_role;
revoke all on function public.save_show_checked(uuid, jsonb, jsonb, integer, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.append_show_import_lineup(uuid, jsonb, integer) from public, anon, authenticated, service_role;
revoke all on function public.begin_mixed_show_import(uuid, jsonb, text[]) from public, anon, authenticated, service_role;
grant execute on function private.lock_checked_show_write() to authenticated;
grant execute on function public.save_show_checked(uuid, jsonb, jsonb, integer, jsonb) to authenticated;
grant execute on function private.append_show_import_lineup(uuid, jsonb, integer) to authenticated;
grant execute on function public.begin_mixed_show_import(uuid, jsonb, text[]) to authenticated;
commit;
