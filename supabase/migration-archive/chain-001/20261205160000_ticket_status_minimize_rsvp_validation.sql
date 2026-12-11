-- Phase 4A final migration review corrections (DEC-127, MIG-024). Roll-forward on top of MIG-021 to MIG-023.
--
-- MIG-022 and MIG-023 are already applied to hosted V2 in their original form and are never edited. This file carries
-- the two owner-approved corrections as one atomic roll-forward step, for a database that already holds the original
-- MIG-022 and MIG-023 (hosted V2) and, unchanged, for a database built from the whole chain.
--
-- 1. Minimize community-visible data. public.show_ticket_status is readable by every member through a table-wide
--    SELECT, so its updated_at column would show every member when anyone changed their ticket status. Nothing in the
--    application reads it, so the column is dropped (its INSERT and UPDATE column grants go with it) and
--    public.save_my_ticket no longer sets it. The shared relation is then exactly (show_id, user_id, status).
--    Existing status rows keep their values. show_ticket_private keeps created_at and updated_at: that relation is
--    owner-only for reads. No policy, constraint, index or other grant changes; ownership and RLS are untouched.
--
-- 2. Enforce the past-show rule inside public.set_my_rsvp, which members can execute directly, consistent with
--    POST /api/rsvp. After the status check and before the first write, the show is read with the caller's own
--    privileges:
--      * a show that does not exist, or that the caller cannot read (a non-member), is refused: 'Show not found', P0002;
--      * a show whose stored start instant (shows.date_time, timestamptz) is strictly before now() is past: only
--        'going' (historical attendance) is accepted; 'maybe' and 'not_going' are refused: 'Cannot RSVP to past
--        shows', 55000. A show starting exactly now() is still upcoming, as in lib/attendance.ts hasShowStarted.
--    Both operands are absolute instants, so the result does not depend on the session or server time zone. Every
--    check precedes the first write, and a raised exception rolls the call back, so a refused call changes neither
--    the RSVP nor the ticket status; past attendance never reaches the ticket reset.
--
-- Scope of the guarantee: public.rsvps keeps its baseline column grants, so a member can still write their own rsvps
-- row directly (Data API or SQL) without this function. Atomic ticket resetting and past-show validation are
-- guaranteed through public.set_my_rsvp, not through every possible direct table write. No trigger and no SECURITY
-- DEFINER bypass is added.
--
-- Data: no table is recreated or rewritten. Existing private ticket records, shared status values, RSVPs, expenses and
-- attendance are not touched; the only data removed is the shared updated_at value of each status row.
--
-- Atomicity: one explicit transaction. The function replacements come first (their bodies are late-bound, but the
-- order keeps every intermediate state consistent), then the column drop. If any statement fails, nothing is applied.
-- CREATE OR REPLACE keeps each function's owner and privileges; both are re-asserted below regardless.
--
-- Recovery (forward migration): there is no data to restore (the dropped column held only change times). To return to
-- the earlier behavior, ship a new roll-forward migration that re-adds the column and the earlier function bodies.

begin;

-- Replaces the caller's ticket record for one show in a single transaction: the shared status (NULL clears it),
-- the personal provider override and the non-provider access method. If the question was never resolved it is
-- recorded as answered; an existing 'answered' or 'dismissed' state is never changed. SECURITY INVOKER: the
-- caller's own privileges and row-level policies decide every write, and a non-member is refused by them.
create or replace function public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text)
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

  insert into public.show_ticket_private (show_id, user_id, question_state, provider_override, access_method)
  values (p_show_id, v_user, 'answered', p_provider, p_access)
  on conflict (show_id, user_id) do update
    set provider_override = excluded.provider_override,
        access_method = excluded.access_method,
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

-- Writes the caller's RSVP and, for an explicit Not Going only, resets the caller's own shared ticket status, in one
-- call. Validates the status and the show (including the past-show rule) before any write.
create or replace function public.set_my_rsvp(p_show_id uuid, p_status text)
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
  end if;

  return v_row;
end;
$$;

-- Function privileges, re-asserted: members only; no anon, PUBLIC or service_role execution.
revoke all on function public.save_my_ticket(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.save_my_ticket(uuid, text, text, text) to authenticated;
revoke all on function public.set_my_rsvp(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_my_rsvp(uuid, text) to authenticated;

-- The shared relation becomes exactly (show_id, user_id, status). Dropping the column removes its column grants.
alter table public.show_ticket_status drop column updated_at;

commit;
