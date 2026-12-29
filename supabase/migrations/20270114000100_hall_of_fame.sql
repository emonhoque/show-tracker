-- MIG-150 (V2.3.3, FT-0389): a member's Hall of Fame.
--
-- Up to three favorite concerts, three favorite sets and three favorite festival editions, each list optional and in the order the member chose.
-- Every choice is made by hand from the member's own history; nothing here ranks, fills or reorders a list, and nothing that counts reads it.
--
-- member_preferences.hall_of_fame: {"concerts": [{"show": id}], "sets": [{"show": id, "entries": [ids], "label": text}], "festivals": [{"series": id,
-- "show": id}]}. A set is named by the exact, sorted lineup entries of its performance, as a Set of the Night is (MIG-149), so a new partner or a
-- split set is another performance and never takes the choice over; its label is how it read when chosen. A festival edition is named by its
-- group and one attended day; the application finds the edition's other days (lib/show-lifecycle.ts festivalEditions).
--
-- What holds, one rule for the save and for every read (private.hall_of_fame_kept): the show has started, the member is Going, the show is not in the
-- recycling bin; a set is on that show's lineup with exactly those entries and the member saw it (private.set_of_the_night_state); a festival's show
-- still belongs to that group and the group is a Festival. A choice that does not hold is kept and shown to its member only, who decides whether
-- it goes; it is back as soon as it holds again. When the artist of a chosen set is taken off a lineup and added again, the choice follows by the rule of
-- MIG-149 (only the same performance without doubt): private.chosen_sets and private.move_chosen_set below take these choices in.
--
-- Who may see it: every signed-in member through member_hall_of_fame, which returns only what holds; the member also reads their own row. The column has no
-- insert or update grant: the only write is set_my_hall_of_fame, which checks every choice and refuses to write over a list that changed since
-- it was opened (another tab or device).
--
-- Accounts: removing a member removes the preferences row, and the list with it. Joining two accounts keeps the kept account's lists; a list it does not have
-- comes from the other account, and one that gives way is archived (private.join_favorites, MIG-149, with this part added).
--
-- Compatibility: additive; the previous application does not read the column. Rollback is the previous application; the column and functions may stay.
begin;

alter table public.member_preferences add column hall_of_fame jsonb default '{}'::jsonb not null;
alter table public.member_preferences add constraint member_preferences_hall_of_fame_shape
  check (jsonb_typeof(hall_of_fame) = 'object' and length(hall_of_fame::text) <= 32000);
comment on column public.member_preferences.hall_of_fame is
  'FT-0389: the member''s chosen favorite concerts, sets and festival editions, at most three each, in the member''s order. Written only by set_my_hall_of_fame and, when a chosen set is added to its lineup again, by set_show_lineup; read by others through member_hall_of_fame, which leaves out what does not hold.';

