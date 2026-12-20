-- Show Tracker V2 · V2.1.4 · FT-0058 · A member deletes a show they just added (MIG-088)
--
-- STATUS: LOCAL. NOT PUSHED, NOT APPLIED to any hosted database. Pinned (tests/infrastructure/incremental-migrations.test.mjs) in the
-- commit that is applied to hosted development, never before. Roll forward only.
--
-- Rule (DEC-571, DEC-630, DEC-692): the member who added a show may delete it within 60 minutes of adding it, unless any other member
-- has an RSVP, ticket, expense or attendance record on it. Otherwise only an administrator deletes a show, as before. "Delete" is
-- always a move to the recycling bin (FT-0304): nothing here deletes a row from public.shows, nothing is permanent, and an administrator
-- can restore the show from the bin.
--
-- What the database did not have: a record of who added a show. public.shows has no creator column, and adding one would expose it to every
-- member (the show reads select *, and members hold a table-level select grant). The creator is therefore kept in private.show_creators:
-- one row per show, written by a trigger from the caller's own identity (auth.uid()) when the show is inserted, never from anything the
-- client sends, and readable by no API role. A show with no row (every show that exists today, an imported show, a show added by trusted
-- server code with no member behind it) has no creator and can be deleted only by an administrator. A member who is removed leaves
-- created_by null: the show then has no creator either.
--
-- What counts as another member's record (the only thing that blocks): any row keyed to this show whose member is not the creator, in
-- RSVPs (any answer, including a legacy name-only answer), guest counts, expenses (including legacy name-only rows), ticket status and
-- ticket details, attendance selections, per-artist attendance entries and post-show reviews, Live Mode arrivals, checklist items and
-- planned-set picks, merchandise linked to the show, presales added by anyone else (or by Discord), and a timetable last edited by
-- anyone else. (Discord RSVPs are retired, MIG-054: nothing writes them, and no function may read that table.) The creator's own records never block. The caller learns only that "other members have added their own
-- information", never which kind or whose: expenses are private, so the kind would leak.
--
-- Atomicity: the show row is locked (FOR UPDATE, which also makes a concurrent RSVP, expense or ticket write wait on its foreign key)
-- before eligibility is judged, and eligibility is judged and the show recycled in that one transaction. A write that commits first is
-- seen and blocks the deletion; a write that arrives after is refused as "Show not found" (private.refuse_recycled_show_reference).
-- Time basis: the server's now() against the time the show row was recorded here (registered_at, set by the database at insert, never by
-- the client). Exactly 60 minutes is still within the window.
--
-- Why SECURITY DEFINER: the functions read private.show_creators and the other members' rows that row-level security hides from the
-- caller, and call private.recycle_show_rows. Each takes the actor from auth.uid() (never a parameter), has a fixed empty search_path,
-- and is executable by authenticated only. The private helpers have no grant.

begin;

-- ====================================================================================================================
-- 1. Who added a show
-- ====================================================================================================================
create table private.show_creators (
  show_id       uuid primary key references public.shows (id) on delete cascade,
  created_by    uuid references auth.users (id) on delete set null,
  registered_at timestamp with time zone not null default now()
);
comment on table private.show_creators is
  'Who added each show, from the caller''s own identity at insert (FT-0058, MIG-088). Read only by the creator-deletion functions; no API role has any access. A show without a row, or with created_by null, has no creator.';
alter table private.show_creators enable row level security;
revoke all on table private.show_creators from public, anon, authenticated, service_role;

create function private.record_show_creator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  -- Trusted server code (imports, service role) has no member behind it and records no creator.
  if v_actor is not null then
    insert into private.show_creators (show_id, created_by) values (new.id, v_actor) on conflict (show_id) do nothing;
  end if;
  return null;
end;
$$;
create trigger shows_record_creator after insert on public.shows
  for each row execute function private.record_show_creator();

-- ====================================================================================================================
-- 2. The rule
-- ====================================================================================================================
create function private.show_self_delete_window()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '60 minutes' $$;

