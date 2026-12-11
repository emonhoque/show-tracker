-- MAINT-17 (MIG-045): administrative bulk show import (DEC-281, DEC-282).
--
--   private.show_imports              one import operation: owner, approved-batch digest, the posters it may store
--                                     and has stored, and its outcome. No API role has any privilege on it.
--   public.begin_show_import(...)     starts (or resumes) an operation; returns the stored result instead when the
--                                     same approved batch was already imported.
--   public.record_show_import_poster  records one stored poster on the caller's own pending operation.
--   public.show_import_status(uuid)   the caller's own operation: pending or completed, with its result.
--   public.release_show_import_posters(uuid)
--                                     after a failed run: forgets and returns the operation's posters that no show
--                                     uses, so the server can delete exactly those objects.
--   public.run_show_import(...)       the import. SECURITY INVOKER: the administrator's own member grants and RLS
--                                     create the venues, artists (untracked) and groups, and the existing
--                                     public.save_show creates each show and lineup, so imported shows are written
--                                     exactly as Add Show writes them. One transaction: all or nothing.
--   private.claim_show_import, private.complete_show_import
--                                     the two operation-record steps run_show_import needs; SECURITY DEFINER because
--                                     the record is private. Not reachable through the Data API (private schema).
--   private.import_duplicate_kind(..) the duplicate rule, identical to compareShows in lib/show-import/review.ts.
--   private.import_name_key(text)     private.artist_name_key (MIG-034, unchanged and still not executable by any API
--                                     role) behind a SECURITY DEFINER wrapper: a pure normalization the
--                                     duplicate check needs under the caller's own privileges.
--
-- Authorization: every function refuses anyone who is not an administrator (private.is_admin(), 42501), and every
-- operation function also refuses an operation that belongs to another administrator. The SECURITY DEFINER functions
-- touch only private.show_imports (and one audit summary row); they take a fixed empty search_path and derive the
-- actor from auth.uid(), never from an argument.
--
-- Concurrency and retries: run_show_import holds a transaction advisory lock, so imports run one at a time and the
-- duplicate check sees every show committed before it; the operation row is locked FOR UPDATE, so a retried run waits
-- and then returns the stored result. A completed batch digest is unique: importing the same approved batch again,
-- under any operation, returns the first result and creates nothing.
--
-- Audit: the import is one transaction, so MIG-039 records it as one event with a change row for every created show,
-- lineup, venue, artist and group, under the administrator's name. complete_show_import adds one summary row
-- (entity_type 'show_import') with the counts; the entity type constraint gains that value.
--
-- Nothing existing changes except that constraint. No member data, RSVP, attendance, expense or award is written.
-- Rollout: apply before deploying the application (it calls these functions; without them the importer reports that
-- it is unavailable and creates nothing). Recovery (forward): drop the functions and private.show_imports, and restore
-- the MIG-040 entity type list once no 'show_import' row remains. Created shows are ordinary shows and stay.

begin;

-- Operations ---------------------------------------------------------------------------------------------------------
create table private.show_imports (
  id               uuid primary key,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  batch_digest     text not null constraint show_imports_digest check (batch_digest ~ '^[0-9a-f]{64}$'),
  show_count       integer not null constraint show_imports_show_count check (show_count between 1 and 100),
  expected_posters text[] not null default '{}' constraint show_imports_expected check (cardinality(expected_posters) <= 100),
  posters          jsonb not null default '{}'::jsonb,
  status           text not null default 'pending' constraint show_imports_status check (status in ('pending', 'completed')),
  completed_at     timestamptz,
  result           jsonb
);
create unique index show_imports_one_completed_batch on private.show_imports (batch_digest) where status = 'completed';
create index show_imports_owner on private.show_imports (created_by, created_at desc);
comment on table private.show_imports is
  'MAINT-17 bulk show import operations (MIG-045): idempotency, poster ownership and outcome. No API privileges.';
alter table private.show_imports enable row level security;
revoke all on table private.show_imports from public, anon, authenticated, service_role;

-- The audit summary row of an import.
alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type
  check (entity_type in ('show', 'lineup', 'group', 'artist', 'venue', 'secret_badge', 'badge_backfill', 'show_import'));

