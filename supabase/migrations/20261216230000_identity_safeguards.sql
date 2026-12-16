-- Show Tracker V2 · MIG-065 · identity safeguards (SEC-041, DEC-584)
--
-- Corrects what MIG-063 and MIG-064 left open. It changes no member data.
--
-- 1. An open (unused) invitation no longer attaches history to whichever account holds its address. The account must have
--    proved the address was its own to claim: it was created with that invitation's token, or it signs in only through a
--    Google or Discord identity that verified the address. A regenerated link withdraws the proof the old one gave. A confirmed
--    address alone proves nothing: somebody else can register
--    it in Open mode, or move their own account to it, and the owner of the mailbox then presses "Confirm". An administrator can
--    still associate by account (preview first). An invitation the account used keeps its authority, as before.
-- 2. Removing a member revokes the open invitations for their addresses, so obsolete authority cannot bring history back.
-- 3. A frozen (banned) account, and a duplicate that was consolidated, stops being a member at once, whatever life its access
--    token still has, and claims nothing.
-- 4. The claim that runs inside Auth's transaction waits at most two seconds for any lock. It is deferred to the next
--    sign-in instead, and Auth's own transaction settings are left as they were.
--
-- Every object is revoked from PUBLIC and the API roles (DATABASE §2, DEC-081); none of the new ones is granted to them.
--
-- Compatibility: no signature, privilege or result shape the application calls changes. claim_my_legacy_identities() can also
-- answer status 'account_inactive', which the application treats as any status other than 'ok'.

-- One transaction: a failure leaves nothing applied.
begin;

-- ====================================================================================================================
-- Frozen and consolidated accounts
-- ====================================================================================================================

create index account_consolidations_secondary on private.account_consolidations (secondary_sha256);

create function private.account_is_active(p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (select 1 from auth.users u where u.id = p_user and u.banned_until > statement_timestamp())
     and not exists (select 1 from private.account_consolidations c
                      where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'));
$$;

create or replace function private.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and private.has_primary_session()
     and exists (select 1 from public.profiles p where p.id = auth.uid())
     and private.account_is_active(auth.uid());
$$;

-- ====================================================================================================================
-- Proof that an account was entitled to an invitation
-- ====================================================================================================================

-- The token itself is never kept (strip_invite_token). Only the fact that this account was created with it.
create table private.invitation_proofs (
  -- Deferred: the row is written while Auth is still inserting the account.
  user_id       uuid not null references auth.users (id) on delete cascade deferrable initially deferred,
  invitation_id uuid not null references public.invitations (id) on delete cascade,
  -- The hash of the token used: a regenerated link no longer matches it.
  token_hash    text not null,
  proven_at     timestamptz not null default now(),
  constraint invitation_proofs_pkey primary key (user_id, invitation_id)
);
alter table private.invitation_proofs enable row level security;
comment on table private.invitation_proofs is
  'MIG-065: this account was created with the token of this invitation, so it may receive the history approved on it.';

create function private.record_invitation_proof() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.invitation_proofs (user_id, invitation_id, token_hash)
  select new.id, i.id, i.token_hash
    from public.invitations i
   where i.email = lower(btrim(new.email))
     and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
     and i.token_hash = encode(sha256(convert_to(new.raw_user_meta_data ->> 'invite_token', 'UTF8')), 'hex');
  return new;
end;
$$;

-- Before strip_invite_token_on_insert (triggers run in name order).
create trigger invitation_proof_on_insert before insert on auth.users
  for each row
  when (new.raw_user_meta_data ? 'invite_token')
  execute function private.record_invitation_proof();

create function private.holds_invitation_proof(p_user uuid, p_invitation uuid, p_email text) returns boolean
language sql stable set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Claiming
-- ====================================================================================================================

-- MIG-063's rules, with two additions: a frozen or consolidated account claims nothing, and an open invitation counts only
-- for an account that holds its proof.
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
$$;

-- Runs inside Auth's own transaction and must never make it fail or hold it up: a busy lock or any error leaves the claim to
-- the next sign-in.
create or replace function private.claim_history_on_verified_email() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Member removal
-- ====================================================================================================================

-- Used invitations are already made anonymous by the removal. Open ones for the person's addresses would let the same
-- address register again, or claim again, on the authority of the removed membership.
create function private.revoke_invitations_of_removed_member() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.invitations i
     set revoked_at = statement_timestamp()
   where i.used_at is null and i.revoked_at is null
     and i.email in (select lower(old.email)
                     union
                     select lower(d.identity_data ->> 'email') from auth.identities d where d.user_id = old.id);
  return old;
end;
$$;

-- Only Remove member sets the marker (guard_auth_user_delete).
create trigger member_removal_revoke_invitations before delete on auth.users
  for each row
  when (current_setting('show_tracker.member_removal', true) = old.id::text)
  execute function private.revoke_invitations_of_removed_member();

-- ====================================================================================================================
-- Privileges
-- ====================================================================================================================

revoke all on table private.invitation_proofs from public, anon, authenticated, service_role;
revoke all on function private.account_is_active(p_user uuid),
  private.record_invitation_proof(),
  private.holds_invitation_proof(p_user uuid, p_invitation uuid, p_email text),
  private.revoke_invitations_of_removed_member()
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
