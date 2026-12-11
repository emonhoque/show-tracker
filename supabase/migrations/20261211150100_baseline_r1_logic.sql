-- Show Tracker V2 · baseline revision r1 · file 2 of 3: functions and triggers
--
-- Every function, RPC and trigger of the application, grouped by area. Conventions that hold throughout:
-- - SECURITY DEFINER functions pin an empty search_path, authorize the caller inside (auth.uid(), private.is_member(), private.is_admin() or a
-- service-role-only grant) and name every object with its schema.
-- - private.* is not exposed through the Data API; public.* RPCs are thin, checked entry points to it.
-- - Execute privileges are granted in the security file, never here; this file grants nothing, and its last section revokes every function from
-- every API role so that nothing is callable until the security file has run.
-- - Order: a language sql function is created after the functions it calls (it is validated when created); triggers come last.
-- - The two functions that table constraints call (private.is_reserved_username, private.counting_dependent_badge) are in the structure file.

begin;

do $$
begin
  if to_regprocedure('private.is_member()') is not null then
    raise exception 'The baseline functions are already installed.';
  end if;
end
$$;

-- ====================================================================================================================
-- Access: registration policy, members, administrators and legacy identities
-- ====================================================================================================================

-- Claim rules: only identities an administrator mapped to an invitation that
-- this account consumed AND that is bound to this account's verified email; an
-- identity already claimed by another account is never reassigned (reported as
-- a conflict); rows that would break a per-user uniqueness rule stay
-- unclaimed and are reported. Transactional and safe to retry.
create function private.apply_legacy_claims(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email     text;
  v_confirmed timestamptz;
  v_newly     integer := 0;
  v_names     text[];
  v_conflicts text[];
  v_rsvps     integer := 0;
  v_costs     integer := 0;
  v_badges    integer := 0;
  v_merch     integer := 0;
  v_artists   integer := 0;
  v_skipped   integer := 0;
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

  -- 1. Claim approved, unclaimed identities.
  with approved as (
    select distinct on (li.id) li.id, i.id as invitation_id
    from public.invitations i
    join public.invitation_legacy_identities ili on ili.invitation_id = i.id
    join public.legacy_identities li on li.id = ili.legacy_identity_id
    where i.used_by = p_user
      and i.email = v_email
      and i.revoked_at is null
    order by li.id, ili.approved_at
  ), claimed as (
    update public.legacy_identities li
       set user_id = p_user,
           claimed_at = now(),
           claimed_via_invitation_id = a.invitation_id
      from approved a
     where li.id = a.id
       and li.user_id is null
    returning 1
  )
  select count(*) into v_newly from claimed;

  select coalesce(array_agg(li.legacy_name order by li.legacy_name), '{}')
    into v_conflicts
  from public.invitations i
  join public.invitation_legacy_identities ili on ili.invitation_id = i.id
  join public.legacy_identities li on li.id = ili.legacy_identity_id
  where i.used_by = p_user
    and i.email = v_email
    and i.revoked_at is null
    and li.user_id is not null
    and li.user_id <> p_user;

  select coalesce(array_agg(li.legacy_name), '{}')
    into v_names
  from public.legacy_identities li
  where li.user_id = p_user;

  if cardinality(v_names) > 0 then
    -- 2. Attach records without per-user uniqueness rules.
    update public.show_costs set user_id = p_user
     where user_id is null and legacy_user_name = any (v_names);
    get diagnostics v_costs = row_count;

    update public.merch_items set user_id = p_user
     where user_id is null and legacy_user_name = any (v_names);
    get diagnostics v_merch = row_count;

    -- 3. Attach records with per-user uniqueness: newest RSVP per show,
    --    earliest badge per key/scope, one follow per artist.
    update public.rsvps r set user_id = p_user
     where r.id in (
             select distinct on (x.show_id) x.id
             from public.rsvps x
             where x.user_id is null and x.name = any (v_names)
             order by x.show_id, x.updated_at desc nulls last, x.id)
       and not exists (
             select 1 from public.rsvps y
             where y.show_id = r.show_id and y.user_id = p_user);
    get diagnostics v_rsvps = row_count;

    update public.user_badges b set user_id = p_user
     where b.ctid in (
             select distinct on (x.badge_key, coalesce(x.scope_year, 0)) x.ctid
             from public.user_badges x
             where x.user_id is null and x.legacy_user_name = any (v_names)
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
             where x.user_id is null and x.legacy_user_name = any (v_names)
             order by x.artist_id, x.added_at nulls last, x.id)
       and not exists (
             select 1 from public.user_artists y
             where y.artist_id = a.artist_id and y.user_id = p_user);
    get diagnostics v_artists = row_count;

    -- Rows left unattached because of a uniqueness rule.
    select
      (select count(*) from public.rsvps where user_id is null and name = any (v_names))
    + (select count(*) from public.user_badges where user_id is null and legacy_user_name = any (v_names))
    + (select count(*) from public.user_artists where user_id is null and legacy_user_name = any (v_names))
      into v_skipped;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'identities_newly_claimed', v_newly,
    'identities_owned', cardinality(v_names),
    'conflicting_identities', to_jsonb(v_conflicts),
    'attached', jsonb_build_object(
      'rsvps', v_rsvps, 'show_costs', v_costs, 'user_badges', v_badges,
      'merch_items', v_merch, 'user_artists', v_artists),
    'unattached_duplicates', v_skipped
  );
end;
$$;

create function private.get_registration_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- Supabase Auth writes provider-derived identity data both when linking and
-- when signing in through an existing OAuth identity.
create function private.guard_oauth_identity_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_registration_email(new.identity_data ->> 'email')
      or new.identity_data -> 'email_verified' is distinct from 'true'::jsonb then
    raise exception using errcode = '23514', message = 'A valid, verified email is required for provider sign-in.';
  end if;
  return new;
end;
$$;

-- Layer 2a: recheck inside the Auth insert transaction under a shared policy
-- row lock, so policy saves and account creation have a definite order, and
-- lock the exact eligible invitation so a concurrent revocation or
-- replacement can never turn a stale token into a claim. Fires before
-- strip_invite_token_on_insert (triggers run in name order).
create function private.guard_registration_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- Layer 2c: consume the invitation (invite-only mode) and create the profile.
-- A user created without passing the policy gets no profile, so
-- private.is_member() is false and RLS denies all application data.
create function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

create function private.has_primary_session()
returns boolean
language sql
stable
set search_path = ''
as $$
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
$$;