create function private.hall_of_fame_kept(p_user uuid, p_value jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with attended as (
    select s.id, s.series_id
      from public.shows s
      join public.rsvps r on r.show_id = s.id and r.user_id = p_user and r.status = 'going'
     where s.date_time < now() and s.recycled_at is null
  )
  select jsonb_build_object(
    'concerts', (select coalesce(jsonb_agg(jsonb_build_object('show', a.id) order by c.n), '[]'::jsonb)
                   from jsonb_array_elements(p_value -> 'concerts') with ordinality c(e, n)
                   join attended a on a.id::text = c.e ->> 'show'),
    'sets', (select coalesce(jsonb_agg(jsonb_build_object('show', c.e -> 'show', 'entries', to_jsonb(p.entry_ids), 'label', p.label) order by c.n), '[]'::jsonb)
               from jsonb_array_elements(p_value -> 'sets') with ordinality c(e, n)
               cross join lateral private.show_performances((c.e ->> 'show')::uuid) p
              where to_jsonb(p.entry_ids) = c.e -> 'entries'
                and private.set_of_the_night_state(p_user, (c.e ->> 'show')::uuid, p.entry_ids) = 'current'),
    'festivals', (select coalesce(jsonb_agg(jsonb_build_object('series', g.id, 'show', a.id) order by c.n), '[]'::jsonb)
                    from jsonb_array_elements(p_value -> 'festivals') with ordinality c(e, n)
                    join attended a on a.id::text = c.e ->> 'show'
                    join public.show_series g on g.id = a.series_id and g.id::text = c.e ->> 'series' and g.type = 'festival'))
$$;
comment on function private.hall_of_fame_kept(uuid, jsonb) is
  'FT-0389: the choices of a Hall of Fame that hold for the member (attended, not recycled, a set on the lineup as chosen and seen, still a festival of that group), in their stored order.';
revoke all on function private.hall_of_fame_kept(uuid, jsonb) from public, anon, authenticated, service_role;

create function public.set_my_hall_of_fame(p_value jsonb, p_expected jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_id constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  v_category text;
  v_keys text[];
  v_new jsonb := '{}'::jsonb;
  v_list jsonb;
  v_shows uuid[];
  v_kept jsonb;
  v_stored jsonb;
  v_next jsonb := '{}'::jsonb;
  v_unknown boolean := false;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have a Hall of Fame.';
  end if;
  -- The shape: three optional lists of at most three choices, each choice exactly the ids its kind needs, no repeats.
  if p_value is null or jsonb_typeof(p_value) <> 'object' or (p_value - array['concerts', 'sets', 'festivals']) <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
  end if;
  foreach v_category in array array['concerts', 'sets', 'festivals'] loop
    v_keys := case v_category when 'concerts' then array['show'] when 'sets' then array['show', 'entries'] else array['series', 'show'] end;
    v_list := coalesce(p_value -> v_category, '[]'::jsonb);
    if jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) > 3 or exists (
        select 1 from jsonb_array_elements(v_list) e
         where jsonb_typeof(e) <> 'object' or (e - v_keys) <> '{}'::jsonb
            or exists (select 1 from unnest(v_keys) k where k <> 'entries' and (jsonb_typeof(e -> k) is distinct from 'string' or (e ->> k) !~ v_id))) then
      raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
    end if;
    if v_category = 'sets' then
      if exists (select 1 from jsonb_array_elements(v_list) e where jsonb_typeof(e -> 'entries') is distinct from 'array') or exists (
          select 1 from jsonb_array_elements(v_list) e
           where jsonb_array_length(e -> 'entries') not between 1 and 200
              or exists (select 1 from jsonb_array_elements(e -> 'entries') i where jsonb_typeof(i) <> 'string' or (i #>> '{}') !~ v_id)) then
        raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
      end if;
      select coalesce(jsonb_agg(jsonb_build_object('show', c.e -> 'show', 'entries',
               (select jsonb_agg(distinct i::uuid order by i::uuid) from jsonb_array_elements_text(c.e -> 'entries') i)) order by c.n), '[]'::jsonb)
        into v_list from jsonb_array_elements(v_list) with ordinality c(e, n);
    end if;
    if (select count(distinct e) <> count(*) from jsonb_array_elements(v_list) e) then
      raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
    end if;
    v_new := v_new || jsonb_build_object(v_category, v_list);
  end loop;

  -- The shows first, then the member's answers, attendance version and own row: a lineup save, an answer or an attendance save in progress is
  -- waited for, and what is checked below is what they left.
  select coalesce(array_agg(distinct (e ->> 'show')::uuid), '{}') into v_shows from jsonb_each(v_new) t cross join lateral jsonb_array_elements(t.value) e;
  perform 1 from public.shows s where s.id = any (v_shows) order by s.id for share;
  perform 1 from public.rsvps r where r.user_id = v_user and r.show_id = any (v_shows) order by r.show_id for share;
  perform 1 from public.member_attendance_state m where m.user_id = v_user for share;
  insert into public.member_preferences (user_id) values (v_user) on conflict (user_id) do nothing;
  select m.hall_of_fame into v_stored from public.member_preferences m where m.user_id = v_user for update;

  -- Every choice is one that holds, or one the member already had: a choice that is hidden now is the member's to keep or to remove.
  v_kept := private.hall_of_fame_kept(v_user, v_new);
  foreach v_category in array array['concerts', 'sets', 'festivals'] loop
    select coalesce(jsonb_agg(f.e order by c.n), '[]'::jsonb), v_unknown or count(*) > count(f.e) into v_list, v_unknown
      from jsonb_array_elements(v_new -> v_category) with ordinality c(e, n)
      left join lateral (
        select x.e from (select k as e, 1 as o from jsonb_array_elements(v_kept -> v_category) k
                         union all select s, 2 from jsonb_array_elements(v_stored -> v_category) s) x
         where x.e - 'label' = c.e order by x.o limit 1) f on true;
    v_next := v_next || jsonb_build_object(v_category, v_list);
  end loop;
  -- The same save again (its answer was lost on the way) is done already.
  if not v_unknown and v_next = v_stored then return v_stored; end if;
  if v_stored is distinct from p_expected then
    raise exception using errcode = 'PT409', hint = 'changed', message = 'Your Hall of Fame was changed since it was opened.';
  end if;
  if v_unknown then
    raise exception using errcode = 'P0002', message = 'A choice is not in your history.';
  end if;
  update public.member_preferences m set hall_of_fame = v_next where m.user_id = v_user;
  return v_next;
end;
$$;
comment on function public.set_my_hall_of_fame(jsonb, jsonb) is
  'FT-0389: replaces the caller''s Hall of Fame with the given lists and returns what is stored. p_expected is the stored value the caller started from: PT409 when it changed since. P0002 for a choice the caller did not attend or see and did not have before; 22023, 42501. Acts only for auth.uid().';
revoke all on function public.set_my_hall_of_fame(jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_my_hall_of_fame(jsonb, jsonb) to authenticated;

-- SECURITY DEFINER: whether another member's choice holds reads their answer and attendance selection, which members cannot read. Only the
-- choices that hold leave.
create function public.member_hall_of_fame(p_member uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.hall_of_fame_kept(m.user_id, m.hall_of_fame)
    from public.member_preferences m
   where m.user_id = p_member and (select private.is_member())
$$;
comment on function public.member_hall_of_fame(uuid) is
  'FT-0389: a member''s Hall of Fame as every signed-in member may see it: only the choices that hold. Null for a member without preferences and for a caller who is not a member.';
revoke all on function public.member_hall_of_fame(uuid) from public, anon, authenticated, service_role;
grant execute on function public.member_hall_of_fame(uuid) to authenticated;

-- MIG-149's functions with the sets of every Hall of Fame added.
create or replace function private.chosen_sets(p_show_id uuid)
 RETURNS TABLE(entry_ids uuid[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select t.entry_ids from public.sets_of_the_night t where t.show_id = p_show_id
  union
  select array(select i::uuid from jsonb_array_elements_text(e -> 'entries') i order by 1)
    from public.member_preferences m
    cross join lateral jsonb_array_elements(m.hall_of_fame -> 'sets') e
   where e ->> 'show' = p_show_id::text
$function$;

create or replace function private.move_chosen_set(p_show_id uuid, p_from uuid[], p_to uuid[], p_label text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.sets_of_the_night t where t.show_id = p_show_id and t.entry_ids = p_from order by t.user_id for update;
  update public.sets_of_the_night t set entry_ids = p_to, label = p_label where t.show_id = p_show_id and t.entry_ids = p_from;

  perform 1 from public.member_preferences m
   where exists (select 1 from jsonb_array_elements(m.hall_of_fame -> 'sets') e where e ->> 'show' = p_show_id::text and e -> 'entries' = to_jsonb(p_from))
   order by m.user_id for update;
  update public.member_preferences m
     set hall_of_fame = jsonb_set(m.hall_of_fame, '{sets}', (
           select jsonb_agg(case when c.e ->> 'show' = p_show_id::text and c.e -> 'entries' = to_jsonb(p_from)
                                 then c.e || jsonb_build_object('entries', to_jsonb(p_to), 'label', p_label) else c.e end order by c.n)
             from jsonb_array_elements(m.hall_of_fame -> 'sets') with ordinality c(e, n)))
   where exists (select 1 from jsonb_array_elements(m.hall_of_fame -> 'sets') e where e ->> 'show' = p_show_id::text and e -> 'entries' = to_jsonb(p_from));
end;
$function$;

create or replace function private.join_favorites(p_consolidation uuid, p_canonical uuid, p_secondary uuid, p_b_wins uuid[])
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

  -- Hall of Fame (FT-0389). Each list is the kept account's; one it does not have comes from the duplicate. A list that gives way is archived.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select p_consolidation, 'hall_of_fame', 'superseded', jsonb_build_object(d.key, d.value)
    from public.member_preferences o cross join lateral jsonb_each(o.hall_of_fame) d
    join public.member_preferences t on t.user_id = p_canonical
   where o.user_id = p_secondary and d.value <> '[]'::jsonb and coalesce(t.hall_of_fame -> d.key, '[]'::jsonb) <> '[]'::jsonb;
  update public.member_preferences t
     set hall_of_fame = t.hall_of_fame || (select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb) from jsonb_each(o.hall_of_fame) d
                                            where coalesce(t.hall_of_fame -> d.key, '[]'::jsonb) = '[]'::jsonb)
    from public.member_preferences o where t.user_id = p_canonical and o.user_id = p_secondary and o.hall_of_fame <> '{}'::jsonb;
end;
$function$;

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
