-- =============================================================================
-- Show Tracker V2 — canonical baseline schema
-- =============================================================================
-- Run once, in filename order, on an EMPTY Supabase project (local stack, new
-- hosted project, or branch). It builds the complete V2 database: application
-- tables, access model, invite/registration enforcement, legacy-identity
-- claiming and the profile/avatar constraints. It contains no data except the
-- single registration-policy row, and no production identifiers.
--
-- Replaces the 11 incremental Phase 0-2 migrations (MIG-000, 007, 008,
-- 001-005, 012, 013, 006, 015, 016, 017, 018), which are archived outside the
-- repository. Column order matches the database those migrations produced.
--
-- Hosted V2 already holds this schema. NEVER apply this file to it: record it as
-- applied instead (see the database documentation, "Hosted migration history").
--
-- Contents
--   1. Extensions, schemas, enum types
--   2. Trigger functions
--   3. Tables, keys, indexes, foreign keys, triggers
--   4. Access helpers and invitation / registration enforcement (auth hooks)
--   5. Legacy identity register and claims (also used by the Phase 9 cutover)
--   6. Registration policy administration
--   7. Row-level security, grants and policies
--   8. Initial data
--
-- Design notes that are not obvious from the SQL
--   * RLS alone grants nothing here: every table has explicit least-privilege
--     grants, and anon has no access to application tables or functions.
--   * V1 stored identity as a display-name string. Those strings survive in
--     legacy_user_name (and rsvps.name); user_id uuid is the V2 owner column and
--     is filled only through administrator-approved claims.
--   * Auth hooks and triggers that must run on auth.users are SECURITY DEFINER
--     with search_path = '' and no API-role execute.
--   * The Before User Created hook (public.hook_before_user_created) must be
--     enabled in the Supabase Auth settings; the auth.users triggers below are
--     the independent second layer if it is ever disabled by mistake.
--   * Application behaviour depends on the Discord bot's tables (discord_*,
--     releases, artists, shows, rsvps): keep those definitions unchanged.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extensions, schemas, enum types
-- -----------------------------------------------------------------------------
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

-- Not exposed through the Data API; holds helpers and operational tables.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create type public.cost_category as enum (
  'ticket', 'travel', 'merch', 'food_drink', 'lodging', 'parking', 'rideshare', 'other'
);

create type public.merch_category as enum (
  'shirt', 'hoodie', 'vinyl', 'poster', 'hat', 'pin', 'sticker', 'flag',
  'jersey', 'jacket', 'accessory', 'other'
);

create type public.merch_condition as enum ('new', 'good', 'worn', 'sealed');

create type public.purchase_source as enum ('concert', 'online', 'resale', 'gift', 'other');

-- -----------------------------------------------------------------------------
-- 2. Trigger functions (the Discord functions keep the V1 bodies verbatim)
-- -----------------------------------------------------------------------------
-- Every function privilege is set explicitly, including for service_role, because
-- the default privileges for new functions differ between Supabase environments.
create or replace function public.update_updated_at_column()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.assign_presale_reminder_display_id()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.display_id is null then
    perform pg_advisory_xact_lock(hashtext(new.guild_id));
    select coalesce(max(display_id), 0) + 1
      into new.display_id
      from public.presale_reminders
      where guild_id = new.guild_id;
  end if;
  return new;
end;
$$;

create or replace function public.auto_follow_new_artist()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  insert into discord_artist_follows (artist_id, notify_types, is_paused)
  values (new.id, array['album', 'single'], false);
  -- guild_id/channel_id stay NULL until configured for the environment
  return new;
end;
$$;

create or replace function public.sync_discord_rsvp_to_main()
returns trigger
language plpgsql
set search_path to 'public'
as $$
declare
  user_name text;
  discord_username text;
begin
  select um.user_name, um.discord_username into user_name, discord_username
  from discord_user_mapping um
  where um.discord_user_id = new.discord_user_id;

  if discord_username is null then
    return new;
  end if;

  if user_name is not null then
    insert into rsvps (show_id, name, status, updated_at)
    values (new.show_id, user_name, new.status, new.updated_at)
    on conflict (show_id, name)
    do update set status = new.status, updated_at = new.updated_at;
  else
    insert into rsvps (show_id, name, status, updated_at)
    values (new.show_id, 'Discord: ' || discord_username || ' (' || new.discord_user_id || ')',
            new.status, new.updated_at)
    on conflict (show_id, name)
    do update set status = new.status, updated_at = new.updated_at;
  end if;

  return new;
end;
$$;

create or replace function public.remove_discord_rsvp_from_main()
returns trigger
language plpgsql
set search_path to 'public'
as $$
declare
  user_name text;
  discord_username text;
begin
  select um.user_name, um.discord_username into user_name, discord_username
  from discord_user_mapping um
  where um.discord_user_id = old.discord_user_id;

  if discord_username is null then
    return old;
  end if;

  if user_name is not null then
    delete from rsvps where show_id = old.show_id and name = user_name;
  else
    delete from rsvps
    where show_id = old.show_id
      and name = 'Discord: ' || discord_username || ' (' || old.discord_user_id || ')';
  end if;

  return old;
end;
$$;

revoke all on function
  public.update_updated_at_column(),
  public.assign_presale_reminder_display_id(),
  public.auto_follow_new_artist(),
  public.sync_discord_rsvp_to_main(),
  public.remove_discord_rsvp_from_main()
from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Tables
-- -----------------------------------------------------------------------------
-- 3a. Community and Discord tables (identical to V1 production, minus its
--     RLS policies, broad grants and production Discord defaults)
create table public.artists (
  id uuid default gen_random_uuid() not null,
  artist_name text not null,
  spotify_id text not null,
  spotify_url text,
  image_url text,
  genres text[],
  popularity integer,
  followers_count integer,
  last_checked timestamptz default now(),
  created_at timestamptz default now(),
  created_by text,
  is_active boolean default true
);

create table public.discord_annual_posts (
  id uuid default gen_random_uuid() not null,
  event_key text not null,
  event_year integer not null,
  guild_id text not null,
  channel_id text not null,
  posted_at timestamptz default now() not null
);

create table public.discord_artist_follows (
  id uuid default gen_random_uuid() not null,
  -- V1 defaults (production Discord guild/channel ids) are deliberately absent:
  -- rows created in V2 must not be able to target the production server.
  guild_id text,
  channel_id text,
  artist_id uuid not null,
  latest_posted_release_spotify_id text,
  latest_posted_release_date date,
  is_paused boolean default false,
  notify_types text[] default array['album'::text, 'single'::text],
  inserted_at timestamptz default now()
);

