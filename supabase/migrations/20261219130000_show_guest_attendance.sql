-- Show Tracker V2 · optional guest attendance (FT-0315)
--
-- Before: a member who is Going to a show has one RSVP row and nothing says that they are bringing someone.
-- After: one new table, public.rsvp_guests, holds a COUNT of guests for a member who is Going: no guest account, name, avatar or
-- identity, and no RSVP row. The count is shown as "+2" beside the member's name and as a separate total next to the Going count.
--
-- Guests are not attendance. The table is separate from public.rsvps on purpose: every reader of attendance (statistics, Recap,
-- achievements and badges, leaderboards, the attendance summary view, the Discord bot service and the calendar exports) reads
-- public.rsvps and never this table, so a guest can never be counted as a member who attended.
--
-- Rules, enforced here and not only in the application:
--   * 1 to 5 guests; no row means no guests. A row needs the member's own RSVP row (foreign key, ON DELETE CASCADE).
--   * Only a Going member holds a row. A BEFORE UPDATE trigger on public.rsvps removes the row when the status changes away from
--     Going or the row moves to another show or member (account consolidation decides and restores its counts itself, 20261219140000), whoever writes it: set_my_rsvp, the member's own
--     delete (cascade), member removal, consolidation or a manual correction. No stale count survives.
--   * The count can change from the moment the member is Going until 24 hours after the show starts; it stays readable after that.
--
-- Writes go only through public.set_my_guests (the SEC-018 pattern of set_my_rsvp, MIG-062): members hold no INSERT, UPDATE or
-- DELETE privilege on the table. Why SECURITY DEFINER: the function must write rows its caller may not write directly. It takes the
-- member from auth.uid() and never from an argument, requires private.is_member(), writes only that member's row, has a fixed
-- empty search_path and is executable by authenticated only. The trigger function is SECURITY DEFINER for the same reason (it
-- runs inside writes by roles that hold no privilege on the table) and is executable by nobody.
--
-- Privileges (DATABASE §2, DEC-081): everything is revoked from PUBLIC and the API roles before its minimal grant; RLS is on, with
-- one policy gated on private.is_member(). anon and service_role hold nothing: the bot service never sees guest counts.
--
-- Compatibility: new objects only. The application in production reads none of them; no existing function or view changes.

-- One transaction: a failure leaves nothing applied.
begin;

create table public.rsvp_guests (
  show_id    uuid not null,
  user_id    uuid not null,
  guests     smallint not null,
  updated_at timestamp with time zone not null default now(),
  constraint rsvp_guests_pkey primary key (show_id, user_id),
  constraint rsvp_guests_count check (guests between 1 and 5),
  constraint rsvp_guests_rsvp_fkey foreign key (show_id, user_id)
    references public.rsvps (show_id, user_id) on delete cascade
);
comment on table public.rsvp_guests is
  'How many guests a Going member is bringing (FT-0315): a count only, no guest identity. Absent row = none. Never attendance: statistics, Recap, badges and the Discord bot read public.rsvps and never this table. Written only by set_my_guests; cleared by a trigger whenever the member stops being Going.';
comment on column public.rsvp_guests.guests is 'Guests besides the member, 1 to 5. Zero is stored as no row.';

alter table public.rsvp_guests enable row level security;
revoke all on table public.rsvp_guests from public, anon, authenticated, service_role;
grant select on table public.rsvp_guests to authenticated;

create policy rsvp_guests_select_members on public.rsvp_guests
  for select to authenticated using ((select private.is_member()));

-- No stale count: removes the row when the RSVP stops being Going or no longer belongs to the same show and member.
create function private.clear_rsvp_guests()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.rsvp_guests g where g.show_id = old.show_id and g.user_id = old.user_id;
  return new;
end;
$$;

create trigger rsvps_clear_guests before update of status, show_id, user_id on public.rsvps
  for each row
  when (new.status is distinct from 'going' or new.show_id is distinct from old.show_id or new.user_id is distinct from old.user_id)
  execute function private.clear_rsvp_guests();

-- Sets (1 to 5) or clears (0) the caller's guest count for one show. Returns the stored count.
-- Errors (SQLSTATE): 28000 not signed in, P0002 show not found or the caller is not a member, 22023 count outside 0 to 5,
-- 55000 the member is not Going or the show started more than 24 hours ago.
create function public.set_my_guests(p_show_id uuid, p_guests integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_start timestamptz;
  v_status text;
begin
  if v_user is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  -- Row-level security does not apply in here: a caller who is not a member gets the answer for a show that does not exist.
  if not (select private.is_member()) then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if p_guests is null or p_guests < 0 or p_guests > 5 then
    raise exception 'Choose between 0 and 5 guests' using errcode = '22023';
  end if;
  select s.date_time into v_start from public.shows s where s.id = p_show_id;
  if not found then
    raise exception 'Show not found' using errcode = 'P0002';
  end if;
  if v_start < now() - interval '24 hours' then
    raise exception 'Guest counts can no longer be changed for this show' using errcode = '55000';
  end if;
  -- Locks the RSVP row, so a concurrent change of status waits for this write (and its trigger clears the row afterwards).
  select r.status into v_status from public.rsvps r where r.show_id = p_show_id and r.user_id = v_user for update;
  if p_guests = 0 then
    delete from public.rsvp_guests g where g.show_id = p_show_id and g.user_id = v_user;
    return 0;
  end if;
  if v_status is distinct from 'going' then
    raise exception 'Say that you are going before adding guests' using errcode = '55000';
  end if;
  insert into public.rsvp_guests as g (show_id, user_id, guests, updated_at)
  values (p_show_id, v_user, p_guests, now())
  on conflict (show_id, user_id) do update set guests = excluded.guests, updated_at = excluded.updated_at;
  return p_guests;
end;
$$;

revoke all on function private.clear_rsvp_guests() from public, anon, authenticated, service_role;
revoke all on function public.set_my_guests(p_show_id uuid, p_guests integer) from public, anon, authenticated, service_role;
grant execute on function public.set_my_guests(p_show_id uuid, p_guests integer) to authenticated;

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
