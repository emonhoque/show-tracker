-- Show Tracker V2 · MIG-064 · administrator consolidation of two accounts belonging to one person (FT-0021, DR-353)
--
-- Database operator only: nothing here is granted to an API role, so no browser, member or server key can call it. An operator
-- runs it from the SQL editor, following the account consolidation runbook (project documentation): freeze the duplicate
-- account, preview (counts only, never an amount, note or ticket detail), consolidate with the preview's digest, reconcile.
--
-- Moves APPLICATION data only. It writes nothing in the auth schema, deletes no account and links no sign-in method: removing the
-- emptied duplicate is a separate, separately approved step with Remove member.
--
-- Rules (owner decision, 2026-12-16): the kept account's profile and preferences win (the duplicate's photo or biography only when
-- the kept account has none, and only when asked for); the most recently updated answer wins, the kept account on a tie; secured
-- beats not yet, unless the winning answer is Not going; attendance choices follow the winning answer; every expense and piece of
-- merchandise is kept (likely double entries are counted, not removed); followed artists and awards are unioned; the duplicate's
-- username is retired; a duplicate that is an administrator is refused.
--
-- What loses a conflict is kept in private.consolidation_archive, which is deleted with the kept account and by no other schedule.

-- One transaction: a failure leaves nothing applied.
begin;

create table private.account_consolidations (
  id                uuid        primary key default gen_random_uuid(),
  canonical_user_id uuid        not null references auth.users (id) on delete cascade,
  -- The duplicate is recorded only as the SHA-256 of its id, as removed accounts are.
  secondary_sha256  text        not null check (secondary_sha256 ~ '^[0-9a-f]{64}$'),
  performed_by      uuid        references auth.users (id) on delete set null,
  ownership_basis   text        not null check (ownership_basis in ('signed_in_to_both', 'requested_from_both_addresses')),
  performed_at      timestamptz not null default now(),
  counts            jsonb       not null,
  unique (canonical_user_id, secondary_sha256)
);
alter table private.account_consolidations enable row level security;

create table private.consolidation_archive (
  id               bigint generated always as identity primary key,
  consolidation_id uuid   not null references private.account_consolidations (id) on delete cascade,
  source           text   not null,
  -- superseded: the full row that lost or was replaced. moved: the key of a row that changed owner. possible_duplicate: two keys.
  reason           text   not null check (reason in ('superseded', 'moved', 'possible_duplicate')),
  row_data         jsonb  not null
);
alter table private.consolidation_archive enable row level security;
create index consolidation_archive_consolidation on private.consolidation_archive (consolidation_id);

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist',
  'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation', 'member_history',
  'account_consolidation'));

-- ====================================================================================================================
-- Plan
-- ====================================================================================================================

-- Everything either account owns, hashed: a plan approved against one state is refused against any other.
create function private.consolidation_fingerprint(p_user uuid) returns text
language plpgsql stable set search_path = ''
as $$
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
    (select concat(lower(u.email), u.email_confirmed_at, u.banned_until) from auth.users u where u.id = p_user),
    (select 'administrator' from public.app_admins a where a.user_id = p_user)
  ), 'UTF8')), 'hex');
end;
$$;

create function private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean) returns jsonb
language plpgsql stable set search_path = ''
as $$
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
$$;

create function private.preview_consolidation(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean default false, p_adopt_bio boolean default false) returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  v_plan jsonb := private.consolidation_plan(p_canonical, p_secondary, p_adopt_photo, p_adopt_bio);
begin
  if v_plan ->> 'status' <> 'ok' then return v_plan; end if;
  return (v_plan - 'state') || jsonb_build_object('digest', encode(sha256(convert_to(v_plan::text, 'UTF8')), 'hex'));
end;
$$;

-- ====================================================================================================================
-- Consolidation
-- ====================================================================================================================

create function private.consolidate_accounts(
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
  perform 1 from public.show_ticket_status x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_ticket_private x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_attendance_selections x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_costs x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.merch_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_artists x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_badges x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.legacy_identities x where x.user_id in (p_canonical, p_secondary) for update;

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
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id in (p_canonical, p_secondary)),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id in (p_canonical, p_secondary)),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id in (p_canonical, p_secondary)),
      'show_costs', (select count(*) from public.show_costs where user_id in (p_canonical, p_secondary)),
      'merch_items', (select count(*) from public.merch_items where user_id in (p_canonical, p_secondary)),
      'user_artists', (select count(*) from public.user_artists where user_id in (p_canonical, p_secondary)),
      'user_badges', (select count(*) from public.user_badges where user_id in (p_canonical, p_secondary)),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id in (p_canonical, p_secondary)))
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

  -- Preferences are the kept account's. Only the marks that stop old news being shown again carry over.
  insert into public.member_preferences (user_id) values (p_canonical) on conflict (user_id) do nothing;
  update public.member_preferences t set badges_acknowledged_through = greatest(t.badges_acknowledged_through, o.badges_acknowledged_through),
         introduction_claimed_at = coalesce(t.introduction_claimed_at, o.introduction_claimed_at)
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

  -- Reconciliation. Anything that does not add up undoes the whole consolidation.
  select coalesce(jsonb_object_agg(source, n), '{}') into v_dropped from (
    select source, count(*) as n from private.consolidation_archive k
     where k.consolidation_id = v_id and k.reason = 'superseded' and k.source <> 'profiles' group by source) d;
  select jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_canonical),
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id = p_canonical),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id = p_canonical),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_canonical),
      'show_costs', (select count(*) from public.show_costs where user_id = p_canonical),
      'merch_items', (select count(*) from public.merch_items where user_id = p_canonical),
      'user_artists', (select count(*) from public.user_artists where user_id = p_canonical),
      'user_badges', (select count(*) from public.user_badges where user_id = p_canonical),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id = p_canonical))
    into v_after;
  if exists (select 1 from jsonb_each_text(v_before) t
              where t.value::bigint <> (v_after ->> t.key)::bigint + coalesce((v_dropped ->> t.key)::bigint, 0))
     or exists (select 1 from public.rsvps where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_status where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_private where user_id = p_secondary)
     or exists (select 1 from public.show_attendance_selections where user_id = p_secondary)
     or exists (select 1 from public.show_costs where user_id = p_secondary)
     or exists (select 1 from public.merch_items where user_id = p_secondary)
     or exists (select 1 from public.user_artists where user_id = p_secondary)
     or exists (select 1 from public.user_badges where user_id = p_secondary)
     or exists (select 1 from public.legacy_identities where user_id = p_secondary)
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

revoke all on table private.account_consolidations, private.consolidation_archive from public, anon, authenticated, service_role;
revoke all on sequence private.consolidation_archive_id_seq from public, anon, authenticated, service_role;
revoke all on function private.consolidation_fingerprint(p_user uuid),
  private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean),
  private.preview_consolidation(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean),
  private.consolidate_accounts(p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text,
    p_adopt_photo boolean, p_adopt_bio boolean)
  from public, anon, authenticated, service_role;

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
