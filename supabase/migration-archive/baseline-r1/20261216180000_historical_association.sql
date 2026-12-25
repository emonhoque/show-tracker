-- Show Tracker V2 · MIG-063 · historical identity association independent of registration (FT-0020, DR-352, DEC-526)
--
-- Owner decision (2026-12-16): Open registration associates eligible historical records WITHOUT consuming the invitation.
--
-- 1. private.apply_legacy_claims accepts two authorities: an invitation this account used (as before), or an open invitation
--    (unused, unrevoked, unexpired) whose address is the account's verified e-mail. The open invitation stays unused.
--    Registration authorization (who may create an account) is unchanged.
-- 2. The claim also runs when Auth records a verified address (e-mail confirmation, a provider sign-up), so a member who
--    confirms and signs in later than the invitation lasts still receives their history. It never blocks Auth.
-- 3. An administrator can associate unclaimed identities with an existing member by account id, preview first, and release one
--    again while nothing has been derived from it. A release is remembered, so an invitation approval does not re-attach it.
-- 4. Claims, associations and releases are written to the administrative audit log (record type 'member_history'). The
--    account appears there only as the SHA-256 of its id.
--
-- Every object is revoked from PUBLIC and the API roles before its minimal grant (DATABASE §2, DEC-081).
--
-- Compatibility: the application in production calls only claim_my_legacy_identities() and admin_apply_legacy_claims();
-- both keep their signatures, privileges and result shape. It needs no change to keep working with this migration.
-- From the moment it is applied, the new authority in (1) and the triggers in (2) are live.

-- One transaction: a failure leaves nothing applied.
begin;

-- ====================================================================================================================
-- Releases an administrator made. They stop an invitation approval from attaching the same identity to the same account.
-- ====================================================================================================================

create table private.history_releases (
  user_id            uuid not null references auth.users(id) on delete cascade,
  legacy_identity_id uuid not null references public.legacy_identities(id) on delete cascade,
  released_by        uuid references auth.users(id) on delete set null,
  released_at        timestamptz not null default now(),
  constraint history_releases_pkey primary key (user_id, legacy_identity_id)
);
alter table private.history_releases enable row level security;
comment on table private.history_releases is
  'MIG-063: an administrator released this identity from this account. Invitation approvals do not re-attach it; an explicit administrator association does.';

-- ====================================================================================================================
-- Audit
-- ====================================================================================================================

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist',
  'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation', 'member_history'));

-- One change per identity. p_from and p_to say on what authority the identity was, or now is, held: 'invitation' or
-- 'administrator'. A claim made by a database trigger has no member acting, so it is recorded as the system's.
create function private.audit_history(p_identity_ids uuid[], p_user uuid, p_from text, p_to text) returns void
language plpgsql set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Attaching records: one rule set for every authority (moved unchanged out of private.apply_legacy_claims)
-- ====================================================================================================================

-- Records without per-user uniqueness are all attached; of the others, the newest RSVP per show, the earliest badge per
-- key and scope and one follow per artist. What the account already holds is never overwritten.
create function private.attach_legacy_records(p_user uuid, p_names text[]) returns jsonb
language plpgsql set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Claiming on an invitation approval
-- ====================================================================================================================

-- Claim rules: only identities an administrator mapped to an invitation for this account's verified e-mail, where this account
-- used that invitation or it is still open; never a revoked invitation; an identity claimed by another account is never
-- reassigned (reported as a conflict); one an administrator released from this account is not attached again; rows that would
-- break a per-user uniqueness rule stay unclaimed and are reported. Transactional and safe to retry.
create or replace function private.apply_legacy_claims(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
           or (v_member and i.used_at is null and i.expires_at > statement_timestamp()))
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
    and (i.used_by = p_user or (i.used_at is null and i.expires_at > statement_timestamp()))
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
$$;

-- An administrator saved an approval: apply it now to the account it already qualifies, so no sign-in is needed. Trusted
-- server only, after the route's own administrator check.
create function public.admin_apply_invitation_claims(p_invitation uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Claiming when Auth records a verified address
-- ====================================================================================================================

-- E-mail confirmation never signs anyone in (AUTH-D02), so no application call follows it. This runs inside Auth's own
-- transaction and must never make it fail: a busy lock or any error leaves the claim to the next sign-in.
create function private.claim_history_on_verified_email() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
      perform set_config('show_tracker.history_actor', 'system', true);
      perform private.apply_legacy_claims(new.id);
      perform set_config('show_tracker.history_actor', '', true);
    end if;
  exception when others then
    raise warning 'Historical association deferred to the next sign-in (%).', sqlstate;
  end;
  return new;
end;
$$;

-- Named to run after on_auth_user_created, which creates the profile.
create trigger on_auth_user_verified_insert after insert on auth.users
  for each row
  execute function private.claim_history_on_verified_email();
create trigger on_auth_user_verified_update after update of email, email_confirmed_at on auth.users
  for each row
  execute function private.claim_history_on_verified_email();

-- ====================================================================================================================
-- Administrator association by account
-- ====================================================================================================================

-- What associating these identities with this account would do. Counts only: no amount, note or ticket detail.
create function private.history_association_plan(p_user uuid, p_identity_ids uuid[]) returns jsonb
language plpgsql stable set search_path = ''
as $$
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
$$;

create function public.admin_history_association_preview(p_user uuid, p_identity_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- One transaction: the preview the administrator approved, or nothing. Locks in the order Remove member uses.
create function public.admin_associate_history(p_user uuid, p_identity_ids uuid[], p_confirm text, p_digest text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Status and release
-- ====================================================================================================================

-- Why an identity cannot be released from the account holding it, or null. A release is offered only while the records are as
-- they were attached and nothing has been derived from them.
create function private.history_release_blocker(p_user uuid, p_identity uuid) returns text
language plpgsql stable set search_path = ''
as $$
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
$$;

create function private.history_identity_state(p_user uuid, p_identity uuid) returns jsonb
language plpgsql stable set search_path = ''
as $$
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
$$;

create function public.admin_member_history(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

create function public.admin_release_history(p_user uuid, p_identity uuid, p_digest text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Privileges
-- ====================================================================================================================

revoke all on table private.history_releases from public, anon, authenticated, service_role;
revoke all on function private.audit_history(p_identity_ids uuid[], p_user uuid, p_from text, p_to text),
  private.attach_legacy_records(p_user uuid, p_names text[]),
  private.claim_history_on_verified_email(),
  private.history_association_plan(p_user uuid, p_identity_ids uuid[]),
  private.history_release_blocker(p_user uuid, p_identity uuid),
  private.history_identity_state(p_user uuid, p_identity uuid),
  public.admin_apply_invitation_claims(p_invitation uuid),
  public.admin_history_association_preview(p_user uuid, p_identity_ids uuid[]),
  public.admin_associate_history(p_user uuid, p_identity_ids uuid[], p_confirm text, p_digest text),
  public.admin_member_history(p_user uuid),
  public.admin_release_history(p_user uuid, p_identity uuid, p_digest text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_history_association_preview(p_user uuid, p_identity_ids uuid[]),
  public.admin_associate_history(p_user uuid, p_identity_ids uuid[], p_confirm text, p_digest text),
  public.admin_member_history(p_user uuid),
  public.admin_release_history(p_user uuid, p_identity uuid, p_digest text)
  to authenticated;
grant execute on function public.admin_apply_invitation_claims(p_invitation uuid) to service_role;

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