create table public.discord_release_posts (
  id uuid default gen_random_uuid() not null,
  guild_id text not null,
  channel_id text not null,
  release_spotify_id text not null,
  release_id uuid,
  posted_at timestamptz default now() not null
);

create table public.discord_rsvps (
  show_id uuid not null,
  discord_user_id text not null,
  discord_guild_id text not null,
  discord_channel_id text,
  discord_message_id text,
  status text not null,
  updated_at timestamptz default now(),
  created_at timestamptz default now(),
  constraint discord_rsvps_status_check check (status = any (array['going'::text, 'maybe'::text, 'not_going'::text]))
);

create table public.discord_user_mapping (
  discord_user_id text not null,
  user_name text,
  discord_username text not null,
  discord_guild_id text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table public.presale_guild_settings (
  guild_id text not null,
  role_id text not null,
  timezone text default 'America/New_York'::text not null,
  configured_by text not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

create table public.presale_reminder_subscribers (
  reminder_id uuid not null,
  user_id text not null,
  subscribed_at timestamptz default now() not null
);

create table public.presale_reminders (
  id uuid default gen_random_uuid() not null,
  code text not null,
  guild_id text not null,
  channel_id text not null,
  created_by text not null,
  description text not null,
  remind_at timestamptz not null,
  timezone text not null,
  role_id text,
  status text default 'pending'::text not null,
  attempts integer default 0 not null,
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz default now() not null,
  announcement_message_id text,
  event_at timestamptz not null,
  presale_code text,
  display_id integer not null,
  constraint presale_reminders_attempts_check check (attempts >= 0),
  constraint presale_reminders_code_check check (code ~ '^[a-f0-9]{8}$'::text),
  constraint presale_reminders_description_check check (char_length(description) >= 1 and char_length(description) <= 200),
  constraint presale_reminders_status_check check (status = any (array['pending'::text, 'sending'::text, 'sent'::text, 'cancelled'::text, 'failed'::text]))
);

create table public.releases (
  id uuid default gen_random_uuid() not null,
  artist_id uuid,
  spotify_id text not null,
  name text not null,
  release_type text,
  release_date date not null,
  spotify_url text,
  image_url text,
  total_tracks integer,
  external_urls jsonb,
  created_at timestamptz default now(),
  artists jsonb,
  constraint releases_release_type_check check (release_type = any (array['album'::text, 'single'::text, 'compilation'::text, 'ep'::text]))
);

create table public.secret_badge_definitions (
  id uuid default gen_random_uuid() not null,
  key text not null,
  spotify_id text not null,
  name text not null,
  description text not null,
  image_url text,
  created_at timestamptz default now() not null,
  scope text default 'lifetime'::text not null
);

create table public.shows (
  id uuid default gen_random_uuid() not null,
  title text not null,
  date_time timestamptz not null,
  venue text not null,
  ticket_url text,
  notes text,
  created_at timestamptz default now(),
  time_local text not null,
  city text default 'Boston'::text not null,
  spotify_url text,
  apple_music_url text,
  google_photos_url text,
  poster_url text,
  show_artists jsonb default '[]'::jsonb
);

comment on column public.releases.artists is 'Array of all artists who contributed to this release, stored as JSON';
comment on column public.shows.poster_url is 'URL to the show poster image stored in Vercel Blob storage';

-- 3b. User-linked tables. legacy_user_name holds the V1 display-name identity;
--     user_id is the V2 owner. FKs are ON DELETE RESTRICT so deleting an auth
--     account can never silently delete historical records. At least one of
--     the two identifiers must be present on every row.
create table public.rsvps (
  show_id uuid not null,
  name text,
  status text,
  updated_at timestamptz default now(),
  id uuid not null default gen_random_uuid(),
  user_id uuid,
  constraint rsvps_status_check check (status = any (array['going'::text, 'maybe'::text, 'not_going'::text])),
  constraint rsvps_identity_present check (name is not null or user_id is not null)
);

create table public.show_costs (
  id uuid default gen_random_uuid() not null,
  show_id uuid not null,
  legacy_user_name text,
  category public.cost_category not null,
  amount_minor integer not null,
  currency character(3) default 'USD'::bpchar not null,
  note text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  user_id uuid,
  constraint show_costs_amount_minor_check check (amount_minor > 0),
  constraint show_costs_identity_present check (legacy_user_name is not null or user_id is not null)
);

create table public.merch_items (
  id uuid default gen_random_uuid() not null,
  legacy_user_name text,
  artist_name text not null,
  artist_id uuid,
  show_id uuid,
  name text not null,
  category public.merch_category default 'other'::public.merch_category not null,
  variant text,
  quantity integer default 1 not null,
  condition public.merch_condition default 'new'::public.merch_condition,
  purchase_date date,
  purchase_price_minor integer,
  currency character(3) default 'USD'::bpchar not null,
  purchase_source public.purchase_source,
  is_signed boolean default false not null,
  is_limited_edition boolean default false not null,
  is_custom boolean default false not null,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  user_id uuid,
  constraint merch_items_purchase_price_minor_check check (purchase_price_minor is null or purchase_price_minor >= 0),
  constraint merch_items_quantity_check check (quantity > 0),
  constraint merch_items_identity_present check (legacy_user_name is not null or user_id is not null)
);

create table public.merch_item_images (
  id uuid default gen_random_uuid() not null,
  merch_item_id uuid not null,
  image_url text not null,
  display_order integer default 0 not null,
  created_at timestamptz default now()
);

create table public.user_artists (
  legacy_user_name text,
  artist_id uuid not null,
  added_at timestamptz default now(),
  id uuid not null default gen_random_uuid(),
  user_id uuid,
  constraint user_artists_identity_present check (legacy_user_name is not null or user_id is not null)
);

create table public.user_badges (
  legacy_user_name text,
  badge_key text not null,
  unlocked_at timestamptz default now() not null,
  metadata jsonb,
  scope_year integer,
  user_id uuid,
  constraint user_badges_identity_present check (legacy_user_name is not null or user_id is not null)
);

-- 3c. V2 identity tables
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- NULL means "never chosen"; any value is a sticky explicit choice. Valid ids
  -- live in the application theme registry, so only the shape is constrained.
  theme_id text,
  appearance_mode text not null default 'system',
  constraint profiles_display_name_length check (char_length(btrim(display_name)) between 1 and 50),
  -- Host allow-list: the shared Vercel Blob store or a Google profile photo host.
  -- Keep identical to the patterns in lib/avatar-url.ts (via lib/blob-store.ts).
  constraint profiles_avatar_url_trusted check (
    avatar_url is null
    or (
      char_length(avatar_url) <= 2048
      and avatar_url ~ '^https://'
      and (
        avatar_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'
        or avatar_url ~* '^https://lh[1-6]\.googleusercontent\.com/[^[:space:]]*$'
      )
    )
  ),
  constraint profiles_theme_id_format check (theme_id is null or theme_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint profiles_appearance_mode_check check (appearance_mode in ('light', 'dark', 'system'))
);

-- Administrators: rows are written only with the service role / SQL editor.
create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_at timestamptz not null default now(),
  note text
);

-- Invitations store only a SHA-256 hash of the token; the plaintext is shown
-- once in the invitation link.
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  token_hash text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  note text,
  constraint invitations_email_normalized check (email = lower(btrim(email)) and position('@' in email) > 1),
  constraint invitations_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint invitations_expiry_window check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);

