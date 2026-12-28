-- MIG-137 (V2.3.0): the switch of the Journal, the gallery a member prefers, and accounts that hold cards (FT-0077, DEC-998, DEC-999).
--
-- The switch is the one of the venue guides (MIG-130) for a third feature: private.feature_settings, off while it has no row. No row is
-- written here, so the Journal starts off everywhere.
--
-- member_preferences.journal_view: 'wall' or 'crate'. Empty means never chosen, and the application shows the wall.
--
-- An account with a card holds a member's data and cannot be cleaned up as unused (private.account_lifecycle_hold). Joining two accounts
-- moves the cards (private.consolidate_accounts). Removing a member needs nothing new: cards and photo rows go with the account, and the
-- trigger of MIG-135 lists their files.
--
-- Compatibility: additive; functions replaced here only gain the Journal. No data changes. Rollback: drop the two new functions and the
-- column, delete the row 'journal' of private.feature_settings, restore the constraint and the functions of MIG-130 and baseline r2.
begin;

alter table private.feature_settings drop constraint feature_settings_feature;
alter table private.feature_settings add constraint feature_settings_feature check (feature in ('explore', 'venue_guides', 'journal'));

create or replace function public.set_feature_enabled(p_feature text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before boolean;
  v_label text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  v_label := case p_feature when 'explore' then 'Explore Show Tracker' when 'venue_guides' then 'Venue guides' when 'journal' then 'Journal' end;
  if v_label is null then
    raise exception using errcode = '22023', message = 'Unknown feature.';
  end if;
  -- One change at a time, whether or not the row exists yet.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('private.feature_settings'));
  select coalesce((select f.enabled from private.feature_settings f where f.feature = p_feature), false) into v_before;
  if v_before = p_enabled then
    return jsonb_build_object('status', 'unchanged', 'enabled', p_enabled);
  end if;
  insert into private.feature_settings (feature, enabled, changed_at, changed_by)
    values (p_feature, p_enabled, now(), (select auth.uid()))
    on conflict (feature) do update set enabled = excluded.enabled, changed_at = excluded.changed_at, changed_by = excluded.changed_by;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting',
            case p_feature when 'explore' then '00000000-0000-4000-8000-000000000101' when 'venue_guides' then '00000000-0000-4000-8000-000000000102'
                           else '00000000-0000-4000-8000-000000000103' end::uuid, v_label, 'updated',
            jsonb_build_object('enabled', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$function$;
revoke all on function public.set_feature_enabled(text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_feature_enabled(text, boolean) to authenticated;

create function public.journal_access(p_preview boolean default false)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not (select private.is_member()) then 'off'
    when coalesce((select f.enabled from private.feature_settings f where f.feature = 'journal'), false) then 'on'
    when p_preview and (select private.is_admin()) then 'preview'
    else 'off'
  end
$$;
comment on function public.journal_access(boolean) is
  'MIG-137: whether the caller is shown the Journal: on, preview (off for members, asked for by an administrator) or off.';
revoke all on function public.journal_access(boolean) from public, anon, authenticated, service_role;
grant execute on function public.journal_access(boolean) to authenticated;

alter table public.member_preferences add column journal_view text;
alter table public.member_preferences add constraint member_preferences_journal_view_known check (journal_view in ('wall', 'crate'));
comment on column public.member_preferences.journal_view is
  'How the member looks at their Journal: wall or crate. Empty: never chosen, shown as the wall (FT-0077).';
grant insert (journal_view), update (journal_view) on table public.member_preferences to authenticated;

create function public.set_my_journal_view(p_view text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_saved text;
begin
  if p_view is null or p_view not in ('wall', 'crate') then
    raise exception 'Choose the wall or the crate' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, journal_view) values ((select auth.uid()), p_view)
  on conflict (user_id) do update set journal_view = excluded.journal_view
  returning m.journal_view into v_saved;
  return v_saved;
end;
$$;
comment on function public.set_my_journal_view(text) is
  'Saves whether the caller looks at their Journal as a wall or a crate (MIG-137). SECURITY INVOKER: grants and RLS apply.';
revoke all on function public.set_my_journal_view(text) from public, anon, authenticated, service_role;
grant execute on function public.set_my_journal_view(text) to authenticated;

create or replace function private.account_lifecycle_hold(p_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when exists (select 1 from public.app_admins a where a.user_id = p_user) then 'administrator'
    when exists (select 1 from public.member_usernames m where m.user_id = p_user)
      or exists (select 1 from public.legacy_identities l where l.user_id = p_user)
      or exists (select 1 from public.rsvps r where r.user_id = p_user)
      or exists (select 1 from public.show_costs c where c.user_id = p_user)
      or exists (select 1 from public.festival_costs f where f.user_id = p_user)
      or exists (select 1 from public.merch_items i where i.user_id = p_user)
      or exists (select 1 from public.journal_cards j where j.user_id = p_user)
      or exists (select 1 from public.user_artists a where a.user_id = p_user)
      or exists (select 1 from public.user_badges b where b.user_id = p_user)
      or exists (select 1 from public.show_ticket_status s where s.user_id = p_user)
      or exists (select 1 from public.show_ticket_private t where t.user_id = p_user)
      or exists (select 1 from public.show_attendance_selections x where x.user_id = p_user)
      or exists (select 1 from public.invitations v where v.used_by = p_user)
      or exists (select 1 from private.audit_events e where e.actor_id = p_user)
      or exists (select 1 from private.registration_policy_audit g where g.changed_by = p_user)
      or exists (select 1 from public.profiles p where p.id = p_user and (p.username is not null or p.avatar_url is not null))
      then 'member'
  end
$function$;
revoke all on function private.account_lifecycle_hold(uuid) from public, anon, authenticated, service_role;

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
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id in (p_canonical, p_secondary)))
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
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id = p_canonical))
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
