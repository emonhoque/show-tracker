-- MIG-140 (V2.3.1): an artist added to a lineup later also counts for the members who had already chosen their artists of that show.
--
-- Until now such a choice was closed: whoever had one did not get an artist added afterwards, and had to come back and tick it. The owner decided
-- that everybody who was there gets the artist, and takes it off in Artists Seen if they did not see it. What a member chose stays as it is:
--   the entries they had are kept, and so is what they left out. An artist who is on the lineup already, with no entry the member has, is one they
--     left out: another entry of that artist is not given to them. If such an artist is taken off the lineup and added again later, for example
--     while a lineup is corrected, that is remembered (left_out) and they stay left out. One the member had seen is given back.
--   a back-to-back set is seen as one. An artist who joins such a set counts for those who saw it. A new set with an artist the member left out
--     is not given to them.
--   reviewed_revision is not touched, so the artist stays marked as new until the member saves their choice again or confirms it.
-- It happens in public.set_show_lineup, the one function that writes the lineup of an existing past show, so Edit Show, the importers and members'
-- edits follow it alike. Members without a choice of their own see everybody, as before. No earlier addition is changed by this migration.
--
--   show_attendance_selections.left_out        the artists a member had left out when they were taken off the lineup.
--   private.carry_attendance_choices           gives the added entries to those members, and remembers who was left out.
--   public.set_show_lineup                     the text of the baseline, with one call before the removed entries go.
--   public.attendance_review_shows             a new artist is reported although it now counts already.
--   public.confirm_attendance_selection        the member keeps their choice as it is and has seen what was added.
--
-- Compatibility: signatures, rights and answers of the existing functions are unchanged; the previous application works with it.
-- Limits: joining two accounts, or merging the artist into another one meanwhile, forgets what was remembered; what is on the lineup is not affected.
-- Rollback: create set_show_lineup and attendance_review_shows from 20270103000100 again; drop the two new functions and the column. Entries already given stay: they
-- are ordinary entries of the member's choice.
begin;

alter table public.show_attendance_selections add column left_out text[] not null default '{}';
comment on column public.show_attendance_selections.left_out is
  'Artists the member had not selected when they were taken off the lineup, so adding them again does not select them: the key of private.lineup_artist_key, and billed:<name> beside the key of a linked artist. Written by private.carry_attendance_choices only.';

