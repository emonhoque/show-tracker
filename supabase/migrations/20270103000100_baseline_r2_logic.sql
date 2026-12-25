-- Show Tracker V2 · baseline revision r2 · file 2 of 3: functions and triggers
--
-- Every function, RPC and trigger of the application. A language sql function is created after the functions it calls (it is validated when created);
-- triggers come last. Execute privileges are granted in the security file, never here; this file grants nothing, and its last section revokes every
-- function from every API role so that nothing is callable until the security file has run.

begin;

do $$
begin
  if to_regprocedure('private.is_member()') is not null then
    raise exception 'The baseline functions are already installed.';
  end if;
end
$$;

-- ====================================================================================================================
-- Functions and views
-- ====================================================================================================================
create function private.account_is_active(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not exists (select 1 from auth.users u where u.id = p_user and u.banned_until > statement_timestamp())
     and not exists (select 1 from private.account_consolidations c
                      where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'));
$function$;

-- The supported operation announces itself with a transaction-local setting naming exactly the account it removes. Anything else
-- (the dashboard, the Auth API, SQL) is let through only for an account that holds nothing the lifecycle has to process. Having no
-- username is NOT such a state: the account may still have used an invitation (its email would stay on the invitation row), authored
-- audit events (its name would stay on them), set a profile photo (a stored file) or chosen a username on the profile, or hold any
-- record the removal deletes, detaches or releases. The test is therefore the union of everything private.remove_member_data touches.
create function private.account_lifecycle_hold(p_user uuid)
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

-- Text search: case-insensitive "contains", with LIKE wildcards in the query taken literally.
create function private.admin_like(p_query text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case when btrim(coalesce(p_query, '')) = '' then null
    else '%' || replace(replace(replace(lower(btrim(p_query)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$function$;

-- 20261231140000: The registry gains the one permanent achievement (mirrors lib/achievements/catalogue.ts). It is awarded only by the function below.
create function private.badge_registry()
 RETURNS TABLE(key text, status text, lineage text, scope text)
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  values
    ('first_show', 'active', 'first_show', 'lifetime'),
    ('shows_5', 'active', 'shows_5', 'lifetime'),
    ('shows_10', 'active', 'shows_10', 'lifetime'),
    ('shows_25', 'active', 'shows_25', 'lifetime'),
    ('shows_50', 'active', 'shows_50', 'lifetime'),
    ('shows_100', 'active', 'shows_100', 'lifetime'),
    ('shows_250', 'active', 'shows_250', 'lifetime'),
    ('diverse_taste_5', 'active', 'diverse_taste_5', 'lifetime'),
    ('diverse_taste', 'active', 'diverse_taste', 'lifetime'),
    ('diverse_taste_50', 'active', 'diverse_taste_50', 'lifetime'),
    ('diverse_taste_100', 'active', 'diverse_taste_100', 'lifetime'),
    ('diverse_taste_250', 'active', 'diverse_taste_250', 'lifetime'),
    ('diverse_taste_500', 'active', 'diverse_taste_500', 'lifetime'),
    ('diverse_taste_1000', 'active', 'diverse_taste_1000', 'lifetime'),
    ('venue_explorer', 'active', 'venue_explorer', 'lifetime'),
    ('venue_collector', 'active', 'venue_collector', 'lifetime'),
    ('venue_master', 'active', 'venue_master', 'lifetime'),
    ('venues_100', 'active', 'venues_100', 'lifetime'),
    ('yearly_warrior', 'active', 'yearly_warrior', 'year'),
    ('artist_devotee', 'active', 'artist_devotee', 'lifetime'),
    ('artist_fan', 'active', 'artist_fan', 'year'),
    ('headliner_collector', 'active', 'headliner_collector', 'year'),
    ('local_champion', 'active', 'local_champion', 'year'),
    ('then_and_now', 'active', 'then_and_now', 'lifetime'),
    ('moved_up', 'active', 'moved_up', 'lifetime'),
    ('venue_regular', 'active', 'venue_regular', 'year'),
    ('city_hopper', 'active', 'city_hopper', 'year'),
    ('home_turf', 'active', 'home_turf', 'year'),
    ('cities_5', 'active', 'cities_5', 'lifetime'),
    ('cities_10', 'active', 'cities_10', 'lifetime'),
    ('countries_2', 'active', 'countries_2', 'lifetime'),
    ('countries_3', 'active', 'countries_3', 'lifetime'),
    ('countries_4', 'active', 'countries_4', 'lifetime'),
    ('countries_5', 'active', 'countries_5', 'lifetime'),
    ('festival_debut', 'active', 'festival_debut', 'lifetime'),
    ('festival_finisher', 'active', 'festival_finisher', 'year'),
    ('on_the_road', 'active', 'on_the_road', 'year'),
    ('back_to_back_v2', 'active', 'back_to_back', 'year'),
    ('three_in_a_week_v2', 'active', 'three_in_a_week', 'year'),
    ('weekend_warrior', 'active', 'weekend_warrior', 'year'),
    ('monthly_streak_3', 'active', 'monthly_streak_3', 'year'),
    ('night_owl', 'active', 'night_owl', 'year'),
    ('early_bird_v2', 'active', 'early_bird', 'year'),
    ('doubleheader', 'active', 'doubleheader', 'year'),
    ('marathon', 'active', 'marathon', 'year'),
    ('twelve_months', 'active', 'twelve_months', 'year'),
    ('new_years_eve', 'active', 'new_years_eve', 'year'),
    ('dynamic_duo', 'active', 'dynamic_duo', 'lifetime'),
    ('inseparable', 'active', 'inseparable', 'lifetime'),
    ('the_crew', 'active', 'the_crew', 'lifetime'),
    ('solo_adventurer', 'active', 'solo_adventurer', 'year'),
    ('squad_goals', 'active', 'squad_goals', 'year'),
    ('social_butterfly', 'active', 'social_butterfly', 'year'),
    ('first_merch', 'active', 'first_merch', 'lifetime'),
    ('merch_10', 'active', 'merch_10', 'lifetime'),
    ('merch_25', 'active', 'merch_25', 'lifetime'),
    ('merch_50', 'active', 'merch_50', 'lifetime'),
    ('merch_signed', 'active', 'merch_signed', 'lifetime'),
    ('merch_signed_5', 'active', 'merch_signed_5', 'lifetime'),
    ('merch_artist_variety', 'active', 'merch_artist_variety', 'lifetime'),
    ('merch_artist_variety_10', 'active', 'merch_artist_variety_10', 'lifetime'),
    ('merch_limited', 'active', 'merch_limited', 'lifetime'),
    ('merch_custom', 'active', 'merch_custom', 'lifetime'),
    ('back_to_back', 'superseded', 'back_to_back', 'year'),
    ('three_in_a_week', 'superseded', 'three_in_a_week', 'year'),
    ('early_bird', 'superseded', 'early_bird', 'year'),
    ('show_tracker_expert', 'active', 'show_tracker_expert', 'lifetime'),
    ('merch_category_variety', 'retired', 'merch_category_variety', null),
    ('merch_big_spender', 'retired', 'merch_big_spender', null),
    ('merch_whale', 'retired', 'merch_whale', null),
    ('merch_yearly_5', 'retired', 'merch_yearly_5', null),
    ('merch_show_linked', 'retired', 'merch_show_linked', null),
    ('big_spender', 'retired', 'big_spender', null),
    ('cost_tracker', 'retired', 'cost_tracker', null)
$function$;
comment on function private.badge_registry() is
  'Built-in badge keys (MIG-040): active, superseded or retired, with lineage and scope. Mirrors lib/achievements/catalogue.ts.';

-- The merchandise companion of secret definition secret_<name> is secret_merch_<name>.
create function private.secret_twin_key(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select 'secret_merch_' || substr(p_key, 8)
$function$;

-- The rows of a proposal that may be written, in proposal order, with their lineage and the scope they require.
create function private.allowed_awards(p_awards jsonb)
 RETURNS TABLE(ord bigint, badge_key text, scope_year integer, metadata jsonb, lineage text, scope text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with incoming as (
    select a.ord, a.value ->> 'badge_key' as badge_key, (a.value ->> 'scope_year')::integer as scope_year,
           a.value -> 'metadata' as metadata
      from jsonb_array_elements(p_awards) with ordinality as a(value, ord)
  )
  select i.ord, i.badge_key, i.scope_year, i.metadata, r.lineage, r.scope
    from incoming i join private.badge_registry() r on r.key = i.badge_key and r.status = 'active'
  union all
  select i.ord, i.badge_key, i.scope_year, i.metadata, d.key, d.scope
    from incoming i join public.secret_badge_definitions d on d.key = i.badge_key and d.archived_at is null
  union all
  select i.ord, i.badge_key, i.scope_year, i.metadata, private.secret_twin_key(d.key), 'lifetime'
    from incoming i join public.secret_badge_definitions d
      on private.secret_twin_key(d.key) = i.badge_key and d.archived_at is null
$function$;

-- An append uses stable IDs and the next revision. Do not pass the existing lineup through the full replacement
-- writer: that path refreshes old billing JSON and may renumber legacy slots.
create function private.append_show_import_lineup(p_id uuid, p_lineup jsonb, p_revision integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_show public.shows;
  v_billing jsonb;
  v_slot integer;
  v_entry jsonb;
  v_artist public.artists;
  v_artist_id uuid;
  v_name text;
  v_position text;
  v_element jsonb;
  v_entry_id uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import show lineups.';
  end if;
  perform private.lock_checked_show_write();
  select * into v_show from public.shows where id = p_id for no key update;
  if not found then raise exception using errcode = 'PT409', message = 'An existing show no longer exists.'; end if;
  if v_show.date_time <= clock_timestamp() then
    raise exception using errcode = 'PT409', message = format('"%s" has started. Bulk Import can add artists only to upcoming shows.', v_show.title);
  end if;
  if v_show.lineup_revision is distinct from p_revision then
    raise exception using errcode = 'PT409', message = format('The lineup for "%s" changed. Check the package again.', v_show.title);
  end if;
  if jsonb_typeof(p_lineup) is distinct from 'array' or jsonb_array_length(p_lineup) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'An update must add between 1 and 50 lineup entries.';
  end if;
  v_billing := coalesce(nullif(v_show.show_artists, 'null'::jsonb), '[]'::jsonb);
  if jsonb_typeof(v_billing) <> 'array'
     or exists (select 1 from public.show_lineup l where l.show_id = p_id
                and (v_billing -> l.slot ->> 'entry_id') is distinct from l.id::text)
     or exists (select 1 from jsonb_array_elements(v_billing) with ordinality e
        where (coalesce(e.value ->> 'entry_id', '') <> '' or btrim(coalesce(e.value ->> 'artist', '')) <> '')
          and not exists (select 1 from public.show_lineup l where l.show_id = p_id and l.slot = e.ordinality - 1
                          and l.id::text = (e.value ->> 'entry_id'))) then
    raise exception using errcode = 'PT409', message = format('The saved lineup for "%s" must be checked in Edit Show before importing additions.', v_show.title);
  end if;
  v_slot := jsonb_array_length(v_billing);
  if v_slot + jsonb_array_length(p_lineup) > 200 then
    raise exception using errcode = '22023', message = 'A lineup can list at most 200 artists.';
  end if;

  for v_entry in select value from jsonb_array_elements(p_lineup) loop
    v_name := btrim(coalesce(v_entry ->> 'name', ''));
    v_position := v_entry ->> 'position';
    if char_length(v_name) not between 1 and 200 or coalesce(v_position, '') not in ('Headliner', 'Support', 'Local') then
      raise exception using errcode = '22023', message = 'Every lineup addition needs a valid billed name and billing.';
    end if;
    v_artist_id := (v_entry ->> 'artist_id')::uuid;
    if exists (select 1 from public.show_lineup l where l.show_id = p_id and (
      l.artist_id = v_artist_id or
      (private.artist_name_key(l.billed_name) collate "C" = private.artist_name_key(v_name) collate "C"
        and (l.artist_id is null or v_artist_id is null or not coalesce((v_entry ->> 'distinct')::boolean, false))))) then
      raise exception using errcode = 'PT409', message = format('"%s" already bills this artist or has a conflicting billed name.', v_show.title);
    end if;
    v_element := jsonb_build_object('artist', v_name, 'position', v_position, 'spotify_id', '', 'spotify_url', '');
    if v_artist_id is not null then
      select * into v_artist from public.artists where id = v_artist_id;
      if not found then raise exception using errcode = '23503', message = 'An artist in this lineup no longer exists.'; end if;
      v_element := v_element || jsonb_build_object('artist_id', v_artist.id, 'spotify_id', coalesce(v_artist.spotify_id, ''),
        'spotify_url', coalesce(v_artist.spotify_url, ''));
      if v_artist.image_url is not null then v_element := v_element || jsonb_build_object('image_url', v_artist.image_url); end if;
    end if;
    insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id, added_revision)
      values (p_id, v_slot, v_name, v_position, v_artist_id, v_show.lineup_revision + 1) returning id into v_entry_id;
    v_billing := v_billing || jsonb_build_array(v_element || jsonb_build_object('entry_id', v_entry_id));
    v_slot := v_slot + 1;
  end loop;
  update public.shows set show_artists = v_billing, lineup_revision = v_show.lineup_revision + 1 where id = p_id;
end;
$function$;

-- p_expected is the Apple Music id the caller saw (null when it saw none). p_id null unlinks. Returns a jsonb object whose
-- "status" is one of: linked, unlinked, unchanged, stale, conflict, invalid, not_found.
create function private.apply_artist_apple_music(p_artist_id uuid, p_id text, p_url text, p_expected text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_found boolean;
  v_current text;
  v_current_url text;
  v_holder_id uuid;
  v_holder_name text;
begin
  select a.apple_music_artist_id, a.apple_music_url into v_current, v_current_url
    from public.artists a where a.id = p_artist_id for update;
  v_found := found;
  if not v_found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_current is distinct from p_expected then
    return jsonb_build_object('status', 'stale', 'current_id', v_current);
  end if;

  if p_id is null then
    if v_current is null then
      return jsonb_build_object('status', 'unchanged');
    end if;
    update public.artists set apple_music_artist_id = null, apple_music_url = null where id = p_artist_id;
    return jsonb_build_object('status', 'unlinked');
  end if;

  if p_id !~ '^[1-9][0-9]{0,14}$'
     or p_url is null
     or p_url !~ '^https://music\.apple\.com/[a-z]{2}/artist/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}$'
     or substring(p_url from '([0-9]+)$') is distinct from p_id then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_id = v_current and p_url = v_current_url then
    return jsonb_build_object('status', 'unchanged');
  end if;

  select a.id, a.artist_name into v_holder_id, v_holder_name
    from public.artists a where a.apple_music_artist_id = p_id and a.id <> p_artist_id;
  if found then
    return jsonb_build_object('status', 'conflict', 'holder', jsonb_build_object('id', v_holder_id, 'artist_name', v_holder_name));
  end if;

  update public.artists set apple_music_artist_id = p_id, apple_music_url = p_url where id = p_artist_id;
  return jsonb_build_object('status', 'linked');
exception
  when unique_violation then
    -- Another administrator linked the same id between the check and the write.
    return jsonb_build_object('status', 'conflict');
  when check_violation then
    return jsonb_build_object('status', 'invalid');
end;
$function$;

-- Claim rules: only identities an administrator mapped to an invitation that
-- this account consumed AND that is bound to this account's verified email; an
-- identity already claimed by another account is never reassigned (reported as
-- a conflict); rows that would break a per-user uniqueness rule stay
-- unclaimed and are reported. Transactional and safe to retry.
-- 20261216180000: Claim rules: only identities an administrator mapped to an invitation for this account's verified e-mail, where this account
-- used that invitation or it is still open; never a revoked invitation; an identity claimed by another account is never
-- reassigned (reported as a conflict); one an administrator released from this account is not attached again; rows that would
-- break a per-user uniqueness rule stay unclaimed and are reported. Transactional and safe to retry.
-- 20261216230000: MIG-063's rules, with two additions: a frozen or consolidated account claims nothing, and an open invitation counts only
-- for an account that holds its proof.
create function private.apply_legacy_claims(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email     text;
  v_confirmed timestamptz;
  v_member    boolean;
  v_new       uuid[];
  v_names     text[];
  v_conflicts text[];
begin
  if p_user is null then
    return jsonb_build_object('status', 'not_authenticated');
  end if;
  if not private.account_is_active(p_user) then
    return jsonb_build_object('status', 'account_inactive');
  end if;

  select lower(u.email), u.email_confirmed_at
    into v_email, v_confirmed
  from auth.users u
  where u.id = p_user;

  if v_email is null or v_confirmed is null then
    return jsonb_build_object('status', 'email_not_verified');
  end if;

  -- Serialize concurrent claims for the same account.
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || p_user::text, 0));
  -- A revocation or a removed approval waits for this claim, or this claim sees it.
  perform 1 from public.invitations i where i.email = v_email and i.revoked_at is null for share;
  v_member := exists (select 1 from public.profiles p where p.id = p_user);

  -- 1. Claim approved, unclaimed identities. An invitation this account used is preferred as the recorded authority.
  with approved as (
    select distinct on (li.id) li.id, i.id as invitation_id
    from public.invitations i
    join public.invitation_legacy_identities ili on ili.invitation_id = i.id
    join public.legacy_identities li on li.id = ili.legacy_identity_id
    where i.email = v_email
      and i.revoked_at is null
      and (i.used_by = p_user
           or (v_member and i.used_at is null and i.expires_at > statement_timestamp()
               and private.holds_invitation_proof(p_user, i.id, v_email)))
      and not exists (select 1 from private.history_releases r where r.user_id = p_user and r.legacy_identity_id = li.id)
    order by li.id, (i.used_by is distinct from p_user), ili.approved_at
  ), claimed as (
    update public.legacy_identities li
       set user_id = p_user,
           claimed_at = now(),
           claimed_via_invitation_id = a.invitation_id
      from approved a
     where li.id = a.id
       and li.user_id is null
    returning li.id
  )
  select coalesce(array_agg(c.id), '{}') into v_new from claimed c;
  perform private.audit_history(v_new, p_user, null, 'invitation');

  select coalesce(array_agg(distinct li.legacy_name order by li.legacy_name), '{}')
    into v_conflicts
  from public.invitations i
  join public.invitation_legacy_identities ili on ili.invitation_id = i.id
  join public.legacy_identities li on li.id = ili.legacy_identity_id
  where i.email = v_email
    and i.revoked_at is null
    and (i.used_by = p_user
         or (i.used_at is null and i.expires_at > statement_timestamp()
             and private.holds_invitation_proof(p_user, i.id, v_email)))
    and li.user_id is not null
    and li.user_id <> p_user;

  select coalesce(array_agg(li.legacy_name), '{}')
    into v_names
  from public.legacy_identities li
  where li.user_id = p_user;

  return jsonb_build_object(
    'status', 'ok',
    'identities_newly_claimed', cardinality(v_new),
    'identities_owned', cardinality(v_names),
    'conflicting_identities', to_jsonb(v_conflicts)
  ) || private.attach_legacy_records(p_user, v_names);
end;
$function$;

-- 20261217140100: A change of the server or of the shows channel moves the jobs not yet claimed, and creates the jobs of the upcoming shows
-- that have none and can still be announced (a date is never given a second live job).
create function private.apply_show_destination()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_guild text;
  v_channel text;
  v_show record;
begin
  select t.guild_id, t.channel_id into v_guild, v_channel from private.discord_destination('shows') t;
  if v_guild is null then
    return null;
  end if;
  update public.show_announcement_jobs set guild_id = v_guild, channel_id = v_channel
    where status = 'pending' and (guild_id, channel_id) is distinct from (v_guild, v_channel);
  for v_show in select s.id, s.date_time from public.shows s where s.date_time > now() order by s.date_time, s.id loop
    perform private.make_show_announcement_job(v_show.id, v_show.date_time);
  end loop;
  return null;
end;
$function$;

create function private.artist_dependency_counts(p_artist uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'lineup_entries', (select count(*) from public.show_lineup l where l.artist_id = p_artist),
    'shows', (select count(distinct l.show_id) from public.show_lineup l where l.artist_id = p_artist),
    'recycled_shows', (select count(distinct l.show_id) from public.show_lineup l join public.shows s on s.id = l.show_id
                        where l.artist_id = p_artist and s.recycled_at is not null),
    'attendance_entries', (select count(*) from public.show_attendance_entries a join public.show_lineup l on l.id = a.entry_id
                            where l.artist_id = p_artist),
    'releases', (select count(*) from public.releases r where r.artist_id = p_artist),
    'followers', (select count(*) from public.user_artists u where u.artist_id = p_artist),
    'discord_follows', (select count(*) from public.discord_artist_follows f where f.artist_id = p_artist),
    'merchandise', (select count(*) from public.merch_items m where m.artist_id = p_artist),
    'identity_decisions', (select count(*) from public.artist_identity_decisions d where d.artist_id = p_artist),
    'secret_achievements', (select count(*) from public.secret_badge_definitions d
                             where d.spotify_id is not null and d.spotify_id = (select a.spotify_id from public.artists a where a.id = p_artist)),
    'old_addresses', (select count(*) from public.entity_slugs es where es.entity_type = 'artist' and es.entity_id = p_artist))
$function$;

-- Awards an Artists Seen correction can remove, besides secret attendance awards (MAINT-09, extended by MAINT-12).
create function private.artist_dependent_badge(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select coalesce(p_key ~ '^(diverse_taste(_[0-9]+)?|artist_devotee|artist_fan|headliner_collector|local_champion|then_and_now|moved_up)$', false)
$function$;

create function private.artist_merge_plan(p_source uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_s public.artists;
  v_t public.artists;
  v_shared jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_source jsonb;
  v_target jsonb;
begin
  if p_source is null or p_target is null or p_source = p_target then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_s from public.artists a where a.id = p_source;
  select * into v_t from public.artists a where a.id = p_target;
  if v_s.id is null or v_t.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_source := private.artist_summary(p_source);
  v_target := private.artist_summary(p_target);

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'slug', x.slug, 'title', x.title, 'date_time', x.date_time,
           'recycled', x.recycled_at is not null) order by x.date_time desc, x.id), '[]'::jsonb)
    into v_shared
    from (select s.id, s.slug, s.title, s.date_time, s.recycled_at from public.shows s
           where exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = p_source)
             and exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = p_target)
           order by s.date_time desc, s.id limit 20) x;

  -- Profiles both artists hold, different: the administrator chooses which the kept artist holds.
  if v_s.spotify_id is not null and v_t.spotify_id is not null and v_s.spotify_id <> v_t.spotify_id then
    v_conflicts := v_conflicts || jsonb_build_object('field', 'spotify', 'source', v_s.spotify_id, 'target', v_t.spotify_id);
  end if;
  if v_s.apple_music_artist_id is not null and v_t.apple_music_artist_id is not null and v_s.apple_music_artist_id <> v_t.apple_music_artist_id then
    v_conflicts := v_conflicts || jsonb_build_object('field', 'apple_music', 'source', v_s.apple_music_artist_id, 'target', v_t.apple_music_artist_id);
  end if;
  if v_s.soundcloud_url is not null and v_t.soundcloud_url is not null and v_s.soundcloud_url <> v_t.soundcloud_url then
    v_conflicts := v_conflicts || jsonb_build_object('field', 'soundcloud', 'source', v_s.soundcloud_url, 'target', v_t.soundcloud_url);
  end if;

  return jsonb_build_object(
    'status', 'ready',
    'source', v_source,
    'target', v_target,
    'shared_shows', v_shared,
    'profile_conflicts', v_conflicts,
    -- Counted for the overlap the merge reconciles (no member is named).
    'overlap', jsonb_build_object(
      'followers', (select count(*) from public.user_artists a join public.user_artists b
                      on b.artist_id = p_target and ((a.user_id is not null and a.user_id = b.user_id)
                                                     or (a.legacy_user_name is not null and a.legacy_user_name = b.legacy_user_name))
                     where a.artist_id = p_source),
      'discord_follows', (select count(*) from public.discord_artist_follows a join public.discord_artist_follows b
                            on b.artist_id = p_target and b.guild_id is not distinct from a.guild_id and b.channel_id is not distinct from a.channel_id
                           where a.artist_id = p_source)),
    -- What the target will not keep of the source (always written to the audit record).
    'dropped', jsonb_strip_nulls(jsonb_build_object(
      'name', case when v_s.artist_name is distinct from v_t.artist_name then v_s.artist_name end,
      'disambiguation', case when v_s.disambiguation is not null and v_s.disambiguation is distinct from v_t.disambiguation then v_s.disambiguation end,
      'image_url', case when v_s.image_url is not null and v_t.image_url is not null and v_s.image_url <> v_t.image_url then 'a different image' end)),
    -- Anything that changes in the counts changes this; the merge refuses a preview that no longer matches.
    'digest', md5(jsonb_build_object('s', v_source, 't', v_target, 'shared', v_shared, 'conflicts', v_conflicts)::text));
end;
$function$;

-- NFC, JavaScript whitespace collapsed and trimmed, then ASCII case folded. Non-ASCII case stays distinct.
-- Match normalizedArtistName in lib/artist-attendance.ts. C collation makes the regex range lexical.
create function private.artist_name_key(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select translate(btrim(regexp_replace(normalize(p_name, NFC) collate "C",
    '[\t\n\v\f\r    -     　﻿]+', ' ', 'g'), ' '),
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
$function$;

create function private.artist_summary(p_artist uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.artist_name, 'disambiguation', a.disambiguation,
           'spotify_id', a.spotify_id, 'apple_music_artist_id', a.apple_music_artist_id, 'soundcloud_url', a.soundcloud_url,
           'image_url', a.image_url, 'tracking', coalesce(a.is_active, false), 'counts', private.artist_dependency_counts(a.id))
    from public.artists a where a.id = p_artist
$function$;

-- Keeps the slug while the text it is made of is unchanged; otherwise claims one for the new text. Any value a writer
-- supplied is replaced.
create function private.assign_entity_slug()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_type text := case tg_table_name when 'artists' then 'artist' when 'venues' then 'venue'
                   when 'shows' then 'show' else 'group' end;
  v_candidates text[] := private.entity_slug_candidates(v_type, to_jsonb(new));
begin
  if tg_op = 'UPDATE' then
    if old.slug is not null and new.id = old.id
       and v_candidates = private.entity_slug_candidates(v_type, to_jsonb(old)) then
      new.slug := old.slug;
      return new;
    end if;
  end if;
  new.slug := private.claim_entity_slug(v_type, new.id, v_candidates);
  return new;
end;
$function$;

-- 20261216180000: Records without per-user uniqueness are all attached; of the others, the newest RSVP per show, the earliest badge per
-- key and scope and one follow per artist. What the account already holds is never overwritten.
create function private.attach_legacy_records(p_user uuid, p_names text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_rsvps   integer := 0;
  v_costs   integer := 0;
  v_badges  integer := 0;
  v_merch   integer := 0;
  v_artists integer := 0;
  v_skipped integer := 0;
begin
  if coalesce(cardinality(p_names), 0) > 0 then
    update public.show_costs set user_id = p_user
     where user_id is null and legacy_user_name = any (p_names);
    get diagnostics v_costs = row_count;

    update public.merch_items set user_id = p_user
     where user_id is null and legacy_user_name = any (p_names);
    get diagnostics v_merch = row_count;

    update public.rsvps r set user_id = p_user
     where r.id in (
             select distinct on (x.show_id) x.id
             from public.rsvps x
             where x.user_id is null and x.name = any (p_names)
             order by x.show_id, x.updated_at desc nulls last, x.id)
       and not exists (
             select 1 from public.rsvps y
             where y.show_id = r.show_id and y.user_id = p_user);
    get diagnostics v_rsvps = row_count;

    update public.user_badges b set user_id = p_user
     where b.ctid in (
             select distinct on (x.badge_key, coalesce(x.scope_year, 0)) x.ctid
             from public.user_badges x
             where x.user_id is null and x.legacy_user_name = any (p_names)
             order by x.badge_key, coalesce(x.scope_year, 0), x.unlocked_at)
       and not exists (
             select 1 from public.user_badges y
             where y.user_id = p_user
               and y.badge_key = b.badge_key
               and coalesce(y.scope_year, 0) = coalesce(b.scope_year, 0));
    get diagnostics v_badges = row_count;

    update public.user_artists a set user_id = p_user
     where a.id in (
             select distinct on (x.artist_id) x.id
             from public.user_artists x
             where x.user_id is null and x.legacy_user_name = any (p_names)
             order by x.artist_id, x.added_at nulls last, x.id)
       and not exists (
             select 1 from public.user_artists y
             where y.artist_id = a.artist_id and y.user_id = p_user);
    get diagnostics v_artists = row_count;

    -- Rows left unattached because of a uniqueness rule.
    select
      (select count(*) from public.rsvps where user_id is null and name = any (p_names))
    + (select count(*) from public.user_badges where user_id is null and legacy_user_name = any (p_names))
    + (select count(*) from public.user_artists where user_id is null and legacy_user_name = any (p_names))
      into v_skipped;
  end if;

  return jsonb_build_object(
    'attached', jsonb_build_object(
      'rsvps', v_rsvps, 'show_costs', v_costs, 'user_badges', v_badges,
      'merch_items', v_merch, 'user_artists', v_artists),
    'unattached_duplicates', v_skipped);
end;
$function$;

-- The role is the one the request was given (SET ROLE), which SECURITY DEFINER does not change.
create function private.audit_actor(OUT kind text, OUT id uuid, OUT name text, OUT username text, OUT is_admin boolean)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_role text := coalesce(current_setting('role', true), 'none');
  v_header text;
  v_id uuid;
begin
  if v_role = 'authenticated' then
    v_id := (select auth.uid());
    kind := case when v_id is null then 'system' else 'member' end;
  elsif v_role = 'service_role' then
    v_header := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-audit-actor';
    if v_header ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_id := (select p.id from public.profiles p where p.id = v_header::uuid);
    end if;
    kind := case when v_id is null then 'system' else 'member' end;
  elsif v_role = 'anon' then
    kind := 'system';
  else
    kind := 'operator';
  end if;
  id := v_id;
  name := (select p.display_name from public.profiles p where p.id = v_id);
  username := (select p.username from public.profiles p where p.id = v_id);
  is_admin := exists (select 1 from public.app_admins a where a.user_id = v_id);
end;
$function$;

create function private.audit_artist_note(p_artist_id uuid, p_changes jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'artist', a.id, a.artist_name, null, 'updated', p_changes
    from public.artists a where a.id = p_artist_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$function$;

-- For the production import only, over a direct database connection, in the transaction that loads the data. Changes
-- are counted into one migration event instead of being recorded one by one, and no person is named.
create function private.audit_begin_import(p_label text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id bigint;
begin
  if session_user = 'authenticator' or coalesce(current_setting('role', true), 'none') in ('anon', 'authenticated', 'service_role') then
    raise exception using errcode = '42501', message = 'Import mode is available only to the database owner.';
  end if;
  if coalesce(btrim(p_label), '') = '' then
    raise exception using errcode = '22023', message = 'Name the import.';
  end if;
  insert into private.audit_events (actor_kind, summary)
    values ('migration', jsonb_build_object('label', btrim(p_label), 'counts', '{}'::jsonb))
    returning id into v_id;
  perform set_config('audit.import', v_id::text, true);
  return v_id;
end;
$function$;

-- Scheme and host, plus the identifying path of a structure above. Sign-in parts, ports, queries and fragments are
-- dropped, and a path that hides one of their delimiters by percent-encoding is not trusted. An ellipsis (chr 8230,
-- written in ASCII) marks a path, or the end of one, that was not kept.
create function private.audit_link(p_url text, p_paths boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v_parts text[] := regexp_match(p_url, '^(https?)://([^/?#\\]*)([^?#]*)', 'i');
  v_host text;
  v_site text;
  v_path text;
  v_kept text;
begin
  if p_url is null then return null; end if;
  if v_parts is null then return 'unrecognised link'; end if;
  v_host := lower(regexp_replace(regexp_replace(v_parts[2], '^.*@', ''), ':[0-9]*$', ''));
  if v_host !~ '^[a-z0-9.-]+$' then return 'unrecognised link'; end if;
  v_site := lower(v_parts[1]) || '://' || v_host;
  v_path := coalesce(v_parts[3], '');
  if v_path in ('', '/') then return v_site; end if;
  if p_paths and v_path !~* '%(23|25|26|3b|3d|3f|40)' then
    select (regexp_match(v_path, s.path))[1] into v_kept from private.audit_safe_paths() s
     where s.host = regexp_replace(v_host, '^www\.', '') and v_path ~ s.path limit 1;
  end if;
  if v_kept is null then return v_site || '/' || chr(8230); end if;
  return v_site || v_kept || case when right(rtrim(v_path, '/'), length(v_kept)) = v_kept then '' else '/' || chr(8230) end;
end;
$function$;

create function private.audit_image(p_url text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_url ~* '^https://(dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com|i\.scdn\.co)/[^[:space:]]*$'
      then regexp_replace(p_url, '[?#].*$', '')
    else private.audit_link(p_url)
  end
$function$;

-- The record's name now, or the last name the log saw for it (it may have just been deleted).
create function private.audit_name(p_type text, p_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    case p_type
      when 'show' then (select s.title from public.shows s where s.id = p_id)
      when 'group' then (select g.name from public.show_series g where g.id = p_id)
      when 'venue' then (select v.name from public.venues v where v.id = p_id)
      when 'artist' then (select a.artist_name from public.artists a where a.id = p_id)
    end,
    (select c.entity_label from private.audit_changes c
      where c.entity_id = p_id and c.entity_type = p_type order by c.id desc limit 1),
    'Unknown')
$function$;

create function private.audit_change(p_rule text, p_from jsonb, p_to jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_rule
    when 'presence' then jsonb_build_object('redacted', true,
      'from', case when p_from is null then 'empty' else 'set' end, 'to', case when p_to is null then 'empty' else 'set' end)
    else jsonb_strip_nulls(jsonb_build_object(
      'from', case when p_from is null then null else case p_rule
        when 'link' then to_jsonb(private.audit_link(p_from #>> '{}'))
        when 'host' then to_jsonb(private.audit_link(p_from #>> '{}', false))
        when 'image' then to_jsonb(private.audit_image(p_from #>> '{}'))
        when 'group' then jsonb_build_object('id', p_from, 'name', private.audit_name('group', (p_from #>> '{}')::uuid))
        when 'venue' then jsonb_build_object('id', p_from, 'name', private.audit_name('venue', (p_from #>> '{}')::uuid))
        else p_from end end,
      'to', case when p_to is null then null else case p_rule
        when 'link' then to_jsonb(private.audit_link(p_to #>> '{}'))
        when 'host' then to_jsonb(private.audit_link(p_to #>> '{}', false))
        when 'image' then to_jsonb(private.audit_image(p_to #>> '{}'))
        when 'group' then jsonb_build_object('id', p_to, 'name', private.audit_name('group', (p_to #>> '{}')::uuid))
        when 'venue' then jsonb_build_object('id', p_to, 'name', private.audit_name('venue', (p_to #>> '{}')::uuid))
        else p_to end end))
  end
$function$;

-- True when the change was counted into an import and needs no record of its own.
create function private.audit_count_import(p_table text, p_operation text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id bigint := nullif(current_setting('audit.import', true), '')::bigint;
begin
  if v_id is null or coalesce(current_setting('role', true), 'none') in ('anon', 'authenticated', 'service_role') then
    return false;
  end if;
  update private.audit_events e
     set summary = jsonb_set(e.summary, array['counts', p_table],
           coalesce(e.summary -> 'counts' -> p_table, '{}'::jsonb)
           || jsonb_build_object(p_operation, coalesce((e.summary -> 'counts' -> p_table ->> p_operation)::integer, 0) + 1))
   where e.id = v_id and e.tx = pg_current_xact_id() and e.actor_kind = 'migration';
  return found;
end;
$function$;

create function private.audit_date(p_at timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select to_char(p_at at time zone 'America/New_York', 'YYYY-MM-DD') $function$;

-- 20261217170000: Writes one audit change for the Discord configuration: only the fields whose value differs. p_before is null when nothing was
-- set before (the change is then 'created'). Nothing is written when nothing differs.
create function private.audit_discord_configuration(p_entity_id uuid, p_label text, p_before jsonb, p_after jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_changes jsonb;
begin
  select coalesce(jsonb_object_agg(a.key, jsonb_strip_nulls(jsonb_build_object(
           'from', nullif(p_before -> a.key, 'null'::jsonb), 'to', nullif(a.value, 'null'::jsonb)))), '{}'::jsonb)
    into v_changes
    from jsonb_each(p_after) a
   where nullif(p_before -> a.key, 'null'::jsonb) is distinct from nullif(a.value, 'null'::jsonb);
  if v_changes = '{}'::jsonb then
    return;
  end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'discord_configuration', p_entity_id, p_label,
            case when p_before is null then 'created' else 'updated' end, v_changes)
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$function$;

-- The event of the current transaction, created when the first change needs it.
create function private.audit_event()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id bigint := nullif(current_setting('audit.event', true), '')::bigint;
begin
  if v_id is not null and exists (select 1 from private.audit_events e where e.id = v_id and e.tx = pg_current_xact_id()) then
    return v_id;
  end if;
  insert into private.audit_events (actor_kind, actor_id, actor_name, actor_username, actor_is_admin)
    select a.kind, a.id, a.name, a.username, a.is_admin from private.audit_actor() a
    returning id into v_id;
  perform set_config('audit.event', v_id::text, true);
  return v_id;
end;
$function$;

-- 20261216180000: One change per identity. p_from and p_to say on what authority the identity was, or now is, held: 'invitation' or
-- 'administrator'. A claim made by a database trigger has no member acting, so it is recorded as the system's.
create function private.audit_history(p_identity_ids uuid[], p_user uuid, p_from text, p_to text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_event bigint;
begin
  if coalesce(cardinality(p_identity_ids), 0) = 0 then return; end if;
  if current_setting('show_tracker.history_actor', true) = 'system' then
    insert into private.audit_events (actor_kind) values ('system') returning id into v_event;
  else
    v_event := private.audit_event();
  end if;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select v_event, 'member_history', li.id, li.legacy_name, null, 'updated',
         jsonb_build_object(
           'association', jsonb_strip_nulls(jsonb_build_object('from', p_from, 'to', p_to)),
           'account', jsonb_build_object('to', encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex')))
    from public.legacy_identities li
   where li.id = any (p_identity_ids)
  on conflict (event_id, entity_type, entity_id) do update set changes = excluded.changes;
end;
$function$;

-- An import that changed nothing leaves no event.
create function private.audit_import_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from private.audit_events e where e.id = new.id and e.summary -> 'counts' = '{}'::jsonb;
  return null;
end;
$function$;

create function private.audit_lineup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_show uuid;
  v_event bigint;
  v_real boolean := true;
begin
  if tg_op = 'DELETE' then
    v_show := old.show_id;
  else
    v_show := new.show_id;
  end if;
  if tg_op = 'UPDATE' then
    v_real := (old.billed_name, old.billing, old.artist_id) is distinct from (new.billed_name, new.billing, new.artist_id);
  end if;

  if nullif(current_setting('audit.import', true), '') is null
     or not (not v_real or private.audit_count_import('show_lineup',
               case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end)) then
    v_event := private.audit_event();
    if not exists (select 1 from private.audit_changes c
                    where c.event_id = v_event and c.entity_type = 'lineup' and c.entity_id = v_show) then
      insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
      values (v_event, 'lineup', v_show, 'Lineup', 'updated',
              jsonb_build_object('from', private.audit_lineup_snapshot(v_show)));
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

create function private.audit_lineup_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before jsonb;
  v_after jsonb;
  v_noted jsonb;
  v_replaced jsonb;
begin
  select c.changes -> 'from', c.replaced into v_before, v_noted from private.audit_changes c where c.id = new.id;
  if not found then return null; end if;
  v_after := private.audit_lineup_snapshot(new.entity_id);

  if v_before = v_after then
    delete from private.audit_changes c where c.id = new.id;
    delete from private.audit_events e where e.id = new.event_id and e.summary is null
      and not exists (select 1 from private.audit_changes c where c.event_id = e.id);
    return null;
  end if;

  -- A replacement is kept only when the stored lineups bear it out: the old entry left, the new one arrived, and
  -- neither is claimed twice.
  with before_ids as (select e ->> 'id' as id from jsonb_array_elements(v_before) e),
       after_ids as (select e ->> 'id' as id from jsonb_array_elements(v_after) e),
       real_pairs as (
         select p ->> 'from' as old_id, p ->> 'to' as new_id from jsonb_array_elements(coalesce(v_noted, '[]'::jsonb)) p
          where p ->> 'from' in (select id from before_ids) and p ->> 'from' not in (select id from after_ids)
            and p ->> 'to' in (select id from after_ids) and p ->> 'to' not in (select id from before_ids)),
       one_old as (select distinct on (old_id) old_id, new_id from real_pairs order by old_id, new_id),
       one_new as (select distinct on (new_id) old_id, new_id from one_old order by new_id, old_id)
  select jsonb_agg(jsonb_build_object('from', old_id, 'to', new_id)) into v_replaced from one_new;

  update private.audit_changes c set
    changes = jsonb_build_object('from', v_before, 'to', v_after),
    replaced = v_replaced,
    entity_label = private.audit_name('show', c.entity_id),
    entity_detail = private.audit_show_date(c.entity_id),
    operation = coalesce((select s.operation from private.audit_changes s
                           where s.event_id = c.event_id and s.entity_type = 'show' and s.entity_id = c.entity_id), 'updated')
  where c.id = new.id;
  return null;
end;
$function$;

-- The whole ordered lineup before the first change and at commit. Slot numbers are not stored, so renumbering without
-- a change of order is not a change. An entry with no artist profile carries its own artwork and Spotify link in the
-- show's billing copy, which the application displays, so they are part of the lineup here. (A linked entry takes them
-- from the profile, which is recorded as an artist.) set_show_lineup writes that copy after the entries, so the first
-- snapshot still sees the old one.
create function private.audit_lineup_snapshot(p_show_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with billing as (
    select distinct on (e ->> 'entry_id') e ->> 'entry_id' as id, e as element
      from public.shows s
     cross join lateral jsonb_array_elements(
             case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end) e
     where s.id = p_show_id)
  select coalesce(jsonb_agg(
           jsonb_build_object('id', l.id, 'name', l.billed_name, 'billing', l.billing,
             'artist_id', l.artist_id, 'artist', a.artist_name)
           || case when l.artist_id is null then jsonb_strip_nulls(jsonb_build_object(
                'spotify_id', substring(b.element ->> 'spotify_id' from '^[A-Za-z0-9]{22}$'),
                'spotify_url', private.audit_link(nullif(b.element ->> 'spotify_url', '')),
                'image', private.audit_image(nullif(b.element ->> 'image_url', ''))))
              else '{}'::jsonb end
           order by l.slot), '[]'::jsonb)
    from public.show_lineup l
    left join public.artists a on a.id = l.artist_id
    left join billing b on b.id = l.id::text
   where l.show_id = p_show_id
$function$;

-- A record changed twice in one transaction keeps its first "from" and its last "to".
create function private.audit_merge(p_first jsonb, p_next jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_first || coalesce(jsonb_object_agg(n.key,
    case when p_first ? n.key
      then (n.value - 'from') || case when p_first -> n.key ? 'from'
        then jsonb_build_object('from', p_first -> n.key -> 'from') else '{}'::jsonb end
      else n.value end), '{}'::jsonb)
  from jsonb_each(p_next) n
$function$;

create function private.audit_note_replacement(p_show_id uuid, p_old uuid, p_new uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update private.audit_changes c
     set replaced = coalesce(c.replaced, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('from', p_old, 'to', p_new))
    from private.audit_events e
   where e.id = c.event_id and e.tx = pg_current_xact_id()
     and c.entity_type = 'lineup' and c.entity_id = p_show_id
$function$;

-- One audited change of a release's Apple Music link or search setting, in the administrator's transaction (the actor is
-- the signed-in administrator). Automatic changes are not audited (they are summarized in apple_music_release_runs).
create function private.audit_release_apple_music(p_release_id uuid, p_changes jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'release', r.id, coalesce(nullif(r.name, ''), 'Untitled'), r.release_date::text, 'updated', p_changes
    from public.releases r where r.id = p_release_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$function$;

-- The row trigger of every audited table: records the change in the transaction's audit event (private.audit_rules lists what is audited).
create function private.audit_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_type text := case tg_table_name when 'shows' then 'show' when 'show_series' then 'group'
    when 'artists' then 'artist' when 'secret_badge_definitions' then 'secret_badge' else 'venue' end;
  v_label text := case tg_table_name when 'shows' then 'title' when 'artists' then 'artist_name' else 'name' end;
  v_operation text := case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  v_row jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_rule record;
  v_from jsonb;
  v_to jsonb;
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  v_row := case when tg_op = 'DELETE' then v_old else v_new end;

  for v_rule in select r.column_name, r.rule from private.audit_rules() r
                 where r.table_name = tg_table_name and r.rule <> 'excluded' loop
    v_from := nullif(nullif(v_old -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    v_to := nullif(nullif(v_new -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    continue when v_from is not distinct from v_to;
    v_changes := v_changes || jsonb_build_object(v_rule.column_name, private.audit_change(v_rule.rule, v_from, v_to));
  end loop;

  if (tg_op <> 'UPDATE' or v_changes <> '{}'::jsonb) and not private.audit_count_import(tg_table_name, v_operation) then
    insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    values (private.audit_event(), v_type, (v_row ->> 'id')::uuid, coalesce(nullif(v_row ->> v_label, ''), 'Untitled'),
            case when v_type = 'show' then private.audit_date((v_row ->> 'date_time')::timestamptz) end,
            v_operation, v_changes)
    on conflict (event_id, entity_type, entity_id) do update set
      entity_label = excluded.entity_label,
      entity_detail = excluded.entity_detail,
      operation = case when c.operation = 'created' and excluded.operation <> 'deleted' then 'created' else excluded.operation end,
      changes = private.audit_merge(c.changes, excluded.changes);
  end if;

  -- Deletions are recorded before the row goes, so names are still there for the records its removal changes.
  if tg_op = 'DELETE' then return old; end if;
  return null;
end;
$function$;

-- What is audited: the tables and columns that are recorded, and by which rule.
-- 20261222100000: The new columns are recorded by the notes below, not as field changes (a copy of the latest function with three more rows).
create function private.audit_rules()
 RETURNS TABLE(table_name text, column_name text, rule text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'), ('shows', 'slug', 'excluded'),
    ('shows', 'recycled_at', 'excluded'), ('shows', 'recycled_by', 'excluded'), ('shows', 'recycle_note', 'excluded'),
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
    ('venues', 'time_zone', 'value'), ('venues', 'region', 'value'), ('venues', 'country', 'value'),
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
$function$;

-- Public page structures whose path identifies an event or catalogue item, matched case by case. The first group is
-- what is kept; whatever a pattern allows outside it is free text and is never stored. A path that matches none keeps
-- the site name only, whatever its length.
-- 20261219100000: Audit links keep only the host unless the path is on this allowlist (a copy of the baseline function with one more row):
-- a SoundCloud profile permalink is public and is what the administrator changed.
create function private.audit_safe_paths()
 RETURNS TABLE(host text, path text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  values
    ('open.spotify.com', '^((?:/intl-[a-z]{2})?/(?:artist|album|track|playlist)/[A-Za-z0-9]{22})/?$'),
    ('music.apple.com', '^(/[a-z]{2}/(?:album|artist|song)(?:/(?:[a-z0-9._-]|%[0-9A-F]{2})+)?/(?:id)?[0-9]+)/?$'),
    ('soundcloud.com', '^(/[a-z0-9_-]{3,25})/?$'),
    ('ticketmaster.com', '^(?:/[a-z0-9]+(?:-[a-z0-9]+)+)?(/event/[0-9A-Fa-f]{16})/?$'),
    ('ticketmaster.ca', '^(?:/[a-z0-9]+(?:-[a-z0-9]+)+)?(/event/[0-9A-Fa-f]{16})/?$'),
    ('livenation.com', '^(/event/[A-Za-z0-9]{10,24})(?:/[^/]*)?/?$'),
    ('axs.com', '^(/events/[0-9]+)(?:/[^/]*)?/?$'),
    ('dice.fm', '^(/event/[a-z0-9]+(?:-[a-z0-9]+)*-tickets)/?$'),
    ('eventbrite.com', '^(/e/(?:[a-z0-9-]|%[0-9A-F]{2})+-[0-9]{9,})/?$'),
    ('ticketweb.com', '^(/event/[a-z0-9-]+/[0-9]+)/?$'),
    ('universe.com', '^(/events/[a-z0-9-]+-tickets(?:-[A-Za-z0-9]+)+)/?$'),
    ('ra.co', '^(/events/[0-9]+)/?$'),
    ('seetickets.us', '^(/event/[a-z0-9-]+(?:/[a-z0-9-]+)?/[0-9]+)/?$'),
    ('etix.com', '^(/ticket/p/[0-9]+)(?:/[^/]*)?/?$')
$function$;

create function private.audit_show_date(p_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select private.audit_date(s.date_time) from public.shows s where s.id = p_id),
    (select c.entity_detail from private.audit_changes c
      where c.entity_id = p_id and c.entity_type = 'show' order by c.id desc limit 1))
$function$;

-- 20261222100000: One audited note on a show, in the administrator's transaction (merged into the show's change of this event).
create function private.audit_show_note(p_show_id uuid, p_changes jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'show', s.id, s.title, private.audit_date(s.date_time), 'updated', p_changes
    from public.shows s where s.id = p_show_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$function$;

-- 20261224110000: The row trigger of the timetable: on the first real change of a show's timetable in a transaction it keeps the "before" snapshot in
-- the transaction's audit event, and on every real change it stamps who changed the times and when. A show that no longer exists (the
-- cascade of its own removal) is left to the show's record.
create function private.audit_timetable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_show uuid := case when tg_op = 'DELETE' then old.show_id else new.show_id end;
  v_real boolean := true;
  v_actor uuid;
begin
  if tg_op = 'UPDATE' then
    v_real := (old.kind, old.label, old.entry_id, old.stage, old.starts_at, old.ends_at)
              is distinct from (new.kind, new.label, new.entry_id, new.stage, new.starts_at, new.ends_at);
  end if;
  if v_real and exists (select 1 from public.shows s where s.id = v_show) then
    if not exists (select 1 from private.audit_changes c
                    where c.event_id = private.audit_event() and c.entity_type = 'timetable' and c.entity_id = v_show) then
      insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
      values (private.audit_event(), 'timetable', v_show, 'Times', 'updated',
              jsonb_build_object('from', private.audit_timetable_snapshot(v_show)));
    end if;
    select a.id into v_actor from private.audit_actor() a where a.kind = 'member';
    insert into public.show_schedule_edits as e (show_id, edited_by, edited_at)
    values (v_show, v_actor, now())
    on conflict (show_id) do update set edited_by = excluded.edited_by, edited_at = excluded.edited_at
      where (e.edited_by, e.edited_at) is distinct from (excluded.edited_by, excluded.edited_at);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;
comment on function private.audit_timetable() is
  'MIG-082: row trigger of show_schedule_items. Keeps the first "before" snapshot of a show''s timetable per audit event and stamps show_schedule_edits. SECURITY DEFINER, no API grant.';

-- 20261224110000: At commit: replaces the "before" snapshot with what changed (added, removed, changed) and its counts, or drops the record when
-- nothing changed in the end or the show is gone.
create function private.audit_timetable_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before jsonb;
  v_after jsonb;
  v_added jsonb;
  v_removed jsonb;
  v_changed jsonb;
begin
  select c.changes -> 'from' into v_before from private.audit_changes c where c.id = new.id;
  if not found then return null; end if;
  v_after := case when exists (select 1 from public.shows s where s.id = new.entity_id)
                  then private.audit_timetable_snapshot(new.entity_id) end;

  if v_after is null or v_before = v_after then
    delete from private.audit_changes c where c.id = new.id;
    delete from private.audit_events e where e.id = new.event_id and e.summary is null
      and not exists (select 1 from private.audit_changes c where c.event_id = e.id);
    return null;
  end if;

  select coalesce(jsonb_agg(a.e order by a.n), '[]'::jsonb) into v_added
    from jsonb_array_elements(v_after) with ordinality a(e, n)
   where not exists (select 1 from jsonb_array_elements(v_before) b where b ->> 'id' = a.e ->> 'id');
  select coalesce(jsonb_agg(b.e order by b.n), '[]'::jsonb) into v_removed
    from jsonb_array_elements(v_before) with ordinality b(e, n)
   where not exists (select 1 from jsonb_array_elements(v_after) a where a ->> 'id' = b.e ->> 'id');
  select coalesce(jsonb_agg(jsonb_build_object('from', b.e - 'id', 'to', a.e - 'id') order by a.n), '[]'::jsonb) into v_changed
    from jsonb_array_elements(v_after) with ordinality a(e, n)
    join jsonb_array_elements(v_before) b(e) on b.e ->> 'id' = a.e ->> 'id'
   where b.e <> a.e;
  v_added := (select coalesce(jsonb_agg(e - 'id'), '[]'::jsonb) from jsonb_array_elements(v_added) e);
  v_removed := (select coalesce(jsonb_agg(e - 'id'), '[]'::jsonb) from jsonb_array_elements(v_removed) e);

  update private.audit_changes c set
    changes = jsonb_build_object(
      'counts', jsonb_build_object('added', jsonb_array_length(v_added), 'changed', jsonb_array_length(v_changed), 'removed', jsonb_array_length(v_removed)),
      'added', v_added, 'removed', v_removed, 'changed', v_changed),
    entity_label = private.audit_name('show', c.entity_id),
    entity_detail = private.audit_show_date(c.entity_id)
  where c.id = new.id;
  return null;
end;
$function$;
comment on function private.audit_timetable_close() is
  'MIG-082: commit-time trigger on audit_changes. Turns the snapshot into added, removed and changed entries with counts, or drops the record when nothing changed or the show is gone. SECURITY DEFINER, no API grant.';

-- 20261224110000: A show's whole timetable in time order, for the audit record: only what the page shows (type, name, stage, start, end). Times are
-- written in UTC so the record does not depend on a session time zone.
create function private.audit_timetable_snapshot(p_show_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'id', i.id, 'kind', i.kind, 'label', i.label, 'stage', i.stage,
           'starts_at', to_char(i.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'ends_at', to_char(i.ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
         order by i.starts_at, (i.kind <> 'doors'), i.stage nulls first, i.label, i.id), '[]'::jsonb)
    from public.show_schedule_items i
   where i.show_id = p_show_id
$function$;

-- One audited note on a venue, in the administrator's transaction (merged into the venue's change of this event).
create function private.audit_venue_note(p_venue_id uuid, p_changes jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'venue', v.id, v.name, v.city, 'updated', p_changes
    from public.venues v where v.id = p_venue_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$function$;

-- Take the same lock before each input statement. The increment and the write commit or roll back together.
-- Statement triggers also cover cascade DML, multi-row imports and owner-side corrections.
create function private.bump_badge_input_epoch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update private.badge_input_epoch set epoch = epoch + 1 where singleton;
  return null;
end;
$function$;

-- 20261217140000: Cancels a live presale (contract 4.2): a pending reminder is cancelled; an announcement that has a message is queued to be
-- retracted, one never posted is cancelled, an uncertain post stays as it is, and a claimed one is queued again when its claim
-- finishes. A reminder already claimed or closed is not changed.
create function private.cancel_presale(p_presale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Reminder first, then announcement: every path locks in this order.
  perform 1 from public.presale_deliveries d where d.presale_id = p_presale_id order by d.kind desc for update;
  update public.presales set cancelled_at = now() where id = p_presale_id and cancelled_at is null;
  update public.presale_deliveries
    set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null
    where presale_id = p_presale_id and kind = 'announcement' and message_id is not null and status <> 'claiming';
  update public.presale_deliveries
    set status = 'cancelled', next_attempt_at = null
    where presale_id = p_presale_id and kind = 'announcement' and message_id is null and status in ('pending', 'failed');
  update public.presale_deliveries
    set requeue = true
    where presale_id = p_presale_id and kind = 'announcement' and status = 'claiming';
  update public.presale_deliveries
    set status = 'cancelled', next_attempt_at = null, last_error = 'cancelled in Show Tracker'
    where presale_id = p_presale_id and kind = 'reminder' and status = 'pending';
end;
$function$;

-- When an entry is removed but the same artist is still billed on the show (a second set, or the artist added again in
-- the same save), the selection moves to that entry. A different artist never inherits it.
create function private.carry_attendance_to_duplicate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- The whole show is being deleted: nothing to carry.
  if not exists (select 1 from public.shows s where s.id = old.show_id) then
    return old;
  end if;
  insert into public.show_attendance_entries (user_id, show_id, entry_id)
  select a.user_id, a.show_id, other.id
    from public.show_attendance_entries a
   cross join lateral (
     select l.id from public.show_lineup l
      where l.show_id = old.show_id and l.id <> old.id
        and private.lineup_artist_key(l.artist_id, l.billed_name) collate "C"
          = private.lineup_artist_key(old.artist_id, old.billed_name) collate "C"
      order by l.slot limit 1
   ) other
   where a.show_id = old.show_id and a.entry_id = old.id
  on conflict do nothing;
  return old;
end;
$function$;

-- Returns 0 when a request may be sent now (the claim is recorded), otherwise the seconds to wait. Not granted to anyone:
-- reached only through the two checked doors below.
create function private.claim_apple_music_slot(p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_window constant interval := interval '60 seconds';
  c_total constant integer := 15;
  c_shared constant integer := 12;     -- bulk artist matching and the background worker together
  c_background constant integer := 8;  -- the background worker alone
  v_now timestamptz := clock_timestamp();
  v_total integer;
  v_shared integer;
  v_background integer;
  v_wait numeric := 0;
  v_at timestamptz;
  v_penalty timestamptz;
begin
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'background', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;

  perform pg_advisory_xact_lock(hashtext('show_tracker.apple_music_requests'));
  delete from private.apple_music_requests r where r.claimed_at < v_now - interval '10 minutes';

  if p_kind = 'penalty' then
    select max(r.claimed_at) into v_penalty from private.apple_music_requests r
     where r.kind = 'penalty' and r.claimed_at > v_now - c_window;
    if v_penalty is null then
      insert into private.apple_music_requests (kind, claimed_at)
        select 'penalty', v_now from generate_series(1, c_total);
      return 60;
    end if;
    return greatest(1, ceil(extract(epoch from (v_penalty + c_window - v_now)))::integer);
  end if;

  select count(*)::integer,
         (count(*) filter (where r.kind in ('bulk', 'background')))::integer,
         (count(*) filter (where r.kind = 'background'))::integer
    into v_total, v_shared, v_background
    from private.apple_music_requests r where r.claimed_at > v_now - c_window;

  if v_total >= c_total then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.claimed_at > v_now - c_window order by r.claimed_at offset (v_total - c_total) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;
  if p_kind in ('bulk', 'background') and v_shared >= c_shared then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.kind in ('bulk', 'background') and r.claimed_at > v_now - c_window
     order by r.claimed_at offset (v_shared - c_shared) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;
  if p_kind = 'background' and v_background >= c_background then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.kind = 'background' and r.claimed_at > v_now - c_window
     order by r.claimed_at offset (v_background - c_background) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;

  if v_wait > 0 then
    return greatest(1, ceil(v_wait)::integer);
  end if;
  insert into private.apple_music_requests (kind, claimed_at) values (p_kind, v_now);
  return 0;
end;
$function$;

-- The first candidate that is free or already this entity's; otherwise the first candidate numbered from 2. The
-- history's primary key decides concurrent claims: a losing insert sees the winner and moves on.
create function private.claim_entity_slug(p_type text, p_entity uuid, p_candidates text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_slug text;
  v_owner uuid;
  v_n integer;
begin
  foreach v_slug in array p_candidates loop
    insert into public.entity_slugs (entity_type, slug, entity_id) values (p_type, v_slug, p_entity)
      on conflict (entity_type, slug) do nothing;
    select s.entity_id into v_owner from public.entity_slugs s where s.entity_type = p_type and s.slug = v_slug;
    if v_owner = p_entity then return v_slug; end if;
  end loop;
  for v_n in 2..100000 loop
    v_slug := p_candidates[1] || '-' || v_n;
    insert into public.entity_slugs (entity_type, slug, entity_id) values (p_type, v_slug, p_entity)
      on conflict (entity_type, slug) do nothing;
    select s.entity_id into v_owner from public.entity_slugs s where s.entity_type = p_type and s.slug = v_slug;
    if v_owner = p_entity then return v_slug; end if;
  end loop;
  raise exception using errcode = '23505', message = 'No readable address is free for this name.';
end;
$function$;

-- 20261216180000: E-mail confirmation never signs anyone in (AUTH-D02), so no application call follows it. This runs inside Auth's own
-- transaction and must never make it fail: a busy lock or any error leaves the claim to the next sign-in.
-- 20261216230000: Runs inside Auth's own transaction and must never make it fail or hold it up: a busy lock or any error leaves the claim to
-- the next sign-in.
create function private.claim_history_on_verified_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_lock_timeout text;
begin
  if new.email is null or new.email_confirmed_at is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.email_confirmed_at is not null and lower(old.email) is not distinct from lower(new.email) then
      return new;
    end if;
  end if;
  begin
    -- Only if free: waiting here, while holding the account row, could deadlock with Remove member.
    if pg_try_advisory_xact_lock(hashtextextended('legacy_claim:' || new.id::text, 0)) then
      v_lock_timeout := current_setting('lock_timeout');
      perform set_config('lock_timeout', '2s', true);
      perform set_config('show_tracker.history_actor', 'system', true);
      perform private.apply_legacy_claims(new.id);
      perform set_config('show_tracker.history_actor', '', true);
      -- An error instead rolls this block back, both settings with it.
      perform set_config('lock_timeout', v_lock_timeout, true);
    end if;
  exception when others then
    raise warning 'Historical association deferred to the next sign-in (%).', sqlstate;
  end;
  return new;
end;
$function$;

create function private.claim_show_import(p_id uuid, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_op private.show_imports;
  v_done private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found. Start the import again.';
  end if;
  if v_op.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'result', v_op.result);
  end if;
  if (p_digest is null and v_op.approved_plan is null)
     or (p_digest is not null and (v_op.approved_plan is not null or v_op.batch_digest <> p_digest)) then
    raise exception using errcode = 'PT409', message = 'The import changed after it started. Start the import again.';
  end if;
  select * into v_done from private.show_imports i where i.batch_digest = v_op.batch_digest and i.status = 'completed'
    and (v_op.approved_plan is null or i.created_by = auth.uid());
  if found then
    return jsonb_build_object('status', 'completed', 'result', v_done.result);
  end if;
  return jsonb_build_object('status', 'pending', 'posters', v_op.posters, 'plan', v_op.approved_plan);
end;
$function$;

-- 20261219130000: No stale count: removes the row when the RSVP stops being Going or no longer belongs to the same show and member.
create function private.clear_rsvp_guests()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from public.rsvp_guests g where g.show_id = old.show_id and g.user_id = old.user_id;
  return new;
end;
$function$;

create function private.complete_show_import(p_id uuid, p_result jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  update private.show_imports i set status = 'completed', completed_at = now(), result = p_result, approved_plan = null
   where i.id = p_id and i.created_by = auth.uid() and i.status = 'pending';
  if not found then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if (p_result -> 'counts' ->> 'shows')::integer = 0
     and coalesce((p_result -> 'counts' ->> 'updated')::integer, 0) = 0 then return; end if;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'show_import', p_id, 'Bulk import', 'created',
          jsonb_build_object(
            'shows', jsonb_build_object('to', (p_result -> 'counts' ->> 'shows')::integer),
            'venues', jsonb_build_object('to', (p_result -> 'counts' ->> 'venues')::integer),
            'artists', jsonb_build_object('to', (p_result -> 'counts' ->> 'artists')::integer),
            'groups', jsonb_build_object('to', (p_result -> 'counts' ->> 'groups')::integer),
            'posters', jsonb_build_object('to', (p_result -> 'counts' ->> 'posters')::integer))
          || case when p_result -> 'counts' ? 'updated'
             then jsonb_build_object('updated', jsonb_build_object('to', (p_result -> 'counts' ->> 'updated')::integer))
             else '{}'::jsonb end);
end;
$function$;

-- 20261222100000: Consolidation moves a retired account's selections, entries and guest counts by inserting them for the kept account. A show in
-- the bin does not block that (the rows come with it and stay hidden). Below is the 20261221100000 definition of the function,
-- unchanged except for the two set_config lines that open and close the exception the insert guard honours. Its grants (none)
-- and comment are kept by CREATE OR REPLACE.
-- 20261223100000: Below is the 20261222100000 definition of the function (V2.1 Task 7, the latest, which carries every earlier V2.1 change: guests,
-- the checklist and companion rows, the calendar link, notification data, review answers and the recycled-show exception), unchanged
-- except for the one statement marked "Pronouns (V2.1 Task 8)". Its grants (none) and comment are kept by CREATE OR REPLACE.
create function private.consolidate_accounts(p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text, p_adopt_photo boolean DEFAULT false, p_adopt_bio boolean DEFAULT false)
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

-- 20261216200000: Everything either account owns, hashed: a plan approved against one state is refused against any other.
create function private.consolidation_fingerprint(p_user uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return encode(sha256(convert_to(concat_ws('|',
    (select to_jsonb(p)::text from public.profiles p where p.id = p_user),
    (select to_jsonb(m)::text from public.member_preferences m where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.rsvps x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_status x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_private x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_attendance_selections x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id, x.entry_id) from public.show_attendance_entries x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.show_costs x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.merch_items x where x.user_id = p_user),
    (select string_agg(to_jsonb(i)::text, ',' order by i.id) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.user_artists x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.badge_key, x.scope_year) from public.user_badges x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.legacy_identities x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.username) from public.member_usernames x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.member_goals x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.artist_id) from public.artist_bucket_list x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.artist_bucket_history x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.guide_key) from public.explore_progress x where x.user_id = p_user),
    (select to_jsonb(x)::text from public.explore_home_dismissal x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.companion_arrivals x where x.user_id = p_user),
    (select concat(lower(u.email), u.email_confirmed_at, u.banned_until) from auth.users u where u.id = p_user),
    (select 'administrator' from public.app_admins a where a.user_id = p_user)
  ), 'UTF8')), 'hex');
end;
$function$;

create function private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  a         public.profiles;
  b         public.profiles;
  v_blocked text;
  v_done    private.account_consolidations;
begin
  if p_canonical is null or p_secondary is null or p_canonical = p_secondary then
    return jsonb_build_object('status', 'same_account');
  end if;
  select * into v_done from private.account_consolidations c
   where c.canonical_user_id = p_canonical and c.secondary_sha256 = encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex');
  if found then
    return jsonb_build_object('status', 'already_consolidated', 'consolidation_id', v_done.id, 'counts', v_done.counts);
  end if;
  select * into a from public.profiles p where p.id = p_canonical;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'canonical'); end if;
  select * into b from public.profiles p where p.id = p_secondary;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'secondary'); end if;

  v_blocked := case
    when exists (select 1 from public.app_admins x where x.user_id = p_secondary) then 'secondary_is_administrator'
    when exists (select 1 from auth.users u where u.id in (p_canonical, p_secondary) and (u.email_confirmed_at is null or u.is_anonymous)) then 'email_not_verified'
    when exists (select 1 from auth.users u where u.id = p_canonical and u.banned_until > now()) then 'canonical_is_frozen'
    when not exists (select 1 from auth.users u where u.id = p_secondary and u.banned_until > now()) then 'secondary_not_frozen'
    -- A frozen account cannot sign in or refresh, but a token issued before stays valid until it expires (at most one hour).
    when exists (select 1 from auth.sessions s where s.user_id = p_secondary
                  and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC') > now() - interval '1 hour') then 'recent_session'
    when (p_adopt_photo and (a.avatar_url is not null or b.avatar_url is null)) or (p_adopt_bio and (a.bio is not null or b.bio is null)) then 'nothing_to_adopt'
  end;

  return jsonb_build_object(
    'status', 'ok',
    'blocked', v_blocked,
    'confirm_with', format('keep %s retire %s', lower(coalesce(a.username, btrim(a.display_name))), lower(coalesce(b.username, btrim(b.display_name)))),
    'choices', jsonb_build_object('adopt_photo', p_adopt_photo, 'adopt_bio', p_adopt_bio),
    'offer', jsonb_build_object('photo', a.avatar_url is null and b.avatar_url is not null, 'bio', a.bio is null and b.bio is not null),
    'rsvps', jsonb_build_object(
      'secondary', (select count(*) from public.rsvps x where x.user_id = p_secondary),
      'both_answered', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary),
      'secondary_wins', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
                          where x.user_id = p_secondary and coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'))),
    'tickets', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_status x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'ticket_details', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_private x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_private x join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'attendance_choices', jsonb_build_object(
      'secondary', (select count(*) from public.show_attendance_selections x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_attendance_selections x join public.show_attendance_selections y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'expenses', jsonb_build_object(
      'secondary', (select count(*) from public.show_costs x where x.user_id = p_secondary),
      'possible_duplicates', (select count(*) from public.show_costs x where x.user_id = p_secondary and exists (
          select 1 from public.show_costs y where y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
             and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')))),
    'merchandise', jsonb_build_object(
      'secondary', (select count(*) from public.merch_items x where x.user_id = p_secondary),
      'images', (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_secondary)),
    'artists', jsonb_build_object(
      'secondary', (select count(*) from public.user_artists x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_artists x join public.user_artists y on y.artist_id = x.artist_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'achievements', jsonb_build_object(
      'secondary', (select count(*) from public.user_badges x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
                 and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0) where x.user_id = p_secondary)),
    -- WS-Q (MIG-099): the member-owned tables added in V2.2, counts only. Nothing here is dropped without being named: a goal that is
    -- not kept (the same goal with another target, or beyond the 12-goal limit) stays in the consolidation archive.
    'goals', jsonb_build_object(
      'secondary', (select count(*) from public.member_goals x where x.user_id = p_secondary),
      'identical', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target),
      'same_period_other_target', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target),
      'beyond_limit', greatest(
        (select count(*) from public.member_goals x where x.user_id = p_secondary and not exists (
            select 1 from public.member_goals y where y.user_id = p_canonical and y.kind = x.kind
               and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
               and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end))
        - greatest(12 - (select count(*) from public.member_goals y where y.user_id = p_canonical), 0), 0),
      -- One goal per kind, artist and period is the rule (member_goals_one_each). Said in words, so the preview explains the outcome.
      'explanation', concat_ws(' ',
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target) > 0
          then 'A goal of the retired account has the same kind, artist and period as a goal of the kept account with another target. A member keeps one such goal, so the kept account''s target stands and the other goal is saved, with its target, in the archive.' end,
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target) > 0
          then 'Identical goals are kept once.' end)),
    'bucket_list', jsonb_build_object(
      'secondary', (select count(*) from public.artist_bucket_list x where x.user_id = p_secondary),
      'both', (select count(*) from public.artist_bucket_list x join public.artist_bucket_list y on y.user_id = p_canonical and y.artist_id = x.artist_id where x.user_id = p_secondary),
      'earlier', (select count(*) from public.artist_bucket_history x where x.user_id = p_secondary)),
    'explore_progress', jsonb_build_object(
      'secondary', (select count(*) from public.explore_progress x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key where x.user_id = p_secondary),
      'secondary_ahead', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
                           where x.user_id = p_secondary and x.revision > y.revision)),
    'explore_dismissal', jsonb_build_object(
      'secondary', (select count(*) from public.explore_home_dismissal x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_home_dismissal x join public.explore_home_dismissal y on y.user_id = p_canonical where x.user_id = p_secondary)),
    'arrivals', jsonb_build_object(
      'secondary', (select count(*) from public.companion_arrivals x where x.user_id = p_secondary),
      'both', (select count(*) from public.companion_arrivals x join public.companion_arrivals y on y.user_id = p_canonical and y.show_id = x.show_id where x.user_id = p_secondary)),
    'historical_identities', (select count(*) from public.legacy_identities x where x.user_id = p_secondary),
    'usernames_retired', (select count(*) from public.member_usernames x where x.user_id = p_secondary),
    -- What a later Remove member of the duplicate would anonymise, and approvals that only its address could claim.
    'secondary_invitations_used', (select count(*) from public.invitations i where i.used_by = p_secondary),
    'secondary_audit_events', (select count(*) from private.audit_events e where e.actor_id = p_secondary),
    'secondary_pending_approvals', (select count(*) from public.invitations i
        join public.invitation_legacy_identities l on l.invitation_id = i.id
        join public.legacy_identities li on li.id = l.legacy_identity_id and li.user_id is null
        join auth.users u on lower(u.email) = i.email and u.id = p_secondary
       where i.revoked_at is null),
    'state', private.consolidation_fingerprint(p_canonical) || private.consolidation_fingerprint(p_secondary));
end;
$function$;

-- 20261217140000: The one place a kind is resolved to a server and channel. No row: no server, or no channel, so nothing is claimed.
create function private.discord_destination(p_kind text)
 RETURNS TABLE(guild_id text, channel_id text, role_id text, announce_from date)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select s.guild_id, coalesce(d.channel_id, f.channel_id), d.role_id, d.announce_from
    from private.discord_server s
    left join private.discord_destinations d on d.kind = p_kind
    left join private.discord_destinations f on f.kind = 'shows' and p_kind = 'presales'
    where coalesce(d.channel_id, f.channel_id) is not null;
$function$;

-- 20261217140000: Text that goes into a Discord message: no mention or channel syntax, one line (contract 7). Null stays null.
create function private.discord_text(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select btrim(regexp_replace(translate(p_text, '<>@', '   '), '\s+', ' ', 'g'));
$function$;

-- Candidates in order of preference. A name with no Latin letters or digits falls back to the type and a short id; a
-- result shaped like a UUID is prefixed, so a slug can never be mistaken for an identifier.
create function private.entity_slug_candidates(p_type text, p_row jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_name text;
  v_extra text := '';
  v_base text;
begin
  if p_type = 'artist' then
    v_name := private.slug_text(p_row ->> 'artist_name', 60);
    v_extra := private.slug_text(p_row ->> 'disambiguation', 30);
  elsif p_type = 'venue' then
    v_name := private.slug_text(p_row ->> 'name', 60);
    v_extra := private.slug_text(p_row ->> 'city', 30);
  elsif p_type = 'show' then
    v_name := private.slug_text(p_row ->> 'title', 60);
  else
    v_name := private.slug_text(p_row ->> 'name', 60);
  end if;
  if v_name = '' then
    v_name := p_type || '-' || left(p_row ->> 'id', 8);
  elsif v_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' then
    v_name := p_type || '-' || v_name;
  end if;
  if p_type = 'show' then
    v_base := v_name || '-' || to_char((p_row ->> 'date_time')::timestamptz at time zone 'America/New_York', 'YYYY-MM-DD');
    return array[v_base];
  end if;
  if v_extra <> '' and v_extra <> v_name then
    return array[v_name, v_name || '-' || v_extra];
  end if;
  return array[v_name];
end;
$function$;

-- 20261231180000: No new progress while Explore is off, whoever writes it. Deleting is never blocked (a removed member's rows still go).
create function private.explore_progress_enabled()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is not null
     and not coalesce((select f.enabled from private.feature_settings f where f.feature = 'explore'), false) then
    raise exception using errcode = '42501', message = 'Explore Show Tracker is not available.';
  end if;
  return new;
end;
$function$;

-- 20261231140000: A revision only moves forward; an older or equal one changes nothing. A newer revision restamps the time.
create function private.explore_progress_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' then
    if new.revision <= old.revision then
      new.revision := old.revision;
      new.explored_at := old.explored_at;
    else
      new.explored_at := now();
    end if;
    new.user_id := old.user_id;
    new.guide_key := old.guide_key;
  end if;
  return new;
end;
$function$;

-- 20261217140000: Whatever closes a reminder, a posted announcement is queued again so that its next claim is an edit with subscriptions
-- closed (contract 4.7). One that is claimed right now is queued once more when the claim finishes. A cancelled presale is
-- left to cancel_presale, which has already queued the retraction.
create function private.finalize_presale_announcement()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  update public.presale_deliveries a
    set requeue = true
    where a.presale_id = new.presale_id and a.kind = 'announcement' and a.status = 'claiming'
      and exists (select 1 from public.presales p where p.id = a.presale_id and p.cancelled_at is null);
  update public.presale_deliveries a
    set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null
    where a.presale_id = new.presale_id and a.kind = 'announcement' and a.message_id is not null
      and a.status in ('pending', 'sent', 'failed', 'uncertain');
  return null;
end;
$function$;

create function private.get_registration_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;

  return (
    select jsonb_build_object(
      'mode', p.mode,
      'revision', p.revision,
      'updated_at', p.updated_at,
      'changed_by_name', a.changed_by_name
    )
    from private.registration_policy p
    left join private.registration_policy_audit a using (revision)
    where p.singleton
  );
end;
$function$;

create function private.guard_artist_spotify_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Only the API roles are policed. The service role and function owners (definer paths) are trusted server code.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.spotify_id is null and new.spotify_url is null then
      return new;
    end if;
  elsif new.spotify_id is not distinct from old.spotify_id and new.spotify_url is not distinct from old.spotify_url then
    return new;
  end if;
  if (select private.is_admin()) then
    return new;
  end if;
  -- A member may link or replace on an existing artist, with a complete and consistent identity (never clear one).
  if tg_op = 'UPDATE'
     and (select private.is_member())
     and new.spotify_id is not null
     and new.spotify_url is not distinct from 'https://open.spotify.com/artist/' || new.spotify_id then
    return new;
  end if;
  raise exception using errcode = '42501',
    message = 'Only administrators can link or change an artist''s Spotify profile.';
end;
$function$;

create function private.guard_auth_user_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_hold text;
begin
  if current_setting('show_tracker.member_removal', true) is not distinct from old.id::text then
    return old;
  end if;
  v_hold := private.account_lifecycle_hold(old.id);
  if v_hold = 'administrator' then
    raise exception using errcode = '23503', hint = 'administrator',
      message = 'This account is an administrator. Remove it with Remove member in Settings, Registration & Members, or revoke administrator access first.';
  elsif v_hold = 'member' then
    raise exception using errcode = '23503', hint = 'member',
      message = 'This account belongs to a member. Remove it with Remove member in Settings, Registration & Members; deleting it here would bypass the history, invitation, audit, profile photo and username protections.';
  end if;
  return old;
end;
$function$;

-- Supabase Auth writes provider-derived identity data both when linking and
-- when signing in through an existing OAuth identity.
create function private.guard_oauth_identity_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.has_registration_email(new.identity_data ->> 'email')
      or new.identity_data -> 'email_verified' is distinct from 'true'::jsonb then
    raise exception using errcode = '23514', message = 'A valid, verified email is required for provider sign-in.';
  end if;
  return new;
end;
$function$;

-- Layer 2a: recheck inside the Auth insert transaction under a shared policy
-- row lock, so policy saves and account creation have a definite order, and
-- lock the exact eligible invitation so a concurrent revocation or
-- replacement can never turn a stale token into a claim. Fires before
-- strip_invite_token_on_insert (triggers run in name order).
create function private.guard_registration_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mode text;
  v_error text;
  v_email text := lower(btrim(new.email));
  v_provider text := new.raw_app_meta_data ->> 'provider';
  v_token text := new.raw_user_meta_data ->> 'invite_token';
begin
  select mode into v_mode from private.registration_policy where singleton for share;
  v_error := private.registration_rejection(
    v_mode,
    v_email,
    v_provider,
    new.is_anonymous,
    new.raw_user_meta_data -> 'email_verified' = 'true'::jsonb,
    v_token
  );
  if v_error is not null then
    raise exception using errcode = '23514', message = v_error;
  end if;
  if v_mode = 'invite_only' then
    perform 1 from public.invitations i
    where i.email = v_email
      and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
      and (v_provider <> 'email' or i.token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
    for update;
    if not found then
      raise exception using errcode = '23514', message = 'Registration requires a valid invitation.';
    end if;
  end if;
  return new;
end;
$function$;

-- 20261222100000: A group is never deleted while a show in the bin belongs to it: deleting it would set the show's group to none, and restoring
-- the show would not put it back. (Live shows keep the earlier behaviour: they stay and leave the group.) The administrator
-- restores or deletes those shows first.
create function private.guard_series_with_recycled_shows()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if exists (select 1 from public.shows s where s.series_id = old.id and s.recycled_at is not null) then
    raise exception using errcode = '23503', message = 'A show in the recycling bin still belongs to this group.';
  end if;
  return old;
end;
$function$;

-- 20261217140100: The legal status moves of a job, for every writer (contract 5.3): nothing leaves sent or cancelled or a confirmed failure;
-- an uncertain job leaves only to sent or failed (the owner settling it in SQL).
create function private.guard_show_announcement_job()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at := now();
  if new.status is distinct from old.status and not (
       (old.status = 'pending' and new.status in ('claiming', 'cancelled'))
    or (old.status = 'claiming' and new.status in ('sent', 'failed', 'pending', 'uncertain', 'cancelled'))
    or (old.status = 'uncertain' and new.status in ('sent', 'failed'))) then
    raise exception 'Illegal announcement job status change: % to %', old.status, new.status using errcode = '55000';
  end if;
  return new;
end;
$function$;

-- 20261222100000: A show is not deleted directly by an API role. (The service role and the SECURITY DEFINER purge below are trusted server code.)
create function private.guard_show_removal()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception using errcode = '42501', message = 'Shows are removed through the recycling bin.';
  end if;
  return old;
end;
$function$;

-- Layer 2c: consume the invitation (invite-only mode) and create the profile.
-- A user created without passing the policy gets no profile, so
-- private.is_member() is false and RLS denies all application data.
create function private.handle_new_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mode text;
  v_name text;
begin
  select mode into v_mode from private.registration_policy where singleton for share;
  if v_mode = 'invite_only' then
    update public.invitations
      set used_at = statement_timestamp(), used_by = new.id
      where email = lower(btrim(new.email))
        and used_at is null and revoked_at is null and expires_at > statement_timestamp();
    if not found then
      raise exception using errcode = '23514', message = 'Registration requires a valid invitation.';
    end if;
  elsif v_mode is distinct from 'open' then
    raise exception using errcode = '23514', message = 'Registration is unavailable.';
  end if;

  v_name := left(btrim(coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    'New member'
  )), 50);
  insert into public.profiles (id, display_name) values (new.id, v_name);
  return new;
end;
$function$;

create function private.has_primary_session()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end
    ) as entry(value)
    where coalesce(
      case jsonb_typeof(entry.value)
        when 'object' then entry.value ->> 'method'
        when 'string' then entry.value #>> '{}'
      end, '') in ('password', 'oauth')
  );
$function$;

create function private.has_registration_email(p_email text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(length(p_email) <= 254 and p_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$', false);
$function$;

-- 20261216180000: What associating these identities with this account would do. Counts only: no amount, note or ticket detail.
create function private.history_association_plan(p_user uuid, p_identity_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_display   text;
  v_username  text;
  v_confirmed timestamptz;
  v_ids       uuid[];
  v_names     text[];
  v_items     jsonb;
  v_blocked   text;
begin
  select p.display_name, p.username, u.email_confirmed_at into v_display, v_username, v_confirmed
    from public.profiles p join auth.users u on u.id = p.id
   where p.id = p_user;
  if not found then
    return jsonb_build_object('status', 'not_a_member');
  end if;
  if v_confirmed is null then
    return jsonb_build_object('status', 'email_not_verified');
  end if;

  select array_agg(distinct x order by x) into v_ids from unnest(p_identity_ids) x where x is not null;
  if coalesce(cardinality(v_ids), 0) not between 1 and 10
     or (select count(*) from public.legacy_identities li where li.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception using errcode = '22023', message = 'Choose between one and ten historical identities.', hint = 'identities';
  end if;

  select jsonb_agg(jsonb_build_object('id', li.id, 'name', li.legacy_name, 'state',
           case when li.user_id is null then 'unclaimed' when li.user_id = p_user then 'this_member' else 'another_account' end)
           order by li.legacy_name collate "C"),
         array_agg(li.legacy_name order by li.legacy_name collate "C") filter (where li.user_id is null)
    into v_items, v_names
    from public.legacy_identities li where li.id = any (v_ids);

  v_blocked := case
    when p_user = (select auth.uid()) then 'self'
    when exists (select 1 from public.legacy_identities li where li.id = any (v_ids) and li.user_id <> p_user) then 'claimed_by_another'
    when coalesce(cardinality(v_names), 0) = 0 then 'already_associated'
  end;
  -- The attach step covers every name the account owns, so the counts do too.
  select coalesce(v_names, '{}') || coalesce(array_agg(li.legacy_name), '{}') into v_names
    from public.legacy_identities li where li.user_id = p_user;

  return jsonb_build_object(
    'status', 'ok',
    'blocked', v_blocked,
    'confirm_with', lower(coalesce(v_username, btrim(v_display))),
    'has_username', v_username is not null,
    'identities', v_items,
    'attach', jsonb_build_object(
      'rsvps', (select count(distinct x.show_id) from public.rsvps x where x.user_id is null and x.name = any (v_names)
                  and not exists (select 1 from public.rsvps y where y.show_id = x.show_id and y.user_id = p_user)),
      'show_costs', (select count(*) from public.show_costs where user_id is null and legacy_user_name = any (v_names)),
      'merch_items', (select count(*) from public.merch_items where user_id is null and legacy_user_name = any (v_names)),
      'user_badges', (select count(*) from (select distinct x.badge_key, coalesce(x.scope_year, 0) from public.user_badges x
                        where x.user_id is null and x.legacy_user_name = any (v_names)
                          and not exists (select 1 from public.user_badges y where y.user_id = p_user and y.badge_key = x.badge_key
                                            and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0))) b),
      'user_artists', (select count(distinct x.artist_id) from public.user_artists x where x.user_id is null and x.legacy_user_name = any (v_names)
                         and not exists (select 1 from public.user_artists y where y.artist_id = x.artist_id and y.user_id = p_user))),
    -- Shows where the member has already answered: their answer stays, the historical one is left unattached.
    'own_answers_kept', (select count(distinct x.show_id) from public.rsvps x where x.user_id is null and x.name = any (v_names)
                           and exists (select 1 from public.rsvps y where y.show_id = x.show_id and y.user_id = p_user)));
end;
$function$;

create function private.history_identity_state(p_user uuid, p_identity uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_state jsonb;
begin
  select jsonb_build_object(
      'id', li.id, 'name', li.legacy_name, 'claimed_at', li.claimed_at,
      'authority', case when li.claimed_via_invitation_id is null then 'administrator' else 'invitation' end,
      'reconciled', exists (select 1 from private.legacy_reconciliations r where r.user_id = p_user and r.legacy_identity_id = li.id),
      'records', jsonb_build_object(
        'rsvps', (select count(*) from public.rsvps where user_id = p_user and name = li.legacy_name),
        'show_costs', (select count(*) from public.show_costs where user_id = p_user and legacy_user_name = li.legacy_name),
        'merch_items', (select count(*) from public.merch_items where user_id = p_user and legacy_user_name = li.legacy_name),
        'user_badges', (select count(*) from public.user_badges where user_id = p_user and legacy_user_name = li.legacy_name),
        'user_artists', (select count(*) from public.user_artists where user_id = p_user and legacy_user_name = li.legacy_name)),
      'blocker', private.history_release_blocker(p_user, li.id))
    into v_state
    from public.legacy_identities li where li.id = p_identity and li.user_id = p_user;
  if v_state is null then return null; end if;
  return v_state || jsonb_build_object('digest', encode(sha256(convert_to(v_state::text, 'UTF8')), 'hex'));
end;
$function$;

-- 20261216180000: Why an identity cannot be released from the account holding it, or null. A release is offered only while the records are as
-- they were attached and nothing has been derived from them.
create function private.history_release_blocker(p_user uuid, p_identity uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_name text;
  v_at   timestamptz;
begin
  select li.legacy_name, li.claimed_at into v_name, v_at
    from public.legacy_identities li where li.id = p_identity and li.user_id = p_user;
  if not found then return 'not_associated'; end if;
  if exists (select 1 from private.legacy_reconciliations r where r.user_id = p_user and r.legacy_identity_id = p_identity) then
    return 'reconciled';
  end if;
  if exists (select 1 from public.user_badges b where b.user_id = p_user and b.legacy_user_name is null and b.unlocked_at >= v_at) then
    return 'awards';
  end if;
  if exists (select 1 from public.rsvps r where r.user_id = p_user and r.name = v_name and r.updated_at > v_at)
     or exists (select 1 from public.show_costs c where c.user_id = p_user and c.legacy_user_name = v_name and c.updated_at > v_at)
     or exists (select 1 from public.merch_items m where m.user_id = p_user and m.legacy_user_name = v_name and m.updated_at > v_at) then
    return 'changed';
  end if;
  if exists (select 1 from public.rsvps r where r.user_id = p_user and r.name = v_name and (
       exists (select 1 from public.show_ticket_status s where s.user_id = p_user and s.show_id = r.show_id)
       or exists (select 1 from public.show_ticket_private t where t.user_id = p_user and t.show_id = r.show_id)
       or exists (select 1 from public.show_attendance_selections a where a.user_id = p_user and a.show_id = r.show_id))) then
    return 'member_details';
  end if;
  return null;
end;
$function$;

create function private.holds_invitation_proof(p_user uuid, p_invitation uuid, p_email text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (select 1
                   from private.invitation_proofs p
                   join public.invitations i on i.id = p.invitation_id and i.token_hash = p.token_hash
                  where p.user_id = p_user and p.invitation_id = p_invitation)
      or exists (select 1
                   from auth.users u
                   join auth.identities d on d.user_id = u.id
                  where u.id = p_user
                    -- With a password, whoever chose the password can sign in, not only the provider's account holder.
                    and coalesce(u.encrypted_password, '') = ''
                    and d.provider in ('google', 'discord')
                    and lower(d.identity_data ->> 'email') = p_email
                    and d.identity_data -> 'email_verified' = 'true'::jsonb);
$function$;

-- Callers compare shows on the same Eastern calendar date only. Names use private.artist_name_key (MIG-034).
create function private.import_duplicate_kind(a_title text, a_time text, a_venue_id uuid, a_venue text, a_city text, a_artists text[], b_title text, b_time text, b_venue_id uuid, b_venue text, b_city text, b_artists text[])
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v_same_venue boolean := (a_venue_id is not null and a_venue_id = b_venue_id)
    or (private.import_name_key(coalesce(a_venue, '')) <> ''
        and private.import_name_key(coalesce(a_venue, '')) = private.import_name_key(coalesce(b_venue, ''))
        and private.import_name_key(coalesce(a_city, '')) = private.import_name_key(coalesce(b_city, '')));
  v_same_title boolean := private.import_name_key(coalesce(a_title, '')) <> ''
    and private.import_name_key(coalesce(a_title, '')) = private.import_name_key(coalesce(b_title, ''));
begin
  if v_same_venue and v_same_title and btrim(coalesce(a_time, '')) = btrim(coalesce(b_time, '')) then
    return 'confirmed';
  end if;
  if v_same_venue or v_same_title or coalesce(a_artists && b_artists, false) then
    return 'possible';
  end if;
  return null;
end;
$function$;

-- private.artist_name_key is executable by no API role (MIG-034). The import runs under the administrator's own
-- privileges, so it reaches the same normalization through this definer wrapper, which does nothing else.
create function private.import_name_key(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select private.artist_name_key(p_value) $function$;

-- 20261213120000: An attempt counts against the daily allowance unless the provider definitely refused it.
create function private.invitation_email_counted(p_status text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select p_status in ('sending', 'submitted', 'unknown') $function$;

-- 20261213120000: A new invitation's link is issued when the invitation is created, including rows written with an explicit creation time.
create function private.invitation_token_issued()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.token_issued_at := coalesce(new.token_issued_at, new.created_at);
  return new;
end;
$function$;

create function private.is_member()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and private.has_primary_session()
     and exists (select 1 from public.profiles p where p.id = auth.uid())
     and private.account_is_active(auth.uid());
$function$;

create function private.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.is_member()
     and exists (select 1 from public.app_admins a where a.user_id = auth.uid());
$function$;

-- Placeholder venue text that MIG-030 deliberately left without a venue identity.
create function private.is_placeholder_venue(p_value text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select lower(regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g')) in
    ('', 'tba', 'tbd', 'tbc', 'unknown', 'secret location', 'secret', 'various', 'various venues', 'n/a', 'na', 'none', '-', '?')
$function$;

create function private.keep_introduction_claim()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.introduction_claimed_at is not null then
    new.introduction_claimed_at := old.introduction_claimed_at;
  end if;
  return new;
end;
$function$;

-- 20261217190000: At most 20 reminders of a member's own per show (a festival edition's are kept on its first day). Concurrent inserts for one member and event wait on one
-- transaction lock, so two requests at once cannot both pass the count. Runs as the inserting member (RLS: own rows only).
create function private.limit_companion_checklist()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.builtin is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('companion_checklist:' || new.user_id::text || ':' || new.show_id::text, 0));
  if (select count(*) from public.companion_checklist_items c
       where c.user_id = new.user_id and c.builtin is null
         and c.show_id = new.show_id) >= 20 then
    raise exception using errcode = '22023', hint = 'companion', message = 'You can add up to 20 reminders.';
  end if;
  return new;
end;
$function$;

create function private.lineup_artist_key(p_artist uuid, p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select case when p_artist is not null then 'artist:' || p_artist::text
              else 'name:' || nullif(private.artist_name_key(p_name) collate "C", '') end
$function$;

create function private.list_registration_members(p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'Invalid member list offset.';
  end if;

  return (
    with members as (
      select p.id, p.display_name, p.username, p.avatar_url, p.created_at as joined_at,
        u.last_sign_in_at, u.email_confirmed_at is not null as email_verified,
        a.user_id is not null as is_admin,
        p.id = (select auth.uid()) as is_self
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.app_admins a on a.user_id = p.id
      where not u.is_anonymous
      order by p.created_at desc, p.id desc
      limit 26 offset p_offset
    ), page as (
      select m.*, coalesce((
        select jsonb_agg(distinct i.provider order by i.provider)
        from auth.identities i
        where i.user_id = m.id and i.provider in ('email', 'google', 'discord')
      ), '[]'::jsonb) as providers
      from members m
      order by m.joined_at desc, m.id desc
      limit 25
    )
    select jsonb_build_object(
      'has_more', (select count(*) > 25 from members),
      'members', coalesce(jsonb_agg(to_jsonb(page) order by joined_at desc, id desc), '[]'::jsonb)
    )
    from page
  );
end;
$function$;

-- Follow the statement triggers' lock order (badge write fence, then show row). This takes the existing lock
-- without advancing the badge input epoch. The actual write continues to use the existing triggers.
create function private.lock_checked_show_write()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can save a show.';
  end if;
  perform 1 from private.badge_input_epoch where singleton for update;
end;
$function$;

-- LOCKING ORDER. Every transaction that can change what a removal would do takes its locks in this order, so no two of them can wait
-- for each other:
--   1. show_tracker.member_removal   advisory, shared by removals only (two administrators can never remove each other)
--   2. legacy_claim:<account>        advisory, the key private.apply_legacy_claims (claims, administrator re-applies, the post-sign-in
--                                    claim) takes before it writes anything; a claim in flight finishes first, a later claim waits and then
--                                    finds nothing to attach
--   3. the account row (auth.users)  FOR UPDATE: waits for every transaction that has already written a row pointing at the account (the
--                                    foreign key check holds a KEY SHARE lock on it until commit); later writers wait here and then fail
--   4. the profile row               FOR UPDATE: attendance selections, preferences and attendance state point at the profile, not the account
--   5. the administrators            FOR UPDATE on app_admins: the last-administrator rule reads them
-- A claim holds (2) and then wants (3) through its foreign key checks; a removal never holds (3) without already holding (2), so the
-- two cannot form a cycle. A concurrent ordinary write by the member only ever waits for (3), or finishes before it.
-- The plan and the confirmation are checked AFTER these locks, and each statement below must change exactly the number of rows the
-- approved plan promised. Anything that slipped in between (an in-flight update that moved a row into or out of the scope, a row that
-- changed hands at commit time) makes a count differ, the whole transaction rolls back and the administrator is asked to review again
-- (PT409, hint stale). A serialization failure or a detected deadlock rolls back the same way; nothing is ever half removed.
create function private.lock_member_for_removal(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || p_user::text, 0));
  perform 1 from auth.users u where u.id = p_user for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Member not found.', hint = 'not_found';
  end if;
  perform 1 from public.profiles p where p.id = p_user for update;
  perform 1 from public.app_admins a for update;
end;
$function$;

-- 20261217140100: Creates the job for a show's New York date when it still has time to be announced and no live job holds the key. A cancelled
-- or confirmed-failed job for the date does not block it; a pending, claimed, sent or uncertain one does (the date is announced
-- at most once).
create function private.make_show_announcement_job(p_show_id uuid, p_event_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_guild text;
  v_channel text;
  v_date date := private.show_announcement_date(p_event_at);
  v_for timestamptz := private.show_announcement_time(v_date);
begin
  select t.guild_id, t.channel_id into v_guild, v_channel from private.discord_destination('shows') t;
  if v_guild is null or v_for <= now() then
    return;
  end if;
  insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id)
    values (p_show_id, v_date, v_for, p_show_id::text || '@' || v_date::text, v_guild, v_channel)
    on conflict (idempotency_key) where status in ('pending', 'claiming', 'sent', 'uncertain') do nothing;
end;
$function$;

-- 20261231120000: Goals: the Create goal form also edits. The kind, target, artist and period become updatable. A claimed celebration is still
-- never reset or moved by itself; it may be cleared only in the same update that changes what the goal counts, so a goal that
-- is changed to something not yet reached can be celebrated when it is reached.
create function private.member_goals_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.member_goals g where g.user_id = new.user_id) >= 12 then
      raise exception using errcode = '23514', message = 'You can keep at most 12 goals.';
    end if;
    new.celebrated_at := null;
    return new;
  end if;
  if old.celebrated_at is not null and new.celebrated_at is distinct from old.celebrated_at then
    if new.celebrated_at is not null
       or (new.kind, new.target, new.artist_id, new.period_kind, new.period_start, new.period_end)
          is not distinct from (old.kind, old.target, old.artist_id, old.period_kind, old.period_start, old.period_end) then
      raise exception using errcode = '23514', message = 'A celebration is acknowledged once.';
    end if;
  end if;
  return new;
end;
$function$;

create function private.member_removal_digest(p_plan jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select encode(sha256(convert_to(p_plan::text, 'UTF8')), 'hex')
$function$;

-- 20261231160000: The member removal preview (WS-Q): counts of the member-owned rows that cascade with the account and were not listed.
create function private.member_removal_plan(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_name text;
  v_username text;
  v_avatar text;
  v_has_profile boolean := false;
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user and not u.is_anonymous) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select true, p.display_name, p.username, p.avatar_url into v_has_profile, v_name, v_username, v_avatar
    from public.profiles p where p.id = p_user;
  if not coalesce(v_has_profile, false) then
    return jsonb_build_object('status', 'not_a_member');
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'is_admin', exists (select 1 from public.app_admins a where a.user_id = p_user),
    'confirm_with', lower(coalesce(v_username, btrim(v_name))),
    'has_username', v_username is not null,
    'delete', jsonb_build_object(
      'show_costs',     (select count(*) from public.show_costs   where user_id = p_user),
      'show_costs_claimed', (select count(*) from public.show_costs where user_id = p_user and legacy_user_name is not null),
      'festival_costs', (select count(*) from public.festival_costs where user_id = p_user),
      'merch_items',    (select count(*) from public.merch_items  where user_id = p_user),
      'merch_claimed',  (select count(*) from public.merch_items  where user_id = p_user and legacy_user_name is not null),
      'merch_images',   (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
      'user_badges',    (select count(*) from public.user_badges  where user_id = p_user),
      'user_artists',   (select count(*) from public.user_artists where user_id = p_user),
      'rsvps',          (select count(*) from public.rsvps        where user_id = p_user and name is null),
      'ticket_status',  (select count(*) from public.show_ticket_status  where user_id = p_user),
      'ticket_private', (select count(*) from public.show_ticket_private where user_id = p_user),
      'attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_user),
      'profile_photo',  case when v_avatar is null then 0 else 1 end),
    'detach', jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_user and name is not null)),
    'shared_shows', (
      select count(distinct r.show_id) from public.rsvps r
       where r.user_id = p_user and r.name is null and r.status = 'going'
         and exists (select 1 from public.rsvps o where o.show_id = r.show_id and o.status = 'going' and o.id <> r.id)),
    'release_legacy_identities', (select count(*) from public.legacy_identities where user_id = p_user),
    'retire_usernames', (select count(*) from public.member_usernames where user_id = p_user),
    'anonymise_invitations', (select count(*) from public.invitations where used_by = p_user),
    'anonymise_audit_events', (select count(*) from private.audit_events where actor_id = p_user)
                            + (select count(*) from private.registration_policy_audit where changed_by = p_user),
    -- Counts only (WS-Q). These rows go with the account through the foreign keys that cascade from it; the removal does not delete them
    -- itself, so the plan states them for the administrator and the removal does not compare them.
    'also_removed', jsonb_build_object(
      'goals',               (select count(*) from public.member_goals where user_id = p_user),
      'bucket_list',         (select count(*) from public.artist_bucket_list where user_id = p_user)
                           + (select count(*) from public.artist_bucket_history where user_id = p_user),
      'explore_progress',    (select count(*) from public.explore_progress where user_id = p_user),
      'companion_items',     (select count(*) from public.companion_checklist_items where user_id = p_user)
                           + (select count(*) from public.companion_set_picks where user_id = p_user)
                           + (select count(*) from public.companion_arrivals where user_id = p_user),
      'festival_costs',      (select count(*) from public.festival_costs where user_id = p_user),
      'attendance_reviews',  (select count(*) from public.attendance_reviews where user_id = p_user),
      'notifications',       (select count(*) from public.notifications where user_id = p_user),
      'push_devices',        (select count(*) from public.push_subscriptions where user_id = p_user),
      'calendar_feed',       (select count(*) from private.calendar_feed_credentials where user_id = p_user))
  );
end;
$function$;

-- 20261217140000: Account consolidation (MIG-064): presales the retired account added belong to the kept account. The consolidation record
-- holds only a hash of the retired account id, so the rows are matched by it.
create function private.move_consolidated_presales()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  with moved as (
    update public.presales set created_by = new.canonical_user_id
      where created_by is not null and encode(sha256(convert_to(created_by::text, 'UTF8')), 'hex') = new.secondary_sha256
      returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select new.id, 'presales', 'moved', jsonb_build_object('id', m.id) from moved m;
  return null;
end;
$function$;

create function private.past_search_fold(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select pg_catalog.btrim(pg_catalog.lower(pg_catalog.regexp_replace(normalize(coalesce(p_value, ''), NFD), '[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7-\u06e8\u06ea-\u06ed\u0711\u0730-\u074a\u07a6-\u07b0\u07eb-\u07f3\u07fd\u0816-\u0819\u081b-\u0823\u0825-\u0827\u0829-\u082d\u0859-\u085b\u0897-\u089f\u08ca-\u08e1\u08e3-\u0903\u093a-\u093c\u093e-\u094f\u0951-\u0957\u0962-\u0963\u0981-\u0983\u09bc\u09be-\u09c4\u09c7-\u09c8\u09cb-\u09cd\u09d7\u09e2-\u09e3\u09fe\u0a01-\u0a03\u0a3c\u0a3e-\u0a42\u0a47-\u0a48\u0a4b-\u0a4d\u0a51\u0a70-\u0a71\u0a75\u0a81-\u0a83\u0abc\u0abe-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acd\u0ae2-\u0ae3\u0afa-\u0aff\u0b01-\u0b03\u0b3c\u0b3e-\u0b44\u0b47-\u0b48\u0b4b-\u0b4d\u0b55-\u0b57\u0b62-\u0b63\u0b82\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcd\u0bd7\u0c00-\u0c04\u0c3c\u0c3e-\u0c44\u0c46-\u0c48\u0c4a-\u0c4d\u0c55-\u0c56\u0c62-\u0c63\u0c81-\u0c83\u0cbc\u0cbe-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccd\u0cd5-\u0cd6\u0ce2-\u0ce3\u0cf3\u0d00-\u0d03\u0d3b-\u0d3c\u0d3e-\u0d44\u0d46-\u0d48\u0d4a-\u0d4d\u0d57\u0d62-\u0d63\u0d81-\u0d83\u0dca\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf\u0df2-\u0df3\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1\u0eb4-\u0ebc\u0ec8-\u0ece\u0f18-\u0f19\u0f35\u0f37\u0f39\u0f3e-\u0f3f\u0f71-\u0f84\u0f86-\u0f87\u0f8d-\u0f97\u0f99-\u0fbc\u0fc6\u102b-\u103e\u1056-\u1059\u105e-\u1060\u1062-\u1064\u1067-\u106d\u1071-\u1074\u1082-\u108d\u108f\u109a-\u109d\u135d-\u135f\u1712-\u1715\u1732-\u1734\u1752-\u1753\u1772-\u1773\u17b4-\u17d3\u17dd\u180b-\u180d\u180f\u1885-\u1886\u18a9\u1920-\u192b\u1930-\u193b\u1a17-\u1a1b\u1a55-\u1a5e\u1a60-\u1a7c\u1a7f\u1ab0-\u1add\u1ae0-\u1aeb\u1b00-\u1b04\u1b34-\u1b44\u1b6b-\u1b73\u1b80-\u1b82\u1ba1-\u1bad\u1be6-\u1bf3\u1c24-\u1c37\u1cd0-\u1cd2\u1cd4-\u1ce8\u1ced\u1cf4\u1cf7-\u1cf9\u1dc0-\u1dff\u20d0-\u20f0\u2cef-\u2cf1\u2d7f\u2de0-\u2dff\u302a-\u302f\u3099-\u309a\ua66f-\ua672\ua674-\ua67d\ua69e-\ua69f\ua6f0-\ua6f1\ua802\ua806\ua80b\ua823-\ua827\ua82c\ua880-\ua881\ua8b4-\ua8c5\ua8e0-\ua8f1\ua8ff\ua926-\ua92d\ua947-\ua953\ua980-\ua983\ua9b3-\ua9c0\ua9e5\uaa29-\uaa36\uaa43\uaa4c-\uaa4d\uaa7b-\uaa7d\uaab0\uaab2-\uaab4\uaab7-\uaab8\uaabe-\uaabf\uaac1\uaaeb-\uaaef\uaaf5-\uaaf6\uabe3-\uabea\uabec-\uabed\ufb1e\ufe00-\ufe0f\ufe20-\ufe2f\U000101fd\U000102e0\U00010376-\U0001037a\U00010a01-\U00010a03\U00010a05-\U00010a06\U00010a0c-\U00010a0f\U00010a38-\U00010a3a\U00010a3f\U00010ae5-\U00010ae6\U00010d24-\U00010d27\U00010d69-\U00010d6d\U00010eab-\U00010eac\U00010efa-\U00010eff\U00010f46-\U00010f50\U00010f82-\U00010f85\U00011000-\U00011002\U00011038-\U00011046\U00011070\U00011073-\U00011074\U0001107f-\U00011082\U000110b0-\U000110ba\U000110c2\U00011100-\U00011102\U00011127-\U00011134\U00011145-\U00011146\U00011173\U00011180-\U00011182\U000111b3-\U000111c0\U000111c9-\U000111cc\U000111ce-\U000111cf\U0001122c-\U00011237\U0001123e\U00011241\U000112df-\U000112ea\U00011300-\U00011303\U0001133b-\U0001133c\U0001133e-\U00011344\U00011347-\U00011348\U0001134b-\U0001134d\U00011357\U00011362-\U00011363\U00011366-\U0001136c\U00011370-\U00011374\U000113b8-\U000113c0\U000113c2\U000113c5\U000113c7-\U000113ca\U000113cc-\U000113d0\U000113d2\U000113e1-\U000113e2\U00011435-\U00011446\U0001145e\U000114b0-\U000114c3\U000115af-\U000115b5\U000115b8-\U000115c0\U000115dc-\U000115dd\U00011630-\U00011640\U000116ab-\U000116b7\U0001171d-\U0001172b\U0001182c-\U0001183a\U00011930-\U00011935\U00011937-\U00011938\U0001193b-\U0001193e\U00011940\U00011942-\U00011943\U000119d1-\U000119d7\U000119da-\U000119e0\U000119e4\U00011a01-\U00011a0a\U00011a33-\U00011a39\U00011a3b-\U00011a3e\U00011a47\U00011a51-\U00011a5b\U00011a8a-\U00011a99\U00011b60-\U00011b67\U00011c2f-\U00011c36\U00011c38-\U00011c3f\U00011c92-\U00011ca7\U00011ca9-\U00011cb6\U00011d31-\U00011d36\U00011d3a\U00011d3c-\U00011d3d\U00011d3f-\U00011d45\U00011d47\U00011d8a-\U00011d8e\U00011d90-\U00011d91\U00011d93-\U00011d97\U00011ef3-\U00011ef6\U00011f00-\U00011f01\U00011f03\U00011f34-\U00011f3a\U00011f3e-\U00011f42\U00011f5a\U00013440\U00013447-\U00013455\U0001611e-\U0001612f\U00016af0-\U00016af4\U00016b30-\U00016b36\U00016f4f\U00016f51-\U00016f87\U00016f8f-\U00016f92\U00016fe4\U00016ff0-\U00016ff1\U0001bc9d-\U0001bc9e\U0001cf00-\U0001cf2d\U0001cf30-\U0001cf46\U0001d165-\U0001d169\U0001d16d-\U0001d172\U0001d17b-\U0001d182\U0001d185-\U0001d18b\U0001d1aa-\U0001d1ad\U0001d242-\U0001d244\U0001da00-\U0001da36\U0001da3b-\U0001da6c\U0001da75\U0001da84\U0001da9b-\U0001da9f\U0001daa1-\U0001daaf\U0001e000-\U0001e006\U0001e008-\U0001e018\U0001e01b-\U0001e021\U0001e023-\U0001e024\U0001e026-\U0001e02a\U0001e08f\U0001e130-\U0001e136\U0001e2ae\U0001e2ec-\U0001e2ef\U0001e4ec-\U0001e4ef\U0001e5ee-\U0001e5ef\U0001e6e3\U0001e6e6\U0001e6ee-\U0001e6ef\U0001e6f5\U0001e8d0-\U0001e8d6\U0001e944-\U0001e94a\U000e0100-\U000e01ef]', '', 'g')))
$function$;

-- 20261231170000: The years an import may target: the current calendar year and the one before (an import begun in December finishes in January);
-- one more year of room covers the hours when the database date is already the next year but Eastern time is not. The application offers two.
create function private.popularity_year_ok(p_year integer)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select p_year between extract(year from current_date)::integer - 2 and extract(year from current_date)::integer $function$;

-- 20261217140000: The reminder of a server's button code. P0002 when there is none.
create function private.presale_reminder_by_code(p_guild_id text, p_code text)
 RETURNS public.presale_deliveries
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_row public.presale_deliveries;
begin
  perform private.require_discord_server(p_guild_id);
  if coalesce(btrim(p_code), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  select * into v_row from public.presale_deliveries d
    where d.kind = 'reminder' and (d.guild_id is null or d.guild_id = p_guild_id) and d.code = lower(btrim(p_code));
  if not found then
    raise exception 'Reminder not found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$function$;

-- 20261217140000: Whether a presale still takes subscriptions (contract 4.7).
create function private.presale_takes_subscriptions(p_reminder public.presale_deliveries)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select p_reminder.status in ('pending', 'claiming')
    and exists (select 1 from public.presales p
                  where p.id = p_reminder.presale_id and p.cancelled_at is null and p.starts_at > now());
$function$;

create function private.preview_consolidation(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean DEFAULT false, p_adopt_bio boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb := private.consolidation_plan(p_canonical, p_secondary, p_adopt_photo, p_adopt_bio);
begin
  if v_plan ->> 'status' <> 'ok' then return v_plan; end if;
  return (v_plan - 'state') || jsonb_build_object('digest', encode(sha256(convert_to(v_plan::text, 'UTF8')), 'hex'));
end;
$function$;

-- Never deleted; the snapshot and its author are immutable. A foreign-key action may clear artist_id, decided_by or
-- reviewed_by (a later deletion of the identity or the account must not destroy the record).
create function private.protect_artist_identity_decision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'Identity decisions are never deleted.';
  end if;
  if new.id is distinct from old.id
     or new.created_at is distinct from old.created_at
     or new.decided_role is distinct from old.decided_role
     or new.decision is distinct from old.decision
     or new.spotify_id is distinct from old.spotify_id
     or new.candidates is distinct from old.candidates
     or (new.decided_by is distinct from old.decided_by and new.decided_by is not null)
     or (new.artist_id is distinct from old.artist_id and new.artist_id is not null)
     or (old.status <> 'open' and new.status is distinct from old.status)
  then
    raise exception using errcode = '42501', message = 'An identity decision cannot be rewritten.';
  end if;
  return new;
end;
$function$;

-- Append-only. The one change allowed is the foreign key clearing user_id when an account is deleted (a separately
-- approved operation); the snapshot keeps what the award was.
create function private.protect_badge_archive()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and old.user_id is not null and new.user_id is null
     and (to_jsonb(new) - 'user_id') = (to_jsonb(old) - 'user_id') then
    return new;
  end if;
  raise exception using errcode = '42501', message = 'Archived awards are never changed or removed.';
end;
$function$;

create function private.protect_deployment_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  raise exception using errcode = '42501', message = 'The deployment identity is write-once.';
end;
$function$;

create function private.record_discord_claim(p_kind text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into private.discord_activity (kind, last_claim_at) values (p_kind, now())
  on conflict (kind) do update set last_claim_at = excluded.last_claim_at;
$function$;

create function private.record_invitation_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into private.invitation_proofs (user_id, invitation_id, token_hash)
  select new.id, i.id, i.token_hash
    from public.invitations i
   where i.email = lower(btrim(new.email))
     and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
     and i.token_hash = encode(sha256(convert_to(new.raw_user_meta_data ->> 'invite_token', 'UTF8')), 'hex');
  return new;
end;
$function$;

-- 20261220100000: A show that has not started yet had its start, venue or city changed. The edit is already authorized by the shows policies;
-- this function only records the previous values and who edited, for the job to settle (10 minutes, so quick successive edits
-- become one notice) and compare with the show as it is by then. SECURITY DEFINER because the editor holds no privilege on
-- the outbox; it writes nothing else.
create function private.record_show_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into private.notification_events (kind, subject_id, actor_id, payload, process_after)
  values ('show.changed', new.id, (select auth.uid()),
          jsonb_build_object('date_time', old.date_time, 'venue', old.venue, 'city', old.city),
          now() + interval '10 minutes');
  return new;
end;
$function$;

create function private.record_show_creator()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
begin
  -- Trusted server code (imports, service role) has no member behind it and records no creator.
  if v_actor is not null then
    insert into private.show_creators (show_id, created_by) values (new.id, v_actor) on conflict (show_id) do nothing;
  end if;
  return null;
end;
$function$;

-- 20261222100000: Moves shows to the recycling bin, all or none. A show that is missing or already recycled makes the call 'stale' and changes
-- nothing, so the confirmation always matches what the administrator saw. FT-0058 (creator deletion) will call
-- private.recycle_show_rows after its own authorization check; nothing else may.
create function private.recycle_show_rows(p_ids uuid[], p_note text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[] := private.recycling_ids(p_ids);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_unavailable uuid[];
  v_id uuid;
begin
  if v_note is not null and char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'A reason is 500 characters or fewer.';
  end if;
  perform 1 from public.shows s where s.id = any (v_ids) order by s.id for update;
  select coalesce(array_agg(x), '{}') into v_unavailable from unnest(v_ids) x
   where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is null);
  if cardinality(v_unavailable) > 0 then
    return jsonb_build_object('status', 'stale', 'unavailable', to_jsonb(v_unavailable));
  end if;
  update public.shows set recycled_at = now(), recycled_by = p_actor, recycle_note = v_note where id = any (v_ids);
  foreach v_id in array v_ids loop
    perform private.audit_show_note(v_id, jsonb_build_object('recycled', jsonb_build_object('to', 'In the recycling bin')));
  end loop;
  return jsonb_build_object('status', 'recycled', 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids));
end;
$function$;

create function private.recycled_show_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- The old helper's question for every show at once: a non-member gets nothing (every table policy refuses them already).
  select case when private.is_member()
    then coalesce((select array_agg(s.id) from public.shows s where s.recycled_at is not null), '{}'::uuid[])
    else '{}'::uuid[]
  end
$function$;
comment on function private.recycled_show_ids() is
  'MIG-085: ids of the shows in the recycling bin, for a member (empty for anyone else). Read once per statement by the hide_recycled_show policies.';

-- 20261222100000: A normalized id list: 1 to 100 distinct, non-null ids.
create function private.recycling_ids(p_ids uuid[])
 RETURNS uuid[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
begin
  if p_ids is null or cardinality(p_ids) = 0 or array_position(p_ids, null) is not null then
    raise exception using errcode = '22023', message = 'Choose at least one show.';
  end if;
  select array_agg(distinct x order by x) into v_ids from unnest(p_ids) x;
  if cardinality(v_ids) > 100 then
    raise exception using errcode = '22023', message = 'Choose 100 shows or fewer at a time.';
  end if;
  return v_ids;
end;
$function$;

-- 20261222100000: A new reference to a recycled show is refused, whatever writes it. tg_argv[0] names the column (default show_id).
create function private.refuse_recycled_show_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_column text := coalesce(tg_argv[0], 'show_id');
  v_show uuid := nullif(to_jsonb(new) ->> v_column, '')::uuid;
begin
  if v_show is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and v_show is not distinct from nullif(to_jsonb(old) ->> v_column, '')::uuid then
    return new;
  end if;
  -- Account consolidation re-creates a retired account's own rows for the kept account; those may name a show in the bin.
  -- Only private.consolidate_accounts sets it (section 7c), for the length of that function.
  if coalesce(current_setting('show_tracker.recycled_writes', true), '') = 'consolidation' then
    return new;
  end if;
  if exists (select 1 from public.shows s where s.id = v_show and s.recycled_at is not null) then
    raise exception using errcode = 'P0002', message = 'Show not found';
  end if;
  return new;
end;
$function$;

-- No writer can award a revoked key or its merchandise twin again.
create function private.refuse_revoked_secret_award()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.badge_key like 'secret\_%' and exists (
       select 1 from public.secret_badge_definitions d
        where d.revoked_at is not null and new.badge_key in (d.key, private.secret_twin_key(d.key))) then
    raise exception using errcode = '23514', message = 'secret_badge_revoked';
  end if;
  return new;
end;
$function$;

-- One rule set for both enforcement layers. Returns a rejection message, or
-- NULL when the registration is allowed.
create function private.registration_rejection(p_mode text, p_email text, p_provider text, p_anonymous boolean, p_email_verified boolean, p_token text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if p_mode is null or p_mode not in ('invite_only', 'open', 'closed') then
    return 'Registration is temporarily unavailable.';
  end if;
  if p_mode = 'closed' then
    return 'Registration is currently closed.';
  end if;
  if p_anonymous or p_provider is null or p_provider not in ('email', 'google', 'discord') then
    return 'This sign-up method is unavailable.';
  end if;
  if not private.has_registration_email(p_email) or (p_provider <> 'email' and p_email_verified is not true) then
    return 'A valid, verified email is required for provider sign-in.';
  end if;
  if p_mode = 'invite_only' and not exists (
    select 1 from public.invitations i
    where i.email = p_email
      and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
      and (p_provider <> 'email' or i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex'))
  ) then
    return 'Registration requires a valid invitation.';
  end if;
  return null;
end;
$function$;

create function private.release_apple_music_counts(p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'all', count(*),
    'linked', count(*) filter (where r.apple_music_id is not null),
    'automatic', count(*) filter (where r.apple_music_id is not null and coalesce(s.link_method, 'automatic') = 'automatic'),
    'manual', count(*) filter (where r.apple_music_id is not null and s.link_method = 'manual'),
    'unmatched', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false) and s.search_outcome in ('unmatched', 'ambiguous')),
    'failed', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false) and s.search_outcome = 'failed'),
    'not_searched', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false) and s.search_outcome is null),
    'disabled', count(*) filter (where coalesce(s.search_disabled, false)),
    'due', count(*) filter (where r.apple_music_id is null and not coalesce(s.search_disabled, false)
                               and (s.next_search_at is null or s.next_search_at <= p_now)))
  from public.releases r left join private.release_apple_music s on s.release_id = r.id
$function$;

-- The derived status of a release, for the directory: automatic, manual, disabled, failed, unmatched or not_searched.
create function private.release_apple_music_status(p_id text, p_method text, p_disabled boolean, p_outcome text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_id is not null then coalesce(p_method, 'automatic')
    when coalesce(p_disabled, false) then 'disabled'
    when p_outcome = 'failed' then 'failed'
    when p_outcome in ('unmatched', 'ambiguous') then 'unmatched'
    else 'not_searched'
  end
$function$;

-- 20261217140200: Whether a release credits any tracked artist, as its artist or among its artists.
create function private.release_credits_tracked_artist(p_artist_id uuid, p_artists jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.artists a
      where a.is_active is true
        and (a.id = p_artist_id
             or (a.spotify_id is not null and p_artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id)))));
$function$;

-- 20261217140000: A deleted show cancels its presales as a member would; each keeps the show's title.
create function private.release_presales_of_deleted_show()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_presale record;
begin
  for v_presale in select p.id, p.cancelled_at from public.presales p where p.show_id = old.id order by p.id for update loop
    if v_presale.cancelled_at is null then
      perform private.cancel_presale(v_presale.id);
    end if;
    update public.presales set title = old.title, show_id = null where id = v_presale.id;
  end loop;
  return old;
end;
$function$;

-- Only called by public.admin_remove_member. Authorizes nothing by itself (the caller has checked the administrator); it takes the
-- locks again (a no-op for the locks the caller already holds), computes the plan, and deletes only what that plan, matching the
-- digest the administrator saw, promised.
create function private.remove_member_data(p_user uuid, p_actor uuid, p_confirm text, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb;
  v_n bigint;
  v_audit bigint;
begin
  perform private.lock_member_for_removal(p_user);
  v_plan := private.member_removal_plan(p_user);
  if v_plan ->> 'status' <> 'ok' then
    raise exception using errcode = 'P0002', message = 'That account is not a member.', hint = 'not_found';
  end if;
  if p_actor is not null and p_actor = p_user then
    raise exception using errcode = '23503', message = 'You cannot remove your own account.', hint = 'self';
  end if;
  if (v_plan ->> 'is_admin')::boolean and not exists (select 1 from public.app_admins a where a.user_id <> p_user) then
    raise exception using errcode = '23503', message = 'The last administrator cannot be removed.', hint = 'last_admin';
  end if;
  if p_digest is distinct from private.member_removal_digest(v_plan) then
    raise exception using errcode = 'PT409', message = 'This member changed after the preview. Review the impact again.', hint = 'stale';
  end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> (v_plan ->> 'confirm_with') then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;

  -- Personal data: deleted. Awards, expenses, merchandise (with its image records), follows and private ticket records of the
  -- account, whether created natively or attached to it from a legacy identity. Each statement is held to the approved count.
  delete from public.merch_item_images where merch_item_id in (select m.id from public.merch_items m where m.user_id = p_user);
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,merch_images}');
  delete from public.merch_items where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,merch_items}');
  delete from public.show_costs where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,show_costs}');
  delete from public.festival_costs where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,festival_costs}');
  delete from public.user_badges where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,user_badges}');
  delete from public.user_artists where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,user_artists}');
  delete from public.show_ticket_status where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,ticket_status}');
  delete from public.show_ticket_private where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,ticket_private}');
  delete from public.show_attendance_selections where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,attendance_selections}');
  -- Native RSVPs belong only to the account; a claimed RSVP carries its legacy name and is history (detached below).
  delete from public.rsvps where user_id = p_user and name is null;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,rsvps}');
  update public.rsvps set user_id = null where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{detach,rsvps}');

  -- The claimed legacy identities return to the pool of unclaimed identities.
  update public.legacy_identities
     set user_id = null, claimed_at = null, claimed_via_invitation_id = null
   where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{release_legacy_identities}');

  -- What must stay, without the person.
  update public.invitations
     set email = 'removed-' || id::text || '@removed.invalid'
   where used_by = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{anonymise_invitations}');
  update private.audit_events
     set actor_name = 'Removed member', actor_username = null
   where actor_id = p_user;
  get diagnostics v_audit = row_count;
  update private.registration_policy_audit
     set changed_by_name = 'Removed member'
   where changed_by = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_audit + v_n, v_plan, '{anonymise_audit_events}');

  -- The profile (preferences and attendance state cascade), then the usernames become tombstones.
  delete from public.profiles where id = p_user;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception using errcode = 'PT409', hint = 'stale', message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
  update public.member_usernames set user_id = null, retired_at = now() where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{retire_usernames}');

  insert into private.member_removals (removed_by, user_sha256, outcome)
  values (p_actor, encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'), v_plan - 'status' - 'confirm_with' - 'has_username');

  return v_plan;
end;
$function$;

-- 20261217140000: Every bot function that is given a server refuses any other one, and every one while none is set.
create function private.require_discord_server(p_guild_id text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if coalesce(btrim(p_guild_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if not exists (select 1 from private.discord_server s where s.guild_id = p_guild_id) then
    raise exception 'Not the authorized server' using errcode = '42501';
  end if;
end;
$function$;

-- 20261228110000: Only a festival can hold festival-wide expenses. Runs as the caller; every member can read the group.
create function private.require_festival_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if not exists (select 1 from public.show_series g where g.id = new.series_id and g.type = 'festival') then
    raise exception using errcode = '22023', message = 'Festival-wide expenses belong to a festival.', hint = 'not_festival';
  end if;
  return new;
end;
$function$;

-- 20261213120000: Only an administrator, named by the audited actor of the request, may send or regenerate.
create function private.require_invitation_admin()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor record;
begin
  select a.kind, a.id, a.is_admin into v_actor from private.audit_actor() a;
  if v_actor.kind is distinct from 'member' or not coalesce(v_actor.is_admin, false) then
    raise exception using errcode = '42501', message = 'Only an administrator can manage invitations.';
  end if;
  return v_actor.id;
end;
$function$;

create function private.require_removal_count(p_actual bigint, p_plan jsonb, p_path text[])
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_actual is distinct from (p_plan #>> p_path)::bigint then
    raise exception using errcode = 'PT409', hint = 'stale',
      message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
end;
$function$;

create function private.require_time_zone(p_time_zone text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if char_length(p_time_zone) not between 1 and 64 then
    raise exception 'Invalid time zone' using errcode = '22023';
  end if;
  begin
    perform now() at time zone p_time_zone;
  exception when others then
    raise exception 'Invalid time zone' using errcode = '22023';
  end;
end;
$function$;

-- 20261216230000: Used invitations are already made anonymous by the removal. Open ones for the person's addresses would let the same
-- address register again, or claim again, on the authority of the removed membership.
create function private.revoke_invitations_of_removed_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.invitations i
     set revoked_at = statement_timestamp()
   where i.used_at is null and i.revoked_at is null
     and i.email in (select lower(old.email)
                     union
                     select lower(d.identity_data ->> 'email') from auth.identities d where d.user_id = old.id);
  return old;
end;
$function$;

-- 20261217140000: The announcement (due now) and the reminder (15 minutes before the start) of a presale that has no delivery yet.
create function private.schedule_presale_deliveries(p_presale_id uuid, p_starts_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_number integer;
  v_id uuid;
begin
  insert into public.presale_deliveries (presale_id, kind, scheduled_for) values (p_presale_id, 'announcement', now());
  -- New display numbers are unique across all rows.
  perform pg_advisory_xact_lock(hashtext('public.presale_deliveries.display_number'));
  select coalesce(max(x.display_number), 0) + 1 into v_number from public.presale_deliveries x;
  for i in 1..5 loop
    insert into public.presale_deliveries (presale_id, kind, scheduled_for, code, display_number)
      values (p_presale_id, 'reminder', p_starts_at - interval '15 minutes',
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), v_number)
      on conflict (code) do nothing
      returning id into v_id;
    exit when v_id is not null;
  end loop;
  if v_id is null then
    raise exception 'Could not schedule the reminder' using errcode = '55000';
  end if;
end;
$function$;

create function private.search_key(p_value text)
 RETURNS text
 LANGUAGE sql
 STABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, normalize(coalesce(p_value, ''), NFC)))
$function$;

-- p_query is already a search key with single spaces. Words may be spread over the name and the other text.
-- 0 the name is the query, 1 starts with it, 2 every word starts a word of the name, 3 every word is inside the name,
-- 4 some word was found only in the other text.
create function private.search_rank(p_name text, p_other text, p_query text)
 RETURNS integer
 LANGUAGE sql
 STABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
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
$function$;

create function private.secret_badge_lifecycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_used boolean;
begin
  if tg_op = 'INSERT' then
    if new.key !~ '^secret_[a-z0-9]+(_[a-z0-9]+)*$' or new.key ~ '^secret_merch_' then
      raise exception using errcode = '22023',
        message = 'A secret achievement key is secret_ and lowercase words, and cannot start with secret_merch_.';
    end if;
    if new.scope is null or new.scope not in ('lifetime', 'year') then
      raise exception using errcode = '22023', message = 'A secret achievement is lifetime or yearly.';
    end if;
    if exists (select 1 from public.secret_badge_definitions d
                where d.key = private.secret_twin_key(new.key) or private.secret_twin_key(d.key) = new.key) then
      raise exception using errcode = '23505', message = 'secret_key_collision';
    end if;
    if exists (select 1 from public.user_badges b where b.badge_key in (new.key, private.secret_twin_key(new.key))) then
      raise exception using errcode = '23505', message = 'secret_key_reserved';
    end if;
    new.first_awarded_at := null;
    return new;
  end if;

  v_used := old.first_awarded_at is not null
    or exists (select 1 from public.user_badges b where b.badge_key in (old.key, private.secret_twin_key(old.key)));
  if tg_op = 'DELETE' then
    if v_used then
      raise exception using errcode = '23514', message = 'secret_badge_awarded';
    end if;
    return old;
  end if;

  if new.id is distinct from old.id or new.key is distinct from old.key then
    raise exception using errcode = '22023', message = 'The key of a secret achievement never changes.';
  end if;
  if new.scope is null or new.scope not in ('lifetime', 'year') then
    raise exception using errcode = '22023', message = 'A secret achievement is lifetime or yearly.';
  end if;
  if v_used and (new.spotify_id is distinct from old.spotify_id or new.scope is distinct from old.scope) then
    raise exception using errcode = '23514', message = 'secret_badge_locked';
  end if;
  if new.first_awarded_at is distinct from old.first_awarded_at
     and (old.first_awarded_at is not null or new.first_awarded_at is null or not v_used) then
    raise exception using errcode = '22023', message = 'The first award date of a secret achievement is permanent.';
  end if;
  return new;
end;
$function$;

create function private.secret_badge_revocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.revoked_at is not null then
    if new.revoked_at is null then
      -- Reactivation: only the function marks its own transaction for this one definition, and the result must be an
      -- ordinary unrevoked, unarchived badge.
      if current_setting('show_tracker.badge_reactivation', true) is distinct from old.id::text
         or new.revoked_reason is not null or new.archived_at is not null then
        raise exception using errcode = '23514', message = 'secret_badge_revoked';
      end if;
    elsif new.revoked_at is distinct from old.revoked_at or new.revoked_reason is distinct from old.revoked_reason
          or new.archived_at is null then
      raise exception using errcode = '23514', message = 'secret_badge_revoked';
    end if;
  elsif new.revoked_at is not null
        and exists (select 1 from public.user_badges b where b.badge_key in (old.key, private.secret_twin_key(old.key))) then
    raise exception using errcode = '23514', message = 'secret_badge_awards_remain';
  end if;
  return new;
end;
$function$;

-- 5. Legacy identity register and administrator-approved claims
-- seed_legacy_identities registers every distinct legacy name (idempotent;
-- inserts nothing on an empty project). Run public.admin_seed_legacy_identities()
-- after importing V1 data. It never modifies application rows.
create function private.seed_legacy_identities()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with names as (
    select name as legacy_name from public.rsvps where name is not null
    union select legacy_user_name from public.show_costs where legacy_user_name is not null
    union select legacy_user_name from public.user_badges where legacy_user_name is not null
    union select legacy_user_name from public.merch_items where legacy_user_name is not null
    union select legacy_user_name from public.user_artists where legacy_user_name is not null
  ), inserted as (
    insert into public.legacy_identities (legacy_name)
    select legacy_name from names
    on conflict (legacy_name) do nothing
    returning 1
  )
  select count(*)::integer from inserted;
$function$;

-- Optimistic concurrency: a stale revision raises PT409 (PostgREST maps it to
-- HTTP 409 immediately; SQLSTATE 40001 would be retried until the gateway times out).
create function private.set_registration_mode(p_mode text, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_policy private.registration_policy%rowtype;
  v_changed_at timestamptz;
  v_actor_name text;
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_mode is null or p_mode not in ('invite_only', 'open', 'closed') then
    raise exception using errcode = '22023', message = 'Invalid registration mode.';
  end if;

  select * into v_policy from private.registration_policy where singleton for update;
  if not found then
    raise exception using errcode = '55000', message = 'Registration policy is unavailable.';
  end if;
  if v_policy.revision is distinct from p_expected_revision then
    raise exception using errcode = 'PT409', message = 'Registration settings changed. Reload and try again.';
  end if;
  if v_policy.mode = p_mode then
    return private.get_registration_settings();
  end if;

  select display_name into strict v_actor_name from public.profiles where id = auth.uid();
  v_changed_at := clock_timestamp();
  update private.registration_policy
    set mode = p_mode, revision = v_policy.revision + 1, updated_at = v_changed_at
    where singleton;
  insert into private.registration_policy_audit (revision, previous_mode, mode, changed_at, changed_by, changed_by_name)
    values (v_policy.revision + 1, v_policy.mode, p_mode, v_changed_at, auth.uid(), v_actor_name);

  return private.get_registration_settings();
end;
$function$;

create function private.show_announcement_date(p_event_at timestamp with time zone)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select (p_event_at at time zone 'America/New_York')::date;
$function$;

-- 20261217140100: 12:00 America/New_York three calendar days before a New York date. Noon always exists in New York, so the result does not
-- depend on the daylight saving change (which happens at 02:00).
create function private.show_announcement_time(p_event_date date)
 RETURNS timestamp with time zone
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select ((p_event_date - 3)::timestamp + interval '12 hours') at time zone 'America/New_York';
$function$;

create function private.show_dependency_counts(p_ids uuid[])
 RETURNS TABLE(show_id uuid, rsvps integer, going integer, expenses integer, ticket_records integer, attendance_selections integer, guests integer, companion_records integer, presales integer, merchandise_links integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id,
         (select count(*)::integer from public.rsvps r where r.show_id = s.id),
         (select count(*)::integer from public.rsvps r where r.show_id = s.id and r.status = 'going'),
         (select count(*)::integer from public.show_costs c where c.show_id = s.id),
         (select count(*)::integer from public.show_ticket_status t where t.show_id = s.id)
           + (select count(*)::integer from public.show_ticket_private t where t.show_id = s.id),
         (select count(*)::integer from public.show_attendance_selections a where a.show_id = s.id)
           + (select count(*)::integer from public.attendance_reviews v where v.show_id = s.id),
         (select count(*)::integer from public.rsvp_guests g where g.show_id = s.id),
         (select count(*)::integer from public.show_schedule_items i where i.show_id = s.id)
           + (select count(*)::integer from public.show_companion k where k.show_id = s.id)
           + (select count(*)::integer from public.companion_checklist_items m where m.show_id = s.id),
         (select count(*)::integer from public.presales p where p.show_id = s.id),
         (select count(*)::integer from public.merch_items m where m.show_id = s.id)
    from public.shows s
   where s.id = any (p_ids)
$function$;

-- 20261228100000: Whether any member other than p_actor has a record on the show. Reads every table that holds a show_id and a member (the recycling
-- bin's dependency list, private.show_dependency_counts, plus the member-keyed tables it deliberately leaves out: arrivals, planned
-- sets, checklist items, who last edited the timetable).
create function private.show_has_other_member_records(p_show uuid, p_actor uuid)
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
$function$;

-- 20261222100000: Whether a show is in the recycling bin. SECURITY DEFINER because members cannot see a recycled show's row; it answers false for a
-- show that does not exist, so a write to a missing show still fails on its foreign key as before. Reads one row by primary key.
-- 20261222100000: The restrictive policies call this helper as the signed-in role.
create function private.show_is_recycled(p_show_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- A caller who is not a member is refused by every table policy already; the answer for them is simply false.
  select (select private.is_member()) and exists (select 1 from public.shows s where s.id = p_show_id and s.recycled_at is not null)
$function$;

-- 20261217140000: The billed names of a show in order, as they may go into a Discord message. Used by both announcement kinds.
create function private.show_lineup_names(p_show_artists jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce((select array_agg(left(private.discord_text(e.value ->> 'artist'), 200) order by e.ord)
                     from jsonb_array_elements(case when jsonb_typeof(p_show_artists) = 'array' then p_show_artists else '[]'::jsonb end)
                            with ordinality e(value, ord)
                    where jsonb_typeof(e.value) = 'object' and coalesce(btrim(e.value ->> 'artist'), '') <> ''), '{}'::text[]);
$function$;

-- 20261228100000: The answer for one show and one member: 'ok', 'not_found' (no such show, or it is already in the bin), 'not_creator' (not the creator,
-- or the show has no creator), 'too_old' or 'others_have_data'. The order matters: someone who is not the creator is never told anything
-- about the show's records.
create function private.show_self_delete_state(p_show uuid, p_actor uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_creator uuid;
  v_registered timestamp with time zone;
begin
  if not exists (select 1 from public.shows s where s.id = p_show and s.recycled_at is null) then
    return 'not_found';
  end if;
  select c.created_by, c.registered_at into v_creator, v_registered from private.show_creators c where c.show_id = p_show;
  if p_actor is null or v_creator is null or v_creator is distinct from p_actor then
    return 'not_creator';
  end if;
  if now() > v_registered + (select private.show_self_delete_window()) then
    return 'too_old';
  end if;
  if private.show_has_other_member_records(p_show, p_actor) then
    return 'others_have_data';
  end if;
  return 'ok';
end;
$function$;

create function private.show_self_delete_window()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select interval '60 minutes' $function$;

-- 20261222100000: No announcement job is ever created for a recycled show (the destination setting creates jobs for every upcoming show).
create function private.skip_recycled_show_job()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if exists (select 1 from public.shows s where s.id = new.show_id and s.recycled_at is not null) then
    return null;
  end if;
  return new;
end;
$function$;

create function private.slug_text(p_value text, p_max integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v text := lower(extensions.unaccent('extensions.unaccent'::regdictionary, normalize(coalesce(p_value, ''), NFKC)));
begin
  v := replace(v, '&', ' and ');
  -- Apostrophes join their word ("don't" becomes "dont"): straight, typographic (U+2019) and grave.
  v := regexp_replace(v, '[''`' || chr(8217) || ']', '', 'g');
  v := btrim(regexp_replace(v, '[^a-z0-9]+', '-', 'g'), '-');
  if char_length(v) > p_max then
    v := left(v, p_max);
    -- Cut at a word boundary when one exists inside the limit.
    if position('-' in v) > 0 then v := regexp_replace(v, '-[^-]*$', ''); end if;
    v := btrim(v, '-');
  end if;
  return v;
end;
$function$;

-- 20261228110000: Entries keep the order they were made in, as show_costs does (MIG-047): each insert is stamped after the member's earlier ones for the group.
create function private.stamp_festival_cost_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.created_at = now() then
    new.created_at := greatest(clock_timestamp(), (
      select max(c.created_at) + interval '1 microsecond' from public.festival_costs c
       where c.series_id = new.series_id and c.user_id = new.user_id));
  end if;
  return new;
end;
$function$;

-- Any award of the key or its twin, from any writer (including the legacy claim), locks the definition for good.
create function private.stamp_secret_first_award()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.badge_key like 'secret\_%' then
    update public.secret_badge_definitions d set first_awarded_at = new.unlocked_at
     where d.first_awarded_at is null and new.badge_key in (d.key, private.secret_twin_key(d.key));
  end if;
  return null;
end;
$function$;

-- A row-level BEFORE trigger sees the rows already inserted by the same statement, so each expense of a batch is
-- stamped after the one before it even when the clock has not moved. Runs as the caller: the owner policy limits the
-- read to the caller's own rows, which are the ones that matter for their order.
create function private.stamp_show_cost_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.created_at = now() then
    new.created_at := greatest(clock_timestamp(), (
      select max(c.created_at) + interval '1 microsecond' from public.show_costs c
       where c.show_id = new.show_id and c.user_id is not distinct from new.user_id
         and c.legacy_user_name is not distinct from new.legacy_user_name));
  end if;
  return new;
end;
$function$;

-- 20261217150000: SECURITY INVOKER on purpose: it only rewrites the row being written, so it needs no privilege of its own. A trigger function is
-- checked for EXECUTE when the trigger is created, not each time it fires.
create function private.strip_identity_invite_token()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.identity_data := new.identity_data - 'invite_token';
  return new;
end;
$function$;

-- Layer 2b: never persist the plaintext invitation token.
create function private.strip_invite_token()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.raw_user_meta_data ? 'invite_token' then
    new.raw_user_meta_data := new.raw_user_meta_data - 'invite_token';
  end if;
  return new;
end;
$function$;

-- Copies each entry's id into the billing JSON the editor reads. Idempotent. Run here for existing shows, and by the
-- production import after it loads lineups (as the database owner; no application role may execute it).
create function private.sync_billing_entry_ids()
 RETURNS integer
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with rebuilt as (
    select s.id, (
      select jsonb_agg(case when l.id is null or jsonb_typeof(e.value) <> 'object' then e.value
                            else e.value || jsonb_build_object('entry_id', l.id) end order by e.ord)
        from jsonb_array_elements(s.show_artists) with ordinality e(value, ord)
        left join public.show_lineup l on l.show_id = s.id and l.slot = e.ord - 1
    ) as billing
    from public.shows s
    where case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) > 0 else false end
  ), updated as (
    update public.shows s set show_artists = r.billing from rebuilt r
     where r.id = s.id and s.show_artists is distinct from r.billing returning 1
  )
  select count(*)::integer from updated
$function$;

create function private.sync_show_announcement_job()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  begin
    if tg_op = 'DELETE' then
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'show deleted'
        where show_id = old.id and status = 'pending';
      return old;
    end if;
    if tg_op = 'UPDATE' then
      -- A start-time change on the same New York date changes nothing: the job posts the current time at delivery.
      if private.show_announcement_date(new.date_time) = private.show_announcement_date(old.date_time) then
        return new;
      end if;
      update public.show_announcement_jobs set status = 'cancelled', last_error = 'rescheduled'
        where show_id = new.id and status = 'pending';
    end if;
    perform private.make_show_announcement_job(new.id, new.date_time);
  exception when others then
    raise warning 'show announcement job not maintained for a show write: %', sqlstate;
  end;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

-- 20261222100000: What recycling and restoring do to the show's notifications. Errors are not swallowed: a recycle that cannot cancel its
-- presales fails whole.
create function private.sync_show_recycling()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_presale uuid;
begin
  if new.recycled_at is not null and old.recycled_at is null then
    update public.show_announcement_jobs set status = 'cancelled', last_error = 'show recycled'
      where show_id = new.id and status = 'pending';
    -- Reminders and change notices scheduled for the show (topic 'show:<id>', visible later) are withdrawn exactly as the notification
    -- engine withdraws them when a show moves; what a member already received stays in their history.
    update public.notifications set cancelled_at = now()
      where topic = 'show:' || new.id::text and cancelled_at is null and visible_at > now();
    for v_presale in select p.id from public.presales p where p.show_id = new.id and p.cancelled_at is null order by p.id for update loop
      perform private.cancel_presale(v_presale);
    end loop;
  elsif new.recycled_at is null and old.recycled_at is not null then
    perform private.make_show_announcement_job(new.id, new.date_time);
    -- What the recycle withdrew before it was ever visible (a reminder, a review prompt) is removed, so that the notification engine can
    -- create it again under the same deduplication key; whatever a member had already seen or answered is untouched.
    delete from public.notifications
      where topic = 'show:' || new.id::text and cancelled_at is not null and cancelled_at >= old.recycled_at
        and visible_at > cancelled_at and read_at is null and dismissed_at is null;
  end if;
  return null;
end;
$function$;

create function private.venue_alias_list(p_venue_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(a.alias order by lower(a.alias), a.alias), '[]'::jsonb) from public.venue_aliases a where a.venue_id = p_venue_id
$function$;

-- SECURITY DEFINER only to reach private.artist_name_key, which no API role may execute; it only normalizes its argument
-- (the same precedent as private.import_name_key, MIG-045).
create function private.venue_key(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select private.artist_name_key(coalesce(p_value, '')) $function$;

create function private.venue_loose_key(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select regexp_replace(
           btrim(regexp_replace(
             replace(lower(regexp_replace(normalize(coalesce(p_value, ''), NFKD), '[\u0300-\u036f]', '', 'g')), '&', ' and '),
             '[^a-z0-9]+', ' ', 'g')),
           '^the ', '')
$function$;

-- Pairs (a < b) of venues in the same city (by key) with at least one reason:
--   same_name     equal loose names ("The Lanternworks" and "Lanternworks", "Cobalt Music Hall" and "Cobalt Music Hall.")
--   alias         a name or alias of one equals a name or alias of the other (loosely)
--   similar_name  one loose name contains the other as whole words, at least 4 characters ("Meridian" and "Meridian Boston")
--   same_address  equal loose street addresses
-- Read under the caller's RLS. Venues in different cities are never paired, whatever their names.
create function private.venue_duplicate_pairs()
 RETURNS TABLE(a uuid, b uuid, reasons text[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with k as (
    select v.id, private.venue_key(v.city) as city_key, private.venue_loose_key(v.name) as name_key,
           nullif(private.venue_loose_key(v.address), '') as address_key
      from public.venues v
  ), names as (
    select k.id, k.city_key, k.name_key as key, true as own from k where k.name_key <> ''
    union
    select k.id, k.city_key, private.venue_loose_key(al.alias), false
      from public.venue_aliases al join k on k.id = al.venue_id
     where private.venue_loose_key(al.alias) <> ''
  ), found as (
    select n1.id as a, n2.id as b, case when n1.own and n2.own then 'same_name' else 'alias' end as reason
      from names n1 join names n2 on n1.city_key = n2.city_key and n1.key = n2.key and n1.id < n2.id
    union
    select n1.id, n2.id, 'similar_name'
      from names n1 join names n2 on n1.city_key = n2.city_key and n1.id < n2.id and n1.own and n2.own and n1.key <> n2.key
     where least(char_length(n1.key), char_length(n2.key)) >= 4
       and ((' ' || n1.key || ' ') like ('% ' || n2.key || ' %') or (' ' || n2.key || ' ') like ('% ' || n1.key || ' %'))
    union
    select k1.id, k2.id, 'same_address'
      from k k1 join k k2 on k1.city_key = k2.city_key and k1.address_key = k2.address_key and k1.id < k2.id
  )
  select f.a, f.b, array_agg(distinct f.reason order by f.reason) from found f group by f.a, f.b
$function$;

-- True when another venue in the same city (by key) is called, or also known as, this key. p_ignore are venues to leave
-- out of the comparison (the venue itself; during a merge, the source as well).
create function private.venue_name_taken(p_city text, p_key text, p_ignore uuid[])
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.id from public.venues v
   where private.venue_key(v.city) = private.venue_key(p_city) and not (v.id = any (p_ignore))
     and (private.venue_key(v.name) = p_key
          or exists (select 1 from public.venue_aliases a where a.venue_id = v.id and a.alias_key = p_key))
   order by v.name, v.id
   limit 1
$function$;

create function private.venue_time_zone_is_valid()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.time_zone is not null and not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = new.time_zone) then
    raise exception using errcode = '22023', message = 'That is not a time zone name.';
  end if;
  return new;
end;
$function$;

create function public.add_venue_alias(p_venue_id uuid, p_alias text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_alias text := btrim(regexp_replace(coalesce(p_alias, ''), '\s+', ' ', 'g'));
  v_key text;
  v_venue public.venues;
  v_before jsonb;
  v_taken uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage venue aliases.';
  end if;
  if char_length(v_alias) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Enter an alternative name of 1 to 200 characters.';
  end if;
  -- One alias change at a time across all venues, so two concurrent additions cannot create an ambiguity together.
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  select * into v_venue from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_key := private.venue_key(v_alias);
  if v_key = private.venue_key(v_venue.name) then
    return jsonb_build_object('status', 'same_as_name', 'aliases', private.venue_alias_list(v_venue.id));
  end if;
  if exists (select 1 from public.venue_aliases a where a.venue_id = v_venue.id and a.alias_key = v_key) then
    return jsonb_build_object('status', 'unchanged', 'aliases', private.venue_alias_list(v_venue.id));
  end if;
  v_taken := private.venue_name_taken(v_venue.city, v_key, array[v_venue.id]);
  if v_taken is not null then
    return jsonb_build_object('status', 'ambiguous', 'aliases', private.venue_alias_list(v_venue.id),
      'conflict', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = v_taken));
  end if;
  v_before := private.venue_alias_list(v_venue.id);
  insert into public.venue_aliases (venue_id, alias, alias_key) values (v_venue.id, v_alias, v_key);
  perform private.audit_venue_note(v_venue.id, jsonb_build_object('aliases',
    jsonb_build_object('from', v_before, 'to', private.venue_alias_list(v_venue.id))));
  return jsonb_build_object('status', 'added', 'aliases', private.venue_alias_list(v_venue.id));
end;
$function$;

-- The matching panel: the switch, counts, the worker lease, the last runs and this minute's budget use.
create function public.admin_apple_music_release_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_settings private.apple_music_release_matching;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage releases.';
  end if;
  select * into v_settings from private.apple_music_release_matching m where m.id;
  return jsonb_build_object(
    'enabled', coalesce(v_settings.enabled, false),
    'changed_at', v_settings.changed_at,
    'changed_by', (select p.display_name from public.profiles p where p.id = v_settings.changed_by),
    'running', v_settings.worker_until is not null and v_settings.worker_until > v_now,
    'scheduler_called_at', v_settings.scheduler_called_at,
    'last_scheduled_run', (select to_jsonb(x) from (
        select r.id, r.trigger, r.started_at, r.finished_at, r.claimed, r.linked, r.unmatched, r.ambiguous, r.failed, r.stale,
               r.released, r.requests, r.stop_reason
          from private.apple_music_release_runs r where r.trigger = 'scheduled' order by r.started_at desc limit 1) x),
    'counts', private.release_apple_music_counts(v_now),
    'runs', coalesce((select jsonb_agg(to_jsonb(x) order by x.started_at desc) from (
        select r.id, r.trigger, r.started_at, r.finished_at, r.claimed, r.linked, r.unmatched, r.ambiguous, r.failed, r.stale,
               r.released, r.requests, r.stop_reason
          from private.apple_music_release_runs r order by r.started_at desc limit 8) x), '[]'::jsonb),
    'budget', (select jsonb_build_object(
        'total', count(*) filter (where q.kind <> 'penalty'),
        'background', count(*) filter (where q.kind = 'background'),
        'paused', bool_or(q.kind = 'penalty'))
        from private.apple_music_requests q where q.claimed_at > v_now - interval '60 seconds'));
end;
$function$;

-- 20261216180000: An administrator saved an approval: apply it now to the account it already qualifies, so no sign-in is needed. Trusted
-- server only, after the route's own administrator check.
create function public.admin_apply_invitation_claims(p_invitation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_inv  public.invitations;
  v_user uuid;
begin
  select * into v_inv from public.invitations i where i.id = p_invitation;
  if not found or v_inv.revoked_at is not null then
    return jsonb_build_object('status', 'no_account');
  end if;
  if v_inv.used_at is not null then
    v_user := v_inv.used_by;
  elsif v_inv.expires_at > statement_timestamp() then
    select u.id into v_user from auth.users u
      join public.profiles p on p.id = u.id
     where lower(u.email) = v_inv.email and u.email_confirmed_at is not null;
  end if;
  if v_user is null then
    return jsonb_build_object('status', 'no_account');
  end if;
  return private.apply_legacy_claims(v_user) || jsonb_build_object('user_id', v_user);
end;
$function$;

-- Trusted server only: re-apply claims after an administrator adds a mapping
-- for an existing account, and register legacy names after a V1 import.
create function public.admin_apply_legacy_claims(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.apply_legacy_claims(p_user);
$function$;

create function public.admin_artist_merge_preview(p_source uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge artists.';
  end if;
  return private.artist_merge_plan(p_source, p_target);
end;
$function$;

-- 20261216180000: One transaction: the preview the administrator approved, or nothing. Locks in the order Remove member uses.
create function public.admin_associate_history(p_user uuid, p_identity_ids uuid[], p_confirm text, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan  jsonb;
  v_done  jsonb;
  v_new   uuid[];
  v_names text[];
  v_want  integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can associate historical records.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || p_user::text, 0));
  -- Waits for any write already pointing at the account; later writes wait for this one.
  perform 1 from auth.users u where u.id = p_user for update;
  perform 1 from public.profiles p where p.id = p_user for update;
  perform 1 from public.legacy_identities li where li.id = any (p_identity_ids) order by li.id for update;

  v_plan := private.history_association_plan(p_user, p_identity_ids);
  if v_plan ->> 'status' <> 'ok' then
    raise exception using errcode = 'P0002', message = 'That account cannot receive historical records.', hint = v_plan ->> 'status';
  end if;
  if v_plan ->> 'blocked' is not null then
    raise exception using errcode = '23503', message = 'These records cannot be associated with this account.', hint = v_plan ->> 'blocked';
  end if;
  if p_digest is distinct from encode(sha256(convert_to(v_plan::text, 'UTF8')), 'hex') then
    raise exception using errcode = 'PT409', message = 'The records changed after the preview. Review it again.', hint = 'stale';
  end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> (v_plan ->> 'confirm_with') then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;

  delete from private.history_releases r where r.user_id = p_user and r.legacy_identity_id = any (p_identity_ids);
  v_want := (select count(*) from jsonb_array_elements(v_plan -> 'identities') i where i.value ->> 'state' = 'unclaimed');
  with claimed as (
    update public.legacy_identities li set user_id = p_user, claimed_at = now(), claimed_via_invitation_id = null
     where li.id = any (p_identity_ids) and li.user_id is null
    returning li.id
  )
  select coalesce(array_agg(c.id), '{}') into v_new from claimed c;
  if cardinality(v_new) <> v_want then
    raise exception using errcode = 'PT409', message = 'The records changed after the preview. Review it again.', hint = 'stale';
  end if;

  select array_agg(li.legacy_name) into v_names from public.legacy_identities li where li.user_id = p_user;
  v_done := private.attach_legacy_records(p_user, v_names);
  if v_done -> 'attached' is distinct from v_plan -> 'attach' then
    raise exception using errcode = 'PT409', message = 'The records changed after the preview. Review it again.', hint = 'stale';
  end if;
  perform private.audit_history(v_new, p_user, null, 'administrator');

  return jsonb_build_object('status', 'associated', 'identities', cardinality(v_new)) || v_done;
end;
$function$;

create function public.admin_audit_actors()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.actor_id, 'name', a.actor_name, 'username', a.actor_username)
                  order by a.actor_name, a.actor_username), '[]'::jsonb)
            from (select distinct on (e.actor_id) e.actor_id, e.actor_username,
                         coalesce(e.actor_name, 'Unnamed member') as actor_name
                    from private.audit_events e where e.actor_id is not null
                   order by e.actor_id, e.occurred_at desc, e.id desc) a);
end;
$function$;

-- SECURITY DEFINER because no API role can read the private tables. Both check the signed-in administrator first.
-- 20261224110000: The audit log lists a timetable change under the Shows record filter, with the lineup. The function is the 20261222120000
-- definition with that one change; its signature, grants and security are unchanged.
create function public.admin_audit_log(p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_search text := nullif(btrim(p_filter ->> 'search'), '');
  v_record text := nullif(p_filter ->> 'record', '');
  v_action text := nullif(p_filter ->> 'action', '');
  v_actor uuid := nullif(p_filter ->> 'actor', '')::uuid;
  -- FT-0242: people whose events are left out. An event with no person (system, operator, migration) is never left out.
  v_exclude uuid[];
  v_from timestamptz := nullif(p_filter ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p_filter ->> 'to', '')::timestamptz;
  v_entity uuid := nullif(p_filter ->> 'entity', '')::uuid;
  v_before_at timestamptz := nullif(p_filter ->> 'before_at', '')::timestamptz;
  v_before_id bigint := nullif(p_filter ->> 'before_id', '')::bigint;
  v_page integer := 25;
  v_events jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  if p_filter ? 'exclude_actors' and jsonb_typeof(p_filter -> 'exclude_actors') <> 'null' then
    if jsonb_typeof(p_filter -> 'exclude_actors') <> 'array' or jsonb_array_length(p_filter -> 'exclude_actors') > 20 then
      raise exception using errcode = '22023', message = 'Exclude 20 people or fewer.';
    end if;
    select coalesce(array_agg(distinct x.value::uuid), '{}') into v_exclude from jsonb_array_elements_text(p_filter -> 'exclude_actors') x;
  end if;
  v_search := '%' || regexp_replace(v_search, '([\\%_])', '\\\1', 'g') || '%';

  with page as (
    select e.* from private.audit_events e
     where (v_before_at is null or (e.occurred_at, e.id) < (v_before_at, v_before_id))
       and (v_actor is null or e.actor_id = v_actor)
       and (v_exclude is null or e.actor_id is null or e.actor_id <> all (v_exclude))
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (v_action is distinct from 'import' or e.actor_kind = 'migration')
       and ((v_record is null and v_entity is null and (v_action is null or v_action = 'import'))
            or exists (select 1 from private.audit_changes c
                        where c.event_id = e.id
                          and (v_record is null or c.entity_type = v_record or (v_record = 'show' and c.entity_type in ('lineup', 'timetable')))
                          and (v_entity is null or c.entity_id = v_entity)
                          and (v_action is null or v_action = 'import' or c.operation = v_action)))
       and (v_search is null or e.actor_name ilike v_search or e.actor_username ilike v_search
            or e.summary ->> 'label' ilike v_search
            or exists (select 1 from private.audit_changes c where c.event_id = e.id and c.entity_label ilike v_search))
     order by e.occurred_at desc, e.id desc
     limit v_page + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'occurred_at', p.occurred_at, 'actor_kind', p.actor_kind, 'actor_id', p.actor_id,
           'actor_name', p.actor_name, 'actor_username', p.actor_username, 'actor_is_admin', p.actor_is_admin,
           'summary', p.summary,
           'changes', coalesce((select jsonb_agg(jsonb_build_object(
               'entity_type', c.entity_type, 'entity_id', c.entity_id, 'entity_label', c.entity_label,
               'entity_detail', c.entity_detail, 'operation', c.operation, 'changes', c.changes, 'replaced', c.replaced)
             order by c.id) from private.audit_changes c where c.event_id = p.id), '[]'::jsonb))
           order by p.occurred_at desc, p.id desc), '[]'::jsonb)
    into v_events from page p;

  return jsonb_build_object(
    'events', case when jsonb_array_length(v_events) > v_page then v_events - v_page else v_events end,
    'more', jsonb_array_length(v_events) > v_page);
end;
$function$;

-- 20261222100000: The data overview counts live shows only, reports the recycling bin, and no longer counts a recycled show's lineup or attendance.
create function public.admin_data_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := now();
  v_samples constant integer := 10;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review data.';
  end if;
  return (
    with show_card as (
      select s.id, jsonb_build_object('id', s.id, 'slug', s.slug, 'title', s.title, 'date_time', s.date_time,
                                      'venue', s.venue, 'city', s.city) as j, s.date_time
        from public.shows s where s.recycled_at is null
    ), lineup as (
      select s.id, count(l.slot)::integer as entries, count(*) filter (where l.billing = 'Headliner')::integer as headliners,
             count(l.slot) filter (where l.artist_id is null)::integer as unlinked,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror
        from public.shows s left join public.show_lineup l on l.show_id = s.id
       where s.recycled_at is null
       group by s.id
    ), artist_groups as (
      select private.venue_loose_key(a.artist_name) as key,
             jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.artist_name, 'disambiguation', a.disambiguation,
                                          'spotify_linked', a.spotify_id is not null) order by a.artist_name, a.id) as artists
        from public.artists a where private.venue_loose_key(a.artist_name) <> ''
       group by 1 having count(*) > 1
    ), unused_artists as (
      select a.id, a.slug, a.artist_name from public.artists a
       where a.is_active is not true
         and not exists (select 1 from public.show_lineup l where l.artist_id = a.id)
         and not exists (select 1 from public.releases r where r.artist_id = a.id)
    ), venue_pairs as (
      select * from private.venue_duplicate_pairs()
    ), check_rows as (
      select 'artist_duplicates' as id, (select count(*) from artist_groups)::integer as count,
             coalesce((select jsonb_agg(jsonb_build_object('key', g.key, 'artists', g.artists)) from (select * from artist_groups order by key limit v_samples) g), '[]'::jsonb) as samples
      union all
      select 'venue_duplicates', (select count(*) from venue_pairs)::integer,
             coalesce((select jsonb_agg(jsonb_build_object('reasons', to_jsonb(x.reasons),
                 'a', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = x.a),
                 'b', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = x.b)))
               from (select * from venue_pairs order by a, b limit v_samples) x), '[]'::jsonb)
      union all
      select 'shows_without_venue', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join public.shows s on s.id = c.id
               where s.venue_id is null and not private.is_placeholder_venue(s.venue)) sc
      union all
      select 'shows_placeholder_venue', count(*)::integer, '[]'::jsonb
        from public.shows s where s.recycled_at is null and s.venue_id is null and private.is_placeholder_venue(s.venue)
      union all
      select 'shows_without_lineup', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id where l.entries = 0) sc
      union all
      select 'shows_without_headliner', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id
               where l.entries > 0 and l.headliners = 0) sc
      union all
      select 'lineup_unlinked', coalesce(sum(l.unlinked), 0)::integer,
             coalesce((select jsonb_agg(sc.j order by sc.date_time desc) from (
                 select c.* from show_card c join lineup l2 on l2.id = c.id where l2.unlinked > 0 order by c.date_time desc limit v_samples) sc), '[]'::jsonb)
        from lineup l
      union all
      select 'lineup_mirror_mismatch', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id
               where l.entries <> l.mirror) sc
      union all
      select 'show_time_irregular', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join public.shows s on s.id = c.id
               where s.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$') sc
      union all
      select 'shows_without_poster', count(*)::integer, '[]'::jsonb from public.shows s where s.recycled_at is null and s.poster_url is null
      union all
      select 'unused_venues', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) order by v.name)
                       filter (where v.rn <= v_samples)), '[]'::jsonb)
        from (select v.*, row_number() over (order by v.name, v.id) rn from public.venues v
               where not exists (select 1 from public.shows s where s.venue_id = v.id)) v
      union all
      select 'empty_groups', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) order by g.name)
                       filter (where g.rn <= v_samples)), '[]'::jsonb)
        from (select g.*, row_number() over (order by g.name, g.id) rn from public.show_series g
               where not exists (select 1 from public.shows s where s.series_id = g.id)) g
      union all
      select 'unused_artists', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', u.id, 'slug', u.slug, 'name', u.artist_name) order by u.artist_name)
                       filter (where u.rn <= v_samples)), '[]'::jsonb)
        from (select u.*, row_number() over (order by u.artist_name, u.id) rn from unused_artists u) u
      union all
      select 'artists_without_streaming', count(*)::integer, '[]'::jsonb
        from public.artists a where a.spotify_id is null and a.apple_music_artist_id is null and a.soundcloud_url is null and exists (select 1 from public.show_lineup l join public.shows s on s.id = l.show_id
                                                         where l.artist_id = a.id and s.recycled_at is null)
      union all
      select 'legacy_unclaimed', count(*)::integer, '[]'::jsonb from public.legacy_identities li where li.user_id is null
      union all
      select 'recycled_shows', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', r.id, 'slug', r.slug, 'title', r.title, 'date_time', r.date_time, 'venue', r.venue, 'city', r.city)
                                 order by r.recycled_at desc) filter (where r.rn <= v_samples)), '[]'::jsonb)
        from (select s.*, row_number() over (order by s.recycled_at desc, s.id) rn from public.shows s where s.recycled_at is not null) r
    )
    select jsonb_build_object(
      'generated_at', clock_timestamp(),
      'counts', jsonb_build_object(
        'shows', (select count(*) from public.shows s where s.recycled_at is null),
        'shows_recycled', (select count(*) from public.shows s where s.recycled_at is not null),
        'shows_upcoming', (select count(*) from public.shows s where s.recycled_at is null and s.date_time >= v_now),
        'shows_past', (select count(*) from public.shows s where s.recycled_at is null and s.date_time < v_now),
        'lineup_entries', (select count(*) from public.show_lineup l join public.shows s on s.id = l.show_id where s.recycled_at is null),
        'artists', (select count(*) from public.artists),
        'artists_spotify', (select count(*) from public.artists a where a.spotify_id is not null),
        'artists_apple_music', (select count(*) from public.artists a where a.apple_music_artist_id is not null),
        'artists_tracked', (select count(*) from public.artists a where a.is_active is true),
        'releases', (select count(*) from public.releases),
        'releases_apple_music', (select count(*) from public.releases r where r.apple_music_id is not null),
        'venues', (select count(*) from public.venues),
        'venue_aliases', (select count(*) from public.venue_aliases),
        'groups', (select count(*) from public.show_series),
        'member_accounts', (select count(*) from public.profiles),
        'legacy_identities', (select count(*) from public.legacy_identities),
        'attendance_going', (select count(*) from public.rsvps r join public.shows s on s.id = r.show_id where r.status = 'going' and s.recycled_at is null),
        'achievement_records', (select count(*) from public.user_badges)),
      'checks', (select jsonb_object_agg(c.id, jsonb_build_object('count', c.count, 'samples', c.samples)) from check_rows c)
    )
  );
end;
$function$;

-- 20261217170000: The three ledgers in one shape, newest first. kind is shows, presales or releases. p_offset skips that many rows of the
-- filtered, ordered history; total is the number of rows the filters match, the same on every row.
create function public.admin_discord_deliveries(p_kind text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(kind text, title text, status text, scheduled_for timestamp with time zone, next_attempt_at timestamp with time zone, sent_at timestamp with time zone, attempts integer, last_error text, channel_id text, message_id text, total bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  if (p_kind is not null and p_kind not in ('shows', 'presales', 'releases'))
     or (p_status is not null and p_status not in ('pending', 'claiming', 'sent', 'failed', 'uncertain', 'cancelled')) then
    raise exception 'Invalid filter' using errcode = '22023';
  end if;
  return query
    with ledger as (
      select 'presales'::text as kind, coalesce(s.title, p.title) || ' (' || d.kind || ')' as title, d.status, d.scheduled_for,
             d.next_attempt_at, d.sent_at, d.attempts, d.last_error, d.channel_id, d.message_id, d.id
        from public.presale_deliveries d
        join public.presales p on p.id = d.presale_id
        left join public.shows s on s.id = p.show_id
      union all
      select 'shows', coalesce(s.title, 'Deleted show'), j.status, j.scheduled_for, j.next_attempt_at, j.sent_at, j.attempts,
             j.last_error, j.channel_id, j.message_id, j.id
        from public.show_announcement_jobs j
        left join public.shows s on s.id = j.show_id
      union all
      select 'releases', coalesce(r.name, d.release_spotify_id), d.status, coalesce(d.claimed_at, d.posted_at),
             d.next_attempt_at, coalesce(d.sent_at, case when d.status = 'sent' then d.posted_at end), d.attempts,
             d.last_error, d.channel_id, d.message_id, d.id
        from public.discord_release_posts d
        left join public.releases r on r.spotify_id = d.release_spotify_id
    ),
    filtered as (
      select l.*, count(*) over () as total
        from ledger l
       where (p_kind is null or l.kind = p_kind) and (p_status is null or l.status = p_status)
    )
    select f.kind, f.title, f.status, f.scheduled_for, f.next_attempt_at, f.sent_at, f.attempts, f.last_error, f.channel_id,
           f.message_id, f.total
      from filtered f
      order by f.scheduled_for desc nulls last, f.id
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
      offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;

-- 20261217140300: {server: {guild_id, time_zone, updated_at} | null,
--  destinations: {shows|presales|releases|birthdays: {channel_id, role_id, announce_from, time_zone, resolved_channel_id, updated_at}},
--  bots: {shows|presales|releases: {last_claim_at, pending, claiming, sent, failed, uncertain, cancelled}}}
create function public.admin_discord_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  with kinds (kind) as (values ('shows'), ('presales'), ('releases'), ('birthdays')),
  ledger (kind, status) as (
    select 'shows', j.status from public.show_announcement_jobs j
    union all select 'presales', d.status from public.presale_deliveries d
    union all select 'releases', r.status from public.discord_release_posts r
  )
  select jsonb_build_object(
      'server', (select jsonb_build_object('guild_id', s.guild_id, 'time_zone', s.time_zone, 'updated_at', s.updated_at)
                   from private.discord_server s),
      'destinations', jsonb_object_agg(k.kind, jsonb_build_object(
        'channel_id', d.channel_id, 'role_id', d.role_id, 'announce_from', d.announce_from, 'time_zone', d.time_zone,
        'resolved_channel_id', (select t.channel_id from private.discord_destination(k.kind) t),
        'updated_at', d.updated_at)),
      'bots', jsonb_object_agg(k.kind, jsonb_build_object(
        'last_claim_at', a.last_claim_at,
        'pending', (select count(*) from ledger x where x.kind = k.kind and x.status = 'pending'),
        'claiming', (select count(*) from ledger x where x.kind = k.kind and x.status = 'claiming'),
        'sent', (select count(*) from ledger x where x.kind = k.kind and x.status = 'sent'),
        'failed', (select count(*) from ledger x where x.kind = k.kind and x.status = 'failed'),
        'uncertain', (select count(*) from ledger x where x.kind = k.kind and x.status = 'uncertain'),
        'cancelled', (select count(*) from ledger x where x.kind = k.kind and x.status = 'cancelled')))
        filter (where k.kind <> 'birthdays'))
    into v_result
    from kinds k
    left join private.discord_destinations d on d.kind = k.kind
    left join private.discord_activity a on a.kind = k.kind;
  return v_result;
end;
$function$;

-- 20261231140000: Administrators see how many members opened each guide, never who. A count under five is not shown as a number.
create function public.admin_explore_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read Explore counts.';
  end if;
  return jsonb_build_object(
    'members', (select count(*)::integer from public.profiles),
    'guides', coalesce((
      select jsonb_agg(jsonb_build_object('key', c.guide_key, 'revision', c.revision, 'members', case when c.n >= 5 then c.n else null end) order by c.guide_key)
        from (select e.guide_key, e.revision, count(*)::integer as n from public.explore_progress e group by e.guide_key, e.revision) c), '[]'::jsonb));
end;
$function$;

create function public.admin_history_association_preview(p_user uuid, p_identity_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can associate historical records.';
  end if;
  v_plan := private.history_association_plan(p_user, p_identity_ids);
  if v_plan ->> 'status' <> 'ok' then return v_plan; end if;
  return v_plan || jsonb_build_object('digest', encode(sha256(convert_to(v_plan::text, 'UTF8')), 'hex'));
end;
$function$;

create function public.admin_member_history(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can see historical associations.';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    return jsonb_build_object('status', 'not_a_member');
  end if;
  return jsonb_build_object('status', 'ok', 'identities', coalesce((
    select jsonb_agg(private.history_identity_state(p_user, li.id) order by li.legacy_name collate "C")
      from public.legacy_identities li where li.user_id = p_user), '[]'::jsonb));
end;
$function$;

create function public.admin_member_removal_preview(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb;
  v_blocked text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can remove a member.';
  end if;
  v_plan := private.member_removal_plan(p_user);
  if v_plan ->> 'status' <> 'ok' then
    return v_plan;
  end if;
  v_blocked := case
    when p_user = (select auth.uid()) then 'self'
    when (v_plan ->> 'is_admin')::boolean
         and not exists (select 1 from public.app_admins a where a.user_id <> p_user) then 'last_admin'
  end;
  return v_plan || jsonb_build_object('digest', private.member_removal_digest(v_plan), 'blocked', v_blocked);
end;
$function$;

-- 20261222110000: p_expected: the digest of the preview the administrator confirmed. p_resolution: for each differing profile, which artist's
-- profile the kept artist holds: {"spotify": "target"|"source", "apple_music": ..., "soundcloud": ...}.
-- 20261230100000: A new reference to artists must be handled by the merge (the integration guard in tests/db/features/artist-merge-database.mjs).
-- This is the 20261222110000 definition, unchanged, plus step 3b: bucket list entries move to the kept artist, one per member. Its
-- grants are kept by CREATE OR REPLACE.
-- 20261231100000: A new reference to artists must be handled by the merge (the integration guard in tests/db/features/artist-merge-database.mjs).
-- This is the 20261230100000 definition, unchanged, plus step 3c. Its grants are kept by CREATE OR REPLACE.
create function public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb;
  v_s public.artists;
  v_t public.artists;
  v_conflict jsonb;
  v_choice text;
  v_spotify_id text;
  v_spotify_url text;
  v_apple_id text;
  v_apple_url text;
  v_soundcloud text;
  v_image text;
  v_dropped jsonb;
  v_show_ids uuid[];
  v_entries integer;
  v_releases integer;
  v_follow record;
  v_target_follow public.discord_artist_follows;
  v_followers_merged integer := 0;
  v_discord_merged integer := 0;
  v_lost_ids text[] := '{}';
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge artists.';
  end if;
  if p_expected is null or p_expected !~ '^[0-9a-f]{32}$' or p_resolution is null or jsonb_typeof(p_resolution) <> 'object' then
    raise exception using errcode = '22023', message = 'Invalid merge request.';
  end if;
  if p_source is null or p_target is null or p_source = p_target then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- One merge at a time; both rows in a fixed order so two opposite merges cannot deadlock.
  perform pg_advisory_xact_lock(hashtext('public.artists.merge'));
  perform 1 from public.artists a where a.id in (p_source, p_target) order by a.id for update;
  v_plan := private.artist_merge_plan(p_source, p_target);
  if v_plan ->> 'status' <> 'ready' then
    return jsonb_build_object('status', v_plan ->> 'status');
  end if;
  if v_plan ->> 'digest' <> p_expected then
    return jsonb_build_object('status', 'stale', 'plan', v_plan);
  end if;
  if jsonb_array_length(v_plan -> 'shared_shows') > 0 then
    return jsonb_build_object('status', 'blocked', 'reason', 'shared_shows', 'plan', v_plan);
  end if;

  select * into v_s from public.artists a where a.id = p_source;
  select * into v_t from public.artists a where a.id = p_target;

  -- The profiles the kept artist will hold. A difference needs an explicit choice.
  v_spotify_id := v_t.spotify_id; v_spotify_url := v_t.spotify_url;
  v_apple_id := v_t.apple_music_artist_id; v_apple_url := v_t.apple_music_url;
  v_soundcloud := v_t.soundcloud_url;
  for v_conflict in select * from jsonb_array_elements(v_plan -> 'profile_conflicts') loop
    v_choice := p_resolution ->> (v_conflict ->> 'field');
    if v_choice is null or v_choice not in ('source', 'target') then
      return jsonb_build_object('status', 'unresolved', 'field', v_conflict ->> 'field', 'plan', v_plan);
    end if;
  end loop;
  v_choice := p_resolution ->> 'spotify';
  if v_t.spotify_id is null then v_spotify_id := v_s.spotify_id; v_spotify_url := v_s.spotify_url;
  elsif v_s.spotify_id is not null and v_s.spotify_id <> v_t.spotify_id and v_choice = 'source' then v_spotify_id := v_s.spotify_id; v_spotify_url := v_s.spotify_url; end if;
  v_choice := p_resolution ->> 'apple_music';
  if v_t.apple_music_artist_id is null then v_apple_id := v_s.apple_music_artist_id; v_apple_url := v_s.apple_music_url;
  elsif v_s.apple_music_artist_id is not null and v_s.apple_music_artist_id <> v_t.apple_music_artist_id and v_choice = 'source' then v_apple_id := v_s.apple_music_artist_id; v_apple_url := v_s.apple_music_url; end if;
  v_choice := p_resolution ->> 'soundcloud';
  if v_t.soundcloud_url is null then v_soundcloud := v_s.soundcloud_url;
  elsif v_s.soundcloud_url is not null and v_s.soundcloud_url <> v_t.soundcloud_url and v_choice = 'source' then v_soundcloud := v_s.soundcloud_url; end if;
  v_image := coalesce(v_t.image_url, v_s.image_url);

  -- Profiles that are dropped are recorded, never silently lost.
  v_dropped := coalesce(v_plan -> 'dropped', '{}'::jsonb);
  if v_s.spotify_id is not null and v_spotify_id is distinct from v_s.spotify_id then
    v_dropped := v_dropped || jsonb_build_object('spotify_id', v_s.spotify_id); v_lost_ids := v_lost_ids || v_s.spotify_id;
  end if;
  if v_t.spotify_id is not null and v_spotify_id is distinct from v_t.spotify_id then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_spotify_id', v_t.spotify_id); v_lost_ids := v_lost_ids || v_t.spotify_id;
  end if;
  if v_s.apple_music_artist_id is not null and v_apple_id is distinct from v_s.apple_music_artist_id then
    v_dropped := v_dropped || jsonb_build_object('apple_music_artist_id', v_s.apple_music_artist_id);
  end if;
  if v_t.apple_music_artist_id is not null and v_apple_id is distinct from v_t.apple_music_artist_id then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_apple_music_artist_id', v_t.apple_music_artist_id);
  end if;
  if v_s.soundcloud_url is not null and v_soundcloud is distinct from v_s.soundcloud_url then
    v_dropped := v_dropped || jsonb_build_object('soundcloud_url', v_s.soundcloud_url);
  end if;
  if v_t.soundcloud_url is not null and v_soundcloud is distinct from v_t.soundcloud_url then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_soundcloud_url', v_t.soundcloud_url);
  end if;

  -- A secret achievement is tied to a Spotify profile: it must still belong to an artist after the merge.
  if cardinality(v_lost_ids) > 0 and exists (select 1 from public.secret_badge_definitions d where d.spotify_id = any (v_lost_ids)) then
    return jsonb_build_object('status', 'blocked', 'reason', 'secret_achievement', 'plan', v_plan);
  end if;

  -- 1. Lineups (every show, recycled ones included) and the saved lineup copy of each.
  select coalesce(array_agg(distinct l.show_id), '{}') into v_show_ids from public.show_lineup l where l.artist_id = p_source;
  update public.show_lineup l set artist_id = p_target where l.artist_id = p_source;
  get diagnostics v_entries = row_count;
  update public.shows s set lineup_revision = s.lineup_revision + 1,
    show_artists = (
      select coalesce(jsonb_agg(case when jsonb_typeof(e.value) = 'object' and e.value ->> 'artist_id' = p_source::text
                                     then e.value || jsonb_build_object('artist_id', p_target, 'spotify_id', coalesce(v_spotify_id, ''), 'spotify_url', coalesce(v_spotify_url, ''))
                                          || case when v_image is not null then jsonb_build_object('image_url', v_image) else '{}'::jsonb end
                                     else e.value end order by e.ord), '[]'::jsonb)
        from jsonb_array_elements(s.show_artists) with ordinality e(value, ord))
   where s.id = any (v_show_ids) and jsonb_typeof(s.show_artists) = 'array';

  -- 2. Releases and merchandise.
  update public.releases r set artist_id = p_target where r.artist_id = p_source;
  get diagnostics v_releases = row_count;
  update public.merch_items m set artist_id = p_target where m.artist_id = p_source;

  -- 3. Members' follows: one follow each, with the earlier date.
  for v_follow in select u.id, u.user_id, u.legacy_user_name, u.added_at from public.user_artists u where u.artist_id = p_source order by u.id loop
    if exists (select 1 from public.user_artists t where t.artist_id = p_target
                and ((v_follow.user_id is not null and t.user_id = v_follow.user_id)
                     or (v_follow.legacy_user_name is not null and t.legacy_user_name = v_follow.legacy_user_name))) then
      update public.user_artists t set added_at = least(t.added_at, v_follow.added_at)
       where t.artist_id = p_target
         and ((v_follow.user_id is not null and t.user_id = v_follow.user_id)
              or (v_follow.legacy_user_name is not null and t.legacy_user_name = v_follow.legacy_user_name));
      delete from public.user_artists u where u.id = v_follow.id;
      v_followers_merged := v_followers_merged + 1;
    else
      update public.user_artists u set artist_id = p_target where u.id = v_follow.id;
    end if;
  end loop;

  -- 3b. Bucket lists (WS-G, MIG-092): one entry per member, the earlier date, alerts on if either entry had them. Private rows are
  -- never read or reported here beyond this merge of the member's own two entries.
  -- Earlier listings (MIG-107) move as they are. Where the member listed either artist again after seeing them, the two entries are not
  -- one listing with the earlier date: the earlier one is closed at the later one's date, so neither the night it holds nor the wish to
  -- see them again is lost.
  insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at)
  select t.user_id, p_target, least(t.created_at, s.created_at), greatest(t.created_at, s.created_at)
    from public.artist_bucket_list s
    join public.artist_bucket_list t on t.user_id = s.user_id and t.artist_id = p_target
   where s.artist_id = p_source and s.created_at <> t.created_at
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_list t set created_at = greatest(t.created_at, s.created_at)
    from public.artist_bucket_list s
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_list s set created_at = t.created_at
    from public.artist_bucket_list t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id and s.created_at < t.created_at
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_history h set artist_id = p_target where h.artist_id = p_source;
  update public.artist_bucket_list t set alerts = t.alerts or s.alerts, created_at = least(t.created_at, s.created_at)
    from public.artist_bucket_list s
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  delete from public.artist_bucket_list s using public.artist_bucket_list t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  update public.artist_bucket_list b set artist_id = p_target where b.artist_id = p_source;

  -- 3c. Goals (WS-J, MIG-093): a member's goal about the removed artist moves to the kept artist; when the member already has the same goal
  -- for the kept artist, the removed artist's copy is dropped. Private rows are never read or reported here beyond this repointing.
  delete from public.member_goals s using public.member_goals t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id and t.kind = s.kind
     and t.period_kind = s.period_kind and t.period_start is not distinct from s.period_start and t.period_end is not distinct from s.period_end;
  update public.member_goals g set artist_id = p_target where g.artist_id = p_source;

  -- 4. Discord follows: a channel that follows both keeps the target's row, the later posted marker and every release type.
  for v_follow in select f.* from public.discord_artist_follows f where f.artist_id = p_source order by f.id loop
    select * into v_target_follow from public.discord_artist_follows t
     where t.artist_id = p_target and t.guild_id is not distinct from v_follow.guild_id and t.channel_id is not distinct from v_follow.channel_id;
    if found then
      update public.discord_artist_follows t set
        notify_types = (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(t.notify_types, '{}') || coalesce(v_follow.notify_types, '{}')) x),
        is_paused = coalesce(t.is_paused, false) and coalesce(v_follow.is_paused, false),
        latest_posted_release_date = case when v_follow.latest_posted_release_date is not null
                                           and (t.latest_posted_release_date is null or v_follow.latest_posted_release_date > t.latest_posted_release_date)
                                          then v_follow.latest_posted_release_date else t.latest_posted_release_date end,
        latest_posted_release_spotify_id = case when v_follow.latest_posted_release_date is not null
                                                 and (t.latest_posted_release_date is null or v_follow.latest_posted_release_date > t.latest_posted_release_date)
                                                then v_follow.latest_posted_release_spotify_id else t.latest_posted_release_spotify_id end
       where t.id = v_target_follow.id;
      delete from public.discord_artist_follows f where f.id = v_follow.id;
      v_discord_merged := v_discord_merged + 1;
    else
      update public.discord_artist_follows f set artist_id = p_target where f.id = v_follow.id;
    end if;
  end loop;

  -- 5. Old addresses of the source open the target.
  update public.entity_slugs es set entity_id = p_target where es.entity_type = 'artist' and es.entity_id = p_source;

  -- 6. The audit note (before the source disappears, so its name is recorded), then the source goes: nothing references it now.
  perform private.audit_artist_note(p_target, jsonb_build_object(
    'merged_artist', jsonb_build_object('to', v_s.artist_name || coalesce(' (' || v_s.disambiguation || ')', '')),
    'merged_entries', jsonb_build_object('to', v_entries),
    'merged_shows', jsonb_build_object('to', cardinality(v_show_ids)),
    'merged_releases', jsonb_build_object('to', v_releases))
    || case when v_dropped <> '{}'::jsonb then jsonb_build_object('merge_dropped', jsonb_build_object('to', v_dropped)) else '{}'::jsonb end);
  delete from public.artists a where a.id = p_source;

  -- 7. The kept artist takes the chosen profiles (the removed artist's unique values are free now), keeps tracking on if either had it.
  update public.artists a set
    spotify_id = v_spotify_id, spotify_url = v_spotify_url,
    apple_music_artist_id = v_apple_id, apple_music_url = v_apple_url,
    soundcloud_url = v_soundcloud, image_url = v_image,
    is_active = case when coalesce(a.is_active, false) or coalesce(v_s.is_active, false) then true else a.is_active end
   where a.id = p_target;

  return jsonb_build_object('status', 'merged', 'target', p_target, 'entries_moved', v_entries, 'shows_affected', cardinality(v_show_ids),
    'releases_moved', v_releases, 'followers_combined', v_followers_merged, 'discord_follows_combined', v_discord_merged,
    'dropped', v_dropped);
end;
$function$;

-- 20261220100000: Administrators: what the push channel and the scheduled jobs did in the last 7 days, without any member or content.
create function public.admin_notification_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_member()) or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the notification summary.';
  end if;
  return jsonb_build_object(
    'deliveries', (select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb)
                     from (select d.status, count(*) n from public.notification_deliveries d where d.created_at > now() - interval '7 days' group by d.status) x),
    'errors', (select coalesce(jsonb_object_agg(x.error_code, x.n), '{}'::jsonb)
                 from (select d.error_code, count(*) n from public.notification_deliveries d
                        where d.created_at > now() - interval '7 days' and d.error_code is not null group by d.error_code) x),
    'members_reached', (select count(distinct d.user_id) from public.notification_deliveries d
                         where d.status = 'sent' and d.created_at > now() - interval '7 days'),
    'runs', (select coalesce(jsonb_agg(jsonb_build_object('job', r.job, 'status', r.status, 'started_at', r.started_at,
                                                          'finished_at', r.finished_at, 'error_code', r.error_code, 'summary', r.summary)
                                       order by r.started_at desc), '[]'::jsonb)
               from (select * from public.job_runs j order by j.started_at desc limit 10) r)
  );
end;
$function$;
comment on function public.admin_notification_summary() is
  'Administrators: push outcomes and recent job runs of the last 7 days, no members and no content. SECURITY INVOKER: administrator-only RLS decides.';

-- 20261222100000: The recycling bin, newest first. p: { q, offset, limit (1..100) }.
create function public.admin_recycled_shows(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_offset integer;
  v_limit integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage the recycling bin.';
  end if;
  begin
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid request.';
  end;
  return (
    with bin as (
      select s.* from public.shows s
       where s.recycled_at is not null
         and (v_like is null or lower(s.title) like v_like or lower(s.venue) like v_like or lower(s.city) like v_like)
    ), page as (
      select b.* from bin b order by b.recycled_at desc, b.id limit v_limit offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from bin), 'offset', v_offset, 'limit', v_limit,
      'shows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'title', pg.title, 'date_time', pg.date_time, 'venue', pg.venue, 'city', pg.city,
          'upcoming', pg.date_time >= now(), 'recycled_at', pg.recycled_at, 'recycle_note', pg.recycle_note,
          'recycled_by', (select jsonb_build_object('name', p2.display_name, 'username', p2.username) from public.profiles p2 where p2.id = pg.recycled_by),
          'lineup', coalesce((select jsonb_agg(coalesce(a.artist_name, l.billed_name) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 6) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'rsvps', d.rsvps, 'going', d.going, 'expenses', d.expenses, 'ticket_records', d.ticket_records,
          'attendance_selections', d.attendance_selections, 'guests', d.guests, 'companion_records', d.companion_records,
          'presales', d.presales, 'merchandise_links', d.merchandise_links,
          'possible_duplicate', exists (select 1 from public.shows o
              where o.id <> pg.id and o.recycled_at is null and lower(btrim(o.title)) = lower(btrim(pg.title))
                and (o.date_time at time zone 'America/New_York')::date = (pg.date_time at time zone 'America/New_York')::date))
        order by pg.recycled_at desc, pg.id)
        from page pg join private.show_dependency_counts((select coalesce(array_agg(x.id), '{}') from page x)) d on d.show_id = pg.id), '[]'::jsonb)));
end;
$function$;

-- The Release Management directory: filtered, sorted and paged in the database.
-- p_filter: search (title or credited artist), status (all, linked, automatic, manual, unmatched, failed, not_searched,
-- disabled), sort (newest, oldest, title, artist, searched), offset (0+), limit (1 to 100); release_id narrows the answer
-- to one release (the row read back after a change).
create function public.admin_release_apple_music(p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_search text := nullif(btrim(coalesce(p_filter ->> 'search', '')), '');
  v_status text := coalesce(nullif(p_filter ->> 'status', ''), 'all');
  v_sort text := coalesce(nullif(p_filter ->> 'sort', ''), 'newest');
  v_offset integer := greatest(0, coalesce((p_filter ->> 'offset')::integer, 0));
  v_limit integer := least(100, greatest(1, coalesce((p_filter ->> 'limit')::integer, 50)));
  v_release uuid := nullif(p_filter ->> 'release_id', '')::uuid;
  v_pattern text;
  v_total integer;
  v_rows jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage releases.';
  end if;
  if v_status not in ('all', 'linked', 'automatic', 'manual', 'unmatched', 'failed', 'not_searched', 'disabled')
     or v_sort not in ('newest', 'oldest', 'title', 'artist', 'searched') or char_length(coalesce(v_search, '')) > 100 then
    raise exception using errcode = '22023', message = 'Unknown filter.';
  end if;
  v_pattern := '%' || regexp_replace(coalesce(v_search, ''), '([\\%_])', '\\\1', 'g') || '%';

  with base as (
    select r.id, r.name, r.release_type, r.release_date, r.total_tracks, r.image_url, r.spotify_url, r.artists, r.created_at,
           r.apple_music_id, r.apple_music_url, r.apple_music_kind,
           s.link_method, coalesce(s.search_disabled, false) as search_disabled, s.searched_at, s.search_outcome, s.next_search_at,
           a.id as artist_id, a.artist_name, a.slug as artist_slug,
           coalesce((select string_agg(e ->> 'name', ', ' order by e.ordinality)
                       from jsonb_array_elements(case when jsonb_typeof(r.artists) = 'array' then r.artists else '[]'::jsonb end)
                            with ordinality e(e, ordinality)), a.artist_name, '') as credit_names,
           private.release_apple_music_status(r.apple_music_id, s.link_method, s.search_disabled, s.search_outcome) as status
      from public.releases r
      left join private.release_apple_music s on s.release_id = r.id
      left join public.artists a on a.id = r.artist_id
  ), filtered as (
    select b.* from base b
     where (v_search is null or b.name ilike v_pattern or b.credit_names ilike v_pattern)
       and (v_release is null or b.id = v_release)
       and case v_status
             when 'all' then true
             when 'linked' then b.apple_music_id is not null
             when 'disabled' then b.search_disabled
             else b.status = v_status end
  )
  select count(*)::integer,
         coalesce((select jsonb_agg((to_jsonb(p) - 'credit_names' - 'artists' - 'rn') || jsonb_build_object('credits', p.credit_names)
                                    order by p.rn)
                     from (select f.*, row_number() over (order by
                             case when v_sort = 'newest' then f.release_date end desc nulls last,
                             case when v_sort = 'oldest' then f.release_date end asc nulls last,
                             case when v_sort = 'title' then lower(f.name) end asc,
                             case when v_sort = 'artist' then lower(f.credit_names) end asc,
                             case when v_sort = 'searched' then f.searched_at end desc nulls last,
                             f.release_date desc, f.id) as rn
                             from filtered f) p
                    where p.rn > v_offset and p.rn <= v_offset + v_limit), '[]'::jsonb)
    into v_total, v_rows
    from filtered;

  return jsonb_build_object('releases', v_rows, 'total', v_total, 'offset', v_offset, 'limit', v_limit,
                            'counts', private.release_apple_music_counts(clock_timestamp()));
end;
$function$;

create function public.admin_release_history(p_user uuid, p_identity uuid, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_state jsonb;
  v_name  text;
  v_from  text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can release historical records.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || p_user::text, 0));
  perform 1 from auth.users u where u.id = p_user for update;
  perform 1 from public.profiles p where p.id = p_user for update;
  select li.legacy_name into v_name from public.legacy_identities li where li.id = p_identity and li.user_id = p_user for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'That identity is not associated with this account.', hint = 'not_associated';
  end if;
  -- Award writers hold the achievement epoch until they commit: wait for any in flight before judging what was derived.
  perform 1 from private.badge_input_epoch where singleton for update;

  v_state := private.history_identity_state(p_user, p_identity);
  if v_state ->> 'blocker' is not null then
    raise exception using errcode = '23503', message = 'These records can no longer be released automatically.', hint = v_state ->> 'blocker';
  end if;
  if p_digest is distinct from (v_state ->> 'digest') then
    raise exception using errcode = 'PT409', message = 'The records changed after you opened them. Review them again.', hint = 'stale';
  end if;
  v_from := v_state ->> 'authority';

  update public.rsvps set user_id = null where user_id = p_user and name = v_name;
  update public.show_costs set user_id = null where user_id = p_user and legacy_user_name = v_name;
  update public.merch_items set user_id = null where user_id = p_user and legacy_user_name = v_name;
  update public.user_badges set user_id = null where user_id = p_user and legacy_user_name = v_name;
  update public.user_artists set user_id = null where user_id = p_user and legacy_user_name = v_name;
  update public.legacy_identities set user_id = null, claimed_at = null, claimed_via_invitation_id = null where id = p_identity;
  insert into private.history_releases (user_id, legacy_identity_id, released_by)
    values (p_user, p_identity, (select auth.uid()))
    on conflict (user_id, legacy_identity_id) do update set released_by = excluded.released_by, released_at = now();
  perform private.audit_history(array[p_identity], p_user, v_from, null);

  return jsonb_build_object('status', 'released', 'records', v_state -> 'records');
end;
$function$;

create function public.admin_remove_member(p_user uuid, p_confirm text, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_avatar text;
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can remove a member.';
  end if;
  -- One removal at a time, so two administrators can never remove each other and leave none. Authorization is checked again
  -- after the wait, because the previous removal may have been this actor.
  perform pg_advisory_xact_lock(hashtextextended('show_tracker.member_removal', 0));
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can remove a member.';
  end if;

  if p_user is null then
    raise exception using errcode = 'P0002', message = 'Member not found.', hint = 'not_found';
  end if;
  if p_user = v_actor then
    raise exception using errcode = '23503', message = 'You cannot remove your own account.', hint = 'self';
  end if;
  -- Locks in the documented order (section 4); everything below, the plan included, is read after them.
  perform private.lock_member_for_removal(p_user);

  select p.avatar_url into v_avatar from public.profiles p where p.id = p_user;
  v_result := private.remove_member_data(p_user, v_actor, p_confirm, p_digest);

  perform set_config('show_tracker.member_removal', p_user::text, true);
  delete from auth.users where id = p_user;
  if not found then
    raise exception using errcode = 'PT409', hint = 'stale', message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
  perform set_config('show_tracker.member_removal', '', true);

  return (v_result - 'status' - 'confirm_with' - 'has_username') || jsonb_build_object('status', 'removed', 'profile_photo_url', v_avatar);
end;
$function$;

create function public.admin_seed_legacy_identities()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.seed_legacy_identities();
$function$;

-- 20261217140300: Sets one destination; a null channel or role clears it. announce_from (releases only) is today in New York when releases are
-- first given a channel, unless a later date is given; it is kept from then on. p_time_zone is for birthdays only, which take
-- no role; null means the server's time zone.
create function public.admin_set_discord_destination(p_kind text, p_channel_id text, p_role_id text, p_announce_from date DEFAULT NULL::date, p_time_zone text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'America/New_York')::date;
  v_from date;
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
  v_before jsonb;
  v_after jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('shows', 'presales', 'releases', 'birthdays')
     or (p_kind = 'birthdays' and p_role_id is not null)
     or (p_kind <> 'birthdays' and v_zone is not null)
     or (p_channel_id is not null and p_channel_id !~ '^[0-9]{15,25}$')
     or (p_role_id is not null and p_role_id !~ '^[0-9]{15,25}$')
     or (p_announce_from is not null and p_kind <> 'releases') then
    raise exception 'Invalid destination' using errcode = '22023';
  end if;
  if v_zone is not null then
    perform private.require_time_zone(v_zone);
  end if;
  select d.announce_from,
         jsonb_build_object('channel_id', d.channel_id, 'role_id', d.role_id, 'announce_from', d.announce_from::text, 'time_zone', d.time_zone)
    into v_from, v_before
    from private.discord_destinations d where d.kind = p_kind for update;
  if p_announce_from is not null and p_announce_from < v_today and p_announce_from is distinct from v_from then
    raise exception 'Releases are announced from today or later' using errcode = '22023';
  end if;
  if p_kind = 'releases' then
    v_from := coalesce(p_announce_from, v_from, case when p_channel_id is not null then v_today end);
  end if;
  insert into private.discord_destinations (kind, channel_id, role_id, announce_from, time_zone, updated_by)
    values (p_kind, p_channel_id, p_role_id, v_from, v_zone, v_user)
    on conflict (kind) do update
      set channel_id = excluded.channel_id, role_id = excluded.role_id, announce_from = excluded.announce_from,
          time_zone = excluded.time_zone, updated_by = v_user, updated_at = now();
  v_after := jsonb_build_object('channel_id', p_channel_id, 'role_id', p_role_id, 'announce_from', v_from::text, 'time_zone', v_zone);
  perform private.audit_discord_configuration(
    case p_kind when 'shows' then '00000000-0000-4000-8000-000000003171'::uuid when 'presales' then '00000000-0000-4000-8000-000000003172'::uuid
                when 'releases' then '00000000-0000-4000-8000-000000003173'::uuid else '00000000-0000-4000-8000-000000003174'::uuid end,
    'Discord ' || p_kind || ' destination', v_before, v_after);
end;
$function$;

-- 20261217140300: Sets the one authorized server. A null time zone keeps the current one (America/New_York on the first set). Nothing is
-- imported from the old bot's settings.
create function public.admin_set_discord_server(p_guild_id text, p_time_zone text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
  v_before jsonb;
  v_after jsonb;
begin
  if not (select private.is_admin()) then
    raise exception 'Only administrators can manage Discord' using errcode = '42501';
  end if;
  if p_guild_id is null or p_guild_id !~ '^[0-9]{15,25}$' then
    raise exception 'Invalid server' using errcode = '22023';
  end if;
  if v_zone is not null then
    perform private.require_time_zone(v_zone);
  end if;
  select jsonb_build_object('guild_id', s.guild_id, 'time_zone', s.time_zone) into v_before
    from private.discord_server s for update;
  insert into private.discord_server as s (guild_id, time_zone, updated_by)
    values (p_guild_id, coalesce(v_zone, 'America/New_York'), v_user)
    on conflict (singleton) do update
      set guild_id = excluded.guild_id, time_zone = coalesce(v_zone, s.time_zone), updated_by = v_user, updated_at = now();
  select jsonb_build_object('guild_id', s.guild_id, 'time_zone', s.time_zone) into v_after from private.discord_server s;
  perform private.audit_discord_configuration('00000000-0000-4000-8000-000000003170', 'Discord server', v_before, v_after);
end;
$function$;

-- Shows. p: { q, when: all|upcoming|past, year, venue_id, artist_id, group_id, flag: no_poster|no_lineup|no_headliner|
-- unlinked|no_venue|time, sort: date_desc|date_asc|title|venue|added, offset, limit (1..100) }.
-- 20261222100000: The directory (SECURITY INVOKER) already hides recycled shows through row-level security. New flag: the saved lineup and its
-- copy on the show differ in size (the Data Management finding "Lineup copies out of step", FT-0239).
create function public.admin_show_directory(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_when text := coalesce(p ->> 'when', 'all');
  v_year integer;
  v_venue uuid;
  v_artist uuid;
  v_group uuid;
  v_flag text := p ->> 'flag';
  v_sort text := coalesce(p ->> 'sort', 'date_desc');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage shows.';
  end if;
  begin
    v_year := nullif(p ->> 'year', '')::integer;
    v_venue := nullif(p ->> 'venue_id', '')::uuid;
    v_artist := nullif(p ->> 'artist_id', '')::uuid;
    v_group := nullif(p ->> 'group_id', '')::uuid;
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end;
  if v_when not in ('all', 'upcoming', 'past') or v_sort not in ('date_desc', 'date_asc', 'title', 'venue', 'added')
     or (v_flag is not null and v_flag not in ('no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time', 'mirror', 'placeholder')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with base as (
      select s.id, s.slug, s.title, s.date_time, s.time_local, s.venue, s.city, s.venue_id, s.poster_url, s.series_id,
             s.created_at,
             (select count(*) from public.show_lineup l where l.show_id = s.id)::integer as lineup_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.billing = 'Headliner')::integer as headliner_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.artist_id is null)::integer as unlinked_count,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror_count
        from public.shows s
       where (v_when = 'all' or (v_when = 'upcoming' and s.date_time >= v_now) or (v_when = 'past' and s.date_time < v_now))
         and (v_year is null or extract(year from s.date_time at time zone 'America/New_York')::integer = v_year)
         and (v_venue is null or s.venue_id = v_venue)
         and (v_group is null or s.series_id = v_group)
         and (v_artist is null or exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = v_artist))
         and (v_like is null
              or lower(s.title) like v_like or lower(s.venue) like v_like or lower(s.city) like v_like
              or exists (select 1 from public.venues v where v.id = s.venue_id and lower(v.name) like v_like)
              or exists (select 1 from public.venue_aliases al where al.venue_id = s.venue_id and lower(al.alias) like v_like)
              or exists (select 1 from public.show_series g where g.id = s.series_id and lower(g.name) like v_like)
              or exists (select 1 from public.show_lineup l left join public.artists a on a.id = l.artist_id
                          where l.show_id = s.id and (lower(l.billed_name) like v_like or lower(a.artist_name) like v_like)))
    ), filtered as (
      select * from base b
       where v_flag is null
          or (v_flag = 'no_poster' and b.poster_url is null)
          or (v_flag = 'no_lineup' and b.lineup_count = 0)
          or (v_flag = 'no_headliner' and b.lineup_count > 0 and b.headliner_count = 0)
          or (v_flag = 'unlinked' and b.unlinked_count > 0)
          or (v_flag = 'no_venue' and b.venue_id is null)
          or (v_flag = 'time' and b.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$')
          or (v_flag = 'mirror' and b.lineup_count <> b.mirror_count)
          or (v_flag = 'placeholder' and b.venue_id is null and private.is_placeholder_venue(b.venue))
    ), page as (
      select o.* from (
        select f.*, row_number() over (order by
                 case when v_sort = 'date_asc' then f.date_time end asc,
                 case when v_sort = 'date_desc' then f.date_time end desc,
                 case when v_sort = 'title' then lower(f.title) end asc,
                 case when v_sort = 'venue' then lower(f.venue) end asc,
                 case when v_sort = 'added' then f.created_at end desc nulls last,
                 f.date_time desc, f.id) as ord
          from filtered f) o
       where o.ord > v_offset and o.ord <= v_offset + v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from filtered),
      'offset', v_offset, 'limit', v_limit,
      'shows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'title', pg.title, 'date_time', pg.date_time, 'time_local', pg.time_local,
          'venue', pg.venue, 'city', pg.city, 'venue_id', pg.venue_id, 'poster_url', pg.poster_url, 'created_at', pg.created_at,
          'upcoming', pg.date_time >= v_now,
          'venue_identity', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = pg.venue_id),
          'group', (select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) from public.show_series g where g.id = pg.series_id),
          'lineup', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(a.artist_name, l.billed_name), 'billing', l.billing,
                                                                  'artist_id', l.artist_id, 'artist_slug', a.slug) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 12) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'lineup_count', pg.lineup_count, 'headliner_count', pg.headliner_count, 'unlinked_count', pg.unlinked_count,
          'time_irregular', pg.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$')
        order by pg.ord) from page pg), '[]'::jsonb),
      'years', coalesce((select jsonb_agg(y.year order by y.year desc) from (
          select distinct extract(year from s.date_time at time zone 'America/New_York')::integer as year from public.shows s) y), '[]'::jsonb)
    )
  );
end;
$function$;

-- 20261222100000: Preview before recycling: what each live show holds, and what is no longer available.
create function public.admin_show_recycle_preview(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage the recycling bin.';
  end if;
  v_ids := private.recycling_ids(p_ids);
  return jsonb_build_object(
    'shows', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'slug', s.slug, 'title', s.title, 'date_time', s.date_time,
                 'venue', s.venue, 'city', s.city, 'upcoming', s.date_time >= now(),
                 'rsvps', d.rsvps, 'going', d.going, 'expenses', d.expenses, 'ticket_records', d.ticket_records,
                 'attendance_selections', d.attendance_selections, 'guests', d.guests, 'companion_records', d.companion_records,
                 'presales', d.presales, 'merchandise_links', d.merchandise_links) order by s.date_time desc, s.id)
               from public.shows s join private.show_dependency_counts(v_ids) d on d.show_id = s.id
              where s.recycled_at is null), '[]'::jsonb),
    'unavailable', coalesce((select jsonb_agg(x) from unnest(v_ids) x
                              where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is null)), '[]'::jsonb));
end;
$function$;

-- Venues. p: { q, filter: unused|no_address|aliases|duplicates, sort: name|city|shows|upcoming|recent, offset, limit }.
create function public.admin_venue_directory(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_filter text := p ->> 'filter';
  v_sort text := coalesce(p ->> 'sort', 'name');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage venues.';
  end if;
  begin
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end;
  if v_sort not in ('name', 'city', 'shows', 'upcoming', 'recent')
     or (v_filter is not null and v_filter not in ('unused', 'no_address', 'aliases', 'duplicates', 'no_region')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with dup as (
      select distinct unnest(array[d.a, d.b]) as id from private.venue_duplicate_pairs() d
    ), base as (
      select v.id, v.slug, v.name, v.city, v.address, v.image_url, v.created_at, v.region, v.country,
             (select count(*) from public.shows s where s.venue_id = v.id)::integer as show_count,
             (select count(*) from public.shows s where s.venue_id = v.id and s.date_time >= v_now)::integer as upcoming_count,
             (select max(s.date_time) from public.shows s where s.venue_id = v.id) as last_show,
             coalesce((select jsonb_agg(al.alias order by lower(al.alias)) from public.venue_aliases al where al.venue_id = v.id), '[]'::jsonb) as aliases,
             v.id in (select dup.id from dup) as possible_duplicate
        from public.venues v
       where v_like is null or lower(v.name) like v_like or lower(v.city) like v_like or lower(coalesce(v.address, '')) like v_like
          or exists (select 1 from public.venue_aliases al where al.venue_id = v.id and lower(al.alias) like v_like)
    ), filtered as (
      select * from base b
       where v_filter is null
          or (v_filter = 'unused' and b.show_count = 0)
          or (v_filter = 'no_address' and b.address is null)
          or (v_filter = 'aliases' and jsonb_array_length(b.aliases) > 0)
          or (v_filter = 'duplicates' and b.possible_duplicate)
          or (v_filter = 'no_region' and (b.region is null or b.country is null))
    ), page as (
      select o.* from (
        select f.*, row_number() over (order by
                 case when v_sort = 'city' then lower(f.city) end asc,
                 case when v_sort = 'shows' then f.show_count end desc,
                 case when v_sort = 'upcoming' then f.upcoming_count end desc,
                 case when v_sort = 'recent' then f.created_at end desc,
                 lower(f.name), lower(f.city), f.id) as ord
          from filtered f) o
       where o.ord > v_offset and o.ord <= v_offset + v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from filtered),
      'offset', v_offset, 'limit', v_limit,
      'venues', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'name', pg.name, 'city', pg.city, 'address', pg.address, 'image_url', pg.image_url,
          'created_at', pg.created_at, 'region', pg.region, 'country', pg.country, 'show_count', pg.show_count, 'upcoming_count', pg.upcoming_count,
          'past_count', pg.show_count - pg.upcoming_count, 'last_show', pg.last_show, 'aliases', pg.aliases,
          'possible_duplicate', pg.possible_duplicate) order by pg.ord)
        from page pg), '[]'::jsonb)
    )
  );
end;
$function$;

create function public.admin_venue_duplicates()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review venues.';
  end if;
  return (
    with p as (select * from private.venue_duplicate_pairs()),
    card as (
      select v.id, jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city, 'address', v.address,
               'aliases', coalesce((select jsonb_agg(al.alias order by lower(al.alias)) from public.venue_aliases al where al.venue_id = v.id), '[]'::jsonb),
               'show_count', (select count(*) from public.shows s where s.venue_id = v.id)) as j
        from public.venues v where v.id in (select p.a from p union select p.b from p)
    )
    select jsonb_build_object(
      'total', (select count(*) from p),
      'pairs', coalesce((select jsonb_agg(jsonb_build_object('a', ca.j, 'b', cb.j, 'reasons', to_jsonb(x.reasons))
                                          order by ca.j ->> 'name', ca.j ->> 'city', x.a, x.b)
                           from (select * from p order by p.a, p.b limit 200) x
                           join card ca on ca.id = x.a join card cb on cb.id = x.b), '[]'::jsonb))
  );
end;
$function$;

-- Starts a run and claims up to p_limit due releases for p_lease_seconds. A scheduled run does nothing while the switch is
-- off; an administrator's run is allowed (a deliberate action). Only one run at a time: another invocation while the lease
-- holds answers "busy". Due: unlinked, not "Don't search", next_search_at reached (or never searched), not claimed. Order:
-- releases discovered in the last 7 days and never searched first, then the rest by when they became due (oldest first:
-- a never-searched release counts from when it was stored), so no retry is starved.
create function public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_settings private.apple_music_release_matching;
  v_run bigint;
  v_items jsonb;
begin
  if p_trigger is null or p_trigger not in ('scheduled', 'administrator')
     or p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception using errcode = '22023', message = 'Invalid worker request.';
  end if;
  select * into v_settings from private.apple_music_release_matching m where m.id for update;
  -- MIG-083: every scheduled call is visible, including the ones that do nothing because the switch is off.
  if p_trigger = 'scheduled' then
    update private.apple_music_release_matching m set scheduler_called_at = v_now where m.id;
  end if;
  if p_trigger = 'scheduled' and not v_settings.enabled then
    return jsonb_build_object('status', 'disabled');
  end if;
  if v_settings.worker_until is not null and v_settings.worker_until > v_now then
    return jsonb_build_object('status', 'busy', 'until', v_settings.worker_until);
  end if;

  insert into private.apple_music_release_runs (trigger, started_by) values (p_trigger, p_started_by) returning id into v_run;
  update private.apple_music_release_matching m set worker_run = v_run, worker_until = v_now + make_interval(secs => p_lease_seconds) where m.id;

  with due as (
    select r.id,
           case when s.searched_at is null and r.created_at >= v_now - interval '7 days' then 0 else 1 end as tier,
           coalesce(s.next_search_at, r.created_at, '-infinity'::timestamptz) as due_at,
           r.release_date
      from public.releases r
      left join private.release_apple_music s on s.release_id = r.id
     where r.apple_music_id is null
       and not coalesce(s.search_disabled, false)
       and (s.next_search_at is null or s.next_search_at <= v_now)
       and (s.claimed_until is null or s.claimed_until <= v_now)
     order by case when s.searched_at is null and r.created_at >= v_now - interval '7 days' then 0 else 1 end,
              coalesce(s.next_search_at, r.created_at, '-infinity'::timestamptz),
              r.release_date desc, r.id
     limit p_limit
       for update of r skip locked
  ), claimed as (
    insert into private.release_apple_music as s (release_id, claim_token, claimed_until)
      select d.id, gen_random_uuid(), v_now + make_interval(secs => p_lease_seconds) from due d
    on conflict (release_id) do update set claim_token = excluded.claim_token, claimed_until = excluded.claimed_until
    returning s.release_id, s.claim_token
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'release_id', r.id, 'claim', c.claim_token, 'name', r.name, 'release_type', r.release_type,
           'release_date', r.release_date, 'total_tracks', r.total_tracks, 'artists', r.artists,
           'artist_name', (select a.artist_name from public.artists a where a.id = r.artist_id),
           'apple_artists', coalesce((select jsonb_agg(distinct a.apple_music_artist_id) from public.artists a
                                       where a.apple_music_artist_id is not null
                                         and (a.id = r.artist_id or (a.spotify_id is not null
                                              and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id))))), '[]'::jsonb))
         order by d.tier, d.due_at, d.release_date desc, r.id), '[]'::jsonb)
    into v_items
    from claimed c join due d on d.id = c.release_id join public.releases r on r.id = c.release_id;

  update private.apple_music_release_runs x set claimed = jsonb_array_length(v_items) where x.id = v_run;
  return jsonb_build_object('status', 'started', 'run', v_run, 'items', v_items);
end;
$function$;

-- Ends a run: releases the claims it did not use (only where they are still its own, without touching any outcome), records
-- the request count and why it stopped, gives up the worker lease and prunes history older than 60 days.
create function public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_released integer := 0;
  v_run private.apple_music_release_runs;
begin
  if p_run is null or p_stop is null or p_stop not in ('done', 'time', 'budget', 'rate_limited', 'error')
     or (p_unprocessed is not null and jsonb_typeof(p_unprocessed) <> 'array') then
    raise exception using errcode = '22023', message = 'Invalid worker summary.';
  end if;
  with mine as (
    select (e ->> 'release_id')::uuid as release_id, (e ->> 'claim')::uuid as claim
      from jsonb_array_elements(coalesce(p_unprocessed, '[]'::jsonb)) e
  ), cleared as (
    update private.release_apple_music s set claim_token = null, claimed_until = null
      from mine m where s.release_id = m.release_id and s.claim_token = m.claim
    returning s.release_id
  )
  select count(*)::integer into v_released from cleared;

  update private.apple_music_release_runs x set finished_at = clock_timestamp(), released = v_released,
         requests = greatest(0, coalesce(p_requests, 0)), stop_reason = p_stop
   where x.id = p_run returning * into v_run;
  update private.apple_music_release_matching m set worker_run = null, worker_until = null where m.id and m.worker_run = p_run;
  delete from private.apple_music_release_runs x where x.started_at < now() - interval '60 days';
  return to_jsonb(v_run);
end;
$function$;

-- Records one result. Written only while the claim is still this run's, the release still exists, is still unlinked and is
-- not "Don't search"; otherwise "stale" and nothing but the claim is cleared. p_outcome: matched (with id, url and kind),
-- unmatched, ambiguous or failed. Returns linked, recorded, stale or invalid.
create function public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text, p_id text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_kind text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_state private.release_apple_music;
  v_current text;
  v_result text;
begin
  if p_outcome is null or p_outcome not in ('matched', 'unmatched', 'ambiguous', 'failed') or p_release_id is null or p_claim is null then
    raise exception using errcode = '22023', message = 'Invalid worker result.';
  end if;
  select r.apple_music_id into v_current from public.releases r where r.id = p_release_id for update;
  if not found then
    v_result := 'stale';
  else
    select * into v_state from private.release_apple_music s where s.release_id = p_release_id for update;
    if v_state.claim_token is distinct from p_claim then
      v_result := 'stale';
    elsif v_current is not null or v_state.search_disabled then
      update private.release_apple_music s set claim_token = null, claimed_until = null where s.release_id = p_release_id;
      v_result := 'stale';
    elsif p_outcome = 'matched' then
      begin
        if p_kind is null or p_kind not in ('album', 'song') or p_id is null or p_url is null then
          raise exception using errcode = '23514';
        end if;
        update public.releases set apple_music_id = p_id, apple_music_url = p_url, apple_music_kind = p_kind where id = p_release_id;
        update private.release_apple_music s set link_method = 'automatic', searched_at = v_now, search_outcome = 'matched',
               failures = 0, next_search_at = null, claim_token = null, claimed_until = null, changed_at = v_now
         where s.release_id = p_release_id;
        v_result := 'linked';
      exception when check_violation then
        update private.release_apple_music s set searched_at = v_now, search_outcome = 'failed', failures = s.failures + 1,
               next_search_at = v_now + interval '6 hours', claim_token = null, claimed_until = null, changed_at = v_now
         where s.release_id = p_release_id;
        v_result := 'invalid';
      end;
    elsif p_outcome = 'failed' then
      update private.release_apple_music s set searched_at = v_now, search_outcome = 'failed', failures = s.failures + 1,
             next_search_at = v_now + least(interval '6 hours', interval '15 minutes' * power(2, least(s.failures, 5))),
             claim_token = null, claimed_until = null, changed_at = v_now
       where s.release_id = p_release_id;
      v_result := 'recorded';
    else
      update private.release_apple_music s set searched_at = v_now, search_outcome = p_outcome, failures = 0,
             next_search_at = v_now + interval '23 hours', claim_token = null, claimed_until = null, changed_at = v_now
       where s.release_id = p_release_id;
      v_result := 'recorded';
    end if;
  end if;

  update private.apple_music_release_runs x set
    linked = x.linked + (v_result = 'linked')::integer,
    unmatched = x.unmatched + (v_result = 'recorded' and p_outcome = 'unmatched')::integer,
    ambiguous = x.ambiguous + (v_result = 'recorded' and p_outcome = 'ambiguous')::integer,
    failed = x.failed + (v_result = 'invalid' or (v_result = 'recorded' and p_outcome = 'failed'))::integer,
    stale = x.stale + (v_result = 'stale')::integer
   where x.id = p_run;
  return v_result;
end;
$function$;

-- Moves awards earned only through a double count out of the active collection. SECURITY DEFINER: user_badges is not
-- writable by any API role and the archive is private. Authorization is the grant (service role only: the server reaches it
-- after verifying the member's session or an operator) plus every check below. Returns the input epoch after the write, for
-- the award call that follows in the same evaluation; null means an input changed and nothing was written.
create function public.archive_double_counted_badges(p_user uuid, p_badge_epoch text, p_identity_ids uuid[], p_items jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_epoch text;
  v_verified integer;
  v_row public.user_badges%rowtype;
  v_item jsonb;
  v_snapshot jsonb;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Badges belong to members only.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 100 then
    raise exception using errcode = '22023', message = 'The awards must be a list of at most 100.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) i
              where jsonb_typeof(i.value) <> 'object'
                 or jsonb_typeof(i.value -> 'badge_key') is distinct from 'string'
                 or coalesce(jsonb_typeof(i.value -> 'scope_year'), 'null') not in ('null', 'number')) then
    raise exception using errcode = '22023', message = 'Each award needs a key and a scope year.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) i where not private.counting_dependent_badge(i.value ->> 'badge_key')) then
    raise exception using errcode = '22023', message = 'Only awards that depend on counting people can be archived.';
  end if;
  -- Verified equivalence only (B-90 requirement 1): every identity is claimed, or mapped by an administrator to an
  -- invitation that one account used and that was not revoked (ambiguous multi-account mappings are rejected). A bare
  -- name, an email or an attendance pattern is not.
  if p_identity_ids is null or cardinality(p_identity_ids) = 0 or array_position(p_identity_ids, null) is not null then
    raise exception using errcode = '22023', message = 'The verified identities are required.';
  end if;
  select count(*) into v_verified
    from public.legacy_identities li
   where li.id = any (p_identity_ids)
     and (li.user_id is not null
          or (select count(distinct i.used_by) from public.invitation_legacy_identities m
                join public.invitations i on i.id = m.invitation_id
               where m.legacy_identity_id = li.id and i.used_by is not null and i.revoked_at is null) = 1);
  if v_verified <> (select count(distinct x) from unnest(p_identity_ids) x) then
    raise exception using errcode = '22023', message = 'An identity is not verifiably linked to an account.';
  end if;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  if v_epoch is distinct from p_badge_epoch then
    return null;
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    select * into v_row from public.user_badges b
     where b.user_id = p_user and b.badge_key = v_item ->> 'badge_key'
       and b.scope_year is not distinct from (v_item ->> 'scope_year')::integer
       for update;
    if not found then
      continue;
    end if;
    v_snapshot := to_jsonb(v_row);
    insert into private.badge_archive (user_id, badge_key, scope_year, snapshot, snapshot_sha256, reason, identity_ids)
      values (p_user, v_row.badge_key, v_row.scope_year, v_snapshot,
              encode(extensions.digest(v_snapshot::text, 'sha256'), 'hex'), 'double_count',
              (select array_agg(distinct x order by x) from unnest(p_identity_ids) x));
    delete from public.user_badges b
     where b.user_id = p_user and b.badge_key = v_row.badge_key and b.scope_year is not distinct from v_row.scope_year;
  end loop;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton;
  return v_epoch;
end;
$function$;

-- An artist page: releases the identity recorded or is credited on, tracked or not.
create function public.artist_releases(p_artist uuid, p_since date)
 RETURNS SETOF public.releases
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select r.*
    from public.releases r
   where r.release_date >= p_since
     and (r.artist_id = p_artist
          or exists (
            select 1 from public.artists a
             where a.id = p_artist and a.spotify_id is not null
               and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id))))
$function$;

create function public.assign_presale_reminder_display_id()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.display_id is null then
    perform pg_advisory_xact_lock(hashtext(new.guild_id));
    select coalesce(max(display_id), 0) + 1
      into new.display_id
      from public.presale_reminders
      where guild_id = new.guild_id;
  end if;
  return new;
end;
$function$;

-- What a member may learn about attendance selections: for past shows, for members who are Going, the lineup entries of
-- the artists they saw, and only when that is not every artist. Artists are compared the way statistics count them
-- (identity, otherwise normalized billed name), so a duplicate billing reveals nothing. No mode, no timestamp, nothing
-- upcoming; a customization that selects everyone looks exactly like the default.
create function public.attendance_overrides(p_show_ids uuid[])
 RETURNS TABLE(show_id uuid, user_id uuid, entry_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with chosen as (
    select s.show_id, s.user_id
      from public.show_attendance_selections s
      join public.shows sh on sh.id = s.show_id and sh.date_time < now() and sh.recycled_at is null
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
$function$;

-- Owner-only action indicator. Qualifying artists have no older billing and no selected billing of that identity.
create function public.attendance_review_shows(p_show_ids uuid[])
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
         left join public.show_attendance_entries a
           on a.user_id = s.user_id and a.show_id = s.show_id and a.entry_id = l.id
        where l.show_id = s.show_id
        group by private.lineup_artist_key(l.artist_id, l.billed_name) collate "C"
       having private.lineup_artist_key(l.artist_id, l.billed_name) collate "C" is not null
          and min(l.added_revision) > s.reviewed_revision and count(a.entry_id) = 0
     )
$function$;

-- False: an input changed during evaluation. Read again before trying to insert. Existing awards are never rewritten.
create function public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_epoch text;
  v_at timestamptz;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Badges are awarded to members only.';
  end if;
  if p_awards is null or jsonb_typeof(p_awards) <> 'array' then
    raise exception using errcode = '22023', message = 'The awards must be a list.';
  end if;
  if jsonb_array_length(p_awards) > 1000 then
    raise exception using errcode = '22023', message = 'At most 1000 awards can be written at once.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_awards) a where jsonb_typeof(a.value) <> 'object') then
    raise exception using errcode = '22023', message = 'Each award must be an object.';
  end if;
  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  if v_epoch is distinct from p_badge_epoch then
    return false;
  end if;
  if exists (select 1 from private.allowed_awards(p_awards) a
              where (a.scope = 'year') <> (a.scope_year is not null)
                 or a.scope_year not between 1900 and 2999) then
    raise exception using errcode = '22023', message = 'An award has the wrong scope for its achievement.';
  end if;
  v_at := clock_timestamp();
  insert into public.user_badges (user_id, badge_key, scope_year, metadata, unlocked_at)
    select p_user, x.badge_key, x.scope_year, x.metadata, v_at
      from (select distinct on (a.lineage, coalesce(a.scope_year, 0)) a.*
              from private.allowed_awards(p_awards) a
             order by a.lineage, coalesce(a.scope_year, 0), a.ord) x
     where not exists (
       select 1 from public.user_badges b
        where b.user_id = p_user and coalesce(b.scope_year, 0) = coalesce(x.scope_year, 0)
          and (b.badge_key = x.badge_key
               or b.badge_key in (select r.key from private.badge_registry() r where r.lineage = x.lineage)))
    on conflict do nothing;
  return true;
end;
$function$;

-- 20261231140000: Show Tracker Expert. Called by the server only (service role), after it computed the member's eligible guides from the catalog.
-- It verifies against the member's own stored progress that every listed guide was opened at (at least) its current revision,
-- refuses an empty list (an empty catalog never awards), and inserts the award once. It never removes or rewrites an award.
-- 20261231180000: The same award, but nothing is awarded while Explore is off. Everything else is unchanged from MIG-097.
create function public.award_show_tracker_expert(p_user uuid, p_guides jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count integer;
  v_done integer;
begin
  if p_user is null or not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Achievements are awarded to members only.';
  end if;
  if not coalesce((select f.enabled from private.feature_settings f where f.feature = 'explore'), false) then
    return 'disabled';
  end if;
  if p_guides is null or jsonb_typeof(p_guides) <> 'array' or jsonb_array_length(p_guides) > 500
     or exists (select 1 from jsonb_array_elements(p_guides) g where jsonb_typeof(g.value) <> 'object') then
    raise exception using errcode = '22023', message = 'The guides must be a list of objects.';
  end if;
  v_count := jsonb_array_length(p_guides);
  if v_count = 0 then
    return 'empty';
  end if;
  if exists (select 1 from public.user_badges b where b.user_id = p_user and b.badge_key = 'show_tracker_expert') then
    return 'already';
  end if;
  select count(*)::integer into v_done
    from jsonb_array_elements(p_guides) g
    join public.explore_progress e on e.user_id = p_user and e.guide_key = g.value ->> 'key'
     and e.revision >= coalesce((g.value ->> 'revision')::integer, 1);
  if v_done <> v_count then
    return 'incomplete';
  end if;
  insert into public.user_badges (user_id, badge_key, scope_year, metadata, unlocked_at)
    values (p_user, 'show_tracker_expert', null,
            jsonb_build_object('v', 1, 'rule', 'show_tracker_expert@1', 'achievedOn', to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD')),
            clock_timestamp())
    on conflict do nothing;
  return 'awarded';
end;
$function$;

create function public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_op private.show_imports;
  v_digest text;
  v_size integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if p_id is null or octet_length(p_batch::text) > 4000000
     or jsonb_typeof(p_batch -> 'shows') is distinct from 'array'
     or jsonb_typeof(p_batch -> 'updates') is distinct from 'array'
     or jsonb_typeof(p_batch -> 'artists') is distinct from 'array' or jsonb_array_length(p_batch -> 'artists') > 500
     or jsonb_typeof(p_batch -> 'venues') is distinct from 'array' or jsonb_array_length(p_batch -> 'venues') > 100
     or jsonb_typeof(p_batch -> 'groups') is distinct from 'array' or jsonb_array_length(p_batch -> 'groups') > 50 then
    raise exception using errcode = '22023', message = 'The approved import plan is invalid.';
  end if;
  v_size := jsonb_array_length(p_batch -> 'shows') + jsonb_array_length(p_batch -> 'updates');
  if v_size not between 1 and 100 or jsonb_array_length(p_batch -> 'updates') < 1
     or cardinality(coalesce(p_posters, '{}')) > 100
     or exists (select 1 from unnest(coalesce(p_posters, '{}')) h where h is null or h !~ '^[0-9a-f]{64}$')
     or exists (select 1 from jsonb_array_elements(p_batch -> 'updates') u group by (u ->> 'id')::uuid having count(*) > 1)
     or exists (select 1 from jsonb_array_elements(p_batch -> 'updates') u where
        (u ->> 'id') is null or jsonb_typeof(u -> 'match') is distinct from 'object'
        or jsonb_typeof(u -> 'expected') is distinct from 'object'
        or jsonb_typeof(u -> 'lineup') is distinct from 'array'
        or jsonb_array_length(u -> 'lineup') > 50
        or jsonb_typeof(u -> 'patch') is distinct from 'object'
        or (u -> 'patch') - array['ticket_url', 'ticket_provider'] <> '{}'::jsonb
        or ((u -> 'patch') ?| array['ticket_url', 'ticket_provider']
            and not ((u -> 'expected') ?& array['ticket_url', 'ticket_provider']))
        or (u ->> 'poster' is not null and ((u ->> 'poster') !~ '^[0-9a-f]{64}$'
            or not ((u ->> 'poster') = any(coalesce(p_posters, '{}'))) or not ((u -> 'expected') ? 'poster_url')))) then
    raise exception using errcode = '22023', message = 'The approved import plan is invalid.';
  end if;

  v_digest := encode(sha256(convert_to(jsonb_build_array('mixed', auth.uid(), p_batch)::text, 'UTF8')), 'hex');
  insert into private.show_imports (id, created_by, batch_digest, show_count, expected_posters, approved_plan)
    values (p_id, auth.uid(), v_digest, v_size, coalesce(p_posters, '{}'), p_batch) on conflict (id) do nothing;
  select * into v_op from private.show_imports where id = p_id for update;
  if v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.batch_digest <> v_digest then
    raise exception using errcode = 'PT409', message = 'Start a new operation for the revised import.';
  end if;
  if v_op.status <> 'completed' then
    select * into v_op from private.show_imports where batch_digest = v_digest and created_by = auth.uid() and status = 'completed';
    if not found then select * into v_op from private.show_imports where id = p_id; end if;
  end if;
  return jsonb_build_object('status', v_op.status, 'id', v_op.id, 'posters', v_op.posters, 'result', v_op.result);
end;
$function$;

-- 20261231170000: One batch at a time. Returns false while another batch holds the lease.
create function public.begin_popularity_batch()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_lease timestamp with time zone;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  insert into private.provider_quota (provider, period_start, attempted) values ('songstats', now(), 0) on conflict (provider) do nothing;
  select lease_until into v_lease from private.provider_quota where provider = 'songstats' for update;
  if v_lease is not null and v_lease > now() then
    return false;
  end if;
  update private.provider_quota set lease_until = now() + interval '90 seconds' where provider = 'songstats';
  return true;
end;
$function$;

create function public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_op private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if p_id is null or coalesce(p_digest, '') !~ '^[0-9a-f]{64}$' or p_show_count is null or p_show_count not between 1 and 100
     or cardinality(coalesce(p_posters, '{}')) > 100
     or exists (select 1 from unnest(coalesce(p_posters, '{}')) h where h is null or h !~ '^[0-9a-f]{64}$') then
    raise exception using errcode = '22023', message = 'The import request is not valid.';
  end if;

  select * into v_op from private.show_imports i where i.batch_digest = p_digest and i.status = 'completed';
  if found then
    return jsonb_build_object('status', 'completed', 'id', v_op.id, 'result', v_op.result, 'completed_at', v_op.completed_at);
  end if;

  insert into private.show_imports (id, created_by, batch_digest, show_count, expected_posters)
    values (p_id, auth.uid(), p_digest, p_show_count, coalesce(p_posters, '{}'))
    on conflict (id) do nothing;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if v_op.created_by <> auth.uid() then
    raise exception using errcode = '42501', message = 'This import belongs to another administrator.';
  end if;
  if v_op.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'id', v_op.id, 'result', v_op.result, 'completed_at', v_op.completed_at);
  end if;
  if v_op.approved_plan is not null then
    raise exception using errcode = 'PT409', message = 'Start a new operation for the revised import.';
  end if;
  -- A pending operation restarted after the review changed takes the new batch; posters already stored stay recorded.
  update private.show_imports i set batch_digest = p_digest, show_count = p_show_count, expected_posters = coalesce(p_posters, '{}')
   where i.id = p_id
   returning * into v_op;
  return jsonb_build_object('status', 'pending', 'id', v_op.id, 'posters', v_op.posters);
end;
$function$;

-- 20261217140000: Cancels a pending reminder and an announcement never posted; the presale's details are not changed. Refused (42501) unless
-- the bot's own Discord permission check passed, or the actor created the presale in Discord (contract 4.5).
create function public.bot_cancel_presale_reminder(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reminder public.presale_deliveries;
begin
  perform private.require_discord_server(p_guild_id);
  if p_display_number is null or coalesce(btrim(p_actor_user_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  select * into v_reminder from public.presale_deliveries d
    where d.kind = 'reminder' and (d.guild_id is null or d.guild_id = p_guild_id) and d.display_number = p_display_number
    for update;
  if not found then
    raise exception 'Reminder not found' using errcode = 'P0002';
  end if;
  if p_actor_can_manage is not true and not exists (
       select 1 from public.presales p
         where p.id = v_reminder.presale_id and p.origin = 'discord' and p.discord_created_by = p_actor_user_id) then
    raise exception 'Not allowed to cancel this reminder' using errcode = '42501';
  end if;
  if v_reminder.status <> 'pending' then
    return 'not_pending';
  end if;
  update public.presale_deliveries set status = 'cancelled', next_attempt_at = null, last_error = 'cancelled in Discord'
    where id = v_reminder.id;
  update public.presale_deliveries set status = 'cancelled', next_attempt_at = null
    where presale_id = v_reminder.presale_id and kind = 'announcement' and message_id is null and status in ('pending', 'failed');
  return 'cancelled';
end;
$function$;

-- 20261217140000: A presale created by a Discord command (contract 4.6): the same record, ledger and destination as one entered in Show
-- Tracker, without a show. No show is created. The bot applies its command permission before calling.
create function public.bot_create_presale(p_guild_id text, p_actor_user_id text, p_description text, p_starts_at timestamp with time zone, p_time_zone text DEFAULT NULL::text, p_presale_code text DEFAULT NULL::text)
 RETURNS TABLE(display_number integer, code text, starts_at timestamp with time zone, time_zone text, remind_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_description text := private.discord_text(p_description);
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
  v_id uuid;
begin
  perform private.require_discord_server(p_guild_id);
  if coalesce(btrim(p_actor_user_id), '') = '' or coalesce(v_description, '') = '' or p_starts_at is null
     or p_starts_at <= now() + interval '15 minutes' then
    raise exception 'Invalid presale' using errcode = '22023';
  end if;
  if v_zone is null then
    select s.time_zone into v_zone from private.discord_server s;
  end if;
  begin
    perform now() at time zone v_zone;
  exception when others then
    raise exception 'Invalid time zone' using errcode = '22023';
  end;
  insert into public.presales (title, starts_at, time_zone, shareable_code, origin, discord_created_by)
    values (v_description, p_starts_at, v_zone, nullif(btrim(coalesce(p_presale_code, '')), ''), 'discord', p_actor_user_id)
    returning id into v_id;
  perform private.schedule_presale_deliveries(v_id, p_starts_at);
  return query
    select d.display_number, d.code, p.starts_at, p.time_zone, d.scheduled_for
      from public.presales p join public.presale_deliveries d on d.presale_id = p.id and d.kind = 'reminder'
      where p.id = v_id;
end;
$function$;

-- 20261217140300: The server and each kind's resolved channel and role. No row while no server is set.
create function public.bot_get_discord_settings()
 RETURNS TABLE(guild_id text, time_zone text, shows_channel_id text, shows_role_id text, presales_channel_id text, presales_role_id text, releases_channel_id text, releases_role_id text, birthdays_channel_id text, birthdays_time_zone text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.guild_id, s.time_zone, a.channel_id, a.role_id, b.channel_id, b.role_id, c.channel_id, c.role_id,
         e.channel_id, coalesce(f.time_zone, s.time_zone)
    from private.discord_server s
    left join private.discord_destination('shows') a on true
    left join private.discord_destination('presales') b on true
    left join private.discord_destination('releases') c on true
    left join private.discord_destination('birthdays') e on true
    left join private.discord_destinations f on f.kind = 'birthdays';
$function$;

create function public.bot_list_presale_subscribers(p_guild_id text, p_code text)
 RETURNS TABLE(discord_user_id text, subscribed_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_reminder public.presale_deliveries := private.presale_reminder_by_code(p_guild_id, p_code);
begin
  return query
    select u.discord_user_id, u.subscribed_at from public.presale_subscribers u
      where u.presale_id = v_reminder.presale_id
      order by u.subscribed_at, u.discord_user_id;
end;
$function$;

create function public.bot_list_presales(p_guild_id text, p_limit integer DEFAULT 10)
 RETURNS TABLE(display_number integer, code text, title text, presale_type text, provider text, link text, shareable_code text, starts_at timestamp with time zone, time_zone text, remind_at timestamp with time zone, subscriber_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  perform private.require_discord_server(p_guild_id);
  return query
    select d.display_number, d.code, private.discord_text(coalesce(s.title, p.title)), p.presale_type,
           private.discord_text(p.provider), p.link, private.discord_text(p.shareable_code), p.starts_at, p.time_zone,
           d.scheduled_for,
           (select count(*)::integer from public.presale_subscribers u where u.presale_id = p.id)
      from public.presale_deliveries d
      join public.presales p on p.id = d.presale_id
      left join public.shows s on s.id = p.show_id
      where d.kind = 'reminder' and d.status = 'pending' and (d.guild_id is null or d.guild_id = p_guild_id)
        and p.starts_at > now() and now() <= d.scheduled_for + interval '10 minutes'
      order by d.scheduled_for, d.display_number
      limit least(greatest(coalesce(p_limit, 10), 1), 50);
end;
$function$;

-- 20261217140000: Sets the code of a Discord presale while its reminder is still pending (contract 4.6); an empty code removes it. A posted
-- announcement is queued for an edit; nothing new is posted.
create function public.bot_set_presale_code(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean, p_presale_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_code text := nullif(btrim(coalesce(p_presale_code, '')), '');
  v_reminder public.presale_deliveries;
  v_row public.presales;
begin
  perform private.require_discord_server(p_guild_id);
  if p_display_number is null or coalesce(btrim(p_actor_user_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  -- Reminder first, then announcement: every path locks in this order.
  select * into v_reminder from public.presale_deliveries d
    where d.kind = 'reminder' and (d.guild_id is null or d.guild_id = p_guild_id) and d.display_number = p_display_number
    for update;
  if not found then
    raise exception 'Reminder not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.presales p where p.id = v_reminder.presale_id for update;
  if p_actor_can_manage is not true and v_row.discord_created_by is distinct from p_actor_user_id then
    raise exception 'Not allowed to change this presale' using errcode = '42501';
  end if;
  if v_row.origin <> 'discord' then
    raise exception 'This presale is edited in Show Tracker' using errcode = '55000';
  end if;
  if v_reminder.status <> 'pending' or v_row.cancelled_at is not null then
    return 'not_pending';
  end if;
  if v_code is distinct from v_row.shareable_code then
    update public.presales set shareable_code = v_code where id = v_row.id;
    -- One claimed right now is queued once more when the claim finishes.
    update public.presale_deliveries set requeue = true
      where presale_id = v_row.id and kind = 'announcement' and status = 'claiming';
    update public.presale_deliveries
      set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null
      where presale_id = v_row.id and kind = 'announcement' and message_id is not null and status in ('sent', 'failed', 'uncertain');
  end if;
  return 'updated';
end;
$function$;

-- 20261217140300: The retained Discord configuration commands: presale channel, mention role and time zone. A null leaves a value unchanged.
create function public.bot_set_presale_settings(p_guild_id text, p_actor_user_id text, p_actor_can_manage boolean, p_channel_id text DEFAULT NULL::text, p_role_id text DEFAULT NULL::text, p_time_zone text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_zone text := nullif(btrim(coalesce(p_time_zone, '')), '');
begin
  perform private.require_discord_server(p_guild_id);
  if coalesce(btrim(p_actor_user_id), '') = '' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if p_actor_can_manage is not true then
    raise exception 'Not allowed to change the presale settings' using errcode = '42501';
  end if;
  if (p_channel_id is not null and p_channel_id !~ '^[0-9]{15,25}$')
     or (p_role_id is not null and p_role_id !~ '^[0-9]{15,25}$') then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if v_zone is not null then
    perform private.require_time_zone(v_zone);
    update private.discord_server set time_zone = v_zone, updated_by = null, updated_at = now() where singleton is true;
  end if;
  if p_channel_id is not null or p_role_id is not null then
    insert into private.discord_destinations as d (kind, channel_id, role_id)
      values ('presales', p_channel_id, p_role_id)
      on conflict (kind) do update
        set channel_id = coalesce(excluded.channel_id, d.channel_id), role_id = coalesce(excluded.role_id, d.role_id),
            updated_by = null, updated_at = now();
  end if;
end;
$function$;

create function public.bot_subscribe_presale(p_guild_id text, p_code text, p_discord_user_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reminder public.presale_deliveries := private.presale_reminder_by_code(p_guild_id, p_code);
begin
  if p_discord_user_id is null or p_discord_user_id !~ '^[0-9]{15,25}$' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if not private.presale_takes_subscriptions(v_reminder) then
    return 'closed';
  end if;
  insert into public.presale_subscribers (presale_id, discord_user_id) values (v_reminder.presale_id, p_discord_user_id)
    on conflict (presale_id, discord_user_id) do nothing;
  return case when found then 'subscribed' else 'already' end;
end;
$function$;

create function public.bot_unsubscribe_presale(p_guild_id text, p_code text, p_discord_user_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reminder public.presale_deliveries := private.presale_reminder_by_code(p_guild_id, p_code);
begin
  if p_discord_user_id is null or p_discord_user_id !~ '^[0-9]{15,25}$' then
    raise exception 'Invalid request' using errcode = '22023';
  end if;
  if not private.presale_takes_subscriptions(v_reminder) then
    return 'closed';
  end if;
  delete from public.presale_subscribers u where u.presale_id = v_reminder.presale_id and u.discord_user_id = p_discord_user_id;
  return case when found then 'unsubscribed' else 'not_subscribed' end;
end;
$function$;

-- 20261222100000: The calendar feed, the notification engine's read functions and the post-show review's read functions each read shows and answers through
-- the definer role, where row-level security does not apply. A show in the bin is left out of every one of them: the calendar link
-- drops it (it returns when restored), no reminder, change notice or review request is created for it, and the audit of who attended
-- does not reveal who was there. The bodies are the latest definitions (20261219150000, 20261220100000, 20261221100000) with the one
-- condition added; CREATE OR REPLACE keeps their grants and comments.
create function public.calendar_feed_events(p_token_hash text)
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
  update private.calendar_feed_credentials c
     set last_fetched_at = now()
   where c.user_id = v_user
     and (c.last_fetched_at is null or c.last_fetched_at < now() - interval '30 minutes');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'title', s.title, 'venue', s.venue, 'city', s.city,
             'date_time', s.date_time, 'time_local', s.time_local, 'time_zone', v.time_zone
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
comment on function public.calendar_feed_events(p_token_hash text) is
  'The calendar feed route only (service_role): for a stored credential digest of an active member, the Going shows from twelve months ago onward, restricted to id, title, venue, city, start and local start time. Null for any digest that is not currently valid.';

create function public.cancel_show_presale(p_presale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_row public.presales;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.presales p where p.id = p_presale_id for update;
  if not found then
    raise exception 'Presale not found' using errcode = 'P0002';
  end if;
  if v_row.created_by is distinct from v_user and not (select private.is_admin()) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if v_row.cancelled_at is null then
    perform private.cancel_presale(v_row.id);
  end if;
end;
$function$;

-- The administrator's door to the shared Apple Music request budget; the limits count bulk artist matching and the background worker together.
create function public.claim_apple_music_request(p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can search Apple Music.';
  end if;
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
end;
$function$;

-- The worker's door: SECURITY DEFINER because the table is private; executable by the service role only (the scheduled
-- job and the administrator's "run now" on the trusted server). No API session can reach it.
create function public.claim_apple_music_worker_request(p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_kind is null or p_kind not in ('background', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
end;
$function$;

-- Delivers the caller's unseen awards once, across every tab and device, and moves the watermark to the newest of them.
-- Unseen: recorded after the watermark by the version 1 evaluator outside a backfill, for a key that is shown (active,
-- superseded, or an existing secret definition or its twin). History and imports carry no version 1 metadata, so a
-- null watermark never floods. The epoch lock waits for award writers in flight: each holds it until it commits and
-- dates its rows while holding it, so no award can later appear behind the new watermark.
-- SECURITY DEFINER: it takes the private epoch lock and reads the earned secrets' display fields, which members cannot
-- read. It acts only for auth.uid(), and only for members.
create function public.claim_badge_notifications()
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

create function public.claim_introduction()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_claimed boolean;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have an introduction.';
  end if;
  -- One statement: a concurrent claim waits on the row and then sees it already claimed.
  insert into public.member_preferences as m (user_id, introduction_claimed_at)
  values (v_user, now())
  on conflict (user_id) do update set introduction_claimed_at = excluded.introduction_claimed_at
    where m.introduction_claimed_at is null
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$function$;
comment on function public.claim_introduction() is
  'Claims the caller''s one-time introduction (MIG-044): true for exactly one call per account. SECURITY DEFINER: members cannot write the column directly.';

-- 20261213120000: Claims one email for an invitation's current link, or says why not. Serialized by a transaction lock, so concurrent
-- requests cannot pass the daily limit, the cooldown or the one-attempt-in-flight rule together.
create function public.claim_invitation_email(p_invitation uuid, p_token_issued_at timestamp with time zone, p_limit integer, p_cooldown_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := private.require_invitation_admin();
  v_inv public.invitations;
  v_used integer;
  v_last timestamptz;
  v_attempt integer;
  v_id bigint;
begin
  if p_limit is null or p_limit < 0 or p_limit > 1000 then
    raise exception using errcode = '22023', message = 'The daily invitation email limit must be between 0 and 1000.';
  end if;
  if p_cooldown_seconds is null or p_cooldown_seconds < 60 or p_cooldown_seconds > 3600 then
    raise exception using errcode = '22023', message = 'The resend cooldown must be between 60 and 3600 seconds.';
  end if;

  perform pg_advisory_xact_lock(hashtext('show-tracker:invitation-email-sends'));
  select * into v_inv from public.invitations i where i.id = p_invitation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_inv.used_at is not null then return jsonb_build_object('ok', false, 'reason', 'used'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if v_inv.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if p_token_issued_at is distinct from v_inv.token_issued_at then
    return jsonb_build_object('ok', false, 'reason', 'superseded');
  end if;

  -- An attempt left "sending" by an interrupted request becomes unknown: it may have been sent.
  update private.invitation_email_sends s set status = 'unknown', failure = 'interrupted', finished_at = now()
   where s.invitation_id = p_invitation and s.status = 'sending' and s.requested_at < now() - interval '2 minutes';
  if exists (select 1 from private.invitation_email_sends s where s.invitation_id = p_invitation and s.status = 'sending') then
    return jsonb_build_object('ok', false, 'reason', 'in_progress');
  end if;

  select max(s.requested_at) into v_last from private.invitation_email_sends s where s.invitation_id = p_invitation;
  if v_last is not null and v_last > now() - make_interval(secs => p_cooldown_seconds) then
    return jsonb_build_object('ok', false, 'reason', 'cooldown',
      'retry_after', ceil(extract(epoch from v_last + make_interval(secs => p_cooldown_seconds) - now()))::integer);
  end if;

  select count(*)::integer into v_used from private.invitation_email_sends s
   where s.requested_at > now() - interval '24 hours' and private.invitation_email_counted(s.status);
  if v_used >= p_limit then
    return jsonb_build_object('ok', false, 'reason', 'daily_limit', 'remaining', 0);
  end if;

  select coalesce(max(s.attempt), 0) + 1 into v_attempt from private.invitation_email_sends s where s.invitation_id = p_invitation;
  insert into private.invitation_email_sends (invitation_id, attempt, token_issued_at, requested_by)
    values (p_invitation, v_attempt, v_inv.token_issued_at, v_actor)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'send_id', v_id, 'attempt', v_attempt, 'remaining', greatest(p_limit - v_used - 1, 0));
end;
$function$;

create function public.claim_my_legacy_identities()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when private.has_primary_session() then private.apply_legacy_claims(auth.uid())
    else jsonb_build_object('status', 'not_authenticated')
  end;
$function$;

-- 20261220100000: Leases up to p_limit due push deliveries and returns what the sender needs (the endpoint and keys, and the text). Before
-- leasing it settles what no longer needs sending: a delivery more than a day late is expired, one whose device was removed
-- fails, one whose notification the member already read or dismissed, or the producer withdrew, is cancelled (the push would
-- only repeat what they have seen), and a lease that ran out three times is failed. FOR UPDATE SKIP LOCKED lets two workers
-- share the queue.
create function public.claim_notification_deliveries(p_limit integer DEFAULT 25, p_lease_seconds integer DEFAULT 90)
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
comment on function public.claim_notification_deliveries(p_limit integer, p_lease_seconds integer) is
  'Settles stale push deliveries, cancels what is pending for a frozen or consolidated account, then leases up to p_limit due ones and returns what the sender needs. Service role only; SECURITY DEFINER.';

-- 20261231170000: Counts one attempted request before it is sent (a failure or a retry is an attempt too). The row is locked while it is counted, so
-- overlapping calls and separate invocations share one count, kept in the table and surviving a restart. Returns the attempts still
-- available after this one, or -1 when the period's cap of 18 is spent and nothing may be sent.
create function public.claim_popularity_request()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start timestamp with time zone;
  v_used integer;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  insert into private.provider_quota (provider, period_start, attempted) values ('songstats', now(), 0) on conflict (provider) do nothing;
  select period_start, attempted into v_start, v_used from private.provider_quota where provider = 'songstats' for update;
  if now() >= v_start + interval '24 hours' then
    v_start := now();
    v_used := 0;
  end if;
  if v_used >= 18 then
    update private.provider_quota set period_start = v_start, attempted = v_used where provider = 'songstats';
    return -1;
  end if;
  update private.provider_quota set period_start = v_start, attempted = v_used + 1 where provider = 'songstats';
  return 17 - v_used;
end;
$function$;

-- 20261217140000: Claims due work, reminders first. Before claiming, a reminder more than 10 minutes late or at or after the start is
-- cancelled as stale, and an announcement never posted whose presale can no longer be subscribed to is cancelled.
create function public.claim_presale_deliveries(p_limit integer DEFAULT 1)
 RETURNS TABLE(delivery_id uuid, presale_id uuid, kind text, action text, guild_id text, channel_id text, role_id text, message_id text, announcement_message_id text, code text, display_number integer, title text, presale_type text, provider text, link text, shareable_code text, starts_at timestamp with time zone, time_zone text, venue text, city text, show_path text, origin text, image_url text, lineup_names text[], subscriptions_open boolean, subscriber_ids text[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_ids uuid[];
begin
  perform private.record_discord_claim('presales');
  -- The lateness and eligibility rules apply whether or not anything can be claimed.
  update public.presale_deliveries d set status = 'cancelled', next_attempt_at = null, last_error = 'stale'
    where d.id in (
      select x.id from public.presale_deliveries x join public.presales p on p.id = x.presale_id
        where x.kind = 'reminder' and x.status = 'pending'
          and (now() > x.scheduled_for + interval '10 minutes' or now() >= p.starts_at or p.cancelled_at is not null)
        for update of x skip locked);
  update public.presale_deliveries d set status = 'cancelled', next_attempt_at = null, last_error = 'obsolete'
    where d.id in (
      select a.id from public.presale_deliveries a join public.presales p on p.id = a.presale_id
        where a.kind = 'announcement' and a.status = 'pending' and a.message_id is null
          and (p.cancelled_at is not null or p.starts_at <= now() or not exists (
            select 1 from public.presale_deliveries r
              where r.presale_id = a.presale_id and r.kind = 'reminder' and r.status in ('pending', 'claiming')))
        for update of a skip locked);

  -- Only rows of the authorized server, or of none yet, are claimed, so a row of another server is never delivered.
  with picked as (
    select d.id, t.guild_id as guild, t.channel_id as channel from public.presale_deliveries d
      cross join private.discord_destination('presales') t
      where d.status = 'pending' and d.scheduled_for <= now() and (d.next_attempt_at is null or d.next_attempt_at <= now())
        and (d.guild_id is null or d.guild_id = t.guild_id)
      order by (d.kind <> 'reminder'), d.scheduled_for, d.id
      limit least(greatest(coalesce(p_limit, 1), 1), 50)
      for update of d skip locked
  ), claimed as (
    update public.presale_deliveries d
      set status = 'claiming', claimed_at = now(), requeue = false,
          guild_id = coalesce(d.guild_id, picked.guild), channel_id = coalesce(d.channel_id, picked.channel)
      from picked where d.id = picked.id
      returning d.id
  )
  select array_agg(c.id) into v_ids from claimed c;

  -- A second statement, so the data returned is what stands now that the rows are held.
  return query
    select d.id, p.id, d.kind,
           case when d.kind = 'reminder' then 'remind'
                when d.message_id is null then 'post'
                when p.cancelled_at is not null then 'retract'
                else 'edit' end,
           d.guild_id, d.channel_id, t.role_id, d.message_id, a.message_id, r.code, r.display_number,
           private.discord_text(coalesce(s.title, p.title)), p.presale_type, private.discord_text(p.provider), p.link,
           private.discord_text(p.shareable_code), p.starts_at, p.time_zone,
           private.discord_text(s.venue), private.discord_text(s.city), '/shows/' || s.slug,
           -- The show fields are null or empty for a presale without a show, so the bot picks the standard or enriched format.
           p.origin, case when s.poster_url ~ '^https://[^\s<>]+$' then s.poster_url end,
           private.show_lineup_names(s.show_artists),
           coalesce(p.cancelled_at is null and p.starts_at > now() and r.status in ('pending', 'claiming'), false),
           case when d.kind = 'reminder'
             then coalesce((select array_agg(u.discord_user_id order by u.subscribed_at, u.discord_user_id)
                              from public.presale_subscribers u where u.presale_id = p.id), '{}'::text[])
             else '{}'::text[] end
      from public.presale_deliveries d
      join public.presales p on p.id = d.presale_id
      left join public.shows s on s.id = p.show_id
      left join public.presale_deliveries r on r.presale_id = p.id and r.kind = 'reminder'
      left join public.presale_deliveries a on a.presale_id = p.id and a.kind = 'announcement'
      left join private.discord_destination('presales') t on t.guild_id = d.guild_id
      where d.id = any (v_ids)
      order by (d.kind <> 'reminder'), d.scheduled_for, d.id;
end;
$function$;

-- 20261217140200: Claims due work: first the retries, then releases nothing has handled yet (no ledger row for the Spotify id in any
-- channel), dated on or after announce_from, within the last two days and not in the future (New York). A pending retry that
-- left the window or lost its tracked artist is cancelled. One caller at a time, so a release has one row.
create function public.claim_release_announcements(p_limit integer DEFAULT 1)
 RETURNS TABLE(id uuid, guild_id text, channel_id text, attempts integer, release_spotify_id text, name text, release_type text, release_date date, spotify_url text, apple_music_url text, image_url text, total_tracks integer, artists jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_limit integer := least(greatest(coalesce(p_limit, 1), 1), 50);
  v_guild text;
  v_channel text;
  v_from date;
  v_ids uuid[];
  v_new uuid[];
begin
  perform private.record_discord_claim('releases');
  perform pg_advisory_xact_lock(hashtext('public.claim_release_announcements'));

  update public.discord_release_posts d set status = 'cancelled', next_attempt_at = null, last_error = 'obsolete'
    where d.status = 'pending' and not exists (
      select 1 from public.releases r
        where r.spotify_id = d.release_spotify_id and r.release_date between v_today - 2 and v_today
          and private.release_credits_tracked_artist(r.artist_id, r.artists));

  select t.guild_id, t.channel_id, t.announce_from into v_guild, v_channel, v_from from private.discord_destination('releases') t;
  if v_guild is null or v_channel is null or v_from is null then
    return;
  end if;

  with picked as (
    select d.id from public.discord_release_posts d
      where d.status = 'pending' and (d.next_attempt_at is null or d.next_attempt_at <= now())
      order by d.posted_at, d.id
      limit v_limit
      for update skip locked
  ), claimed as (
    -- A retry goes to the destination as it is now: nothing was posted before.
    update public.discord_release_posts d
      set status = 'claiming', claimed_at = now(), guild_id = v_guild, channel_id = v_channel
      from picked where d.id = picked.id
      returning d.id
  )
  select coalesce(array_agg(c.id), '{}'::uuid[]) into v_ids from claimed c;

  with fresh as (
    insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, release_id, status, claimed_at)
      select v_guild, v_channel, r.spotify_id, r.id, 'claiming', now()
        from public.releases r
        where r.release_date between greatest(v_from, v_today - 2) and v_today
          and private.release_credits_tracked_artist(r.artist_id, r.artists)
          and not exists (select 1 from public.discord_release_posts h where h.release_spotify_id = r.spotify_id)
        order by r.release_date, r.created_at, r.spotify_id
        limit v_limit - cardinality(v_ids)
      on conflict (guild_id, channel_id, release_spotify_id) do nothing
      returning id
  )
  select coalesce(array_agg(f.id), '{}'::uuid[]) into v_new from fresh f;

  return query
    select d.id, d.guild_id, d.channel_id, d.attempts, d.release_spotify_id, private.discord_text(r.name), r.release_type,
           r.release_date,
           case when r.spotify_url like 'https://%' then r.spotify_url end,
           r.apple_music_url,
           case when r.image_url like 'https://%' then r.image_url end,
           r.total_tracks,
           coalesce((select jsonb_agg(case when jsonb_typeof(e.value) = 'object' and e.value ? 'name'
                                        then e.value || jsonb_build_object('name', private.discord_text(e.value ->> 'name'))
                                        else e.value end order by e.ord)
                       from jsonb_array_elements(case when jsonb_typeof(r.artists) = 'array' then r.artists else '[]'::jsonb end)
                              with ordinality e(value, ord)), '[]'::jsonb)
      from public.discord_release_posts d
      join public.releases r on r.spotify_id = d.release_spotify_id
      where d.id = any (v_ids || v_new)
      order by r.release_date, d.release_spotify_id;
end;
$function$;

-- 20261217140100: Claim of due jobs (contract 5.3, 5.5): one statement with skip locked. Before it, the stale guard cancels a job that may no
-- longer be posted: more than 12 hours after its time, after the show started, or whose show is gone or moved to another date.
-- With no server or shows channel nothing is claimed, so clearing either stops announcements; a job of another server is
-- never claimed.
-- 20261222100000: 7c. A claimed announcement job, a guest count and an account consolidation meet a show in the bin
-- A job that was already claimed when the show was recycled and is retried later must not post it: the claim cancels it and the
-- bot's payload read returns nothing. Setting guests to zero is a delete that the insert guard does not see, so it refuses too.
create function public.claim_show_announcement_jobs(p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, show_id uuid, event_date date, scheduled_for timestamp with time zone, guild_id text, channel_id text, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  perform private.record_discord_claim('shows');
  update public.show_announcement_jobs j set status = 'cancelled', last_error = 'stale'
    where j.id in (
      select x.id from public.show_announcement_jobs x
        left join public.shows s on s.id = x.show_id
        where x.status = 'pending' and x.scheduled_for <= now()
          and (now() > x.scheduled_for + interval '12 hours' or s.id is null or s.recycled_at is not null or s.date_time <= now()
               or private.show_announcement_date(s.date_time) <> x.event_date)
        for update of x skip locked);
  return query
    with picked as (
      select j.id from public.show_announcement_jobs j
        where j.status = 'pending' and j.scheduled_for <= now() and (j.next_attempt_at is null or j.next_attempt_at <= now())
          and exists (select 1 from private.discord_destination('shows') t where t.guild_id = j.guild_id)
        order by j.scheduled_for, j.id
        limit least(greatest(coalesce(p_limit, 5), 1), 50)
        for update skip locked
    ), claimed as (
      update public.show_announcement_jobs j set status = 'claiming', claimed_at = now()
        from picked p where j.id = p.id
        returning j.*
    )
    select c.id, c.show_id, c.event_date, c.scheduled_for, c.guild_id, c.channel_id, c.attempts
      from claimed c
      order by c.scheduled_for, c.id;
end;
$function$;

-- B-81: suppress confirmed duplicate rows within a show. An account RSVP takes precedence in any status.
-- If only claimed aliases remain, keep one, preferring Going, then Maybe, then Not going. Return row IDs only.
create function public.claimed_duplicate_rsvps(p_show_ids uuid[])
 RETURNS TABLE(rsvp_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with aliases as (
    select r.id, r.show_id, li.user_id,
           row_number() over (partition by r.show_id, li.user_id
             order by case r.status when 'going' then 0 when 'maybe' then 1 else 2 end, r.id) as priority
      from public.rsvps r
      join public.legacy_identities li on li.legacy_name collate "C" = r.name collate "C" and li.user_id is not null
     where (select private.is_member()) and r.show_id = any (p_show_ids) and r.user_id is null
  )
  select a.id from aliases a
   where a.priority > 1 or exists (select 1 from public.rsvps own
                                    where own.show_id = a.show_id and own.user_id = a.user_id)
$function$;

create function public.complete_badge_reveals(p_ids text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have achievements.';
  end if;
  update public.member_preferences m
     set badges_to_reveal = array(select e.id from unnest(m.badges_to_reveal) with ordinality e(id, n) where e.id <> all (p_ids) order by e.n)
   where m.user_id = v_user and m.badges_to_reveal && p_ids;
end;
$function$;
comment on function public.complete_badge_reveals(p_ids text[]) is
  'Takes awards off the caller''s own list of reveals still to be seen (FT-0187). Acts only for auth.uid(); the list can only get shorter.';

-- 20261220100000: Records the outcome of one leased delivery: sent; retry (back-off, at most three attempts); gone (the push service says the
-- device is unsubscribed, so it is removed); failed (a permanent refusal, the device is dropped after five in a row).
create function public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text DEFAULT NULL::text, p_retry_seconds integer DEFAULT NULL::integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_row public.notification_deliveries%rowtype;
  v_code text := nullif(left(coalesce(p_error, ''), 40), '');
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'gone', 'failed') then
    raise exception using errcode = '22023', message = 'An outcome is sent, retry, gone or failed.';
  end if;
  if v_code is not null and v_code !~ '^[a-z0-9_]{1,40}$' then
    v_code := 'error';
  end if;
  select * into v_row from public.notification_deliveries d where d.id = p_id and d.status = 'sending' for update;
  if not found then
    return false;
  end if;

  if p_outcome = 'sent' then
    update public.notification_deliveries d set status = 'sent', sent_at = now(), leased_until = null, error_code = null where d.id = p_id;
    update public.push_subscriptions s set last_success_at = now(), failure_count = 0 where s.id = v_row.subscription_id;
  elsif p_outcome = 'retry' then
    if v_row.attempts >= 3 then
      update public.notification_deliveries d set status = 'failed', leased_until = null, error_code = 'attempts_exhausted' where d.id = p_id;
    else
      update public.notification_deliveries d
         set status = 'pending', leased_until = null, error_code = v_code,
             scheduled_for = now() + make_interval(secs => least(greatest(coalesce(p_retry_seconds, 60 * (2 ^ (v_row.attempts - 1))::integer), 30), 3600))
       where d.id = p_id;
    end if;
  elsif p_outcome = 'gone' then
    update public.notification_deliveries d set status = 'failed', leased_until = null, error_code = 'subscription_gone' where d.id = p_id;
    delete from public.push_subscriptions s where s.id = v_row.subscription_id;
  else
    update public.notification_deliveries d set status = 'failed', leased_until = null, error_code = coalesce(v_code, 'error') where d.id = p_id;
    update public.push_subscriptions s set failure_count = s.failure_count + 1, last_failure_at = now() where s.id = v_row.subscription_id;
    delete from public.push_subscriptions s where s.id = v_row.subscription_id and s.failure_count >= 5;
  end if;
  return true;
end;
$function$;
comment on function public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text, p_retry_seconds integer) is
  'Records the outcome of one leased push delivery (sent, retry with back-off, gone, failed). Service role only; SECURITY INVOKER.';

create function public.complete_notification_events(p_ids bigint[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count integer;
begin
  if p_ids is null or cardinality(p_ids) > 500 then
    raise exception using errcode = '22023', message = 'Complete at most 500 events at a time.';
  end if;
  update private.notification_events e set processed_at = now() where e.id = any (p_ids) and e.processed_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;
comment on function public.complete_notification_events(p_ids bigint[]) is
  'Marks outbox events as handled. Service role only; SECURITY DEFINER because no role holds a privilege on private.notification_events; sets processed_at on the named events and nothing else.';

create function public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_epoch text;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Badges belong to members only.';
  end if;
  if p_corrections is null or jsonb_typeof(p_corrections) <> 'array' then
    raise exception using errcode = '22023', message = 'The corrections must be a list.';
  end if;
  if jsonb_array_length(p_corrections) > 1000 then
    raise exception using errcode = '22023', message = 'At most 1000 corrections can be written at once.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_corrections) c
     where jsonb_typeof(c.value) <> 'object'
        or jsonb_typeof(c.value -> 'badge_key') is distinct from 'string'
        or coalesce(jsonb_typeof(c.value -> 'scope_year'), 'null') not in ('null', 'number')
        or coalesce(jsonb_typeof(c.value -> 'withdraw'), 'absent') not in ('absent', 'boolean')
        or case when (c.value -> 'withdraw') = 'true'::jsonb
                then jsonb_typeof(c.value -> 'achievedOn') is distinct from 'null'
                else coalesce(c.value ->> 'achievedOn', '') !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
           end
        or jsonb_typeof(c.value -> 'evidence') is distinct from 'object'
        or jsonb_typeof(c.value -> 'rule') is distinct from 'string'
        or char_length(c.value ->> 'rule') > 200
        or pg_column_size(c.value -> 'evidence') > 4096
  ) then
    raise exception using errcode = '22023', message = 'Each correction needs a key, a scope year, a known date (or an explicit withdrawal), evidence and a rule.';
  end if;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  if v_epoch is distinct from p_badge_epoch then
    return null;
  end if;
  if jsonb_array_length(p_corrections) = 0 then
    return v_epoch;
  end if;

  update public.user_badges b
     set metadata = case
           when (c.value -> 'withdraw') = 'true'::jsonb then b.metadata
           when b.metadata ->> 'v' = '1' then b.metadata
           else coalesce(b.metadata, '{}'::jsonb) || jsonb_build_object('v', 1, 'origin', 'backfill')
         end
         || jsonb_build_object('achievedOn', c.value -> 'achievedOn', 'evidence', c.value -> 'evidence',
                               'rule', c.value ->> 'rule')
    from jsonb_array_elements(p_corrections) c
   where b.user_id = p_user
     and b.badge_key = c.value ->> 'badge_key'
     and b.scope_year is not distinct from (c.value ->> 'scope_year')::integer
     and case
           when (c.value -> 'withdraw') = 'true'::jsonb
             then b.metadata ->> 'v' = '1' and b.metadata ->> 'achievedOn' is not null
           else b.metadata ->> 'v' is distinct from '1'
             or b.metadata ->> 'achievedOn' is distinct from c.value ->> 'achievedOn'
             or b.metadata -> 'evidence' is distinct from c.value -> 'evidence'
         end;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton;
  return v_epoch;
end;
$function$;

-- p_artist: the columns of the new identity (artist_name, disambiguation, spotify_id, spotify_url, image_url, genres,
-- popularity, followers_count, created_by, is_active). p_actor and p_role come from the server's session, never from the
-- request body. p_candidates is the snapshot the person saw: [{ id, name, disambiguation, tier, lineup_count, ... }].
create function public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  r public.artists;
  v_artist uuid;
  v_decision uuid;
begin
  if p_actor is null or p_role not in ('member', 'administrator') then
    raise exception using errcode = '22023', message = 'A decision needs the signed-in person and their role.';
  end if;
  if p_candidates is null or jsonb_typeof(p_candidates) <> 'array' or jsonb_array_length(p_candidates) = 0 then
    raise exception using errcode = '22023', message = 'A decision needs the candidates the person saw.';
  end if;
  r := jsonb_populate_record(null::public.artists, p_artist);
  if r.spotify_id is null then
    raise exception using errcode = '22023', message = 'A decision is recorded for a Spotify-identified artist.';
  end if;

  insert into public.artists (artist_name, disambiguation, spotify_id, spotify_url, image_url, genres, popularity,
                              followers_count, created_by, is_active)
  values (r.artist_name, r.disambiguation, r.spotify_id, r.spotify_url, r.image_url, r.genres, r.popularity,
          r.followers_count, r.created_by, coalesce(r.is_active, false))
  returning id into v_artist;

  -- The id is generated here, not read back with RETURNING: RETURNING needs SELECT, and the service role deliberately
  -- has INSERT only on this table.
  v_decision := gen_random_uuid();
  insert into public.artist_identity_decisions (id, decided_by, decided_role, decision, spotify_id, artist_id, candidates, status, reviewed_by, reviewed_at)
  values (v_decision, p_actor, p_role, 'separate', r.spotify_id, v_artist, p_candidates,
          case when p_role = 'member' then 'open' else 'confirmed_separate' end,
          case when p_role = 'member' then null else p_actor end,
          case when p_role = 'member' then null else now() end);

  return jsonb_build_object('artist_id', v_artist, 'decision_id', v_decision);
end;
$function$;

-- 20261228100000: Deletes (recycles) the caller's own show when the rule allows it. Returns {status: 'recycled'} or {status: 'refused', reason}; it
-- raises only for a caller who is not a signed-in member. Nothing is changed on a refusal.
create function public.delete_my_show(p_show_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_state text;
  v_result jsonb;
begin
  if v_actor is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Sign in to delete a show.';
  end if;
  if p_show_id is null then
    return jsonb_build_object('status', 'refused', 'reason', 'not_found');
  end if;
  -- Lock the live show first: a concurrent write that references it waits on its foreign key, and what it committed before this point is
  -- visible to the check below (each statement of a volatile function takes a fresh snapshot).
  perform 1 from public.shows s where s.id = p_show_id and s.recycled_at is null for update;
  v_state := private.show_self_delete_state(p_show_id, v_actor);
  if v_state <> 'ok' then
    return jsonb_build_object('status', 'refused', 'reason', v_state);
  end if;
  v_result := private.recycle_show_rows(array[p_show_id], 'Deleted by the member who added it, within an hour of adding it.', v_actor);
  if v_result ->> 'status' <> 'recycled' then
    return jsonb_build_object('status', 'refused', 'reason', 'not_found');
  end if;
  return jsonb_build_object('status', 'recycled');
end;
$function$;

-- 20261217140200: As before, except that a follow no longer keeps an artist: a follow row goes with its artist (the foreign key cascades).
create function public.delete_unused_artist(p_artist_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_spotify text;
  v_active boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can delete an artist.';
  end if;
  -- The row lock makes the checks and the delete one decision: a concurrent lineup save waits and then fails its
  -- foreign key.
  select a.spotify_id, a.is_active into v_spotify, v_active from public.artists a where a.id = p_artist_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Artist not found.';
  end if;
  if v_active is true then
    raise exception using errcode = '23503', message = 'This artist is tracked for new releases. Stop tracking it first.';
  end if;
  if exists (select 1 from public.show_lineup l where l.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'This artist is on a show lineup.';
  end if;
  if exists (select 1 from public.releases r where r.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'This artist has release history.';
  end if;
  if exists (select 1 from public.user_artists u where u.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Members follow this artist.';
  end if;
  if exists (select 1 from public.merch_items m where m.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Merchandise is linked to this artist.';
  end if;
  if v_spotify is not null and exists (select 1 from public.secret_badge_definitions s where s.spotify_id = v_spotify) then
    raise exception using errcode = '23503', message = 'A badge definition references this artist.';
  end if;
  -- Private member lists (WS-Q, MIG-099, Q-04): the rows cascade with the artist, so a delete would silently remove them. The message is
  -- the same for both and says nothing about whose entry it is.
  if exists (select 1 from public.artist_bucket_list b where b.artist_id = p_artist_id)
     or exists (select 1 from public.artist_bucket_history h where h.artist_id = p_artist_id)
     or exists (select 1 from public.member_goals g where g.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Members keep this artist in private lists. Merge it into another artist instead.';
  end if;
  delete from public.artists a where a.id = p_artist_id;
end;
$function$;

create function public.dismiss_my_account_checklist()
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_saved timestamp with time zone;
begin
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, account_checklist_dismissed_at)
  values ((select auth.uid()), now())
  on conflict (user_id) do update
    set account_checklist_dismissed_at = coalesce(m.account_checklist_dismissed_at, excluded.account_checklist_dismissed_at)
  returning m.account_checklist_dismissed_at into v_saved;
  return v_saved;
end;
$function$;
comment on function public.dismiss_my_account_checklist() is
  'Records that the caller closed the optional account checklist (FT-0018) and returns when. SECURITY INVOKER: grants and RLS apply.';

create function public.end_popularity_batch()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  update private.provider_quota set lease_until = null where provider = 'songstats';
end;
$function$;

-- 20261231180000: Whether a feature is on. Any active member may ask (anyone else reads off); an unknown feature, or no row, is off.
create function public.feature_enabled(p_feature text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select f.enabled from private.feature_settings f where f.feature = p_feature), false)
    and (select private.is_member());
$function$;

-- 20261213120000: Records the provider's answer for a claimed attempt. Only an attempt still in flight changes.
create function public.finish_invitation_email(p_send_id bigint, p_status text, p_failure text, p_message_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_n integer;
begin
  perform private.require_invitation_admin();
  if p_status not in ('submitted', 'failed', 'unknown') then
    raise exception using errcode = '22023', message = 'An attempt ends as submitted, failed or unknown.';
  end if;
  update private.invitation_email_sends s
     set status = p_status,
         failure = case when p_status = 'submitted' then null else p_failure end,
         provider_message_id = case when p_status = 'submitted' then p_message_id end,
         finished_at = now()
   where s.id = p_send_id and s.status = 'sending';
  get diagnostics v_n = row_count;
  return v_n = 1;
end;
$function$;

create function public.finish_job_run(p_id uuid, p_status text, p_summary jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_status is null or p_status not in ('succeeded', 'failed', 'skipped') then
    raise exception using errcode = '22023', message = 'A run finishes as succeeded, failed or skipped.';
  end if;
  update public.job_runs r
     set status = p_status, finished_at = now(), summary = coalesce(p_summary, '{}'::jsonb), error_code = p_error
   where r.id = p_id and r.status = 'running';
  return found;
end;
$function$;
comment on function public.finish_job_run(p_id uuid, p_status text, p_summary jsonb, p_error text) is
  'Closes a running run with its outcome and a small counts-only summary. Service role only.';

-- 20261217140000: The outcome of a claimed delivery: sent, retry (a confirmed failure; the fifth ends failed), uncertain or cancelled. The
-- attempts and backoff rules live here only. Returns the status the row now has.
create function public.finish_presale_delivery(p_id uuid, p_outcome text, p_message_id text DEFAULT NULL::text, p_error text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row public.presale_deliveries;
  v_cancelled boolean;
  v_message text;
  v_status text;
  v_attempts integer;
  v_wait interval;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'uncertain', 'cancelled')
     or (p_message_id is not null and p_message_id !~ '^[0-9]{15,25}$') then
    raise exception 'Invalid delivery outcome' using errcode = '22023';
  end if;
  select * into v_row from public.presale_deliveries d where d.id = p_id for update;
  if not found then
    raise exception 'Delivery not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'claiming' then
    raise exception 'The delivery is not claimed' using errcode = '55000';
  end if;
  if p_outcome = 'sent' and v_row.kind = 'announcement' and v_row.message_id is null and p_message_id is null then
    raise exception 'A posted announcement needs its message id' using errcode = '22023';
  end if;
  select p.cancelled_at is not null into v_cancelled from public.presales p where p.id = v_row.presale_id;
  v_message := coalesce(v_row.message_id, case when p_outcome in ('sent', 'uncertain') then p_message_id end);
  v_attempts := v_row.attempts + case when p_outcome = 'retry' then 1 else 0 end;
  v_status := case
    when p_outcome <> 'retry' then p_outcome
    when v_cancelled and v_message is null then 'cancelled'
    when v_attempts >= 5 then 'failed'
    else 'pending' end;
  if v_row.kind = 'announcement' then
    if v_row.requeue and v_message is not null
       and (p_outcome in ('sent', 'uncertain') or (p_outcome = 'cancelled' and v_cancelled)) then
      -- What changed during the claim is delivered by one more edit, or the retraction.
      v_status := 'pending';
      v_attempts := 0;
    elsif p_outcome = 'sent' and v_cancelled then
      v_status := 'cancelled'; -- the retraction is done
    end if;
  end if;
  if v_status = 'pending' and p_outcome = 'retry' then
    v_wait := case v_row.kind
      when 'reminder' then (array[interval '30 seconds', interval '1 minute', interval '2 minutes', interval '4 minutes'])[v_attempts]
      else (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[v_attempts] end;
  end if;
  update public.presale_deliveries d
    set status = v_status,
        attempts = v_attempts,
        next_attempt_at = now() + v_wait,
        claimed_at = case when v_status = 'pending' then null else d.claimed_at end,
        sent_at = case when p_outcome = 'sent' then now() else d.sent_at end,
        message_id = v_message,
        -- A post that will be tried again goes to the server and channel configured then. A Discord reminder keeps the channel it
        -- has: a copied one must go where its subscribers asked for it.
        guild_id = case when v_status = 'pending' and v_message is null and (d.kind = 'announcement'
                            or exists (select 1 from public.presales p where p.id = d.presale_id and p.origin = 'app'))
                          then null else d.guild_id end,
        channel_id = case when v_status = 'pending' and v_message is null and (d.kind = 'announcement'
                            or exists (select 1 from public.presales p where p.id = d.presale_id and p.origin = 'app'))
                          then null else d.channel_id end,
        requeue = false,
        last_error = case when p_outcome = 'sent' then null else left(p_error, 500) end
    where d.id = p_id;
  return v_status;
end;
$function$;

-- 20261217140200: The outcome of a claimed announcement: sent (with the message id), retry (a confirmed failure: after 1, 5, 15 and 60
-- minutes, the fifth ends failed), uncertain (never retried) or cancelled. Returns the status the row now has.
create function public.finish_release_announcement(p_id uuid, p_outcome text, p_message_id text DEFAULT NULL::text, p_error text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row public.discord_release_posts;
  v_status text;
  v_attempts integer;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'uncertain', 'cancelled')
     or (p_message_id is not null and p_message_id !~ '^[0-9]{15,25}$')
     or (p_outcome = 'sent' and p_message_id is null) then
    raise exception 'Invalid announcement outcome' using errcode = '22023';
  end if;
  select * into v_row from public.discord_release_posts d where d.id = p_id for update;
  if not found then
    raise exception 'Announcement not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'claiming' then
    raise exception 'The announcement is not claimed' using errcode = '55000';
  end if;
  v_attempts := v_row.attempts + case when p_outcome = 'retry' then 1 else 0 end;
  v_status := case
    when p_outcome <> 'retry' then p_outcome
    when v_attempts >= 5 then 'failed'
    else 'pending' end;
  update public.discord_release_posts d
    set status = v_status,
        attempts = v_attempts,
        next_attempt_at = case when v_status = 'pending'
          then now() + (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[v_attempts] end,
        claimed_at = case when v_status = 'pending' then null else d.claimed_at end,
        sent_at = case when v_status = 'sent' then now() else d.sent_at end,
        posted_at = case when v_status = 'sent' then now() else d.posted_at end,
        message_id = case when p_outcome in ('sent', 'uncertain') then p_message_id else d.message_id end,
        last_error = case when p_outcome = 'sent' then null else left(p_error, 500) end
    where d.id = p_id;
  return v_status;
end;
$function$;

-- 20261217140100: The outcome of a claimed job: sent (with the message id), retry (a confirmed failure: nothing was posted), uncertain (a post
-- may have happened; never retried) or cancelled. The retry and backoff rules live here only: the fifth confirmed failure ends
-- failed, earlier ones wait 1, 5, 15 and 60 minutes. Returns the new status.
create function public.finish_show_announcement_job(p_id uuid, p_outcome text, p_message_id text DEFAULT NULL::text, p_error text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row public.show_announcement_jobs;
  v_status text;
  v_attempts integer;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'uncertain', 'cancelled')
     or (p_message_id is not null and p_message_id !~ '^[0-9]{15,25}$')
     or (p_outcome = 'sent' and p_message_id is null) then
    raise exception 'Invalid announcement outcome' using errcode = '22023';
  end if;
  select * into v_row from public.show_announcement_jobs j where j.id = p_id for update;
  if not found then
    raise exception 'Job not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'claiming' then
    raise exception 'The job is not claimed' using errcode = '55000';
  end if;
  v_attempts := v_row.attempts + case when p_outcome = 'retry' then 1 else 0 end;
  v_status := case
    when p_outcome <> 'retry' then p_outcome
    when v_attempts >= 5 then 'failed'
    else 'pending' end;
  update public.show_announcement_jobs
    set status = v_status,
        attempts = v_attempts,
        next_attempt_at = case when v_status = 'pending'
          then now() + (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[v_attempts] end,
        claimed_at = case when v_status = 'pending' then null else claimed_at end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        message_id = coalesce(p_message_id, message_id),
        last_error = case when p_outcome = 'sent' then null else left(p_error, 500) end
    where id = p_id;
  return v_status;
end;
$function$;

create function public.get_my_calendar_feed()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row private.calendar_feed_credentials;
begin
  if not private.is_member() then
    raise exception 'Membership required' using errcode = '42501';
  end if;
  select * into v_row from private.calendar_feed_credentials c where c.user_id = auth.uid();
  if not found then
    return jsonb_build_object('active', false);
  end if;
  return jsonb_build_object('active', true, 'created_at', v_row.created_at, 'last_fetched_at', v_row.last_fetched_at);
end;
$function$;
comment on function public.get_my_calendar_feed() is
  'The caller''s own calendar feed status: whether a credential exists, when it was issued and when a calendar application last used it. Never returns the digest.';

-- The only publicly readable policy field; supports signed-out auth pages.
create function public.get_registration_mode()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select mode from private.registration_policy where singleton;
$function$;

-- The exposed wrappers run with the caller's privileges; the private functions
-- independently enforce membership and administrator authorization.
create function public.get_registration_settings()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select private.get_registration_settings(); $function$;

-- Global search for signed-in members; each result carries its entity's slug.
create function public.global_search(p_query text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
    select m.id, m.slug, m.title, m.venue, m.city, m.date_time, m.poster_url, m.rank,
           row_number() over (order by m.rank, m.date_time < now(),
             case when m.date_time >= now() then m.date_time end, m.date_time desc, m.id) as position
    from (
      select s.id, s.slug, s.title, s.venue, s.city, s.date_time, s.poster_url,
             coalesce(private.search_rank(s.title, b.names, query.q),
                      private.search_rank(s.title, concat_ws(' ', b.names, s.venue, s.city), query.q) + 1) as rank
      from query cross join public.shows s left join billed b on b.show_id = s.id
      where private.search_key(concat_ws(' ', s.title, b.names, s.venue, s.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  artists as (
    select m.id, m.slug, m.name, m.disambiguation, m.on_spotify, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select a.id, a.slug, a.artist_name as name, a.disambiguation, a.spotify_id is not null as on_spotify, a.image_url,
             private.search_rank(a.artist_name, a.disambiguation, query.q) as rank,
             (select count(distinct l.show_id) from public.show_lineup l where l.artist_id = a.id) as show_count
      from query cross join public.artists a
      where private.search_key(concat_ws(' ', a.artist_name, a.disambiguation)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  venues as (
    select m.id, m.slug, m.name, m.city, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.show_count desc, lower(m.name), m.id) as position
    from (
      select v.id, v.slug, v.name, v.city, v.image_url, private.search_rank(v.name, v.city, query.q) as rank,
             (select count(*) from public.shows s where s.venue_id = v.id) as show_count
      from query cross join public.venues v
      where private.search_key(concat_ws(' ', v.name, v.city)) like all (query.patterns)
    ) m
    order by position limit 6
  ),
  series as (
    select m.id, m.slug, m.name, m.image_url, m.rank, m.show_count,
           row_number() over (order by m.rank, m.latest desc nulls last, lower(m.name), m.id) as position
    from (
      select g.id, g.slug, g.name, g.artwork_url as image_url, private.search_rank(g.name, null, query.q) as rank,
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
$function$;

-- Layer 1: Supabase Auth "Before User Created" hook. Keep this name and
-- signature: the hook is configured by name in the Auth settings.
create function public.hook_before_user_created(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user jsonb := event -> 'user';
  v_mode text := public.get_registration_mode();
  v_error text;
begin
  v_error := private.registration_rejection(
    v_mode,
    lower(btrim(v_user ->> 'email')),
    v_user -> 'app_metadata' ->> 'provider',
    v_user -> 'is_anonymous' = 'true'::jsonb,
    v_user -> 'user_metadata' -> 'email_verified' = 'true'::jsonb,
    v_user -> 'user_metadata' ->> 'invite_token'
  );
  if v_error is not null then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', v_error));
  end if;
  return '{}'::jsonb;
end;
$function$;

-- 20261213120000: The daily allowance and each invitation's latest attempt. An attempt still "sending" after two minutes was interrupted:
-- it is reported as unknown (it may have been sent) and keeps counting.
create function public.invitation_email_state(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_used integer;
  v_next timestamptz;
begin
  perform private.require_invitation_admin();
  if p_limit is null or p_limit < 0 or p_limit > 1000 then
    raise exception using errcode = '22023', message = 'The daily invitation email limit must be between 0 and 1000.';
  end if;
  select count(*)::integer, min(s.requested_at) + interval '24 hours' into v_used, v_next
    from private.invitation_email_sends s
   where s.requested_at > now() - interval '24 hours' and private.invitation_email_counted(s.status);
  return jsonb_build_object(
    'allowance', jsonb_build_object('limit', p_limit, 'used', v_used, 'remaining', greatest(p_limit - v_used, 0),
                                    'next_slot_at', case when v_used >= p_limit then v_next end),
    'latest', coalesce((
      select jsonb_agg(jsonb_build_object(
               'invitation_id', l.invitation_id, 'attempt', l.attempt, 'requested_at', l.requested_at,
               'finished_at', l.finished_at, 'failure', l.failure,
               'current_link', l.token_issued_at = i.token_issued_at,
               'status', case when l.status = 'sending' and l.requested_at < now() - interval '2 minutes' then 'unknown' else l.status end))
        from (select distinct on (s.invitation_id) s.* from private.invitation_email_sends s
               order by s.invitation_id, s.attempt desc) l
        join public.invitations i on i.id = l.invitation_id), '[]'::jsonb));
end;
$function$;

create function public.invitation_preview(p_token text)
 RETURNS TABLE(state text, inviter text, email text, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_inv public.invitations%rowtype;
  v_confirmed timestamp with time zone;
begin
  if p_token ~ '^[0-9a-f]{64}$' then
    select * into v_inv from public.invitations i
     where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  end if;
  if v_inv.used_at is not null then
    select u.email_confirmed_at into v_confirmed from auth.users u where u.id = v_inv.used_by;
    -- The account it created is gone: the link opens nothing and names nobody.
    if not found then v_inv := null; end if;
  end if;
  if v_inv.id is null then
    return query select 'invalid'::text, null::text, null::text, null::timestamp with time zone;
    return;
  end if;
  return query select
    case
      when v_inv.used_at is not null and v_confirmed is null then 'pending'
      when v_inv.used_at is not null then 'used'
      when v_inv.revoked_at is not null then 'revoked'
      when v_inv.expires_at <= statement_timestamp() then 'expired'
      else 'valid'
    end,
    (select p.display_name from public.profiles p where p.id = v_inv.created_by),
    v_inv.email,
    v_inv.expires_at;
end;
$function$;
comment on function public.invitation_preview(p_token text) is
  'What the invitation page may say about the link it was opened with (MIG-108): state, inviter, address, expiry. Read only; it explains and never decides. Callable signed out: the token is the authority.';

-- p_expected_* are what the administrator saw (stale check, as MAINT-18). p_image_url null leaves the image alone.
-- p_candidates, when given, records the administrator's `link` decision in the same transaction. Returns a jsonb object
-- whose "status" is one of: linked, stale, conflict, invalid, not_found.
create function public.link_artist_spotify(p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text, p_image_url text, p_candidates jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_current_id text;
  v_current_image text;
  v_holder uuid;
  v_holder_name text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can link an artist to a Spotify profile.';
  end if;
  if p_artist_id is null or p_spotify_id is null or p_spotify_id !~ '^[A-Za-z0-9]{22}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select a.spotify_id, a.image_url into v_current_id, v_current_image
    from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_current_id is distinct from p_expected_spotify_id or v_current_image is distinct from p_expected_image_url then
    return jsonb_build_object('status', 'stale');
  end if;

  if p_spotify_id is distinct from v_current_id then
    select a.id, a.artist_name into v_holder, v_holder_name
      from public.artists a where a.spotify_id = p_spotify_id and a.id <> p_artist_id;
    if found then
      return jsonb_build_object('status', 'conflict', 'holder', jsonb_build_object('id', v_holder, 'artist_name', v_holder_name));
    end if;
  end if;

  update public.artists
     set spotify_id = p_spotify_id,
         spotify_url = 'https://open.spotify.com/artist/' || p_spotify_id,
         image_url = coalesce(p_image_url, image_url)
   where id = p_artist_id;

  if p_candidates is not null then
    insert into public.artist_identity_decisions (decided_by, decided_role, decision, spotify_id, artist_id, candidates, status, reviewed_by, reviewed_at)
    values (auth.uid(), 'administrator', 'link', p_spotify_id, p_artist_id, p_candidates, 'linked', auth.uid(), now());
  end if;
  return jsonb_build_object('status', 'linked');
exception
  when unique_violation then
    return jsonb_build_object('status', 'conflict');
  when check_violation then
    return jsonb_build_object('status', 'invalid');
end;
$function$;

-- The bulk writer: items are [{ "artist_id": uuid, "apple_music_id": text, "apple_music_url": text }]. It only links artists
-- that are still unlinked; there is no way to replace or unlink through it.
create function public.link_artists_apple_music(p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item jsonb;
  v_artist uuid;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can link artists to Apple Music.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Send between 1 and 100 artists at a time.';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_items) e loop
    v_artist := null;
    begin
      if jsonb_typeof(v_item) <> 'object' or coalesce(v_item ->> 'apple_music_id', '') = '' then
        -- An item without an id would unlink; the bulk writer never unlinks.
        v_result := jsonb_build_object('status', 'invalid');
      else
        v_artist := (v_item ->> 'artist_id')::uuid;
        v_result := private.apply_artist_apple_music(
          v_artist, v_item ->> 'apple_music_id', v_item ->> 'apple_music_url', null);
      end if;
    exception when others then
      v_result := jsonb_build_object('status', 'invalid');
    end;
    v_results := v_results || jsonb_build_array(jsonb_build_object('artist_id', v_artist) || v_result);
  end loop;
  return jsonb_build_object('results', v_results);
end;
$function$;

create function public.list_artist_identity_decisions(p_status text DEFAULT 'open'::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review identity decisions.';
  end if;
  if p_status is not null and p_status not in ('open', 'confirmed_separate', 'linked', 'consolidated', 'dismissed') then
    raise exception using errcode = '22023', message = 'Unknown decision status.';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc)
    from (
      select d.id, d.created_at, d.decision, d.decided_role, d.status, d.spotify_id, d.candidates, d.review_note, d.reviewed_at,
             d.artist_id, a.artist_name, a.slug as artist_slug, a.disambiguation as artist_disambiguation,
             p.display_name as decided_by_name, rp.display_name as reviewed_by_name
      from public.artist_identity_decisions d
      left join public.artists a on a.id = d.artist_id
      left join public.profiles p on p.id = d.decided_by
      left join public.profiles rp on rp.id = d.reviewed_by
      where p_status is null or d.status = p_status
      order by d.created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$function$;

create function public.list_registration_members(p_offset integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select private.list_registration_members(p_offset); $function$;

-- 20261217140000: A show's presales with the state of their deliveries. reminder_state: scheduled, delivering, sent, failed (confirmed not
-- sent), uncertain, not_sent (cancelled without the presale being cancelled, for example late), none or cancelled.
-- announcement_state: pending, claiming, announced, update_pending, cancel_pending, cancelled (removed), failed, uncertain,
-- or null when there is no message and none is coming. Every member sees the same list.
-- 20261222100000: A recycled show lists no presales (their links and codes are not shown). The presales were already cancelled when it was recycled.
create function public.list_show_presales(p_show_id uuid)
 RETURNS TABLE(id uuid, show_id uuid, presale_type text, starts_at timestamp with time zone, time_zone text, provider text, link text, shareable_code text, cancelled_at timestamp with time zone, can_manage boolean, reminder_state text, reminder_at timestamp with time zone, announcement_state text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  return query
    select p.id, p.show_id, p.presale_type, p.starts_at, p.time_zone, p.provider, p.link, p.shareable_code, p.cancelled_at,
           coalesce(p.created_by = auth.uid(), false) or (select private.is_admin()),
           case when p.cancelled_at is not null then 'cancelled'
                when r.id is null then 'none'
                when r.status = 'pending' then 'scheduled'
                when r.status = 'claiming' then 'delivering'
                when r.status = 'cancelled' then 'not_sent'
                else r.status end,
           r.scheduled_for,
           case when a.id is null then null
                when a.status = 'pending' and a.message_id is null then 'pending'
                when a.status = 'pending' and p.cancelled_at is not null then 'cancel_pending'
                when a.status = 'pending' then 'update_pending'
                when a.status = 'sent' then 'announced'
                when a.status = 'cancelled' and a.message_id is null then null
                else a.status end
      from public.presales p
      left join public.presale_deliveries r on r.presale_id = p.id and r.kind = 'reminder'
      left join public.presale_deliveries a on a.presale_id = p.id and a.kind = 'announcement'
      where p.show_id = p_show_id
        and not exists (select 1 from public.shows s where s.id = p.show_id and s.recycled_at is not null)
      order by (p.cancelled_at is not null), p.starts_at, p.created_at;
end;
$function$;

-- Marks identities the member owns as reconciled. Identities the member does not own are ignored, so a caller can never
-- mark another member's claim. Idempotent. Returns how many were newly marked.
create function public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_marked integer;
begin
  if p_user is null or p_identity_ids is null then
    raise exception using errcode = '22023', message = 'A member and a list of identities are required.';
  end if;
  insert into private.legacy_reconciliations (user_id, legacy_identity_id)
    select li.user_id, li.id from public.legacy_identities li
     where li.user_id = p_user and li.id = any (p_identity_ids)
  on conflict do nothing;
  get diagnostics v_marked = row_count;
  return v_marked;
end;
$function$;

create function public.member_badges(p_member uuid)
 RETURNS TABLE(badge_key text, scope_year integer, unlocked_at timestamp with time zone, secret_kind text, secret_name text, secret_description text, secret_image_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with earned as (
    select b.badge_key, b.scope_year, b.unlocked_at, b.metadata
    from public.user_badges b
    where (select private.is_member())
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
comment on function public.member_badges(p_member uuid) is
  'Community badge projection (MIG-026, revised by MIG-031 and MIG-040): one member''s earned active and superseded registry badges and earned secret badges (archived included) with their display fields. Retired and financial keys and locked secret badges are never returned.';

-- p_expected_shows is the number of shows the administrator saw in the preview; any other current number means the
-- preview is stale and nothing changes. Returns jsonb with "status": merged, stale, not_found or invalid.
-- 20261222100000: Only the live shows are counted for the preview the administrator confirmed; every show that uses the venue moves.
create function public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_source public.venues;
  v_target public.venues;
  v_shows integer;
  v_moved integer;
  v_before jsonb;
  v_alias record;
  v_moved_aliases integer := 0;
  v_dropped text[] := '{}';
  v_kept_name boolean := false;
  v_key text;
  v_country text;
  v_region text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge venues.';
  end if;
  if p_source is null or p_target is null or p_source = p_target or p_expected_shows is null or p_expected_shows < 0 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  -- Both rows, always in the same order, so two opposite merges cannot deadlock.
  perform 1 from public.venues v where v.id in (p_source, p_target) order by v.id for update;
  select * into v_source from public.venues v where v.id = p_source;
  select * into v_target from public.venues v where v.id = p_target;
  if v_source.id is null or v_target.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- The count the administrator saw is the live shows; the update below moves recycled shows too, so a restored show never
  -- points at the removed venue.
  select count(*)::integer into v_shows from public.shows s where s.venue_id = p_source and s.recycled_at is null;
  if v_shows <> p_expected_shows then
    return jsonb_build_object('status', 'stale', 'show_count', v_shows);
  end if;

  -- Region and country (MIG-095): a region either side lacks is carried to the destination; two different values are never
  -- overwritten, the administrator resolves it first by making the destination's region right in the venue editor.
  if v_source.country is not null and v_target.country is not null and v_source.country <> v_target.country
     or v_source.region is not null and v_target.region is not null
        and lower(btrim(v_source.region)) <> lower(btrim(v_target.region)) then
    return jsonb_build_object('status', 'region_conflict',
      'source', jsonb_build_object('region', v_source.region, 'country', v_source.country),
      'target', jsonb_build_object('region', v_target.region, 'country', v_target.country));
  end if;
  v_country := coalesce(v_target.country, v_source.country);
  v_region := coalesce(v_target.region, v_source.region);
  if v_country is distinct from v_target.country or v_region is distinct from v_target.region then
    update public.venues v set country = v_country, region = v_region where v.id = p_target;
  end if;

  v_before := private.venue_alias_list(p_target);

  -- Shows: only the venue identity moves. Each show keeps its own venue and city text (the historical record); the
  -- existing row triggers audit each change in this transaction's event.
  update public.shows s set venue_id = p_target where s.venue_id = p_source;
  get diagnostics v_moved = row_count;

  -- Aliases of the source move when the destination does not already answer to them and no other venue in the
  -- destination's city does; the rest are dropped and reported.
  for v_alias in select al.id, al.alias, al.alias_key from public.venue_aliases al where al.venue_id = p_source order by al.alias loop
    if v_alias.alias_key = private.venue_key(v_target.name)
       or exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_alias.alias_key) then
      delete from public.venue_aliases al where al.id = v_alias.id;
    elsif private.venue_name_taken(v_target.city, v_alias.alias_key, array[p_source, p_target]) is not null then
      delete from public.venue_aliases al where al.id = v_alias.id;
      v_dropped := v_dropped || v_alias.alias;
    else
      update public.venue_aliases al set venue_id = p_target where al.id = v_alias.id;
      v_moved_aliases := v_moved_aliases + 1;
    end if;
  end loop;

  -- The source's own name becomes an alias of the destination, so imports and searches still find it.
  v_key := private.venue_key(v_source.name);
  if v_key <> private.venue_key(v_target.name)
     and not exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_key)
     and private.venue_name_taken(v_target.city, v_key, array[p_source, p_target]) is null
     and char_length(btrim(v_source.name)) between 1 and 200 then
    insert into public.venue_aliases (venue_id, alias, alias_key) values (p_target, btrim(v_source.name), v_key);
    v_kept_name := true;
  end if;

  -- Old links: every slug the source ever had now opens the destination.
  update public.entity_slugs es set entity_id = p_target where es.entity_type = 'venue' and es.entity_id = p_source;

  perform private.audit_venue_note(p_target, jsonb_build_object(
    'merged_venue', jsonb_build_object('to', v_source.name || ', ' || v_source.city),
    'shows_moved', jsonb_build_object('to', v_moved))
    || case when private.venue_alias_list(p_target) is distinct from v_before
         then jsonb_build_object('aliases', jsonb_build_object('from', v_before, 'to', private.venue_alias_list(p_target)))
         else '{}'::jsonb end);

  delete from public.venues v where v.id = p_source;

  return jsonb_build_object('status', 'merged', 'target', p_target, 'shows_moved', v_moved,
    'aliases_moved', v_moved_aliases, 'aliases_dropped', to_jsonb(v_dropped), 'name_kept_as_alias', v_kept_name,
    'aliases', private.venue_alias_list(p_target), 'region_carried', v_country is distinct from v_target.country or v_region is distinct from v_target.region);
end;
$function$;

-- 20261228100000: Which of the given shows the caller may still delete themselves: only shows the caller added, live, inside the window. blocked is true
-- when another member has since added a record (the control then explains instead of deleting). Other shows are not listed at all, so
-- the answer reveals nothing about who added a show to anyone but its creator.
create function public.my_show_self_delete_windows(p_show_ids uuid[])
 RETURNS TABLE(show_id uuid, deletable_until timestamp with time zone, blocked boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not (select private.is_member()) or p_show_ids is null or cardinality(p_show_ids) = 0 then
    return;
  end if;
  return query
    select c.show_id,
           c.registered_at + (select private.show_self_delete_window()),
           private.show_has_other_member_records(c.show_id, v_actor)
      from private.show_creators c
      join public.shows s on s.id = c.show_id and s.recycled_at is null
     where c.show_id = any (p_show_ids)
       and c.created_by = v_actor
       and now() <= c.registered_at + (select private.show_self_delete_window());
end;
$function$;

-- 20261231170000: What an import of the chosen year still has to fetch. Resume (the default) takes only the tracked artists with no snapshot for that
-- year. Refresh also takes the year's snapshots older than the refresh start day, oldest first. No other year is ever touched.
create function public.next_popularity_artists(p_year integer, p_limit integer DEFAULT 6, p_refresh boolean DEFAULT false)
 RETURNS TABLE(artist_id uuid, spotify_id text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_since date;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  if not private.popularity_year_ok(p_year) then
    raise exception 'That year cannot be imported' using errcode = '22023';
  end if;
  if p_refresh then
    select since into v_since from private.popularity_refresh where year = p_year;
  end if;
  return query
    select a.id, a.spotify_id
      from public.artists a
      left join public.artist_popularity p on p.artist_id = a.id and p.year = p_year
     where a.spotify_id is not null
       and (p.artist_id is null or (v_since is not null and p.retrieved_on < v_since))
     order by (p.artist_id is not null), p.retrieved_on, a.artist_name, a.id
     limit greatest(1, least(coalesce(p_limit, 6), 10));
end;
$function$;

-- 20261220100000: Of the given accounts, the ones that are active members.
create function public.notification_active_members(p_ids uuid[])
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(p.id), '{}'::uuid[])
    from public.profiles p
   where p.id = any (coalesce(p_ids, '{}'::uuid[]))
     and cardinality(coalesce(p_ids, '{}'::uuid[])) <= 500
     and private.account_is_active(p.id);
$function$;
comment on function public.notification_active_members(p_ids uuid[]) is
  'Of up to 500 accounts, the active members, for the service-role notification job. SECURITY DEFINER; service role only.';

-- 20261230100000: Upcoming shows (not recycled, starting after p_now and within a year) whose lineup holds a listed artist, for members whose
-- entry has alerts on and who have not already answered Going or Maybe for that show. Inactive accounts are left out. The
-- consumer's dedup key (member, artist, show) makes each alert once only.
create function public.notification_bucket_list_candidates(p_now timestamp with time zone)
 RETURNS TABLE(user_id uuid, artist_id uuid, artist_name text, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct b.user_id, b.artist_id, a.artist_name, s.id, s.title, s.venue, s.city, s.date_time
    from public.artist_bucket_list b
    join public.artists a on a.id = b.artist_id
    join public.show_lineup l on l.artist_id = b.artist_id
    join public.shows s on s.id = l.show_id and s.recycled_at is null
                       and s.date_time > p_now and s.date_time < p_now + interval '1 year'
   where b.alerts
     and private.account_is_active(b.user_id)
     and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = b.user_id and r.status in ('going', 'maybe'))
   order by s.date_time, b.user_id
   limit 5000;
$function$;
comment on function public.notification_bucket_list_candidates(p_now timestamp with time zone) is
  'Upcoming shows whose lineup holds an artist a member listed with alerts on, for the service-role bucket list alert step (FT-0140). Excludes recycled shows, inactive accounts and shows the member already answered Going or Maybe. SECURITY DEFINER; service role only.';

-- 20261229100000: Planned sets that start inside the window, on a different stage than the member's previous planned set the same day. A set with
-- no stage, or no earlier planned set within 12 hours, needs no reminder. Shows in the recycling bin and accounts that are not
-- active are left out (the rule for every service-role show read).
create function public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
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
      join public.shows s on s.id = i.show_id and s.recycled_at is null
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
   order by k.starts_at, k.user_id
   limit 5000;
$function$;
comment on function public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone) is
  'Planned sets that start in a window of at most 48 hours on a different stage than the member''s previous planned set, for the service-role stage-change reminder step (FT-0174). Excludes recycled shows and inactive accounts. SECURITY DEFINER; service role only.';

-- 20261220100000: Active members who are Going to a show that starts in the window, with when they last answered.
create function public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, title text, date_time timestamp with time zone, venue text, city text, user_id uuid, rsvp_updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, s.title, s.date_time, s.venue, s.city, r.user_id, r.updated_at
    from public.shows s
    join public.rsvps r on r.show_id = s.id
    join public.profiles p on p.id = r.user_id
   where s.recycled_at is null and s.date_time > p_from and s.date_time <= p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$function$;
comment on function public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone) is
  'Active members who are Going to a show starting within a window of at most 14 days, for the service-role reminder step. SECURITY DEFINER; service role only.';

-- 20261221100000: Pairs of (show, member): started in the window, the member is Going and has not answered the review.
create function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, r.user_id
    from public.shows s
    join public.rsvps r on r.show_id = s.id
   where s.recycled_at is null and s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and r.status = 'going' and r.user_id is not null
     and private.account_is_active(r.user_id)
     and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id)
   order by s.date_time, r.user_id
   limit 5000;
$function$;
comment on function public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone) is
  'Active members who are Going to a show that started within a window of at most 14 days and have not answered its post-show review, for the service-role attendance-review step (FT-0074). SECURITY DEFINER; service role only.';

-- 20261221100000: The shows of those pairs, with the published timetable (when a show is over) and the group they belong to. Whether a group is a
-- Festival is read by the job from the group's id and type, which service_role may already read; no function here touches the
-- group table (an invariant of the baseline tests: only the audit log and the data overview do).
create function public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, title text, date_time timestamp with time zone, venue text, city text, series_id uuid, schedule jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, s.title, s.date_time, s.venue, s.city, s.series_id,
         coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at)
                     from public.show_schedule_items i where i.show_id = s.id), '[]'::jsonb)
    from public.shows s
   where s.recycled_at is null and s.date_time >= p_from and s.date_time < p_to and p_to - p_from <= interval '14 days'
     and exists (select 1 from public.rsvps r
                  where r.show_id = s.id and r.status = 'going' and r.user_id is not null and private.account_is_active(r.user_id)
                    and not exists (select 1 from public.attendance_reviews a where a.show_id = s.id and a.user_id = r.user_id))
   order by s.date_time, s.id
   limit 2000;
$function$;
comment on function public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone) is
  'The shows behind notification_review_candidates, with their published timetable and group, for the service-role attendance-review step (FT-0074). SECURITY DEFINER; service role only.';

-- 20261221100000: Every day of the given groups near the window, with its timetable: a festival edition is over only when its last day is.
create function public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(show_id uuid, title text, date_time timestamp with time zone, venue text, city text, series_id uuid, schedule jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, s.title, s.date_time, s.venue, s.city, s.series_id,
         coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at)
                     from public.show_schedule_items i where i.show_id = s.id), '[]'::jsonb)
    from public.shows s
   where s.recycled_at is null and s.series_id = any (coalesce(p_series, '{}'::uuid[])) and cardinality(coalesce(p_series, '{}'::uuid[])) <= 50
     and s.date_time >= p_from - interval '10 days' and s.date_time < p_to + interval '30 days' and p_to - p_from <= interval '14 days'
   order by s.date_time, s.id
   limit 2000;
$function$;
comment on function public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone) is
  'The days of up to 50 groups near a window, with their timetables, for the service-role attendance-review step (FT-0074). SECURITY DEFINER; service role only.';

-- 20261220100000: The active members who answered Going or Maybe for one show.
create function public.notification_show_audience(p_show uuid)
 RETURNS TABLE(user_id uuid, status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.user_id, r.status
    from public.rsvps r
    join public.profiles p on p.id = r.user_id
   where r.show_id = p_show and not exists (select 1 from public.shows s where s.id = p_show and s.recycled_at is not null)
     and r.status in ('going', 'maybe') and r.user_id is not null
     and private.account_is_active(r.user_id);
$function$;
comment on function public.notification_show_audience(p_show uuid) is
  'The active members who answered Going or Maybe for a show, for the service-role notification job. SECURITY DEFINER; service role only.';

-- Claimed identities of the member that no reconciliation has covered yet.
-- SECURITY DEFINER: reads a private table. Authorization is the grant: service role only (server code after its own
-- session check), the same pattern as public.award_badges.
create function public.pending_legacy_reconciliation(p_user uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(li.id order by li.id), '{}'::uuid[])
    from public.legacy_identities li
   where li.user_id = p_user
     and not exists (select 1 from private.legacy_reconciliations r
                      where r.user_id = li.user_id and r.legacy_identity_id = li.id);
$function$;

-- 20261231170000: Progress for the year and the request budget of the current period.
create function public.popularity_status(p_year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start timestamp with time zone;
  v_used integer;
  v_since date;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  select since into v_since from private.popularity_refresh where year = p_year;
  select period_start, attempted into v_start, v_used from private.provider_quota where provider = 'songstats';
  if v_start is null or now() >= v_start + interval '24 hours' then
    v_start := null;
    v_used := 0;
  end if;
  return jsonb_build_object(
    'year', p_year,
    'tracked', (select count(*) from public.artists a where a.spotify_id is not null),
    'done', (select count(*) from public.artist_popularity p join public.artists a on a.id = p.artist_id where p.year = p_year),
    'refresh_since', v_since,
    'stale', case when v_since is null then 0 else (select count(*) from public.artist_popularity p where p.year = p_year and p.retrieved_on < v_since) end,
    'unavailable', (select count(*) from public.artist_popularity p where p.year = p_year and p.spotify_listeners is null),
    'attempted', v_used,
    'cap', 18,
    'period_ends', case when v_start is null then null else v_start + interval '24 hours' end,
    'last_retrieved', (select max(p.retrieved_on) from public.artist_popularity p));
end;
$function$;

-- 20261222100000: Permanent deletion of recycled shows: only a show that is in the bin can be deleted for good, all or none. The deletion
-- cascades to the records the show held, exactly as the earlier direct deletion did (the audit trigger records the show and
-- its lineup first). The confirmation is the administrator's; the audit note says it was a permanent deletion.
create function public.purge_recycled_shows(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
  v_unavailable uuid[];
  v_id uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can delete shows permanently.';
  end if;
  v_ids := private.recycling_ids(p_ids);
  perform 1 from public.shows s where s.id = any (v_ids) order by s.id for update;
  select coalesce(array_agg(x), '{}') into v_unavailable from unnest(v_ids) x
   where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is not null);
  if cardinality(v_unavailable) > 0 then
    return jsonb_build_object('status', 'stale', 'unavailable', to_jsonb(v_unavailable));
  end if;
  foreach v_id in array v_ids loop
    perform private.audit_show_note(v_id, jsonb_build_object('purged', jsonb_build_object('to', 'Permanently deleted from the recycling bin')));
  end loop;
  delete from public.shows where id = any (v_ids);
  return jsonb_build_object('status', 'purged', 'count', cardinality(v_ids));
end;
$function$;

-- SECURITY DEFINER: the revocation columns change only here. Authorization: execute is granted to service_role only, and
-- the audited actor must be an administrator (the route names the signed-in administrator after requireAdmin()).
create function public.reactivate_secret_badge(p_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor record;
  v_definition public.secret_badge_definitions;
begin
  select a.kind, a.is_admin into v_actor from private.audit_actor() a;
  if v_actor.kind is distinct from 'member' or not coalesce(v_actor.is_admin, false) then
    raise exception using errcode = '42501', message = 'Only an administrator can reactivate a secret badge.';
  end if;
  if p_id is null or p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then
    raise exception using errcode = '22023', message = 'A reactivation needs a reason of 3 to 300 characters.';
  end if;

  -- Award writers hold the epoch lock until they commit: wait for any in flight, then hold the definition.
  perform 1 from private.badge_input_epoch where singleton for update;
  select * into v_definition from public.secret_badge_definitions d where d.id = p_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'secret_badge_not_found';
  end if;
  if v_definition.revoked_at is null then
    return jsonb_build_object('reactivated', false);
  end if;

  perform set_config('show_tracker.badge_reactivation', p_id::text, true);
  update public.secret_badge_definitions d
     set revoked_at = null, revoked_reason = null, archived_at = null
   where d.id = p_id;
  perform set_config('show_tracker.badge_reactivation', '', true);

  update private.audit_changes c
     set changes = c.changes || jsonb_build_object('reactivation_reason', jsonb_build_object('to', btrim(p_reason)))
   where c.event_id = private.audit_event() and c.entity_type = 'secret_badge' and c.entity_id = p_id;

  return jsonb_build_object('reactivated', true, 'revoked_at', v_definition.revoked_at);
end;
$function$;
comment on function public.reactivate_secret_badge(p_id uuid, p_reason text) is
  'MAINT-19 correction (MIG-049): an administrator reactivates a revoked secret badge as an ordinary active badge; no award is restored, evaluation awards it again, atomically and audited.';

create function public.read_badge_input_epoch()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.epoch::text from private.badge_input_epoch e where e.singleton
$function$;

-- 20261220100000: The due, unprocessed events (oldest first), as a JSON array.
create function public.read_due_notification_events(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception using errcode = '22023', message = 'The limit is 1 to 200.';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'subject_id', e.subject_id, 'actor_id', e.actor_id,
                                                 'payload', e.payload, 'created_at', e.created_at) order by e.id), '[]'::jsonb)
      from (select * from private.notification_events x
             where x.processed_at is null and x.process_after <= now() order by x.id limit p_limit) e
  );
end;
$function$;
comment on function public.read_due_notification_events(p_limit integer) is
  'The due, unprocessed outbox events for the notification job. Service role only; SECURITY DEFINER because no role holds a privilege on private.notification_events; reads only.';

-- 20261231170000: Records one result. The Spotify identity must be the artist's own, so a result can never be filed under the wrong artist.
-- An empty value object (the provider does not know the artist) records the attempt without overwriting an earlier snapshot, and a refresh keeps
-- the last known figure where the provider now returns none. Only the named year's row changes.
create function public.record_artist_popularity(p_artist_id uuid, p_year integer, p_spotify_id text, p_values jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_known boolean;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  if not private.popularity_year_ok(p_year) then
    raise exception 'That year cannot be imported' using errcode = '22023';
  end if;
  if not exists (select 1 from public.artists a where a.id = p_artist_id and a.spotify_id = p_spotify_id) then
    raise exception 'The Spotify identity is not this artist''s' using errcode = '22023';
  end if;
  v_known := p_values is not null and p_values <> '{}'::jsonb;
  insert into public.artist_popularity as t (artist_id, year, spotify_id, songstats_artist_id, retrieved_on, spotify_listeners, spotify_followers,
      tracklist_unique_support, tracklist_total_support, beatport_dj_charts, traxsource_dj_charts)
  values (p_artist_id, p_year, p_spotify_id, nullif(p_values ->> 'songstats_artist_id', ''), current_date,
      (p_values ->> 'spotify_listeners')::bigint, (p_values ->> 'spotify_followers')::bigint,
      (p_values ->> 'tracklist_unique_support')::integer, (p_values ->> 'tracklist_total_support')::integer,
      (p_values ->> 'beatport_dj_charts')::integer, (p_values ->> 'traxsource_dj_charts')::integer)
  on conflict (artist_id, year) do update set
      spotify_id = case when v_known then excluded.spotify_id else t.spotify_id end, songstats_artist_id = coalesce(excluded.songstats_artist_id, t.songstats_artist_id), retrieved_on = excluded.retrieved_on,
      spotify_listeners = coalesce(excluded.spotify_listeners, t.spotify_listeners), spotify_followers = coalesce(excluded.spotify_followers, t.spotify_followers),
      tracklist_unique_support = coalesce(excluded.tracklist_unique_support, t.tracklist_unique_support),
      tracklist_total_support = coalesce(excluded.tracklist_total_support, t.tracklist_total_support),
      beatport_dj_charts = coalesce(excluded.beatport_dj_charts, t.beatport_dj_charts),
      traxsource_dj_charts = coalesce(excluded.traxsource_dj_charts, t.traxsource_dj_charts);
end;
$function$;

-- One counts-only event per backfill run. The actor is resolved as for every audited write (x-audit-actor or System).
create function public.record_badge_backfill(p_summary jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_members integer;
  v_failures integer;
  v_awards integer;
begin
  if p_summary is null or jsonb_typeof(p_summary) <> 'object'
     or coalesce(jsonb_typeof(p_summary -> 'members'), '') <> 'number'
     or coalesce(jsonb_typeof(p_summary -> 'failures'), '') <> 'number'
     or coalesce(jsonb_typeof(p_summary -> 'awards'), '') <> 'number' then
    raise exception using errcode = '22023', message = 'A backfill summary has members, failures and awards counts.';
  end if;
  v_members := (p_summary ->> 'members')::integer;
  v_failures := (p_summary ->> 'failures')::integer;
  v_awards := (p_summary ->> 'awards')::integer;
  if least(v_members, v_failures, v_awards) < 0 then
    raise exception using errcode = '22023', message = 'Backfill counts cannot be negative.';
  end if;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'badge_backfill', gen_random_uuid(), 'Badge backfill', 'created',
          jsonb_build_object('members', jsonb_build_object('to', v_members),
                             'failures', jsonb_build_object('to', v_failures),
                             'awards', jsonb_build_object('to', v_awards)));
end;
$function$;

create function public.record_show_import_poster(p_id uuid, p_hash text, p_url text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_op private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.status <> 'pending' then
    raise exception using errcode = 'PT409', message = 'This import has already finished.';
  end if;
  if coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' or not (p_hash = any (v_op.expected_posters)) then
    raise exception using errcode = '22023', message = 'That poster is not part of this import.';
  end if;
  if coalesce(p_url, '') !~ ('^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/posters/import-'
                             || p_id::text || '-' || case when v_op.approved_plan is null then left(p_hash, 16) else p_hash end || '\.(jpg|png|webp)$') then
    raise exception using errcode = '22023', message = 'That poster address does not belong to this import.';
  end if;
  update private.show_imports i set posters = i.posters || jsonb_build_object(p_hash, p_url) where i.id = p_id;
end;
$function$;

-- 20261217140300: A claim older than 10 minutes. A post or a reminder may have happened: uncertain, never retried. An edit or a retraction
-- of a known message cannot create a second post: tried again, or failed on the fifth attempt. The bot calls this and holds no
-- threshold of its own. Returns how many presale deliveries, show jobs and release announcements it settled.
create function public.recover_stale_announcement_claims()
 RETURNS TABLE(presale_announcements integer, show_jobs integer, release_announcements integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_presales integer;
  v_more integer;
  v_jobs integer;
  v_releases integer;
begin
  -- Reminders first: closing one queues its posted announcement.
  update public.presale_deliveries d
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where d.kind = 'reminder' and d.status = 'claiming' and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_presales = row_count;
  update public.presale_deliveries d
    set status = case when d.attempts + 1 >= 5 and not d.requeue then 'failed' else 'pending' end,
        attempts = case when d.requeue then 0 else d.attempts + 1 end,
        next_attempt_at = null, claimed_at = null, requeue = false, last_error = 'claim expired'
    where d.kind = 'announcement' and d.status = 'claiming' and d.message_id is not null
      and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_more = row_count;
  v_presales := v_presales + v_more;
  update public.presale_deliveries d
    set status = 'uncertain', requeue = false, last_error = 'claim expired; outcome uncertain'
    where d.kind = 'announcement' and d.status = 'claiming' and d.message_id is null
      and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_more = row_count;
  v_presales := v_presales + v_more;

  update public.show_announcement_jobs j
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where j.status = 'claiming' and j.claimed_at < now() - interval '10 minutes';
  get diagnostics v_jobs = row_count;

  update public.discord_release_posts d
    set status = 'uncertain', last_error = 'claim expired; outcome uncertain'
    where d.status = 'claiming' and d.claimed_at < now() - interval '10 minutes';
  get diagnostics v_releases = row_count;

  return query select v_presales, v_jobs, v_releases;
end;
$function$;

create function public.recycle_shows(p_ids uuid[], p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can delete shows.';
  end if;
  return private.recycle_show_rows(p_ids, p_note, (select auth.uid()));
end;
$function$;

-- 20261213120000: Issues a new signup link on the same invitation: the previous link stops working at once, the legacy identity mappings and
-- the note stay. Refused for a used or revoked invitation and while an email of the current link is being sent. The row
-- lock orders it against registration (private.guard_registration_insert locks the same row): whichever commits first wins.
create function public.regenerate_invitation_link(p_invitation uuid, p_token_hash text, p_days integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_inv public.invitations;
  v_at timestamptz := now();
  v_label text;
begin
  perform private.require_invitation_admin();
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'A link is stored as its SHA-256 hash.';
  end if;
  if p_days is null or p_days not in (1, 3, 7, 14, 30) then
    raise exception using errcode = '22023', message = 'A link is valid for 1, 3, 7, 14 or 30 days.';
  end if;

  select * into v_inv from public.invitations i where i.id = p_invitation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_inv.used_at is not null then return jsonb_build_object('ok', false, 'reason', 'used'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if exists (select 1 from private.invitation_email_sends s
              where s.invitation_id = p_invitation and s.status = 'sending' and s.requested_at >= now() - interval '2 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'in_progress');
  end if;

  update public.invitations i
     set token_hash = p_token_hash, token_issued_at = v_at, expires_at = v_at + make_interval(days => p_days)
   where i.id = p_invitation;

  -- The audit label masks the address (first character and domain), so the log never keeps a full address that member
  -- removal later anonymises on the invitation. Neither link nor hash is recorded.
  v_label := case when position('@' in v_inv.email) > 1
                  then left(v_inv.email, 1) || chr(8230) || substr(v_inv.email, position('@' in v_inv.email))
                  else 'Invitation' end;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  values (private.audit_event(), 'invitation', v_inv.id, v_label, null, 'updated',
          jsonb_build_object('token_issued_at', jsonb_build_object('from', v_inv.token_issued_at, 'to', v_at),
                             'expires_at', jsonb_build_object('from', v_inv.expires_at, 'to', v_at + make_interval(days => p_days))))
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);

  return jsonb_build_object('ok', true, 'token_issued_at', v_at, 'expires_at', v_at + make_interval(days => p_days));
end;
$function$;

-- 20261220100000: A member enables push on this device. If another account on the same browser held the endpoint, it moves to the signed-in
-- member (the previous member stops receiving here, which is the shared-device protection). At most 10 devices a member.
-- SECURITY DEFINER because moving the endpoint changes a row the caller does not own; it takes the member from auth.uid()
-- only, requires membership, and fixes search_path.
create function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
  v_id uuid;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can turn on notifications.';
  end if;
  if v_label is not null and char_length(v_label) > 80 then
    v_label := left(v_label, 80);
  end if;
  -- Serializes concurrent registrations of one member so the device limit holds.
  perform pg_advisory_xact_lock(hashtextextended('push_subscriptions:' || v_user::text, 0));
  delete from public.push_subscriptions s where s.endpoint = p_endpoint and s.user_id <> v_user;
  select s.id into v_id from public.push_subscriptions s where s.endpoint = p_endpoint and s.user_id = v_user;
  if v_id is null and (select count(*) from public.push_subscriptions s where s.user_id = v_user) >= 10 then
    raise exception using errcode = '22023', hint = 'notifications', message = 'You can turn notifications on for up to 10 devices. Remove one first.';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, endpoint_digest, p256dh, auth, label)
  values (v_user, p_endpoint, encode(sha256(convert_to(p_endpoint, 'UTF8')), 'hex'), p_p256dh, p_auth, v_label)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, label = coalesce(excluded.label, public.push_subscriptions.label),
        failure_count = 0, last_failure_at = null
  returning id into v_id;
  return v_id;
end;
$function$;
comment on function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text) is
  'A member turns on Web Push on this device. Moves the endpoint from any other account on the same browser. SECURITY DEFINER: takes the member from auth.uid() only and writes only that member''s row. Returns the device id.';

-- The Music feed: a release is listed when any artist identity that recorded it or is credited on it is tracked.
create function public.release_feed(p_since date)
 RETURNS SETOF public.releases
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select r.*
    from public.releases r
   where r.release_date >= p_since
     and exists (
       select 1 from public.artists a
        where a.is_active is true
          and (a.id = r.artist_id
               or (a.spotify_id is not null
                   and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id)))))
$function$;

create function public.release_show_import_posters(p_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_op private.show_imports;
  v_free text[];
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id for update;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.status <> 'pending' or v_op.approved_plan is not null then
    return '{}';
  end if;
  select coalesce(array_agg(p.value), '{}') into v_free
    from jsonb_each_text(v_op.posters) p
   where not exists (select 1 from public.shows s where s.poster_url = p.value);
  update private.show_imports i
     set posters = (select coalesce(jsonb_object_agg(p.key, p.value), '{}'::jsonb)
                      from jsonb_each_text(i.posters) p where not (p.value = any (v_free)))
   where i.id = p_id;
  return v_free;
end;
$function$;

create function public.relist_bucket_artist(p_artist_id uuid)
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
  -- The lock makes two devices one decision: the second finds an entry that starts now and has no show of its own.
  select b.created_at into v_listed from public.artist_bucket_list b where b.user_id = v_user and b.artist_id = p_artist_id for update;
  if v_listed is null or v_listed >= now() or not exists (
    select 1 from public.show_lineup l
      join public.shows s on s.id = l.show_id and s.recycled_at is null and s.date_time >= v_listed and s.date_time <= now()
      join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
     where l.artist_id = p_artist_id) then
    return false;
  end if;
  insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values (v_user, p_artist_id, v_listed, now());
  update public.artist_bucket_list b set created_at = now() where b.user_id = v_user and b.artist_id = p_artist_id;
  return true;
end;
$function$;
comment on function public.relist_bucket_artist(p_artist_id uuid) is
  'Lists an artist the caller has seen again (MIG-107): closes their entry into artist_bucket_history and starts a new one now. False when there is no entry with a show since it was made. Acts only for auth.uid().';

create function public.remove_discord_rsvp_from_main()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Retired (DEC-352, MIG-054): see public.sync_discord_rsvp_to_main(). It used to delete from public.rsvps by name.
  return old;
end;
$function$;
comment on function public.remove_discord_rsvp_from_main() is
  'RETIRED no-op (MIG-054, DEC-352). Formerly deleted from public.rsvps when a public.discord_rsvps row was deleted.';

create function public.remove_venue_alias(p_venue_id uuid, p_alias text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage venue aliases.';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  perform 1 from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_before := private.venue_alias_list(p_venue_id);
  delete from public.venue_aliases a where a.venue_id = p_venue_id and a.alias_key = private.venue_key(p_alias);
  if not found then
    return jsonb_build_object('status', 'unchanged', 'aliases', v_before);
  end if;
  perform private.audit_venue_note(p_venue_id, jsonb_build_object('aliases',
    jsonb_build_object('from', v_before, 'to', private.venue_alias_list(p_venue_id))));
  return jsonb_build_object('status', 'removed', 'aliases', private.venue_alias_list(p_venue_id));
end;
$function$;

-- The entity a slug was issued to, current or earlier, including a deleted one (the page then reports it missing, as
-- its UUID does). Nothing else from the history is readable.
create function public.resolve_entity_slug(p_type text, p_slug text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.entity_id from public.entity_slugs s
   where (select private.is_member()) and s.entity_type = p_type and s.slug = p_slug
$function$;

-- 20261222100000: Restores recycled shows exactly as they were: the row, its lineup and every record that was kept. A show that is not in the
-- bin makes the call 'stale'. The result flags a restored show that now looks like another live show (same title, same New York
-- date) so the administrator can review it; nothing is merged or changed.
create function public.restore_recycled_shows(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
  v_unavailable uuid[];
  v_id uuid;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage the recycling bin.';
  end if;
  v_ids := private.recycling_ids(p_ids);
  perform 1 from public.shows s where s.id = any (v_ids) order by s.id for update;
  select coalesce(array_agg(x), '{}') into v_unavailable from unnest(v_ids) x
   where not exists (select 1 from public.shows s where s.id = x and s.recycled_at is not null);
  if cardinality(v_unavailable) > 0 then
    return jsonb_build_object('status', 'stale', 'unavailable', to_jsonb(v_unavailable));
  end if;
  update public.shows set recycled_at = null, recycled_by = null, recycle_note = null where id = any (v_ids);
  foreach v_id in array v_ids loop
    perform private.audit_show_note(v_id, jsonb_build_object('recycled', jsonb_build_object('from', 'In the recycling bin')));
  end loop;
  return jsonb_build_object('status', 'restored', 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids),
    'possible_duplicates', coalesce((select jsonb_agg(s.id order by s.id) from public.shows s
       where s.id = any (v_ids) and exists (
         select 1 from public.shows o
          where o.id <> s.id and o.recycled_at is null and lower(btrim(o.title)) = lower(btrim(s.title))
            and (o.date_time at time zone 'America/New_York')::date = (s.date_time at time zone 'America/New_York')::date)), '[]'::jsonb));
end;
$function$;

-- "Retry failed searches now": releases whose last search failed (Apple unreachable or busy) become due at the next run
-- instead of waiting out their back-off. Only the schedule changes: no link, outcome or "Don't search" choice is touched,
-- so it is not an audited change. Returns how many releases became due.
create function public.retry_failed_release_apple_music()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage releases.';
  end if;
  update private.release_apple_music s set next_search_at = null
    from public.releases r
   where r.id = s.release_id and r.apple_music_id is null and not s.search_disabled
     and s.search_outcome = 'failed' and s.next_search_at is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

-- p_action: keep_separate (confirmed_separate) or dismiss (dismissed). Only an open decision can be reviewed.
-- Returns { status: confirmed_separate | dismissed | stale | not_found }.
create function public.review_artist_identity_decision(p_id uuid, p_action text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_status text;
  v_new text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review identity decisions.';
  end if;
  if p_action not in ('keep_separate', 'dismiss') then
    raise exception using errcode = '22023', message = 'Choose keep separate or dismiss.';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception using errcode = '22023', message = 'A note is at most 500 characters.';
  end if;
  select d.status into v_status from public.artist_identity_decisions d where d.id = p_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'stale', 'current', v_status);
  end if;
  v_new := case p_action when 'keep_separate' then 'confirmed_separate' else 'dismissed' end;
  update public.artist_identity_decisions
     set status = v_new, reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '')
   where id = p_id;
  return jsonb_build_object('status', v_new);
end;
$function$;

create function public.revoke_my_calendar_feed()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_member() then
    raise exception 'Membership required' using errcode = '42501';
  end if;
  delete from private.calendar_feed_credentials c where c.user_id = auth.uid();
  return jsonb_build_object('active', false);
end;
$function$;
comment on function public.revoke_my_calendar_feed() is
  'Deletes the caller''s own calendar feed credential. Idempotent.';

-- SECURITY DEFINER: members and the secret-key client cannot delete awards (MIG-035), and the definition's revocation
-- columns change only here. Authorization: execute is granted to service_role only, and the audited actor must be an
-- administrator (the route names the signed-in administrator after requireAdmin()).
create function public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor record;
  v_definition public.secret_badge_definitions;
  v_awards integer;
  v_members integer;
  v_at timestamptz;
begin
  select a.kind, a.is_admin into v_actor from private.audit_actor() a;
  if v_actor.kind is distinct from 'member' or not coalesce(v_actor.is_admin, false) then
    raise exception using errcode = '42501', message = 'Only an administrator can revoke a secret badge.';
  end if;
  if p_id is null or p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then
    raise exception using errcode = '22023', message = 'A revocation needs a reason of 3 to 300 characters.';
  end if;

  -- Award writers hold the epoch lock until they commit: wait for any in flight, then hold the definition.
  perform 1 from private.badge_input_epoch where singleton for update;
  select * into v_definition from public.secret_badge_definitions d where d.id = p_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'secret_badge_not_found';
  end if;
  if v_definition.revoked_at is not null then
    return jsonb_build_object('already_revoked', true, 'awards', 0, 'members', 0, 'revoked_at', v_definition.revoked_at);
  end if;

  select count(*)::integer, count(distinct coalesce(b.user_id::text, 'legacy:' || b.legacy_user_name))::integer
    into v_awards, v_members
    from public.user_badges b
   where b.badge_key in (v_definition.key, private.secret_twin_key(v_definition.key));
  if v_awards is distinct from p_expected_awards or v_members is distinct from p_expected_members then
    raise exception using errcode = 'PT409', message = 'revocation_changed',
      detail = jsonb_build_object('awards', v_awards, 'members', v_members)::text;
  end if;

  delete from public.user_badges b where b.badge_key in (v_definition.key, private.secret_twin_key(v_definition.key));

  v_at := clock_timestamp();
  update public.secret_badge_definitions d
     set archived_at = coalesce(d.archived_at, v_at), revoked_at = v_at, revoked_reason = btrim(p_reason)
   where d.id = p_id;

  update private.audit_changes c
     set changes = c.changes || jsonb_build_object('revoked_awards', jsonb_build_object('to', v_awards),
                                                   'revoked_members', jsonb_build_object('to', v_members))
   where c.event_id = private.audit_event() and c.entity_type = 'secret_badge' and c.entity_id = p_id;

  return jsonb_build_object('already_revoked', false, 'awards', v_awards, 'members', v_members, 'revoked_at', v_at);
end;
$function$;
comment on function public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer) is
  'MAINT-19F (MIG-048): an administrator removes every award of one secret badge and its merchandise twin and revokes it permanently, atomically and audited.';

create function public.rotate_my_calendar_feed(p_token_hash text)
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
comment on function public.rotate_my_calendar_feed(p_token_hash text) is
  'Issues (or replaces) the caller''s own calendar feed credential from the SHA-256 digest of a token generated by the application. The previous digest stops working at once.';

-- 20261220100000: The history is kept 90 days, the delivery ledger and job runs 30, handled outbox events 7; a device the push service
-- rejected five times in a row is dropped. Returns what it removed.
create function public.run_notification_maintenance()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_notifications integer;
  v_deliveries integer;
  v_runs integer;
  v_events integer;
  v_devices integer;
begin
  delete from public.notifications n where n.created_at < now() - interval '90 days';
  get diagnostics v_notifications = row_count;
  delete from public.notification_deliveries d where d.created_at < now() - interval '30 days' and d.status not in ('pending', 'sending');
  get diagnostics v_deliveries = row_count;
  delete from public.job_runs r where r.started_at < now() - interval '30 days' and r.status <> 'running';
  get diagnostics v_runs = row_count;
  -- Handled events after 7 days; an event nobody handled (the scheduler was off) after 30, so the outbox is bounded either way.
  delete from private.notification_events e
   where (e.processed_at is not null and e.processed_at < now() - interval '7 days')
      or (e.processed_at is null and e.created_at < now() - interval '30 days');
  get diagnostics v_events = row_count;
  delete from public.push_subscriptions s where s.failure_count >= 5;
  get diagnostics v_devices = row_count;
  return jsonb_build_object('notifications', v_notifications, 'deliveries', v_deliveries, 'job_runs', v_runs, 'events', v_events, 'devices', v_devices);
end;
$function$;
comment on function public.run_notification_maintenance() is
  'Retention for the notification tables: history 90 days, delivery ledger and job runs 30, handled outbox events 7 (unhandled 30), devices failing five times dropped. Service role only; SECURITY DEFINER because the outbox is a private table no role can touch; deletes by age and failure count only.';

create function public.run_show_import(p_id uuid, p_digest text, p_batch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_op jsonb;
  v_item jsonb;
  v_entry jsonb;
  v_venues jsonb := '{}'::jsonb;
  v_artists jsonb := '{}'::jsonb;
  v_groups jsonb := '{}'::jsonb;
  v_created jsonb := '{}'::jsonb;
  v_shows jsonb := '[]'::jsonb;
  v_new_venues integer := 0;
  v_new_artists integer := 0;
  v_new_groups integer := 0;
  v_id uuid;
  v_date date;
  v_show jsonb;
  v_lineup jsonb;
  v_poster text;
  v_posters text[] := '{}';
  v_venue_id uuid;
  v_artist_keys text[];
  v_existing record;
  v_kind text;
  v_row public.shows;
  v_result jsonb;
  v_updated integer := 0;
  v_created_count integer;
  v_mixed boolean := p_digest is null and p_batch is null;
  v_patch jsonb;
  v_match jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  if not v_mixed and (p_batch is null or jsonb_typeof(p_batch -> 'shows') is distinct from 'array'
     or jsonb_array_length(p_batch -> 'shows') not between 1 and 100) then
    raise exception using errcode = '22023', message = 'The import has no shows or too many.';
  end if;

  -- One import at a time; then the operation itself, locked until commit.
  perform pg_advisory_xact_lock(4170171);
  v_op := private.claim_show_import(p_id, p_digest);
  if v_op ->> 'status' = 'completed' then
    return (v_op -> 'result') || jsonb_build_object('replayed', true);
  end if;

  if v_mixed then
    p_batch := v_op -> 'plan';
    perform private.lock_checked_show_write();
  end if;

  -- Venues, artists and groups: existing ones must still exist; approved new ones are created.
  for v_item in select value from jsonb_array_elements(coalesce(p_batch -> 'venues', '[]')) loop
    if v_item ? 'id' then
      select v.id into v_id from public.venues v where v.id = (v_item ->> 'id')::uuid;
      if not found then raise exception using errcode = '23503', message = 'A venue chosen for this import no longer exists.'; end if;
    else
      insert into public.venues (name, city, address)
        values (v_item -> 'create' ->> 'name', v_item -> 'create' ->> 'city', nullif(v_item -> 'create' ->> 'address', ''))
        returning id into v_id;
      v_new_venues := v_new_venues + 1;
    end if;
    v_venues := v_venues || jsonb_build_object(v_item ->> 'key', v_id);
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_batch -> 'artists', '[]')) loop
    if v_item ? 'id' then
      select a.id into v_id from public.artists a where a.id = (v_item ->> 'id')::uuid;
      if not found then raise exception using errcode = '23503', message = 'An artist chosen for this import no longer exists.'; end if;
    else
      insert into public.artists (artist_name, disambiguation, spotify_id, spotify_url, image_url, is_active)
        values (v_item -> 'create' ->> 'name', nullif(v_item -> 'create' ->> 'disambiguation', ''),
                nullif(v_item -> 'create' ->> 'spotify_id', ''), nullif(v_item -> 'create' ->> 'spotify_url', ''),
                nullif(v_item -> 'create' ->> 'image_url', ''), false)
        returning id into v_id;
      v_new_artists := v_new_artists + 1;
    end if;
    v_artists := v_artists || jsonb_build_object(v_item ->> 'key', v_id);
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_batch -> 'groups', '[]')) loop
    if v_item ? 'id' then
      select g.id into v_id from public.show_series g where g.id = (v_item ->> 'id')::uuid;
      if not found then raise exception using errcode = '23503', message = 'A group chosen for this import no longer exists.'; end if;
    else
      insert into public.show_series (name, type, description)
        values (v_item -> 'create' ->> 'name', v_item -> 'create' ->> 'type', nullif(v_item -> 'create' ->> 'description', ''))
        returning id into v_id;
      v_new_groups := v_new_groups + 1;
    end if;
    v_groups := v_groups || jsonb_build_object(v_item ->> 'key', v_id);
  end loop;

  -- Shows, in package order. Each one is checked against every show on its date, including shows created earlier in
  -- this transaction, then created through save_show.
  for v_item in select value from jsonb_array_elements(p_batch -> 'shows') loop
    v_date := (v_item ->> 'date')::date;
    v_venue_id := (v_venues ->> (v_item ->> 'venue'))::uuid;
    if v_venue_id is null then
      raise exception using errcode = '22023', message = 'A show in this import has no venue.';
    end if;
    if v_item ->> 'group' is not null and v_groups ->> (v_item ->> 'group') is null then
      raise exception using errcode = '22023', message = 'A show in this import names a group that is not part of it.';
    end if;

    v_lineup := '[]'::jsonb;
    v_artist_keys := '{}';
    for v_entry in select value from jsonb_array_elements(coalesce(v_item -> 'lineup', '[]')) loop
      if v_entry ->> 'artist' is not null and v_artists ->> (v_entry ->> 'artist') is null then
        raise exception using errcode = '22023', message = 'A show in this import names an artist that is not part of it.';
      end if;
      v_lineup := v_lineup || jsonb_build_array(jsonb_build_object('name', v_entry ->> 'name', 'position', v_entry ->> 'position',
        'artist_id', v_artists ->> (v_entry ->> 'artist')));
      v_artist_keys := v_artist_keys || ('n:' || private.import_name_key(v_entry ->> 'name'))
        || case when v_artists ->> (v_entry ->> 'artist') is not null then array['a:' || (v_artists ->> (v_entry ->> 'artist'))] else '{}' end;
    end loop;

    for v_existing in
      select s.id, s.title, s.time_local, s.venue_id, s.venue, s.city,
             (select coalesce(array_agg(k), '{}') from (
                select 'n:' || private.import_name_key(e.value ->> 'artist') k from jsonb_array_elements(coalesce(s.show_artists, '[]')) e
                 where jsonb_typeof(e.value) = 'object' and e.value ->> 'artist' is not null
                union all
                select 'a:' || (e.value ->> 'artist_id') from jsonb_array_elements(coalesce(s.show_artists, '[]')) e
                 where jsonb_typeof(e.value) = 'object' and coalesce(e.value ->> 'artist_id', '') <> '') keys) as artist_keys
        from public.shows s
       where s.date_time >= (v_date::timestamp at time zone 'America/New_York')
         and s.date_time < ((v_date + 1)::timestamp at time zone 'America/New_York')
    loop
      v_kind := private.import_duplicate_kind(
        v_item -> 'show' ->> 'title', v_item -> 'show' ->> 'time_local', v_venue_id, v_item -> 'show' ->> 'venue', v_item -> 'show' ->> 'city', v_artist_keys,
        v_existing.title, v_existing.time_local, v_existing.venue_id, v_existing.venue, v_existing.city, v_existing.artist_keys);
      if v_kind = 'confirmed' then
        raise exception using errcode = 'PT409', message = format('"%s" on %s already exists in Show Tracker. Nothing was imported.', v_item -> 'show' ->> 'title', v_date);
      end if;
      if v_kind = 'possible'
         and not (v_existing.id::text = any (array(select jsonb_array_elements_text(coalesce(v_item -> 'separate', '[]')))))
         and not (coalesce('pkg:' || (v_created ->> v_existing.id::text), '') = any (array(select jsonb_array_elements_text(coalesce(v_item -> 'separate', '[]'))))) then
        raise exception using errcode = 'PT409', message = format('"%s" on %s may duplicate "%s". Review it again. Nothing was imported.', v_item -> 'show' ->> 'title', v_date, v_existing.title);
      end if;
    end loop;

    v_poster := null;
    if v_item ->> 'poster' is not null then
      v_poster := v_op -> 'posters' ->> (v_item ->> 'poster');
      if v_poster is null then
        raise exception using errcode = '22023', message = 'A poster for this import was not uploaded. Try again.';
      end if;
      if not (v_poster = any (v_posters)) then v_posters := v_posters || v_poster; end if;
    end if;

    if v_mixed and exists (
      select 1 from public.venues where id = v_venue_id
        and (name, city) is distinct from (v_item -> 'show' ->> 'venue', v_item -> 'show' ->> 'city')
    ) then
      raise exception using errcode = 'PT409', message = 'A venue changed. Check the package again.';
    end if;
    v_show := (v_item -> 'show') || jsonb_build_object('venue_id', v_venue_id, 'series_id', v_groups ->> (v_item ->> 'group'), 'poster_url', v_poster);
    v_row := public.save_show(null, v_show, v_lineup);
    v_created := v_created || jsonb_build_object(v_row.id::text, v_item ->> 'import_id');
    v_shows := v_shows || jsonb_build_array(jsonb_build_object('import_id', v_item ->> 'import_id', 'id', v_row.id, 'slug', v_row.slug,
      'title', v_row.title, 'date_time', v_row.date_time, 'poster', v_poster is not null));
  end loop;


  v_created_count := jsonb_array_length(v_shows);
  if v_mixed then
    for v_item in select value from jsonb_array_elements(p_batch -> 'updates') loop
      v_id := (v_item ->> 'id')::uuid;
      select * into v_row from public.shows where id = v_id for no key update;
      if not found then raise exception using errcode = 'PT409', message = 'An existing show no longer exists. Check the package again.'; end if;
      v_match := v_item -> 'match';
      if (v_row.title, v_row.date_time, v_row.time_local, v_row.venue, v_row.city, v_row.venue_id, v_row.series_id)
         is distinct from (v_match ->> 'title', (v_match ->> 'date_time')::timestamptz, v_match ->> 'time_local',
                           v_match ->> 'venue', v_match ->> 'city', (v_match ->> 'venue_id')::uuid, (v_match ->> 'series_id')::uuid)
         or (v_row.date_time at time zone 'America/New_York')::date is distinct from (v_item ->> 'date')::date then
        raise exception using errcode = 'PT409', message = format('"%s" changed. Check the package again.', v_row.title);
      end if;

      v_patch := v_item -> 'patch';
      if v_patch ? 'ticket_url' and (coalesce(v_patch ->> 'ticket_url', '') !~* '^https?://[^/?#[:space:]]+'
          or char_length(v_patch ->> 'ticket_url') > 500 or v_patch ->> 'ticket_url' ~ '[[:cntrl:]]') then
        raise exception using errcode = '22023', message = 'An update needs a valid HTTP or HTTPS ticket link.';
      end if;
      if v_patch ? 'ticket_provider' and coalesce(v_patch ->> 'ticket_provider', '') not in
         ('ticketmaster', 'axs', 'dice', 'eventbrite', 'ticketweb', 'universe') then
        raise exception using errcode = '22023', message = 'An update names an unknown ticket provider.';
      end if;
      if v_patch ?| array['ticket_url', 'ticket_provider']
         and (v_row.ticket_url, v_row.ticket_provider) is distinct from (v_item -> 'expected' ->> 'ticket_url', v_item -> 'expected' ->> 'ticket_provider') then
        raise exception using errcode = 'PT409', message = format('The ticket information for "%s" changed. Check the package again.', v_row.title);
      end if;

      if v_item ->> 'poster' is not null then
        if v_row.poster_url is distinct from (v_item -> 'expected' ->> 'poster_url') then
          raise exception using errcode = 'PT409', message = format('The poster for "%s" changed. Check the package again.', v_row.title);
        end if;
        if not coalesce(v_row.poster_url ~ ('^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/posters/import-[0-9a-f-]{36}-'
                || (v_item ->> 'poster') || '\.(jpg|png|webp)$'), false) then
          v_poster := v_op -> 'posters' ->> (v_item ->> 'poster');
          if v_poster is null then raise exception using errcode = '22023', message = 'A poster for this import was not uploaded. Try again.'; end if;
          v_patch := v_patch || jsonb_build_object('poster_url', v_poster);
          if not (v_poster = any (v_posters)) then v_posters := v_posters || v_poster; end if;
        end if;
      end if;
      if (v_patch ->> 'ticket_url') = v_row.ticket_url then v_patch := v_patch - 'ticket_url'; end if;
      if (v_patch ->> 'ticket_provider') = v_row.ticket_provider then v_patch := v_patch - 'ticket_provider'; end if;
      if v_patch <> '{}'::jsonb then
        v_row := public.save_show(v_id, v_patch, null);
      end if;

      select coalesce(jsonb_agg(jsonb_build_object('name', e.value ->> 'name', 'position', e.value ->> 'position',
               'artist_id', v_artists ->> (e.value ->> 'artist'), 'distinct', e.value -> 'distinct') order by e.ordinality), '[]')
        into v_lineup from jsonb_array_elements(v_item -> 'lineup') with ordinality e;
      if exists (select 1 from jsonb_array_elements(v_item -> 'lineup') e
                 where e ->> 'artist' is not null and not (v_artists ? (e ->> 'artist'))) then
        raise exception using errcode = '22023', message = 'A show in this import names an artist that is not part of it.';
      end if;
      if jsonb_array_length(v_lineup) > 0 then
        perform private.append_show_import_lineup(v_id, v_lineup, (v_item ->> 'revision')::integer);
      elsif v_patch = '{}'::jsonb then
        continue;
      end if;
      v_updated := v_updated + 1;
      v_shows := v_shows || jsonb_build_array(jsonb_build_object('import_id', v_item ->> 'import_id', 'id', v_id, 'slug', v_row.slug,
        'title', v_row.title, 'date_time', v_row.date_time, 'poster', v_row.poster_url is not null, 'updated', true));
    end loop;
  end if;

  v_result := jsonb_build_object('status', 'completed', 'operation', p_id, 'shows', v_shows,
    'counts', jsonb_build_object('shows', v_created_count, 'venues', v_new_venues, 'artists', v_new_artists,
      'groups', v_new_groups, 'posters', cardinality(v_posters))
      || case when v_mixed then jsonb_build_object('updated', v_updated) else '{}'::jsonb end);
  perform private.complete_show_import(p_id, v_result);
  return v_result;
end;
$function$;

-- 20261221100000: Records the caller's answer to the review of one show. Confirmed is final for that show; dismissing a show that was already
-- confirmed changes nothing (a confirmed review is never downgraded by a late "not now").
create function public.save_attendance_review(p_show_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$;
comment on function public.save_attendance_review(p_show_id uuid, p_status text) is
  'Members: records the caller''s answer to the post-show review of one past Going show (FT-0074). Prompt suppression only. SECURITY INVOKER: grants and RLS apply.';

-- Writes one member's attendance selection for a show; private.artist_dependent_badge() names the awards a changed selection can remove.
create function public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_version bigint;
  v_epoch text;
  v_now timestamptz;
  v_revision integer;
  v_starts timestamptz;
  v_stored uuid[];
  v_wanted uuid[];
begin
  if p_user is null or p_show_id is null or p_custom is null then
    raise exception using errcode = '22023', message = 'The attendance selection is incomplete.';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Only members can customize attendance.';
  end if;
  if cardinality(coalesce(p_entry_ids, '{}')) > 200 then
    raise exception using errcode = '22023', message = 'A selection can list at most 200 artists.';
  end if;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  v_now := clock_timestamp();
  select coalesce((select m.version from public.member_attendance_state m where m.user_id = p_user), 0) into v_version;
  select s.lineup_revision, s.date_time into v_revision, v_starts from public.shows s where s.id = p_show_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}') into v_wanted
    from unnest(case when p_custom then coalesce(p_entry_ids, '{}') else '{}' end) as x;
  select coalesce(array_agg(a.entry_id order by a.entry_id), '{}') into v_stored
    from public.show_attendance_entries a where a.user_id = p_user and a.show_id = p_show_id;
  if p_custom = exists (select 1 from public.show_attendance_selections x
                         where x.user_id = p_user and x.show_id = p_show_id)
     and v_wanted = v_stored then
    return v_version;
  end if;

  if v_version is distinct from p_state_version then
    raise exception using errcode = 'PT409', message = 'attendance_changed';
  end if;
  if v_revision is distinct from p_lineup_revision then
    raise exception using errcode = 'PT409', message = 'lineup_changed';
  end if;
  if v_epoch is distinct from p_badge_epoch or p_evaluated_at is null
     or (coalesce(p_revoke, '[]'::jsonb) <> '[]'::jsonb and (
       p_evaluated_at > v_now or exists (
         select 1 from public.rsvps r join public.shows s on s.id = r.show_id
          where r.user_id = p_user and r.status = 'going'
            and s.date_time >= p_evaluated_at and s.date_time < v_now
       )
     )) then
    raise exception using errcode = 'PT409', message = 'badges_changed';
  end if;
  if not (v_starts < v_now and exists (select 1 from public.rsvps r
            where r.show_id = p_show_id and r.user_id = p_user and r.status = 'going')) then
    raise exception using errcode = '22023', message = 'Only a past show you marked Going can be customized.';
  end if;

  if p_custom then
    insert into public.show_attendance_selections (user_id, show_id, reviewed_revision)
      values (p_user, p_show_id, v_revision)
      on conflict (user_id, show_id) do update set reviewed_revision = excluded.reviewed_revision, updated_at = now();
    delete from public.show_attendance_entries e where e.user_id = p_user and e.show_id = p_show_id;
    insert into public.show_attendance_entries (user_id, show_id, entry_id)
      select p_user, p_show_id, x from unnest(v_wanted) as x;
  else
    delete from public.show_attendance_selections x where x.user_id = p_user and x.show_id = p_show_id;
  end if;

  -- Only artist-dependent awards can ever be removed here, archived secret definitions included (R-10).
  delete from public.user_badges b
   using jsonb_to_recordset(coalesce(p_revoke, '[]'::jsonb)) as r(badge_key text, scope_year integer)
   where b.user_id = p_user and b.badge_key = r.badge_key and coalesce(b.scope_year, 0) = coalesce(r.scope_year, 0)
     and (private.artist_dependent_badge(b.badge_key)
          or exists (select 1 from public.secret_badge_definitions d where d.key = b.badge_key));

  insert into public.member_attendance_state as m (user_id, version) values (p_user, 1)
    on conflict (user_id) do update set version = m.version + 1 returning version into v_version;
  return v_version;
end;
$function$;

-- 20261228110000: The batch save of the expense editor for one festival: the contract of public.save_show_costs (MIG-047) over festival_costs.
-- SECURITY INVOKER, so the owner-only grants and policies above apply unchanged.
create function public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb)
 RETURNS SETOF public.festival_costs
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_type text;
  v_inserts jsonb := coalesce(p_changes -> 'inserts', '[]'::jsonb);
  v_updates jsonb := coalesce(p_changes -> 'updates', '[]'::jsonb);
  v_deletes jsonb := coalesce(p_changes -> 'deletes', '[]'::jsonb);
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can record expenses.';
  end if;
  if p_series_id is null or p_expected is null or jsonb_typeof(p_expected) <> 'array' or p_changes is null
     or jsonb_typeof(p_changes) <> 'object' or jsonb_typeof(v_inserts) <> 'array' or jsonb_typeof(v_updates) <> 'array'
     or jsonb_typeof(v_deletes) <> 'array' then
    raise exception using errcode = '22023', message = 'The expense changes are incomplete.';
  end if;
  if jsonb_array_length(v_inserts) + jsonb_array_length(v_updates) + jsonb_array_length(v_deletes) > 200
     or jsonb_array_length(p_expected) > 500 then
    raise exception using errcode = '22023', message = 'Too many expense changes at once.';
  end if;
  -- CASE fixes the order of the checks, so an amount is read as a number only once it is one.
  if exists (select 1 from jsonb_array_elements(v_inserts || v_updates) x
              where case
                when jsonb_typeof(x.value) <> 'object' then true
                when jsonb_typeof(x.value -> 'amount_minor') is distinct from 'number' then true
                when coalesce(jsonb_typeof(x.value -> 'note'), 'null') not in ('null', 'string') then true
                when not exists (select 1 from unnest(enum_range(null::public.cost_category)) c
                                  where c::text = x.value ->> 'category') then true
                else (x.value ->> 'amount_minor')::numeric <> trunc((x.value ->> 'amount_minor')::numeric)
                  or (x.value ->> 'amount_minor')::numeric not between 1 and 1000000000
              end) then
    raise exception using errcode = '22023', message = 'Each expense needs a category and a positive whole amount in cents.';
  end if;
  if exists (select 1 from jsonb_array_elements(v_deletes) x where jsonb_typeof(x.value) <> 'string')
     or exists (select 1 from jsonb_array_elements(v_updates) x where jsonb_typeof(x.value -> 'id') is distinct from 'string') then
    raise exception using errcode = '22023', message = 'An expense change names no expense.';
  end if;
  select g.type into v_type from public.show_series g where g.id = p_series_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Group not found.';
  end if;
  -- Existing rows can always be edited or removed (a group's type may change later); new ones need a festival.
  if jsonb_array_length(v_inserts) > 0 and v_type is distinct from 'festival' then
    raise exception using errcode = '22023', message = 'Festival-wide expenses belong to a festival.', hint = 'not_festival';
  end if;

  -- One save at a time for this member and festival, then compare with what the editor loaded.
  perform pg_advisory_xact_lock(hashtextextended('festival_costs:' || v_user::text || ':' || p_series_id::text, 0));
  if exists (
       (select c.id, c.updated_at from public.festival_costs c where c.series_id = p_series_id and c.user_id = v_user)
       except
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)))
     or exists (
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz))
       except
       (select c.id, c.updated_at from public.festival_costs c where c.series_id = p_series_id and c.user_id = v_user)) then
    raise exception using errcode = 'PT409', message = 'expenses_changed';
  end if;

  -- Every edited or removed expense is one of the rows just compared, and none is named twice.
  if exists (
       select 1 from (select x.value #>> '{}' as id from jsonb_array_elements(v_deletes) x
                      union all select x.value ->> 'id' from jsonb_array_elements(v_updates) x) named
        group by named.id
       having count(*) > 1
           or not exists (select 1 from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)
                           where e.id::text = named.id)) then
    raise exception using errcode = '22023', message = 'An expense change names an expense that is not in this list.';
  end if;

  delete from public.festival_costs c
   where c.series_id = p_series_id and c.user_id = v_user
     and c.id::text in (select x.value #>> '{}' from jsonb_array_elements(v_deletes) x);

  update public.festival_costs c
     set category = u.category, amount_minor = u.amount_minor, note = u.note
    from (select (x.value ->> 'id')::uuid as id, (x.value ->> 'category')::public.cost_category as category,
                 (x.value ->> 'amount_minor')::integer as amount_minor,
                 nullif(left(btrim(x.value ->> 'note'), 200), '') as note
            from jsonb_array_elements(v_updates) x) u
   where c.id = u.id and c.series_id = p_series_id and c.user_id = v_user
     and (c.category, c.amount_minor, c.note) is distinct from (u.category, u.amount_minor, u.note);

  insert into public.festival_costs (series_id, user_id, category, amount_minor, currency, note)
  select p_series_id, v_user, (x.value ->> 'category')::public.cost_category, (x.value ->> 'amount_minor')::integer, 'USD',
         nullif(left(btrim(x.value ->> 'note'), 200), '')
    from jsonb_array_elements(v_inserts) with ordinality as x(value, ord)
   order by x.ord;

  return query
    select c.* from public.festival_costs c
     where c.series_id = p_series_id and c.user_id = v_user
     order by c.created_at, c.id;
end;
$function$;
comment on function public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb) is
  'MIG-089 (FT-0097): saves the caller''s additions, edits and removals of their own festival-wide expenses for one festival atomically, refusing a stale list (PT409 expenses_changed).';

-- 20261220100000: A member saves their notification choices in one transaction: the per-category switches (an array of {category, in_app,
-- push}) and/or the timing and privacy settings (an object). Either may be null to leave it unchanged. SECURITY INVOKER: the
-- member's own-row policies and column grants decide every write, so this only makes the two tables change together and
-- gives the upsert the column grants allow (a plain Data API upsert would also try to update the key columns).
-- 20261229100000: The member's own save carries the new choice. Copy of the latest body (MIG-029 baseline) with one more column; an absent value keeps
-- the stored one, so clients that do not send it are unaffected. Grants are kept by create or replace.
create function public.save_my_notification_settings(p_categories jsonb, p_settings jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_item jsonb;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change notification choices.';
  end if;
  if p_categories is not null then
    if jsonb_typeof(p_categories) <> 'array' or jsonb_array_length(p_categories) > 20 then
      raise exception using errcode = '22023', hint = 'notifications', message = 'The category choices must be a short list.';
    end if;
    for v_item in select e.value from jsonb_array_elements(p_categories) as e(value) loop
      insert into public.notification_preferences (user_id, category, in_app, push)
      values (v_user, v_item ->> 'category', (v_item ->> 'in_app')::boolean, (v_item ->> 'push')::boolean)
      on conflict (user_id, category) do update set in_app = excluded.in_app, push = excluded.push;
    end loop;
  end if;
  if p_settings is not null then
    if jsonb_typeof(p_settings) <> 'object' then
      raise exception using errcode = '22023', hint = 'notifications', message = 'The settings must be an object.';
    end if;
    insert into public.notification_settings (user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes)
    values (v_user, (p_settings ->> 'quiet_enabled')::boolean, (p_settings ->> 'quiet_start')::time, (p_settings ->> 'quiet_end')::time,
            p_settings ->> 'timezone', p_settings ->> 'reminder_lead', (p_settings ->> 'lock_screen_details')::boolean,
            coalesce((p_settings ->> 'festival_lead_minutes')::integer, 15))
    on conflict (user_id) do update
      set quiet_enabled = excluded.quiet_enabled, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
          timezone = excluded.timezone, reminder_lead = excluded.reminder_lead, lock_screen_details = excluded.lock_screen_details,
          festival_lead_minutes = coalesce((p_settings ->> 'festival_lead_minutes')::integer, public.notification_settings.festival_lead_minutes);
  end if;
end;
$function$;
comment on function public.save_my_notification_settings(p_categories jsonb, p_settings jsonb) is
  'A member saves their notification category switches and timing settings together. SECURITY INVOKER: own-row policies and column grants apply.';

-- Replaces the caller's ticket record for one show in a single transaction: the shared status (NULL clears it),
-- the personal provider override and the non-provider access method. A first save records the question as answered;
-- a save over a 'reopened' question resolves it as answered; an existing 'answered' or 'dismissed' state is never
-- changed. SECURITY INVOKER: the caller's own privileges and row-level policies decide every write, and a non-member
-- is refused by them.
create function public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;

  insert into public.show_ticket_private as p (show_id, user_id, question_state, provider_override, access_method)
  values (p_show_id, v_user, 'answered', p_provider, p_access)
  on conflict (show_id, user_id) do update
    set provider_override = excluded.provider_override,
        access_method = excluded.access_method,
        question_state = case when p.question_state = 'reopened' then 'answered' else p.question_state end,
        updated_at = now();

  if p_status is null then
    delete from public.show_ticket_status where show_id = p_show_id and user_id = v_user;
  else
    insert into public.show_ticket_status (show_id, user_id, status)
    values (p_show_id, v_user, p_status)
    on conflict (show_id, user_id) do update
      set status = excluded.status;
  end if;
end;
$function$;

create function public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer DEFAULT NULL::integer)
 RETURNS public.shows
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_unknown text;
  v_row public.shows;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can save a show.';
  end if;
  if p_show is null or jsonb_typeof(p_show) <> 'object' then
    raise exception using errcode = '22023', message = 'The show details must be an object.';
  end if;
  select k into v_unknown from jsonb_object_keys(p_show) as k
   where k not in ('title', 'date_time', 'time_local', 'venue', 'city', 'ticket_url', 'ticket_provider',
                   'google_photos_url', 'poster_url', 'notes', 'series_id', 'venue_id')
   limit 1;
  if v_unknown is not null then
    raise exception using errcode = '22023', message = 'Unknown show field: ' || v_unknown || '.';
  end if;

  if p_show_id is null then
    insert into public.shows (title, date_time, time_local, venue, city, ticket_url, ticket_provider,
                              google_photos_url, poster_url, notes, series_id, venue_id)
    values (p_show ->> 'title', (p_show ->> 'date_time')::timestamptz, p_show ->> 'time_local', p_show ->> 'venue',
            p_show ->> 'city', p_show ->> 'ticket_url', p_show ->> 'ticket_provider', p_show ->> 'google_photos_url',
            p_show ->> 'poster_url', p_show ->> 'notes', (p_show ->> 'series_id')::uuid, (p_show ->> 'venue_id')::uuid)
    returning id into v_id;
  else
    update public.shows s set
      title             = case when p_show ? 'title' then p_show ->> 'title' else s.title end,
      date_time         = case when p_show ? 'date_time' then (p_show ->> 'date_time')::timestamptz else s.date_time end,
      time_local        = case when p_show ? 'time_local' then p_show ->> 'time_local' else s.time_local end,
      venue             = case when p_show ? 'venue' then p_show ->> 'venue' else s.venue end,
      city              = case when p_show ? 'city' then p_show ->> 'city' else s.city end,
      ticket_url        = case when p_show ? 'ticket_url' then p_show ->> 'ticket_url' else s.ticket_url end,
      ticket_provider   = case when p_show ? 'ticket_provider' then p_show ->> 'ticket_provider' else s.ticket_provider end,
      google_photos_url = case when p_show ? 'google_photos_url' then p_show ->> 'google_photos_url' else s.google_photos_url end,
      poster_url        = case when p_show ? 'poster_url' then p_show ->> 'poster_url' else s.poster_url end,
      notes             = case when p_show ? 'notes' then p_show ->> 'notes' else s.notes end,
      series_id         = case when p_show ? 'series_id' then (p_show ->> 'series_id')::uuid else s.series_id end,
      venue_id          = case when p_show ? 'venue_id' then (p_show ->> 'venue_id')::uuid else s.venue_id end
    where s.id = p_show_id
    returning s.id into v_id;
    if v_id is null then
      raise exception using errcode = 'P0002', message = 'Show not found.';
    end if;
  end if;

  if p_lineup is not null then
    perform public.set_show_lineup(v_id, p_lineup, p_lineup_revision);
  end if;

  select * into v_row from public.shows where id = v_id;
  return v_row;
end;
$function$;

create function public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb)
 RETURNS public.shows
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_current jsonb;
  v_key text;
begin
  perform private.lock_checked_show_write();
  select to_jsonb(s) into v_current from public.shows s where s.id = p_show_id for no key update;
  if not found then raise exception using errcode = 'P0002', message = 'Show not found.'; end if;
  foreach v_key in array array['ticket_url', 'ticket_provider', 'poster_url'] loop
    if p_show ? v_key and (p_show -> v_key) is distinct from (v_current -> v_key)
       and ((p_expected -> v_key) is distinct from (v_current -> v_key)
         or (v_key in ('ticket_url', 'ticket_provider') and
           ((p_expected -> 'ticket_url') is distinct from (v_current -> 'ticket_url')
             or (p_expected -> 'ticket_provider') is distinct from (v_current -> 'ticket_provider')))) then
      raise exception using errcode = 'PT409', message = 'The ticket information or poster changed. Reload the show before replacing it.',
        detail = 'show_details_changed';
    end if;
  end loop;
  return public.save_show(p_show_id, p_show, p_lineup, p_lineup_revision);
end;
$function$;

-- 20261217190000: Saves the day-of information of one show. Blank details are stored as none.
create function public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
begin
  if not (select private.is_member()) or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change day-of information.';
  end if;
  if p_hidden is null then
    raise exception using errcode = '22023', hint = 'companion', message = 'Choose whether the companion is hidden.';
  end if;
  if v_details is not null and char_length(v_details) > 2000 then
    raise exception using errcode = '22023', hint = 'companion', message = 'Day-of information can be at most 2,000 characters.';
  end if;
  if not exists (select 1 from public.shows s where s.id = p_show_id) then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;
  insert into public.show_companion as c (show_id, details, hidden)
  values (p_show_id, v_details, p_hidden)
  on conflict (show_id) do update set details = excluded.details, hidden = excluded.hidden;
end;
$function$;
comment on function public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean) is
  'Administrators: saves one show''s day-of information and whether its companion is hidden. SECURITY INVOKER: grants and RLS apply.';

create function public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb)
 RETURNS SETOF public.show_costs
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_inserts jsonb := coalesce(p_changes -> 'inserts', '[]'::jsonb);
  v_updates jsonb := coalesce(p_changes -> 'updates', '[]'::jsonb);
  v_deletes jsonb := coalesce(p_changes -> 'deletes', '[]'::jsonb);
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can record expenses.';
  end if;
  if p_show_id is null or p_expected is null or jsonb_typeof(p_expected) <> 'array' or p_changes is null
     or jsonb_typeof(p_changes) <> 'object' or jsonb_typeof(v_inserts) <> 'array' or jsonb_typeof(v_updates) <> 'array'
     or jsonb_typeof(v_deletes) <> 'array' then
    raise exception using errcode = '22023', message = 'The expense changes are incomplete.';
  end if;
  if jsonb_array_length(v_inserts) + jsonb_array_length(v_updates) + jsonb_array_length(v_deletes) > 200
     or jsonb_array_length(p_expected) > 500 then
    raise exception using errcode = '22023', message = 'Too many expense changes at once.';
  end if;
  -- CASE fixes the order of the checks, so an amount is read as a number only once it is one.
  if exists (select 1 from jsonb_array_elements(v_inserts || v_updates) x
              where case
                when jsonb_typeof(x.value) <> 'object' then true
                when jsonb_typeof(x.value -> 'amount_minor') is distinct from 'number' then true
                when coalesce(jsonb_typeof(x.value -> 'note'), 'null') not in ('null', 'string') then true
                when not exists (select 1 from unnest(enum_range(null::public.cost_category)) c
                                  where c::text = x.value ->> 'category') then true
                else (x.value ->> 'amount_minor')::numeric <> trunc((x.value ->> 'amount_minor')::numeric)
                  or (x.value ->> 'amount_minor')::numeric not between 1 and 1000000000
              end) then
    raise exception using errcode = '22023', message = 'Each expense needs a category and a positive whole amount in cents.';
  end if;
  if exists (select 1 from jsonb_array_elements(v_deletes) x where jsonb_typeof(x.value) <> 'string')
     or exists (select 1 from jsonb_array_elements(v_updates) x where jsonb_typeof(x.value -> 'id') is distinct from 'string') then
    raise exception using errcode = '22023', message = 'An expense change names no expense.';
  end if;
  if not exists (select 1 from public.shows s where s.id = p_show_id) then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  -- One save at a time for this member and show, then compare with what the editor loaded.
  perform pg_advisory_xact_lock(hashtextextended('show_costs:' || v_user::text || ':' || p_show_id::text, 0));
  if exists (
       (select c.id, c.updated_at from public.show_costs c where c.show_id = p_show_id and c.user_id = v_user)
       except
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)))
     or exists (
       (select e.id, e.updated_at from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz))
       except
       (select c.id, c.updated_at from public.show_costs c where c.show_id = p_show_id and c.user_id = v_user)) then
    raise exception using errcode = 'PT409', message = 'expenses_changed';
  end if;

  -- Every edited or removed expense is one of the rows just compared, and none is named twice.
  if exists (
       select 1 from (select x.value #>> '{}' as id from jsonb_array_elements(v_deletes) x
                      union all select x.value ->> 'id' from jsonb_array_elements(v_updates) x) named
        group by named.id
       having count(*) > 1
           or not exists (select 1 from jsonb_to_recordset(p_expected) as e(id uuid, updated_at timestamptz)
                           where e.id::text = named.id)) then
    raise exception using errcode = '22023', message = 'An expense change names an expense that is not in this list.';
  end if;

  delete from public.show_costs c
   where c.show_id = p_show_id and c.user_id = v_user
     and c.id::text in (select x.value #>> '{}' from jsonb_array_elements(v_deletes) x);

  update public.show_costs c
     set category = u.category, amount_minor = u.amount_minor, note = u.note
    from (select (x.value ->> 'id')::uuid as id, (x.value ->> 'category')::public.cost_category as category,
                 (x.value ->> 'amount_minor')::integer as amount_minor,
                 nullif(left(btrim(x.value ->> 'note'), 200), '') as note
            from jsonb_array_elements(v_updates) x) u
   where c.id = u.id and c.show_id = p_show_id and c.user_id = v_user
     and (c.category, c.amount_minor, c.note) is distinct from (u.category, u.amount_minor, u.note);

  insert into public.show_costs (show_id, user_id, category, amount_minor, currency, note)
  select p_show_id, v_user, (x.value ->> 'category')::public.cost_category, (x.value ->> 'amount_minor')::integer, 'USD',
         nullif(left(btrim(x.value ->> 'note'), 200), '')
    from jsonb_array_elements(v_inserts) with ordinality as x(value, ord)
   order by x.ord;

  return query
    select c.* from public.show_costs c
     where c.show_id = p_show_id and c.user_id = v_user
     order by c.created_at, c.id;
end;
$function$;
comment on function public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb) is
  'MAINT-19A (MIG-047): saves the caller''s additions, edits and removals of their own expenses for one show atomically, refusing a stale list (PT409 expenses_changed).';

-- 20261217140000: Adds (p_presale_id null) or corrects (its creator or an administrator) a presale. Returns the presale id. A presale keeps
-- its one announcement and one reminder for life: a schedule change moves them, it never adds another.
create function public.save_show_presale(p_show_id uuid, p_presale_id uuid, p_type text, p_starts_at timestamp with time zone, p_time_zone text, p_provider text, p_link text, p_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_zone text := btrim(p_time_zone);
  v_provider text := btrim(p_provider);
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_code text := nullif(btrim(coalesce(p_code, '')), '');
  v_row public.presales;
  v_reminder public.presale_deliveries;
  v_announcement public.presale_deliveries;
  v_moved boolean := false;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- Row-level security does not apply in here: a caller who is not a member gets the answer for a show that is not there.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  perform 1 from public.shows s where s.id = p_show_id;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if p_type is null or p_type not in ('artist', 'fan_club', 'venue', 'card', 'general_sale', 'other')
     or p_starts_at is null or v_zone is null or v_zone = '' or v_provider is null or v_provider = '' then
    raise exception 'Invalid presale' using errcode = '22023';
  end if;
  begin
    perform now() at time zone v_zone;
  exception when others then
    raise exception 'Invalid time zone' using errcode = '22023';
  end;

  if p_presale_id is null then
    -- The reminder goes out 15 minutes before the start.
    if p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    insert into public.presales (show_id, presale_type, starts_at, time_zone, provider, link, shareable_code, created_by)
      values (p_show_id, p_type, p_starts_at, v_zone, v_provider, v_link, v_code, v_user)
      returning * into v_row;
  else
    select * into v_row from public.presales p where p.id = p_presale_id and p.show_id = p_show_id for update;
    if not found then
      raise exception 'Presale not found' using errcode = 'P0002';
    end if;
    if v_row.created_by is distinct from v_user and not (select private.is_admin()) then
      raise exception 'Forbidden' using errcode = '42501';
    end if;
    if v_row.cancelled_at is not null or v_row.starts_at <= now() then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
    select * into v_reminder from public.presale_deliveries d where d.presale_id = v_row.id and d.kind = 'reminder' for update;
    select * into v_announcement from public.presale_deliveries d where d.presale_id = v_row.id and d.kind = 'announcement' for update;
    if (v_reminder.id is not null and v_reminder.status <> 'pending') or v_announcement.status = 'claiming' then
      raise exception 'presale_locked' using errcode = '55000';
    end if;
    v_moved := p_starts_at is distinct from v_row.starts_at;
    if v_moved and p_starts_at < now() + interval '20 minutes' then
      raise exception 'presale_too_soon' using errcode = '22023';
    end if;
    update public.presales
      set presale_type = p_type, starts_at = p_starts_at, time_zone = v_zone, provider = v_provider, link = v_link,
          shareable_code = v_code
      where id = v_row.id;
  end if;

  if p_presale_id is null then
    perform private.schedule_presale_deliveries(v_row.id, p_starts_at);
  else
    -- The reminder moves with the start; its retry state is cleared when the start moved.
    update public.presale_deliveries
      set scheduled_for = p_starts_at - interval '15 minutes',
          attempts = case when v_moved then 0 else attempts end,
          next_attempt_at = case when v_moved then null else next_attempt_at end,
          last_error = case when v_moved then null else last_error end
      where id = v_reminder.id;
    -- A posted announcement is queued as an edit and a confirmed failed one as a new post; one not yet posted stays
    -- pending, and an uncertain post without a message is never queued again.
    update public.presale_deliveries
      set status = 'pending', attempts = 0, next_attempt_at = null, claimed_at = null, last_error = null,
          guild_id = case when message_id is null then null else guild_id end,
          channel_id = case when message_id is null then null else channel_id end
      where id = v_announcement.id
        and (status in ('sent', 'failed') or (status = 'uncertain' and message_id is not null));
  end if;

  return v_row.id;
end;
$function$;

-- 20261217190000: Replaces the timetable of one show with p_items, an array of {id?, kind, label, entry_id?, stage?, starts_at, ends_at?}.
-- An item with an id updates that item (so members' picks of it survive); an item without one is new. Of the items the
-- editor loaded (p_known_ids), those no longer listed are deleted; an item another administrator added meanwhile is kept.
-- Times must lie within 24 hours before and 36 hours after the show's start (a festival day running past midnight fits).
-- 20261224110000: The timetable save: the 20261217190000 definition with one change, the gate (members, not only administrators).
create function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_start timestamp with time zone;
  v_item jsonb;
  v_id uuid;
  v_kind text;
  v_label text;
  v_stage text;
  v_entry uuid;
  v_starts timestamp with time zone;
  v_ends timestamp with time zone;
  v_kept uuid[] := '{}';
  v_seen uuid[] := '{}';
  v_old_kind text;
  v_old_entry uuid;
  v_new_id uuid;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a schedule.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', hint = 'companion', message = 'The schedule must be a list.';
  end if;
  if jsonb_array_length(p_items) > 300 then
    raise exception using errcode = '22023', hint = 'companion', message = 'A schedule can list at most 300 entries.';
  end if;

  -- Proves the show exists and serializes concurrent saves of one schedule.
  select s.date_time into v_start from public.shows s where s.id = p_show_id for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_items) with ordinality as e(value, ord) order by e.ord loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each schedule entry must be an object.';
    end if;
    v_kind := v_item ->> 'kind';
    if v_kind is null or v_kind not in ('doors', 'set', 'other') then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each entry needs a type: doors, set or other.';
    end if;
    v_label := btrim(coalesce(v_item ->> 'label', ''));
    if char_length(v_label) not between 1 and 200 then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each entry needs a name of 1 to 200 characters.';
    end if;
    v_stage := nullif(btrim(coalesce(v_item ->> 'stage', '')), '');
    if v_stage is not null and char_length(v_stage) > 80 then
      raise exception using errcode = '22023', hint = 'companion', message = 'A stage name can be at most 80 characters.';
    end if;
    v_entry := nullif(v_item ->> 'entry_id', '')::uuid;
    if v_entry is not null and v_kind <> 'set' then
      raise exception using errcode = '22023', hint = 'companion', message = 'Only a set can name a lineup artist.';
    end if;
    if v_entry is not null and not exists (select 1 from public.show_lineup l where l.show_id = p_show_id and l.id = v_entry) then
      raise exception using errcode = 'PT409', hint = 'companion', message = 'The lineup changed since you opened the schedule. Reload and try again.';
    end if;
    v_starts := (v_item ->> 'starts_at')::timestamp with time zone;
    v_ends := nullif(v_item ->> 'ends_at', '')::timestamp with time zone;
    if v_starts is null then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each entry needs a start time.';
    end if;
    if v_starts < v_start - interval '24 hours' or v_starts > v_start + interval '36 hours' then
      raise exception using errcode = '22023', hint = 'companion', message = 'Schedule times must be within a day of the show.';
    end if;
    if v_ends is not null and (v_ends <= v_starts or v_ends - v_starts > interval '24 hours') then
      raise exception using errcode = '22023', hint = 'companion', message = 'An end time must be after its start and within 24 hours of it.';
    end if;

    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      if v_id = any (v_seen) then
        raise exception using errcode = '22023', hint = 'companion', message = 'A schedule entry was sent twice.';
      end if;
      select i.kind, i.entry_id into v_old_kind, v_old_entry
        from public.show_schedule_items i where i.id = v_id and i.show_id = p_show_id for update;
      if not found then
        raise exception using errcode = 'PT409', hint = 'companion', message = 'The schedule changed since you opened it. Reload and try again.';
      end if;
      if v_old_kind = 'set' and (v_kind <> 'set' or (v_old_entry is not null and v_old_entry is distinct from v_entry)) then
        -- A different act, or no longer a set: members planned the old one, so it is replaced and their plans go with it
        -- (the cascade), instead of silently pointing at something they did not choose.
        delete from public.show_schedule_items i where i.id = v_id;
        insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at, ends_at)
        values (p_show_id, v_kind, v_label, v_entry, v_stage, v_starts, v_ends)
        returning id into v_new_id;
        v_seen := v_seen || v_id;
        v_id := v_new_id;
      else
        update public.show_schedule_items i
           set kind = v_kind, label = v_label, entry_id = v_entry, stage = v_stage, starts_at = v_starts, ends_at = v_ends
         where i.id = v_id
           and (i.kind, i.label, i.entry_id, i.stage, i.starts_at, i.ends_at)
               is distinct from (v_kind, v_label, v_entry, v_stage, v_starts, v_ends);
      end if;
    else
      insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at, ends_at)
      values (p_show_id, v_kind, v_label, v_entry, v_stage, v_starts, v_ends)
      returning id into v_id;
    end if;
    v_seen := v_seen || v_id;
    v_kept := v_kept || v_id;
  end loop;

  delete from public.show_schedule_items i
   where i.show_id = p_show_id and i.id = any (coalesce(p_known_ids, '{}')) and not (i.id = any (v_kept));

  return cardinality(v_kept);
end;
$function$;
comment on function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]) is
  'Members: replaces one show''s published timetable, keeping item ids (and members'' picks) for edited items and deleting only loaded items that were removed. SECURITY INVOKER: grants and RLS apply. Returns the number of items kept. Audited and stamped by the row triggers on show_schedule_items (MIG-082).';

create function public.search_past_show_ids(p_search text, p_rsvp text, p_sort text, p_now timestamp with time zone, p_offset integer, p_limit integer)
 RETURNS TABLE(id uuid, total bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with query as (select private.past_search_fold(p_search) as q),
  matched as (
    select s.id, s.date_time
      from public.shows s, query
     where s.date_time < p_now
       and (query.q = '' or (
              -- One fold of the fields joined by a control character the query cannot hold, so a match never spans two fields.
              -- (A query holding that character matches nothing, as no field of a show holds it.)
              pg_catalog.strpos(query.q, pg_catalog.chr(1)) = 0 and pg_catalog.strpos(private.past_search_fold(
                s.title || pg_catalog.chr(1) || s.city || pg_catalog.chr(1) || s.venue || pg_catalog.chr(1) || coalesce((
                  select pg_catalog.string_agg(a ->> 'artist', pg_catalog.chr(1))
                    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end) a
                   where pg_catalog.jsonb_typeof(a) = 'object'), '')), query.q) > 0))
       and (p_rsvp = 'all'
            or (p_rsvp = 'none' and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = auth.uid()))
            or (p_rsvp in ('going', 'maybe', 'not_going') and exists (
                  select 1 from public.rsvps r where r.show_id = s.id and r.user_id = auth.uid() and r.status = p_rsvp)))
  )
  select m.id, pg_catalog.count(*) over () as total
    from matched m
   order by case when p_sort = 'soonest' then m.date_time end asc, case when p_sort <> 'soonest' then m.date_time end desc, m.id asc
   offset greatest(p_offset, 0) limit greatest(p_limit, 0)
$function$;
comment on function public.search_past_show_ids(p_search text, p_rsvp text, p_sort text, p_now timestamp with time zone, p_offset integer, p_limit integer) is
  'MIG-098: ids of one page of the past shows matching a search and the caller''s answer filter (all, none, going, maybe, not_going), with the total of matches on every row. Security invoker: row security decides which shows exist for the caller.';

-- The switch. Off stops further automatic work at the next run (a run in progress finishes its current release); nothing
-- already linked is undone. Recorded in the audit log under a fixed record id.
create function public.set_apple_music_release_matching(p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change automatic Apple Music matching.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  select m.enabled into v_before from private.apple_music_release_matching m where m.id for update;
  if v_before = p_enabled then
    return jsonb_build_object('status', 'unchanged', 'enabled', p_enabled);
  end if;
  update private.apple_music_release_matching m set enabled = p_enabled, changed_at = now(), changed_by = (select auth.uid()) where m.id;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'release_matching', '00000000-0000-4000-8000-000000000051', 'Automatic Apple Music matching', 'updated',
            jsonb_build_object('enabled', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$function$;

-- SECURITY DEFINER: members hold no grant on the Apple Music columns. Authorization is the administrator check inside.
create function public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change an artist''s Apple Music profile.';
  end if;
  if p_artist_id is null then
    raise exception using errcode = '22023', message = 'Choose an artist.';
  end if;
  v_result := private.apply_artist_apple_music(p_artist_id, p_apple_music_id, p_apple_music_url, p_expected_id);
  return v_result || coalesce((select jsonb_build_object('apple_music_artist_id', a.apple_music_artist_id, 'apple_music_url', a.apple_music_url)
                                 from public.artists a where a.id = p_artist_id), '{}'::jsonb);
end;
$function$;

-- 20261219100000: SECURITY DEFINER because members hold no write grant on the column; the administrator check is the first statement.
create function public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_current text;
  v_holder_id uuid;
  v_holder_name text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change an artist''s SoundCloud profile.';
  end if;
  if p_artist_id is null then
    raise exception using errcode = '22023', message = 'Choose an artist.';
  end if;

  select a.soundcloud_url into v_current from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_current is distinct from p_expected_url then
    return jsonb_build_object('status', 'stale', 'soundcloud_url', v_current);
  end if;

  if p_url is null then
    if v_current is null then
      return jsonb_build_object('status', 'unchanged', 'soundcloud_url', null);
    end if;
    update public.artists set soundcloud_url = null where id = p_artist_id;
    return jsonb_build_object('status', 'unlinked', 'soundcloud_url', null);
  end if;

  if p_url !~ '^https://soundcloud\.com/[a-z0-9_-]{3,25}$' then
    return jsonb_build_object('status', 'invalid', 'soundcloud_url', v_current);
  end if;
  if p_url = v_current then
    return jsonb_build_object('status', 'unchanged', 'soundcloud_url', v_current);
  end if;

  select a.id, a.artist_name into v_holder_id, v_holder_name from public.artists a where a.soundcloud_url = p_url and a.id <> p_artist_id;
  if found then
    return jsonb_build_object('status', 'conflict', 'soundcloud_url', v_current, 'holder', jsonb_build_object('id', v_holder_id, 'artist_name', v_holder_name));
  end if;

  update public.artists set soundcloud_url = p_url where id = p_artist_id;
  return jsonb_build_object('status', 'linked', 'soundcloud_url', p_url);
exception
  when unique_violation then
    -- Another administrator linked the same profile between the check and the write.
    return jsonb_build_object('status', 'conflict', 'soundcloud_url', v_current);
  when check_violation then
    return jsonb_build_object('status', 'invalid', 'soundcloud_url', v_current);
end;
$function$;

create function public.set_feature_enabled(p_feature text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  if p_feature is distinct from 'explore' then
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
    values (private.audit_event(), 'feature_setting', '00000000-0000-4000-8000-000000000101', 'Explore Show Tracker', 'updated',
            jsonb_build_object('enabled', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$function$;

create function public.set_my_attendance_name_sharing(p_share boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_saved boolean;
begin
  if p_share is null then
    raise exception 'Choose whether your name may be shared' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, share_attendance_names)
  values ((select auth.uid()), p_share)
  on conflict (user_id) do update set share_attendance_names = excluded.share_attendance_names
  returning m.share_attendance_names into v_saved;
  return v_saved;
end;
$function$;
comment on function public.set_my_attendance_name_sharing(p_share boolean) is
  'Saves the caller''s own share_attendance_names preference. SECURITY INVOKER: grants and RLS apply.';

create function public.set_my_expense_visibility(p_show boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_saved boolean;
begin
  if p_show is null then
    raise exception 'Choose whether expenses are shown by default' using errcode = '22023';
  end if;
  if not (select private.is_member()) then
    raise exception 'Only members can save preferences' using errcode = '42501';
  end if;
  insert into public.member_preferences as m (user_id, show_expenses_by_default)
  values ((select auth.uid()), p_show)
  on conflict (user_id) do update set show_expenses_by_default = excluded.show_expenses_by_default
  returning m.show_expenses_by_default into v_saved;
  return v_saved;
end;
$function$;
comment on function public.set_my_expense_visibility(p_show boolean) is
  'Saves the caller''s own show_expenses_by_default preference (MIG-032). SECURITY INVOKER: grants and RLS apply.';

-- 20261219130000: Sets (1 to 5) or clears (0) the caller's guest count for one show. Returns the stored count.
-- Errors (SQLSTATE): 28000 not signed in, P0002 show not found or the caller is not a member, 22023 count outside 0 to 5,
-- 55000 the member is not Going or the show started more than 24 hours ago.
create function public.set_my_guests(p_show_id uuid, p_guests integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_start timestamptz;
  v_status text;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- Row-level security does not apply in here: a caller who is not a member gets the answer for a show that does not exist.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if p_guests is null or p_guests < 0 or p_guests > 5 then
    raise exception 'Choose between 0 and 5 guests' using errcode = '22023';
  end if;
  select s.date_time into v_start from public.shows s where s.id = p_show_id and s.recycled_at is null;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if v_start < now() - interval '24 hours' then
    raise exception 'Guest counts can no longer be changed for this show' using errcode = '55000';
  end if;
  -- Locks the RSVP row, so a concurrent change of status waits for this write (and its trigger clears the row afterwards).
  select r.status into v_status from public.rsvps r where r.show_id = p_show_id and r.user_id = v_user for update;
  if p_guests = 0 then
    delete from public.rsvp_guests g where g.show_id = p_show_id and g.user_id = v_user;
    return 0;
  end if;
  if v_status is distinct from 'going' then
    raise exception 'Say that you are going before adding guests' using errcode = '55000';
  end if;
  insert into public.rsvp_guests as g (show_id, user_id, guests, updated_at)
  values (p_show_id, v_user, p_guests, now())
  on conflict (show_id, user_id) do update set guests = excluded.guests, updated_at = excluded.updated_at;
  return p_guests;
end;
$function$;

-- Writes the caller's RSVP and, for an explicit Not Going only, resets the caller's own shared ticket status and
-- reopens the one-time ticket question, in one call. Validates the status and the show (including the past-show rule)
-- before any write.
create function public.set_my_rsvp(p_show_id uuid, p_status text)
 RETURNS public.rsvps
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_row public.rsvps;
  v_start timestamptz;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- The table check lets a NULL status through, so the allowed values are enforced here.
  if p_status is null or p_status not in ('going', 'maybe', 'not_going') then
    raise exception 'Invalid RSVP status' using errcode = '22023';
  end if;

  -- Row-level security does not apply in here. A caller who is not a member gets the same answer as for a show that
  -- does not exist, which is what reading the show under their own policy gave.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  select s.date_time into v_start from public.shows s where s.id = p_show_id;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  -- Past shows accept only historical attendance. Both sides are absolute instants (timestamptz).
  if v_start < now() and p_status <> 'going' then
    raise exception 'Cannot RSVP to past shows' using errcode = '55000';
  end if;

  insert into public.rsvps as r (show_id, user_id, status, updated_at)
  values (p_show_id, v_user, p_status, now())
  on conflict (show_id, user_id) do update
    set status = excluded.status, updated_at = excluded.updated_at
  returning r.* into v_row;

  if p_status = 'not_going' then
    delete from public.show_ticket_status where show_id = p_show_id and user_id = v_user;
    -- Reopen the question; the private provider override and access method stay exactly as they are.
    update public.show_ticket_private
      set question_state = 'reopened', updated_at = now()
      where show_id = p_show_id and user_id = v_user and question_state <> 'reopened';
  end if;

  return v_row;
end;
$function$;

-- A retired name is taken. (Before, a NULL owner meant "free", which would now be wrong.)
create function public.set_my_username(p_username text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_owner uuid;
  v_exists boolean;
  v_next smallint;
begin
  if v_uid is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can choose a username.';
  end if;
  if v_name !~ '^[a-z0-9_]{3,24}$' then
    raise exception using errcode = '22023', message = 'Usernames are 3 to 24 letters, numbers or underscores.';
  end if;
  if private.is_reserved_username(v_name) then
    raise exception using errcode = '22023', message = 'That username is reserved.', hint = 'reserved';
  end if;

  select m.user_id into v_owner from public.member_usernames m where m.username = v_name;
  v_exists := found;
  if v_exists and v_owner is distinct from v_uid then
    raise exception using errcode = '23505', message = 'That username is taken.', hint = 'taken';
  end if;

  if not v_exists then
    select coalesce(max(m.claim_number), 0) + 1 into v_next from public.member_usernames m where m.user_id = v_uid;
    if v_next > 10 then
      raise exception using errcode = '54000', message = 'You have reached the limit of 10 usernames.', hint = 'limit';
    end if;
    begin
      insert into public.member_usernames (username, user_id, claim_number) values (v_name, v_uid, v_next);
    exception when unique_violation then
      -- Another account (or a removed one) holds the name, or this account changed its username concurrently.
      if exists (select 1 from public.member_usernames m where m.username = v_name and m.user_id is distinct from v_uid) then
        raise exception using errcode = '23505', message = 'That username is taken.', hint = 'taken';
      end if;
      raise exception using errcode = '40001', message = 'Your username changed at the same time. Try again.';
    end;
  end if;

  update public.profiles set username = v_name where id = v_uid;
  if not found then
    raise exception using errcode = 'P0002', message = 'Profile not found.';
  end if;
  return v_name;
end;
$function$;

create function public.set_registration_mode(p_mode text, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ select private.set_registration_mode(p_mode, p_expected_revision); $function$;

-- Manual link, change or unlink. p_expected_id is the Apple Music id the administrator saw (null: none). p_id null unlinks;
-- p_search_disabled then chooses between "allow automatic matching again" (false, the release is due at once) and "Don't
-- search" (true). A link made here is manual and is never replaced by automatic matching. Any change cancels a worker's
-- claim on the release, so a search already running cannot write over it. Returns jsonb with "status": linked, unlinked, updated,
-- unchanged, stale, invalid or not_found, and the stored values.
create function public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id text;
  v_url text;
  v_kind text;
  v_state private.release_apple_music;
  v_status text;
  v_changes jsonb := '{}'::jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change a release''s Apple Music link.';
  end if;
  if p_release_id is null then
    raise exception using errcode = '22023', message = 'Choose a release.';
  end if;

  select r.apple_music_id, r.apple_music_url, r.apple_music_kind into v_id, v_url, v_kind
    from public.releases r where r.id = p_release_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_id is distinct from p_expected_id then
    return jsonb_build_object('status', 'stale', 'apple_music_id', v_id, 'apple_music_url', v_url, 'apple_music_kind', v_kind);
  end if;
  insert into private.release_apple_music (release_id) values (p_release_id) on conflict (release_id) do nothing;
  select * into v_state from private.release_apple_music s where s.release_id = p_release_id for update;

  if p_id is null then
    if v_id is null and v_state.search_disabled = coalesce(p_search_disabled, false) then
      v_status := 'unchanged';
    else
      update public.releases set apple_music_id = null, apple_music_url = null, apple_music_kind = null where id = p_release_id;
      update private.release_apple_music s set link_method = null, search_disabled = coalesce(p_search_disabled, false),
             search_outcome = null, failures = 0, next_search_at = null, claim_token = null, claimed_until = null, changed_at = now()
       where s.release_id = p_release_id;
      if v_url is not null then
        v_changes := v_changes || jsonb_build_object('apple_music_url', private.audit_change('link', to_jsonb(v_url), null));
      end if;
      if v_state.search_disabled is distinct from coalesce(p_search_disabled, false) then
        v_changes := v_changes || jsonb_build_object('apple_music_search', jsonb_build_object(
          'from', case when v_state.search_disabled then 'off' else 'automatic' end,
          'to', case when coalesce(p_search_disabled, false) then 'off' else 'automatic' end));
      end if;
      v_status := case when v_id is not null then 'unlinked' else 'updated' end;
    end if;
  else
    if p_kind is null or p_kind not in ('album', 'song') or p_id !~ '^[1-9][0-9]{0,14}$' or p_url is null then
      return jsonb_build_object('status', 'invalid');
    end if;
    if p_id = v_id and p_url = v_url and p_kind = v_kind then
      v_status := 'unchanged';
    else
      begin
        update public.releases set apple_music_id = p_id, apple_music_url = p_url, apple_music_kind = p_kind where id = p_release_id;
      exception when check_violation then
        return jsonb_build_object('status', 'invalid');
      end;
      update private.release_apple_music s set link_method = 'manual', failures = 0, next_search_at = null,
             claim_token = null, claimed_until = null, changed_at = now()
       where s.release_id = p_release_id;
      v_changes := jsonb_build_object('apple_music_url', private.audit_change('link', to_jsonb(v_url), to_jsonb(p_url)));
      v_status := 'linked';
    end if;
  end if;

  perform private.audit_release_apple_music(p_release_id, v_changes);
  return jsonb_build_object('status', v_status) || (select jsonb_build_object('apple_music_id', r.apple_music_id,
    'apple_music_url', r.apple_music_url, 'apple_music_kind', r.apple_music_kind) from public.releases r where r.id = p_release_id);
end;
$function$;

-- "Don't search" (true) and re-enable (false). Re-enabling makes the release due at once. Turning it on cancels a worker's
-- claim, so a search already running cannot link it. A manual link is still allowed while "Don't search" is on.
create function public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change Apple Music searching.';
  end if;
  if p_release_id is null or p_disabled is null then
    raise exception using errcode = '22023', message = 'Choose a release and a setting.';
  end if;
  perform 1 from public.releases r where r.id = p_release_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  insert into private.release_apple_music (release_id) values (p_release_id) on conflict (release_id) do nothing;
  select s.search_disabled into v_before from private.release_apple_music s where s.release_id = p_release_id for update;
  if v_before = p_disabled then
    return jsonb_build_object('status', 'unchanged', 'search_disabled', p_disabled);
  end if;
  update private.release_apple_music s
     set search_disabled = p_disabled, claim_token = null, claimed_until = null, changed_at = now(),
         next_search_at = case when p_disabled then s.next_search_at else null end,
         failures = case when p_disabled then s.failures else 0 end
   where s.release_id = p_release_id;
  perform private.audit_release_apple_music(p_release_id, jsonb_build_object('apple_music_search', jsonb_build_object(
    'from', case when v_before then 'off' else 'automatic' end, 'to', case when p_disabled then 'off' else 'automatic' end)));
  return jsonb_build_object('status', 'updated', 'search_disabled', p_disabled);
end;
$function$;

-- The one lineup writer: keeps stable entry ids and checks the lineup revision the caller has seen.
-- 20261221100000: The one lineup writer: keeps stable entry ids and checks the lineup revision the caller has seen. Also saves each entry's
-- set label and whether it shares the set of the entry above it (V2.1 Task 6).
-- 20261222100000: A lineup cannot be rewritten for a recycled show: it is "not found", exactly as a show that does not exist (the lineup editor
-- is a member function that runs as the owner, so row-level security would not stop it). Everything else is the baseline text.
create function public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer DEFAULT NULL::integer)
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
$function$;

create function public.set_venue_region(p_venue_id uuid, p_region text, p_country text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_region text := nullif(btrim(p_region), '');
  v_country text := nullif(upper(btrim(p_country)), '');
  v_before record;
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only an administrator can set a venue region.';
  end if;
  if v_region is not null and v_country is null then
    raise exception using errcode = '22023', message = 'Choose a country as well as a region.';
  end if;
  select v.region, v.country into v_before from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_before.region is not distinct from v_region and v_before.country is not distinct from v_country then
    return jsonb_build_object('status', 'unchanged', 'region', v_region, 'country', v_country);
  end if;
  update public.venues set region = v_region, country = v_country where id = p_venue_id;
  return jsonb_build_object('status', 'updated', 'region', v_region, 'country', v_country);
end;
$function$;

create function public.set_venue_time_zone(p_venue_id uuid, p_time_zone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_zone text := nullif(btrim(p_time_zone), '');
  v_before text;
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only an administrator can set a venue time zone.';
  end if;
  select v.time_zone into v_before from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_before is not distinct from v_zone then
    return jsonb_build_object('status', 'unchanged', 'time_zone', v_zone);
  end if;
  update public.venues set time_zone = v_zone where id = p_venue_id;
  return jsonb_build_object('status', 'updated', 'time_zone', v_zone);
end;
$function$;

-- 20261222100000: Who is going, for the Discord bot service and the member function show_attendee_summary: a recycled show has no attendance
-- to report. Same columns and grants as before; only the show must be live.
create view public.show_attendance_public_summary with (security_invoker = false) as
 SELECT r.show_id,
    (count(*))::integer AS going_count,
    COALESCE(array_agg(p.display_name ORDER BY r.updated_at, r.id) FILTER (WHERE COALESCE(m.share_attendance_names, true)), '{}'::text[]) AS shared_names
   FROM (((public.rsvps r
     JOIN public.shows sh ON (((sh.id = r.show_id) AND (sh.recycled_at IS NULL))))
     JOIN public.profiles p ON ((p.id = r.user_id)))
     LEFT JOIN public.member_preferences m ON ((m.user_id = r.user_id)))
  WHERE ((r.status = 'going'::text) AND (r.user_id IS NOT NULL) AND (NOT (EXISTS ( SELECT 1
           FROM auth.users u
          WHERE ((u.id = r.user_id) AND (u.banned_until > statement_timestamp()))))) AND (NOT (EXISTS ( SELECT 1
           FROM private.account_consolidations c
          WHERE (c.secondary_sha256 = encode(sha256(convert_to((r.user_id)::text, 'UTF8'::name)), 'hex'::text))))))
  GROUP BY r.show_id;
comment on view public.show_attendance_public_summary is
  'Going members per show, for the Discord bot service: going_count counts every active Going member anonymously; shared_names lists display names in RSVP order without members who opted out (member_preferences.share_attendance_names). Evaluated at read time. Owner-rights view (member_preferences is owner-only): service_role select only.';

-- 20261217140100: What the bot may know about a claimed job's show, at delivery time. No row when the job is not claiming, the show is gone,
-- or its New York date is no longer the job's event_date (the bot then cancels the job). Text that goes into a Discord message is
-- sanitized here (no mention or channel syntax). Attendance comes from public.show_attendance_public_summary, which applies
-- every member's name-sharing choice as it is now (FT-0305); the function reads it when called, so a choice made after the
-- job was scheduled is honoured.
create function public.show_announcement_payload(p_job_id uuid)
 RETURNS TABLE(job_id uuid, show_id uuid, starts_at timestamp with time zone, show_date text, show_time text, title text, venue text, city text, poster_url text, show_path text, lineup_names text[], going_count integer, shared_names text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
    select j.id, s.id, s.date_time,
           to_char(s.date_time at time zone 'America/New_York', 'YYYY-MM-DD'),
           to_char(s.date_time at time zone 'America/New_York', 'HH24:MI'),
           private.discord_text(s.title), private.discord_text(s.venue), coalesce(private.discord_text(s.city), ''),
           s.poster_url, '/shows/' || s.slug,
           private.show_lineup_names(s.show_artists),
           coalesce(a.going_count, 0)::integer, coalesce(a.shared_names, '{}'::text[])
      from public.show_announcement_jobs j
      join public.shows s on s.id = j.show_id and s.recycled_at is null and private.show_announcement_date(s.date_time) = j.event_date
      left join public.show_attendance_public_summary a on a.show_id = s.id
     where j.id = p_job_id and j.status = 'claiming';
end;
$function$;

create function public.show_attendee_summary(p_show_id uuid)
 RETURNS TABLE(going_count integer, shared_names text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.is_member()) then
    raise exception 'Only members can read who is going' using errcode = '42501';
  end if;
  return query
  select coalesce(max(s.going_count), 0), coalesce(max(s.shared_names), '{}'::text[])
    from public.show_attendance_public_summary s
   where s.show_id = p_show_id;
end;
$function$;
comment on function public.show_attendee_summary(p_show_id uuid) is
  'For one show: how many active members are Going (opt-outs counted anonymously) and the display names of those who share their name, in RSVP order: the row of public.show_attendance_public_summary, or 0 and an empty list. SECURITY DEFINER: member_preferences is owner-only. Members only.';

create function public.show_import_status(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_op private.show_imports;
  v_done private.show_imports;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import shows.';
  end if;
  select * into v_op from private.show_imports i where i.id = p_id;
  if not found or v_op.created_by <> auth.uid() then
    raise exception using errcode = 'P0002', message = 'Import not found.';
  end if;
  if v_op.approved_plan is not null then
    select * into v_done from private.show_imports i
     where i.batch_digest = v_op.batch_digest and i.created_by = auth.uid() and i.status = 'completed';
    if found then
      return jsonb_build_object('status', 'completed', 'id', v_done.id, 'result', v_done.result, 'completed_at', v_done.completed_at);
    end if;
  end if;
  return jsonb_build_object('mixed', v_op.approved_plan is not null, 'status', v_op.status, 'id', v_op.id, 'result', v_op.result, 'completed_at', v_op.completed_at,
    'expected', to_jsonb(v_op.expected_posters), 'stored', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(v_op.posters) k));
end;
$function$;

-- 20261220100000: Starts a run of one job, or returns null when a run of it holds a live lease. A run whose lease has passed is closed as
-- failed (lease_expired) first, so a crashed run never blocks the job.
create function public.start_job_run(p_job text, p_lease_seconds integer DEFAULT 120)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if p_job is null or p_job !~ '^[a-z][a-z0-9_-]{0,39}$' then
    raise exception using errcode = '22023', message = 'A job name is lower case letters, digits, hyphens and underscores.';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 10 and 900 then
    raise exception using errcode = '22023', message = 'A lease is 10 to 900 seconds.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('job_run:' || p_job, 0));
  update public.job_runs r
     set status = 'failed', finished_at = now(), error_code = 'lease_expired'
   where r.job = p_job and r.status = 'running' and r.lease_until < now();
  if exists (select 1 from public.job_runs r where r.job = p_job and r.status = 'running') then
    return null;
  end if;
  insert into public.job_runs (job, lease_until) values (p_job, now() + make_interval(secs => p_lease_seconds))
  returning id into v_id;
  return v_id;
end;
$function$;
comment on function public.start_job_run(p_job text, p_lease_seconds integer) is
  'Opens a run of a scheduled job unless a run holds a live lease (then null). Service role only.';

-- 20261231170000: Starts (or continues) a deliberate refresh of one year's snapshots. A refresh already under way keeps its start day, so it can be
-- finished across days; once nothing is stale, the next call begins a new one. Returns the start day.
create function public.start_popularity_refresh(p_year integer)
 RETURNS date
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_since date;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  if not private.popularity_year_ok(p_year) then
    raise exception 'That year cannot be imported' using errcode = '22023';
  end if;
  select since into v_since from private.popularity_refresh where year = p_year;
  if v_since is not null and exists (select 1 from public.artist_popularity p where p.year = p_year and p.retrieved_on < v_since) then
    return v_since;
  end if;
  insert into private.popularity_refresh (year, since) values (p_year, current_date)
    on conflict (year) do update set since = excluded.since;
  return current_date;
end;
$function$;

create function public.started_show_years(p_before timestamp with time zone)
 RETURNS SETOF integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select distinct extract(year from s.date_time at time zone 'America/New_York')::integer as year
    from public.shows s
   where s.date_time < p_before
   order by year desc
$function$;
comment on function public.started_show_years(p_before timestamp with time zone) is
  'MIG-086: distinct America/New_York years of the shows that started before p_before, newest first, as the caller can see them (security invoker). Recap''s year list.';

create function public.sync_discord_rsvp_to_main()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Retired (DEC-352, MIG-054): the Discord RSVP bot is permanently retired. This function used to upsert public.rsvps by
  -- (show_id, name). It now does nothing, so a write to public.discord_rsvps can never change attendance, tickets or costs.
  return new;
end;
$function$;
comment on function public.sync_discord_rsvp_to_main() is
  'RETIRED no-op (MIG-054, DEC-352). Formerly wrote public.rsvps from public.discord_rsvps. Kept so the trigger bindings and history stay intact.';

create function public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

-- ====================================================================================================================
-- Triggers
-- ====================================================================================================================
-- After every function, because a trigger may call a function of another area.

-- On the platform tables auth.users and auth.identities (the application owns these triggers).
CREATE TRIGGER registration_oauth_email_guard BEFORE INSERT OR UPDATE OF identity_data ON auth.identities FOR EACH ROW WHEN ((new.provider = ANY (ARRAY['google'::text, 'discord'::text]))) EXECUTE FUNCTION private.guard_oauth_identity_email();
-- 20261217150000: The condition keeps every other identity write (sign-in refreshes of Google and Discord data included) untouched.
CREATE TRIGGER strip_invite_token_on_identity BEFORE INSERT OR UPDATE OF identity_data ON auth.identities FOR EACH ROW WHEN ((new.identity_data ? 'invite_token'::text)) EXECUTE FUNCTION private.strip_identity_invite_token();
-- 20261216230000: Before strip_invite_token_on_insert (triggers run in name order).
CREATE TRIGGER invitation_proof_on_insert BEFORE INSERT ON auth.users FOR EACH ROW WHEN ((new.raw_user_meta_data ? 'invite_token'::text)) EXECUTE FUNCTION private.record_invitation_proof();
CREATE TRIGGER member_removal_guard BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION private.guard_auth_user_delete();
-- 20261216230000: Only Remove member sets the marker (guard_auth_user_delete).
CREATE TRIGGER member_removal_revoke_invitations BEFORE DELETE ON auth.users FOR EACH ROW WHEN ((current_setting('show_tracker.member_removal'::text, true) = (old.id)::text)) EXECUTE FUNCTION private.revoke_invitations_of_removed_member();
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION private.handle_new_auth_user();
-- 20261216180000: Named to run after on_auth_user_created, which creates the profile.
CREATE TRIGGER on_auth_user_verified_insert AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION private.claim_history_on_verified_email();
CREATE TRIGGER on_auth_user_verified_update AFTER UPDATE OF email, email_confirmed_at ON auth.users FOR EACH ROW EXECUTE FUNCTION private.claim_history_on_verified_email();
CREATE TRIGGER registration_guard_on_insert BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION private.guard_registration_insert();
CREATE TRIGGER strip_invite_token_on_insert BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION private.strip_invite_token();
CREATE TRIGGER strip_invite_token_on_update BEFORE UPDATE OF raw_user_meta_data ON auth.users FOR EACH ROW EXECUTE FUNCTION private.strip_invite_token();

CREATE TRIGGER account_consolidations_move_presales AFTER INSERT ON private.account_consolidations FOR EACH ROW EXECUTE FUNCTION private.move_consolidated_presales();
CREATE CONSTRAINT TRIGGER audit_lineup_close AFTER INSERT ON private.audit_changes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.entity_type = 'lineup'::text)) EXECUTE FUNCTION private.audit_lineup_close();
CREATE CONSTRAINT TRIGGER audit_timetable_close AFTER INSERT ON private.audit_changes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.entity_type = 'timetable'::text)) EXECUTE FUNCTION private.audit_timetable_close();
CREATE CONSTRAINT TRIGGER audit_import_close AFTER INSERT ON private.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.actor_kind = 'migration'::text)) EXECUTE FUNCTION private.audit_import_close();
CREATE TRIGGER badge_archive_no_truncate BEFORE TRUNCATE ON private.badge_archive FOR EACH STATEMENT EXECUTE FUNCTION private.protect_badge_archive();
CREATE TRIGGER badge_archive_protect BEFORE DELETE OR UPDATE ON private.badge_archive FOR EACH ROW EXECUTE FUNCTION private.protect_badge_archive();
CREATE TRIGGER deployment_identity_write_once BEFORE DELETE OR UPDATE OR TRUNCATE ON private.deployment_identity FOR EACH STATEMENT EXECUTE FUNCTION private.protect_deployment_identity();
CREATE TRIGGER discord_destinations_apply_shows AFTER INSERT OR UPDATE OF channel_id ON private.discord_destinations FOR EACH ROW WHEN ((new.kind = 'shows'::text)) EXECUTE FUNCTION private.apply_show_destination();
CREATE TRIGGER discord_server_apply_shows AFTER INSERT OR UPDATE OF guild_id ON private.discord_server FOR EACH ROW EXECUTE FUNCTION private.apply_show_destination();
CREATE TRIGGER artist_identity_decisions_protect BEFORE DELETE OR UPDATE ON public.artist_identity_decisions FOR EACH ROW EXECUTE FUNCTION private.protect_artist_identity_decision();
CREATE TRIGGER artists_guard_spotify_identity BEFORE INSERT OR UPDATE ON public.artists FOR EACH ROW EXECUTE FUNCTION private.guard_artist_spotify_identity();
CREATE TRIGGER audit_delete BEFORE DELETE ON public.artists FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER audit_write AFTER INSERT OR UPDATE ON public.artists FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.artists FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER zz_entity_slug BEFORE INSERT OR UPDATE ON public.artists FOR EACH ROW EXECUTE FUNCTION private.assign_entity_slug();
CREATE TRIGGER attendance_reviews_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.attendance_reviews FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER companion_arrivals_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.companion_arrivals FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER companion_checklist_items_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.companion_checklist_items FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER limit_companion_checklist BEFORE INSERT ON public.companion_checklist_items FOR EACH ROW EXECUTE FUNCTION private.limit_companion_checklist();
CREATE TRIGGER update_companion_checklist_items_updated_at BEFORE UPDATE ON public.companion_checklist_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER sync_discord_rsvp_delete AFTER DELETE ON public.discord_rsvps FOR EACH ROW EXECUTE FUNCTION public.remove_discord_rsvp_from_main();
CREATE TRIGGER sync_discord_rsvp_insert_update AFTER INSERT OR UPDATE ON public.discord_rsvps FOR EACH ROW EXECUTE FUNCTION public.sync_discord_rsvp_to_main();
CREATE TRIGGER explore_progress_enabled BEFORE INSERT OR UPDATE ON public.explore_progress FOR EACH ROW EXECUTE FUNCTION private.explore_progress_enabled();
CREATE TRIGGER explore_progress_guard BEFORE UPDATE ON public.explore_progress FOR EACH ROW EXECUTE FUNCTION private.explore_progress_guard();
CREATE TRIGGER update_festival_branding_updated_at BEFORE UPDATE ON public.festival_branding FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER require_festival_group BEFORE INSERT ON public.festival_costs FOR EACH ROW EXECUTE FUNCTION private.require_festival_group();
CREATE TRIGGER stamp_festival_cost_created BEFORE INSERT ON public.festival_costs FOR EACH ROW EXECUTE FUNCTION private.stamp_festival_cost_created();
CREATE TRIGGER update_festival_costs_updated_at BEFORE UPDATE ON public.festival_costs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_festival_info_items_updated_at BEFORE UPDATE ON public.festival_info_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER invitations_token_issued BEFORE INSERT ON public.invitations FOR EACH ROW EXECUTE FUNCTION private.invitation_token_issued();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.legacy_identities FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.member_attendance_state FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER member_goals_guard BEFORE INSERT OR UPDATE ON public.member_goals FOR EACH ROW EXECUTE FUNCTION private.member_goals_guard();
CREATE TRIGGER member_preferences_keep_introduction_claim BEFORE UPDATE ON public.member_preferences FOR EACH ROW EXECUTE FUNCTION private.keep_introduction_claim();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.merch_items FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER merch_items_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.merch_items FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER update_merch_items_updated_at BEFORE UPDATE ON public.merch_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_notification_preferences_updated_at BEFORE UPDATE ON public.notification_preferences FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_notification_settings_updated_at BEFORE UPDATE ON public.notification_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER presale_deliveries_finalize_announcement AFTER UPDATE OF status ON public.presale_deliveries FOR EACH ROW WHEN (((new.kind = 'reminder'::text) AND (old.status = ANY (ARRAY['pending'::text, 'claiming'::text])) AND (new.status = ANY (ARRAY['sent'::text, 'failed'::text, 'uncertain'::text, 'cancelled'::text])))) EXECUTE FUNCTION private.finalize_presale_announcement();
CREATE TRIGGER presale_deliveries_updated_at BEFORE UPDATE ON public.presale_deliveries FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER presale_reminders_assign_display_id BEFORE INSERT ON public.presale_reminders FOR EACH ROW EXECUTE FUNCTION public.assign_presale_reminder_display_id();
CREATE TRIGGER presales_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.presales FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER presales_updated_at BEFORE UPDATE ON public.presales FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.profiles FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER update_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER rsvp_guests_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.rsvp_guests FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.rsvps FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER rsvps_clear_guests BEFORE UPDATE OF status, show_id, user_id ON public.rsvps FOR EACH ROW WHEN (((new.status IS DISTINCT FROM 'going'::text) OR (new.show_id IS DISTINCT FROM old.show_id) OR (new.user_id IS DISTINCT FROM old.user_id))) EXECUTE FUNCTION private.clear_rsvp_guests();
CREATE TRIGGER rsvps_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.rsvps FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER audit_delete BEFORE DELETE ON public.secret_badge_definitions FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER audit_write AFTER INSERT OR UPDATE ON public.secret_badge_definitions FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.secret_badge_definitions FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER secret_badge_lifecycle BEFORE INSERT OR DELETE OR UPDATE ON public.secret_badge_definitions FOR EACH ROW EXECUTE FUNCTION private.secret_badge_lifecycle();
CREATE TRIGGER secret_badge_revocation BEFORE UPDATE ON public.secret_badge_definitions FOR EACH ROW EXECUTE FUNCTION private.secret_badge_revocation();
CREATE TRIGGER show_announcement_jobs_guard BEFORE UPDATE ON public.show_announcement_jobs FOR EACH ROW EXECUTE FUNCTION private.guard_show_announcement_job();
CREATE TRIGGER show_announcement_jobs_skip_recycled BEFORE INSERT ON public.show_announcement_jobs FOR EACH ROW EXECUTE FUNCTION private.skip_recycled_show_job();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.show_attendance_entries FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER show_attendance_entries_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_attendance_entries FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.show_attendance_selections FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER show_attendance_selections_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_attendance_selections FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER show_companion_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_companion FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER update_show_companion_updated_at BEFORE UPDATE ON public.show_companion FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER show_costs_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_costs FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER stamp_show_cost_created BEFORE INSERT ON public.show_costs FOR EACH ROW EXECUTE FUNCTION private.stamp_show_cost_created();
CREATE TRIGGER update_show_costs_updated_at BEFORE UPDATE ON public.show_costs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER audit_lineup BEFORE INSERT OR DELETE OR UPDATE ON public.show_lineup FOR EACH ROW EXECUTE FUNCTION private.audit_lineup();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.show_lineup FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER show_lineup_carry_attendance BEFORE DELETE ON public.show_lineup FOR EACH ROW EXECUTE FUNCTION private.carry_attendance_to_duplicate();
CREATE TRIGGER show_lineup_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_lineup FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER audit_timetable BEFORE INSERT OR DELETE OR UPDATE ON public.show_schedule_items FOR EACH ROW EXECUTE FUNCTION private.audit_timetable();
CREATE TRIGGER show_schedule_items_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_schedule_items FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER update_show_schedule_items_updated_at BEFORE UPDATE ON public.show_schedule_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER audit_delete BEFORE DELETE ON public.show_series FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER audit_write AFTER INSERT OR UPDATE ON public.show_series FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.show_series FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER show_series_guard_recycled BEFORE DELETE ON public.show_series FOR EACH ROW EXECUTE FUNCTION private.guard_series_with_recycled_shows();
CREATE TRIGGER zz_entity_slug BEFORE INSERT OR UPDATE ON public.show_series FOR EACH ROW EXECUTE FUNCTION private.assign_entity_slug();
CREATE TRIGGER show_ticket_private_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_ticket_private FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER show_ticket_status_refuse_recycled_show BEFORE INSERT OR UPDATE OF show_id ON public.show_ticket_status FOR EACH ROW EXECUTE FUNCTION private.refuse_recycled_show_reference();
CREATE TRIGGER audit_delete BEFORE DELETE ON public.shows FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER audit_write AFTER INSERT OR UPDATE ON public.shows FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.shows FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER shows_guard_removal BEFORE DELETE ON public.shows FOR EACH ROW EXECUTE FUNCTION private.guard_show_removal();
CREATE TRIGGER shows_record_change AFTER UPDATE OF date_time, venue, city ON public.shows FOR EACH ROW WHEN (((old.date_time > now()) AND ((old.date_time IS DISTINCT FROM new.date_time) OR (old.venue IS DISTINCT FROM new.venue) OR (old.city IS DISTINCT FROM new.city)))) EXECUTE FUNCTION private.record_show_change();
CREATE TRIGGER shows_record_creator AFTER INSERT ON public.shows FOR EACH ROW EXECUTE FUNCTION private.record_show_creator();
CREATE TRIGGER shows_release_presales BEFORE DELETE ON public.shows FOR EACH ROW EXECUTE FUNCTION private.release_presales_of_deleted_show();
CREATE TRIGGER shows_sync_announcement_job AFTER INSERT OR DELETE OR UPDATE OF date_time ON public.shows FOR EACH ROW EXECUTE FUNCTION private.sync_show_announcement_job();
CREATE TRIGGER shows_sync_recycling AFTER UPDATE OF recycled_at ON public.shows FOR EACH ROW WHEN ((old.recycled_at IS DISTINCT FROM new.recycled_at)) EXECUTE FUNCTION private.sync_show_recycling();
CREATE TRIGGER zz_entity_slug BEFORE INSERT OR UPDATE ON public.shows FOR EACH ROW EXECUTE FUNCTION private.assign_entity_slug();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.user_badges FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER refuse_revoked_secret_award BEFORE INSERT OR UPDATE OF badge_key ON public.user_badges FOR EACH ROW EXECUTE FUNCTION private.refuse_revoked_secret_award();
CREATE TRIGGER stamp_secret_first_award AFTER INSERT OR UPDATE OF badge_key ON public.user_badges FOR EACH ROW EXECUTE FUNCTION private.stamp_secret_first_award();
CREATE TRIGGER audit_delete BEFORE DELETE ON public.venues FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER audit_write AFTER INSERT OR UPDATE ON public.venues FOR EACH ROW EXECUTE FUNCTION private.audit_row();
CREATE TRIGGER badge_input_changed BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON public.venues FOR EACH STATEMENT EXECUTE FUNCTION private.bump_badge_input_epoch();
CREATE TRIGGER venues_time_zone_valid BEFORE INSERT OR UPDATE OF time_zone ON public.venues FOR EACH ROW EXECUTE FUNCTION private.venue_time_zone_is_valid();
CREATE TRIGGER zz_entity_slug BEFORE INSERT OR UPDATE ON public.venues FOR EACH ROW EXECUTE FUNCTION private.assign_entity_slug();

-- ====================================================================================================================
-- Fail closed until the security file
-- ====================================================================================================================
-- The functions above were created with the platform's default execute privileges (PUBLIC at least, the API roles on some platforms). Until the
-- security file grants exactly what each function needs, none may be callable through the API, so every function of this file is revoked now
-- (public ones by name, so a platform function in public is never touched). The security file repeats the revoke and grants. Nothing is granted here.
revoke all on function public.add_venue_alias(p_venue_id uuid, p_alias text),
  public.admin_apple_music_release_status(),
  public.admin_apply_invitation_claims(p_invitation uuid),
  public.admin_apply_legacy_claims(p_user uuid),
  public.admin_artist_merge_preview(p_source uuid, p_target uuid),
  public.admin_associate_history(p_user uuid, p_identity_ids uuid[], p_confirm text, p_digest text),
  public.admin_audit_actors(),
  public.admin_audit_log(p_filter jsonb),
  public.admin_data_overview(),
  public.admin_discord_deliveries(p_kind text, p_status text, p_limit integer, p_offset integer),
  public.admin_discord_settings(),
  public.admin_explore_counts(),
  public.admin_history_association_preview(p_user uuid, p_identity_ids uuid[]),
  public.admin_member_history(p_user uuid),
  public.admin_member_removal_preview(p_user uuid),
  public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb),
  public.admin_notification_summary(),
  public.admin_recycled_shows(p jsonb),
  public.admin_release_apple_music(p_filter jsonb),
  public.admin_release_history(p_user uuid, p_identity uuid, p_digest text),
  public.admin_remove_member(p_user uuid, p_confirm text, p_digest text),
  public.admin_seed_legacy_identities(),
  public.admin_set_discord_destination(p_kind text, p_channel_id text, p_role_id text, p_announce_from date, p_time_zone text),
  public.admin_set_discord_server(p_guild_id text, p_time_zone text),
  public.admin_show_directory(p jsonb),
  public.admin_show_recycle_preview(p_ids uuid[]),
  public.admin_venue_directory(p jsonb),
  public.admin_venue_duplicates(),
  public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid),
  public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text),
  public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text, p_id text, p_url text, p_kind text),
  public.archive_double_counted_badges(p_user uuid, p_badge_epoch text, p_identity_ids uuid[], p_items jsonb),
  public.artist_releases(p_artist uuid, p_since date),
  public.assign_presale_reminder_display_id(),
  public.attendance_overrides(p_show_ids uuid[]),
  public.attendance_review_shows(p_show_ids uuid[]),
  public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb),
  public.award_show_tracker_expert(p_user uuid, p_guides jsonb),
  public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]),
  public.begin_popularity_batch(),
  public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[]),
  public.bot_cancel_presale_reminder(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean),
  public.bot_create_presale(p_guild_id text, p_actor_user_id text, p_description text, p_starts_at timestamp with time zone, p_time_zone text, p_presale_code text),
  public.bot_get_discord_settings(),
  public.bot_list_presale_subscribers(p_guild_id text, p_code text),
  public.bot_list_presales(p_guild_id text, p_limit integer),
  public.bot_set_presale_code(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean, p_presale_code text),
  public.bot_set_presale_settings(p_guild_id text, p_actor_user_id text, p_actor_can_manage boolean, p_channel_id text, p_role_id text, p_time_zone text),
  public.bot_subscribe_presale(p_guild_id text, p_code text, p_discord_user_id text),
  public.bot_unsubscribe_presale(p_guild_id text, p_code text, p_discord_user_id text),
  public.calendar_feed_events(p_token_hash text),
  public.cancel_show_presale(p_presale_id uuid),
  public.claim_apple_music_request(p_kind text),
  public.claim_apple_music_worker_request(p_kind text),
  public.claim_badge_notifications(),
  public.claim_introduction(),
  public.claim_invitation_email(p_invitation uuid, p_token_issued_at timestamp with time zone, p_limit integer, p_cooldown_seconds integer),
  public.claim_my_legacy_identities(),
  public.claim_notification_deliveries(p_limit integer, p_lease_seconds integer),
  public.claim_popularity_request(),
  public.claim_presale_deliveries(p_limit integer),
  public.claim_release_announcements(p_limit integer),
  public.claim_show_announcement_jobs(p_limit integer),
  public.claimed_duplicate_rsvps(p_show_ids uuid[]),
  public.complete_badge_reveals(p_ids text[]),
  public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text, p_retry_seconds integer),
  public.complete_notification_events(p_ids bigint[]),
  public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb),
  public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb),
  public.delete_my_show(p_show_id uuid),
  public.delete_unused_artist(p_artist_id uuid),
  public.dismiss_my_account_checklist(),
  public.end_popularity_batch(),
  public.feature_enabled(p_feature text),
  public.finish_invitation_email(p_send_id bigint, p_status text, p_failure text, p_message_id text),
  public.finish_job_run(p_id uuid, p_status text, p_summary jsonb, p_error text),
  public.finish_presale_delivery(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.finish_release_announcement(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.finish_show_announcement_job(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.get_my_calendar_feed(),
  public.get_registration_mode(),
  public.get_registration_settings(),
  public.global_search(p_query text),
  public.hook_before_user_created(event jsonb),
  public.invitation_email_state(p_limit integer),
  public.invitation_preview(p_token text),
  public.link_artist_spotify(p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text, p_image_url text, p_candidates jsonb),
  public.link_artists_apple_music(p_items jsonb),
  public.list_artist_identity_decisions(p_status text, p_limit integer),
  public.list_registration_members(p_offset integer),
  public.list_show_presales(p_show_id uuid),
  public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[]),
  public.member_badges(p_member uuid),
  public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer),
  public.my_show_self_delete_windows(p_show_ids uuid[]),
  public.next_popularity_artists(p_year integer, p_limit integer, p_refresh boolean),
  public.notification_active_members(p_ids uuid[]),
  public.notification_bucket_list_candidates(p_now timestamp with time zone),
  public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_show_audience(p_show uuid),
  public.pending_legacy_reconciliation(p_user uuid),
  public.popularity_status(p_year integer),
  public.purge_recycled_shows(p_ids uuid[]),
  public.reactivate_secret_badge(p_id uuid, p_reason text),
  public.read_badge_input_epoch(),
  public.read_due_notification_events(p_limit integer),
  public.record_artist_popularity(p_artist_id uuid, p_year integer, p_spotify_id text, p_values jsonb),
  public.record_badge_backfill(p_summary jsonb),
  public.record_show_import_poster(p_id uuid, p_hash text, p_url text),
  public.recover_stale_announcement_claims(),
  public.recycle_shows(p_ids uuid[], p_note text),
  public.regenerate_invitation_link(p_invitation uuid, p_token_hash text, p_days integer),
  public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text),
  public.release_feed(p_since date),
  public.release_show_import_posters(p_id uuid),
  public.relist_bucket_artist(p_artist_id uuid),
  public.remove_discord_rsvp_from_main(),
  public.remove_venue_alias(p_venue_id uuid, p_alias text),
  public.resolve_entity_slug(p_type text, p_slug text),
  public.restore_recycled_shows(p_ids uuid[]),
  public.retry_failed_release_apple_music(),
  public.review_artist_identity_decision(p_id uuid, p_action text, p_note text),
  public.revoke_my_calendar_feed(),
  public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer),
  public.rotate_my_calendar_feed(p_token_hash text),
  public.run_notification_maintenance(),
  public.run_show_import(p_id uuid, p_digest text, p_batch jsonb),
  public.save_attendance_review(p_show_id uuid, p_status text),
  public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb),
  public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb),
  public.save_my_notification_settings(p_categories jsonb, p_settings jsonb),
  public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text),
  public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer),
  public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb),
  public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean),
  public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb),
  public.save_show_presale(p_show_id uuid, p_presale_id uuid, p_type text, p_starts_at timestamp with time zone, p_time_zone text, p_provider text, p_link text, p_code text),
  public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]),
  public.search_past_show_ids(p_search text, p_rsvp text, p_sort text, p_now timestamp with time zone, p_offset integer, p_limit integer),
  public.set_apple_music_release_matching(p_enabled boolean),
  public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text),
  public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text),
  public.set_feature_enabled(p_feature text, p_enabled boolean),
  public.set_my_attendance_name_sharing(p_share boolean),
  public.set_my_expense_visibility(p_show boolean),
  public.set_my_guests(p_show_id uuid, p_guests integer),
  public.set_my_rsvp(p_show_id uuid, p_status text),
  public.set_my_username(p_username text),
  public.set_registration_mode(p_mode text, p_expected_revision integer),
  public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean),
  public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean),
  public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer),
  public.set_venue_region(p_venue_id uuid, p_region text, p_country text),
  public.set_venue_time_zone(p_venue_id uuid, p_time_zone text),
  public.show_announcement_payload(p_job_id uuid),
  public.show_attendee_summary(p_show_id uuid),
  public.show_import_status(p_id uuid),
  public.start_job_run(p_job text, p_lease_seconds integer),
  public.start_popularity_refresh(p_year integer),
  public.started_show_years(p_before timestamp with time zone),
  public.sync_discord_rsvp_to_main(),
  public.update_updated_at_column()
  from public, anon, authenticated, service_role;
revoke all on all functions in schema private from public, anon, authenticated, service_role;
-- A view runs with its owner's rights unless it says otherwise, so no API role may reach one until the security file grants it.
revoke all on table public.show_attendance_public_summary
  from public, anon, authenticated, service_role;

commit;
