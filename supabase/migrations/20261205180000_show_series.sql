-- Phase 5C (DEC-108, DEC-115, DEC-130, MIG-028): manually managed show series.
--
-- A series is a named grouping of related performances (for example several dates of a tour in one city). It is a
-- container for display and navigation ONLY. Every performance stays an independent show with its own date and
-- time, venue, lineup, artwork, RSVPs, attendance, ticket status and provider, expenses and links. Nothing in this
-- migration reads, copies or changes those records, and no statistic, badge or attendance query references a series.
--
--   public.show_series   name, optional description, optional artwork. No creator column (like shows, DEC-014);
--                        names are not unique: identity is the UUID, never the name.
--   shows.series_id      nullable, at most one series per show. ON DELETE SET NULL: deleting a series, or clearing
--                        the column, detaches shows and never deletes or alters them. Existing shows stay NULL;
--                        nothing is inferred from titles, artists or venues.
--
-- Permissions (owner decision, DEC-130, matching DEC-014): any member reads, creates and edits a series and assigns or
-- detaches shows (the shows policies already let any member update shows; the new column is granted explicitly);
-- only administrators delete a series. The detach performed by ON DELETE SET NULL is a referential action of the
-- table owner and needs no grant.
--
-- Artwork: the same trust rule as profile photos (profiles_avatar_url_trusted), restricted to this application's own
-- Blob store (DEC-076, BLOB-STORAGE.md); any other host, including another Vercel Blob store, is refused. Keep the host
-- identical to lib/blob-store.ts. Free text is length-limited here as well as in the route validation.
--
-- No SECURITY DEFINER function, no trigger, and no service_role grant: the application reads and writes series with
-- the member's own session. The Discord bot's reads of `shows` are unaffected (one added nullable column).
--
-- Rollout: apply this migration to the database first, then deploy the application. The application selects the
-- new column and relation, so it must not run against a database without them; the reverse order is harmless because
-- the change is additive.
--
-- Recovery (forward migration): `alter table public.shows drop column series_id` (revoke its column grants first if
-- desired), then `drop table public.show_series`. This detaches every show and deletes every series; it changes no
-- show, RSVP, ticket, expense or badge record.

begin;

create table public.show_series (
  id uuid not null default gen_random_uuid(),
  name text not null,
  description text,
  artwork_url text,
  created_at timestamptz not null default now(),
  constraint show_series_pkey primary key (id),
  constraint show_series_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint show_series_description_length check (description is null or char_length(description) <= 2000),
  constraint show_series_artwork_trusted check (
    artwork_url is null
    or (
      char_length(artwork_url) <= 2048
      and artwork_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'
    )
  )
);

comment on table public.show_series is
  'A manually managed grouping of related shows. Display and navigation only: every show keeps its own records and counts on its own.';
comment on column public.show_series.artwork_url is
  'Optional artwork in this application''s Blob store (same trust rule as profile photos). Show posters are never replaced by it.';

alter table public.shows add column series_id uuid;

alter table public.shows add constraint shows_series_id_fkey
  foreign key (series_id) references public.show_series (id) on delete set null;

comment on column public.shows.series_id is
  'The one series this show belongs to, assigned manually; NULL means none. Deleting the series sets it to NULL.';

-- Series pages and the past-series completion read the shows of a series in date order.
create index idx_shows_series_id on public.shows using btree (series_id, date_time) where series_id is not null;

alter table public.show_series enable row level security;

revoke all on table public.show_series from public, anon, authenticated, service_role;

-- Members read, create and edit; administrators delete (shows that were in it are detached, not deleted).
grant select, delete on public.show_series to authenticated;
grant insert (name, description, artwork_url) on public.show_series to authenticated;
grant update (name, description, artwork_url) on public.show_series to authenticated;

create policy show_series_select_members on public.show_series
  for select to authenticated
  using ((select private.is_member()));

create policy show_series_insert_members on public.show_series
  for insert to authenticated
  with check ((select private.is_member()));

create policy show_series_update_members on public.show_series
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));

create policy show_series_delete_admins on public.show_series
  for delete to authenticated
  using ((select private.is_admin()));

-- Shows insert and update privileges are granted by column, so the new column needs its own grants. The existing
-- shows policies (members insert and update, administrators delete) apply unchanged.
grant insert (series_id) on public.shows to authenticated;
grant update (series_id) on public.shows to authenticated;

commit;
