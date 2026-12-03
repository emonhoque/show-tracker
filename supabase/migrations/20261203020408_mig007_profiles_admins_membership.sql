-- =============================================================================
-- MIG-007 — Profiles, administrators, and membership helpers
-- =============================================================================
-- Requirement: SCOPE.md P1-10, P1-11, P1-08; Phase 1 admin authorization.
-- Register   : docs/v2/DATABASE-CHANGES.md (MIG-007)
-- Depends on : MIG-000 (update_updated_at_column)
--
-- * public.profiles     — one row per member, created by MIG-008's auth.users
--                         trigger only after an invitation has been consumed.
-- * public.app_admins   — minimal administrator list (no role framework).
-- * private.is_member() — true only for a non-anonymous signed-in user that
--                         has a profile (i.e. joined through an invitation).
-- * private.is_admin()  — member who is listed in app_admins.
--
-- The `private` schema is not exposed through the Data API.
-- Table grants and RLS policies for these tables are in MIG-006.
-- Destructive: No.
-- Rollback   : drop function private.is_admin(), private.is_member();
--              drop table public.app_admins, public.profiles;
--              drop schema private (only if empty).
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_display_name_length check (char_length(btrim(display_name)) between 1 and 50),
  constraint profiles_avatar_url_https check (avatar_url is null or avatar_url ~ '^https://')
);

create trigger update_profiles_updated_at
  before update on public.profiles
  for each row execute function public.update_updated_at_column();

alter table public.profiles enable row level security;

-- -----------------------------------------------------------------------------
-- app_admins
-- -----------------------------------------------------------------------------
-- Rows are written only with the service role (SQL editor / trusted server).
-- First administrator: see docs/v2/SECURITY.md "Provisioning the first admin".
create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_at timestamptz not null default now(),
  note text
);

alter table public.app_admins enable row level security;

-- Supabase default privileges give API roles TRUNCATE/REFERENCES/TRIGGER on
-- new tables (RLS does not restrict TRUNCATE). Remove them immediately;
-- MIG-006 then grants the final least-privilege set.
revoke all on table public.profiles, public.app_admins from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Membership helpers (used by RLS policies)
-- -----------------------------------------------------------------------------
create or replace function private.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and exists (select 1 from public.profiles p where p.id = auth.uid());
$$;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_member()
     and exists (select 1 from public.app_admins a where a.user_id = auth.uid());
$$;

revoke all on function private.is_member() from public, anon;
revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_member() to authenticated, service_role;
grant execute on function private.is_admin() to authenticated, service_role;
