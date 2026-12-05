-- Phase 4A owner correction (DEC-129, MIG-025): explicitly selecting Not Going also reopens the one-time ticket question.
--
-- Supersedes the part of DEC-126 that kept the resolved question across Not Going. After hosted acceptance the owner
-- found it unintuitive: Going, answer, Not Going, Going produced no question and an unset status. Now an explicit Not
-- Going resets BOTH the shared ticket status and the question, so the next Going asks again.
--
-- Model. Until now a row in public.show_ticket_private meant "the question is resolved". The row also carries the
-- member's private provider override and access method, which must survive Not Going, so the row can no longer be
-- deleted to reopen the question. Instead the question has its own explicit state:
--   answered, dismissed  resolved (unchanged meanings; every existing row keeps its value).
--   reopened             new: private details kept, question unresolved. Set only by an explicit Not Going.
-- "No row" still means never asked (unresolved). The application treats a question as resolved only for 'answered' or
-- 'dismissed'.
--
-- Changes, all in one explicit transaction:
--   1. show_ticket_private_question_check also allows 'reopened'. No existing row can violate it.
--   2. UPDATE (question_state) is granted to authenticated, next to the existing UPDATE (provider_override,
--      access_method, updated_at). The invoker functions below must write it, and so must the application when a
--      reopened question is dismissed. RLS is unchanged: every update is still limited to the caller's own row, and
--      the check constraint limits the value. Consequence, stated plainly: a member can now set their own question
--      state directly (including back to 'reopened' or 'dismissed'); that affects nobody else and exposes nothing. A
--      member still cannot delete a private row, create or read anyone else's, or change show_id or user_id.
--   3. public.save_my_ticket: when the conflicting private row is 'reopened', the save marks it 'answered' (a manual
--      edit or an answer resolves the question again). 'answered' and 'dismissed' are never changed. The provider
--      override and access method are written exactly as before (the caller passes them; the application passes the
--      stored ones when answering, so they are retained).
--   4. public.set_my_rsvp: for not_going only, the same statement sequence that already deletes the caller's shared
--      status now also moves the caller's private row to 'reopened' (when one exists and is not already reopened).
--      The RSVP write, the status delete and the question reset are one function call, so they commit or fail
--      together. The past-show validation from MIG-024 (P0002 and 55000 before any write) is unchanged.
-- What no statement here touches: private provider overrides and access methods, created_at, expenses
-- (public.show_costs), RSVPs other than the caller's, any other member's rows, shows, policies, indexes. A Not Going
-- when no private row exists changes nothing in that table (the question was never resolved). Clearing an RSVP,
-- Going to Maybe and removing past attendance do not take the not_going branch and change neither status nor
-- question state.
--
-- Both functions stay SECURITY INVOKER with an empty search_path; execute stays with authenticated only.
-- Existing data: no row is rewritten by the migration itself; every private row keeps its state (answered or
-- dismissed) until its owner next selects Not Going.
--
-- Application dependency: none for correctness, in either order. The new application against the previous database
-- simply never sees a reopened question (Not Going does not reopen it) and only issues the dismissal update for a
-- reopened row, which cannot exist there. The previous application against this database reads a 'reopened' row as
-- resolved, its old behavior. Apply this file before deploying so the corrected behavior takes effect.
--
-- Recovery (forward migration): update public.show_ticket_private set question_state = 'dismissed' where question_state
-- = 'reopened'; then re-create both functions from MIG-024, revoke update (question_state) from authenticated, and
-- restore the two-value check. Nothing else needs undoing.

begin;

alter table public.show_ticket_private drop constraint show_ticket_private_question_check;
alter table public.show_ticket_private add constraint show_ticket_private_question_check
  check (question_state in ('answered', 'dismissed', 'reopened'));

grant update (question_state) on public.show_ticket_private to authenticated;

-- Replaces the caller's ticket record for one show in a single transaction: the shared status (NULL clears it),
-- the personal provider override and the non-provider access method. A first save records the question as answered;
-- a save over a 'reopened' question resolves it as answered; an existing 'answered' or 'dismissed' state is never
-- changed. SECURITY INVOKER: the caller's own privileges and row-level policies decide every write, and a non-member
-- is refused by them.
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

-- Writes the caller's RSVP and, for an explicit Not Going only, resets the caller's own shared ticket status and
-- reopens the one-time ticket question, in one call. Validates the status and the show (including the past-show rule)
-- before any write.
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
    -- Reopen the question; the private provider override and access method stay exactly as they are.
    update public.show_ticket_private
      set question_state = 'reopened', updated_at = now()
      where show_id = p_show_id and user_id = v_user and question_state <> 'reopened';
  end if;

  return v_row;
end;
$$;

-- Function privileges, re-asserted: members only; no anon, PUBLIC or service_role execution.
revoke all on function public.save_my_ticket(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.save_my_ticket(uuid, text, text, text) to authenticated;
revoke all on function public.set_my_rsvp(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_my_rsvp(uuid, text) to authenticated;

commit;
