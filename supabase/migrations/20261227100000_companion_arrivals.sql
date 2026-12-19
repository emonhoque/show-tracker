-- Show Tracker V2 · Live Mode arrival status: "I'm Here" (MIG-087, FT-0320, V2.1.3)
--
-- STATUS: LOCAL. NOT PUSHED, NOT APPLIED to any hosted database. Pinned (tests/infrastructure/incremental-migrations.test.mjs) in the
-- commit that is applied to hosted development, never before. Roll forward only.
--
-- What it adds: public.companion_arrivals, one row for each member who pressed "I'm Here" on one show. A festival day is its own show
-- (MAINT-10), so a festival check-in is independent for every day by construction. A row exists exactly while the member is checked in:
-- undoing the check-in deletes it.
--
-- What it is NOT: attendance. The table is read by the Event Companion only. It is never joined by RSVPs, statistics, achievements, the
-- Recap, ticket status or the "past show" rule (DEC-117), and nothing there reads it. A member who is Going and never checks in keeps
-- every existing treatment. No coordinates, no device data, no accuracy: only who and when.
--
-- Privacy and permissions: members read it like RSVPs (the companion shows a green mark on the profile picture of an arrived member in
-- Who's Going). A member writes only their own row. The insert policy also refuses a check-in far from the show (from 24 hours before its
-- start to 72 hours after it; the companion window never reaches beyond those), so a stale tab cannot leave a mark on a past show.
-- The mark expires on its own: the application reads a row only while the show's companion window is open (lib/companion/read.server.ts),
-- and the rows stay harmless afterwards. Rows cascade with the member and with the show, so member removal and account consolidation
-- need no change (an arrival is a momentary signal, not a record to merge).

begin;

create table public.companion_arrivals (
  user_id    uuid not null references auth.users (id) on delete cascade,
  show_id    uuid not null references public.shows (id) on delete cascade,
  arrived_at timestamp with time zone not null default now(),
  constraint companion_arrivals_pkey primary key (user_id, show_id)
);
create index companion_arrivals_show on public.companion_arrivals (show_id);
comment on table public.companion_arrivals is
  'Members who pressed "I''m Here" on a show (Live Mode, FT-0320, MIG-087). A row exists only while the member is checked in; a festival day is its own show. Never attendance: no RSVP, statistic, badge, Recap, ticket or history reads it (DEC-117). No location is stored.';

alter table public.companion_arrivals enable row level security;
revoke all on table public.companion_arrivals from public, anon, authenticated, service_role;
grant select, delete on table public.companion_arrivals to authenticated;
grant insert (user_id, show_id) on table public.companion_arrivals to authenticated;

create policy companion_arrivals_select_members on public.companion_arrivals
  for select to authenticated using ((select private.is_member()));
create policy companion_arrivals_insert_own on public.companion_arrivals
  for insert to authenticated
  with check (
    user_id = (select auth.uid()) and (select private.is_member())
    and exists (
      select 1 from public.shows s
       where s.id = show_id
         and now() between s.date_time - interval '24 hours' and s.date_time + interval '72 hours'
    )
  );
create policy companion_arrivals_delete_own on public.companion_arrivals
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

-- Show recycling (FT-0304): the arrivals of a recycled show are invisible and unchangeable, and no check-in can name one, like every
-- other show record. They are not part of private.show_dependency_counts: an arrival is momentary, not something to count before a
-- show is recycled.
create policy companion_arrivals_hide_recycled_show on public.companion_arrivals as restrictive for all to authenticated
  using (not private.show_is_recycled(companion_arrivals.show_id)) with check (true);
create trigger companion_arrivals_refuse_recycled_show before insert or update of show_id on public.companion_arrivals
  for each row execute function private.refuse_recycled_show_reference();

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
