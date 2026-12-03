-- =============================================================================
-- MIG-012 — Identity constraints (UUID uniqueness; legacy columns optional)
-- =============================================================================
-- Requirement: Phase 1 correction 3 (authenticated identity constraints)
-- Register   : docs/v2/DATABASE-CHANGES.md (MIG-012)
-- Depends on : MIG-001 to MIG-005
--
-- Authenticated ownership is keyed by user_id (uuid), never by display name.
--   * rsvps: PK becomes the surrogate id. One RSVP per (show, user).
--     unique(show_id, name) is kept as a plain unique constraint because the
--     Discord sync trigger uses ON CONFLICT (show_id, name). V2 rows leave
--     name NULL, and NULLs never conflict.
--   * user_artists: PK becomes the surrogate id. One follow per (user, artist).
--   * user_badges: one badge per (user, badge_key, scope_year).
--   * Every user-linked row must carry a legacy name or a user_id.
--
-- Fails safely (no partial effect) if existing data violates a new constraint.
-- Destructive: No data removed. Changes primary keys and NOT NULL.
-- Rollback   : restore original PKs/NOT NULL (only possible while every row
--              still has its legacy identifier, i.e. before V2-native rows).
-- =============================================================================

-- rsvps ----------------------------------------------------------------------
alter table public.rsvps drop constraint rsvps_pkey;
alter table public.rsvps add constraint rsvps_pkey primary key (id);
alter table public.rsvps alter column name drop not null;
alter table public.rsvps add constraint rsvps_show_id_name_key unique (show_id, name);
alter table public.rsvps add constraint rsvps_show_id_user_id_key unique (show_id, user_id);
alter table public.rsvps add constraint rsvps_identity_present
  check (name is not null or user_id is not null);

-- user_artists ---------------------------------------------------------------
alter table public.user_artists drop constraint user_artists_pkey;
alter table public.user_artists add constraint user_artists_pkey primary key (id);
alter table public.user_artists alter column legacy_user_name drop not null;
alter table public.user_artists add constraint user_artists_legacy_user_name_artist_id_key
  unique (legacy_user_name, artist_id);
alter table public.user_artists add constraint user_artists_user_id_artist_id_key
  unique (user_id, artist_id);
alter table public.user_artists add constraint user_artists_identity_present
  check (legacy_user_name is not null or user_id is not null);

-- user_badges ----------------------------------------------------------------
alter table public.user_badges alter column legacy_user_name drop not null;
create unique index uq_user_badges_scoped
  on public.user_badges (user_id, badge_key, coalesce(scope_year, 0));
alter table public.user_badges add constraint user_badges_identity_present
  check (legacy_user_name is not null or user_id is not null);

-- show_costs -----------------------------------------------------------------
alter table public.show_costs alter column legacy_user_name drop not null;
alter table public.show_costs add constraint show_costs_identity_present
  check (legacy_user_name is not null or user_id is not null);

-- merch_items ----------------------------------------------------------------
alter table public.merch_items alter column legacy_user_name drop not null;
alter table public.merch_items add constraint merch_items_identity_present
  check (legacy_user_name is not null or user_id is not null);