create function private.carry_attendance_choices(p_show_id uuid, p_kept uuid[], p_added uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  with billed as (
    select l.id, l.artist_id, l.b2b_group, l.id = any (p_added) as added, l.id = any (p_kept) as stays,
           private.lineup_artist_key(l.artist_id, l.billed_name) collate "C" as artist, private.artist_name_key(l.billed_name) collate "C" as name
      from public.show_lineup l where l.show_id = p_show_id
  ), before as (
    -- The entries that were there, and whether the member has them.
    select s.user_id, b.id, b.artist_id, b.artist, b.name, b.b2b_group, b.stays, a.entry_id is not null as chosen
      from public.show_attendance_selections s
     cross join billed b
      left join public.show_attendance_entries a on a.user_id = s.user_id and a.show_id = s.show_id and a.entry_id = b.id
     where s.show_id = p_show_id and not b.added
  ), offered as (
    select s.user_id, n.id, n.b2b_group,
           -- The same artist, also when only one of the two entries is linked: left out when it was there and none of it is chosen.
           -- An artist who is not there now: left out when they were when they were last taken off.
           coalesce((select not bool_or(o.chosen) from before o
                      where o.user_id = s.user_id
                        and (o.artist = n.artist or (o.name = n.name and (o.artist_id is null or n.artist_id is null)))),
                    s.left_out && array[n.artist, case when n.artist_id is null then 'billed:' else 'name:' end || n.name]) as left_out
      from public.show_attendance_selections s
     cross join billed n
     where s.show_id = p_show_id and n.added
  )
  insert into public.show_attendance_entries (user_id, show_id, entry_id)
  select f.user_id, p_show_id, f.id
    from offered f
   where not f.left_out
     and (f.b2b_group is null
          or coalesce((select bool_or(o.chosen) from before o where o.user_id = f.user_id and o.stays and o.b2b_group = f.b2b_group),
                      not exists (select 1 from offered x where x.user_id = f.user_id and x.b2b_group = f.b2b_group and x.left_out)))
  on conflict do nothing;

  -- The artists of the entries that go. One the member has is forgotten here, one they had left out is remembered, also when another entry replaces it. One that was new to them and not
  -- selected says nothing about them: what was remembered stays.
  with billed as (
    select l.id, l.artist_id, l.added_revision, l.id = any (p_kept) as stays,
           private.lineup_artist_key(l.artist_id, l.billed_name) collate "C" as artist, private.artist_name_key(l.billed_name) collate "C" as name
      from public.show_lineup l where l.show_id = p_show_id
  ), said as (
    select s.user_id, k.key,
           exists (select 1 from billed o join public.show_attendance_entries a on a.entry_id = o.id and a.user_id = s.user_id and a.show_id = s.show_id
                    where o.artist = g.artist or (o.name = g.name and (o.artist_id is null or g.artist_id is null))) as chosen,
           g.added_revision <= s.reviewed_revision as looked_at
      from public.show_attendance_selections s
     cross join billed g
     cross join lateral unnest(case when g.artist_id is null then array[g.artist] else array[g.artist, 'billed:' || g.name] end) k(key)
     where s.show_id = p_show_id and not g.stays
  ), answer as (
    select x.user_id, coalesce(array_agg(x.key) filter (where x.chosen), '{}') as had, coalesce(array_agg(x.key) filter (where not x.chosen and x.looked_at), '{}') as missed
      from said x group by x.user_id
  ), remembered as (
    select s.user_id, array(select distinct k from unnest(s.left_out || w.missed) k where not k = any (w.had) order by k) as left_out
      from public.show_attendance_selections s join answer w on w.user_id = s.user_id
     where s.show_id = p_show_id
  )
  update public.show_attendance_selections s set left_out = r.left_out
    from remembered r
   where s.show_id = p_show_id and s.user_id = r.user_id and s.left_out is distinct from r.left_out
$$;
revoke all on function private.carry_attendance_choices(uuid, uuid[], uuid[]) from public, anon, authenticated, service_role;

create or replace function public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_added uuid[] := '{}';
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
      v_added := v_added || v_id;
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

  -- While the removed entries are still there: they too say what a member left out.
  if v_changed then
    perform private.carry_attendance_choices(p_show_id, v_kept, v_added);
  end if;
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
$function$;

-- Owner-only action indicator: an artist of whom nothing was billed when the member last saved or confirmed their choice.
create or replace function public.attendance_review_shows(p_show_ids uuid[])
 RETURNS TABLE(show_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.show_id
    from public.show_attendance_selections s
    join public.shows sh on sh.id = s.show_id and sh.date_time < now()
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

create function public.confirm_attendance_selection(p_show_id uuid, p_lineup_revision integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can confirm their artists.';
  end if;
  -- Only the lineup the member was looking at; nothing about what counts is changed.
  update public.show_attendance_selections s set reviewed_revision = w.lineup_revision
    from public.shows w
   where s.user_id = (select auth.uid()) and s.show_id = p_show_id and w.id = s.show_id and w.recycled_at is null
     and w.lineup_revision = p_lineup_revision;
  return found;
end;
$$;
comment on function public.confirm_attendance_selection(uuid, integer) is
  'Members: keeps the caller''s own choice of artists of a show as it is and marks the lineup they looked at as seen, so an added artist is no longer new. False when the lineup is another one by now (V2.3.1).';
revoke all on function public.confirm_attendance_selection(uuid, integer) from public, anon, service_role;
grant execute on function public.confirm_attendance_selection(uuid, integer) to authenticated;

comment on table public.show_attendance_selections is
  'Customized artist attendance. No row means every artist on the lineup. An artist added later counts with a row too, unless the member had left that artist out.';
comment on column public.show_attendance_selections.reviewed_revision is
  'shows.lineup_revision when the member last saved or confirmed; entries added later are marked as new.';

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
