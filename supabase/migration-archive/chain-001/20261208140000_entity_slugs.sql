-- MAINT-15 part A (MIG-043): readable, persistent URLs for artists, venues, shows and event groups.
--
--   slug columns on public.artists, public.venues, public.shows, public.show_series  current readable address
--   public.entity_slugs                       every slug ever issued, reserved to its first entity forever
--   private.slug_text(text, integer)          lower case, accents folded, punctuation to hyphens, bounded length
--   private.entity_slug_candidates(text, jsonb)  the slugs an entity asks for, in order of preference
--   private.claim_entity_slug(text, uuid, text[])  the first candidate (then numbered) free or already this entity's
--   private.assign_entity_slug()              trigger: every writer (members, imports, the bot) gets a slug
--   public.resolve_entity_slug(text, text)    a slug to its entity id, for members only
--   private.audit_rules()                     slug columns are derived, never audited as edits
--   public.global_search(text)                results carry the slug
--
-- UUIDs stay the identity everywhere: keys, foreign keys, APIs and stored references are unchanged. A slug follows the
-- entity's name (shows: title and Eastern date; artists may add the disambiguation, venues the city, then -2, -3).
-- A rename issues a new slug and keeps the old one in the history, so old links redirect and a slug is never given to
-- another entity, even after deletion (no cascading foreign key). The existing rows are backfilled in creation order,
-- then id, so the same data always receives the same slugs.
--
-- Privileges: members read the slug columns with the tables (existing table-level SELECT) and cannot write them (no
-- column grant; the trigger overwrites any supplied value). public.entity_slugs has RLS on and no API privilege; the
-- resolver exposes one id for one exact slug. The trigger and the claim are SECURITY DEFINER because members' writes
-- must record history they cannot write directly; both derive everything from the row being written and take a
-- fixed search_path. Recover with a forward migration that drops the trigger, functions, table and columns and
-- restores the MIG-040 private.audit_rules() and MIG-036 public.global_search(text) bodies.

begin;