create function private.has_registration_email(p_email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(length(p_email) <= 254 and p_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$', false);
$$;

create function private.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and private.has_primary_session()
     and exists (select 1 from public.profiles p where p.id = auth.uid());
$$;

create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_member()
     and exists (select 1 from public.app_admins a where a.user_id = auth.uid());
$$;

-- One rule set for both enforcement layers. Returns a rejection message, or
-- NULL when the registration is allowed.
create function private.registration_rejection(
  p_mode text, p_email text, p_provider text, p_anonymous boolean, p_email_verified boolean, p_token text
)
returns text
language plpgsql
stable
set search_path = ''
as $$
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
$$;

-- 5. Legacy identity register and administrator-approved claims
-- seed_legacy_identities registers every distinct legacy name (idempotent;
-- inserts nothing on an empty project). Run public.admin_seed_legacy_identities()
-- after importing V1 data. It never modifies application rows.
create function private.seed_legacy_identities()
returns integer
language sql
security definer
set search_path = ''
as $$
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
$$;

-- Optimistic concurrency: a stale revision raises PT409 (PostgREST maps it to
-- HTTP 409 immediately; SQLSTATE 40001 would be retried until the gateway times out).
create function private.set_registration_mode(p_mode text, p_expected_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- Layer 2b: never persist the plaintext invitation token.
create function private.strip_invite_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.raw_user_meta_data ? 'invite_token' then
    new.raw_user_meta_data := new.raw_user_meta_data - 'invite_token';
  end if;
  return new;
end;
$$;

-- Trusted server only: re-apply claims after an administrator adds a mapping
-- for an existing account, and register legacy names after a V1 import.
create function public.admin_apply_legacy_claims(p_user uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.apply_legacy_claims(p_user);
$$;

create function public.admin_seed_legacy_identities()
returns integer
language sql
security definer
set search_path = ''
as $$
  select private.seed_legacy_identities();
$$;

create function public.claim_my_legacy_identities()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select case
    when private.has_primary_session() then private.apply_legacy_claims(auth.uid())
    else jsonb_build_object('status', 'not_authenticated')
  end;
$$;

-- The only publicly readable policy field; supports signed-out auth pages.
create function public.get_registration_mode()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select mode from private.registration_policy where singleton;
$$;

-- The exposed wrappers run with the caller's privileges; the private functions
-- independently enforce membership and administrator authorization.
create function public.get_registration_settings()
returns jsonb
language sql
stable
set search_path = ''
as $$ select private.get_registration_settings(); $$;

-- Layer 1: Supabase Auth "Before User Created" hook. Keep this name and
-- signature: the hook is configured by name in the Auth settings.
create function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

create function public.set_registration_mode(p_mode text, p_expected_revision integer)
returns jsonb
language sql
set search_path = ''
as $$ select private.set_registration_mode(p_mode, p_expected_revision); $$;

-- ====================================================================================================================
-- Members: usernames, preferences and removal
-- ====================================================================================================================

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

create function private.keep_introduction_claim() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.introduction_claimed_at is not null then
    new.introduction_claimed_at := old.introduction_claimed_at;
  end if;
  return new;
end;
$$;

create function private.list_registration_members(p_offset integer)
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

create function private.member_removal_digest(p_plan jsonb)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select encode(sha256(convert_to(p_plan::text, 'UTF8')), 'hex')
$function$;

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

create function public.claim_introduction() returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;
comment on function public.claim_introduction() is
  'Claims the caller''s one-time introduction (MIG-044): true for exactly one call per account. SECURITY DEFINER: members cannot write the column directly.';

create function public.list_registration_members(p_offset integer)
returns jsonb
language sql
stable
set search_path = ''
as $$ select private.list_registration_members(p_offset); $$;

create function public.set_my_expense_visibility(p_show boolean)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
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
$$;
comment on function public.set_my_expense_visibility(p_show boolean) is
  'Saves the caller''s own show_expenses_by_default preference (MIG-032). SECURITY INVOKER: grants and RLS apply.';

-- A retired name is taken. (Before, a NULL owner meant "free", which would now be wrong.)
create function public.set_my_username(p_username text)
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

-- ====================================================================================================================
-- Catalog: artists, venues, releases, slugs and search
-- ====================================================================================================================

-- Text search: case-insensitive "contains", with LIKE wildcards in the query taken literally.
create function private.admin_like(p_query text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case when btrim(coalesce(p_query, '')) = '' then null
    else '%' || replace(replace(replace(lower(btrim(p_query)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$$;

-- NFC, JavaScript whitespace collapsed and trimmed, then ASCII case folded. Non-ASCII case stays distinct.
-- Match normalizedArtistName in lib/artist-attendance.ts. C collation makes the regex range lexical.
create function private.artist_name_key(p_name text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select translate(btrim(regexp_replace(normalize(p_name, NFC) collate "C",
    '[\t\n\v\f\r    -     　﻿]+', ' ', 'g'), ' '),
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
$$;

-- Keeps the slug while the text it is made of is unchanged; otherwise claims one for the new text. Any value a writer
-- supplied is replaced.
create function private.assign_entity_slug() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- One audited note on a venue, in the administrator's transaction (merged into the venue's change of this event).
create function private.audit_venue_note(p_venue_id uuid, p_changes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'venue', v.id, v.name, v.city, 'updated', p_changes
    from public.venues v where v.id = p_venue_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;

-- The first candidate that is free or already this entity's; otherwise the first candidate numbered from 2. The
-- history's primary key decides concurrent claims: a losing insert sees the winner and moves on.
create function private.claim_entity_slug(p_type text, p_entity uuid, p_candidates text[]) returns text
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Candidates in order of preference. A name with no Latin letters or digits falls back to the type and a short id; a
-- result shaped like a UUID is prefixed, so a slug can never be mistaken for an identifier.
create function private.entity_slug_candidates(p_type text, p_row jsonb) returns text[]
language plpgsql stable set search_path = ''
as $$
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
$$;

create function private.guard_artist_spotify_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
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
  raise exception using errcode = '42501',
    message = 'Only administrators can link or change an artist''s Spotify profile.';
end;
$$;

-- Placeholder venue text that MIG-030 deliberately left without a venue identity.
create function private.is_placeholder_venue(p_value text) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select lower(regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g')) in
    ('', 'tba', 'tbd', 'tbc', 'unknown', 'secret location', 'secret', 'various', 'various venues', 'n/a', 'na', 'none', '-', '?')
$$;

create function private.lineup_artist_key(p_artist uuid, p_name text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case when p_artist is not null then 'artist:' || p_artist::text
              else 'name:' || nullif(private.artist_name_key(p_name) collate "C", '') end
$$;

-- Never deleted; the snapshot and its author are immutable. A foreign-key action may clear artist_id, decided_by or
-- reviewed_by (a later deletion of the identity or the account must not destroy the record).
create function private.protect_artist_identity_decision()
returns trigger
language plpgsql
set search_path = ''
as $$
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
$$;

create function private.search_key(p_value text) returns text
language sql stable parallel safe set search_path = ''
as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, normalize(coalesce(p_value, ''), NFC)))
$$;

-- p_query is already a search key with single spaces. Words may be spread over the name and the other text.
-- 0 the name is the query, 1 starts with it, 2 every word starts a word of the name, 3 every word is inside the name,
-- 4 some word was found only in the other text.
create function private.search_rank(p_name text, p_other text, p_query text) returns integer
language sql stable parallel safe set search_path = ''
as $$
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
$$;

create function private.slug_text(p_value text, p_max integer) returns text
language plpgsql stable set search_path = ''
as $$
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
$$;

create function private.venue_alias_list(p_venue_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(a.alias order by lower(a.alias), a.alias), '[]'::jsonb) from public.venue_aliases a where a.venue_id = p_venue_id
$$;

-- SECURITY DEFINER only to reach private.artist_name_key, which no API role may execute; it only normalizes its argument
-- (the same precedent as private.import_name_key, MIG-045).
create function private.venue_key(p_value text) returns text
language sql immutable security definer set search_path = ''
as $$ select private.artist_name_key(coalesce(p_value, '')) $$;

create function private.venue_loose_key(p_value text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select regexp_replace(
           btrim(regexp_replace(
             replace(lower(regexp_replace(normalize(coalesce(p_value, ''), NFKD), '[\u0300-\u036f]', '', 'g')), '&', ' and '),
             '[^a-z0-9]+', ' ', 'g')),
           '^the ', '')
$$;

-- Pairs (a < b) of venues in the same city (by key) with at least one reason:
--   same_name     equal loose names ("The Lanternworks" and "Lanternworks", "Cobalt Music Hall" and "Cobalt Music Hall.")
--   alias         a name or alias of one equals a name or alias of the other (loosely)
--   similar_name  one loose name contains the other as whole words, at least 4 characters ("Meridian" and "Meridian Boston")
--   same_address  equal loose street addresses
-- Read under the caller's RLS. Venues in different cities are never paired, whatever their names.
create function private.venue_duplicate_pairs() returns table (a uuid, b uuid, reasons text[])
language sql stable set search_path = ''
as $$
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
$$;

-- True when another venue in the same city (by key) is called, or also known as, this key. p_ignore are venues to leave
-- out of the comparison (the venue itself; during a merge, the source as well).
create function private.venue_name_taken(p_city text, p_key text, p_ignore uuid[]) returns uuid
language sql stable security definer set search_path = ''
as $$
  select v.id from public.venues v
   where private.venue_key(v.city) = private.venue_key(p_city) and not (v.id = any (p_ignore))
     and (private.venue_key(v.name) = p_key
          or exists (select 1 from public.venue_aliases a where a.venue_id = v.id and a.alias_key = p_key))
   order by v.name, v.id
   limit 1
$$;

create function public.add_venue_alias(p_venue_id uuid, p_alias text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function public.admin_data_overview() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
        from public.shows s
    ), lineup as (
      select s.id, count(l.slot)::integer as entries, count(*) filter (where l.billing = 'Headliner')::integer as headliners,
             count(l.slot) filter (where l.artist_id is null)::integer as unlinked,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror
        from public.shows s left join public.show_lineup l on l.show_id = s.id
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
        from public.shows s where s.venue_id is null and private.is_placeholder_venue(s.venue)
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
      select 'shows_without_poster', count(*)::integer, '[]'::jsonb from public.shows s where s.poster_url is null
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
      select 'artists_without_spotify', count(*)::integer, '[]'::jsonb
        from public.artists a where a.spotify_id is null and exists (select 1 from public.show_lineup l where l.artist_id = a.id)
      union all
      select 'legacy_unclaimed', count(*)::integer, '[]'::jsonb from public.legacy_identities li where li.user_id is null
    )
    select jsonb_build_object(
      'generated_at', clock_timestamp(),
      'counts', jsonb_build_object(
        'shows', (select count(*) from public.shows),
        'shows_upcoming', (select count(*) from public.shows s where s.date_time >= v_now),
        'shows_past', (select count(*) from public.shows s where s.date_time < v_now),
        'lineup_entries', (select count(*) from public.show_lineup),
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
        'attendance_going', (select count(*) from public.rsvps r where r.status = 'going'),
        'achievement_records', (select count(*) from public.user_badges)),
      'checks', (select jsonb_object_agg(c.id, jsonb_build_object('count', c.count, 'samples', c.samples)) from check_rows c)
    )
  );
end;
$$;

-- Shows. p: { q, when: all|upcoming|past, year, venue_id, artist_id, group_id, flag: no_poster|no_lineup|no_headliner|
-- unlinked|no_venue|time, sort: date_desc|date_asc|title|venue|added, offset, limit (1..100) }.
create function public.admin_show_directory(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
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
     or (v_flag is not null and v_flag not in ('no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with base as (
      select s.id, s.slug, s.title, s.date_time, s.time_local, s.venue, s.city, s.venue_id, s.poster_url, s.series_id,
             s.created_at,
             (select count(*) from public.show_lineup l where l.show_id = s.id)::integer as lineup_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.billing = 'Headliner')::integer as headliner_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.artist_id is null)::integer as unlinked_count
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
$$;

-- Venues. p: { q, filter: unused|no_address|aliases|duplicates, sort: name|city|shows|upcoming|recent, offset, limit }.
create function public.admin_venue_directory(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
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
     or (v_filter is not null and v_filter not in ('unused', 'no_address', 'aliases', 'duplicates')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with dup as (
      select distinct unnest(array[d.a, d.b]) as id from private.venue_duplicate_pairs() d
    ), base as (
      select v.id, v.slug, v.name, v.city, v.address, v.image_url, v.created_at,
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
          'created_at', pg.created_at, 'show_count', pg.show_count, 'upcoming_count', pg.upcoming_count,
          'past_count', pg.show_count - pg.upcoming_count, 'last_show', pg.last_show, 'aliases', pg.aliases,
          'possible_duplicate', pg.possible_duplicate) order by pg.ord)
        from page pg), '[]'::jsonb)
    )
  );
end;
$$;

create function public.admin_venue_duplicates() returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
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
$$;

-- An artist page: releases the identity recorded or is credited on, tracked or not.
create function public.artist_releases(p_artist uuid, p_since date)
returns setof public.releases
language sql stable security invoker set search_path = ''
as $$
  select r.*
    from public.releases r
   where r.release_date >= p_since
     and (r.artist_id = p_artist
          or exists (
            select 1 from public.artists a
             where a.id = p_artist and a.spotify_id is not null
               and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id))))
$$;

-- p_artist: the columns of the new identity (artist_name, disambiguation, spotify_id, spotify_url, image_url, genres,
-- popularity, followers_count, created_by, is_active). p_actor and p_role come from the server's session, never from the
-- request body. p_candidates is the snapshot the person saw: [{ id, name, disambiguation, tier, lineup_count, ... }].
create function public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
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
$$;

create function public.delete_unused_artist(p_artist_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
  if exists (select 1 from public.discord_artist_follows d where d.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Release notifications are configured for this artist.';
  end if;
  if v_spotify is not null and exists (select 1 from public.secret_badge_definitions s where s.spotify_id = v_spotify) then
    raise exception using errcode = '23503', message = 'A badge definition references this artist.';
  end if;
  delete from public.artists a where a.id = p_artist_id;
end;
$$;

-- Global search for signed-in members; each result carries its entity's slug.
create function public.global_search(p_query text) returns jsonb
language sql stable security invoker set search_path = ''
as $$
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
$$;

-- p_expected_* are what the administrator saw (stale check, as MAINT-18). p_image_url null leaves the image alone.
-- p_candidates, when given, records the administrator's `link` decision in the same transaction. Returns a jsonb object
-- whose "status" is one of: linked, stale, conflict, invalid, not_found.
create function public.link_artist_spotify(
  p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text,
  p_image_url text, p_candidates jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

create function public.list_artist_identity_decisions(p_status text default 'open', p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

-- p_expected_shows is the number of shows the administrator saw in the preview; any other current number means the
-- preview is stale and nothing changes. Returns jsonb with "status": merged, stale, not_found or invalid.
create function public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer) returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
  select count(*)::integer into v_shows from public.shows s where s.venue_id = p_source;
  if v_shows <> p_expected_shows then
    return jsonb_build_object('status', 'stale', 'show_count', v_shows);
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
    'aliases', private.venue_alias_list(p_target));
end;
$$;

-- The Music feed: a release is listed when any artist identity that recorded it or is credited on it is tracked.
create function public.release_feed(p_since date)
returns setof public.releases
language sql stable security invoker set search_path = ''
as $$
  select r.*
    from public.releases r
   where r.release_date >= p_since
     and exists (
       select 1 from public.artists a
        where a.is_active is true
          and (a.id = r.artist_id
               or (a.spotify_id is not null
                   and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id)))))
$$;

create function public.remove_venue_alias(p_venue_id uuid, p_alias text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- The entity a slug was issued to, current or earlier, including a deleted one (the page then reports it missing, as
-- its UUID does). Nothing else from the history is readable.
create function public.resolve_entity_slug(p_type text, p_slug text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select s.entity_id from public.entity_slugs s
   where (select private.is_member()) and s.entity_type = p_type and s.slug = p_slug
$$;

-- p_action: keep_separate (confirmed_separate) or dismiss (dismissed). Only an open decision can be reviewed.
-- Returns { status: confirmed_separate | dismissed | stale | not_found }.
create function public.review_artist_identity_decision(p_id uuid, p_action text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Shows: lineups, series, RSVPs, tickets, expenses and merchandise
-- ====================================================================================================================

-- A row-level BEFORE trigger sees the rows already inserted by the same statement, so each expense of a batch is
-- stamped after the one before it even when the clock has not moved. Runs as the caller: the owner policy limits the
-- read to the caller's own rows, which are the ones that matter for their order.
create function private.stamp_show_cost_created() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.created_at = now() then
    new.created_at := greatest(clock_timestamp(), (
      select max(c.created_at) + interval '1 microsecond' from public.show_costs c
       where c.show_id = new.show_id and c.user_id is not distinct from new.user_id
         and c.legacy_user_name is not distinct from new.legacy_user_name));
  end if;
  return new;
end;
$$;

-- Copies each entry's id into the billing JSON the editor reads. Idempotent. Run here for existing shows, and by the
-- production import after it loads lineups (as the database owner; no application role may execute it).
create function private.sync_billing_entry_ids() returns integer
language sql set search_path = ''
as $$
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
$$;

-- Replaces the caller's ticket record for one show in a single transaction: the shared status (NULL clears it),
-- the personal provider override and the non-provider access method. A first save records the question as answered;
-- a save over a 'reopened' question resolves it as answered; an existing 'answered' or 'dismissed' state is never
-- changed. SECURITY INVOKER: the caller's own privileges and row-level policies decide every write, and a non-member
-- is refused by them.
create function public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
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
$$;

create function public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer default null)
returns public.shows
language plpgsql
security invoker
set search_path = ''
as $$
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
$$;

create function public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb)
returns setof public.show_costs
language plpgsql security invoker set search_path = ''
as $$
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
$$;
comment on function public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb) is
  'MAINT-19A (MIG-047): saves the caller''s additions, edits and removals of their own expenses for one show atomically, refusing a stale list (PT409 expenses_changed).';

-- Writes the caller's RSVP and, for an explicit Not Going only, resets the caller's own shared ticket status and
-- reopens the one-time ticket question, in one call. Validates the status and the show (including the past-show rule)
-- before any write.
create function public.set_my_rsvp(p_show_id uuid, p_status text)
returns public.rsvps
language plpgsql
volatile
security invoker
set search_path = ''
as $$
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

  -- Read under the caller's row-level policy: a missing show and a show the caller may not see look the same.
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
$$;

-- The one lineup writer: keeps stable entry ids and checks the lineup revision the caller has seen.
create function public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
    from public.shows s where s.id = p_show_id for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  v_changed :=
    (select coalesce(jsonb_agg(jsonb_build_array(l.billed_name, l.billing, l.artist_id) order by l.slot), '[]'::jsonb)
       from public.show_lineup l where l.show_id = p_show_id)
    is distinct from
    (select coalesce(jsonb_agg(jsonb_build_array(btrim(coalesce(e.value ->> 'name', '')), e.value ->> 'position',
              nullif(e.value ->> 'artist_id', '')::uuid) order by e.ord), '[]'::jsonb)
       from jsonb_array_elements(p_lineup) with ordinality e(value, ord));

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
      insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id, added_revision)
        values (p_show_id, v_slot, v_name, v_position, v_artist_id, v_revision)
        returning id into v_id;
      if v_replaced is not null then
        perform private.audit_note_replacement(p_show_id, v_replaced, v_id);
      end if;
    else
      update public.show_lineup set slot = v_slot, billed_name = v_name, billing = v_position, artist_id = v_artist_id
       where id = v_id;
    end if;
    v_kept := v_kept || v_id;
    v_result := v_result || jsonb_build_array(v_element || jsonb_build_object('entry_id', v_id));
    v_slot := v_slot + 1;
  end loop;

  delete from public.show_lineup l where l.show_id = p_show_id and not (l.id = any (v_kept));
  update public.shows set show_artists = v_result, lineup_revision = v_revision where id = p_show_id;
  return v_result;
end;
$$;

-- ====================================================================================================================
-- Attendance: artist attendance selections and review state
-- ====================================================================================================================

-- When an entry is removed but the same artist is still billed on the show (a second set, or the artist added again in
-- the same save), the selection moves to that entry. A different artist never inherits it.
create function private.carry_attendance_to_duplicate() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- What a member may learn about attendance selections: for past shows, for members who are Going, the lineup entries of
-- the artists they saw, and only when that is not every artist. Artists are compared the way statistics count them
-- (identity, otherwise normalized billed name), so a duplicate billing reveals nothing. No mode, no timestamp, nothing
-- upcoming; a customization that selects everyone looks exactly like the default.
create function public.attendance_overrides(p_show_ids uuid[])
returns table (show_id uuid, user_id uuid, entry_ids uuid[])
language sql stable security definer set search_path = ''
as $$
  with chosen as (
    select s.show_id, s.user_id
      from public.show_attendance_selections s
      join public.shows sh on sh.id = s.show_id and sh.date_time < now()
     where (select private.is_member()) and s.show_id = any (p_show_ids)
       and exists (select 1 from public.rsvps r
                    where r.show_id = s.show_id and r.user_id = s.user_id and r.status = 'going')
  ), billed as (
    select l.show_id, l.id as entry_id,
           private.lineup_artist_key(l.artist_id, l.billed_name) collate "C" as artist_key
      from public.show_lineup l
     where l.show_id in (select c.show_id from chosen c)
  ), seen as (
    select distinct c.show_id, c.user_id, b.artist_key
      from chosen c
      join public.show_attendance_entries a on a.show_id = c.show_id and a.user_id = c.user_id
      join billed b on b.show_id = a.show_id and b.entry_id = a.entry_id
     where b.artist_key is not null
  ), totals as (
    select b.show_id, count(distinct b.artist_key) as artists from billed b group by b.show_id
  ), seen_totals as (
    select x.show_id, x.user_id, count(*) as artists from seen x group by x.show_id, x.user_id
  ), partial as (
    select c.show_id, c.user_id
      from chosen c
      join totals t on t.show_id = c.show_id
      left join seen_totals n on n.show_id = c.show_id and n.user_id = c.user_id
     where coalesce(n.artists, 0) < t.artists
  )
  select p.show_id, p.user_id,
         coalesce(array_agg(b.entry_id order by b.entry_id) filter (where b.entry_id is not null), '{}'::uuid[])
    from partial p
    left join seen x on x.show_id = p.show_id and x.user_id = p.user_id
    left join billed b on b.show_id = x.show_id and b.artist_key = x.artist_key
   group by p.show_id, p.user_id
$$;

-- Owner-only action indicator. Qualifying artists have no older billing and no selected billing of that identity.
create function public.attendance_review_shows(p_show_ids uuid[])
returns table (show_id uuid)
language sql stable security definer set search_path = ''
as $$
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
$$;

-- B-81: suppress confirmed duplicate rows within a show. An account RSVP takes precedence in any status.
-- If only claimed aliases remain, keep one, preferring Going, then Maybe, then Not going. Return row IDs only.
create function public.claimed_duplicate_rsvps(p_show_ids uuid[])
returns table (rsvp_id uuid)
language sql stable security definer set search_path = ''
as $$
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
$$;

-- Writes one member's attendance selection for a show; private.artist_dependent_badge() names the awards a changed selection can remove.
create function public.save_attendance_selection(
  p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[],
  p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamptz, p_revoke jsonb)
returns bigint
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Badges: awards, secret badges, the evaluation epoch and historical reconciliation
-- ====================================================================================================================

create function private.badge_registry() returns table (key text, status text, lineage text, scope text)
language sql immutable parallel safe set search_path = ''
as $$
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
    ('merch_category_variety', 'retired', 'merch_category_variety', null),
    ('merch_big_spender', 'retired', 'merch_big_spender', null),
    ('merch_whale', 'retired', 'merch_whale', null),
    ('merch_yearly_5', 'retired', 'merch_yearly_5', null),
    ('merch_show_linked', 'retired', 'merch_show_linked', null),
    ('big_spender', 'retired', 'big_spender', null),
    ('cost_tracker', 'retired', 'cost_tracker', null)
$$;
comment on function private.badge_registry() is
  'Built-in badge keys (MIG-040): active, superseded or retired, with lineage and scope. Mirrors lib/achievements/catalogue.ts.';

-- The merchandise companion of secret definition secret_<name> is secret_merch_<name>.
create function private.secret_twin_key(p_key text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select 'secret_merch_' || substr(p_key, 8)
$$;

-- The rows of a proposal that may be written, in proposal order, with their lineage and the scope they require.
create function private.allowed_awards(p_awards jsonb)
returns table (ord bigint, badge_key text, scope_year integer, metadata jsonb, lineage text, scope text)
language sql stable set search_path = ''
as $$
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
$$;

-- Awards an Artists Seen correction can remove, besides secret attendance awards (MAINT-09, extended by MAINT-12).
create function private.artist_dependent_badge(p_key text) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select coalesce(p_key ~ '^(diverse_taste(_[0-9]+)?|artist_devotee|artist_fan|headliner_collector|local_champion|then_and_now|moved_up)$', false)
$$;

-- The row trigger of every audited table: records the change in the transaction's audit event (private.audit_rules lists what is audited).
create function private.audit_row() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Take the same lock before each input statement. The increment and the write commit or roll back together.
-- Statement triggers also cover cascade DML, multi-row imports and owner-side corrections.
create function private.bump_badge_input_epoch() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update private.badge_input_epoch set epoch = epoch + 1 where singleton;
  return null;
end;
$$;

-- Append-only. The one change allowed is the foreign key clearing user_id when an account is deleted (a separately
-- approved operation); the snapshot keeps what the award was.
create function private.protect_badge_archive()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.user_id is not null and new.user_id is null
     and (to_jsonb(new) - 'user_id') = (to_jsonb(old) - 'user_id') then
    return new;
  end if;
  raise exception using errcode = '42501', message = 'Archived awards are never changed or removed.';
end;
$$;

-- No writer can award a revoked key or its merchandise twin again.
create function private.refuse_revoked_secret_award() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.badge_key like 'secret\_%' and exists (
       select 1 from public.secret_badge_definitions d
        where d.revoked_at is not null and new.badge_key in (d.key, private.secret_twin_key(d.key))) then
    raise exception using errcode = '23514', message = 'secret_badge_revoked';
  end if;
  return new;
end;
$$;

create function private.secret_badge_lifecycle() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function private.secret_badge_revocation() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Any award of the key or its twin, from any writer (including the legacy claim), locks the definition for good.
create function private.stamp_secret_first_award() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.badge_key like 'secret\_%' then
    update public.secret_badge_definitions d set first_awarded_at = new.unlocked_at
     where d.first_awarded_at is null and new.badge_key in (d.key, private.secret_twin_key(d.key));
  end if;
  return null;
end;
$$;

-- Moves awards earned only through a double count out of the active collection. SECURITY DEFINER: user_badges is not
-- writable by any API role and the archive is private. Authorization is the grant (service role only: the server reaches it
-- after verifying the member's session or an operator) plus every check below. Returns the input epoch after the write, for
-- the award call that follows in the same evaluation; null means an input changed and nothing was written.
create function public.archive_double_counted_badges(p_user uuid, p_badge_epoch text, p_identity_ids uuid[], p_items jsonb)
returns text
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- False: an input changed during evaluation. Read again before trying to insert. Existing awards are never rewritten.
create function public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Delivers the caller's unseen awards once, across every tab and device, and moves the watermark to the newest of them.
-- Unseen: recorded after the watermark by the version 1 evaluator outside a backfill, for a key that is shown (active,
-- superseded, or an existing secret definition or its twin). History and imports carry no version 1 metadata, so a
-- null watermark never floods. The epoch lock waits for award writers in flight: each holds it until it commits and
-- dates its rows while holding it, so no award can later appear behind the new watermark.
-- SECURITY DEFINER: it takes the private epoch lock and reads the earned secrets' display fields, which members cannot
-- read. It acts only for auth.uid(), and only for members.
create function public.claim_badge_notifications() returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_through timestamptz;
  v_items jsonb;
  v_newest timestamptz;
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

  if v_newest is not null then
    update public.member_preferences m set badges_acknowledged_through = v_newest where m.user_id = v_user;
  end if;
  return jsonb_build_object('items', v_items, 'through', coalesce(v_newest, v_through));
end;
$$;

create function public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb)
returns text
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Marks identities the member owns as reconciled. Identities the member does not own are ignored, so a caller can never
-- mark another member's claim. Idempotent. Returns how many were newly marked.
create function public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[])
returns integer
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function public.member_badges(p_member uuid)
returns table (
  badge_key text,
  scope_year integer,
  unlocked_at timestamptz,
  secret_kind text,
  secret_name text,
  secret_description text,
  secret_image_url text
)
language sql
stable
security definer
set search_path = ''
as $$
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
$$;
comment on function public.member_badges(p_member uuid) is
  'Community badge projection (MIG-026, revised by MIG-031 and MIG-040): one member''s earned active and superseded registry badges and earned secret badges (archived included) with their display fields. Retired and financial keys and locked secret badges are never returned.';

-- Claimed identities of the member that no reconciliation has covered yet.
-- SECURITY DEFINER: reads a private table. Authorization is the grant: service role only (server code after its own
-- session check), the same pattern as public.award_badges.
create function public.pending_legacy_reconciliation(p_user uuid)
returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(li.id order by li.id), '{}'::uuid[])
    from public.legacy_identities li
   where li.user_id = p_user
     and not exists (select 1 from private.legacy_reconciliations r
                      where r.user_id = li.user_id and r.legacy_identity_id = li.id);
$$;

-- SECURITY DEFINER: the revocation columns change only here. Authorization: execute is granted to service_role only, and
-- the audited actor must be an administrator (the route names the signed-in administrator after requireAdmin()).
create function public.reactivate_secret_badge(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;
comment on function public.reactivate_secret_badge(p_id uuid, p_reason text) is
  'MAINT-19 correction (MIG-049): an administrator reactivates a revoked secret badge as an ordinary active badge; no award is restored, evaluation awards it again, atomically and audited.';

create function public.read_badge_input_epoch() returns text
language sql stable security definer set search_path = ''
as $$
  select e.epoch::text from private.badge_input_epoch e where e.singleton
$$;

-- One counts-only event per backfill run. The actor is resolved as for every audited write (x-audit-actor or System).
create function public.record_badge_backfill(p_summary jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- SECURITY DEFINER: members and the secret-key client cannot delete awards (MIG-035), and the definition's revocation
-- columns change only here. Authorization: execute is granted to service_role only, and the audited actor must be an
-- administrator (the route names the signed-in administrator after requireAdmin()).
create function public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;
comment on function public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer) is
  'MAINT-19F (MIG-048): an administrator removes every award of one secret badge and its merchandise twin and revokes it permanently, atomically and audited.';

-- ====================================================================================================================
-- Discord bot tables (V1-compatible) and RSVP synchronization (retired)
-- ====================================================================================================================

create function public.assign_presale_reminder_display_id()
returns trigger
language plpgsql
set search_path to ''
as $$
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
$$;

create function public.auto_follow_new_artist()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  insert into discord_artist_follows (artist_id, notify_types, is_paused)
  values (new.id, array['album', 'single'], false);
  -- guild_id/channel_id stay NULL until configured for the environment
  return new;
end;
$$;

create function public.remove_discord_rsvp_from_main()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Retired (DEC-352, MIG-054): see public.sync_discord_rsvp_to_main(). It used to delete from public.rsvps by name.
  return old;
end;
$$;
comment on function public.remove_discord_rsvp_from_main() is
  'RETIRED no-op (MIG-054, DEC-352). Formerly deleted from public.rsvps when a public.discord_rsvps row was deleted.';

create function public.sync_discord_rsvp_to_main()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Retired (DEC-352, MIG-054): the Discord RSVP bot is permanently retired. This function used to upsert public.rsvps by
  -- (show_id, name). It now does nothing, so a write to public.discord_rsvps can never change attendance, tickets or costs.
  return new;
end;
$$;
comment on function public.sync_discord_rsvp_to_main() is
  'RETIRED no-op (MIG-054, DEC-352). Formerly wrote public.rsvps from public.discord_rsvps. Kept so the trigger bindings and history stay intact.';

create function public.update_updated_at_column()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ====================================================================================================================
-- Administrative audit log
-- ====================================================================================================================

-- The role is the one the request was given (SET ROLE), which SECURITY DEFINER does not change.
create function private.audit_actor(out kind text, out id uuid, out name text, out username text, out is_admin boolean)
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- For the production import only, over a direct database connection, in the transaction that loads the data. Changes
-- are counted into one migration event instead of being recorded one by one, and no person is named.
create function private.audit_begin_import(p_label text) returns bigint
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Scheme and host, plus the identifying path of a structure above. Sign-in parts, ports, queries and fragments are
-- dropped, and a path that hides one of their delimiters by percent-encoding is not trusted. An ellipsis (chr 8230,
-- written in ASCII) marks a path, or the end of one, that was not kept.
create function private.audit_link(p_url text, p_paths boolean default true) returns text
language plpgsql immutable set search_path = ''
as $$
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
$$;

create function private.audit_image(p_url text) returns text
language sql immutable set search_path = ''
as $$
  select case
    when p_url ~* '^https://(dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com|i\.scdn\.co)/[^[:space:]]*$'
      then regexp_replace(p_url, '[?#].*$', '')
    else private.audit_link(p_url)
  end
$$;

-- The record's name now, or the last name the log saw for it (it may have just been deleted).
create function private.audit_name(p_type text, p_id uuid) returns text
language sql stable security definer set search_path = ''
as $$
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
$$;

create function private.audit_change(p_rule text, p_from jsonb, p_to jsonb) returns jsonb
language sql stable security definer set search_path = ''
as $$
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
$$;

-- True when the change was counted into an import and needs no record of its own.
create function private.audit_count_import(p_table text, p_operation text) returns boolean
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function private.audit_date(p_at timestamptz) returns text
language sql stable set search_path = ''
as $$ select to_char(p_at at time zone 'America/New_York', 'YYYY-MM-DD') $$;

-- The event of the current transaction, created when the first change needs it.
create function private.audit_event() returns bigint
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- An import that changed nothing leaves no event.
create function private.audit_import_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.audit_events e where e.id = new.id and e.summary -> 'counts' = '{}'::jsonb;
  return null;
end;
$$;

create function private.audit_lineup() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function private.audit_lineup_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- The whole ordered lineup before the first change and at commit. Slot numbers are not stored, so renumbering without
-- a change of order is not a change. An entry with no artist profile carries its own artwork and Spotify link in the
-- show's billing copy, which the application displays, so they are part of the lineup here. (A linked entry takes them
-- from the profile, which is recorded as an artist.) set_show_lineup writes that copy after the entries, so the first
-- snapshot still sees the old one.
create function private.audit_lineup_snapshot(p_show_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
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
$$;

-- A record changed twice in one transaction keeps its first "from" and its last "to".
create function private.audit_merge(p_first jsonb, p_next jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select p_first || coalesce(jsonb_object_agg(n.key,
    case when p_first ? n.key
      then (n.value - 'from') || case when p_first -> n.key ? 'from'
        then jsonb_build_object('from', p_first -> n.key -> 'from') else '{}'::jsonb end
      else n.value end), '{}'::jsonb)
  from jsonb_each(p_next) n
$$;

create function private.audit_note_replacement(p_show_id uuid, p_old uuid, p_new uuid) returns void
language sql security definer set search_path = ''
as $$
  update private.audit_changes c
     set replaced = coalesce(c.replaced, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('from', p_old, 'to', p_new))
    from private.audit_events e
   where e.id = c.event_id and e.tx = pg_current_xact_id()
     and c.entity_type = 'lineup' and c.entity_id = p_show_id
$$;

-- Public page structures whose path identifies an event or catalogue item, matched case by case. The first group is
-- what is kept; whatever a pattern allows outside it is free text and is never stored. A path that matches none keeps
-- the site name only, whatever its length.
create function private.audit_safe_paths() returns table (host text, path text)
language sql immutable set search_path = ''
as $$
  values
    ('open.spotify.com', '^((?:/intl-[a-z]{2})?/(?:artist|album|track|playlist)/[A-Za-z0-9]{22})/?$'),
    ('music.apple.com', '^(/[a-z]{2}/(?:album|artist|song)(?:/(?:[a-z0-9._-]|%[0-9A-F]{2})+)?/(?:id)?[0-9]+)/?$'),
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
$$;

create function private.audit_show_date(p_id uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select private.audit_date(s.date_time) from public.shows s where s.id = p_id),
    (select c.entity_detail from private.audit_changes c
      where c.entity_id = p_id and c.entity_type = 'show' order by c.id desc limit 1))
$$;

create function public.admin_audit_actors() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- SECURITY DEFINER because no API role can read the private tables. Both check the signed-in administrator first.
create function public.admin_audit_log(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_search text := nullif(btrim(p_filter ->> 'search'), '');
  v_record text := nullif(p_filter ->> 'record', '');
  v_action text := nullif(p_filter ->> 'action', '');
  v_actor uuid := nullif(p_filter ->> 'actor', '')::uuid;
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
  v_search := '%' || regexp_replace(v_search, '([\\%_])', '\\\1', 'g') || '%';

  with page as (
    select e.* from private.audit_events e
     where (v_before_at is null or (e.occurred_at, e.id) < (v_before_at, v_before_id))
       and (v_actor is null or e.actor_id = v_actor)
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (v_action is distinct from 'import' or e.actor_kind = 'migration')
       and ((v_record is null and v_entity is null and (v_action is null or v_action = 'import'))
            or exists (select 1 from private.audit_changes c
                        where c.event_id = e.id
                          and (v_record is null or c.entity_type = v_record or (v_record = 'show' and c.entity_type = 'lineup'))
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
$$;

-- ====================================================================================================================
-- Bulk show import
-- ====================================================================================================================

-- An append uses stable IDs and the next revision. Do not pass the existing lineup through the full replacement
-- writer: that path refreshes old billing JSON and may renumber legacy slots.
create function private.append_show_import_lineup(p_id uuid, p_lineup jsonb, p_revision integer) returns void
language plpgsql security definer set search_path = '' as $$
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
$$;

create function private.claim_show_import(p_id uuid, p_digest text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function private.complete_show_import(p_id uuid, p_result jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Callers compare shows on the same Eastern calendar date only. Names use private.artist_name_key (MIG-034).
create function private.import_duplicate_kind(
  a_title text, a_time text, a_venue_id uuid, a_venue text, a_city text, a_artists text[],
  b_title text, b_time text, b_venue_id uuid, b_venue text, b_city text, b_artists text[])
returns text
language plpgsql immutable set search_path = ''
as $$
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
$$;

-- private.artist_name_key is executable by no API role (MIG-034). The import runs under the administrator's own
-- privileges, so it reaches the same normalization through this definer wrapper, which does nothing else.
create function private.import_name_key(p_value text)
returns text
language sql immutable security definer set search_path = ''
as $$ select private.artist_name_key(p_value) $$;

-- Follow the statement triggers' lock order (badge write fence, then show row). This takes the existing lock
-- without advancing the badge input epoch. The actual write continues to use the existing triggers.
create function private.lock_checked_show_write() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can save a show.';
  end if;
  perform 1 from private.badge_input_epoch where singleton for update;
end;
$$;

create function public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
$$;

create function public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[])
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function public.record_show_import_poster(p_id uuid, p_hash text, p_url text)
returns void
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function public.release_show_import_posters(p_id uuid)
returns text[]
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function public.run_show_import(p_id uuid, p_digest text, p_batch jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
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
$$;

create function public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb)
returns public.shows
language plpgsql security invoker set search_path = '' as $$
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
$$;

create function public.show_import_status(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Apple Music: artist profiles, release links and the shared request budget
-- ====================================================================================================================

-- p_expected is the Apple Music id the caller saw (null when it saw none). p_id null unlinks. Returns a jsonb object whose
-- "status" is one of: linked, unlinked, unchanged, stale, conflict, invalid, not_found.
create function private.apply_artist_apple_music(p_artist_id uuid, p_id text, p_url text, p_expected text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- One audited change of a release's Apple Music link or search setting, in the administrator's transaction (the actor is
-- the signed-in administrator). Automatic changes are not audited (they are summarized in apple_music_release_runs).
create function private.audit_release_apple_music(p_release_id uuid, p_changes jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'release', r.id, coalesce(nullif(r.name, ''), 'Untitled'), r.release_date::text, 'updated', p_changes
    from public.releases r where r.id = p_release_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;

-- What is audited: the tables and columns that are recorded, and by which rule.
create function private.audit_rules() returns table (table_name text, column_name text, rule text)
language sql immutable set search_path = ''
as $$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'), ('shows', 'slug', 'excluded'),
    ('show_series', 'id', 'excluded'), ('show_series', 'name', 'value'), ('show_series', 'type', 'value'),
    ('show_series', 'description', 'value'), ('show_series', 'artwork_url', 'image'), ('show_series', 'created_at', 'excluded'),
    ('show_series', 'slug', 'excluded'),
    ('artists', 'id', 'excluded'), ('artists', 'artist_name', 'value'), ('artists', 'disambiguation', 'value'),
    ('artists', 'spotify_id', 'value'), ('artists', 'spotify_url', 'link'), ('artists', 'image_url', 'image'),
    ('artists', 'is_active', 'value'), ('artists', 'genres', 'excluded'), ('artists', 'popularity', 'excluded'),
    ('artists', 'followers_count', 'excluded'), ('artists', 'last_checked', 'excluded'), ('artists', 'created_by', 'excluded'),
    ('artists', 'created_at', 'excluded'), ('artists', 'slug', 'excluded'),
    ('artists', 'apple_music_artist_id', 'value'), ('artists', 'apple_music_url', 'link'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded'),
    ('secret_badge_definitions', 'id', 'excluded'), ('secret_badge_definitions', 'key', 'excluded'),
    ('secret_badge_definitions', 'spotify_id', 'value'), ('secret_badge_definitions', 'name', 'value'),
    ('secret_badge_definitions', 'description', 'presence'), ('secret_badge_definitions', 'image_url', 'image'),
    ('secret_badge_definitions', 'created_at', 'excluded'), ('secret_badge_definitions', 'scope', 'value'),
    ('secret_badge_definitions', 'archived_at', 'value'), ('secret_badge_definitions', 'first_awarded_at', 'excluded'),
    ('secret_badge_definitions', 'revoked_at', 'value'), ('secret_badge_definitions', 'revoked_reason', 'value')
$$;

-- Returns 0 when a request may be sent now (the claim is recorded), otherwise the seconds to wait. Not granted to anyone:
-- reached only through the two checked doors below.
create function private.claim_apple_music_slot(p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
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
$$;

create function private.release_apple_music_counts(p_now timestamptz)
returns jsonb
language sql stable security definer set search_path = ''
as $$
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
$$;

-- The derived status of a release, for the directory: automatic, manual, disabled, failed, unmatched or not_searched.
create function private.release_apple_music_status(p_id text, p_method text, p_disabled boolean, p_outcome text)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when p_id is not null then coalesce(p_method, 'automatic')
    when coalesce(p_disabled, false) then 'disabled'
    when p_outcome = 'failed' then 'failed'
    when p_outcome in ('unmatched', 'ambiguous') then 'unmatched'
    else 'not_searched'
  end
$$;

-- The matching panel: the switch, counts, the worker lease, the last runs and this minute's budget use.
create function public.admin_apple_music_release_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- The Release Management directory: filtered, sorted and paged in the database.
-- p_filter: search (title or credited artist), status (all, linked, automatic, manual, unmatched, failed, not_searched,
-- disabled), sort (newest, oldest, title, artist, searched), offset (0+), limit (1 to 100); release_id narrows the answer
-- to one release (the row read back after a change).
create function public.admin_release_apple_music(p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
$$;

-- Starts a run and claims up to p_limit due releases for p_lease_seconds. A scheduled run does nothing while the switch is
-- off; an administrator's run is allowed (a deliberate action). Only one run at a time: another invocation while the lease
-- holds answers "busy". Due: unlinked, not "Don't search", next_search_at reached (or never searched), not claimed. Order:
-- releases discovered in the last 7 days and never searched first, then the rest by when they became due (oldest first:
-- a never-searched release counts from when it was stored), so no retry is starved.
create function public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer,
                                                        p_started_by uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Ends a run: releases the claims it did not use (only where they are still its own, without touching any outcome), records
-- the request count and why it stopped, gives up the worker lease and prunes history older than 60 days.
create function public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Records one result. Written only while the claim is still this run's, the release still exists, is still unlinked and is
-- not "Don't search"; otherwise "stale" and nothing but the claim is cleared. p_outcome: matched (with id, url and kind),
-- unmatched, ambiguous or failed. Returns linked, recorded, stale or invalid.
create function public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text,
                                                         p_id text default null, p_url text default null, p_kind text default null)
returns text
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- The administrator's door to the shared Apple Music request budget; the limits count bulk artist matching and the background worker together.
create function public.claim_apple_music_request(p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can search Apple Music.';
  end if;
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
end;
$$;

-- The worker's door: SECURITY DEFINER because the table is private; executable by the service role only (the scheduled
-- job and the administrator's "run now" on the trusted server). No API session can reach it.
create function public.claim_apple_music_worker_request(p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
begin
  if p_kind is null or p_kind not in ('background', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
end;
$$;

-- The bulk writer: items are [{ "artist_id": uuid, "apple_music_id": text, "apple_music_url": text }]. It only links artists
-- that are still unlinked; there is no way to replace or unlink through it.
create function public.link_artists_apple_music(p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- "Retry failed searches now": releases whose last search failed (Apple unreachable or busy) become due at the next run
-- instead of waiting out their back-off. Only the schedule changes: no link, outcome or "Don't search" choice is touched,
-- so it is not an audited change. Returns how many releases became due.
create function public.retry_failed_release_apple_music()
returns integer
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- The switch. Off stops further automatic work at the next run (a run in progress finishes its current release); nothing
-- already linked is undone. Recorded in the audit log under a fixed record id.
create function public.set_apple_music_release_matching(p_enabled boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- SECURITY DEFINER: members hold no grant on the Apple Music columns. Authorization is the administrator check inside.
create function public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- Manual link, change or unlink. p_expected_id is the Apple Music id the administrator saw (null: none). p_id null unlinks;
-- p_search_disabled then chooses between "allow automatic matching again" (false, the release is due at once) and "Don't
-- search" (true). A link made here is manual and is never replaced by automatic matching. Any change cancels a worker's
-- claim on the release, so a search already running cannot write over it. Returns jsonb with "status": linked, unlinked, updated,
-- unchanged, stale, invalid or not_found, and the stored values.
create function public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text,
                                               p_search_disabled boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- "Don't search" (true) and re-enable (false). Re-enabling makes the release due at once. Turning it on cancels a worker's
-- claim, so a search already running cannot link it. A manual link is still allowed while "Don't search" is on.
create function public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
$$;

-- ====================================================================================================================
-- Deployment identity marker
-- ====================================================================================================================

create function private.protect_deployment_identity()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  raise exception using errcode = '42501', message = 'The deployment identity is write-once.';
end;
$function$;

-- ====================================================================================================================
-- Triggers
-- ====================================================================================================================
-- After every function, because a trigger may call a function of another area.

-- Access: registration policy, members, administrators and legacy identities
-- --------------------------------------------------------------------------
-- On the platform tables auth.users and auth.identities (the application owns these triggers).
create trigger member_removal_guard before delete on auth.users
  for each row
  execute function private.guard_auth_user_delete();
create trigger on_auth_user_created after insert on auth.users
  for each row
  execute function private.handle_new_auth_user();
create trigger registration_guard_on_insert before insert on auth.users
  for each row
  execute function private.guard_registration_insert();
create trigger registration_oauth_email_guard before insert or update of identity_data on auth.identities
  for each row
  when ((new.provider = any (array['google'::text, 'discord'::text])))
  execute function private.guard_oauth_identity_email();
create trigger strip_invite_token_on_insert before insert on auth.users
  for each row
  execute function private.strip_invite_token();
create trigger strip_invite_token_on_update before update of raw_user_meta_data on auth.users
  for each row
  execute function private.strip_invite_token();
create trigger badge_input_changed before insert or delete or update or truncate on public.profiles
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger update_profiles_updated_at before update on public.profiles
  for each row
  execute function public.update_updated_at_column();
create trigger badge_input_changed before insert or delete or update or truncate on public.legacy_identities
  for each statement
  execute function private.bump_badge_input_epoch();

-- Members: usernames, preferences and removal
-- -------------------------------------------
create trigger member_preferences_keep_introduction_claim before update on public.member_preferences
  for each row
  execute function private.keep_introduction_claim();

-- Catalog: artists, venues, releases, slugs and search
-- ----------------------------------------------------
create trigger artists_guard_spotify_identity before insert or update on public.artists
  for each row
  execute function private.guard_artist_spotify_identity();
create trigger audit_delete before delete on public.artists
  for each row
  execute function private.audit_row();
create trigger audit_write after insert or update on public.artists
  for each row
  execute function private.audit_row();
create trigger badge_input_changed before insert or delete or update or truncate on public.artists
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger trigger_auto_follow_artist after insert on public.artists
  for each row when (((new.is_active is true) and (new.spotify_id is not null)))
  execute function public.auto_follow_new_artist();
create trigger zz_entity_slug before insert or update on public.artists
  for each row
  execute function private.assign_entity_slug();
create trigger artist_identity_decisions_protect before delete or update on public.artist_identity_decisions
  for each row
  execute function private.protect_artist_identity_decision();
create trigger audit_delete before delete on public.venues
  for each row
  execute function private.audit_row();
create trigger audit_write after insert or update on public.venues
  for each row
  execute function private.audit_row();
create trigger badge_input_changed before insert or delete or update or truncate on public.venues
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger zz_entity_slug before insert or update on public.venues
  for each row
  execute function private.assign_entity_slug();

-- Shows: lineups, series, RSVPs, tickets, expenses and merchandise
-- ----------------------------------------------------------------
create trigger audit_delete before delete on public.shows
  for each row
  execute function private.audit_row();
create trigger audit_write after insert or update on public.shows
  for each row
  execute function private.audit_row();
create trigger badge_input_changed before insert or delete or update or truncate on public.shows
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger zz_entity_slug before insert or update on public.shows
  for each row
  execute function private.assign_entity_slug();
create trigger audit_lineup before insert or delete or update on public.show_lineup
  for each row
  execute function private.audit_lineup();
create trigger badge_input_changed before insert or delete or update or truncate on public.show_lineup
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger show_lineup_carry_attendance before delete on public.show_lineup
  for each row
  execute function private.carry_attendance_to_duplicate();
create trigger audit_delete before delete on public.show_series
  for each row
  execute function private.audit_row();
create trigger audit_write after insert or update on public.show_series
  for each row
  execute function private.audit_row();
create trigger badge_input_changed before insert or delete or update or truncate on public.show_series
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger zz_entity_slug before insert or update on public.show_series
  for each row
  execute function private.assign_entity_slug();
create trigger badge_input_changed before insert or delete or update or truncate on public.rsvps
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger stamp_show_cost_created before insert on public.show_costs
  for each row
  execute function private.stamp_show_cost_created();
create trigger update_show_costs_updated_at before update on public.show_costs
  for each row
  execute function public.update_updated_at_column();
create trigger badge_input_changed before insert or delete or update or truncate on public.merch_items
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger update_merch_items_updated_at before update on public.merch_items
  for each row
  execute function public.update_updated_at_column();

-- Attendance: artist attendance selections and review state
-- ---------------------------------------------------------
create trigger badge_input_changed before insert or delete or update or truncate on public.show_attendance_entries
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger badge_input_changed before insert or delete or update or truncate on public.show_attendance_selections
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger badge_input_changed before insert or delete or update or truncate on public.member_attendance_state
  for each statement
  execute function private.bump_badge_input_epoch();

-- Badges: awards, secret badges, the evaluation epoch and historical reconciliation
-- ---------------------------------------------------------------------------------
create trigger badge_input_changed before insert or delete or update or truncate on public.user_badges
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger refuse_revoked_secret_award before insert or update of badge_key on public.user_badges
  for each row
  execute function private.refuse_revoked_secret_award();
create trigger stamp_secret_first_award after insert or update of badge_key on public.user_badges
  for each row
  execute function private.stamp_secret_first_award();
create trigger audit_delete before delete on public.secret_badge_definitions
  for each row
  execute function private.audit_row();
create trigger audit_write after insert or update on public.secret_badge_definitions
  for each row
  execute function private.audit_row();
create trigger badge_input_changed before insert or delete or update or truncate on public.secret_badge_definitions
  for each statement
  execute function private.bump_badge_input_epoch();
create trigger secret_badge_lifecycle before insert or delete or update on public.secret_badge_definitions
  for each row
  execute function private.secret_badge_lifecycle();
create trigger secret_badge_revocation before update on public.secret_badge_definitions
  for each row
  execute function private.secret_badge_revocation();
create trigger badge_archive_no_truncate before truncate on private.badge_archive
  for each statement
  execute function private.protect_badge_archive();
create trigger badge_archive_protect before delete or update on private.badge_archive
  for each row
  execute function private.protect_badge_archive();

-- Discord bot tables (V1-compatible) and RSVP synchronization (retired)
-- ---------------------------------------------------------------------
create trigger sync_discord_rsvp_delete after delete on public.discord_rsvps
  for each row
  execute function public.remove_discord_rsvp_from_main();
create trigger sync_discord_rsvp_insert_update after insert or update on public.discord_rsvps
  for each row
  execute function public.sync_discord_rsvp_to_main();
create trigger presale_reminders_assign_display_id before insert on public.presale_reminders
  for each row
  execute function public.assign_presale_reminder_display_id();

-- Administrative audit log
-- ------------------------
create constraint trigger audit_import_close after insert on private.audit_events deferrable initially deferred
  for each row when ((new.actor_kind = 'migration'::text))
  execute function private.audit_import_close();
create constraint trigger audit_lineup_close after insert on private.audit_changes deferrable initially deferred
  for each row when ((new.entity_type = 'lineup'::text))
  execute function private.audit_lineup_close();

-- Deployment identity marker
-- --------------------------
create trigger deployment_identity_write_once before delete or update or truncate on private.deployment_identity
  for each statement
  execute function private.protect_deployment_identity();

-- ====================================================================================================================
-- Fail closed until the security file
-- ====================================================================================================================
-- The functions above were created with the platform's default execute privileges (PUBLIC at least, the API roles on some platforms). Until the
-- security file grants exactly what each function needs, none may be callable through the API, so every function of this file is revoked now
-- (public ones by name, so a platform function in public is never touched). The security file repeats the revoke and grants. Nothing is granted here.
revoke all on function public.add_venue_alias(p_venue_id uuid, p_alias text),
  public.admin_apple_music_release_status(),
  public.admin_apply_legacy_claims(p_user uuid),
  public.admin_audit_actors(),
  public.admin_audit_log(p_filter jsonb),
  public.admin_data_overview(),
  public.admin_member_removal_preview(p_user uuid),
  public.admin_release_apple_music(p_filter jsonb),
  public.admin_remove_member(p_user uuid, p_confirm text, p_digest text),
  public.admin_seed_legacy_identities(),
  public.admin_show_directory(p jsonb),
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
  public.auto_follow_new_artist(),
  public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb),
  public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]),
  public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[]),
  public.claim_apple_music_request(p_kind text),
  public.claim_apple_music_worker_request(p_kind text),
  public.claim_badge_notifications(),
  public.claim_introduction(),
  public.claim_my_legacy_identities(),
  public.claimed_duplicate_rsvps(p_show_ids uuid[]),
  public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb),
  public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb),
  public.delete_unused_artist(p_artist_id uuid),
  public.get_registration_mode(),
  public.get_registration_settings(),
  public.global_search(p_query text),
  public.hook_before_user_created(event jsonb),
  public.link_artist_spotify(p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text, p_image_url text, p_candidates jsonb),
  public.link_artists_apple_music(p_items jsonb),
  public.list_artist_identity_decisions(p_status text, p_limit integer),
  public.list_registration_members(p_offset integer),
  public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[]),
  public.member_badges(p_member uuid),
  public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer),
  public.pending_legacy_reconciliation(p_user uuid),
  public.reactivate_secret_badge(p_id uuid, p_reason text),
  public.read_badge_input_epoch(),
  public.record_badge_backfill(p_summary jsonb),
  public.record_show_import_poster(p_id uuid, p_hash text, p_url text),
  public.release_feed(p_since date),
  public.release_show_import_posters(p_id uuid),
  public.remove_discord_rsvp_from_main(),
  public.remove_venue_alias(p_venue_id uuid, p_alias text),
  public.resolve_entity_slug(p_type text, p_slug text),
  public.retry_failed_release_apple_music(),
  public.review_artist_identity_decision(p_id uuid, p_action text, p_note text),
  public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer),
  public.run_show_import(p_id uuid, p_digest text, p_batch jsonb),
  public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb),
  public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text),
  public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer),
  public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb),
  public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb),
  public.set_apple_music_release_matching(p_enabled boolean),
  public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text),
  public.set_my_expense_visibility(p_show boolean),
  public.set_my_rsvp(p_show_id uuid, p_status text),
  public.set_my_username(p_username text),
  public.set_registration_mode(p_mode text, p_expected_revision integer),
  public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean),
  public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean),
  public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer),
  public.show_import_status(p_id uuid),
  public.sync_discord_rsvp_to_main(),
  public.update_updated_at_column()
  from public, anon, authenticated, service_role;
revoke all on all functions in schema private from public, anon, authenticated, service_role;

commit;
