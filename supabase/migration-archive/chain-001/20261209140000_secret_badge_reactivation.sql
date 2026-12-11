-- MAINT-19 acceptance correction (MIG-049, DEC-300): explicit, administrator-only reactivation of a revoked secret badge.
--
-- MIG-048 made revocation one-way. This migration adds the one deliberate way back, and changes nothing else:
--
--   private.secret_badge_revocation()   replaced (same trigger, same name). A revoked definition stays revoked and archived
--                                       for every ordinary write, exactly as before, and Restore, direct edits and any
--                                       other writer are still refused (secret_badge_revoked). The revocation columns
--                                       may be cleared only inside public.reactivate_secret_badge, which marks its own
--                                       transaction with a transaction-local setting naming the one definition (the
--                                       pattern audit.event already uses) and clears the mark before it returns.
--   public.reactivate_secret_badge      SECURITY DEFINER, service_role only (the badge administration route, after
--                                       requireAdmin, names the administrator in x-audit-actor; the function confirms
--                                       that the named actor is an administrator). Under the badge input epoch lock and a
--                                       lock on the definition it clears revoked_at, revoked_reason and archived_at, and
--                                       records the administrator's reason in the same audit change. A request for a
--                                       badge that is not revoked changes nothing (so a repeated request is harmless).
--
-- What reactivation does NOT do: it restores no award row (revocation deleted them; awards are derived data). The badge
-- simply becomes an ordinary active badge again: the existing evaluation (a member's next evaluation, the backfill) reads
-- attendance and merchandise history and awards it to the members who qualify under its unlock rules, and the existing
-- award writer keeps one award per member, yearly edition and key. The triggers that refuse awards of a revoked key
-- (MIG-048) apply while revoked_at is set and stop applying once it is cleared. The definition, its key reservation, its
-- artist lock (first_awarded_at) and its artist stay the same, so no second definition for the artist can exist (the
-- existing unique constraints on spotify_id and key still hold). The revocation stays in the audit log: the revoking
-- event is never touched, and the reactivation is its own event with the administrator, the reason and the cleared
-- revocation (including the original reason as the "from" value).
--
-- Compatible with existing hosted data: it reads only columns MIG-048 added and changes no row. A definition revoked under
-- MIG-048 (by any administrator, at any time before this migration) can be reactivated the moment this is applied; no
-- remediation of existing rows is needed.
--
-- Data written by this migration: none.
-- Apply before deploying the application that offers Reactivate (its route calls the function). The application deployed
-- before it keeps working against it (it never calls the function).
-- Recovery (forward), only while no revoked definition has been reactivated since: drop function
-- public.reactivate_secret_badge(uuid, text); restore the MIG-048 body of private.secret_badge_revocation(). A
-- reactivated badge is an ordinary active badge; re-revoking it is a normal revocation.

begin;

create or replace function private.secret_badge_revocation() returns trigger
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
comment on function public.reactivate_secret_badge(uuid, text) is
  'MAINT-19 correction (MIG-049): an administrator reactivates a revoked secret badge as an ordinary active badge; no award is restored, evaluation awards it again, atomically and audited.';
revoke all on function public.reactivate_secret_badge(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.reactivate_secret_badge(uuid, text) to service_role;

commit;
