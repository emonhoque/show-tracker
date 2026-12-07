-- Identity reconciliation report (read-only). One SELECT statement: it creates, changes and deletes nothing, and
-- calls no application function. Not a migration; never applied by `supabase db push`.
--
-- When to run: development checks, each V1-to-V2 import rehearsal, final import validation, and before any badge
-- evaluation or backfill on imported data. It depends only on the schema, never on particular rows or ids.
--
-- How to run: in the Supabase SQL Editor of the intended project, or with psql inside `begin read only; ... rollback;`.
-- Confirm the target project first. The result contains member names and show titles: keep it private. Only the
-- rows whose finding is `summary` (counts) are suitable for recording outside the private correction manifest.
--
-- Reading the result
--   confirmed  the database itself holds the evidence (an identifier, an ownership claim, a structural difference)
--   candidate  one plausible match; a person decides
--   ambiguous  several matches, or names that only look alike; never act without outside knowledge
--   info       context for review
-- Nothing is ever linked or merged by name. `original_names` keeps every spelling exactly as billed or recorded.
-- `refs` lists at most ten examples; `occurrences` is the full count.

with
lineup as (
  select l.show_id, l.slot, l.billed_name, l.artist_id,
         s.date_time,
         to_char(s.date_time at time zone 'America/New_York', 'YYYY-MM-DD') || ' ' || s.title
           || ' [show ' || s.id || ', entry ' || (l.slot + 1) || ']' as ref,
         -- The stored billing JSON counts as evidence for this entry only when it still names the same act.
         case when btrim(s.show_artists -> l.slot::integer ->> 'artist') = btrim(l.billed_name)
              then nullif(btrim(s.show_artists -> l.slot::integer ->> 'spotify_id'), '') end as billed_spotify_id
    from public.show_lineup l
    join public.shows s on s.id = l.show_id
),
legacy_records as (
  select name as raw, 'rsvps' as source from public.rsvps where user_id is null and name is not null
  union all select legacy_user_name, 'show_costs' from public.show_costs where legacy_user_name is not null
  union all select legacy_user_name, 'user_badges' from public.user_badges where legacy_user_name is not null
  union all select legacy_user_name, 'merch_items' from public.merch_items where legacy_user_name is not null
  union all select legacy_user_name, 'user_artists' from public.user_artists where legacy_user_name is not null
),
legacy_names as (
  select raw from legacy_records
  union select legacy_name from public.legacy_identities
),
strings as (
  select billed_name as raw from lineup
  union select artist_name from public.artists
  union select raw from legacy_names
  union select display_name from public.profiles
),
-- `key` mirrors the application (NFC, JavaScript whitespace, ASCII case) on both sides of the MIG-034 upgrade.
-- `loose` also drops punctuation and spaces; it only ever produces ambiguous findings.
keys as (
  select raw, key, translate(key, ' !"#$%&''()*+,-./:;<=>?@[\]^_`{|}~‘’“”–—·•', '') as loose
    from (
      select raw, translate(btrim(regexp_replace(normalize(raw, NFC) collate "C",
               '[\t\n\v\f\r    -     　﻿]+', ' ', 'g')),
               'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') collate "C" as key
        from strings
       where raw is not null
    ) normalized
),
identities as (
  select a.id, a.artist_name, a.spotify_id, a.spotify_url, k.key, k.loose,
         a.artist_name || coalesce(' (' || a.disambiguation || ')', '') || ' [artist ' || a.id
           || case when a.spotify_id is null then ', no Spotify ID' else ', Spotify ' || a.spotify_id end
           || ', ' || (select count(*) from public.show_lineup l where l.artist_id = a.id) || ' lineup entries]' as ref
    from public.artists a
    join keys k on k.raw = a.artist_name
),
unresolved as (
  select e.*, k.key, k.loose
    from lineup e
    join keys k on k.raw = e.billed_name
   where e.artist_id is null
),
-- Unresolved entries whose own stored Spotify ID is that of an identity.
identified as (
  select u.*, i.id as identity_id, i.ref as identity_ref
    from unresolved u
    join identities i on i.spotify_id = u.billed_spotify_id
),
named as (
  select u.*, i.id as identity_id, i.ref as identity_ref,
         count(*) over (partition by u.show_id, u.slot) as identity_count
    from unresolved u
    join identities i on i.key = u.key
   where not exists (select 1 from identified d where d.show_id = u.show_id and d.slot = u.slot)
),
json_entries as (
  select s.id as show_id, (e.ordinality - 1)::integer as slot,
         btrim(e.value ->> 'artist') as name, nullif(e.value ->> 'artist_id', '') as artist_id
    from public.shows s
   cross join lateral jsonb_array_elements(
           case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end
         ) with ordinality as e(value, ordinality)
   where jsonb_typeof(e.value) = 'object' and coalesce(btrim(e.value ->> 'artist'), '') <> ''
),
lineup_differences as (
  select coalesce(j.show_id, l.show_id) as show_id, coalesce(j.slot, l.slot) as slot,
         case when l.show_id is null then 'in the billing JSON only'
              when j.show_id is null then 'in show_lineup only'
              when j.name is distinct from btrim(l.billed_name) then 'different names'
              else 'different artist links' end as difference,
         coalesce(l.billed_name, j.name) as name
    from json_entries j
    full join public.show_lineup l on l.show_id = j.show_id and l.slot = j.slot
   where j.show_id is null or l.show_id is null
      or j.name is distinct from btrim(l.billed_name)
      or j.artist_id is distinct from l.artist_id::text
),
claimed_leftovers as (
  select li.legacy_name, li.user_id, r.show_id,
         to_char(s.date_time at time zone 'America/New_York', 'YYYY-MM-DD') || ' ' || s.title || ' [show ' || s.id || ']' as ref,
         exists (select 1 from public.rsvps own where own.show_id = r.show_id and own.user_id = li.user_id) as account_has_rsvp,
         r.status = 'going' and exists (select 1 from public.rsvps own
           where own.show_id = r.show_id and own.user_id = li.user_id and own.status = 'going') as both_going,
         r.status = 'going' and exists (select 1 from public.rsvps own
           where own.show_id = r.show_id and own.user_id = li.user_id and own.status <> 'going') as account_says_otherwise
    from public.rsvps r
    join public.legacy_identities li on li.legacy_name = r.name and li.user_id is not null
    join public.shows s on s.id = r.show_id
   where r.user_id is null
),
findings (position, finding, confidence, subject, original_names, occurrences, refs, action) as (
  select 10, 'unresolved_artist', 'info', key,
         array_agg(distinct billed_name), count(*), (array_agg(ref order by date_time, ref))[1:10],
         'Counted under this billed name. Link in Edit Show only when the artist is known.'
    from unresolved group by key

  union all
  select 20, 'artist_spelling_variants', 'info', k.key,
         array_agg(distinct e.billed_name), count(*), (array_agg(e.ref order by e.date_time, e.ref))[1:10],
         'Same name key; unresolved spellings already count together. Billed text is preserved.'
    from lineup e join keys k on k.raw = e.billed_name
   group by k.key having count(distinct e.billed_name) > 1

  union all
  select 30, 'unresolved_matches_identity', 'confirmed', key,
         array_agg(distinct billed_name), count(*), array[min(identity_ref)] || (array_agg(ref order by date_time, ref))[1:9],
         'The entry carries this identity''s Spotify ID. Link it in Edit Show or the reviewed import step.'
    from identified group by key, identity_id

  union all
  select 31, 'unresolved_matches_identity', case when max(identity_count) = 1 then 'candidate' else 'ambiguous' end, key,
         array_agg(distinct billed_name), count(distinct (show_id, slot)),
         (select array_agg(x order by x) from unnest(array_agg(distinct identity_ref)) x) || (array_agg(distinct ref))[1:5],
         'Same name only. A person confirms it is the same artist before linking.'
    from named group by key

  union all
  select 32, 'unresolved_resembles_identity', 'ambiguous', u.key,
         array_agg(distinct u.billed_name), count(distinct (u.show_id, u.slot)),
         (array_agg(distinct i.ref))[1:5] || (array_agg(distinct u.ref))[1:5],
         'Names differ in punctuation or spacing. Treat as different artists unless confirmed.'
    from unresolved u
    join identities i on i.loose = u.loose and i.key <> u.key
   where u.loose <> ''
     and not exists (select 1 from identities x where x.key = u.key)
     and not exists (select 1 from identified d where d.show_id = u.show_id and d.slot = u.slot)
   group by u.key

  union all
  select 40, 'duplicate_identity', 'confirmed', a.key,
         array[a.artist_name, b.artist_name], 2, array[a.ref, b.ref],
         'One identity links to the other''s Spotify profile. No merge tool: relink lineups, then delete the unused one.'
    from identities a
    join identities b on b.id <> a.id
     and b.spotify_url = 'https://open.spotify.com/artist/' || a.spotify_id

  union all
  select 41, 'duplicate_identity', 'ambiguous', loose,
         array_agg(distinct artist_name), count(*), (array_agg(ref order by ref))[1:10],
         'Names alike. Different artists may share a name; add a note to tell them apart, or review.'
    from identities where loose <> '' group by loose having count(*) > 1

  union all
  select 50, 'spotify_conflict', 'confirmed', e.billed_name,
         array_agg(distinct e.billed_name), count(*), array[min(i.ref)] || (array_agg(e.ref order by e.date_time, e.ref))[1:9],
         'The billing JSON names a different Spotify artist than the linked identity. Review the link.'
    from lineup e join identities i on i.id = e.artist_id
   where e.billed_spotify_id is not null and e.billed_spotify_id is distinct from i.spotify_id
   group by e.billed_name, i.id

  union all
  select 51, 'spotify_conflict', 'confirmed', key,
         array[artist_name], 1, array[ref],
         'The identity''s Spotify ID and Spotify link disagree. Correct it in the artist editor.'
    from identities
   where spotify_id is not null and spotify_url is not null
     and spotify_url <> 'https://open.spotify.com/artist/' || spotify_id

  union all
  select 52, 'spotify_conflict', 'ambiguous', key,
         array_agg(distinct billed_name), count(distinct billed_spotify_id),
         (array_agg(ref || ' Spotify ' || billed_spotify_id order by date_time, ref))[1:10],
         'One unresolved name carries different Spotify IDs: probably different artists counted together.'
    from unresolved where billed_spotify_id is not null
   group by key having count(distinct billed_spotify_id) > 1

  union all
  select 53, 'spotify_id_without_identity', 'candidate', u.key,
         array_agg(distinct u.billed_name), count(*), (array_agg(u.ref || ' Spotify ' || u.billed_spotify_id order by u.date_time, u.ref))[1:10],
         'No identity has this Spotify ID. Create or find the artist, then link.'
    from unresolved u
   where u.billed_spotify_id is not null
     and not exists (select 1 from identities i where i.spotify_id = u.billed_spotify_id)
   group by u.key

  union all
  select 60, 'lineup_differs_from_billing', 'confirmed',
         to_char(s.date_time at time zone 'America/New_York', 'YYYY-MM-DD') || ' ' || s.title,
         array_agg(distinct d.name), count(*),
         array['show ' || s.id] || (array_agg('entry ' || (d.slot + 1) || ': ' || d.difference order by d.slot))[1:9],
         'Statistics read show_lineup only. Populate it on import, or save the lineup in Edit Show.'
    from lineup_differences d join public.shows s on s.id = d.show_id
   group by s.id

  union all
  select 70, 'member_name_variants', 'ambiguous', k.key,
         array_agg(distinct n.raw), count(distinct n.raw),
         array['shows listing two of these spellings: ' || (
           select count(*) from (
             select r.show_id from public.rsvps r join keys rk on rk.raw = r.name
              where rk.key = k.key group by r.show_id having count(distinct r.name) > 1
           ) shared)],
         'Never merged by name. If one person is confirmed, map every spelling to their invitation.'
    from legacy_names n join keys k on k.raw = n.raw
   group by k.key having count(distinct n.raw) > 1

  union all
  select 71, 'unclaimed_name_matches_account', 'ambiguous', k.key,
         array[li.legacy_name] || array_agg(p.display_name order by p.id), count(*),
         array_agg('account ' || p.id order by p.id),
         'A display name proves nothing. An administrator confirms the person, then maps the legacy name.'
    from public.legacy_identities li
    join keys k on k.raw = li.legacy_name
    join public.profiles p on true
    join keys pk on pk.raw = p.display_name and pk.key = k.key
   where li.user_id is null
   group by k.key, li.legacy_name

  union all
  select 72, 'claimed_member_counted_twice', 'confirmed', legacy_name,
         array[legacy_name], count(*), (array_agg(ref order by ref))[1:10],
         'The account and a name-only row are both Going. Community statistics count the person once and keep the row. Record it and decide whether the row stays.'
    from claimed_leftovers where both_going group by legacy_name

  union all
  select 73, 'claimed_records_not_attached', 'confirmed', li.legacy_name,
         array[li.legacy_name], count(*),
         (array_agg(distinct r.source))[1:10],
         'Re-run the claim for this account (public.admin_apply_legacy_claims).'
    from public.legacy_identities li
    join (
      select legacy_name as raw, 'rsvps' as source from claimed_leftovers where not account_has_rsvp
      union all select legacy_user_name, 'show_costs' from public.show_costs where user_id is null
      union all select legacy_user_name, 'merch_items' from public.merch_items where user_id is null
    ) r on r.raw = li.legacy_name
   where li.user_id is not null
   group by li.legacy_name

  union all
  select 74, 'legacy_name_not_registered', 'confirmed', r.raw,
         array[r.raw], count(*), (array_agg(distinct r.source))[1:10],
         'Run public.admin_seed_legacy_identities() after the import.'
    from legacy_records r
   where not exists (select 1 from public.legacy_identities li where li.legacy_name = r.raw)
   group by r.raw

  union all
  select 75, 'claimed_status_conflict', 'ambiguous', legacy_name,
         array[legacy_name], count(*), (array_agg(ref order by ref))[1:10],
         'The name-only row is Going but the account is Maybe or Not Going, so the person still counts as attending. Confirm which is right.'
    from claimed_leftovers where account_says_otherwise group by legacy_name
),
totals (position, metric, value) as (
  select 1, 'shows', count(*) from public.shows
  union all select 2, 'shows with a lineup', count(distinct show_id) from public.show_lineup
  union all select 3, 'lineup entries', count(*) from public.show_lineup
  union all select 4, 'unresolved lineup entries', count(*) from public.show_lineup where artist_id is null
  union all select 5, 'artist identities', count(*) from public.artists
  union all select 6, 'artist identities without a Spotify ID', count(*) from public.artists where spotify_id is null
  union all select 7, 'legacy member names', count(*) from public.legacy_identities
  union all select 8, 'legacy member names unclaimed', count(*) from public.legacy_identities where user_id is null
)
select finding, confidence, subject, original_names, occurrences, refs, action
  from (
    select 0 as section, position, 'summary' as finding, 'info' as confidence, metric as subject,
           null::text[] as original_names, value as occurrences, null::text[] as refs, null::text as action
      from totals
    union all
    select 1, min(position), 'summary', confidence, 'findings: ' || finding, null, count(*), null, null
      from findings group by finding, confidence
    union all
    select 2, position, finding, confidence, subject, original_names, occurrences, refs, action
      from findings
  ) report
 order by section, position, confidence, subject;
