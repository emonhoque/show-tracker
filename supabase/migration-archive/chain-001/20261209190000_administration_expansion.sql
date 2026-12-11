-- MAINT-22 (MIG-052): administration expansion. Venue aliases and controlled venue consolidation, and the server-side
-- reads behind Show Management, Venue Management and Data Management.
--
--   public.venue_aliases                    alternative names of one canonical venue (spellings, abbreviations, former
--                                           names, promoter or ticketing names). Members read them (the show editor's
--                                           venue search uses them); no API role may write the table directly.
--   private.venue_key(text)                 the exact comparison key (private.artist_name_key: NFC, whitespace, case).
--   private.venue_loose_key(text)           a looser key for duplicate suggestions only: accents, punctuation, "&" and a
--                                           leading "The" ignored. Never used to decide identity.
--   private.venue_duplicate_pairs()         pairs of venues in the SAME city whose names, aliases or addresses suggest the
--                                           same place. Suggestions only; venues in different cities are never paired.
--   public.add_venue_alias(uuid, text)      administrators; refuses an alias equal to the venue's own name or to the
--   public.remove_venue_alias(uuid)         name or alias of another venue in the same city (ambiguity). Audited.
--   public.merge_venues(uuid, uuid, int)    administrators; moves every show of the source venue to the destination,
--                                           keeps the shows' own venue and city text, moves the aliases, keeps the
--                                           source name as an alias where unambiguous, repoints the source's slug history
--                                           so its old links open the destination, deletes the source, all in one
--                                           transaction and one audit event. A stale preview (show count changed) is
--                                           refused without any change. Never automatic.
--   public.admin_show_directory(jsonb)      administrators; one bounded page of shows with search, filters, sort and
--                                           completeness flags.
--   public.admin_venue_directory(jsonb)     administrators; one bounded page of venues with show counts and aliases.
--   public.admin_venue_duplicates()         administrators; the duplicate suggestions with both venues' details.
--   public.admin_data_overview()            administrators; aggregate counts and bounded integrity diagnostics. Member data
--                                           appears only as totals: no member, amount or expense is returned.
--
-- Security. The directories and duplicate list are SECURITY INVOKER: the administrator's own RLS applies and nothing is
-- elevated. Three functions are SECURITY DEFINER, each with an administrator check inside and an empty search_path:
--   * add_venue_alias / remove_venue_alias: the only write path to venue_aliases, so every alias is validated against
--     every venue under a lock and audited; no API role holds a write privilege on the table.
--   * merge_venues: it must repoint public.entity_slugs (no API privilege, MIG-043) and do the whole consolidation in one
--     transaction.
--   * admin_data_overview: totals over tables members read only as their own rows (user_badges); it returns counts and
--     catalog records (shows, artists, venues, groups) only.
--
-- No existing table, column, policy or grant changes. The audit entity types are unchanged (alias and merge notes are
-- recorded as venue updates). Rollout: apply before deploying the MAINT-22 application; until then the new
-- administration pages answer an error and nothing else is affected. Recovery (forward, separately approved): drop the
-- functions and the table; no existing row is changed by this migration.

begin;

-- 1. Keys ------------------------------------------------------------------------------------------------------------
-- SECURITY DEFINER only to reach private.artist_name_key, which no API role may execute; it only normalizes its argument
-- (the same precedent as private.import_name_key, MIG-045).
create function private.venue_key(p_value text) returns text
language sql immutable security definer set search_path = ''
as $$ select private.artist_name_key(coalesce(p_value, '')) $$;

