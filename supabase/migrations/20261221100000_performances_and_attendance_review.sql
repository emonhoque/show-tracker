-- Show Tracker V2 · performances and attendance review (V2.1 Task 6: FT-0066, FT-0067, FT-0068, FT-0074, FT-0292; MIG-076)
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
-- 6. private.consolidate_accounts (last defined by MIG-075) gains the post-show review answers: both accounts are one person, so
--    a show either account answered stays answered once on the kept account (confirmed beats dismissed; the kept account's on a
--    tie), the other row is archived, and the rows are in the locks, the before and after counts and the leftover check. Nothing
--    else in the function changes: the calendar link revocation, the notification device, choice and pending-delivery retirement,
--    guests, the checklist and the Event Companion rows are exactly as MIG-075 left them. Review answers never change attendance.
-- 7. Three read-only SECURITY DEFINER functions for the notification job (service_role only), so the attendance-review producer
--    reads active members who are Going to a started show with no review answer, without any table privilege (DR-416).
--
-- Privileges (DATABASE section 2, DEC-081): the new table is revoked from PUBLIC and every API role before its minimal grant, RLS is on
-- with policies gated on private.is_member(), nothing is granted to anon or service_role on the table; the two job functions are
-- executable by service_role alone.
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

-- 6. Account consolidation ----------------------------------------------------------------------------------------------------
-- private.consolidate_accounts (last defined by 20261220100000, MIG-075) is replaced with one added block, one lock, and the new
-- table in the before and after counts and the leftover check; everything else is that definition, unchanged (including the
-- calendar credential revocation and the notification device, choice and pending-delivery retirement). Grants (none) and the
-- comment are kept by CREATE OR REPLACE.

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

  return jsonb_build_object('status', 'consolidated', 'consolidation_id', v_id, 'counts', v_counts,
    'superseded_rows', v_dropped);
end;
$$;

-- 7. Notification job reads (DR-416) --------------------------------------------------------------------------------------------
-- The attendance-review producer is a step of the existing notification job (lib/notifications/consumers/attendance-review.ts),
-- which runs as service_role. service_role has no table privilege on attendance_reviews or show_schedule_items (private to the
-- member and to the companion), so, as for the reminder step, it reads through SECURITY DEFINER functions: stable, read only,
-- search_path fixed, execute for service_role alone. They return only ACTIVE members (private.account_is_active) who are Going to
-- a show that has started and who have no review answer yet, and the shows involved. They never read or return a member's planned
-- sets, checklist, attendance selection, tickets, costs or notes.

-- Pairs of (show, member): started in the window, the member is Going and has not answered the review.
create function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
returns table (show_id uuid, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, r.user_id
    from public.shows s
    join public.rsvps r on r.show_id = s.id
   where s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
     and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$$;
comment on function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone) is
  'Active members who are Going to a show that started within a window of at most 14 days and have not answered its post-show review, for the service-role attendance-review step (FT-0074). SECURITY DEFINER; service role only.';

-- The shows of those pairs, with the published timetable (when a show is over) and the group they belong to. Whether a group is a
-- Festival is read by the job from the group's id and type, which service_role may already read; no function here touches the
-- group table (an invariant of the baseline tests: only the audit log and the data overview do).
create function public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone)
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
   where s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and exists (select 1 from public.rsvps r
                  where r.show_id = s.id and r.status = 'going' and r.user_id is not null and private.account_is_active(r.user_id)
                    and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id))
   order by s.date_time, s.id
   limit 2000;
$$;
comment on function public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone) is
  'The shows behind notification_review_candidates, with their published timetable and group, for the service-role attendance-review step (FT-0074). SECURITY DEFINER; service role only.';

-- Every day of the given groups near the window, with its timetable: a festival edition is over only when its last day is.
create function public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone)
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
   where s.series_id = any (coalesce(p_series, '{}'::uuid[])) and cardinality(coalesce(p_series, '{}'::uuid[])) <= 50
     and s.date_time >= p_from - interval '10 days' and s.date_time < p_to + interval '30 days' and p_to - p_from <= interval '14 days'
   order by s.date_time, s.id
   limit 2000;
$$;
comment on function public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone) is
  'The days of up to 50 groups near a window, with their timetables, for the service-role attendance-review step (FT-0074). SECURITY DEFINER; service role only.';

revoke all on function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone)
  from public, anon, authenticated, service_role;
grant execute on function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone)
  to service_role;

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
