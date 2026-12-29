-- MIG-149 (V2.3.3, FT-0391): Set of the Night, one favorite set of a member for each show they went to, and the one rule by which a chosen set
-- survives a change of its lineup. The Hall of Fame (MIG-150) uses the same rule.
--
-- It records taste, nothing else: no statistic, badge, goal, Recap figure or notification reads it, and attendance is never changed by it
-- (DEC-117). A festival day is its own show, so the one pick per show is one pick per festival day (DEC-930).
--
-- A set is a performance of the lineup (lib/performances.ts): an entry of show_lineup on its own, or every entry sharing one b2b_group. A choice
-- stores the exact, sorted entry ids of that performance. It is shown only while it holds (private.set_of_the_night_state): the show is live
-- and has started, the member is still Going, a performance with exactly those entries is on the lineup, and the member counts it as seen.
-- Otherwise it is kept, hidden, for its member only. An entry that set_show_lineup keeps (spelling, billing, order, linking, label) keeps the choice.
--
-- When the set itself goes and comes back (DEC-1014 (4)): an artist taken off a lineup and added again is a new entry. The choice follows to it only
-- when it is the original set without doubt, decided in public.set_show_lineup, the one function that rewrites a lineup (Edit Show, the importers and
-- corrections by file all use it), by private.follow_chosen_sets:
--   * the same show; every entry linked to an artist record, and exactly the same artists, none more or fewer. A name without a record is no identity;
--   * the same set label, no label being one of its own;
--   * exactly one such set was there when it went, and exactly one is there now;
--   * its entries are the original ones or were added by this very save. A set that stood beside the original, or came later as something else and was
--     changed to look like it, is another performance;
-- Stage and start time add nothing: the timetable never names an entry in the save that brings it. In doubt nothing moves, then or later: the choice stays hidden and its member chooses again. What the lineup looked like when a chosen set went is kept
-- in private.departed_sets, which names no member and only exists while somebody's choice waits.
-- Limit: merging the artist into another one while the set is away forgets it, as MIG-140 does for attendance; the choice stays hidden.
--
-- Access. Nobody writes the table directly: save_set_of_the_night and clear_set_of_the_night act for the caller only and check here, on the server.
-- A member reads their own rows; show_sets_of_the_night tells any member whose current picks a live show has. Anonymous callers have no grant. A
-- recycled show's picks are hidden and refused like its other records; a removed member's go with the account; joining two accounts moves them.
--
-- Compatibility: additive. Three functions are replaced, each with its newest text plus what is named here: private.show_has_other_member_records
-- (baseline r2; a pick is another member's record on the show, FT-0058), private.consolidate_accounts (MIG-137; the new table) and
-- public.set_show_lineup (MIG-140; two calls). Signatures, rights and answers are unchanged; the previous application works with it.
-- Rollback: create set_show_lineup from MIG-140, consolidate_accounts from MIG-137 and show_has_other_member_records from 20270103000100 again;
-- drop the three public functions, the private ones and both tables.
begin;

create table public.sets_of_the_night (
  user_id    uuid not null,
  show_id    uuid not null,
  entry_ids  uuid[] not null,
  label      text not null,
  chosen_at  timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint sets_of_the_night_pkey primary key (user_id, show_id),
  constraint sets_of_the_night_entries check (cardinality(entry_ids) between 1 and 200 and array_position(entry_ids, null) is null),
  constraint sets_of_the_night_label_length check (char_length(label) between 1 and 1000)
);
alter table public.sets_of_the_night
  add constraint sets_of_the_night_user_fkey foreign key (user_id) references public.profiles (id) on delete cascade;
alter table public.sets_of_the_night
  add constraint sets_of_the_night_show_fkey foreign key (show_id) references public.shows (id) on delete cascade;
create index sets_of_the_night_show on public.sets_of_the_night using btree (show_id);
alter table public.sets_of_the_night enable row level security;
comment on table public.sets_of_the_night is
  'A member''s Set of the Night: one favorite set of a show they went to (FT-0391). Taste only: never attendance, never read by statistics, badges, goals or Recap (DEC-117). Written only by save_set_of_the_night and clear_set_of_the_night.';
comment on column public.sets_of_the_night.entry_ids is
  'The show_lineup ids of the chosen performance, sorted: one entry, or every entry of one back-to-back set. Shown only while exactly these entries are still one performance (private.set_of_the_night_state); never rewritten to another set.';
comment on column public.sets_of_the_night.label is
  'The set as it read when chosen ("Alpha b2b Beta (Detox)"), for the member''s own export and a pick that is no longer on the lineup.';

revoke all on table public.sets_of_the_night from public, anon, authenticated, service_role;
grant select on table public.sets_of_the_night to authenticated;
create policy sets_of_the_night_select_own
  on public.sets_of_the_night
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy sets_of_the_night_hide_recycled_show
  on public.sets_of_the_night
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create trigger sets_of_the_night_refuse_recycled_show before insert or update of show_id on public.sets_of_the_night
  for each row execute function private.refuse_recycled_show_reference();

-- The performances of one show, as lib/performances.ts makes them: entries sharing a b2b_group are one, any other entry is its own.
-- entry_ids is sorted, which is how a choice stores them; label is lib/lineup-display.ts performanceText. artist_ids (sorted) is null when an entry
-- is not linked to an artist record. Called only by the functions below.
create function private.show_performances(p_show_id uuid)
 RETURNS TABLE(entry_ids uuid[], label text, first_slot smallint, artist_ids uuid[], set_tag text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select array_agg(l.id order by l.id),
         left(string_agg(l.billed_name || coalesce(' (' || l.set_tag || ')', ''), ' b2b ' order by l.slot), 1000),
         min(l.slot),
         case when bool_and(l.artist_id is not null) then array_agg(l.artist_id order by l.artist_id) end,
         (array_agg(l.set_tag order by l.slot) filter (where l.set_tag is not null))[1]
    from public.show_lineup l
   where l.show_id = p_show_id
   group by coalesce('b2b:' || l.b2b_group::text, l.id::text)
$function$;
revoke all on function private.show_performances(uuid) from public, anon, authenticated, service_role;

-- What was known of a chosen set when it left the lineup. No member is named; a row goes as soon as no choice waits for it.
create table private.departed_sets (
  show_id    uuid not null references public.shows (id) on delete cascade,
  entry_ids  uuid[] not null,
  artist_ids uuid[],
  set_tag    text,
  strangers  uuid[] not null,
  certain    boolean not null,
  constraint departed_sets_pkey primary key (show_id, entry_ids)
);
alter table private.departed_sets enable row level security;
revoke all on table private.departed_sets from public, anon, authenticated, service_role;
comment on table private.departed_sets is
  'Sets that a member chose as a favorite and that are not on the lineup now (MIG-149): what tells whether a later set is the same one. strangers are the entries that were on the lineup without being part of it; certain is false once it can no longer be told apart. Written by private.follow_chosen_sets only.';

-- The sets of one show that somebody chose. The Hall of Fame adds its own in MIG-150.
create function private.chosen_sets(p_show_id uuid)
 RETURNS TABLE(entry_ids uuid[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select t.entry_ids from public.sets_of_the_night t where t.show_id = p_show_id
$function$;
revoke all on function private.chosen_sets(uuid) from public, anon, authenticated, service_role;

-- Gives every choice of one set its new entries. The rows are taken in the order of their members, so two saves cannot wait for each other.
create function private.move_chosen_set(p_show_id uuid, p_from uuid[], p_to uuid[], p_label text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.sets_of_the_night t where t.show_id = p_show_id and t.entry_ids = p_from order by t.user_id for update;
  update public.sets_of_the_night t set entry_ids = p_to, label = p_label where t.show_id = p_show_id and t.entry_ids = p_from;
end;
$function$;
revoke all on function private.move_chosen_set(uuid, uuid[], uuid[], text) from public, anon, authenticated, service_role;

-- After a lineup was rewritten: p_before is what private.show_performances said before. The rule is in the header. SECURITY INVOKER, called by
-- set_show_lineup, which runs with its owner's rights and holds the show.
create function private.follow_chosen_sets(p_show_id uuid, p_before jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_now  jsonb;
  v_gone record;
  v_same jsonb;
begin
  if not exists (select 1 from private.chosen_sets(p_show_id)) then
    delete from private.departed_sets d where d.show_id = p_show_id;
    return;
  end if;
  select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) into v_now from private.show_performances(p_show_id) p;

  -- Nobody waits for it any more, or exactly its entries are one set again.
  delete from private.departed_sets d
   where d.show_id = p_show_id
     and (not exists (select 1 from private.chosen_sets(p_show_id) c where c.entry_ids = d.entry_ids)
          or exists (select 1 from jsonb_array_elements(v_now) n where n -> 'entry_ids' = to_jsonb(d.entry_ids)));

  -- Chosen sets that went with this save.
  insert into private.departed_sets (show_id, entry_ids, artist_ids, set_tag, strangers, certain)
  select p_show_id, b.entry_ids, b.artist_ids, b.set_tag,
         array(select e.id from jsonb_to_recordset(p_before) x(entry_ids uuid[]) cross join lateral unnest(x.entry_ids) e(id) where e.id <> all (b.entry_ids)),
         b.artist_ids is not null
         and (select count(*) from jsonb_to_recordset(p_before) x(artist_ids uuid[], set_tag text)
               where x.artist_ids = b.artist_ids and x.set_tag is not distinct from b.set_tag) = 1
    from jsonb_to_recordset(p_before) b(entry_ids uuid[], artist_ids uuid[], set_tag text)
   where exists (select 1 from private.chosen_sets(p_show_id) c where c.entry_ids = b.entry_ids)
     and not exists (select 1 from jsonb_array_elements(v_now) n where n -> 'entry_ids' = to_jsonb(b.entry_ids))
  on conflict do nothing;

  for v_gone in select * from private.departed_sets d where d.show_id = p_show_id and d.certain order by d.entry_ids for update loop
    select coalesce(jsonb_agg(n), '[]'::jsonb) into v_same from jsonb_array_elements(v_now) n
     where n -> 'artist_ids' = to_jsonb(v_gone.artist_ids) and n ->> 'set_tag' is not distinct from v_gone.set_tag;
    if jsonb_array_length(v_same) = 0 then continue; end if;
    -- One at most is the original: two that look like it can never be told apart, and one that stood beside it is not it.
    if jsonb_array_length(v_same) > 1
       or exists (select 1 from jsonb_array_elements_text(v_same -> 0 -> 'entry_ids') e where e::uuid = any (v_gone.strangers)) then
      update private.departed_sets d set certain = false where d.show_id = p_show_id and d.entry_ids = v_gone.entry_ids;
      continue;
    end if;
    perform private.move_chosen_set(p_show_id, v_gone.entry_ids,
      array(select e::uuid from jsonb_array_elements_text(v_same -> 0 -> 'entry_ids') e order by 1), v_same -> 0 ->> 'label');
    delete from private.departed_sets d where d.show_id = p_show_id and d.entry_ids = v_gone.entry_ids;
  end loop;

  -- Whatever is on the lineup now and was not part of the set is another performance, also when it is changed to look like it later.
  update private.departed_sets d
     set strangers = array(select distinct k from unnest(d.strangers || array(select l.id from public.show_lineup l where l.show_id = p_show_id)) k
                            where k <> all (d.entry_ids) order by k)
   where d.show_id = p_show_id;
end;
$function$;
revoke all on function private.follow_chosen_sets(uuid, jsonb) from public, anon, authenticated, service_role;

-- Whether one pick is shown: 'current', or why not. The attendance rule is lib/attendance.ts (Going, and the show has started); "seen" is
-- lib/performances.ts seenPerformances (no stored selection: every set; else a set with a selected entry). Called only by the functions below.
create function private.set_of_the_night_state(p_user uuid, p_show_id uuid, p_entry_ids uuid[])
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    when not exists (select 1 from public.shows s where s.id = p_show_id and s.recycled_at is null and s.date_time < now())
      or not exists (select 1 from public.rsvps r where r.show_id = p_show_id and r.user_id = p_user and r.status = 'going') then 'not_attended'
    when not exists (select 1 from private.show_performances(p_show_id) p where p.entry_ids = p_entry_ids) then 'lineup_changed'
    when exists (select 1 from public.show_attendance_selections a where a.user_id = p_user and a.show_id = p_show_id)
     and not exists (select 1 from public.show_attendance_entries e
                      where e.user_id = p_user and e.show_id = p_show_id and e.entry_id = any (p_entry_ids)) then 'not_seen'
    else 'current'
  end
$function$;
revoke all on function private.set_of_the_night_state(uuid, uuid, uuid[]) from public, anon, authenticated, service_role;

-- SECURITY DEFINER: members have no write grant on the table, so that every pick passes the checks here. The caller is auth.uid() alone.
create function public.save_set_of_the_night(p_show_id uuid, p_entry_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_entries uuid[];
  v_label text;
  v_state text;
  v_before uuid[];
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can choose a Set of the Night.';
  end if;
  v_entries := array(select distinct e from unnest(coalesce(p_entry_ids, '{}'::uuid[])) e where e is not null order by e);
  if cardinality(v_entries) = 0 or cardinality(v_entries) > 200 or cardinality(v_entries) <> cardinality(p_entry_ids) then
    raise exception using errcode = '22023', message = 'Choose one set.';
  end if;
  -- The show first, then the member's answer and attendance version: a lineup save, an answer or an attendance save in progress is
  -- waited for, and what is checked below is what they left.
  perform 1 from public.shows s where s.id = p_show_id and s.recycled_at is null for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;
  perform 1 from public.rsvps r where r.show_id = p_show_id and r.user_id = v_user for share;
  perform 1 from public.member_attendance_state m where m.user_id = v_user for share;

  v_state := private.set_of_the_night_state(v_user, p_show_id, v_entries);
  if v_state = 'not_attended' then
    raise exception using errcode = '42501', hint = 'not_attended', message = 'Only a past show you went to can have a Set of the Night.';
  elsif v_state = 'lineup_changed' then
    raise exception using errcode = 'PT409', hint = 'lineup', message = 'That set is no longer on the lineup. Reload and choose again.';
  elsif v_state = 'not_seen' then
    raise exception using errcode = 'PT403', hint = 'not_seen', message = 'Only a set you saw can be your Set of the Night.';
  end if;
  select p.label into v_label from private.show_performances(p_show_id) p where p.entry_ids = v_entries;

  select t.entry_ids into v_before from public.sets_of_the_night t where t.user_id = v_user and t.show_id = p_show_id for update;
  if v_before is not distinct from v_entries then
    update public.sets_of_the_night set label = v_label where user_id = v_user and show_id = p_show_id and label is distinct from v_label;
    return jsonb_build_object('status', 'unchanged', 'entry_ids', to_jsonb(v_entries));
  end if;
  insert into public.sets_of_the_night as t (user_id, show_id, entry_ids, label)
  values (v_user, p_show_id, v_entries, v_label)
  on conflict (user_id, show_id) do update set entry_ids = excluded.entry_ids, label = excluded.label, updated_at = now();
  return jsonb_build_object('status', case when v_before is null then 'chosen' else 'changed' end, 'entry_ids', to_jsonb(v_entries));
end;
$function$;
comment on function public.save_set_of_the_night(p_show_id uuid, p_entry_ids uuid[]) is
  'Members: chooses or changes the caller''s Set of the Night for one show (FT-0391). p_entry_ids are the entries of one performance of the current lineup that the caller saw, at a past show they are Going to. 42501 (not a past show the caller went to), PT403 (a set the caller did not see), PT409 (not a set of the current lineup), P0002, 22023.';
revoke all on function public.save_set_of_the_night(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.save_set_of_the_night(uuid, uuid[]) to authenticated;

-- SECURITY DEFINER for the same reason. Removing one's own pick is always allowed, current or not, while the show is live.
create function public.clear_set_of_the_night(p_show_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can remove a Set of the Night.';
  end if;
  if not exists (select 1 from public.shows s where s.id = p_show_id and s.recycled_at is null) then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;
  delete from public.sets_of_the_night t where t.user_id = v_user and t.show_id = p_show_id;
  return jsonb_build_object('status', case when found then 'cleared' else 'unchanged' end);
end;
$function$;
comment on function public.clear_set_of_the_night(p_show_id uuid) is
  'Members: removes the caller''s own Set of the Night for one live show (FT-0391). P0002 for a missing or recycled show.';
revoke all on function public.clear_set_of_the_night(uuid) from public, anon, authenticated, service_role;
grant execute on function public.clear_set_of_the_night(uuid) to authenticated;

-- SECURITY DEFINER: deciding whether another member's pick is current reads their answer and attendance selection, which members cannot
-- read. Only the outcome leaves: who picked which entries, for picks that are current. The caller's own pick comes back whatever its state.
create function public.show_sets_of_the_night(p_show_id uuid)
 RETURNS TABLE(user_id uuid, entry_ids uuid[], state text, label text, chosen_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.user_id, v.entry_ids, v.state, v.label, v.updated_at
    from (select t.user_id, t.entry_ids, t.label, t.updated_at, private.set_of_the_night_state(t.user_id, t.show_id, t.entry_ids) as state
            from public.sets_of_the_night t
            join public.shows s on s.id = t.show_id and s.recycled_at is null
           where t.show_id = p_show_id and (select private.is_member())) v
   where v.state = 'current' or v.user_id = (select auth.uid())
   order by v.updated_at, v.user_id
$function$;
comment on function public.show_sets_of_the_night(p_show_id uuid) is
  'Members: the current Sets of the Night of one live show, with who chose each (FT-0391), plus the caller''s own pick in any state (current, lineup_changed, not_seen, not_attended). Nothing for a recycled show or a non-member.';
revoke all on function public.show_sets_of_the_night(uuid) from public, anon, authenticated, service_role;
grant execute on function public.show_sets_of_the_night(uuid) to authenticated;

-- FT-0058: a pick is another member's record on the show, so it stops the show's creator deleting it, like the other records. The
-- baseline r2 text plus its last line.
create or replace function private.show_has_other_member_records(p_show uuid, p_actor uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.rsvps r where r.show_id = p_show and r.user_id is distinct from p_actor)
      or exists (select 1 from public.rsvp_guests g where g.show_id = p_show and g.user_id is distinct from p_actor)
      or exists (select 1 from public.show_costs c where c.show_id = p_show and c.user_id is distinct from p_actor)
      or exists (select 1 from public.show_ticket_status t where t.show_id = p_show and t.user_id is distinct from p_actor)
      or exists (select 1 from public.show_ticket_private t where t.show_id = p_show and t.user_id is distinct from p_actor)
      or exists (select 1 from public.show_attendance_selections a where a.show_id = p_show and a.user_id is distinct from p_actor)
      or exists (select 1 from public.show_attendance_entries a where a.show_id = p_show and a.user_id is distinct from p_actor)
      or exists (select 1 from public.attendance_reviews v where v.show_id = p_show and v.user_id is distinct from p_actor)
      or exists (select 1 from public.companion_arrivals a where a.show_id = p_show and a.user_id is distinct from p_actor)
      or exists (select 1 from public.companion_checklist_items k where k.show_id = p_show and k.user_id is distinct from p_actor)
      or exists (select 1 from public.companion_set_picks pk join public.show_schedule_items i on i.id = pk.item_id
                  where i.show_id = p_show and pk.user_id is distinct from p_actor)
      or exists (select 1 from public.merch_items m where m.show_id = p_show and m.user_id is distinct from p_actor)
      or exists (select 1 from public.presales p where p.show_id = p_show and p.created_by is distinct from p_actor)
      or exists (select 1 from public.show_schedule_edits e where e.show_id = p_show and e.edited_by is distinct from p_actor)
      or exists (select 1 from public.sets_of_the_night n where n.show_id = p_show and n.user_id is distinct from p_actor)
$function$;

-- The MIG-140 function: the sets are noted before a changed lineup is written, and followed after it.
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
  v_sets jsonb;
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
    -- The sets as they are, for the favorites somebody chose among them (MIG-149).
    if exists (select 1 from private.chosen_sets(p_show_id)) then
      select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) into v_sets from private.show_performances(p_show_id) p;
    end if;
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
  if v_sets is not null then
    perform private.follow_chosen_sets(p_show_id, v_sets);
  end if;
  return v_result;
end;
$function$;

-- Joining two accounts, the member's favorites. Called by private.consolidate_accounts after everything a favorite rests on (answers,
-- attendance) and the kept account's preferences row are in place. p_b_wins: the shows whose answer comes from the duplicate. The Hall of Fame
-- (MIG-150) and Showdown (MIG-151) add their part here.
create function private.join_favorites(p_consolidation uuid, p_canonical uuid, p_secondary uuid, p_b_wins uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Set of the Night (FT-0391). One pick per member and show; it is a taste, never attendance, and no figure reads it.
  -- Where both accounts picked one for the same show, the pick follows the winning answer, as attendance choices do (p_b_wins): the
  -- duplicate's where its answer wins, the kept account's otherwise. The other is archived. A pick on one side only moves. Whether a
  -- moved pick is shown is decided when it is read, against the kept account's answer and choices, so nothing is ever moved onto
  -- another set.
  with gone as (
    delete from public.sets_of_the_night t
     where t.user_id = case when t.show_id = any (p_b_wins) then p_canonical else p_secondary end
       and t.user_id in (p_canonical, p_secondary)
       and exists (select 1 from public.sets_of_the_night o where o.show_id = t.show_id
                    and o.user_id = case when t.user_id = p_canonical then p_secondary else p_canonical end)
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select p_consolidation, 'sets_of_the_night', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.sets_of_the_night set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select p_consolidation, 'sets_of_the_night', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;
end;
$function$;
revoke all on function private.join_favorites(uuid, uuid, uuid, uuid[]) from public, anon, authenticated, service_role;

-- Account consolidation: the MIG-137 function with the new table locked, counted and reconciled, and the call of private.join_favorites.
create or replace function private.consolidate_accounts(p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text, p_adopt_photo boolean DEFAULT false, p_adopt_bio boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  perform private.journal_lock(least(p_canonical, p_secondary));
  perform private.journal_lock(greatest(p_canonical, p_secondary));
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
  perform 1 from public.festival_costs x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.merch_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.journal_cards x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_artists x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_badges x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.legacy_identities x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_set_picks x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_checklist_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.attendance_reviews x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.member_goals x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.artist_bucket_list x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.artist_bucket_history x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.explore_progress x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.explore_home_dismissal x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_arrivals x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.sets_of_the_night x where x.user_id in (p_canonical, p_secondary) for update;

  v_plan := private.consolidation_plan(p_canonical, p_secondary, p_adopt_photo, p_adopt_bio);
  -- Running it again changes nothing and returns what was done.
  if v_plan ->> 'status' = 'already_consolidated' then return v_plan; end if;
  -- A show in the recycling bin does not stop its rows moving: the insert guard honours this setting until the function ends.
  perform set_config('show_tracker.recycled_writes', 'consolidation', true);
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
      'festival_costs', (select count(*) from public.festival_costs where user_id in (p_canonical, p_secondary)),
      'merch_items', (select count(*) from public.merch_items where user_id in (p_canonical, p_secondary)),
      'journal_cards', (select count(*) from public.journal_cards where user_id in (p_canonical, p_secondary)),
      'journal_photos', (select count(*) from public.journal_photos where user_id in (p_canonical, p_secondary)),
      'user_artists', (select count(*) from public.user_artists where user_id in (p_canonical, p_secondary)),
      'user_badges', (select count(*) from public.user_badges where user_id in (p_canonical, p_secondary)),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id in (p_canonical, p_secondary)),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id in (p_canonical, p_secondary)),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id in (p_canonical, p_secondary)),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id in (p_canonical, p_secondary)),
      'member_goals', (select count(*) from public.member_goals where user_id in (p_canonical, p_secondary)),
      'artist_bucket_list', (select count(*) from public.artist_bucket_list where user_id in (p_canonical, p_secondary)),
      'artist_bucket_history', (select count(*) from public.artist_bucket_history where user_id in (p_canonical, p_secondary)),
      'explore_progress', (select count(*) from public.explore_progress where user_id in (p_canonical, p_secondary)),
      'explore_home_dismissal', (select count(*) from public.explore_home_dismissal where user_id in (p_canonical, p_secondary)),
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id in (p_canonical, p_secondary)),
      'sets_of_the_night', (select count(*) from public.sets_of_the_night where user_id in (p_canonical, p_secondary)))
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
  -- Festival-wide expenses (MIG-089, FT-0097) follow the same rule: all kept, likely double entries noted and never removed.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'festival_costs', 'possible_duplicate', jsonb_build_object('moved_id', x.id, 'kept_id', y.id)
    from public.festival_costs x join public.festival_costs y on y.user_id = p_canonical and y.series_id = x.series_id and y.category = x.category
      and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')
   where x.user_id = p_secondary;
  with moved as (update public.festival_costs set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'festival_costs', 'moved', jsonb_build_object('id', m.id) from moved m;
  with moved as (update public.merch_items set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'merch_items', 'moved', jsonb_build_object('id', m.id) from moved m;
  -- Journal cards are all kept (MIG-137). Where both accounts have one for the same show, the duplicate's becomes a keepsake without a
  -- show, as after a show was deleted. Its files need not move: their names hold no member.
  update public.journal_cards x set show_id = null
   where x.user_id = p_secondary and exists (select 1 from public.journal_cards y where y.user_id = p_canonical and y.show_id = x.show_id);
  with moved as (update public.journal_cards set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'journal_cards', 'moved', jsonb_build_object('id', m.id) from moved m;
  update public.journal_photos set user_id = p_canonical where user_id = p_secondary;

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

  -- V2.2 member data (WS-Q, MIG-099, Q-03, Q-11, Q-15). Nothing is dropped without a record: every row either moves to the kept account or is
  -- archived here as superseded, and the reconciliation below counts both.
  -- Goals (FT-0201): the kept account's goal stands where both hold the same kind, artist and period (the unique index allows one);
  -- one the duplicate has with the same target is identical and its celebration, if the kept account's was not yet shown, carries
  -- over so the member is not congratulated twice. Every other goal moves, oldest first, up to the 12-goal limit; any beyond it is
  -- archived (reason over_limit) and named in the preview. Progress is derived, so nothing is stored for it.
  with same as (
    select x.id as b_id, y.id as a_id, (y.target = x.target) as identical, x.celebrated_at as b_celebrated
      from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
       and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
       and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
     where x.user_id = p_secondary
  ), carried as (
    update public.member_goals t set celebrated_at = s.b_celebrated from same s
     where t.id = s.a_id and s.identical and t.celebrated_at is null and s.b_celebrated is not null
    returning t.id
  ), gone as (
    delete from public.member_goals t using same s where t.id = s.b_id
    returning t.*, s.identical as identical_to_kept
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'superseded', to_jsonb(g) || jsonb_build_object('detail', case when g.identical_to_kept then 'identical' else 'same_period_other_target' end) from gone g;
  with ranked as (
    select g.id, row_number() over (order by g.created_at, g.id) as rn from public.member_goals g where g.user_id = p_secondary
  ), gone as (
    delete from public.member_goals t using ranked r
     where t.id = r.id and r.rn > greatest(12 - (select count(*) from public.member_goals k where k.user_id = p_canonical), 0)
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'superseded', to_jsonb(g) || jsonb_build_object('detail', 'over_limit') from gone g;
  with moved as (update public.member_goals set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Bucket list (FT-0140): private. Where both accounts list an artist, the kept account's entry stands as it is (its listing date and
  -- its alert choice), so the member's existing intention is not changed; the duplicate's entry is archived. Every other entry moves with its date.
  with gone as (
    delete from public.artist_bucket_list x using public.artist_bucket_list y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.artist_id = x.artist_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_list', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.artist_bucket_list set user_id = p_canonical where user_id = p_secondary returning artist_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_list', 'moved', jsonb_build_object('artist_id', m.artist_id) from moved m;
  -- Earlier listings (MIG-107): every one moves with its dates. Both accounts may have listed the same artist at the same time; the
  -- reader lets a night complete one listing only, so nothing is counted twice.
  with moved as (update public.artist_bucket_history set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_history', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Explore progress (FT-0329): a guide opened on either account stays opened, at the higher revision. The Expert achievement is an
  -- ordinary award and is handled with the other awards above (never taken away; the next guide visit awards it if the union completes it).
  -- A row's account cannot be changed by an update (its guard keeps the owner), so rows move by being written to the kept account and
  -- removed from the duplicate. Where both hold a guide, the higher revision's row stands (the kept account's on a tie) and the other is archived.
  with clash as (
    select x.guide_key, (x.revision > y.revision) as b_wins
      from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
     where x.user_id = p_secondary
  ), gone as (
    delete from public.explore_progress t using clash c
     where t.guide_key = c.guide_key and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_progress', 'superseded', to_jsonb(g) from gone g;
  with taken as (delete from public.explore_progress t where t.user_id = p_secondary returning t.*),
  moved as (
    insert into public.explore_progress (user_id, guide_key, revision, explored_at)
    select p_canonical, k.guide_key, k.revision, k.explored_at from taken k returning guide_key
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_progress', 'moved', jsonb_build_object('guide_key', m.guide_key) from moved m;

  -- The closed Home Explore entry stays closed if either account closed it.
  with gone as (
    delete from public.explore_home_dismissal x using public.explore_home_dismissal y where x.user_id = p_secondary and y.user_id = p_canonical
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_home_dismissal', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.explore_home_dismissal set user_id = p_canonical where user_id = p_secondary returning user_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_home_dismissal', 'moved', jsonb_build_object('user_id', m.user_id) from moved m;

  -- "I'm Here" check-ins (FT-0320): a show both accounts checked in to keeps the kept account's; the others move. Not attendance (DEC-117).
  with gone as (
    delete from public.companion_arrivals x using public.companion_arrivals y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.show_id = x.show_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_arrivals', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_arrivals set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_arrivals', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Preferences are the kept account's, with three exceptions: the marks that stop old news being shown again carry over
  -- (the introduction, and the account checklist a member hid, FT-0018), and a name-sharing opt-out on either account stays (FT-0305).
  insert into public.member_preferences (user_id) values (p_canonical) on conflict (user_id) do nothing;
  update public.member_preferences t set badges_acknowledged_through = greatest(t.badges_acknowledged_through, o.badges_acknowledged_through),
         introduction_claimed_at = coalesce(t.introduction_claimed_at, o.introduction_claimed_at),
         account_checklist_dismissed_at = coalesce(t.account_checklist_dismissed_at, o.account_checklist_dismissed_at),
         share_attendance_names = t.share_attendance_names and o.share_attendance_names
    from public.member_preferences o where t.user_id = p_canonical and o.user_id = p_secondary;
  -- Favorites (V2.3.3): the Sets of the Night, the Hall of Fame and Showdown.
  perform private.join_favorites(v_id, p_canonical, p_secondary, v_b_wins);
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
  -- Pronouns (V2.1 Task 8): the kept account's own are never replaced and two values are never combined; a value only the duplicate
  -- has moves across, whole, with no choice to make (the duplicate's profile row is archived above either way).
  update public.profiles set pronouns = b.pronouns where id = p_canonical and pronouns is null and b.pronouns is not null;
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
      'festival_costs', (select count(*) from public.festival_costs where user_id = p_canonical),
      'merch_items', (select count(*) from public.merch_items where user_id = p_canonical),
      'journal_cards', (select count(*) from public.journal_cards where user_id = p_canonical),
      'journal_photos', (select count(*) from public.journal_photos where user_id = p_canonical),
      'user_artists', (select count(*) from public.user_artists where user_id = p_canonical),
      'user_badges', (select count(*) from public.user_badges where user_id = p_canonical),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id = p_canonical),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id = p_canonical),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id = p_canonical),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id = p_canonical),
      'member_goals', (select count(*) from public.member_goals where user_id = p_canonical),
      'artist_bucket_list', (select count(*) from public.artist_bucket_list where user_id = p_canonical),
      'artist_bucket_history', (select count(*) from public.artist_bucket_history where user_id = p_canonical),
      'explore_progress', (select count(*) from public.explore_progress where user_id = p_canonical),
      'explore_home_dismissal', (select count(*) from public.explore_home_dismissal where user_id = p_canonical),
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id = p_canonical),
      'sets_of_the_night', (select count(*) from public.sets_of_the_night where user_id = p_canonical))
    into v_after;
  if exists (select 1 from jsonb_each_text(v_before) t
              where t.value::bigint <> (v_after ->> t.key)::bigint + coalesce((v_dropped ->> t.key)::bigint, 0))
     or exists (select 1 from public.rsvps where user_id = p_secondary)
     or exists (select 1 from public.rsvp_guests where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_status where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_private where user_id = p_secondary)
     or exists (select 1 from public.show_attendance_selections where user_id = p_secondary)
     or exists (select 1 from public.show_costs where user_id = p_secondary)
     or exists (select 1 from public.festival_costs where user_id = p_secondary)
     or exists (select 1 from public.merch_items where user_id = p_secondary)
     or exists (select 1 from public.journal_cards where user_id = p_secondary)
     or exists (select 1 from public.journal_photos where user_id = p_secondary)
     or exists (select 1 from public.user_artists where user_id = p_secondary)
     or exists (select 1 from public.user_badges where user_id = p_secondary)
     or exists (select 1 from public.legacy_identities where user_id = p_secondary)
     or exists (select 1 from public.companion_set_picks where user_id = p_secondary)
     or exists (select 1 from public.companion_checklist_items where user_id = p_secondary)
     or exists (select 1 from public.attendance_reviews where user_id = p_secondary)
     or exists (select 1 from public.member_goals where user_id = p_secondary)
     or exists (select 1 from public.artist_bucket_list where user_id = p_secondary)
     or exists (select 1 from public.artist_bucket_history where user_id = p_secondary)
     or exists (select 1 from public.explore_progress where user_id = p_secondary)
     or exists (select 1 from public.explore_home_dismissal where user_id = p_secondary)
     or exists (select 1 from public.companion_arrivals where user_id = p_secondary)
     or exists (select 1 from public.sets_of_the_night where user_id = p_secondary)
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

  perform set_config('show_tracker.recycled_writes', '', true);
  return jsonb_build_object('status', 'consolidated', 'consolidation_id', v_id, 'counts', v_counts,
    'superseded_rows', v_dropped);
end;
$function$;
revoke all on function private.consolidate_accounts(uuid, uuid, uuid, text, text, text, boolean, boolean) from public, anon, authenticated, service_role;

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
