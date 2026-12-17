-- Show Tracker V2 · performances and attendance review (V2.1 Task 6: FT-0066, FT-0067, FT-0068, FT-0074, FT-0292; MIG-074)
--
-- Before: a lineup entry (show_lineup) is one artist credit. A show attended is a past Going RSVP (DEC-117); which artists a
-- member saw is a per-entry selection (show_attendance_entries) that counts each artist once per show. A back-to-back (B2B)
-- set cannot be told from two separate sets, a second set by the same artist cannot be told from a repeated name, a specialty
-- set ("Detox") has no label, and nothing asks a member afterwards what they actually saw.
-- After:
--
-- 1. public.show_lineup gains two optional columns. Every existing row keeps both null, and null means exactly what a row
--    meant before: one artist, one set, no label.
--      set_tag    a short label for a specialty or alter-ego set ("Detox", "Sunrise set"). The entry stays under the canonical
--                 artist (artist_id), so releases, badges and artist pages are never fragmented (B-91); the tag only tells
--                 the set apart from the artist's other sets at the same show.
--      b2b_group  entries of one show that share the same non-null value are ONE performance (a back-to-back set). The lineup
--                 editor sends it on every entry; a group of one is cleared, so it only ever joins two or more.
--    A performance is the unit counted as a set seen: an entry with no group is a performance of its own, a group is one.
--    Nothing here makes a show count twice: shows attended, festival days and distinct artists are derived exactly as before
--    (lib/performances.ts); sets seen is a separate figure.
-- 2. public.set_show_lineup (the one lineup writer, baseline logic) accepts set_tag and b2b_group per entry, writes
--    them with the entry, copies them into the stored show_artists JSON the pages render, and counts a change of either as a
--    lineup change (the revision increases, so a member's stale attendance sheet is refused instead of applied to different
--    sets). A caller that sends neither key (Bulk Import, older clients) leaves tags and groups exactly as they are. The
--    function is otherwise the baseline definition; its signature, owner, SECURITY DEFINER setting, search_path and grants
--    are unchanged (CREATE OR REPLACE keeps them).
-- 3. public.attendance_reviews: a member's own record that they answered the optional post-show review of a show
--    ('confirmed') or put it aside ('dismissed'). It is only a prompt-suppression and dedup record: it is never attendance
--    (the rsvps row stays the single source, DEC-117), never read by statistics, Recap or badges, and the artist/set
--    selection itself stays in show_attendance_entries. Written through save_attendance_review (SECURITY INVOKER: grants and
--    RLS decide), which only accepts a show that has started and that the member is Going to.
--
-- 4. private.audit_rules() gains the two columns as excluded (the audit log's lineup snapshot does not carry them), because
--    every column of an audited table needs exactly one rule.
-- 5. public.attendance_overrides (the one reader of other members' artist selections, baseline logic, MIG-035) now reports the
--    entries a member selected as they were selected instead of spreading a selection over every billing of the same artist,
--    and reports a selection whenever it leaves out any entry (before: whenever it left out an ARTIST). That is what lets a
--    set-by-set selection count: ticking only the Detox set no longer also counts the same artist's main set. The artist view
--    is unchanged because the application re-expands a selection per artist (lib/artist-attendance.ts entriesSeen), and every
--    stored selection made before this migration already lists all of an artist's entries together (the sheet always toggled
--    an artist as a whole), so no historical record is reinterpreted. Signature, SECURITY DEFINER, search_path and grants are
--    unchanged (CREATE OR REPLACE keeps them).
--
-- Not changed: the badge evaluator, save_attendance_selection and every badge rule. Badges stay insert-only (DR-203); a
-- member's own selection save still shows and asks consent for any badge it would remove, exactly as before.
-- Account consolidation (private.consolidate_accounts) is not changed: attendance_reviews rows of a removed duplicate account
-- go with it; the only effect is that a review prompt can appear once more on the kept account.
--
-- Privileges (DATABASE section 2, DEC-081): the new table is revoked from PUBLIC and every API role before its minimal grant, RLS is on
-- with policies gated on private.is_member(), nothing is granted to anon or service_role.
--
-- Compatibility: the application in production reads none of these objects; the columns default to null and the replaced
-- function accepts every payload the old one did.

-- One transaction: a failure leaves nothing applied.
begin;

-- 1. Performance columns -------------------------------------------------------------------------------------------------

alter table public.show_lineup
  add column set_tag   text,
  add column b2b_group smallint,
  add constraint show_lineup_set_tag_check check (set_tag is null or (set_tag = btrim(set_tag) and char_length(set_tag) between 1 and 40)),
  add constraint show_lineup_b2b_group_range check (b2b_group is null or b2b_group between 0 and 199);
comment on column public.show_lineup.set_tag is
  'Label of a specialty or alter-ego set (V2.1 Task 6, FT-0068), for example Detox. The entry stays under its canonical artist; null is a regular set.';
comment on column public.show_lineup.b2b_group is
  'Entries of one show with the same non-null value are one back-to-back performance (FT-0066); null is a performance of its own. Written only by set_show_lineup, which clears a group of one.';

-- 2. The lineup writer ---------------------------------------------------------------------------------------------------

-- The one lineup writer: keeps stable entry ids and checks the lineup revision the caller has seen. Also saves each entry's
-- set label and whether it shares the set of the entry above it (V2.1 Task 6).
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
    from public.shows s where s.id = p_show_id for no key update;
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

-- 3. Audit rules -----------------------------------------------------------------------------------------------------------

-- Every column of an audited table needs exactly one rule. The audit log records a lineup as a snapshot of name, billing and
-- artist (private.audit_lineup_snapshot), which does not carry the two new columns, so they are excluded from the field audit
-- like the entry's slot and revision. (A copy of the 20261219100000 definition with two more rows.)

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

-- 4. Post-show review record ---------------------------------------------------------------------------------------------

create table public.attendance_reviews (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  show_id     uuid not null references public.shows (id) on delete cascade,
  status      text not null,
  reviewed_at timestamp with time zone not null default now(),
  constraint attendance_reviews_pkey primary key (user_id, show_id),
  constraint attendance_reviews_status_check check (status in ('confirmed', 'dismissed'))
);
create index attendance_reviews_show on public.attendance_reviews (show_id);
comment on table public.attendance_reviews is
  'A member''s own record that they answered (confirmed) or set aside (dismissed) the optional post-show review of a show they were Going to (FT-0074). Prompt suppression only: never attendance, never read by statistics, Recap or badges (DEC-117). Written through save_attendance_review.';

alter table public.attendance_reviews enable row level security;
revoke all on table public.attendance_reviews from public, anon, authenticated, service_role;
grant select on table public.attendance_reviews to authenticated;
grant insert (user_id, show_id, status, reviewed_at), update (status, reviewed_at) on table public.attendance_reviews to authenticated;

create policy attendance_reviews_select_own on public.attendance_reviews
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
-- Only for a show that has started and that the member is Going to: the same attendance rule as everywhere (lib/attendance.ts).
create policy attendance_reviews_insert_own on public.attendance_reviews
  for insert to authenticated
  with check (
    user_id = (select auth.uid()) and (select private.is_member())
    and exists (select 1 from public.shows s where s.id = attendance_reviews.show_id and s.date_time < now())
    and exists (select 1 from public.rsvps r where r.show_id = attendance_reviews.show_id and r.user_id = (select auth.uid()) and r.status = 'going')
  );
create policy attendance_reviews_update_own on public.attendance_reviews
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (
    user_id = (select auth.uid()) and (select private.is_member())
    and exists (select 1 from public.shows s where s.id = attendance_reviews.show_id and s.date_time < now())
    and exists (select 1 from public.rsvps r where r.show_id = attendance_reviews.show_id and r.user_id = (select auth.uid()) and r.status = 'going')
  );

-- Records the caller's answer to the review of one show. Confirmed is final for that show; dismissing a show that was already
-- confirmed changes nothing (a confirmed review is never downgraded by a late "not now").
create function public.save_attendance_review(p_show_id uuid, p_status text)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can review attendance.';
  end if;
  if p_status is null or p_status not in ('confirmed', 'dismissed') then
    raise exception using errcode = '22023', message = 'A review is confirmed or dismissed.';
  end if;
  if not exists (select 1 from public.shows s where s.id = p_show_id) then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;
  insert into public.attendance_reviews as a (user_id, show_id, status)
  values ((select auth.uid()), p_show_id, p_status)
  on conflict (user_id, show_id) do update
    set status = case when a.status = 'confirmed' then a.status else excluded.status end,
        reviewed_at = case when a.status = 'confirmed' and excluded.status = 'dismissed' then a.reviewed_at else now() end;
end;
$$;
comment on function public.save_attendance_review(p_show_id uuid, p_status text) is
  'Members: records the caller''s answer to the post-show review of one past Going show (FT-0074). Prompt suppression only. SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.save_attendance_review(p_show_id uuid, p_status text) from public, anon, authenticated, service_role;
grant execute on function public.save_attendance_review(p_show_id uuid, p_status text) to authenticated;

-- 5. Selections by set -----------------------------------------------------------------------------------------------------

create or replace function public.attendance_overrides(p_show_ids uuid[])
returns table (show_id uuid, user_id uuid, entry_ids uuid[])
language sql stable security definer set search_path = ''
as $$
  with chosen as (
    select s.show_id, s.user_id
      from public.show_attendance_selections s
      join public.shows sh on sh.id = s.show_id and sh.date_time < now()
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
