-- MIG-055 · Historical reconciliation marker and double-count archive (Bundle 2, WP-05 revised, B-90, DEC-358, DEC-359)
-- NOT APPLIED TO ANY HOSTED PROJECT. Candidate for owner review; registering and pinning it is a separate authorization.
--
-- The owner's revised strategy (DEC-358): V1 awards are NOT imported. When an approved historical identity is claimed, the
-- existing evaluator recomputes every achievement from the member's complete history with the current rules and the
-- existing retrospective dating (lib/badges.ts, lib/achievements/corrections.ts). Almost nothing new is needed in the
-- database. This migration adds only what that approach cannot do without one:
--
--   private.legacy_reconciliations      one row per (member, claimed identity) once the member's achievements have been
--                                       brought up to date with that identity. It is the durable answer to "has this claim
--                                       been reconciled?", so a refresh, a duplicate callback or a second sign-in does no
--                                       second pass, and a claim an administrator applied while the member was away is
--                                       still found and reconciled. It never hides anything: achievements are visible and
--                                       earnable whether a row exists or not.
--   public.pending_legacy_reconciliation(uuid)
--   public.mark_legacy_reconciled(uuid, uuid[])
--                                       read and write that table; service role only.
--   private.badge_archive               the B-90 requirement 6 archive (DEC-267, DEC-268): an award that was earned ONLY
--                                       because an account and its own identity were counted as two people is moved here,
--                                       with a checksummed copy of the row, when a verified link shows it. Append-only.
--   public.archive_double_counted_badges(uuid, text, uuid[], jsonb)
--                                       the ONE place that removes an active award, as narrow as the owner required: only
--                                       the five counting-dependent keys (private.counting_dependent_badge; Flying Solo
--                                       is not one, counting twice can only make it harder), only identities whose link is
--                                       verified (a completed claim, or an approved unrevoked mapping on an invitation an
--                                       account used), under the same input epoch and writer lock as every award writer,
--                                       and the application proves the double count before it calls (the award qualifies
--                                       when the identity is counted separately and does not when it is counted once).
--                                       Never a general deletion capability: any other key is refused.
--
-- Not added, on purpose: no V1 award archive, no version table, no completion marker keyed by a reconciliation version, no
-- per-award disposition, no precomputed plans, no second rules engine (the superseded design is DEC-354's revision 2).
-- The notification rule needs no schema: public.claim_badge_notifications already excludes awards whose metadata origin is
-- 'backfill', and the evaluator now records an award as 'backfill' exactly when the member would not hold it from records
-- made in V2 alone. Neither new table is registered in the audit log: private.audit_rules() is one table every audit
-- migration re-issues whole, and the archive row is itself the provenance (what was removed, why, which identities, when).
--
-- Data written by this migration: none. Apply before deploying the Bundle 2 application; the application deployed before it
-- keeps working (the reconciliation step finds no function and does nothing; ordinary evaluation is unchanged).
-- Recovery (forward): drop the three functions and the two tables; nothing else changes. Archived awards would then have to
-- be restored from their snapshots by hand, so keep the archive until that is decided.

begin;

-- 1. Which awards the archive may ever take --------------------------------------------------------------------------
create function private.counting_dependent_badge(p_key text)
returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select p_key in ('dynamic_duo', 'inseparable', 'the_crew', 'squad_goals', 'social_butterfly');
$$;
revoke all on function private.counting_dependent_badge(text) from public, anon, authenticated, service_role;

-- 2. The reconciliation marker ---------------------------------------------------------------------------------------
create table private.legacy_reconciliations (
  user_id uuid not null references auth.users (id) on delete cascade,
  legacy_identity_id uuid not null references public.legacy_identities (id) on delete cascade,
  reconciled_at timestamptz not null default now(),
  primary key (user_id, legacy_identity_id)
);
alter table private.legacy_reconciliations enable row level security;
revoke all on table private.legacy_reconciliations from public, anon, authenticated, service_role;
comment on table private.legacy_reconciliations is
  'MIG-055: a member''s achievements have been brought up to date with this claimed identity. Written only by public.mark_legacy_reconciled.';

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
revoke all on function public.pending_legacy_reconciliation(uuid) from public, anon, authenticated, service_role;
grant execute on function public.pending_legacy_reconciliation(uuid) to service_role;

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
revoke all on function public.mark_legacy_reconciled(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.mark_legacy_reconciled(uuid, uuid[]) to service_role;

-- 3. The double-count archive (B-90 requirement 6) --------------------------------------------------------------------
create table private.badge_archive (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  badge_key text not null,
  scope_year integer,
  snapshot jsonb not null,
  snapshot_sha256 text not null check (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  reason text not null check (reason = 'double_count'),
  identity_ids uuid[] not null check (cardinality(identity_ids) > 0),
  archived_at timestamptz not null default now(),
  constraint badge_archive_counting_key check (private.counting_dependent_badge(badge_key))
);
alter table private.badge_archive enable row level security;
revoke all on table private.badge_archive from public, anon, authenticated, service_role;
comment on table private.badge_archive is
  'MIG-055: awards earned only through a double count, removed from the active collection by public.archive_double_counted_badges (B-90 requirement 6). Append-only: never updated or deleted, except that deleting the account clears user_id.';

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
revoke all on function private.protect_badge_archive() from public, anon, authenticated, service_role;
create trigger badge_archive_protect before update or delete on private.badge_archive
  for each row execute function private.protect_badge_archive();
create trigger badge_archive_no_truncate before truncate on private.badge_archive
  for each statement execute function private.protect_badge_archive();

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
revoke all on function public.archive_double_counted_badges(uuid, text, uuid[], jsonb) from public, anon, authenticated, service_role;
grant execute on function public.archive_double_counted_badges(uuid, text, uuid[], jsonb) to service_role;

commit;
