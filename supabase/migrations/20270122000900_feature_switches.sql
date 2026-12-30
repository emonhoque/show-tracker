-- MIG-167 (V2.3.6, phase 9): every optional feature has a switch, and the switch really stops it (FT-0407, DEC-1079, DEC-1080).
--
-- Sixteen features join the register of MIG-158. Fifteen of them members have today: they start for everyone, so nothing changes with this file. Corrections
-- are new in 2.3.6 and start for nobody. "Help me choose" is a part of Top Picks, Festival Mode a part of Concert Day.
--
-- What a switch stops here, for whoever does not have the feature (private.feature_open; a full administrator may always try it):
--   new and changed records   a restrictive policy on each table that members write themselves; the functions that write for them ask in their body
--   what others chose         Top Picks and Sets of the Night of other members are not read out
--   notifications             no alert is made (the candidates), and what is queued is not sent (claim_notification_deliveries)
--   the calendar feed         answers {"off": true}; the address stays the member's
-- What it never stops: reading, exporting and deleting one's own records, attendance, the work of administrators on shared records, joining and removing
-- accounts, and merging artists. No record, choice or preference is changed by any switch.
-- Left out on purpose, because everything else stands on them: signing in and recovering an account, administration, the personal export, shows and
-- answers, search, members, and notifications themselves (each member chooses those).
--
-- Compatibility: the previous application works on this database unchanged while these features are for everyone. If one is turned off there, its writes are refused
-- (403) and its pages show an error instead of a sentence.
-- Rollback: drop the policies and the trigger named here, restore the functions from their earlier files (named at each), delete the sixteen rows.
begin;
set local lock_timeout = '5s';

