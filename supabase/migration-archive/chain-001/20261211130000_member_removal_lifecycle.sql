-- MIG-059 · Member removal lifecycle (Bundle 4, B-112, BD-6 to BD-9)
-- NOT APPLIED TO ANY HOSTED PROJECT
--
-- Before this file there was no supported way to remove a member: every record that points at an account is ON DELETE RESTRICT
-- (DEC-021), so the dashboard's "Delete user" fails with a generic database error for anyone who ever chose a username. This file adds the
-- one supported route, an administrator operation, and makes every other route safe by refusing it with a clear message.
--
-- WHAT A REMOVAL DOES (one transaction; any failure rolls all of it back)
--   deleted     the Auth account and its sessions, identities and sign-in methods (Auth cascade), the profile, preferences and
--               attendance state, every expense, merchandise record (and its image records), award, artist follow, private ticket
--               record and ticket status of the account, native RSVPs, administrator status, claim reconciliation markers
--   detached    historical attendance (RSVPs that carry a legacy name) stays, keeps the legacy name and loses the account link
--   released    the claimed legacy identities become unclaimed again; claiming them again still needs an administrator-approved,
--               email-bound invitation and a verified email (private.apply_legacy_claims, unchanged)
--   retired     every username the account held becomes a tombstone: the name stays reserved for ever, no account owns it
--   anonymised  the email on the invitation the account used; the account's name and username on audit events and on the registration
--               policy audit (the pseudonymous account id stays, because the history is attributed by it)
--   recorded    private.member_removals: when, by whom (administrator id), counts. No name, no email; a SHA-256 of the former id.
--
-- ROUTES
--   Supported: public.admin_member_removal_preview(uuid) and public.admin_remove_member(uuid, text, text), administrators only,
--   checked in the function and by RLS-equivalent helpers: typed confirmation of the member's username, a digest of the previewed
--   impact that must still match inside the removal's own transaction (a stale preview is refused), no removal of yourself, never the
--   last administrator, one removal at a time.
--   Direct deletion of an Auth user (dashboard, Auth API, SQL): a BEFORE DELETE trigger on auth.users refuses it for an administrator
--   and for any account the lifecycle has anything to process for (private.account_lifecycle_hold: member data of any kind, a used
--   invitation, authored audit events, a profile photo or username, selections), with a message that names the supported route. Having
--   no username does not make an account exempt. It only lets through an account with nothing of that kind (for example a sign-up that
--   never reached onboarding and used no invitation) and the supported operation itself.
--   Concurrency: the locking order, the plan read after the locks and the per-statement count checks are described in section 4.
--   The ON DELETE RESTRICT foreign keys stay as the second line: an unauthorized path that somehow passed the trigger would still
--   be stopped by them. Nothing is converted to CASCADE.
--
-- Also here: the administrator member directory (list_registration_members) now returns each member's id, username and whether the row
-- is the caller, which the removal screen needs; it still returns no email or sign-in data.
--
-- Least privilege: every new function and table is revoked from public, anon, authenticated, service_role and supabase_auth_admin; only the two
-- administrator functions are granted to authenticated, and each checks private.is_admin() itself. SECURITY DEFINER is required because
-- the removal writes tables members cannot, deletes from auth.users and reads private tables; each definer function has a fixed search_path.
--
-- Recovery (forward): restore the previous bodies of set_my_username and list_registration_members, drop the trigger, the functions and
-- private.member_removals; tombstones would need user_id re-assigned by hand before user_id could be NOT NULL again.
-- Hosted note: deleting from auth.users inside a definer function owned by postgres is a normal privilege; the first hosted
-- application must still prove it with the rolled-back checks in docs/v2/DATABASE.md (MIG-059).

begin;

-- 1. Username tombstones --------------------------------------------------------------------------------------------------------
alter table public.member_usernames alter column user_id drop not null;
alter table public.member_usernames add column retired_at timestamptz;
alter table public.member_usernames add constraint member_usernames_retired_consistency
  check ((user_id is null) = (retired_at is not null));
comment on column public.member_usernames.retired_at is
  'Set when the owning account was removed: user_id is then NULL and the name stays reserved for ever (MIG-059).';
-- The registry shows members a name, its owner and the claim; when an account was removed is not for other members to read.
revoke select on public.member_usernames from authenticated;
grant select (username, user_id, claim_number, claimed_at) on public.member_usernames to authenticated;

-- A retired name is taken. (Before, a NULL owner meant "free", which would now be wrong.)
create or replace function public.set_my_username(p_username text)
 returns text
 language plpgsql
 set search_path to ''
as $function$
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