-- Name keys ----------------------------------------------------------------------------------------------------------------
-- private.artist_name_key is executable by no API role (MIG-034). The import runs under the administrator's own
-- privileges, so it reaches the same normalization through this definer wrapper, which does nothing else.
create function private.import_name_key(p_value text)
returns text
language sql immutable security definer set search_path = ''
as $$ select private.artist_name_key(p_value) $$;

-- The duplicate rule ----------------------------------------------------------------------------------------------------
-- Callers compare shows on the same Eastern calendar date only. Names use private.artist_name_key (MIG-034).
create function private.import_duplicate_kind(
  a_title text, a_time text, a_venue_id uuid, a_venue text, a_city text, a_artists text[],
  b_title text, b_time text, b_venue_id uuid, b_venue text, b_city text, b_artists text[])
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_same_venue boolean := (a_venue_id is not null and a_venue_id = b_venue_id)
    or (private.import_name_key(coalesce(a_venue, '')) <> ''
        and private.import_name_key(coalesce(a_venue, '')) = private.import_name_key(coalesce(b_venue, ''))
        and private.import_name_key(coalesce(a_city, '')) = private.import_name_key(coalesce(b_city, '')));
  v_same_title boolean := private.import_name_key(coalesce(a_title, '')) <> ''
    and private.import_name_key(coalesce(a_title, '')) = private.import_name_key(coalesce(b_title, ''));
begin
  if v_same_venue and v_same_title and btrim(coalesce(a_time, '')) = btrim(coalesce(b_time, '')) then
    return 'confirmed';
  end if;
  if v_same_venue or v_same_title or coalesce(a_artists && b_artists, false) then
    return 'possible';
  end if;
  return null;
end;
$$;

-- Operation records (SECURITY DEFINER, private table only) ---------------------------------------------------------------
create function public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[])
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
  -- A pending operation restarted after the review changed takes the new batch; posters already stored stay recorded.
  update private.show_imports i set batch_digest = p_digest, show_count = p_show_count, expected_posters = coalesce(p_posters, '{}')
   where i.id = p_id
   returning * into v_op;
  return jsonb_build_object('status', 'pending', 'id', v_op.id, 'posters', v_op.posters);
end;
$$;

create function public.record_show_import_poster(p_id uuid, p_hash text, p_url text)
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
                             || p_id::text || '-' || left(p_hash, 16) || '\.(jpg|png|webp)$') then
    raise exception using errcode = '22023', message = 'That poster address does not belong to this import.';
  end if;
  update private.show_imports i set posters = i.posters || jsonb_build_object(p_hash, p_url) where i.id = p_id;
end;
$$;

create function public.show_import_status(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_op private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  return jsonb_build_object('status', v_op.status, 'id', v_op.id, 'result', v_op.result, 'completed_at', v_op.completed_at,
    'expected', to_jsonb(v_op.expected_posters), 'stored', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(v_op.posters) k));
end;
$$;

create function public.release_show_import_posters(p_id uuid)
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
  if v_op.status <> 'pending' then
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

create function private.claim_show_import(p_id uuid, p_digest text)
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
  if v_op.batch_digest <> p_digest then
    raise exception using errcode = 'PT409', message = 'The import changed after it started. Start the import again.';
  end if;
  select * into v_done from private.show_imports i where i.batch_digest = p_digest and i.status = 'completed';
  if found then
    return jsonb_build_object('status', 'completed', 'result', v_done.result);
  end if;
  return jsonb_build_object('status', 'pending', 'posters', v_op.posters);
end;
$$;

create function private.complete_show_import(p_id uuid, p_result jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  update private.show_imports i set status = 'completed', completed_at = now(), result = p_result, posters = i.posters
   where i.id = p_id and i.created_by = auth.uid() and i.status = 'pending';
  if not found then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'show_import', p_id, 'Bulk import', 'created',
          jsonb_build_object(
            'shows', jsonb_build_object('to', (p_result -> 'counts' ->> 'shows')::integer),
            'venues', jsonb_build_object('to', (p_result -> 'counts' ->> 'venues')::integer),
            'artists', jsonb_build_object('to', (p_result -> 'counts' ->> 'artists')::integer),
            'groups', jsonb_build_object('to', (p_result -> 'counts' ->> 'groups')::integer),
            'posters', jsonb_build_object('to', (p_result -> 'counts' ->> 'posters')::integer)));