insert into private.feature_settings (feature, label, audit_id, audience) values ('spending', 'Spending', '00000000-0000-4000-8000-000000000107', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('merch', 'Merch', '00000000-0000-4000-8000-000000000108', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('goals', 'Goals', '00000000-0000-4000-8000-000000000109', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, category, audience) values ('bucket_list', 'Bucket list', '00000000-0000-4000-8000-000000000110', 'bucket_list', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('top_picks', 'Top Picks', '00000000-0000-4000-8000-000000000111', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, part_of, audience) values ('help_me_choose', 'Help me choose', '00000000-0000-4000-8000-000000000112', 'top_picks', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('set_of_the_night', 'Set of the Night', '00000000-0000-4000-8000-000000000113', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('recap', 'Recap', '00000000-0000-4000-8000-000000000114', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('passport', 'Passport', '00000000-0000-4000-8000-000000000115', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, category, audience) values ('badges', 'Badges', '00000000-0000-4000-8000-000000000116', 'achievements', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('profile_card', 'Profile card', '00000000-0000-4000-8000-000000000117', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('concert_day', 'Concert Day', '00000000-0000-4000-8000-000000000118', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, part_of, category, audience) values ('festival_mode', 'Festival Mode', '00000000-0000-4000-8000-000000000119', 'concert_day', 'festival_schedule', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('weather', 'Weather', '00000000-0000-4000-8000-000000000120', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id, audience) values ('calendar_feed', 'Calendar feed', '00000000-0000-4000-8000-000000000121', 'everyone') on conflict (feature) do nothing;
insert into private.feature_settings (feature, label, audit_id) values ('corrections', 'Corrections', '00000000-0000-4000-8000-000000000122') on conflict (feature) do nothing;

create function private.require_feature(p_feature text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.feature_open(p_feature)) then
    raise exception using errcode = 'PT403', message = 'This is turned off at the moment.', hint = 'feature_off';
  end if;
end;
$$;
comment on function private.require_feature(text) is
  'Refuses the caller (403, "feature_off") while a feature is not there for them.';
revoke all on function private.require_feature(text) from public, anon, authenticated, service_role;
-- The policies below are evaluated with the member's own rights. Nothing else needs a right of theirs: every function that asks runs with its owner's.
grant execute on function private.feature_open(text) to authenticated;

-- Written by members themselves. Restrictive: beside every rule there already is. Reading and deleting ask for no feature.
create policy show_costs_insert_while_available on public.show_costs as restrictive for insert to authenticated with check ((select private.feature_open('spending')));
create policy show_costs_update_while_available on public.show_costs as restrictive for update to authenticated using (true) with check ((select private.feature_open('spending')));
create policy festival_costs_insert_while_available on public.festival_costs as restrictive for insert to authenticated with check ((select private.feature_open('spending')));
create policy festival_costs_update_while_available on public.festival_costs as restrictive for update to authenticated using (true) with check ((select private.feature_open('spending')));
create policy merch_items_insert_while_available on public.merch_items as restrictive for insert to authenticated with check ((select private.feature_open('merch')));
create policy merch_items_update_while_available on public.merch_items as restrictive for update to authenticated using (true) with check ((select private.feature_open('merch')));
create policy merch_item_images_insert_while_available on public.merch_item_images as restrictive for insert to authenticated with check ((select private.feature_open('merch')));
create policy merch_item_images_update_while_available on public.merch_item_images as restrictive for update to authenticated using (true) with check ((select private.feature_open('merch')));
create policy member_goals_insert_while_available on public.member_goals as restrictive for insert to authenticated with check ((select private.feature_open('goals')));
create policy member_goals_update_while_available on public.member_goals as restrictive for update to authenticated using (true) with check ((select private.feature_open('goals')));
create policy artist_bucket_list_insert_while_available on public.artist_bucket_list as restrictive for insert to authenticated with check ((select private.feature_open('bucket_list')));
create policy artist_bucket_list_update_while_available on public.artist_bucket_list as restrictive for update to authenticated using (true) with check ((select private.feature_open('bucket_list')));
create policy companion_arrivals_insert_while_available on public.companion_arrivals as restrictive for insert to authenticated with check ((select private.feature_open('concert_day')));
create policy companion_arrivals_update_while_available on public.companion_arrivals as restrictive for update to authenticated using (true) with check ((select private.feature_open('concert_day')));
create policy companion_checklist_items_insert_while_available on public.companion_checklist_items as restrictive for insert to authenticated with check ((select private.feature_open('concert_day')));
create policy companion_checklist_items_update_while_available on public.companion_checklist_items as restrictive for update to authenticated using (true) with check ((select private.feature_open('concert_day')));
create policy companion_set_picks_insert_while_available on public.companion_set_picks as restrictive for insert to authenticated with check ((select private.feature_open('festival_mode')));
create policy companion_set_picks_update_while_available on public.companion_set_picks as restrictive for update to authenticated using (true) with check ((select private.feature_open('festival_mode')));
-- These two are also read by others: who is there, and who wants to see which set.
create policy companion_arrivals_others_while_available on public.companion_arrivals as restrictive for select to authenticated using (user_id = (select auth.uid()) or (select private.feature_open('concert_day')));
create policy companion_set_picks_others_while_available on public.companion_set_picks as restrictive for select to authenticated using (user_id = (select auth.uid()) or (select private.feature_open('festival_mode')));

-- Choices of a feature that stand in the member's one row of preferences. Whether amounts are shown at once is none: Merch and Recap ask it too. Asked only for what the member changes themselves: a function that keeps a choice
-- in step with a changed lineup runs with other rights and goes on.
create function private.preferences_while_available()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.member_preferences;
begin
  if tg_op = 'UPDATE' then
    v_old := old;
  else
    -- "insert … on conflict do update" comes here as an insert first: compared with the caller's own row, and never with a row the statement names.
    select m.* into v_old from public.member_preferences m where m.user_id = (select auth.uid());
  end if;
  -- Taking something out of one's own is always possible: only what was not there before needs the feature.
  if not coalesce(v_old.passport_stamped, '{}') @> coalesce(new.passport_stamped, '{}') then perform private.require_feature('passport'); end if;
  if not coalesce(v_old.recap_posters, '{}') @> coalesce(new.recap_posters, '{}') then perform private.require_feature('recap'); end if;
  if not coalesce(v_old.showdown, '{}') @> coalesce(new.showdown, '{}') then perform private.require_feature('help_me_choose'); end if;
  return new;
end;
$$;
revoke all on function private.preferences_while_available() from public, anon, authenticated, service_role;
create trigger preferences_while_available before insert or update of passport_stamped, recap_posters, showdown on public.member_preferences
  for each row when (current_user = 'authenticated') execute function private.preferences_while_available();

-- The functions that write for a member. Each is its newest text with one question added.
CREATE OR REPLACE FUNCTION public.relist_bucket_artist(p_artist_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_listed timestamptz;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have a bucket list.';
  end if;
  perform private.require_feature('bucket_list');
  -- The lock makes two devices one decision: the second finds an entry that starts now and has no show of its own.
  select b.created_at into v_listed from public.artist_bucket_list b where b.user_id = v_user and b.artist_id = p_artist_id for update;
  if v_listed is null or v_listed >= now() or not exists (
    select 1 from public.show_lineup l
      join public.shows s on s.id = l.show_id and s.recycled_at is null and s.lifecycle_status is null and s.date_time >= v_listed and s.date_time <= now()
      join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
     where l.artist_id = p_artist_id) then
    return false;
  end if;
  insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values (v_user, p_artist_id, v_listed, now());
  update public.artist_bucket_list b set created_at = now() where b.user_id = v_user and b.artist_id = p_artist_id;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.restore_bucket_artist(p_artist_id uuid, p_listed_at timestamp with time zone, p_alerts boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not (select private.is_member()) then
    raise exception 'Only members have a bucket list' using errcode = '42501';
  end if;
  perform private.require_feature('bucket_list');
  if p_artist_id is null or p_listed_at is null or p_listed_at > now() then
    raise exception 'The day the artist was listed is missing or still to come' using errcode = '22023';
  end if;
  -- Listed again in the meantime: that entry stays as it is.
  insert into public.artist_bucket_list (user_id, artist_id, created_at, alerts)
  values (v_user, p_artist_id, p_listed_at, coalesce(p_alerts, false))
  on conflict (user_id, artist_id) do nothing;
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_my_hall_of_fame(p_value jsonb, p_expected jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_id constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  v_all constant text[] := array['concerts', 'sets', 'festivals', 'artists', 'songs', 'albums'];
  v_category text;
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
  -- The shape: optional lists of at most three choices, each choice exactly the ids its kind needs, no repeats. A list that is not named stays.
  if p_value is null or jsonb_typeof(p_value) <> 'object' or (p_value - v_all) <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
  end if;
  foreach v_category in array v_all loop
    continue when not p_value ? v_category;
    v_list := p_value -> v_category;
    if jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) > 3 or exists (
        select 1 from jsonb_array_elements(v_list) e
         where jsonb_typeof(e) <> 'object') then
      raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
    end if;
    if exists (
        select 1 from jsonb_array_elements(v_list) e
         cross join lateral (select case v_category when 'concerts' then array['show'] when 'sets' then array['show', 'entries'] when 'festivals' then array['series', 'show']
                                      when 'artists' then array[case when e ? 'artist' then 'artist' else 'music' end]
                                      when 'albums' then array[case when e ? 'release' then 'release' else 'music' end] else array['music'] end as keys) w
         where (e - w.keys) <> '{}'::jsonb
            or exists (select 1 from unnest(w.keys) k where k <> 'entries' and (jsonb_typeof(e -> k) is distinct from 'string' or (e ->> k) !~ v_id))) then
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

  -- Artists before shows, the order in which two artists are joined: one that is being joined to another is waited for.
  perform 1 from public.artists a where a.id in (select (e ->> 'artist')::uuid from jsonb_array_elements(v_new -> 'artists') e) order by a.id for key share;
  -- The shows, then the member's answers, attendance version and own row: a lineup save, an answer or an attendance save in progress is
  -- waited for, and what is checked below is what they left.
  select coalesce(array_agg(distinct (e ->> 'show')::uuid), '{}') into v_shows from jsonb_each(v_new) t cross join lateral jsonb_array_elements(t.value) e
   where t.key in ('concerts', 'sets', 'festivals');
  perform 1 from public.shows s where s.id = any (v_shows) order by s.id for share;
  perform 1 from public.rsvps r where r.user_id = v_user and r.show_id = any (v_shows) order by r.show_id for share;
  perform 1 from public.member_attendance_state m where m.user_id = v_user for share;
  insert into public.member_preferences (user_id) values (v_user) on conflict (user_id) do nothing;
  select m.hall_of_fame into v_stored from public.member_preferences m where m.user_id = v_user for update;

  -- Every choice is one that holds, or one the member already had: a choice that is hidden now is the member's to keep or to remove.
  v_kept := private.hall_of_fame_kept(v_user, v_new);
  foreach v_category in array v_all loop
    continue when not v_new ? v_category;
    select coalesce(jsonb_agg(f.e order by c.n), '[]'::jsonb), v_unknown or count(*) > count(f.e) into v_list, v_unknown
      from jsonb_array_elements(v_new -> v_category) with ordinality c(e, n)
      left join lateral (
        select x.e from (select k as e, 1 as o from jsonb_array_elements(v_kept -> v_category) k
                         union all select s, 2 from jsonb_array_elements(v_stored -> v_category) s) x
         where x.e - 'label' = c.e order by x.o limit 1) f on true;
    v_next := v_next || jsonb_build_object(v_category, v_list);
  end loop;
  v_next := v_stored || v_next;
  -- The same save again (its answer was lost on the way) is done already.
  if not v_unknown and v_next = v_stored then return v_stored; end if;
  -- Without the feature a member can still take their choices away, and nothing else. A label is no choice: a set that stays may have been renamed since.
  if v_unknown or exists (select 1 from jsonb_each(v_next) t cross join lateral jsonb_array_elements(t.value) e
                           where not exists (select 1 from jsonb_array_elements(v_stored -> t.key) s where s.value - 'label' = e.value - 'label')) then
    perform private.require_feature('top_picks');
  end if;
  if v_stored is distinct from p_expected then
    raise exception using errcode = 'PT409', hint = 'changed', message = 'Your Hall of Fame was changed since it was opened.';
  end if;
  if v_unknown then
    raise exception using errcode = 'P0002', message = 'A choice is not in your history, or is not there any more.';
  end if;
  update public.member_preferences m set hall_of_fame = v_next where m.user_id = v_user;
  return v_next;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_set_of_the_night(p_show_id uuid, p_entry_ids uuid[])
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
  perform private.require_feature('set_of_the_night');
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

CREATE OR REPLACE FUNCTION public.rotate_my_calendar_feed(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row private.calendar_feed_credentials;
begin
  if not private.is_member() then
    raise exception 'Membership required' using errcode = '42501';
  end if;
  perform private.require_feature('calendar_feed');
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid calendar feed digest' using errcode = '22023';
  end if;
  -- One atomic statement: a link issued earlier stops working the moment this commits.
  insert into private.calendar_feed_credentials as c (user_id, token_hash)
  values (auth.uid(), p_token_hash)
  on conflict (user_id) do update
    set token_hash = excluded.token_hash, created_at = now(), last_fetched_at = null
  returning c.* into v_row;
  return jsonb_build_object('active', true, 'created_at', v_row.created_at, 'last_fetched_at', v_row.last_fetched_at);
end;
$function$;

-- What others chose. Seen by whoever has the feature, of whoever has it: somebody without it shows nothing to others and sees their own as before.
-- A full administrator sees all of it, to try a feature out.
CREATE OR REPLACE FUNCTION public.member_hall_of_fame(p_member uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.hall_of_fame_kept(m.user_id, m.hall_of_fame)
    from public.member_preferences m
   where m.user_id = p_member and (select private.feature_open('top_picks'))
     and (p_member = (select auth.uid()) or (select private.is_admin()) or private.member_has_feature('top_picks', p_member))
$function$;

CREATE OR REPLACE FUNCTION public.show_sets_of_the_night(p_show_id uuid)
 RETURNS TABLE(user_id uuid, entry_ids uuid[], state text, label text, chosen_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.user_id, v.entry_ids, v.state, v.label, v.updated_at
    from (select t.user_id, t.entry_ids, t.label, t.updated_at, private.set_of_the_night_state(t.user_id, t.show_id, t.entry_ids) as state
            from public.sets_of_the_night t
            join public.shows s on s.id = t.show_id and s.recycled_at is null
           where t.show_id = p_show_id and (select private.feature_open('set_of_the_night'))
             and (t.user_id = (select auth.uid()) or (select private.is_admin()) or private.member_has_feature('set_of_the_night', t.user_id))) v
   where v.state = 'current' or v.user_id = (select auth.uid())
   order by v.updated_at, v.user_id
$function$;

CREATE OR REPLACE function public.member_badges(p_member uuid)
 RETURNS TABLE(badge_key text, scope_year integer, unlocked_at timestamp with time zone, secret_kind text, secret_name text, secret_description text, secret_image_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with earned as (
    select b.badge_key, b.scope_year, b.unlocked_at, b.metadata
    from public.user_badges b
    where (select private.is_member()) and (select private.feature_open('badges'))
      and (p_member = (select auth.uid()) or (select private.is_admin()) or private.member_has_feature('badges', p_member))
      and b.user_id = p_member
      and exists (select 1 from public.profiles p where p.id = p_member)
  )
  select e.badge_key, e.scope_year, e.unlocked_at, null::text, null::text, null::text, null::text
  from earned e
  where e.badge_key in (select r.key from private.badge_registry() r where r.status in ('active', 'superseded'))
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'artist', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on d.key = e.badge_key and (d.scope = 'year') = (e.scope_year is not null)
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'merch', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on e.badge_key = private.secret_twin_key(d.key) and e.scope_year is null
  order by 3 desc, 1, 2 nulls first;
$function$;

CREATE OR REPLACE function public.claim_badge_notifications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_through timestamptz;
  v_items jsonb;
  v_newest timestamptz;
  v_reveal text[];
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have achievements.';
  end if;
  -- Nothing is delivered and nothing counts as seen while badges are off: it is announced when they are there again.
  if not (select private.feature_open('badges')) then
    return jsonb_build_object('items', '[]'::jsonb, 'through', null, 'to_reveal', '[]'::jsonb);
  end if;
  perform 1 from private.badge_input_epoch e where e.singleton for share;
  insert into public.member_preferences (user_id) values (v_user) on conflict (user_id) do nothing;
  select m.badges_acknowledged_through into v_through
    from public.member_preferences m where m.user_id = v_user for update;

  with unseen as (
    select b.badge_key, b.scope_year, b.unlocked_at, b.metadata ->> 'achievedOn' as achieved_on,
           b.metadata ->> 'image_url' as recorded_image
      from public.user_badges b
     where b.user_id = v_user
       and b.unlocked_at > coalesce(v_through, '-infinity'::timestamptz)
       and b.metadata ->> 'v' = '1'
       and coalesce(b.metadata ->> 'origin', '') <> 'backfill'
  ), shown as (
    select u.*, null::text as secret_kind, null::text as secret_name, null::text as secret_image_url
      from unseen u
     where u.badge_key in (select r.key from private.badge_registry() r where r.status in ('active', 'superseded'))
    union all
    select u.*, 'artist', d.name, coalesce(d.image_url, u.recorded_image)
      from unseen u join public.secret_badge_definitions d on d.key = u.badge_key
    union all
    select u.*, 'merch', d.name, coalesce(d.image_url, u.recorded_image)
      from unseen u join public.secret_badge_definitions d on private.secret_twin_key(d.key) = u.badge_key
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'badge_key', s.badge_key, 'scope_year', s.scope_year, 'unlocked_at', s.unlocked_at,
           'achieved_on', s.achieved_on, 'secret_kind', s.secret_kind, 'secret_name', s.secret_name,
           'secret_image_url', s.secret_image_url))
           order by s.unlocked_at, s.badge_key, s.scope_year), '[]'::jsonb),
         max(s.unlocked_at)
    into v_items, v_newest
    from shown s;

  -- What still waits for its reveal on the Badges page: the earlier ones, then what this claim delivered, oldest first. An award
  -- that has gone since (a correction, a revoked secret) leaves the list here.
  select coalesce(array_agg(w.id order by w.n), '{}'::text[]) into v_reveal
    from (
      select p.id, min(p.n) as n
        from (
          select e.id, e.n from public.member_preferences m, unnest(m.badges_to_reveal) with ordinality e(id, n) where m.user_id = v_user
          union all
          select (i.item ->> 'badge_key') || '|' || coalesce(i.item ->> 'scope_year', ''), 1000000 + i.n
            from jsonb_array_elements(v_items) with ordinality i(item, n)
        ) p
       where exists (select 1 from public.user_badges b
                      where b.user_id = v_user and b.badge_key || '|' || coalesce(b.scope_year::text, '') = p.id)
       group by p.id
    ) w;

  update public.member_preferences m
     set badges_acknowledged_through = coalesce(v_newest, m.badges_acknowledged_through), badges_to_reveal = v_reveal
   where m.user_id = v_user and (v_newest is not null or m.badges_to_reveal is distinct from v_reveal);
  return jsonb_build_object('items', v_items, 'through', coalesce(v_newest, v_through), 'to_reveal', to_jsonb(v_reveal));
end;
$function$;

-- The calendar programs of members ask without a session. "off" is not "gone": the application answers so that they keep the subscription and ask again.
CREATE OR REPLACE FUNCTION public.calendar_feed_events(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select c.user_id into v_user
    from private.calendar_feed_credentials c
    join public.profiles p on p.id = c.user_id
   where c.token_hash = p_token_hash
     and private.account_is_active(c.user_id);
  if v_user is null then
    return null;
  end if;
  if not private.member_has_feature('calendar_feed', v_user) then
    return jsonb_build_object('off', true);
  end if;
  update private.calendar_feed_credentials c
     set last_fetched_at = now()
   where c.user_id = v_user
     and (c.last_fetched_at is null or c.last_fetched_at < now() - interval '30 minutes');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'title', s.title, 'venue', s.venue, 'city', s.city,
             'date_time', s.date_time, 'time_local', s.time_local, 'time_zone', v.time_zone,
             'region', v.region, 'country', v.country,
             'lifecycle_status', s.lifecycle_status,
             'schedule', coalesce((
               select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at, i.id)
                 from public.show_schedule_items i
                where i.show_id = s.id
             ), '[]'::jsonb)
           ) order by s.date_time, s.id)
      from public.rsvps r
      join public.shows s on s.id = r.show_id and s.recycled_at is null
      left join public.venues v on v.id = s.venue_id
     where r.user_id = v_user
       and r.status = 'going'
       and s.date_time >= ((now() at time zone 'UTC' - interval '12 months') at time zone 'UTC')
  ), '[]'::jsonb);
end;
$function$;

-- Work that runs without the member.
CREATE OR REPLACE FUNCTION public.notification_bucket_list_candidates(p_now timestamp with time zone)
 RETURNS TABLE(user_id uuid, artist_id uuid, artist_name text, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select b.user_id, b.artist_id, a.artist_name, s.id, s.title, s.venue, s.city, s.date_time
    from private.bucket_list_matches(p_now) b
    join public.artists a on a.id = b.artist_id
    join public.shows s on s.id = b.show_id and s.recycled_at is null
   order by s.date_time, b.user_id
   limit 5000;
$function$;

CREATE OR REPLACE FUNCTION public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(user_id uuid, item_id uuid, show_id uuid, label text, stage text, starts_at timestamp with time zone, prev_stage text, prev_label text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with picks as (
    select p.user_id, i.id as item_id, i.show_id, i.label, i.stage, i.starts_at,
           lag(i.stage) over w as prev_stage, lag(i.label) over w as prev_label, lag(i.starts_at) over w as prev_start
      from public.companion_set_picks p
      join public.show_schedule_items i on i.id = p.item_id and i.kind = 'set'
      join public.shows s on s.id = i.show_id and s.recycled_at is null and s.lifecycle_status is null
     where p_to - p_from <= interval '48 hours'
       and i.starts_at >= p_from - interval '12 hours' and i.starts_at < p_to
    window w as (partition by p.user_id order by i.starts_at, i.id)
  )
  select k.user_id, k.item_id, k.show_id, k.label, k.stage, k.starts_at, k.prev_stage, k.prev_label
    from picks k
   where k.starts_at >= p_from
     and k.stage is not null and k.prev_stage is not null and k.prev_stage <> k.stage
     and k.prev_start > k.starts_at - interval '12 hours'
     and private.account_is_active(k.user_id)
     and private.member_has_feature('festival_mode', k.user_id)
   order by k.starts_at, k.user_id
   limit 5000;
$function$;

CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(p_limit integer DEFAULT 25, p_lease_seconds integer DEFAULT 90)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
    raise exception using errcode = '22023', message = 'The limit is 1 to 100 and the lease 10 to 600 seconds.';
  end if;

  update public.notification_deliveries d
     set status = 'expired', leased_until = null, error_code = coalesce(d.error_code, 'expired')
   where d.status in ('pending', 'sending') and d.scheduled_for < now() - interval '24 hours';
  update public.notification_deliveries d
     set status = 'failed', leased_until = null, error_code = 'subscription_gone'
   where d.status in ('pending', 'sending') and d.subscription_id is null;
  update public.notification_deliveries d
     set status = 'failed', leased_until = null, error_code = 'attempts_exhausted'
   where d.status = 'sending' and d.leased_until < now() and d.attempts >= 3;
  update public.notification_deliveries d
     set status = 'cancelled', leased_until = null
    from public.notifications n
   where n.id = d.notification_id and d.status = 'pending'
     and (n.cancelled_at is not null or n.read_at is not null or n.dismissed_at is not null
          -- The member turned push off for the category after it was planned (for example while quiet hours held it).
          or exists (select 1 from public.notification_preferences p
                      where p.user_id = d.user_id and p.category = n.category and p.push = false));
  -- A frozen account, or one retired by consolidation, receives nothing more, whatever was planned for it earlier.
  update public.notification_deliveries d
     set status = 'cancelled', leased_until = null
   where d.status = 'pending' and not private.account_is_active(d.user_id);
  -- The feature it belongs to was turned off after it was planned.
  update public.notification_deliveries d
     set status = 'cancelled', leased_until = null
    from public.notifications n join private.feature_settings f on f.category = n.category
   where n.id = d.notification_id and (d.status = 'pending' or (d.status = 'sending' and d.leased_until < now())) and not private.member_has_feature(f.feature, d.user_id);

  with due as (
    select d.id
      from public.notification_deliveries d
     where d.scheduled_for <= now()
       and (d.status = 'pending' or (d.status = 'sending' and d.leased_until < now()))
     order by d.scheduled_for, d.created_at
     limit p_limit
       for update of d skip locked
  ), claimed as (
    update public.notification_deliveries d
       set status = 'sending', attempts = d.attempts + 1, leased_until = now() + make_interval(secs => p_lease_seconds)
      from due
     where d.id = due.id
    returning d.id, d.notification_id, d.user_id, d.subscription_id, d.attempts, d.scheduled_for
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'delivery_id', c.id,
           'attempts', c.attempts,
           'user_id', c.user_id,
           'notification', jsonb_build_object('id', n.id, 'category', n.category, 'kind', n.kind, 'title', n.title,
                                              'body', n.body, 'url', n.url, 'dedup_key', n.dedup_key, 'urgent', n.urgent),
           'subscription', jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth),
           'lock_screen_details', coalesce(st.lock_screen_details, true)
         ) order by c.scheduled_for), '[]'::jsonb)
    into v_result
    from claimed c
    join public.notifications n on n.id = c.notification_id
    join public.push_subscriptions s on s.id = c.subscription_id
    left join public.notification_settings st on st.user_id = c.user_id;
  return v_result;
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
