-- =============================================================================
-- MIG-000 — Baseline: V1 application schema
-- =============================================================================
-- Purpose : Recreate the 18 V1 application tables, enum types, trigger
--           functions, constraints, indexes, foreign keys and triggers on a
--           fresh V2 Supabase project, so V1 data can later be imported and
--           the V2 migrations applied on top.
-- Source  : V1 production schema export (read-only local backup, 2026-12-02).
-- Register: docs/v2/DATABASE-CHANGES.md (MIG-000)
--
-- Intentional differences from V1 production (see DECISIONS.md DEC-015):
--   * V1 RLS policies are NOT reproduced. V1 allowed SELECT to every role,
--     including anon. RLS is enabled on every table with NO policies here,
--     so API roles are denied by default until MIG-006.
--   * V1 broad grants are NOT reproduced. anon/authenticated receive no table
--     privileges here; service_role receives DML only.
--   * Four dead SECURITY DEFINER functions are NOT reproduced:
--     get_past_shows, get_upcoming_shows, get_show_rsvps, get_user_rsvp.
--     They reference tables that do not exist (shows_new, rsvps_new,
--     users_new) and were callable by every role via the Data API.
--   * Supabase-managed schemas (auth, storage, realtime, vault) and all data
--     are out of scope for this file.
--
-- Destructive: No (creates objects only). Not idempotent: run once on an
-- empty project.
-- Rollback   : Drop the 18 tables, 4 types and 5 functions created here
--              (see docs/v2/DATABASE-CHANGES.md MIG-000).
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

-- -----------------------------------------------------------------------------
-- Enum types
-- -----------------------------------------------------------------------------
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
-- Trigger functions (bodies identical to V1 production)
-- -----------------------------------------------------------------------------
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
  -- guild_id/channel_id stay NULL until configured for the environment (MIG-011)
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

-- -----------------------------------------------------------------------------
-- Tables (column definitions identical to V1 production)
-- -----------------------------------------------------------------------------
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
  -- V1 production defaults (Discord guild/channel IDs) intentionally NOT
  -- reproduced: no production identifiers in a public repo, and rows created
  -- in V2 must not be able to target the production Discord server.
  -- Environment-specific values are configured at launch (MIG-011).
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

create table public.merch_item_images (
  id uuid default gen_random_uuid() not null,
  merch_item_id uuid not null,
  image_url text not null,
  display_order integer default 0 not null,
  created_at timestamptz default now()
);