-- History -----------------------------------------------------------------------------------------------------------
create table public.entity_slugs (
  entity_type text not null,
  slug text not null,
  entity_id uuid not null,
  created_at timestamptz not null default now(),
  constraint entity_slugs_pkey primary key (entity_type, slug),
  constraint entity_slugs_type check (entity_type in ('artist', 'venue', 'show', 'group')),
  constraint entity_slugs_format check (char_length(slug) between 1 and 100 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
create index entity_slugs_entity_idx on public.entity_slugs (entity_type, entity_id);
alter table public.entity_slugs enable row level security;
revoke all on table public.entity_slugs from public, anon, authenticated, service_role;
comment on table public.entity_slugs is
  'Every readable slug ever issued (MIG-043). A slug stays reserved to its first entity, also after deletion.';

-- Slug text ---------------------------------------------------------------------------------------------------------
create function private.slug_text(p_value text, p_max integer) returns text
language plpgsql stable set search_path = ''
as $$
declare
  v text := lower(extensions.unaccent('extensions.unaccent'::regdictionary, normalize(coalesce(p_value, ''), NFKC)));
begin
  v := replace(v, '&', ' and ');
  -- Apostrophes join their word ("don't" becomes "dont"): straight, typographic (U+2019) and grave.
  v := regexp_replace(v, '[''`' || chr(8217) || ']', '', 'g');
  v := btrim(regexp_replace(v, '[^a-z0-9]+', '-', 'g'), '-');
  if char_length(v) > p_max then
    v := left(v, p_max);
    -- Cut at a word boundary when one exists inside the limit.
    if position('-' in v) > 0 then v := regexp_replace(v, '-[^-]*$', ''); end if;
    v := btrim(v, '-');
  end if;
  return v;
end;
$$;

-- Candidates in order of preference. A name with no Latin letters or digits falls back to the type and a short id; a
-- result shaped like a UUID is prefixed, so a slug can never be mistaken for an identifier.
create function private.entity_slug_candidates(p_type text, p_row jsonb) returns text[]
language plpgsql stable set search_path = ''
as $$
declare
  v_name text;
  v_extra text := '';
  v_base text;
begin
  if p_type = 'artist' then
    v_name := private.slug_text(p_row ->> 'artist_name', 60);
    v_extra := private.slug_text(p_row ->> 'disambiguation', 30);
  elsif p_type = 'venue' then
    v_name := private.slug_text(p_row ->> 'name', 60);
    v_extra := private.slug_text(p_row ->> 'city', 30);
  elsif p_type = 'show' then
    v_name := private.slug_text(p_row ->> 'title', 60);
  else
    v_name := private.slug_text(p_row ->> 'name', 60);
  end if;
  if v_name = '' then
    v_name := p_type || '-' || left(p_row ->> 'id', 8);
  elsif v_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' then
    v_name := p_type || '-' || v_name;
  end if;
  if p_type = 'show' then
    v_base := v_name || '-' || to_char((p_row ->> 'date_time')::timestamptz at time zone 'America/New_York', 'YYYY-MM-DD');
    return array[v_base];
  end if;
  if v_extra <> '' and v_extra <> v_name then
    return array[v_name, v_name || '-' || v_extra];
  end if;
  return array[v_name];
end;
$$;

-- The first candidate that is free or already this entity's; otherwise the first candidate numbered from 2. The
-- history's primary key decides concurrent claims: a losing insert sees the winner and moves on.
create function private.claim_entity_slug(p_type text, p_entity uuid, p_candidates text[]) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_slug text;
  v_owner uuid;
  v_n integer;
begin
  foreach v_slug in array p_candidates loop
    insert into public.entity_slugs (entity_type, slug, entity_id) values (p_type, v_slug, p_entity)
      on conflict (entity_type, slug) do nothing;
    select s.entity_id into v_owner from public.entity_slugs s where s.entity_type = p_type and s.slug = v_slug;
    if v_owner = p_entity then return v_slug; end if;
  end loop;
  for v_n in 2..100000 loop
    v_slug := p_candidates[1] || '-' || v_n;
    insert into public.entity_slugs (entity_type, slug, entity_id) values (p_type, v_slug, p_entity)
      on conflict (entity_type, slug) do nothing;
    select s.entity_id into v_owner from public.entity_slugs s where s.entity_type = p_type and s.slug = v_slug;
    if v_owner = p_entity then return v_slug; end if;
  end loop;
  raise exception using errcode = '23505', message = 'No readable address is free for this name.';
end;
$$;

-- Keeps the slug while the text it is made of is unchanged; otherwise claims one for the new text. Any value a writer
-- supplied is replaced.
create function private.assign_entity_slug() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_type text := case tg_table_name when 'artists' then 'artist' when 'venues' then 'venue'
                   when 'shows' then 'show' else 'group' end;
  v_candidates text[] := private.entity_slug_candidates(v_type, to_jsonb(new));
begin
  if tg_op = 'UPDATE' then
    if old.slug is not null and new.id = old.id
       and v_candidates = private.entity_slug_candidates(v_type, to_jsonb(old)) then
      new.slug := old.slug;
      return new;
    end if;
  end if;
  new.slug := private.claim_entity_slug(v_type, new.id, v_candidates);
  return new;
end;
$$;

-- Columns, backfill and triggers ------------------------------------------------------------------------------------
alter table public.artists add column slug text;
alter table public.venues add column slug text;
alter table public.shows add column slug text;
alter table public.show_series add column slug text;

-- Named to run after every other BEFORE row trigger on these tables (alphabetical order), so it sees final values.
create trigger zz_entity_slug before insert or update on public.artists
  for each row execute function private.assign_entity_slug();
create trigger zz_entity_slug before insert or update on public.venues
  for each row execute function private.assign_entity_slug();
create trigger zz_entity_slug before insert or update on public.shows
  for each row execute function private.assign_entity_slug();
create trigger zz_entity_slug before insert or update on public.show_series
  for each row execute function private.assign_entity_slug();

do $$
declare
  r record;
begin
  for r in select a.id from public.artists a order by a.created_at nulls first, a.id loop
    update public.artists set slug = null where id = r.id;
  end loop;
  for r in select v.id from public.venues v order by v.created_at nulls first, v.id loop
    update public.venues set slug = null where id = r.id;
  end loop;
  for r in select s.id from public.shows s order by s.created_at nulls first, s.id loop
    update public.shows set slug = null where id = r.id;
  end loop;
  for r in select g.id from public.show_series g order by g.created_at nulls first, g.id loop
    update public.show_series set slug = null where id = r.id;
  end loop;
end;
$$;

alter table public.artists alter column slug set not null,
  add constraint artists_slug_key unique (slug);
alter table public.venues alter column slug set not null,
  add constraint venues_slug_key unique (slug);
alter table public.shows alter column slug set not null,
  add constraint shows_slug_key unique (slug);
alter table public.show_series alter column slug set not null,
  add constraint show_series_slug_key unique (slug);

comment on column public.artists.slug is 'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';
comment on column public.venues.slug is 'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';
comment on column public.shows.slug is 'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';
comment on column public.show_series.slug is 'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';

-- Resolution --------------------------------------------------------------------------------------------------------
-- The entity a slug was issued to, current or earlier, including a deleted one (the page then reports it missing, as
-- its UUID does). Nothing else from the history is readable.
create function public.resolve_entity_slug(p_type text, p_slug text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select s.entity_id from public.entity_slugs s
   where (select private.is_member()) and s.entity_type = p_type and s.slug = p_slug
$$;

revoke all on function private.slug_text(text, integer) from public, anon, authenticated, service_role;
revoke all on function private.entity_slug_candidates(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.claim_entity_slug(text, uuid, text[]) from public, anon, authenticated, service_role;
revoke all on function private.assign_entity_slug() from public, anon, authenticated, service_role;
revoke all on function public.resolve_entity_slug(text, text) from public, anon, authenticated, service_role;
grant execute on function public.resolve_entity_slug(text, text) to authenticated;

-- Audit: the MIG-040 rules plus the four derived slug columns, which are never recorded as edits ----------------------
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
    ('show_series', 'id', 'excluded'), ('show_series', 'name', 'value'), ('show_series', 'type', 'value'),
    ('show_series', 'description', 'value'), ('show_series', 'artwork_url', 'image'), ('show_series', 'created_at', 'excluded'),
    ('show_series', 'slug', 'excluded'),
    ('artists', 'id', 'excluded'), ('artists', 'artist_name', 'value'), ('artists', 'disambiguation', 'value'),
    ('artists', 'spotify_id', 'value'), ('artists', 'spotify_url', 'link'), ('artists', 'image_url', 'image'),
    ('artists', 'is_active', 'value'), ('artists', 'genres', 'excluded'), ('artists', 'popularity', 'excluded'),
    ('artists', 'followers_count', 'excluded'), ('artists', 'last_checked', 'excluded'), ('artists', 'created_by', 'excluded'),
    ('artists', 'created_at', 'excluded'), ('artists', 'slug', 'excluded'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded'),
    ('secret_badge_definitions', 'id', 'excluded'), ('secret_badge_definitions', 'key', 'excluded'),
    ('secret_badge_definitions', 'spotify_id', 'value'), ('secret_badge_definitions', 'name', 'value'),
    ('secret_badge_definitions', 'description', 'presence'), ('secret_badge_definitions', 'image_url', 'image'),
    ('secret_badge_definitions', 'created_at', 'excluded'), ('secret_badge_definitions', 'scope', 'value'),
    ('secret_badge_definitions', 'archived_at', 'value'), ('secret_badge_definitions', 'first_awarded_at', 'excluded')
$$;
revoke all on function private.audit_rules() from public, anon, authenticated, service_role;

-- Global search: the MIG-036 body with each entity's slug ------------------------------------------------------------
create or replace function public.global_search(p_query text) returns jsonb
language sql stable security invoker set search_path = ''
as $$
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
    select m.id, m.slug, m.title, m.venue, m.city, m.date_time, m.poster_url, m.rank,
           row_number() over (order by m.rank, m.date_time < now(),
             case when m.date_time >= now() then m.date_time end, m.date_time desc, m.id) as position
    from (
      select s.id, s.slug, s.title, s.venue, s.city, s.date_time, s.poster_url,
             coalesce(private.search_rank(s.title, b.names, query.q),
                      private.search_rank(s.title, concat_ws(' ', b.names, s.venue, s.city), query.q) + 1) as rank
      from query cross join public.shows s left join billed b on b.show_id = s.id
      where private.search_key(concat_ws(' ', s.title, b.names, s.venue, s.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  artists as (
    select m.id, m.slug, m.name, m.disambiguation, m.on_spotify, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select a.id, a.slug, a.artist_name as name, a.disambiguation, a.spotify_id is not null as on_spotify, a.image_url,
             private.search_rank(a.artist_name, a.disambiguation, query.q) as rank,
             (select count(distinct l.show_id) from public.show_lineup l where l.artist_id = a.id) as show_count
      from query cross join public.artists a
      where private.search_key(concat_ws(' ', a.artist_name, a.disambiguation)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  venues as (
    select m.id, m.slug, m.name, m.city, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select v.id, v.slug, v.name, v.city, v.image_url, private.search_rank(v.name, v.city, query.q) as rank,
             (select count(*) from public.shows s where s.venue_id = v.id) as show_count
      from query cross join public.venues v
      where private.search_key(concat_ws(' ', v.name, v.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  series as (
    select m.id, m.slug, m.name, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.latest desc nulls last, lower(m.name), m.id) as position
    from (
      select g.id, g.slug, g.name, g.artwork_url as image_url, private.search_rank(g.name, null, query.q) as rank,
             (select count(*) from public.shows s where s.series_id = g.id) as show_count,
             (select max(s.date_time) from public.shows s where s.series_id = g.id) as latest
      from query cross join public.show_series g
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
$$;

revoke all on function public.global_search(text) from public, anon, authenticated, service_role;
grant execute on function public.global_search(text) to authenticated;

commit;
