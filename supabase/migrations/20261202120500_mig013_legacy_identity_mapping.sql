-- =============================================================================
-- MIG-013 — Legacy identity register and administrator-approved claims
-- =============================================================================
-- Requirement: DEC-007 (approved), SCOPE.md P1-13 to P1-17
-- Register   : docs/v2/DATABASE-CHANGES.md (MIG-013)
-- Depends on : MIG-007, MIG-008, MIG-001 to MIG-005, MIG-012
--
-- Model
--   legacy_identities            one row per distinct V1 name string; claimed
--                                by at most one account (user_id set once).
--   invitation_legacy_identities admin-approved mapping: invitation -> one or
--                                more legacy identities (name variations).
--
-- Claim rules (private.apply_legacy_claims)
--   * Only identities an administrator mapped to an invitation that was
--     consumed by this account AND bound to this account's email.
--   * The account's email must be verified (email_confirmed_at not null).
--   * An identity already claimed by another account is never reassigned;
--     it is reported as a conflict.
--   * Runs in one transaction; safe to retry (only NULL user_id rows change).
--   * Records keep their legacy identifiers. Where a claim would violate a
--     per-user uniqueness rule (e.g. two name variations RSVP'd to the same
--     show), the extra legacy rows stay unclaimed and are reported.
--   * Unclaimed records remain with user_id NULL. RLS (MIG-006) hides them
--     from ordinary users where they are private.
--
-- Data transformation: private.seed_legacy_identities() registers every
-- distinct legacy name. On a fresh project it inserts nothing; re-run it after
-- importing V1 data. It never modifies application rows.
-- Destructive: No.
-- Rollback   : drop the two public wrapper functions, the private functions,
--              then the two tables. Claimed user_id values on application
--              rows can be reset with UPDATE ... SET user_id = NULL WHERE
--              legacy identifier is present (see DATABASE-CHANGES.md).
-- =============================================================================

create table public.legacy_identities (
  id uuid primary key default gen_random_uuid(),
  legacy_name text not null unique,
  user_id uuid references auth.users (id) on delete restrict,
  claimed_at timestamptz,
  claimed_via_invitation_id uuid references public.invitations (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint legacy_identities_claim_consistency check ((user_id is null) = (claimed_at is null))
);

create index idx_legacy_identities_user_id on public.legacy_identities (user_id);

create table public.invitation_legacy_identities (
  invitation_id uuid not null references public.invitations (id) on delete cascade,
  legacy_identity_id uuid not null references public.legacy_identities (id) on delete restrict,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz not null default now(),
  primary key (invitation_id, legacy_identity_id)
);

create index idx_invitation_legacy_identities_identity
  on public.invitation_legacy_identities (legacy_identity_id);

alter table public.legacy_identities enable row level security;
alter table public.invitation_legacy_identities enable row level security;
-- Supabase default privileges give API roles TRUNCATE/REFERENCES/TRIGGER on
-- new tables (RLS does not restrict TRUNCATE). Remove them immediately;
-- MIG-006 then grants the final least-privilege set.
revoke all on table public.legacy_identities, public.invitation_legacy_identities
  from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Register legacy names (idempotent)
-- -----------------------------------------------------------------------------
create or replace function private.seed_legacy_identities()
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

-- -----------------------------------------------------------------------------
-- Apply approved claims for one account (transactional, idempotent)
-- -----------------------------------------------------------------------------
create or replace function private.apply_legacy_claims(p_user uuid)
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

revoke all on function private.seed_legacy_identities() from public, anon, authenticated, service_role;
revoke all on function private.apply_legacy_claims(uuid) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- RPC entry points
-- -----------------------------------------------------------------------------
-- Signed-in member: apply claims approved for their own account.
create or replace function public.claim_my_legacy_identities()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.apply_legacy_claims(auth.uid());
$$;

revoke all on function public.claim_my_legacy_identities() from public, anon;
grant execute on function public.claim_my_legacy_identities() to authenticated;

-- Trusted server only (admin API after private.is_admin() check, or SQL editor):
-- re-apply claims after an administrator adds a mapping for an existing account.
create or replace function public.admin_apply_legacy_claims(p_user uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.apply_legacy_claims(p_user);
$$;

revoke all on function public.admin_apply_legacy_claims(uuid) from public, anon, authenticated;
grant execute on function public.admin_apply_legacy_claims(uuid) to service_role;

create or replace function public.admin_seed_legacy_identities()
returns integer
language sql
security definer
set search_path = ''
as $$
  select private.seed_legacy_identities();
$$;

revoke all on function public.admin_seed_legacy_identities() from public, anon, authenticated;
grant execute on function public.admin_seed_legacy_identities() to service_role;

-- Initial registration (no-op on an empty project).
select private.seed_legacy_identities();