-- legacy_identities: one row per distinct V1 name, claimed by at most one account.
-- invitation_legacy_identities: administrator-approved invitation -> identity mapping.
create table public.legacy_identities (
  id uuid primary key default gen_random_uuid(),
  legacy_name text not null unique,
  user_id uuid references auth.users (id) on delete restrict,
  claimed_at timestamptz,
  claimed_via_invitation_id uuid references public.invitations (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint legacy_identities_claim_consistency check ((user_id is null) = (claimed_at is null))
);

create table public.invitation_legacy_identities (
  invitation_id uuid not null references public.invitations (id) on delete cascade,
  legacy_identity_id uuid not null references public.legacy_identities (id) on delete restrict,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz not null default now(),
  primary key (invitation_id, legacy_identity_id)
);

-- 3d. Registration policy (private schema; read and changed only through the
--     functions in section 6)
create table private.registration_policy (
  singleton boolean primary key default true check (singleton),
  mode text not null check (mode in ('invite_only', 'open', 'closed')),
  revision integer not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now()
);

create table private.registration_policy_audit (
  revision integer primary key check (revision > 0),
  previous_mode text not null check (previous_mode in ('invite_only', 'open', 'closed')),
  mode text not null check (mode in ('invite_only', 'open', 'closed') and mode <> previous_mode),
  changed_at timestamptz not null,
  changed_by uuid not null,
  changed_by_name text not null
);

-- -----------------------------------------------------------------------------
-- Primary keys and unique constraints (rsvps and user_artists are keyed by a
-- surrogate id; unique (show_id, name) stays because the Discord sync trigger
-- upserts on it, and V2 rows leave name NULL so NULLs never conflict)
-- -----------------------------------------------------------------------------
alter table only public.artists add constraint artists_pkey primary key (id);
alter table only public.artists add constraint artists_spotify_id_key unique (spotify_id);
alter table only public.discord_annual_posts add constraint discord_annual_posts_event_key_event_year_channel_id_key unique (event_key, event_year, channel_id);
alter table only public.discord_annual_posts add constraint discord_annual_posts_pkey primary key (id);
alter table only public.discord_artist_follows add constraint discord_artist_follows_guild_id_channel_id_artist_id_key unique (guild_id, channel_id, artist_id);
alter table only public.discord_artist_follows add constraint discord_artist_follows_pkey primary key (id);
alter table only public.discord_release_posts add constraint discord_release_posts_guild_id_channel_id_release_spotify_i_key unique (guild_id, channel_id, release_spotify_id);
alter table only public.discord_release_posts add constraint discord_release_posts_pkey primary key (id);
alter table only public.discord_rsvps add constraint discord_rsvps_pkey primary key (show_id, discord_user_id, discord_guild_id);
alter table only public.discord_user_mapping add constraint discord_user_mapping_pkey primary key (discord_user_id);
alter table only public.merch_item_images add constraint merch_item_images_pkey primary key (id);
alter table only public.merch_items add constraint merch_items_pkey primary key (id);
alter table only public.presale_guild_settings add constraint presale_guild_settings_pkey primary key (guild_id);
alter table only public.presale_reminder_subscribers add constraint presale_reminder_subscribers_pkey primary key (reminder_id, user_id);
alter table only public.presale_reminders add constraint presale_reminders_code_key unique (code);
alter table only public.presale_reminders add constraint presale_reminders_pkey primary key (id);
alter table only public.releases add constraint releases_pkey primary key (id);
alter table only public.releases add constraint releases_spotify_id_key unique (spotify_id);
alter table only public.rsvps add constraint rsvps_pkey primary key (id);
alter table only public.rsvps add constraint rsvps_show_id_name_key unique (show_id, name);
alter table only public.rsvps add constraint rsvps_show_id_user_id_key unique (show_id, user_id);
alter table only public.secret_badge_definitions add constraint secret_badge_definitions_key_key unique (key);
alter table only public.secret_badge_definitions add constraint secret_badge_definitions_pkey primary key (id);
alter table only public.secret_badge_definitions add constraint secret_badge_definitions_spotify_id_key unique (spotify_id);
alter table only public.show_costs add constraint show_costs_pkey primary key (id);
alter table only public.shows add constraint shows_pkey primary key (id);
alter table only public.user_artists add constraint user_artists_pkey primary key (id);
alter table only public.user_artists add constraint user_artists_legacy_user_name_artist_id_key unique (legacy_user_name, artist_id);
alter table only public.user_artists add constraint user_artists_user_id_artist_id_key unique (user_id, artist_id);

-- -----------------------------------------------------------------------------
-- Foreign keys
-- -----------------------------------------------------------------------------
alter table only public.discord_artist_follows add constraint discord_artist_follows_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete cascade;
alter table only public.discord_release_posts add constraint discord_release_posts_release_id_fkey foreign key (release_id) references public.releases(id) on delete set null;
alter table only public.discord_rsvps add constraint discord_rsvps_discord_user_id_fkey foreign key (discord_user_id) references public.discord_user_mapping(discord_user_id);
alter table only public.discord_rsvps add constraint discord_rsvps_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table only public.merch_item_images add constraint merch_item_images_merch_item_id_fkey foreign key (merch_item_id) references public.merch_items(id) on delete cascade;
alter table only public.merch_items add constraint merch_items_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete set null;
alter table only public.merch_items add constraint merch_items_show_id_fkey foreign key (show_id) references public.shows(id) on delete set null;
alter table only public.presale_reminder_subscribers add constraint presale_reminder_subscribers_reminder_id_fkey foreign key (reminder_id) references public.presale_reminders(id) on delete cascade;
alter table only public.releases add constraint releases_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete cascade;
alter table only public.rsvps add constraint rsvps_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table only public.show_costs add constraint show_costs_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table only public.user_artists add constraint user_artists_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete cascade;

alter table only public.rsvps add constraint rsvps_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict;
alter table only public.show_costs add constraint show_costs_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict;
alter table only public.user_badges add constraint user_badges_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict;
alter table only public.merch_items add constraint merch_items_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict;
alter table only public.user_artists add constraint user_artists_user_id_fkey foreign key (user_id) references auth.users (id) on delete restrict;

-- -----------------------------------------------------------------------------
-- Indexes. The *_legacy_* indexes cover the V1 display-name columns.
-- -----------------------------------------------------------------------------
create index idx_artists_active on public.artists using btree (is_active) where (is_active = true);
create index idx_artists_last_checked on public.artists using btree (last_checked);
create index idx_artists_spotify_id on public.artists using btree (spotify_id);
create index idx_daf_artist on public.discord_artist_follows using btree (artist_id);
create index idx_daf_guild_channel on public.discord_artist_follows using btree (guild_id, channel_id);
create index idx_daf_paused on public.discord_artist_follows using btree (is_paused) where (is_paused = false);
create index idx_dap_channel on public.discord_annual_posts using btree (guild_id, channel_id);
create index idx_dap_event_year on public.discord_annual_posts using btree (event_key, event_year);
create index idx_discord_rsvps_guild_id on public.discord_rsvps using btree (discord_guild_id);
create index idx_discord_rsvps_show_id on public.discord_rsvps using btree (show_id);
create index idx_discord_rsvps_status on public.discord_rsvps using btree (status);
create index idx_discord_rsvps_updated_at on public.discord_rsvps using btree (updated_at);
create index idx_discord_rsvps_user_id on public.discord_rsvps using btree (discord_user_id);
create index idx_discord_user_mapping_guild_id on public.discord_user_mapping using btree (discord_guild_id);
create index idx_discord_user_mapping_user_name on public.discord_user_mapping using btree (user_name);
create index idx_drp_channel on public.discord_release_posts using btree (guild_id, channel_id);
create index idx_drp_spotify_release on public.discord_release_posts using btree (release_spotify_id);
create index idx_merch_item_images_item_id on public.merch_item_images using btree (merch_item_id);
create index idx_merch_items_artist_id on public.merch_items using btree (artist_id);
create index idx_merch_items_category on public.merch_items using btree (category);
create index idx_merch_items_created_at on public.merch_items using btree (created_at desc);
create index idx_merch_items_show_id on public.merch_items using btree (show_id);
create index idx_merch_items_signed on public.merch_items using btree (is_signed) where (is_signed = true);
create index idx_merch_items_legacy_user_artist on public.merch_items using btree (legacy_user_name, artist_name);
create index idx_merch_items_legacy_user_category on public.merch_items using btree (legacy_user_name, category);
create index idx_merch_items_legacy_user_name on public.merch_items using btree (legacy_user_name);
create index idx_merch_items_user_artist on public.merch_items using btree (user_id, artist_name);
create index idx_merch_items_user_category on public.merch_items using btree (user_id, category);
create index idx_merch_items_user_id on public.merch_items using btree (user_id);
create index idx_releases_artist_id on public.releases using btree (artist_id);
create index idx_releases_release_date on public.releases using btree (release_date desc);
create index idx_releases_spotify_id on public.releases using btree (spotify_id);
create index idx_rsvps_name_lower on public.rsvps using btree (lower(name));
create index idx_rsvps_show_id on public.rsvps using btree (show_id);
create index idx_rsvps_show_status on public.rsvps using btree (show_id, status);
create index idx_rsvps_user_id on public.rsvps using btree (user_id);
create index idx_show_costs_category on public.show_costs using btree (category);
create index idx_show_costs_show_id on public.show_costs using btree (show_id);
create index idx_show_costs_legacy_user_name on public.show_costs using btree (legacy_user_name);
create index idx_show_costs_legacy_user_show on public.show_costs using btree (legacy_user_name, show_id);
create index idx_show_costs_user_id on public.show_costs using btree (user_id);
create index idx_show_costs_user_show on public.show_costs using btree (user_id, show_id);
create index idx_shows_artists_gin on public.shows using gin (show_artists);
create index idx_shows_date_city on public.shows using btree (date_time, city);
create index idx_shows_past on public.shows using btree (date_time desc);
create index idx_shows_title_gin on public.shows using gin (to_tsvector('english'::regconfig, title));
create index idx_shows_upcoming on public.shows using btree (date_time);
create index idx_shows_venue_gin on public.shows using gin (to_tsvector('english'::regconfig, venue));
create index idx_user_artists_artist_id on public.user_artists using btree (artist_id);
create index idx_user_artists_legacy_user_name on public.user_artists using btree (legacy_user_name);
create index idx_user_artists_user_id on public.user_artists using btree (user_id);
create index idx_user_badges_badge_key on public.user_badges using btree (badge_key);
create index idx_user_badges_unlocked_at on public.user_badges using btree (unlocked_at desc);
create index idx_user_badges_legacy_user_name on public.user_badges using btree (legacy_user_name);
create index idx_user_badges_legacy_user_scope on public.user_badges using btree (legacy_user_name, scope_year);
create index idx_user_badges_user_id on public.user_badges using btree (user_id);
create index idx_user_badges_user_scope on public.user_badges using btree (user_id, scope_year);
create index presale_reminder_subscribers_user_idx on public.presale_reminder_subscribers using btree (user_id, subscribed_at);
create index presale_reminders_due_idx on public.presale_reminders using btree (status, remind_at, next_attempt_at);
create unique index presale_reminders_guild_display_id_idx on public.presale_reminders using btree (guild_id, display_id);
create index presale_reminders_guild_idx on public.presale_reminders using btree (guild_id, status, remind_at);
create unique index uq_user_badges_legacy_scoped on public.user_badges using btree (legacy_user_name, badge_key, coalesce(scope_year, 0));
create unique index uq_user_badges_scoped on public.user_badges using btree (user_id, badge_key, coalesce(scope_year, 0));
create index idx_legacy_identities_user_id on public.legacy_identities (user_id);
create index idx_invitation_legacy_identities_identity on public.invitation_legacy_identities (legacy_identity_id);
create index idx_invitations_used_by on public.invitations (used_by);
-- At most one open invitation per email address.
create unique index invitations_one_open_per_email
  on public.invitations (email)
  where used_at is null and revoked_at is null;

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------
create trigger presale_reminders_assign_display_id before insert on public.presale_reminders for each row execute function public.assign_presale_reminder_display_id();
create trigger sync_discord_rsvp_delete after delete on public.discord_rsvps for each row execute function public.remove_discord_rsvp_from_main();
create trigger sync_discord_rsvp_insert_update after insert or update on public.discord_rsvps for each row execute function public.sync_discord_rsvp_to_main();
create trigger trigger_auto_follow_artist after insert on public.artists for each row execute function public.auto_follow_new_artist();
create trigger update_merch_items_updated_at before update on public.merch_items for each row execute function public.update_updated_at_column();
create trigger update_show_costs_updated_at before update on public.show_costs for each row execute function public.update_updated_at_column();
create trigger update_profiles_updated_at before update on public.profiles for each row execute function public.update_updated_at_column();

-- -----------------------------------------------------------------------------
-- 4. Access helpers and registration enforcement
-- -----------------------------------------------------------------------------
-- Member = signed in, not anonymous, and has a profile (created only through
-- the registration path below). Administrator = member listed in app_admins.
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

-- The only publicly readable policy field; supports signed-out auth pages.
create function public.get_registration_mode()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select mode from private.registration_policy where singleton;
$$;

revoke all on function public.get_registration_mode() from public, anon, authenticated, service_role;
grant execute on function public.get_registration_mode() to anon, authenticated;

create function private.has_registration_email(p_email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(length(p_email) <= 254 and p_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$', false);
$$;

-- One rule set for both enforcement layers. Returns a rejection message, or
-- NULL when the registration is allowed.
create function private.registration_rejection(
  p_mode text, p_email text, p_provider text, p_anonymous boolean, p_email_verified boolean, p_token text
)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_mode is null or p_mode not in ('invite_only', 'open', 'closed') then
    return 'Registration is temporarily unavailable.';
  end if;
  if p_mode = 'closed' then
    return 'Registration is currently closed.';
  end if;
  if p_anonymous or p_provider is null or p_provider not in ('email', 'google', 'discord') then
    return 'This sign-up method is unavailable.';
  end if;
  if not private.has_registration_email(p_email) or (p_provider <> 'email' and p_email_verified is not true) then
    return 'A valid, verified email is required for provider sign-in.';
  end if;
  if p_mode = 'invite_only' and not exists (
    select 1 from public.invitations i
    where i.email = p_email
      and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
      and (p_provider <> 'email' or i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex'))
  ) then
    return 'Registration requires a valid invitation.';
  end if;
  return null;
end;
$$;

-- Layer 1: Supabase Auth "Before User Created" hook. Keep this name and
-- signature: the hook is configured by name in the Auth settings.
create function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user jsonb := event -> 'user';
  v_mode text := public.get_registration_mode();
  v_error text;
begin
  v_error := private.registration_rejection(
    v_mode,
    lower(btrim(v_user ->> 'email')),
    v_user -> 'app_metadata' ->> 'provider',
    v_user -> 'is_anonymous' = 'true'::jsonb,
    v_user -> 'user_metadata' -> 'email_verified' = 'true'::jsonb,
    v_user -> 'user_metadata' ->> 'invite_token'
  );
  if v_error is not null then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', v_error));
  end if;
  return '{}'::jsonb;
end;
$$;

-- Layer 2a: recheck inside the Auth insert transaction under a shared policy
-- row lock, so policy saves and account creation have a definite order, and
-- lock the exact eligible invitation so a concurrent revocation or
-- replacement can never turn a stale token into a claim. Fires before
-- strip_invite_token_on_insert (triggers run in name order).
create function private.guard_registration_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_error text;
  v_email text := lower(btrim(new.email));
  v_provider text := new.raw_app_meta_data ->> 'provider';
  v_token text := new.raw_user_meta_data ->> 'invite_token';
begin
  select mode into v_mode from private.registration_policy where singleton for share;
  v_error := private.registration_rejection(
    v_mode,
    v_email,
    v_provider,
    new.is_anonymous,
    new.raw_user_meta_data -> 'email_verified' = 'true'::jsonb,
    v_token
  );
  if v_error is not null then
    raise exception using errcode = '23514', message = v_error;
  end if;
  if v_mode = 'invite_only' then
    perform 1 from public.invitations i
    where i.email = v_email
      and i.used_at is null and i.revoked_at is null and i.expires_at > statement_timestamp()
      and (v_provider <> 'email' or i.token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
    for update;
    if not found then
      raise exception using errcode = '23514', message = 'Registration requires a valid invitation.';
    end if;
  end if;
  return new;
end;
$$;

-- Layer 2b: never persist the plaintext invitation token.
create function private.strip_invite_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.raw_user_meta_data ? 'invite_token' then
    new.raw_user_meta_data := new.raw_user_meta_data - 'invite_token';
  end if;
  return new;
end;
$$;

-- Layer 2c: consume the invitation (invite-only mode) and create the profile.
-- A user created without passing the policy gets no profile, so
-- private.is_member() is false and RLS denies all application data.
create function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_name text;
begin
  select mode into v_mode from private.registration_policy where singleton for share;
  if v_mode = 'invite_only' then
    update public.invitations
      set used_at = statement_timestamp(), used_by = new.id
      where email = lower(btrim(new.email))
        and used_at is null and revoked_at is null and expires_at > statement_timestamp();
    if not found then
      raise exception using errcode = '23514', message = 'Registration requires a valid invitation.';
    end if;
  elsif v_mode is distinct from 'open' then
    raise exception using errcode = '23514', message = 'Registration is unavailable.';
  end if;

  v_name := left(btrim(coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    'New member'
  )), 50);
  insert into public.profiles (id, display_name) values (new.id, v_name);
  return new;
end;
$$;

-- Supabase Auth writes provider-derived identity data both when linking and
-- when signing in through an existing OAuth identity.
create function private.guard_oauth_identity_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_registration_email(new.identity_data ->> 'email')
      or new.identity_data -> 'email_verified' is distinct from 'true'::jsonb then
    raise exception using errcode = '23514', message = 'A valid, verified email is required for provider sign-in.';
  end if;
  return new;
end;
$$;

revoke all on function private.strip_invite_token() from public, anon, authenticated, service_role;
revoke all on function private.has_registration_email(text),
  private.registration_rejection(text, text, text, boolean, boolean, text),
  private.guard_registration_insert(), private.handle_new_auth_user(), private.guard_oauth_identity_email()
  from public, anon, authenticated, service_role, supabase_auth_admin;
revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

create trigger registration_guard_on_insert
  before insert on auth.users
  for each row execute function private.guard_registration_insert();

create trigger strip_invite_token_on_insert
  before insert on auth.users
  for each row execute function private.strip_invite_token();

create trigger strip_invite_token_on_update
  before update of raw_user_meta_data on auth.users
  for each row execute function private.strip_invite_token();

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

create trigger registration_oauth_email_guard
  before insert or update of identity_data on auth.identities
  for each row when (new.provider in ('google', 'discord'))
  execute function private.guard_oauth_identity_email();

-- -----------------------------------------------------------------------------
-- 5. Legacy identity register and administrator-approved claims
-- -----------------------------------------------------------------------------
-- seed_legacy_identities registers every distinct legacy name (idempotent;
-- inserts nothing on an empty project). Run public.admin_seed_legacy_identities()
-- after importing V1 data. It never modifies application rows.
create function private.seed_legacy_identities()
returns integer
language sql
security definer
set search_path = ''
as $$
  with names as (
    select name as legacy_name from public.rsvps where name is not null
    union select legacy_user_name from public.show_costs where legacy_user_name is not null
    union select legacy_user_name from public.user_badges where legacy_user_name is not null
    union select legacy_user_name from public.merch_items where legacy_user_name is not null
    union select legacy_user_name from public.user_artists where legacy_user_name is not null
  ), inserted as (
    insert into public.legacy_identities (legacy_name)
    select legacy_name from names
    on conflict (legacy_name) do nothing
    returning 1
  )
  select count(*)::integer from inserted;
$$;

-- Claim rules: only identities an administrator mapped to an invitation that
-- this account consumed AND that is bound to this account's verified email; an
-- identity already claimed by another account is never reassigned (reported as
-- a conflict); rows that would break a per-user uniqueness rule stay
-- unclaimed and are reported. Transactional and safe to retry.
create function private.apply_legacy_claims(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email     text;
  v_confirmed timestamptz;
  v_newly     integer := 0;
  v_names     text[];
  v_conflicts text[];
  v_rsvps     integer := 0;
  v_costs     integer := 0;
  v_badges    integer := 0;
  v_merch     integer := 0;
  v_artists   integer := 0;
  v_skipped   integer := 0;
begin
  if p_user is null then
    return jsonb_build_object('status', 'not_authenticated');
  end if;

  select lower(u.email), u.email_confirmed_at
    into v_email, v_confirmed
  from auth.users u
  where u.id = p_user;

  if v_email is null or v_confirmed is null then
    return jsonb_build_object('status', 'email_not_verified');
  end if;

  -- Serialize concurrent claims for the same account.
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || p_user::text, 0));

  -- 1. Claim approved, unclaimed identities.
  with approved as (
    select distinct on (li.id) li.id, i.id as invitation_id
    from public.invitations i
    join public.invitation_legacy_identities ili on ili.invitation_id = i.id
    join public.legacy_identities li on li.id = ili.legacy_identity_id
    where i.used_by = p_user
      and i.email = v_email
      and i.revoked_at is null
    order by li.id, ili.approved_at
  ), claimed as (
    update public.legacy_identities li
       set user_id = p_user,
           claimed_at = now(),
           claimed_via_invitation_id = a.invitation_id
      from approved a
     where li.id = a.id
       and li.user_id is null
    returning 1
  )
  select count(*) into v_newly from claimed;

  select coalesce(array_agg(li.legacy_name order by li.legacy_name), '{}')
    into v_conflicts
  from public.invitations i
  join public.invitation_legacy_identities ili on ili.invitation_id = i.id
  join public.legacy_identities li on li.id = ili.legacy_identity_id
  where i.used_by = p_user
    and i.email = v_email
    and i.revoked_at is null
    and li.user_id is not null
    and li.user_id <> p_user;

  select coalesce(array_agg(li.legacy_name), '{}')
    into v_names
  from public.legacy_identities li
  where li.user_id = p_user;

  if cardinality(v_names) > 0 then
    -- 2. Attach records without per-user uniqueness rules.
    update public.show_costs set user_id = p_user
     where user_id is null and legacy_user_name = any (v_names);
    get diagnostics v_costs = row_count;

    update public.merch_items set user_id = p_user
     where user_id is null and legacy_user_name = any (v_names);
    get diagnostics v_merch = row_count;

    -- 3. Attach records with per-user uniqueness: newest RSVP per show,
    --    earliest badge per key/scope, one follow per artist.
    update public.rsvps r set user_id = p_user
     where r.id in (
             select distinct on (x.show_id) x.id
             from public.rsvps x
             where x.user_id is null and x.name = any (v_names)
             order by x.show_id, x.updated_at desc nulls last, x.id)
       and not exists (
             select 1 from public.rsvps y
             where y.show_id = r.show_id and y.user_id = p_user);
    get diagnostics v_rsvps = row_count;

    update public.user_badges b set user_id = p_user
     where b.ctid in (
             select distinct on (x.badge_key, coalesce(x.scope_year, 0)) x.ctid
             from public.user_badges x
             where x.user_id is null and x.legacy_user_name = any (v_names)
             order by x.badge_key, coalesce(x.scope_year, 0), x.unlocked_at)
       and not exists (
             select 1 from public.user_badges y
             where y.user_id = p_user
               and y.badge_key = b.badge_key
               and coalesce(y.scope_year, 0) = coalesce(b.scope_year, 0));
    get diagnostics v_badges = row_count;

    update public.user_artists a set user_id = p_user
     where a.id in (
             select distinct on (x.artist_id) x.id
             from public.user_artists x
             where x.user_id is null and x.legacy_user_name = any (v_names)
             order by x.artist_id, x.added_at nulls last, x.id)
       and not exists (
             select 1 from public.user_artists y
             where y.artist_id = a.artist_id and y.user_id = p_user);
    get diagnostics v_artists = row_count;

    -- Rows left unattached because of a uniqueness rule.
    select
      (select count(*) from public.rsvps where user_id is null and name = any (v_names))
    + (select count(*) from public.user_badges where user_id is null and legacy_user_name = any (v_names))
    + (select count(*) from public.user_artists where user_id is null and legacy_user_name = any (v_names))
      into v_skipped;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'identities_newly_claimed', v_newly,
    'identities_owned', cardinality(v_names),
    'conflicting_identities', to_jsonb(v_conflicts),
    'attached', jsonb_build_object(
      'rsvps', v_rsvps, 'show_costs', v_costs, 'user_badges', v_badges,
      'merch_items', v_merch, 'user_artists', v_artists),
    'unattached_duplicates', v_skipped
  );
end;
$$;

revoke all on function private.seed_legacy_identities() from public, anon, authenticated, service_role;
revoke all on function private.apply_legacy_claims(uuid) from public, anon, authenticated, service_role;

-- Signed-in member: apply the claims approved for their own account.
create function public.claim_my_legacy_identities()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.apply_legacy_claims(auth.uid());
$$;

revoke all on function public.claim_my_legacy_identities() from public, anon, service_role;
grant execute on function public.claim_my_legacy_identities() to authenticated;

-- Trusted server only: re-apply claims after an administrator adds a mapping
-- for an existing account, and register legacy names after a V1 import.
create function public.admin_apply_legacy_claims(p_user uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.apply_legacy_claims(p_user);
$$;

revoke all on function public.admin_apply_legacy_claims(uuid) from public, anon, authenticated;
grant execute on function public.admin_apply_legacy_claims(uuid) to service_role;

create function public.admin_seed_legacy_identities()
returns integer
language sql
security definer
set search_path = ''
as $$
  select private.seed_legacy_identities();
$$;

revoke all on function public.admin_seed_legacy_identities() from public, anon, authenticated;
grant execute on function public.admin_seed_legacy_identities() to service_role;

-- -----------------------------------------------------------------------------
-- 6. Registration policy administration
-- -----------------------------------------------------------------------------
create function private.get_registration_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;

  return (
    select jsonb_build_object(
      'mode', p.mode,
      'revision', p.revision,
      'updated_at', p.updated_at,
      'changed_by_name', a.changed_by_name
    )
    from private.registration_policy p
    left join private.registration_policy_audit a using (revision)
    where p.singleton
  );
end;
$$;

-- Optimistic concurrency: a stale revision raises PT409 (PostgREST maps it to
-- HTTP 409 immediately; SQLSTATE 40001 would be retried until the gateway times out).
create function private.set_registration_mode(p_mode text, p_expected_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy private.registration_policy%rowtype;
  v_changed_at timestamptz;
  v_actor_name text;
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_mode is null or p_mode not in ('invite_only', 'open', 'closed') then
    raise exception using errcode = '22023', message = 'Invalid registration mode.';
  end if;

  select * into v_policy from private.registration_policy where singleton for update;
  if not found then
    raise exception using errcode = '55000', message = 'Registration policy is unavailable.';
  end if;
  if v_policy.revision is distinct from p_expected_revision then
    raise exception using errcode = 'PT409', message = 'Registration settings changed. Reload and try again.';
  end if;
  if v_policy.mode = p_mode then
    return private.get_registration_settings();
  end if;

  select display_name into strict v_actor_name from public.profiles where id = auth.uid();
  v_changed_at := clock_timestamp();
  update private.registration_policy
    set mode = p_mode, revision = v_policy.revision + 1, updated_at = v_changed_at
    where singleton;
  insert into private.registration_policy_audit (revision, previous_mode, mode, changed_at, changed_by, changed_by_name)
    values (v_policy.revision + 1, v_policy.mode, p_mode, v_changed_at, auth.uid(), v_actor_name);

  return private.get_registration_settings();
end;
$$;

create function private.list_registration_members(p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'Administrator access required.';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'Invalid member list offset.';
  end if;

  return (
    with members as (
      select p.id, p.display_name, p.created_at as joined_at,
        u.last_sign_in_at, u.email_confirmed_at is not null as email_verified,
        a.user_id is not null as is_admin
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.app_admins a on a.user_id = p.id
      where not u.is_anonymous
      order by p.created_at desc, p.id desc
      limit 26 offset p_offset
    ), page as (
      select m.*, coalesce((
        select jsonb_agg(distinct i.provider order by i.provider)
        from auth.identities i
        where i.user_id = m.id and i.provider in ('email', 'google', 'discord')
      ), '[]'::jsonb) as providers
      from members m
      order by m.joined_at desc, m.id desc
      limit 25
    )
    select jsonb_build_object(
      'has_more', (select count(*) > 25 from members),
      'members', coalesce(jsonb_agg(to_jsonb(page) - 'id' order by joined_at desc, id desc), '[]'::jsonb)
    )
    from page
  );
end;
$$;

-- The exposed wrappers run with the caller's privileges; the private functions
-- independently enforce membership and administrator authorization.
create function public.get_registration_settings()
returns jsonb
language sql
stable
set search_path = ''
as $$ select private.get_registration_settings(); $$;

create function public.set_registration_mode(p_mode text, p_expected_revision integer)
returns jsonb
language sql
set search_path = ''
as $$ select private.set_registration_mode(p_mode, p_expected_revision); $$;

create function public.list_registration_members(p_offset integer)
returns jsonb
language sql
stable
set search_path = ''
as $$ select private.list_registration_members(p_offset); $$;

revoke all on function private.get_registration_settings(), private.set_registration_mode(text, integer),
  private.list_registration_members(integer), public.get_registration_settings(),
  public.set_registration_mode(text, integer), public.list_registration_members(integer)
  from public, anon, authenticated, service_role, supabase_auth_admin;
grant execute on function private.get_registration_settings(), private.set_registration_mode(text, integer),
  private.list_registration_members(integer), public.get_registration_settings(),
  public.set_registration_mode(text, integer), public.list_registration_members(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Row-level security, grants and policies
-- -----------------------------------------------------------------------------
-- Principles
--   * anon: no access to any application table or function.
--   * authenticated: grants only where needed, always paired with RLS that
--     requires private.is_member(); ownership comes from auth.uid(), clients
--     cannot write another user's id (WITH CHECK) or legacy identity columns
--     (column-level grants).
--   * service_role (trusted server code only): DML on every table, bypasses
--     RLS. Used for cron, Spotify catalog writes, badge evaluation, admin
--     operations, aggregate analytics and the Discord bot.
--   * Backend-only tables (no authenticated grant, no policy): secret badge
--     definitions, discord_*, presale_*, app_admins, invitations,
--     legacy_identities, invitation_legacy_identities.
alter table public.artists enable row level security;
alter table public.discord_annual_posts enable row level security;
alter table public.discord_artist_follows enable row level security;
alter table public.discord_release_posts enable row level security;
alter table public.discord_rsvps enable row level security;
alter table public.discord_user_mapping enable row level security;
alter table public.merch_item_images enable row level security;
alter table public.merch_items enable row level security;
alter table public.presale_guild_settings enable row level security;
alter table public.presale_reminder_subscribers enable row level security;
alter table public.presale_reminders enable row level security;
alter table public.releases enable row level security;
alter table public.rsvps enable row level security;
alter table public.secret_badge_definitions enable row level security;
alter table public.show_costs enable row level security;
alter table public.shows enable row level security;
alter table public.user_artists enable row level security;
alter table public.user_badges enable row level security;
alter table public.profiles enable row level security;
alter table public.app_admins enable row level security;
alter table public.invitations enable row level security;
alter table public.legacy_identities enable row level security;
alter table public.invitation_legacy_identities enable row level security;
alter table private.registration_policy enable row level security;
alter table private.registration_policy_audit enable row level security;

-- Supabase default privileges grant API roles broad rights (including
-- TRUNCATE, which RLS does not restrict) on new tables. Strip them, then grant
-- the minimal set below.
revoke all on table
  public.artists, public.discord_annual_posts, public.discord_artist_follows,
  public.discord_release_posts, public.discord_rsvps, public.discord_user_mapping,
  public.merch_item_images, public.merch_items, public.presale_guild_settings,
  public.presale_reminder_subscribers, public.presale_reminders, public.releases,
  public.rsvps, public.secret_badge_definitions, public.show_costs, public.shows,
  public.user_artists, public.user_badges,
  public.profiles, public.app_admins, public.invitations,
  public.legacy_identities, public.invitation_legacy_identities
from public, anon, authenticated, service_role;

revoke all on private.registration_policy, private.registration_policy_audit
  from public, anon, authenticated, service_role, supabase_auth_admin;

grant select, insert, update, delete on table
  public.artists, public.discord_annual_posts, public.discord_artist_follows,
  public.discord_release_posts, public.discord_rsvps, public.discord_user_mapping,
  public.merch_item_images, public.merch_items, public.presale_guild_settings,
  public.presale_reminder_subscribers, public.presale_reminders, public.releases,
  public.rsvps, public.secret_badge_definitions, public.show_costs, public.shows,
  public.user_artists, public.user_badges,
  public.profiles, public.app_admins, public.invitations,
  public.legacy_identities, public.invitation_legacy_identities
to service_role;

-- profiles: members read all; update own display name, avatar and appearance only
grant select on public.profiles to authenticated;
grant update (display_name, avatar_url, theme_id, appearance_mode) on public.profiles to authenticated;

create policy profiles_select_members on public.profiles
  for select to authenticated
  using ((select private.is_member()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and (select private.is_member()))
  with check (id = (select auth.uid()));

-- shows: community data. Members read, create and edit; admins delete (delete
-- cascades to every member's RSVPs and private expenses).
grant select, delete on public.shows to authenticated;
grant insert (title, date_time, venue, ticket_url, notes, time_local, city,
              spotify_url, apple_music_url, google_photos_url, poster_url, show_artists)
  on public.shows to authenticated;
grant update (title, date_time, venue, ticket_url, notes, time_local, city,
              spotify_url, apple_music_url, google_photos_url, poster_url, show_artists)
  on public.shows to authenticated;

create policy shows_select_members on public.shows
  for select to authenticated using ((select private.is_member()));

create policy shows_insert_members on public.shows
  for insert to authenticated with check ((select private.is_member()));

create policy shows_update_members on public.shows
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));

create policy shows_delete_admins on public.shows
  for delete to authenticated using ((select private.is_admin()));

-- rsvps: community visibility; members manage only their own RSVP
grant select, delete on public.rsvps to authenticated;
grant insert (show_id, user_id, status, updated_at) on public.rsvps to authenticated;
grant update (status, updated_at) on public.rsvps to authenticated;

create policy rsvps_select_members on public.rsvps
  for select to authenticated using ((select private.is_member()));

create policy rsvps_insert_own on public.rsvps
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy rsvps_update_own on public.rsvps
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));

create policy rsvps_delete_own on public.rsvps
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- show_costs: private to the owner. Community spending totals are computed
-- server-side with service_role and returned as aggregates only.
grant select, delete on public.show_costs to authenticated;
grant insert (show_id, user_id, category, amount_minor, currency, note) on public.show_costs to authenticated;
grant update (category, amount_minor, currency, note) on public.show_costs to authenticated;

create policy show_costs_select_own on public.show_costs
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

create policy show_costs_insert_own on public.show_costs
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy show_costs_update_own on public.show_costs
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));

create policy show_costs_delete_own on public.show_costs
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- merch_items / merch_item_images: private to the owner
grant select, delete on public.merch_items to authenticated;
grant insert (user_id, artist_name, artist_id, show_id, name, category, variant, quantity,
              condition, purchase_date, purchase_price_minor, currency, purchase_source,
              is_signed, is_limited_edition, is_custom, notes)
  on public.merch_items to authenticated;
grant update (artist_name, artist_id, show_id, name, category, variant, quantity,
              condition, purchase_date, purchase_price_minor, currency, purchase_source,
              is_signed, is_limited_edition, is_custom, notes)
  on public.merch_items to authenticated;

create policy merch_items_select_own on public.merch_items
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

create policy merch_items_insert_own on public.merch_items
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy merch_items_update_own on public.merch_items
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));

