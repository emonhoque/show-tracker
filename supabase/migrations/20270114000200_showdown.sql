-- MIG-151 (V2.3.3, FT-0394): Showdown's progress ("Help me choose" in the Hall of Fame editor, DEC-929), kept so a member can stop and come back.
--
-- member_preferences.showdown: one entry per category, {"concerts": {...}, "sets": {...}, "festivals": {...}}, each
-- {"a": [[first, second, "f" | "s" | "t"], ...], "r": the answers before this round, "l": the round's length, "s": a seed, "p": "all" or a year}.
-- An item is named by a key of the member's own history (show:<id>, set:<show>:<entry>+<entry>, festival:<group>:<first day>). A set's key names its
-- whole performance, so with another partner it is another set and the answers about it are not used. The answers are private like every
-- preference: owner-only by row-level security, never shown to another member, never read by the server for anything else. Suggestions are
-- worked out from them on the member's device each time; nothing is stored about them, and nothing here touches a Hall of Fame.
--
-- Accounts: removing a member removes the preferences row, and the answers with it. Joining two accounts keeps the kept account's answers; a category
-- it has none for comes from the other account (private.join_favorites, MIG-149 and MIG-150, with this part added).
--
-- Compatibility: additive; the previous application does not read the column. Rollback is the previous application; the column and function may stay.
begin;

alter table public.member_preferences add column showdown jsonb default '{}'::jsonb not null;
alter table public.member_preferences add constraint member_preferences_showdown_shape
  check (jsonb_typeof(showdown) = 'object' and length(showdown::text) <= 120000);
comment on column public.member_preferences.showdown is
  'FT-0394: the member''s own Showdown answers and round, per category. Private; written through set_my_showdown.';
grant insert (showdown), update (showdown) on table public.member_preferences to authenticated;

create function public.set_my_showdown(p_category text, p_state jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_saved jsonb;
begin
  if p_category is null or p_category not in ('concerts', 'sets', 'festivals') then
    raise exception 'Choose concerts, sets or festivals' using errcode = '22023';
  end if;
  -- Nothing given starts the category again.
  if p_state is not null and not coalesce(
    jsonb_typeof(p_state) = 'object'
    and (p_state - array['a', 'r', 'l', 's', 'p']) = '{}'::jsonb
    and jsonb_typeof(p_state -> 'a') = 'array' and jsonb_array_length(p_state -> 'a') <= 150
    and jsonb_typeof(p_state -> 'r') = 'number' and (p_state ->> 'r') ~ '^[0-9]{1,3}$' and (p_state ->> 'r')::int <= jsonb_array_length(p_state -> 'a')
    and jsonb_typeof(p_state -> 'l') = 'number' and (p_state ->> 'l') ~ '^[0-9]{1,2}$' and (p_state ->> 'l')::int between 1 and 50
    and jsonb_typeof(p_state -> 's') = 'number' and (p_state ->> 's') ~ '^-?[0-9]{1,10}$'
    and (p_state -> 'p' = '"all"'::jsonb or (jsonb_typeof(p_state -> 'p') = 'number' and (p_state ->> 'p') ~ '^[12][0-9]{3}$'))
    and not exists (
      select 1 from jsonb_array_elements(p_state -> 'a') e
       where jsonb_typeof(e) <> 'array' or jsonb_array_length(e) <> 3
          or jsonb_typeof(e -> 0) <> 'string' or jsonb_typeof(e -> 1) <> 'string' or (e ->> 0) = (e ->> 1)
          or (e ->> 0) !~ '^(show:[0-9a-f-]{36}|set:[0-9a-f-]{36}:[0-9a-f-]{36}([+][0-9a-f-]{36}){0,19}|festival:[0-9a-f-]{36}:[0-9a-f-]{36})$'
          or (e ->> 1) !~ '^(show:[0-9a-f-]{36}|set:[0-9a-f-]{36}:[0-9a-f-]{36}([+][0-9a-f-]{36}){0,19}|festival:[0-9a-f-]{36}:[0-9a-f-]{36})$'
          or (e -> 2) not in ('"f"'::jsonb, '"s"'::jsonb, '"t"'::jsonb)
    ), false) then
    raise exception 'This is not a Showdown' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, showdown)
  values ((select auth.uid()), case when p_state is null then '{}'::jsonb else jsonb_build_object(p_category, p_state) end)
  on conflict (user_id) do update set showdown = (m.showdown - p_category) || excluded.showdown
  returning m.showdown -> p_category into v_saved;
  return v_saved;
end;
$$;
comment on function public.set_my_showdown(text, jsonb) is
  'FT-0394: saves the caller''s Showdown answers and round for one category, or forgets them when nothing is given, and returns what is kept. SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.set_my_showdown(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_my_showdown(text, jsonb) to authenticated;

-- MIG-150's function with Showdown added.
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

  -- Showdown (FT-0394). The answers of each category are the kept account's; a category it has none for comes from the duplicate.
  update public.member_preferences t set showdown = o.showdown || t.showdown
    from public.member_preferences o where t.user_id = p_canonical and o.user_id = p_secondary and o.showdown <> '{}'::jsonb;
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
