-- =============================================================================
-- MIG-015 — Theme and appearance preference columns on profiles
-- =============================================================================
-- Requirement: SCOPE.md P2-01/P2-02/P2-15/P2-16/P2-17; DECISIONS.md DEC-037, DEC-039.
-- Register   : docs/v2/DATABASE-CHANGES.md (MIG-015)
-- Depends on : MIG-007 (public.profiles), MIG-006 (profiles grants/RLS)
--
-- Account-level persistence for the Phase 2 selectable theme + appearance
-- mode. The set of valid theme ids lives in the application's theme
-- registry (code, not a table) so adding a seasonal/special-event theme
-- never requires a migration or touches any component; this column only
-- constrains *shape* (lowercase kebab-case), not membership.
--
-- theme_id is NULLable and has NO default: NULL means "never explicitly
-- chosen" and resolves, at the application layer, to whichever theme is
-- the current effective default. Any non-NULL value is a sticky, explicit
-- choice a future limited-time theme rotation must never overwrite
-- (DEC-039). No scheduling mechanism is introduced by this migration.
--
-- Destructive: No (additive columns, safe on an empty or populated table;
--              theme_id's NULL default is itself the "unset" state, no
--              backfill needed).
-- Rollback   : alter table public.profiles
--                drop column theme_id, drop column appearance_mode;
--              (dropping the columns revokes the column-level grant with
--              them — no separate revoke needed.)
-- =============================================================================

alter table public.profiles
  add column theme_id text,
  add column appearance_mode text not null default 'system';

alter table public.profiles
  add constraint profiles_theme_id_format
    check (theme_id is null or theme_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  add constraint profiles_appearance_mode_check
    check (appearance_mode in ('light', 'dark', 'system'));

-- Extends MIG-006's self-update grant (display_name, avatar_url only) to the
-- two new columns. The existing profiles_update_own RLS policy already
-- scopes every update to the caller's own row.
grant update (theme_id, appearance_mode) on public.profiles to authenticated;