create policy merch_items_delete_own on public.merch_items
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

grant select, delete on public.merch_item_images to authenticated;
grant insert (merch_item_id, image_url, display_order) on public.merch_item_images to authenticated;
grant update (image_url, display_order) on public.merch_item_images to authenticated;

create policy merch_item_images_all_own on public.merch_item_images
  for all to authenticated
  using (
    (select private.is_member())
    and exists (select 1 from public.merch_items m
                where m.id = merch_item_id and m.user_id = (select auth.uid())))
  with check (
    exists (select 1 from public.merch_items m
            where m.id = merch_item_id and m.user_id = (select auth.uid())));

-- user_artists: community-visible follows; members manage their own
grant select, delete on public.user_artists to authenticated;
grant insert (user_id, artist_id) on public.user_artists to authenticated;

create policy user_artists_select_members on public.user_artists
  for select to authenticated using ((select private.is_member()));

create policy user_artists_insert_own on public.user_artists
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy user_artists_delete_own on public.user_artists
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- Community read-only catalogs. Writes are trusted server operations (Spotify
-- sync, badge evaluation).
grant select on public.artists, public.releases, public.user_badges to authenticated;

create policy artists_select_members on public.artists
  for select to authenticated using ((select private.is_member()));

create policy releases_select_members on public.releases
  for select to authenticated using ((select private.is_member()));

create policy user_badges_select_members on public.user_badges
  for select to authenticated using ((select private.is_member()));

-- -----------------------------------------------------------------------------
-- 8. Initial data
-- -----------------------------------------------------------------------------
-- New projects start invite-only. Administrators change the mode through
-- set_registration_mode (audited in registration_policy_audit).
insert into private.registration_policy (mode) values ('invite_only');