create function private.venue_loose_key(p_value text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select regexp_replace(
           btrim(regexp_replace(
             replace(lower(regexp_replace(normalize(coalesce(p_value, ''), NFKD), '[\u0300-\u036f]', '', 'g')), '&', ' and '),
             '[^a-z0-9]+', ' ', 'g')),
           '^the ', '')
$$;

revoke all on function private.venue_key(text) from public, anon, authenticated, service_role;
revoke all on function private.venue_loose_key(text) from public, anon, authenticated, service_role;
grant execute on function private.venue_key(text) to authenticated;
grant execute on function private.venue_loose_key(text) to authenticated;

-- 2. Aliases ---------------------------------------------------------------------------------------------------------
create table public.venue_aliases (
  id         uuid not null default gen_random_uuid(),
  venue_id   uuid not null,
  alias      text not null,
  alias_key  text not null,
  created_at timestamptz not null default now(),
  constraint venue_aliases_pkey primary key (id),
  constraint venue_aliases_venue_id_fkey foreign key (venue_id) references public.venues (id) on delete cascade,
  constraint venue_aliases_alias_length check (char_length(btrim(alias)) between 1 and 200 and alias = btrim(alias)),
  constraint venue_aliases_key_present check (char_length(alias_key) between 1 and 400),
  constraint venue_aliases_one_per_venue unique (venue_id, alias_key)
);
create index venue_aliases_key_idx on public.venue_aliases (alias_key);
comment on table public.venue_aliases is
  'MAINT-22 (MIG-052): alternative names of one canonical venue. Written only by add_venue_alias, remove_venue_alias and merge_venues.';

alter table public.venue_aliases enable row level security;
revoke all on table public.venue_aliases from public, anon, authenticated, service_role;
grant select on public.venue_aliases to authenticated;
create policy venue_aliases_select_members on public.venue_aliases
  for select to authenticated using ((select private.is_member()));

-- One audited note on a venue, in the administrator's transaction (merged into the venue's change of this event).
create function private.audit_venue_note(p_venue_id uuid, p_changes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'venue', v.id, v.name, v.city, 'updated', p_changes
    from public.venues v where v.id = p_venue_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;
revoke all on function private.audit_venue_note(uuid, jsonb) from public, anon, authenticated, service_role;

create function private.venue_alias_list(p_venue_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(a.alias order by lower(a.alias), a.alias), '[]'::jsonb) from public.venue_aliases a where a.venue_id = p_venue_id
$$;
revoke all on function private.venue_alias_list(uuid) from public, anon, authenticated, service_role;

-- True when another venue in the same city (by key) is called, or also known as, this key. p_ignore are venues to leave
-- out of the comparison (the venue itself; during a merge, the source as well).
create function private.venue_name_taken(p_city text, p_key text, p_ignore uuid[]) returns uuid
language sql stable security definer set search_path = ''
as $$
  select v.id from public.venues v
   where private.venue_key(v.city) = private.venue_key(p_city) and not (v.id = any (p_ignore))
     and (private.venue_key(v.name) = p_key
          or exists (select 1 from public.venue_aliases a where a.venue_id = v.id and a.alias_key = p_key))
   order by v.name, v.id
   limit 1
$$;
revoke all on function private.venue_name_taken(text, text, uuid[]) from public, anon, authenticated, service_role;

create function public.add_venue_alias(p_venue_id uuid, p_alias text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_alias text := btrim(regexp_replace(coalesce(p_alias, ''), '\s+', ' ', 'g'));
  v_key text;
  v_venue public.venues;
  v_before jsonb;
  v_taken uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage venue aliases.';
  end if;
  if char_length(v_alias) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Enter an alternative name of 1 to 200 characters.';
  end if;
  -- One alias change at a time across all venues, so two concurrent additions cannot create an ambiguity together.
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  select * into v_venue from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_key := private.venue_key(v_alias);
  if v_key = private.venue_key(v_venue.name) then
    return jsonb_build_object('status', 'same_as_name', 'aliases', private.venue_alias_list(v_venue.id));
  end if;
  if exists (select 1 from public.venue_aliases a where a.venue_id = v_venue.id and a.alias_key = v_key) then
    return jsonb_build_object('status', 'unchanged', 'aliases', private.venue_alias_list(v_venue.id));
  end if;
  v_taken := private.venue_name_taken(v_venue.city, v_key, array[v_venue.id]);
  if v_taken is not null then
    return jsonb_build_object('status', 'ambiguous', 'aliases', private.venue_alias_list(v_venue.id),
      'conflict', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = v_taken));
  end if;
  v_before := private.venue_alias_list(v_venue.id);
  insert into public.venue_aliases (venue_id, alias, alias_key) values (v_venue.id, v_alias, v_key);
  perform private.audit_venue_note(v_venue.id, jsonb_build_object('aliases',
    jsonb_build_object('from', v_before, 'to', private.venue_alias_list(v_venue.id))));
  return jsonb_build_object('status', 'added', 'aliases', private.venue_alias_list(v_venue.id));
end;
$$;

create function public.remove_venue_alias(p_venue_id uuid, p_alias text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage venue aliases.';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  perform 1 from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_before := private.venue_alias_list(p_venue_id);
  delete from public.venue_aliases a where a.venue_id = p_venue_id and a.alias_key = private.venue_key(p_alias);
  if not found then
    return jsonb_build_object('status', 'unchanged', 'aliases', v_before);
  end if;
  perform private.audit_venue_note(p_venue_id, jsonb_build_object('aliases',
    jsonb_build_object('from', v_before, 'to', private.venue_alias_list(p_venue_id))));
  return jsonb_build_object('status', 'removed', 'aliases', private.venue_alias_list(p_venue_id));
end;
$$;

revoke all on function public.add_venue_alias(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.remove_venue_alias(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.add_venue_alias(uuid, text) to authenticated;
grant execute on function public.remove_venue_alias(uuid, text) to authenticated;

-- 3. Duplicate suggestions --------------------------------------------------------------------------------------------
-- Pairs (a < b) of venues in the same city (by key) with at least one reason:
--   same_name     equal loose names ("The Lanternworks" and "Lanternworks", "Cobalt Music Hall" and "Cobalt Music Hall.")
--   alias         a name or alias of one equals a name or alias of the other (loosely)
--   similar_name  one loose name contains the other as whole words, at least 4 characters ("Meridian" and "Meridian Boston")
--   same_address  equal loose street addresses
-- Read under the caller's RLS. Venues in different cities are never paired, whatever their names.
create function private.venue_duplicate_pairs() returns table (a uuid, b uuid, reasons text[])
language sql stable set search_path = ''
as $$
  with k as (
    select v.id, private.venue_key(v.city) as city_key, private.venue_loose_key(v.name) as name_key,
           nullif(private.venue_loose_key(v.address), '') as address_key
      from public.venues v
  ), names as (
    select k.id, k.city_key, k.name_key as key, true as own from k where k.name_key <> ''
    union
    select k.id, k.city_key, private.venue_loose_key(al.alias), false
      from public.venue_aliases al join k on k.id = al.venue_id
     where private.venue_loose_key(al.alias) <> ''
  ), found as (
    select n1.id as a, n2.id as b, case when n1.own and n2.own then 'same_name' else 'alias' end as reason
      from names n1 join names n2 on n1.city_key = n2.city_key and n1.key = n2.key and n1.id < n2.id
    union
    select n1.id, n2.id, 'similar_name'
      from names n1 join names n2 on n1.city_key = n2.city_key and n1.id < n2.id and n1.own and n2.own and n1.key <> n2.key
     where least(char_length(n1.key), char_length(n2.key)) >= 4
       and ((' ' || n1.key || ' ') like ('% ' || n2.key || ' %') or (' ' || n2.key || ' ') like ('% ' || n1.key || ' %'))
    union
    select k1.id, k2.id, 'same_address'
      from k k1 join k k2 on k1.city_key = k2.city_key and k1.address_key = k2.address_key and k1.id < k2.id
  )
  select f.a, f.b, array_agg(distinct f.reason order by f.reason) from found f group by f.a, f.b
$$;
revoke all on function private.venue_duplicate_pairs() from public, anon, authenticated, service_role;
grant execute on function private.venue_duplicate_pairs() to authenticated;

create function public.admin_venue_duplicates() returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review venues.';
  end if;
  return (
    with p as (select * from private.venue_duplicate_pairs()),
    card as (
      select v.id, jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city, 'address', v.address,
               'aliases', coalesce((select jsonb_agg(al.alias order by lower(al.alias)) from public.venue_aliases al where al.venue_id = v.id), '[]'::jsonb),
               'show_count', (select count(*) from public.shows s where s.venue_id = v.id)) as j
        from public.venues v where v.id in (select p.a from p union select p.b from p)
    )
    select jsonb_build_object(
      'total', (select count(*) from p),
      'pairs', coalesce((select jsonb_agg(jsonb_build_object('a', ca.j, 'b', cb.j, 'reasons', to_jsonb(x.reasons))
                                          order by ca.j ->> 'name', ca.j ->> 'city', x.a, x.b)
                           from (select * from p order by p.a, p.b limit 200) x
                           join card ca on ca.id = x.a join card cb on cb.id = x.b), '[]'::jsonb))
  );
end;
$$;
revoke all on function public.admin_venue_duplicates() from public, anon, authenticated, service_role;
grant execute on function public.admin_venue_duplicates() to authenticated;

-- 4. Consolidation --------------------------------------------------------------------------------------------------
-- p_expected_shows is the number of shows the administrator saw in the preview; any other current number means the
-- preview is stale and nothing changes. Returns jsonb with "status": merged, stale, not_found or invalid.
create function public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer) returns jsonb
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
  select count(*)::integer into v_shows from public.shows s where s.venue_id = p_source;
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
revoke all on function public.merge_venues(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.merge_venues(uuid, uuid, integer) to authenticated;

-- 5. Directories ----------------------------------------------------------------------------------------------------
-- Text search: case-insensitive "contains", with LIKE wildcards in the query taken literally.
create function private.admin_like(p_query text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case when btrim(coalesce(p_query, '')) = '' then null
    else '%' || replace(replace(replace(lower(btrim(p_query)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$$;
revoke all on function private.admin_like(text) from public, anon, authenticated, service_role;
grant execute on function private.admin_like(text) to authenticated;

-- Shows. p: { q, when: all|upcoming|past, year, venue_id, artist_id, group_id, flag: no_poster|no_lineup|no_headliner|
-- unlinked|no_venue|time, sort: date_desc|date_asc|title|venue|added, offset, limit (1..100) }.
create function public.admin_show_directory(p jsonb) returns jsonb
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
     or (v_flag is not null and v_flag not in ('no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with base as (
      select s.id, s.slug, s.title, s.date_time, s.time_local, s.venue, s.city, s.venue_id, s.poster_url, s.series_id,
             s.created_at,
             (select count(*) from public.show_lineup l where l.show_id = s.id)::integer as lineup_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.billing = 'Headliner')::integer as headliner_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.artist_id is null)::integer as unlinked_count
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
revoke all on function public.admin_show_directory(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.admin_show_directory(jsonb) to authenticated;

-- Venues. p: { q, filter: unused|no_address|aliases|duplicates, sort: name|city|shows|upcoming|recent, offset, limit }.
create function public.admin_venue_directory(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_filter text := p ->> 'filter';
  v_sort text := coalesce(p ->> 'sort', 'name');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage venues.';
  end if;
  begin
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end;
  if v_sort not in ('name', 'city', 'shows', 'upcoming', 'recent')
     or (v_filter is not null and v_filter not in ('unused', 'no_address', 'aliases', 'duplicates')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with dup as (
      select distinct unnest(array[d.a, d.b]) as id from private.venue_duplicate_pairs() d
    ), base as (
      select v.id, v.slug, v.name, v.city, v.address, v.image_url, v.created_at,
             (select count(*) from public.shows s where s.venue_id = v.id)::integer as show_count,
             (select count(*) from public.shows s where s.venue_id = v.id and s.date_time >= v_now)::integer as upcoming_count,
             (select max(s.date_time) from public.shows s where s.venue_id = v.id) as last_show,
             coalesce((select jsonb_agg(al.alias order by lower(al.alias)) from public.venue_aliases al where al.venue_id = v.id), '[]'::jsonb) as aliases,
             v.id in (select dup.id from dup) as possible_duplicate
        from public.venues v
       where v_like is null or lower(v.name) like v_like or lower(v.city) like v_like or lower(coalesce(v.address, '')) like v_like
          or exists (select 1 from public.venue_aliases al where al.venue_id = v.id and lower(al.alias) like v_like)
    ), filtered as (
      select * from base b
       where v_filter is null
          or (v_filter = 'unused' and b.show_count = 0)
          or (v_filter = 'no_address' and b.address is null)
          or (v_filter = 'aliases' and jsonb_array_length(b.aliases) > 0)
          or (v_filter = 'duplicates' and b.possible_duplicate)
    ), page as (
      select o.* from (
        select f.*, row_number() over (order by
                 case when v_sort = 'city' then lower(f.city) end asc,
                 case when v_sort = 'shows' then f.show_count end desc,
                 case when v_sort = 'upcoming' then f.upcoming_count end desc,
                 case when v_sort = 'recent' then f.created_at end desc,
                 lower(f.name), lower(f.city), f.id) as ord
          from filtered f) o
       where o.ord > v_offset and o.ord <= v_offset + v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from filtered),
      'offset', v_offset, 'limit', v_limit,
      'venues', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'name', pg.name, 'city', pg.city, 'address', pg.address, 'image_url', pg.image_url,
          'created_at', pg.created_at, 'show_count', pg.show_count, 'upcoming_count', pg.upcoming_count,
          'past_count', pg.show_count - pg.upcoming_count, 'last_show', pg.last_show, 'aliases', pg.aliases,
          'possible_duplicate', pg.possible_duplicate) order by pg.ord)
        from page pg), '[]'::jsonb)
    )
  );
end;
$$;
revoke all on function public.admin_venue_directory(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.admin_venue_directory(jsonb) to authenticated;

-- 6. Data overview --------------------------------------------------------------------------------------------------
-- Placeholder venue text that MIG-030 deliberately left without a venue identity.
create function private.is_placeholder_venue(p_value text) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select lower(regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g')) in
    ('', 'tba', 'tbd', 'tbc', 'unknown', 'secret location', 'secret', 'various', 'various venues', 'n/a', 'na', 'none', '-', '?')
$$;
revoke all on function private.is_placeholder_venue(text) from public, anon, authenticated, service_role;

create function public.admin_data_overview() returns jsonb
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
        from public.shows s
    ), lineup as (
      select s.id, count(l.slot)::integer as entries, count(*) filter (where l.billing = 'Headliner')::integer as headliners,
             count(l.slot) filter (where l.artist_id is null)::integer as unlinked,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror
        from public.shows s left join public.show_lineup l on l.show_id = s.id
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
        from public.shows s where s.venue_id is null and private.is_placeholder_venue(s.venue)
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
      select 'shows_without_poster', count(*)::integer, '[]'::jsonb from public.shows s where s.poster_url is null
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
        from public.artists a where a.spotify_id is null and exists (select 1 from public.show_lineup l where l.artist_id = a.id)
      union all
      select 'legacy_unclaimed', count(*)::integer, '[]'::jsonb from public.legacy_identities li where li.user_id is null
    )
    select jsonb_build_object(
      'generated_at', clock_timestamp(),
      'counts', jsonb_build_object(
        'shows', (select count(*) from public.shows),
        'shows_upcoming', (select count(*) from public.shows s where s.date_time >= v_now),
        'shows_past', (select count(*) from public.shows s where s.date_time < v_now),
        'lineup_entries', (select count(*) from public.show_lineup),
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
        'attendance_going', (select count(*) from public.rsvps r where r.status = 'going'),
        'achievement_records', (select count(*) from public.user_badges)),
      'checks', (select jsonb_object_agg(c.id, jsonb_build_object('count', c.count, 'samples', c.samples)) from check_rows c)
    )
  );
end;
$$;
revoke all on function public.admin_data_overview() from public, anon, authenticated, service_role;
grant execute on function public.admin_data_overview() to authenticated;

commit;