create table public.merch_items (
  id uuid default gen_random_uuid() not null,
  user_id text not null,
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
  constraint merch_items_purchase_price_minor_check check (purchase_price_minor is null or purchase_price_minor >= 0),
  constraint merch_items_quantity_check check (quantity > 0)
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

create table public.rsvps (
  show_id uuid not null,
  name text not null,
  status text,
  updated_at timestamptz default now(),
  constraint rsvps_status_check check (status = any (array['going'::text, 'maybe'::text, 'not_going'::text]))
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

create table public.show_costs (
  id uuid default gen_random_uuid() not null,
  show_id uuid not null,
  user_id text not null,
  category public.cost_category not null,
  amount_minor integer not null,
  currency character(3) default 'USD'::bpchar not null,
  note text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint show_costs_amount_minor_check check (amount_minor > 0)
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

create table public.user_artists (
  user_id text not null,
  artist_id uuid not null,
  added_at timestamptz default now()
);

create table public.user_badges (
  user_id text not null,
  badge_key text not null,
  unlocked_at timestamptz default now() not null,
  metadata jsonb,
  scope_year integer
);

comment on column public.releases.artists is 'Array of all artists who contributed to this release, stored as JSON';
comment on column public.shows.poster_url is 'URL to the show poster image stored in Vercel Blob storage';

-- -----------------------------------------------------------------------------
-- Primary keys and unique constraints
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
alter table only public.rsvps add constraint rsvps_pkey primary key (show_id, name);
alter table only public.secret_badge_definitions add constraint secret_badge_definitions_key_key unique (key);
alter table only public.secret_badge_definitions add constraint secret_badge_definitions_pkey primary key (id);
alter table only public.secret_badge_definitions add constraint secret_badge_definitions_spotify_id_key unique (spotify_id);
alter table only public.show_costs add constraint show_costs_pkey primary key (id);
alter table only public.shows add constraint shows_pkey primary key (id);
alter table only public.user_artists add constraint user_artists_pkey primary key (user_id, artist_id);

-- -----------------------------------------------------------------------------
-- Indexes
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
create index idx_merch_items_user_artist on public.merch_items using btree (user_id, artist_name);
create index idx_merch_items_user_category on public.merch_items using btree (user_id, category);
create index idx_merch_items_user_id on public.merch_items using btree (user_id);
create index idx_releases_artist_id on public.releases using btree (artist_id);
create index idx_releases_release_date on public.releases using btree (release_date desc);
create index idx_releases_spotify_id on public.releases using btree (spotify_id);
create index idx_rsvps_name_lower on public.rsvps using btree (lower(name));
create index idx_rsvps_show_id on public.rsvps using btree (show_id);
create index idx_rsvps_show_status on public.rsvps using btree (show_id, status);
create index idx_show_costs_category on public.show_costs using btree (category);
create index idx_show_costs_show_id on public.show_costs using btree (show_id);
create index idx_show_costs_user_id on public.show_costs using btree (user_id);
create index idx_show_costs_user_show on public.show_costs using btree (user_id, show_id);
create index idx_shows_artists_gin on public.shows using gin (show_artists);
create index idx_shows_date_city on public.shows using btree (date_time, city);
create index idx_shows_past on public.shows using btree (date_time desc);
create index idx_shows_title_gin on public.shows using gin (to_tsvector('english'::regconfig, title));
create index idx_shows_upcoming on public.shows using btree (date_time);
create index idx_shows_venue_gin on public.shows using gin (to_tsvector('english'::regconfig, venue));
create index idx_user_artists_artist_id on public.user_artists using btree (artist_id);
create index idx_user_artists_user_id on public.user_artists using btree (user_id);
create index idx_user_badges_badge_key on public.user_badges using btree (badge_key);
create index idx_user_badges_unlocked_at on public.user_badges using btree (unlocked_at desc);
create index idx_user_badges_user_id on public.user_badges using btree (user_id);
create index idx_user_badges_user_scope on public.user_badges using btree (user_id, scope_year);
create index presale_reminder_subscribers_user_idx on public.presale_reminder_subscribers using btree (user_id, subscribed_at);
create index presale_reminders_due_idx on public.presale_reminders using btree (status, remind_at, next_attempt_at);
create unique index presale_reminders_guild_display_id_idx on public.presale_reminders using btree (guild_id, display_id);
create index presale_reminders_guild_idx on public.presale_reminders using btree (guild_id, status, remind_at);
create unique index uq_user_badges_scoped on public.user_badges using btree (user_id, badge_key, coalesce(scope_year, 0));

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

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------
create trigger presale_reminders_assign_display_id before insert on public.presale_reminders for each row execute function public.assign_presale_reminder_display_id();
create trigger sync_discord_rsvp_delete after delete on public.discord_rsvps for each row execute function public.remove_discord_rsvp_from_main();
create trigger sync_discord_rsvp_insert_update after insert or update on public.discord_rsvps for each row execute function public.sync_discord_rsvp_to_main();
create trigger trigger_auto_follow_artist after insert on public.artists for each row execute function public.auto_follow_new_artist();
create trigger update_merch_items_updated_at before update on public.merch_items for each row execute function public.update_updated_at_column();
create trigger update_show_costs_updated_at before update on public.show_costs for each row execute function public.update_updated_at_column();

-- -----------------------------------------------------------------------------
-- Row level security: enabled everywhere, no policies (deny by default)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- Privileges: least privilege. API roles get nothing here (see MIG-006).
-- -----------------------------------------------------------------------------
revoke all on table
  public.artists, public.discord_annual_posts, public.discord_artist_follows,
  public.discord_release_posts, public.discord_rsvps, public.discord_user_mapping,
  public.merch_item_images, public.merch_items, public.presale_guild_settings,
  public.presale_reminder_subscribers, public.presale_reminders, public.releases,
  public.rsvps, public.secret_badge_definitions, public.show_costs, public.shows,
  public.user_artists, public.user_badges
from public, anon, authenticated;

revoke all on table
  public.artists, public.discord_annual_posts, public.discord_artist_follows,
  public.discord_release_posts, public.discord_rsvps, public.discord_user_mapping,
  public.merch_item_images, public.merch_items, public.presale_guild_settings,
  public.presale_reminder_subscribers, public.presale_reminders, public.releases,
  public.rsvps, public.secret_badge_definitions, public.show_costs, public.shows,
  public.user_artists, public.user_badges
from service_role;

grant select, insert, update, delete on table
  public.artists, public.discord_annual_posts, public.discord_artist_follows,
  public.discord_release_posts, public.discord_rsvps, public.discord_user_mapping,
  public.merch_item_images, public.merch_items, public.presale_guild_settings,
  public.presale_reminder_subscribers, public.presale_reminders, public.releases,
  public.rsvps, public.secret_badge_definitions, public.show_costs, public.shows,
  public.user_artists, public.user_badges
to service_role;

revoke all on function
  public.update_updated_at_column(),
  public.assign_presale_reminder_display_id(),
  public.auto_follow_new_artist(),
  public.sync_discord_rsvp_to_main(),
  public.remove_discord_rsvp_from_main()
from public, anon, authenticated;
