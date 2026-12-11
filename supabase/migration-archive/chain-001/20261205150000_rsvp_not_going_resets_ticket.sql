-- Phase 4A owner correction (DEC-126, MIG-023): explicitly selecting Not Going resets the member's ticket status.
--
-- Approved exception to "ticket status survives every RSVP change" (DEC-120): when a member explicitly sets their
-- RSVP for a show to Not Going, their shared ticket status for that show returns to Unspecified. The RSVP write and
-- the reset happen in ONE function call, so they commit or fail together; there is no state in which the RSVP says
-- Not Going while the community still shows a ticket indicator, and no state in which the status was cleared but the
-- RSVP was not saved.
--
-- What the function changes, for the caller's own rows only (ownership is auth.uid(), never a parameter):
--   public.rsvps               insert or update the caller's row for the show (status and updated_at only).
--   public.show_ticket_status  delete the caller's row for the show, and only when the new status is not_going.
-- What it never touches: public.show_ticket_private (private provider override, access method and the resolved
-- question state all stay, so returning to Going neither restores the old status nor reopens an answered or
-- dismissed question), public.show_costs (expenses), and any other member's rows.
--
-- Clearing an RSVP (a plain delete of the row), moving between Going and Maybe, and removing past attendance do not
-- go through the not_going branch and leave ticket status exactly as it is.
--
-- SECURITY INVOKER with an empty search_path, like public.save_my_ticket: the caller's own table privileges and
-- row-level policies decide every write, so a non-member or a signed-out caller is refused by them and no
-- authorization is weakened. No service_role grant: the application calls it with the member's own session.
--
-- Recovery (forward migration): drop function public.set_my_rsvp(uuid, text). The application then falls back to
-- nothing; revert the RSVP route in the same change.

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
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- The table check lets a NULL status through, so the allowed values are enforced here.
  if p_status is null or p_status not in ('going', 'maybe', 'not_going') then
    raise exception 'Invalid RSVP status' using errcode = '22023';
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

revoke all on function public.set_my_rsvp(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_my_rsvp(uuid, text) to authenticated;
