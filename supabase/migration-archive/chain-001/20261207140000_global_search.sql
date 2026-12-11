-- Phase 8A.1 (MIG-036): global search for signed-in members.
--
--   private.search_key(text)               text as search compares it: accents and case ignored.
--   private.search_rank(text, text, text)  null unless every query word occurs; otherwise how well the name matches.
--   public.global_search(text)             up to six matches each of shows, artists, venues, series and members
--                                          (the application shows five and says when there are more).
--
-- Search normalization is for search alone: artist identity keys (private.artist_name_key), reconciliation and duplicate
-- checks are unchanged, and results carry the stored spelling.
--
-- All three functions are SECURITY INVOKER: the member's own grants and RLS decide what is found, so a signed-in account
-- without a profile finds nothing. Additive: no table, column, policy or row changes. Application search depends on it.
-- Recover by dropping the three functions; the extension can stay.

begin;

create extension if not exists unaccent with schema extensions;

create function private.search_key(p_value text) returns text
language sql stable parallel safe set search_path = ''
as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, normalize(coalesce(p_value, ''), NFC)))
$$;

-- p_query is already a search key with single spaces. Words may be spread over the name and the other text.
-- 0 the name is the query, 1 starts with it, 2 every word starts a word of the name, 3 every word is inside the name,
-- 4 some word was found only in the other text.
create function private.search_rank(p_name text, p_other text, p_query text) returns integer
language sql stable parallel safe set search_path = ''
as $$
  with k as (
    select private.search_key(p_name) as name, private.search_key(p_other) as other,
           string_to_array(p_query, ' ') as words
  )
  select case
    when exists (select 1 from unnest(k.words) w where strpos(k.name || ' ' || k.other, w) = 0) then null
    when k.name = p_query then 0
    when starts_with(k.name, p_query) then 1
    when not exists (select 1 from unnest(k.words) w
                     where strpos(' ' || regexp_replace(k.name, '[^[:alnum:]]+', ' ', 'g'), ' ' || w) = 0) then 2
    when not exists (select 1 from unnest(k.words) w where strpos(k.name, w) = 0) then 3
    else 4
  end
  from k
$$;

create function public.global_search(p_query text) returns jsonb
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
    select m.id, m.title, m.venue, m.city, m.date_time, m.poster_url, m.rank,
           row_number() over (order by m.rank, m.date_time < now(),
             case when m.date_time >= now() then m.date_time end, m.date_time desc, m.id) as position
    from (
      select s.id, s.title, s.venue, s.city, s.date_time, s.poster_url,
             coalesce(private.search_rank(s.title, b.names, query.q),
                      private.search_rank(s.title, concat_ws(' ', b.names, s.venue, s.city), query.q) + 1) as rank
      from query cross join public.shows s left join billed b on b.show_id = s.id
      where private.search_key(concat_ws(' ', s.title, b.names, s.venue, s.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  artists as (
    select m.id, m.name, m.disambiguation, m.on_spotify, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select a.id, a.artist_name as name, a.disambiguation, a.spotify_id is not null as on_spotify, a.image_url,
             private.search_rank(a.artist_name, a.disambiguation, query.q) as rank,
             (select count(distinct l.show_id) from public.show_lineup l where l.artist_id = a.id) as show_count
      from query cross join public.artists a
      where private.search_key(concat_ws(' ', a.artist_name, a.disambiguation)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  venues as (
    select m.id, m.name, m.city, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select v.id, v.name, v.city, v.image_url, private.search_rank(v.name, v.city, query.q) as rank,
             (select count(*) from public.shows s where s.venue_id = v.id) as show_count
      from query cross join public.venues v
      where private.search_key(concat_ws(' ', v.name, v.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  series as (
    select m.id, m.name, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.latest desc nulls last, lower(m.name), m.id) as position
    from (
      select g.id, g.name, g.artwork_url as image_url, private.search_rank(g.name, null, query.q) as rank,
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

revoke all on function private.search_key(text) from public, anon, authenticated, service_role;
revoke all on function private.search_rank(text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.global_search(text) from public, anon, authenticated, service_role;
grant execute on function private.search_key(text) to authenticated;
grant execute on function private.search_rank(text, text, text) to authenticated;
grant execute on function public.global_search(text) to authenticated;

commit;
