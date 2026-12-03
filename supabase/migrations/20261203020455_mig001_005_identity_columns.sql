-- =============================================================================
-- MIG-001 to MIG-005 — UUID identity columns (additive, non-destructive)
-- =============================================================================
-- Requirement: SCOPE.md P1-18 to P1-22
-- Register   : docs/v2/DATABASE-CHANGES.md (MIG-001 to MIG-005)
-- Depends on : MIG-000
--
-- V1 stores identity as a display-name string. This migration:
--   * keeps every legacy identifier (no data is changed or removed);
--   * renames the TEXT column `user_id` to `legacy_user_name` on show_costs,
--     user_badges, merch_items and user_artists so the authenticated owner
--     column can be a proper `user_id uuid`;
--   * leaves rsvps.name in place (the Discord sync trigger writes to it) and
--     adds rsvps.user_id and a surrogate rsvps.id;
--   * adds a surrogate user_artists.id (its PK is changed in MIG-012);
--   * renames legacy indexes so `*_user_id` names refer to the UUID column.
--
-- New user_id columns are nullable here; ownership is populated only through
-- administrator-approved claims (MIG-013). FKs use ON DELETE RESTRICT so that
-- deleting an auth account can never silently delete historical records.
--
-- Destructive: No. (Column/index renames only; no values change.)
-- Rollback   : drop the added columns/indexes, then rename legacy_user_name
--              back to user_id and restore the original index names.
-- =============================================================================

-- rsvps ----------------------------------------------------------------------
alter table public.rsvps
  add column id uuid not null default gen_random_uuid(),
  add column user_id uuid references auth.users (id) on delete restrict;

create index idx_rsvps_user_id on public.rsvps (user_id);

-- show_costs -----------------------------------------------------------------
alter table public.show_costs rename column user_id to legacy_user_name;
alter index public.idx_show_costs_user_id rename to idx_show_costs_legacy_user_name;
alter index public.idx_show_costs_user_show rename to idx_show_costs_legacy_user_show;

alter table public.show_costs
  add column user_id uuid references auth.users (id) on delete restrict;

create index idx_show_costs_user_id on public.show_costs (user_id);
create index idx_show_costs_user_show on public.show_costs (user_id, show_id);

-- user_badges ----------------------------------------------------------------
alter table public.user_badges rename column user_id to legacy_user_name;
alter index public.idx_user_badges_user_id rename to idx_user_badges_legacy_user_name;
alter index public.idx_user_badges_user_scope rename to idx_user_badges_legacy_user_scope;
alter index public.uq_user_badges_scoped rename to uq_user_badges_legacy_scoped;

alter table public.user_badges
  add column user_id uuid references auth.users (id) on delete restrict;

create index idx_user_badges_user_id on public.user_badges (user_id);
create index idx_user_badges_user_scope on public.user_badges (user_id, scope_year);

-- merch_items ----------------------------------------------------------------
alter table public.merch_items rename column user_id to legacy_user_name;
alter index public.idx_merch_items_user_id rename to idx_merch_items_legacy_user_name;
alter index public.idx_merch_items_user_category rename to idx_merch_items_legacy_user_category;
alter index public.idx_merch_items_user_artist rename to idx_merch_items_legacy_user_artist;

alter table public.merch_items
  add column user_id uuid references auth.users (id) on delete restrict;

create index idx_merch_items_user_id on public.merch_items (user_id);
create index idx_merch_items_user_category on public.merch_items (user_id, category);
create index idx_merch_items_user_artist on public.merch_items (user_id, artist_name);

-- user_artists ---------------------------------------------------------------
alter table public.user_artists rename column user_id to legacy_user_name;
alter index public.idx_user_artists_user_id rename to idx_user_artists_legacy_user_name;

alter table public.user_artists
  add column id uuid not null default gen_random_uuid(),
  add column user_id uuid references auth.users (id) on delete restrict;

create index idx_user_artists_user_id on public.user_artists (user_id);