-- Whether any member other than p_actor has a record on the show. Reads every table that holds a show_id and a member (the recycling
-- bin's dependency list, private.show_dependency_counts, plus the member-keyed tables it deliberately leaves out: arrivals, planned
-- sets, checklist items, who last edited the timetable).
create function private.show_has_other_member_records(p_show uuid, p_actor uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (select 1 from public.rsvps r where r.show_id = p_show and r.user_id is distinct from p_actor)
      or exists (select 1 from public.rsvp_guests g where g.show_id = p_show and g.user_id is distinct from p_actor)
      or exists (select 1 from public.show_costs c where c.show_id = p_show and c.user_id is distinct from p_actor)
      or exists (select 1 from public.show_ticket_status t where t.show_id = p_show and t.user_id is distinct from p_actor)
      or exists (select 1 from public.show_ticket_private t where t.show_id = p_show and t.user_id is distinct from p_actor)
      or exists (select 1 from public.show_attendance_selections a where a.show_id = p_show and a.user_id is distinct from p_actor)
      or exists (select 1 from public.show_attendance_entries a where a.show_id = p_show and a.user_id is distinct from p_actor)
      or exists (select 1 from public.attendance_reviews v where v.show_id = p_show and v.user_id is distinct from p_actor)
      or exists (select 1 from public.companion_arrivals a where a.show_id = p_show and a.user_id is distinct from p_actor)
      or exists (select 1 from public.companion_checklist_items k where k.show_id = p_show and k.user_id is distinct from p_actor)
      or exists (select 1 from public.companion_set_picks pk join public.show_schedule_items i on i.id = pk.item_id
                  where i.show_id = p_show and pk.user_id is distinct from p_actor)
      or exists (select 1 from public.merch_items m where m.show_id = p_show and m.user_id is distinct from p_actor)
      or exists (select 1 from public.presales p where p.show_id = p_show and p.created_by is distinct from p_actor)
      or exists (select 1 from public.show_schedule_edits e where e.show_id = p_show and e.edited_by is distinct from p_actor)
$$;

-- The answer for one show and one member: 'ok', 'not_found' (no such show, or it is already in the bin), 'not_creator' (not the creator,
-- or the show has no creator), 'too_old' or 'others_have_data'. The order matters: someone who is not the creator is never told anything
-- about the show's records.
create function private.show_self_delete_state(p_show uuid, p_actor uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_creator uuid;
  v_registered timestamp with time zone;
begin
  if not exists (select 1 from public.shows s where s.id = p_show and s.recycled_at is null) then
    return 'not_found';
  end if;
  select c.created_by, c.registered_at into v_creator, v_registered from private.show_creators c where c.show_id = p_show;
  if p_actor is null or v_creator is null or v_creator is distinct from p_actor then
    return 'not_creator';
  end if;
  if now() > v_registered + (select private.show_self_delete_window()) then
    return 'too_old';
  end if;
  if private.show_has_other_member_records(p_show, p_actor) then
    return 'others_have_data';
  end if;
  return 'ok';
end;
$$;

-- ====================================================================================================================
-- 3. What the member can call
-- ====================================================================================================================
-- Deletes (recycles) the caller's own show when the rule allows it. Returns {status: 'recycled'} or {status: 'refused', reason}; it
-- raises only for a caller who is not a signed-in member. Nothing is changed on a refusal.
create function public.delete_my_show(p_show_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_state text;
  v_result jsonb;
begin
  if v_actor is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Sign in to delete a show.';
  end if;
  if p_show_id is null then
    return jsonb_build_object('status', 'refused', 'reason', 'not_found');
  end if;
  -- Lock the live show first: a concurrent write that references it waits on its foreign key, and what it committed before this point is
  -- visible to the check below (each statement of a volatile function takes a fresh snapshot).
  perform 1 from public.shows s where s.id = p_show_id and s.recycled_at is null for update;
  v_state := private.show_self_delete_state(p_show_id, v_actor);
  if v_state <> 'ok' then
    return jsonb_build_object('status', 'refused', 'reason', v_state);
  end if;
  v_result := private.recycle_show_rows(array[p_show_id], 'Deleted by the member who added it, within an hour of adding it.', v_actor);
  if v_result ->> 'status' <> 'recycled' then
    return jsonb_build_object('status', 'refused', 'reason', 'not_found');
  end if;
  return jsonb_build_object('status', 'recycled');
end;
$$;

-- Which of the given shows the caller may still delete themselves: only shows the caller added, live, inside the window. blocked is true
-- when another member has since added a record (the control then explains instead of deleting). Other shows are not listed at all, so
-- the answer reveals nothing about who added a show to anyone but its creator.
create function public.my_show_self_delete_windows(p_show_ids uuid[])
returns table (show_id uuid, deletable_until timestamp with time zone, blocked boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not (select private.is_member()) or p_show_ids is null or cardinality(p_show_ids) = 0 then
    return;
  end if;
  return query
    select c.show_id,
           c.registered_at + (select private.show_self_delete_window()),
           private.show_has_other_member_records(c.show_id, v_actor)
      from private.show_creators c
      join public.shows s on s.id = c.show_id and s.recycled_at is null
     where c.show_id = any (p_show_ids)
       and c.created_by = v_actor
       and now() <= c.registered_at + (select private.show_self_delete_window());
end;
$$;

-- ====================================================================================================================
-- 4. Privileges (least privilege: nothing is granted to anon or service_role)
-- ====================================================================================================================
revoke all on function private.record_show_creator(), private.show_self_delete_window(),
  private.show_has_other_member_records(uuid, uuid), private.show_self_delete_state(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.delete_my_show(uuid), public.my_show_self_delete_windows(uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.delete_my_show(uuid), public.my_show_self_delete_windows(uuid[]) to authenticated;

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