end;
$$;

-- The import (SECURITY INVOKER) ---------------------------------------------------------------------------------------------
-- p_batch (prepared and sanitized by the server route, see lib/show-import/batch.ts):
--   venues  [{ key, id } | { key, create: { name, city, address } }]
--   artists [{ key, id } | { key, create: { name, disambiguation, spotify_id, spotify_url, image_url } }]
--   groups  [{ key, id } | { key, create: { name, type, description } }]
--   shows   [{ import_id, date, show: { title, date_time, time_local, venue, city, ticket_url, ticket_provider, notes },
--              venue, group, poster, lineup: [{ artist, name, position }], separate: [text] }]
create function public.run_show_import(p_id uuid, p_digest text, p_batch jsonb)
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
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if p_batch is null or jsonb_typeof(p_batch -> 'shows') <> 'array' or jsonb_array_length(p_batch -> 'shows') not between 1 and 100 then
    raise exception using errcode = '22023', message = 'The import has no shows or too many.';
  end if;

  -- One import at a time; then the operation itself, locked until commit.
  perform pg_advisory_xact_lock(4170171);
  v_op := private.claim_show_import(p_id, p_digest);
  if v_op ->> 'status' = 'completed' then
    return (v_op -> 'result') || jsonb_build_object('replayed', true);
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

    v_show := (v_item -> 'show') || jsonb_build_object('venue_id', v_venue_id, 'series_id', v_groups ->> (v_item ->> 'group'), 'poster_url', v_poster);
    v_row := public.save_show(null, v_show, v_lineup);
    v_created := v_created || jsonb_build_object(v_row.id::text, v_item ->> 'import_id');
    v_shows := v_shows || jsonb_build_array(jsonb_build_object('import_id', v_item ->> 'import_id', 'id', v_row.id, 'slug', v_row.slug,
      'title', v_row.title, 'date_time', v_row.date_time, 'poster', v_poster is not null));
  end loop;

  v_result := jsonb_build_object('status', 'completed', 'operation', p_id, 'shows', v_shows,
    'counts', jsonb_build_object('shows', jsonb_array_length(v_shows), 'venues', v_new_venues, 'artists', v_new_artists,
      'groups', v_new_groups, 'posters', cardinality(v_posters)));
  perform private.complete_show_import(p_id, v_result);
  return v_result;
end;
$$;

revoke all on function private.import_name_key(text) from public, anon, authenticated, service_role;
revoke all on function private.import_duplicate_kind(text, text, uuid, text, text, text[], text, text, uuid, text, text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.begin_show_import(uuid, text, integer, text[]) from public, anon, authenticated, service_role;
revoke all on function public.record_show_import_poster(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.show_import_status(uuid) from public, anon, authenticated, service_role;
revoke all on function public.release_show_import_posters(uuid) from public, anon, authenticated, service_role;
revoke all on function private.claim_show_import(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.complete_show_import(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.run_show_import(uuid, text, jsonb) from public, anon, authenticated, service_role;

-- Administrators reach these on their own session; each function checks private.is_admin() itself. The two private
-- steps and the rule are executed by run_show_import on the caller's behalf, so the caller needs them too.
grant execute on function public.begin_show_import(uuid, text, integer, text[]) to authenticated;
grant execute on function public.record_show_import_poster(uuid, text, text) to authenticated;
grant execute on function public.show_import_status(uuid) to authenticated;
grant execute on function public.release_show_import_posters(uuid) to authenticated;
grant execute on function public.run_show_import(uuid, text, jsonb) to authenticated;
grant execute on function private.claim_show_import(uuid, text) to authenticated;
grant execute on function private.complete_show_import(uuid, jsonb) to authenticated;
grant execute on function private.import_duplicate_kind(text, text, uuid, text, text, text[], text, text, uuid, text, text, text[]) to authenticated;
-- The name key wrapper returns only the normalization of its argument (see above).
grant execute on function private.import_name_key(text) to authenticated;

commit;
