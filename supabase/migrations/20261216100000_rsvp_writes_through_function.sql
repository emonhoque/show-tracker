-- Show Tracker V2 · MIG-062 · RSVPs are written only through set_my_rsvp (DR-175, SEC-018)
--
-- Before: a member could insert or update their own RSVP directly through the Data API, which skips the rules that
-- public.set_my_rsvp applies (no past-show check, no reset of the shared ticket status and no reopening of the ticket
-- question on Not Going).
-- After:
-- 1. public.set_my_rsvp is SECURITY DEFINER and checks membership itself. Its checks, writes and responses are unchanged.
-- 2. The authenticated role can no longer insert or update public.rsvps, and the two policies for those writes are gone.
--    Reading and removing one's own RSVP are unchanged, as is every server-side and owner-run write path.
--
-- Why SECURITY DEFINER (DATABASE §2): the function must write rows that its caller may not write directly. It takes the
-- member from auth.uid() and never from an argument, requires private.is_member() (the test the replaced policies
-- used), writes only that member's rows, has a fixed empty search_path and is executable by authenticated only.
--
-- Compatibility: the application already in production writes an RSVP only through this function and removes one with a
-- direct delete. Neither changes.

-- One transaction: a failure leaves nothing applied.
begin;

create or replace function public.set_my_rsvp(p_show_id uuid, p_status text)
returns public.rsvps
language plpgsql
volatile
security definer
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

  -- Row-level security does not apply in here. A caller who is not a member gets the same answer as for a show that
  -- does not exist, which is what reading the show under their own policy gave.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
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

revoke all on function public.set_my_rsvp(p_show_id uuid, p_status text) from public, anon, authenticated, service_role;
grant execute on function public.set_my_rsvp(p_show_id uuid, p_status text) to authenticated;

-- A table-level revoke also removes the column-level grants.
revoke insert, update on table public.rsvps from authenticated;
drop policy rsvps_insert_own on public.rsvps;
drop policy rsvps_update_own on public.rsvps;

commit;