-- 2. Removal record -------------------------------------------------------------------------------------------------------------
create table private.member_removals (
  id uuid primary key default gen_random_uuid(),
  removed_at timestamptz not null default now(),
  removed_by uuid,
  user_sha256 text not null constraint member_removals_user_hash check (user_sha256 ~ '^[0-9a-f]{64}$'),
  outcome jsonb not null
);
comment on table private.member_removals is
  'One row per removed member (MIG-059). No name or email and no foreign key to people: a SHA-256 of the former account id, the administrator who removed it, and counts of what was deleted, detached, released and anonymised.';
alter table private.member_removals enable row level security;
revoke all on table private.member_removals from public, anon, authenticated, service_role;

-- 3. The plan: exactly what a removal would do (read-only; the preview and the removal both use it) ----------------------------------
create function private.member_removal_plan(p_user uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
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
                            + (select count(*) from private.registration_policy_audit where changed_by = p_user)
  );
end;
$function$;
revoke all on function private.member_removal_plan(uuid) from public, anon, authenticated, service_role, supabase_auth_admin;

create function private.member_removal_digest(p_plan jsonb)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select encode(sha256(convert_to(p_plan::text, 'UTF8')), 'hex')
$function$;
revoke all on function private.member_removal_digest(jsonb) from public, anon, authenticated, service_role, supabase_auth_admin;

-- 4. Locks, count checks and the removal of everything except the Auth user row itself ----------------------------------------------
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
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
revoke all on function private.lock_member_for_removal(uuid) from public, anon, authenticated, service_role, supabase_auth_admin;

create function private.require_removal_count(p_actual bigint, p_plan jsonb, p_path text[])
 returns void
 language plpgsql
 immutable
 set search_path to ''
as $function$
begin
  if p_actual is distinct from (p_plan #>> p_path)::bigint then
    raise exception using errcode = 'PT409', hint = 'stale',
      message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
end;
$function$;
revoke all on function private.require_removal_count(bigint, jsonb, text[]) from public, anon, authenticated, service_role, supabase_auth_admin;

-- Only called by public.admin_remove_member. Authorizes nothing by itself (the caller has checked the administrator); it takes the
-- locks again (a no-op for the locks the caller already holds), computes the plan, and deletes only what that plan, matching the
-- digest the administrator saw, promised.
create function private.remove_member_data(p_user uuid, p_actor uuid, p_confirm text, p_digest text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
revoke all on function private.remove_member_data(uuid, uuid, text, text) from public, anon, authenticated, service_role, supabase_auth_admin;

-- 5. Direct deletion of an Auth user is refused when it would bypass the lifecycle -----------------------------------------------------
-- The supported operation announces itself with a transaction-local setting naming exactly the account it removes. Anything else
-- (the dashboard, the Auth API, SQL) is let through only for an account that holds nothing the lifecycle has to process. Having no
-- username is NOT such a state: the account may still have used an invitation (its email would stay on the invitation row), authored
-- audit events (its name would stay on them), set a profile photo (a stored file) or chosen a username on the profile, or hold any
-- record the removal deletes, detaches or releases. The test is therefore the union of everything private.remove_member_data touches.
create function private.account_lifecycle_hold(p_user uuid)
 returns text
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select case
    when exists (select 1 from public.app_admins a where a.user_id = p_user) then 'administrator'
    when exists (select 1 from public.member_usernames m where m.user_id = p_user)
      or exists (select 1 from public.legacy_identities l where l.user_id = p_user)
      or exists (select 1 from public.rsvps r where r.user_id = p_user)
      or exists (select 1 from public.show_costs c where c.user_id = p_user)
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
revoke all on function private.account_lifecycle_hold(uuid) from public, anon, authenticated, service_role, supabase_auth_admin;

create function private.guard_auth_user_delete()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
revoke all on function private.guard_auth_user_delete() from public, anon, authenticated, service_role, supabase_auth_admin;
create trigger member_removal_guard before delete on auth.users
  for each row execute function private.guard_auth_user_delete();

-- 6. The administrator operations -----------------------------------------------------------------------------------------------------
create function public.admin_member_removal_preview(p_user uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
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

create function public.admin_remove_member(p_user uuid, p_confirm text, p_digest text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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

revoke all on function public.admin_member_removal_preview(uuid) from public, anon, authenticated, service_role, supabase_auth_admin;
revoke all on function public.admin_remove_member(uuid, text, text) from public, anon, authenticated, service_role, supabase_auth_admin;
grant execute on function public.admin_member_removal_preview(uuid) to authenticated;
grant execute on function public.admin_remove_member(uuid, text, text) to authenticated;

-- 7. The administrator member directory: ids for the removal screen -----------------------------------------------------------------
create or replace function private.list_registration_members(p_offset integer)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'Invalid member list offset.';
  end if;

  return (
    with members as (
      select p.id, p.display_name, p.username, p.created_at as joined_at,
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

commit;
