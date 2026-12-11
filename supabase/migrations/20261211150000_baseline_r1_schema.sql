-- Show Tracker V2 · baseline revision r1 · file 1 of 3: structure
--
-- Installs an EMPTY database: extensions, the private schema, types, tables with their keys, foreign keys, indexes and the three
-- initialization rows. Row-level security is switched on together with each table, so a table is never readable between this file
-- and the security file.
--
-- Files, in order (apply all three before the application connects):
-- 20261211150000_baseline_r1_schema.sql    this file
-- 20261211150100_baseline_r1_logic.sql     functions, RPCs and triggers
-- 20261211150200_baseline_r1_security.sql  privileges and row-level security policies
--
-- This revision replaces the 41 historical migrations 20261205000000 to 20261211140000 for NEW databases. Those files, their checksums and
-- an object-by-object traceability are archived unchanged in supabase/migration-archive/chain-001/. A database built from that chain does
-- not run these files (this one refuses); it receives later incremental migrations only. See supabase/README.md.
--
-- Not created here, on purpose: members, administrators, invitations, historical (V1) data, credentials and any Supabase-managed setting
-- (the Before User Created hook binding, Auth and Data API configuration); the archived calendar objects and the development-only
-- _v1_import_backup schema.
--
-- IDs in comments (DEC, MIG, SEC, B, BD) are decision records of the project documentation; DATABASE.md "Database decision index" lists them by area.

-- Refuse anything but an empty database: the private schema, or any relation in public (tables, views, sequences), means it is not.
begin;

do $$
begin
  if to_regnamespace('private') is not null
     or exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')) then
    raise exception 'This database already holds the Show Tracker schema or other application objects. The baseline installs an empty database only.';
  end if;
end
$$;

-- ====================================================================================================================
-- Extensions and schemas
-- ====================================================================================================================
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists unaccent with schema extensions;

create schema private;
-- No API role may reach the private schema, whatever default privileges the platform applies to a new schema. The security file grants usage.
revoke all on schema private from public, anon, authenticated, service_role;

-- ====================================================================================================================
-- Types
-- ====================================================================================================================
create type public.cost_category as enum ('ticket', 'travel', 'merch', 'food_drink', 'lodging', 'parking', 'rideshare', 'other');
create type public.merch_category as enum ('shirt', 'hoodie', 'vinyl', 'poster', 'hat', 'pin', 'sticker', 'flag', 'jersey', 'jacket', 'accessory', 'other');
create type public.merch_condition as enum ('new', 'good', 'worn', 'sealed');
create type public.purchase_source as enum ('concert', 'online', 'resale', 'gift', 'other');

-- ====================================================================================================================
-- Functions that table constraints call
-- ====================================================================================================================
-- Names no member may take; used by the constraint member_usernames_not_reserved.
create function private.is_reserved_username(p_username text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_username = any (array[
    'about', 'abuse', 'account', 'accounts', 'admin', 'admins', 'administrator', 'administrators', 'anonymous', 'api',
    'app', 'artist', 'artists', 'auth', 'billing', 'bot', 'calendar', 'callback', 'contact', 'dashboard', 'deleted',
    'dev', 'discord', 'edit', 'everyone', 'guest', 'help', 'home', 'info', 'login', 'logout', 'me', 'member', 'members',
    'merch', 'mod', 'moderator', 'moderators', 'music', 'new', 'no_reply', 'noreply', 'null', 'official', 'owner',
    'postmaster', 'privacy', 'profile', 'profiles', 'recap', 'register', 'root', 'security', 'series', 'service',
    'settings', 'setup', 'show', 'shows', 'show_tracker', 'showtracker', 'signin', 'signout', 'signup', 'spotify',
    'staff', 'superuser', 'support', 'sysadmin', 'system', 'team', 'terms', 'undefined', 'unknown', 'user', 'username',
    'users', 'venue', 'venues', 'webmaster', 'www'
  ]::text[]);
$$;

-- The badge keys that count other members. Only these awards can ever be moved into private.badge_archive (B-90).
create function private.counting_dependent_badge(p_key text)
returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select p_key in ('dynamic_duo', 'inseparable', 'the_crew', 'squad_goals', 'social_butterfly');
$$;

-- ====================================================================================================================
-- Tables
-- ====================================================================================================================
-- Access: registration policy, members, administrators and legacy identities
-- --------------------------------------------------------------------------
-- Registration is invite-only by default. A user created without passing the policy gets no profile, so private.is_member() is false and
-- row-level security hides every application table from them. Invitations store only a SHA-256 hash of the token. Administrators are written
-- only through the service role or the SQL editor. Foreign keys to accounts are ON DELETE RESTRICT: removing an account is a deliberate
-- administrative operation (Members), never a silent cascade over history.
-- legacy_identities holds one row per V1 display name, claimed by at most one account.
-- Refs: DEC-007, DEC-071, MIG-016 to MIG-018, MIG-056 (primary-session gate), SEC-028.

create table private.registration_policy (
  singleton  boolean default true not null,
  mode       text not null,
  revision   integer default 0 not null,
  updated_at timestamp with time zone default now() not null,
  constraint registration_policy_pkey primary key (singleton),
  constraint registration_policy_mode_check check (mode in ('invite_only', 'open', 'closed')),
  constraint registration_policy_revision_check check (revision >= 0),
  constraint registration_policy_singleton_check check (singleton)
);
alter table private.registration_policy enable row level security;

create table private.registration_policy_audit (
  revision        integer not null,
  previous_mode   text not null,
  mode            text not null,
  changed_at      timestamp with time zone not null,
  changed_by      uuid not null,
  changed_by_name text not null,
  constraint registration_policy_audit_pkey primary key (revision),
  constraint registration_policy_audit_check check ((mode in ('invite_only', 'open', 'closed')) and (mode <> previous_mode)),
  constraint registration_policy_audit_previous_mode_check check (previous_mode in ('invite_only', 'open', 'closed')),
  constraint registration_policy_audit_revision_check check (revision > 0)
);
alter table private.registration_policy_audit enable row level security;

-- theme_id NULL means "never chosen"; the valid ids live in the application theme registry, so only the shape is constrained.
-- avatar_url host allow-list: the shared Blob store or a Google profile photo host. Keep identical to lib/avatar-url.ts.
create table public.profiles (
  id              uuid not null,
  display_name    text not null,
  avatar_url      text,
  created_at      timestamp with time zone default now() not null,
  updated_at      timestamp with time zone default now() not null,
  theme_id        text,
  appearance_mode text default 'system'::text not null,
  username        text,
  bio             text,
  constraint profiles_username_key unique (username),
  constraint profiles_pkey primary key (id),
  constraint profiles_appearance_mode_check check (appearance_mode in ('light', 'dark', 'system')),
  constraint profiles_avatar_url_trusted check ((avatar_url is null) or ((char_length(avatar_url) <= 2048) and (avatar_url ~ '^https://'::text) and ((avatar_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'::text) or (avatar_url ~* '^https://lh[1-6]\.googleusercontent\.com/[^[:space:]]*$'::text)))),
  constraint profiles_bio_length check (bio is null or (char_length(bio) between 1 and 280 and bio !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]')),
  constraint profiles_display_name_length check (char_length(btrim(display_name)) between 1 and 50),
  constraint profiles_theme_id_format check ((theme_id is null) or (theme_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);
alter table public.profiles enable row level security;
comment on column public.profiles.username is
  'Current username (lower case), NULL until chosen. Never an ownership key: the account UUID is.';
comment on column public.profiles.bio is
  'Optional plain-text biography (at most 280 characters) shown on the member''s community profile.';

create table public.app_admins (
  user_id    uuid not null,
  granted_at timestamp with time zone default now() not null,
  note       text,
  constraint app_admins_pkey primary key (user_id)
);
alter table public.app_admins enable row level security;

create table public.invitations (
  id         uuid default gen_random_uuid() not null,
  email      text not null,
  token_hash text not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  expires_at timestamp with time zone not null,
  revoked_at timestamp with time zone,
  used_at    timestamp with time zone,
  used_by    uuid,
  note       text,
  constraint invitations_token_hash_key unique (token_hash),
  constraint invitations_pkey primary key (id),
  constraint invitations_email_normalized check ((email = lower(btrim(email))) and (position(('@'::text) in (email)) > 1)),
  constraint invitations_expiry_window check ((expires_at > created_at) and (expires_at <= (created_at + '30 days'::interval))),
  constraint invitations_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$'::text)
);
alter table public.invitations enable row level security;

create table public.legacy_identities (
  id                        uuid default gen_random_uuid() not null,
  legacy_name               text not null,
  user_id                   uuid,
  claimed_at                timestamp with time zone,
  claimed_via_invitation_id uuid,
  created_at                timestamp with time zone default now() not null,
  constraint legacy_identities_legacy_name_key unique (legacy_name),
  constraint legacy_identities_pkey primary key (id),
  constraint legacy_identities_claim_consistency check ((user_id is null) = (claimed_at is null))
);
alter table public.legacy_identities enable row level security;

create table public.invitation_legacy_identities (
  invitation_id      uuid not null,
  legacy_identity_id uuid not null,
  approved_by        uuid,
  approved_at        timestamp with time zone default now() not null,
  constraint invitation_legacy_identities_pkey primary key (invitation_id, legacy_identity_id)
);
alter table public.invitation_legacy_identities enable row level security;

-- Members: usernames, preferences and removal
-- -------------------------------------------
-- member_usernames keeps every username ever claimed; a retired name stays taken (a row with no user_id). A profile can only hold a username its
-- own account owns. Removing a member (admin_remove_member) deletes personal data, detaches history, returns legacy identities to the unclaimed
-- pool and writes one record to member_removals; deleting an Auth user directly is refused unless it bypasses nothing.
-- Refs: MIG-020, MIG-032, MIG-044, MIG-059, B-112, B-115, SEC-030, BD-6 to BD-9.

create table public.member_usernames (
  username     text not null,
  user_id      uuid,
  claim_number smallint not null,
  claimed_at   timestamp with time zone default now() not null,
  retired_at   timestamp with time zone,
  constraint member_usernames_claim_key unique (user_id, claim_number),
  constraint member_usernames_owner_key unique (username, user_id),
  constraint member_usernames_pkey primary key (username),
  constraint member_usernames_claim_limit check (claim_number between 1 and 10),
  constraint member_usernames_format check (username ~ '^[a-z0-9_]{3,24}$'::text),
  constraint member_usernames_not_reserved check (not private.is_reserved_username(username)),
  constraint member_usernames_retired_consistency check ((user_id is null) = (retired_at is not null))
);
alter table public.member_usernames enable row level security;
comment on table public.member_usernames is
  'Every username an account has held. A name belongs to one account forever, so old profile links redirect and never reach another member.';
comment on column public.member_usernames.retired_at is
  'Set when the owning account was removed: user_id is then NULL and the name stays reserved for ever (MIG-059).';

create table public.member_preferences (
  user_id                     uuid not null,
  show_expenses_by_default    boolean default false not null,
  badges_acknowledged_through timestamp with time zone,
  introduction_claimed_at     timestamp with time zone,
  constraint member_preferences_pkey primary key (user_id)
);
alter table public.member_preferences enable row level security;
comment on table public.member_preferences is
  'Private per-member presentation preferences (MIG-032). A missing row means every default applies.';
comment on column public.member_preferences.show_expenses_by_default is
  'Whether the member''s own expense amounts start revealed on pages that conceal them. Presentation only.';
comment on column public.member_preferences.badges_acknowledged_through is
  'Newest award recorded time already delivered as an unlock notification (MIG-040). Null: none delivered yet.';
comment on column public.member_preferences.introduction_claimed_at is
  'When the member''s one-time introduction was claimed for presentation (MIG-044). Null: never offered. Written once by public.claim_introduction(); never cleared.';

create table private.member_removals (
  id          uuid default gen_random_uuid() not null,
  removed_at  timestamp with time zone default now() not null,
  removed_by  uuid,
  user_sha256 text not null,
  outcome     jsonb not null,
  constraint member_removals_pkey primary key (id),
  constraint member_removals_user_hash check (user_sha256 ~ '^[0-9a-f]{64}$'::text)
);
alter table private.member_removals enable row level security;
comment on table private.member_removals is
  'One row per removed member (MIG-059). No name or email and no foreign key to people: a SHA-256 of the former account id, the administrator who removed it, and counts of what was deleted, detached, released and anonymised.';

-- Catalog: artists, venues, releases, slugs and search
-- ----------------------------------------------------
-- Artists and venues have stable ids; entity_slugs keeps every slug ever issued so an old link keeps resolving; venue aliases support controlled
-- consolidation; artist_identity_decisions records administrator decisions about Spotify identities (only the API roles are policed by the guard).
-- Refs: MIG-029, MIG-030, MIG-036, MIG-041, MIG-043, MIG-052, MIG-053, SEC-026, B-91.

create table public.artists (
  id                    uuid default gen_random_uuid() not null,
  artist_name           text not null,
  spotify_id            text,
  spotify_url           text,
  image_url             text,
  genres                text[],
  popularity            integer,
  followers_count       integer,
  last_checked          timestamp with time zone default now(),
  created_at            timestamp with time zone default now(),
  created_by            text,
  is_active             boolean default true,
  disambiguation        text,
  slug                  text not null,
  apple_music_artist_id text,
  apple_music_url       text,
  constraint artists_apple_music_artist_id_key unique (apple_music_artist_id),
  constraint artists_slug_key unique (slug),
  constraint artists_spotify_id_key unique (spotify_id),
  constraint artists_pkey primary key (id),
  constraint artists_apple_music_id_format check ((apple_music_artist_id is null) or (apple_music_artist_id ~ '^[1-9][0-9]{0,14}$'::text)),
  constraint artists_apple_music_pair check ((apple_music_artist_id is null) = (apple_music_url is null)),
  constraint artists_apple_music_url_format check ((apple_music_url is null) or (apple_music_url ~ '^https://music\.apple\.com/[a-z]{2}/artist/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}$'::text)),
  constraint artists_apple_music_url_matches_id check ((apple_music_url is null) or ("substring"(apple_music_url, '([0-9]+)$'::text) = apple_music_artist_id)),
  constraint artists_disambiguation_length check (disambiguation is null or char_length(btrim(disambiguation)) between 1 and 80),
  constraint artists_image_url_trusted check ((image_url is null) or ((char_length(image_url) <= 2048) and ((image_url ~* '^https://i\.scdn\.co/[^[:space:]]*$'::text) or (image_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'::text)))),
  constraint artists_name_length check (char_length(btrim(artist_name)) between 1 and 200),
  constraint artists_spotify_id_format check ((spotify_id is null) or (spotify_id ~ '^[A-Za-z0-9]{22}$'::text)),
  constraint artists_spotify_url_format check ((spotify_url is null) or (spotify_url ~ '^https://open\.spotify\.com/artist/[A-Za-z0-9]{22}$'::text)),
  constraint artists_tracking_requires_spotify check ((is_active is not true) or (spotify_id is not null))
);
alter table public.artists enable row level security;
comment on column public.artists.spotify_id is
  'Optional Spotify artist ID. NULL for identities without a Spotify profile (local and supporting acts).';
comment on column public.artists.is_active is
  'Release tracking (Music page, cron). Independent of the identity; requires a Spotify ID.';
comment on column public.artists.disambiguation is
  'Optional short note that tells apart identities with the same name (for example a city). Never used for matching.';
comment on column public.artists.slug is
  'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';
comment on column public.artists.apple_music_artist_id is
  'Optional Apple Music artist ID (MIG-050). Independent of spotify_id. Written only by public.set_artist_apple_music and public.link_artists_apple_music (administrators).';
comment on column public.artists.apple_music_url is
  'Apple Music artist profile URL, https://music.apple.com/<storefront>/artist/[<slug>/]<id>, ending with apple_music_artist_id (MIG-050).';

create table public.artist_identity_decisions (
  id           uuid default gen_random_uuid() not null,
  created_at   timestamp with time zone default now() not null,
  decided_by   uuid,
  decided_role text not null,
  decision     text not null,
  spotify_id   text not null,
  artist_id    uuid,
  candidates   jsonb not null,
  status       text not null,
  reviewed_by  uuid,
  reviewed_at  timestamp with time zone,
  review_note  text,
  constraint artist_identity_decisions_pkey primary key (id),
  constraint artist_identity_decisions_candidates check (jsonb_typeof(candidates) = 'array' and jsonb_array_length(candidates) between 1 and 50),
  constraint artist_identity_decisions_decision check (decision in ('separate', 'link')),
  constraint artist_identity_decisions_link_is_admin check ((decision <> 'link'::text) or ((decided_role = 'administrator'::text) and (status = 'linked'::text))),
  constraint artist_identity_decisions_note_length check ((review_note is null) or (char_length(review_note) <= 500)),
  constraint artist_identity_decisions_open_is_unreviewed check ((status = 'open'::text) = (reviewed_at is null)),
  constraint artist_identity_decisions_role check (decided_role in ('member', 'administrator')),
  constraint artist_identity_decisions_spotify_id check (spotify_id ~ '^[A-Za-z0-9]{22}$'::text),
  constraint artist_identity_decisions_status check (status in ('open', 'confirmed_separate', 'linked', 'consolidated', 'dismissed'))
);
alter table public.artist_identity_decisions enable row level security;
comment on table public.artist_identity_decisions is
  'A person''s explicit choice about a possibly matching artist (MIG-053, B-91). Append-only; the candidates snapshot is what they saw. Written only by public.create_artist_with_decision (service role) and public.link_artist_spotify; read only through public.list_artist_identity_decisions (administrators).';

create table public.venues (
  id         uuid default gen_random_uuid() not null,
  name       text not null,
  city       text not null,
  address    text,
  image_url  text,
  created_at timestamp with time zone default now() not null,
  slug       text not null,
  constraint venues_slug_key unique (slug),
  constraint venues_pkey primary key (id),
  constraint venues_address_length check (address is null or char_length(btrim(address)) between 1 and 200),
  constraint venues_city_length check (char_length(btrim(city)) between 1 and 100),
  constraint venues_image_url_trusted check ((image_url is null) or ((char_length(image_url) <= 2048) and (image_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'::text))),
  constraint venues_name_length check (char_length(btrim(name)) between 1 and 200)
);
alter table public.venues enable row level security;
comment on table public.venues is
  'Stable venue identities. Names are not unique; shows keep their own venue and city text as historical record.';
comment on column public.venues.slug is
  'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';

create table public.venue_aliases (
  id         uuid default gen_random_uuid() not null,
  venue_id   uuid not null,
  alias      text not null,
  alias_key  text not null,
  created_at timestamp with time zone default now() not null,
  constraint venue_aliases_one_per_venue unique (venue_id, alias_key),
  constraint venue_aliases_pkey primary key (id),
  constraint venue_aliases_alias_length check (char_length(btrim(alias)) between 1 and 200 and alias = btrim(alias)),
  constraint venue_aliases_key_present check (char_length(alias_key) between 1 and 400)
);
alter table public.venue_aliases enable row level security;
comment on table public.venue_aliases is
  'MAINT-22 (MIG-052): alternative names of one canonical venue. Written only by add_venue_alias, remove_venue_alias and merge_venues.';

-- Every slug ever issued stays, so an old link keeps resolving to the entity it was issued to.
create table public.entity_slugs (
  entity_type text not null,
  slug        text not null,
  entity_id   uuid not null,
  created_at  timestamp with time zone default now() not null,
  constraint entity_slugs_pkey primary key (entity_type, slug),
  constraint entity_slugs_format check (char_length(slug) between 1 and 100 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint entity_slugs_type check (entity_type in ('artist', 'venue', 'show', 'group'))
);
alter table public.entity_slugs enable row level security;
comment on table public.entity_slugs is
  'Every readable slug ever issued (MIG-043). A slug stays reserved to its first entity, also after deletion.';

create table public.releases (
  id               uuid default gen_random_uuid() not null,
  artist_id        uuid,
  spotify_id       text not null,
  name             text not null,
  release_type     text,
  release_date     date not null,
  spotify_url      text,
  image_url        text,
  total_tracks     integer,
  external_urls    jsonb,
  created_at       timestamp with time zone default now(),
  artists          jsonb,
  apple_music_id   text,
  apple_music_url  text,
  apple_music_kind text,
  constraint releases_spotify_id_key unique (spotify_id),
  constraint releases_pkey primary key (id),
  constraint releases_apple_music_complete check (((apple_music_id is null) = (apple_music_url is null)) and ((apple_music_id is null) = (apple_music_kind is null))),
  constraint releases_apple_music_id_format check ((apple_music_id is null) or (apple_music_id ~ '^[1-9][0-9]{0,14}$'::text)),
  constraint releases_apple_music_kind_check check ((apple_music_kind is null) or (apple_music_kind in ('album', 'song'))),
  constraint releases_apple_music_url_matches check ((apple_music_url is null) or ((apple_music_kind = 'album'::text) and (apple_music_url ~ '^https://music\.apple\.com/[a-z]{2}/album/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}$'::text) and ("substring"(apple_music_url, '([0-9]+)$'::text) = apple_music_id)) or ((apple_music_kind = 'song'::text) and (apple_music_url ~ '^https://music\.apple\.com/[a-z]{2}/album/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}\?i=[0-9]{1,15}$'::text) and ("substring"(apple_music_url, 'i=([0-9]+)$'::text) = apple_music_id))),
  constraint releases_release_type_check check (release_type in ('album', 'single', 'compilation', 'ep'))
);
alter table public.releases enable row level security;
comment on column public.releases.artists is
  'Array of all artists who contributed to this release, stored as JSON';
comment on column public.releases.apple_music_id is
  'Optional Apple Music identifier of the same release (MIG-051): a collection id for an album, single or EP, a track id for a song. Spotify stays the source of the release.';
comment on column public.releases.apple_music_url is
  'Apple Music link for apple_music_id: https://music.apple.com/<sf>/album/[<slug>/]<id>, or for a song the album link with ?i=<id> (MIG-051).';
comment on column public.releases.apple_music_kind is
  'album or song: what apple_music_id identifies (MIG-051).';

-- Shows: lineups, series, RSVPs, tickets, expenses and merchandise
-- ----------------------------------------------------------------
-- Shows keep the V1 columns; user_id is the V2 owner of per-member rows and legacy_user_name the V1 display-name identity (at least one is
-- present). The relational lineup has stable entry ids; event groups are show_series. A member's ticket record is split in two: show_ticket_status
-- is readable by members, show_ticket_private only by its owner, and neither references RSVPs or expenses.
-- Refs: MIG-021 to MIG-025, MIG-028, MIG-034, MIG-038, MIG-047, DEC-096, DEC-097, DEC-126, DEC-127, DEC-129, DEC-130.

create table public.shows (
  id                uuid default gen_random_uuid() not null,
  title             text not null,
  date_time         timestamp with time zone not null,
  venue             text not null,
  ticket_url        text,
  notes             text,
  created_at        timestamp with time zone default now(),
  time_local        text not null,
  city              text default 'Boston'::text not null,
  spotify_url       text,
  apple_music_url   text,
  google_photos_url text,
  poster_url        text,
  show_artists      jsonb default '[]'::jsonb,
  ticket_provider   text,
  series_id         uuid,
  venue_id          uuid,
  lineup_revision   integer default 0 not null,
  slug              text not null,
  constraint shows_slug_key unique (slug),
  constraint shows_pkey primary key (id),
  constraint shows_ticket_provider_format check ((ticket_provider is null) or (ticket_provider ~ '^[a-z][a-z0-9_]{0,31}$'::text))
);
alter table public.shows enable row level security;
comment on column public.shows.poster_url is
  'URL to the show poster image stored in Vercel Blob storage';
comment on column public.shows.ticket_provider is
  'Key of the show''s official ticketing provider (application registry, lib/ticket-providers.ts); NULL means unspecified.';
comment on column public.shows.series_id is
  'The one series this show belongs to, assigned manually; NULL means none. Deleting the series sets it to NULL.';
comment on column public.shows.venue_id is
  'The venue identity, when known. shows.venue and shows.city remain the text as entered at the time.';
comment on column public.shows.lineup_revision is
  'Increases on every change to the lineup. A save that changes the lineup must name the current value.';
comment on column public.shows.slug is
  'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';

create table public.show_lineup (
  show_id        uuid not null,
  slot           smallint not null,
  billed_name    text not null,
  billing        text,
  artist_id      uuid,
  id             uuid default gen_random_uuid() not null,
  added_revision integer default 0 not null,
  constraint show_lineup_show_id_id_key unique (show_id, id),
  constraint show_lineup_show_slot_key unique (show_id, slot) deferrable initially deferred,
  constraint show_lineup_pkey primary key (id),
  constraint show_lineup_billed_name_length check (char_length(btrim(billed_name)) between 1 and 500),
  constraint show_lineup_billing_check check ((billing is null) or (billing in ('Headliner', 'Support', 'Local'))),
  constraint show_lineup_slot_range check (slot between 0 and 199)
);
alter table public.show_lineup enable row level security;
comment on table public.show_lineup is
  'One row per entry of shows.show_artists (slot = array index): the billed name as written, the billing position and, when known, the artist identity. artist_id NULL means unresolved.';
comment on column public.show_lineup.billing is
  'Headliner, Support or Local. NULL only for a historical entry whose stored position was none of these.';
comment on column public.show_lineup.id is
  'Stable identity of this lineup entry. Reordering, billing, spelling corrections and artist linking keep it.';
comment on column public.show_lineup.added_revision is
  'shows.lineup_revision at which the entry was added; 0 for entries that existed before revisions.';

create table public.show_series (
  id          uuid default gen_random_uuid() not null,
  name        text not null,
  description text,
  artwork_url text,
  created_at  timestamp with time zone default now() not null,
  type        text,
  slug        text not null,
  constraint show_series_slug_key unique (slug),
  constraint show_series_pkey primary key (id),
  constraint show_series_artwork_trusted check ((artwork_url is null) or ((char_length(artwork_url) <= 2048) and (artwork_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'::text))),
  constraint show_series_description_length check ((description is null) or (char_length(description) <= 2000)),
  constraint show_series_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint show_series_type_check check (type in ('tour', 'festival', 'other'))
);
alter table public.show_series enable row level security;
comment on table public.show_series is
  'A manually managed grouping of related shows. Display and navigation only: every show keeps its own records and counts on its own.';
comment on column public.show_series.artwork_url is
  'Optional artwork in this application''s Blob store (same trust rule as profile photos). Show posters are never replaced by it.';
comment on column public.show_series.type is
  'Member-selected group classification. NULL represents an unclassified group.';
comment on column public.show_series.slug is
  'Readable address (MIG-043). Assigned by trigger; earlier slugs in public.entity_slugs.';

create table public.rsvps (
  show_id    uuid not null,
  name       text,
  status     text,
  updated_at timestamp with time zone default now(),
  id         uuid default gen_random_uuid() not null,
  user_id    uuid,
  constraint rsvps_show_id_name_key unique (show_id, name),
  constraint rsvps_show_id_user_id_key unique (show_id, user_id),
  constraint rsvps_pkey primary key (id),
  constraint rsvps_identity_present check ((name is not null) or (user_id is not null)),
  constraint rsvps_status_check check (status in ('going', 'maybe', 'not_going'))
);
alter table public.rsvps enable row level security;

create table public.show_ticket_status (
  show_id uuid not null,
  user_id uuid not null,
  status  text not null,
  constraint show_ticket_status_pkey primary key (show_id, user_id),
  constraint show_ticket_status_status_check check (status in ('not_yet', 'secured'))
);
alter table public.show_ticket_status enable row level security;
comment on table public.show_ticket_status is
  'Community-readable ticket status per member and show. Absent row = unspecified. Nothing private belongs here.';

create table public.show_ticket_private (
  show_id           uuid not null,
  user_id           uuid not null,
  question_state    text not null,
  provider_override text,
  access_method     text,
  created_at        timestamp with time zone default now() not null,
  updated_at        timestamp with time zone default now() not null,
  constraint show_ticket_private_pkey primary key (show_id, user_id),
  constraint show_ticket_private_access_check check ((access_method is null) or (access_method in ('email', 'physical', 'guest_list', 'other'))),
  constraint show_ticket_private_one_source check ((provider_override is null) or (access_method is null)),
  constraint show_ticket_private_provider_format check ((provider_override is null) or (provider_override ~ '^[a-z][a-z0-9_]{0,31}$'::text)),
  constraint show_ticket_private_question_check check (question_state in ('answered', 'dismissed', 'reopened'))
);
alter table public.show_ticket_private enable row level security;
comment on table public.show_ticket_private is
  'Owner-only ticket details and the one-time question state. A row means the question is resolved.';

create table public.show_costs (
  id               uuid default gen_random_uuid() not null,
  show_id          uuid not null,
  legacy_user_name text,
  category         public.cost_category not null,
  amount_minor     integer not null,
  currency         character(3) default 'USD'::bpchar not null,
  note             text,
  created_at       timestamp with time zone default now(),
  updated_at       timestamp with time zone default now(),
  user_id          uuid,
  constraint show_costs_pkey primary key (id),
  constraint show_costs_amount_minor_check check (amount_minor > 0),
  constraint show_costs_identity_present check ((legacy_user_name is not null) or (user_id is not null))
);
alter table public.show_costs enable row level security;

create table public.merch_items (
  id                   uuid default gen_random_uuid() not null,
  legacy_user_name     text,
  artist_name          text not null,
  artist_id            uuid,
  show_id              uuid,
  name                 text not null,
  category             public.merch_category default 'other'::public.merch_category not null,
  variant              text,
  quantity             integer default 1 not null,
  condition            public.merch_condition default 'new'::public.merch_condition,
  purchase_date        date,
  purchase_price_minor integer,
  currency             character(3) default 'USD'::bpchar not null,
  purchase_source      public.purchase_source,
  is_signed            boolean default false not null,
  is_limited_edition   boolean default false not null,
  is_custom            boolean default false not null,
  notes                text,
  created_at           timestamp with time zone default now(),
  updated_at           timestamp with time zone default now(),
  user_id              uuid,
  constraint merch_items_pkey primary key (id),
  constraint merch_items_identity_present check ((legacy_user_name is not null) or (user_id is not null)),
  constraint merch_items_purchase_price_minor_check check ((purchase_price_minor is null) or (purchase_price_minor >= 0)),
  constraint merch_items_quantity_check check (quantity > 0)
);
alter table public.merch_items enable row level security;

create table public.merch_item_images (
  id            uuid default gen_random_uuid() not null,
  merch_item_id uuid not null,
  image_url     text not null,
  display_order integer default 0 not null,
  created_at    timestamp with time zone default now(),
  constraint merch_item_images_pkey primary key (id)
);
alter table public.merch_item_images enable row level security;

create table public.user_artists (
  legacy_user_name text,
  artist_id        uuid not null,
  added_at         timestamp with time zone default now(),
  id               uuid default gen_random_uuid() not null,
  user_id          uuid,
  constraint user_artists_legacy_user_name_artist_id_key unique (legacy_user_name, artist_id),
  constraint user_artists_user_id_artist_id_key unique (user_id, artist_id),
  constraint user_artists_pkey primary key (id),
  constraint user_artists_identity_present check ((legacy_user_name is not null) or (user_id is not null))
);
alter table public.user_artists enable row level security;

-- Attendance: artist attendance selections and review state
-- ---------------------------------------------------------
-- Artist attendance for past shows: the selections a member made per lineup entry and the review state behind the review indicator.
-- Refs: MIG-035, B-81.

create table public.show_attendance_entries (
  user_id  uuid not null,
  show_id  uuid not null,
  entry_id uuid not null,
  constraint show_attendance_entries_pkey primary key (user_id, show_id, entry_id)
);
alter table public.show_attendance_entries enable row level security;

create table public.show_attendance_selections (
  user_id           uuid not null,
  show_id           uuid not null,
  reviewed_revision integer not null,
  updated_at        timestamp with time zone default now() not null,
  constraint show_attendance_selections_pkey primary key (user_id, show_id)
);
alter table public.show_attendance_selections enable row level security;
comment on table public.show_attendance_selections is
  'Customized artist attendance. No row means every artist on the lineup, including ones added later.';
comment on column public.show_attendance_selections.reviewed_revision is
  'shows.lineup_revision when the member last saved; entries added later are marked as new.';

create table public.member_attendance_state (
  user_id uuid not null,
  version bigint default 0 not null,
  constraint member_attendance_state_pkey primary key (user_id)
);
alter table public.member_attendance_state enable row level security;

-- Badges: awards, secret badges, the evaluation epoch and historical reconciliation
-- ---------------------------------------------------------------------------------
-- Earned awards, secret badge definitions and the private input epoch that fences award writers against changing inputs. badge_archive keeps
-- the double-counted awards the historical reconciliation moved out of the active collection; legacy_reconciliations marks the identities
-- already reconciled. Refs: MIG-019, MIG-031, MIG-035, MIG-040, MIG-048, MIG-049, MIG-055, B-22, B-90.

create table public.user_badges (
  legacy_user_name text,
  badge_key        text not null,
  unlocked_at      timestamp with time zone default now() not null,
  metadata         jsonb,
  scope_year       integer,
  user_id          uuid,
  constraint user_badges_identity_present check ((legacy_user_name is not null) or (user_id is not null))
);
alter table public.user_badges enable row level security;

create table public.secret_badge_definitions (
  id               uuid default gen_random_uuid() not null,
  key              text not null,
  spotify_id       text not null,
  name             text not null,
  description      text not null,
  image_url        text,
  created_at       timestamp with time zone default now() not null,
  scope            text default 'lifetime'::text not null,
  archived_at      timestamp with time zone,
  first_awarded_at timestamp with time zone,
  revoked_at       timestamp with time zone,
  revoked_reason   text,
  constraint secret_badge_definitions_key_key unique (key),
  constraint secret_badge_definitions_spotify_id_key unique (spotify_id),
  constraint secret_badge_definitions_pkey primary key (id),
  constraint secret_badge_definitions_revoked_archived check ((revoked_at is null) or (archived_at is not null)),
  constraint secret_badge_definitions_revoked_reason check ( (revoked_at is null) = (revoked_reason is null) and (revoked_reason is null or char_length(btrim(revoked_reason)) between 3 and 300))
);
alter table public.secret_badge_definitions enable row level security;
comment on column public.secret_badge_definitions.archived_at is
  'Set while archived: no new awards for the key or its merch twin; earned awards stay visible (MIG-040).';
comment on column public.secret_badge_definitions.first_awarded_at is
  'When the key or its merch twin was first awarded. Never cleared: artist and scope stay locked (MIG-040).';
comment on column public.secret_badge_definitions.revoked_at is
  'Set when an administrator revoked every award of this badge (MIG-048). Permanent: the badge stays archived and can never be awarded again.';
comment on column public.secret_badge_definitions.revoked_reason is
  'The administrator''s reason for the revocation, kept for the audit record (MIG-048).';

create table private.badge_archive (
  id              uuid default gen_random_uuid() not null,
  user_id         uuid,
  badge_key       text not null,
  scope_year      integer,
  snapshot        jsonb not null,
  snapshot_sha256 text not null,
  reason          text not null,
  identity_ids    uuid[] not null,
  archived_at     timestamp with time zone default now() not null,
  constraint badge_archive_pkey primary key (id),
  constraint badge_archive_counting_key check (private.counting_dependent_badge(badge_key)),
  constraint badge_archive_identity_ids_check check (cardinality(identity_ids) > 0),
  constraint badge_archive_reason_check check (reason = 'double_count'::text),
  constraint badge_archive_snapshot_sha256_check check (snapshot_sha256 ~ '^[0-9a-f]{64}$'::text)
);
alter table private.badge_archive enable row level security;
comment on table private.badge_archive is
  'MIG-055: awards earned only through a double count, removed from the active collection by public.archive_double_counted_badges (B-90 requirement 6). Append-only: never updated or deleted, except that deleting the account clears user_id.';

create table private.badge_input_epoch (
  singleton boolean default true not null,
  epoch     bigint default 0 not null,
  constraint badge_input_epoch_pkey primary key (singleton),
  constraint badge_input_epoch_singleton_check check (singleton)
);
alter table private.badge_input_epoch enable row level security;

create table private.legacy_reconciliations (
  user_id            uuid not null,
  legacy_identity_id uuid not null,
  reconciled_at      timestamp with time zone default now() not null,
  constraint legacy_reconciliations_pkey primary key (user_id, legacy_identity_id)
);
alter table private.legacy_reconciliations enable row level security;
comment on table private.legacy_reconciliations is
  'MIG-055: a member''s achievements have been brought up to date with this claimed identity. Written only by public.mark_legacy_reconciled.';

-- Discord bot tables (V1-compatible) and RSVP synchronization (retired)
-- ---------------------------------------------------------------------
-- The Discord bot's tables as in V1, without V1's production guild and channel defaults, so a row created in V2 cannot target the production
-- server. Discord RSVP synchronization is retired: its two functions remain and do nothing. Refs: MIG-054, DEC-352, G-07a.

create table public.discord_annual_posts (
  id         uuid default gen_random_uuid() not null,
  event_key  text not null,
  event_year integer not null,
  guild_id   text not null,
  channel_id text not null,
  posted_at  timestamp with time zone default now() not null,
  constraint discord_annual_posts_event_key_event_year_channel_id_key unique (event_key, event_year, channel_id),
  constraint discord_annual_posts_pkey primary key (id)
);
alter table public.discord_annual_posts enable row level security;

-- V1 defaults (production guild and channel ids) are deliberately absent.
create table public.discord_artist_follows (
  id                             uuid default gen_random_uuid() not null,
  guild_id                       text,
  channel_id                     text,
  artist_id                      uuid not null,
  latest_posted_release_spotify_id text,
  latest_posted_release_date     date,
  is_paused                      boolean default false,
  notify_types                   text[] default array['album'::text, 'single'::text],
  inserted_at                    timestamp with time zone default now(),
  constraint discord_artist_follows_guild_id_channel_id_artist_id_key unique (guild_id, channel_id, artist_id),
  constraint discord_artist_follows_pkey primary key (id)
);
alter table public.discord_artist_follows enable row level security;

create table public.discord_release_posts (
  id                 uuid default gen_random_uuid() not null,
  guild_id           text not null,
  channel_id         text not null,
  release_spotify_id text not null,
  release_id         uuid,
  posted_at          timestamp with time zone default now() not null,
  constraint discord_release_posts_guild_id_channel_id_release_spotify_i_key unique (guild_id, channel_id, release_spotify_id),
  constraint discord_release_posts_pkey primary key (id)
);
alter table public.discord_release_posts enable row level security;

create table public.discord_rsvps (
  show_id            uuid not null,
  discord_user_id    text not null,
  discord_guild_id   text not null,
  discord_channel_id text,
  discord_message_id text,
  status             text not null,
  updated_at         timestamp with time zone default now(),
  created_at         timestamp with time zone default now(),
  constraint discord_rsvps_pkey primary key (show_id, discord_user_id, discord_guild_id),
  constraint discord_rsvps_status_check check (status in ('going', 'maybe', 'not_going'))
);
alter table public.discord_rsvps enable row level security;
comment on table public.discord_rsvps is
  'Historical Discord RSVPs, preserved. The Discord RSVP bot is retired (DEC-352) and nothing synchronizes this table into public.rsvps (MIG-054). Read-only for the service role.';

create table public.discord_user_mapping (
  discord_user_id  text not null,
  user_name        text,
  discord_username text not null,
  discord_guild_id text,
  created_at       timestamp with time zone default now(),
  updated_at       timestamp with time zone default now(),
  constraint discord_user_mapping_pkey primary key (discord_user_id)
);
alter table public.discord_user_mapping enable row level security;
comment on table public.discord_user_mapping is
  'Historical Discord id to member-name mapping, preserved and never converted to account ids (ANO-005). Read-only for the service role (MIG-054).';

create table public.presale_guild_settings (
  guild_id      text not null,
  role_id       text not null,
  timezone      text default 'America/New_York'::text not null,
  configured_by text not null,
  created_at    timestamp with time zone default now() not null,
  updated_at    timestamp with time zone default now() not null,
  constraint presale_guild_settings_pkey primary key (guild_id)
);
alter table public.presale_guild_settings enable row level security;

create table public.presale_reminder_subscribers (
  reminder_id   uuid not null,
  user_id       text not null,
  subscribed_at timestamp with time zone default now() not null,
  constraint presale_reminder_subscribers_pkey primary key (reminder_id, user_id)
);
alter table public.presale_reminder_subscribers enable row level security;

create table public.presale_reminders (
  id                      uuid default gen_random_uuid() not null,
  code                    text not null,
  guild_id                text not null,
  channel_id              text not null,
  created_by              text not null,
  description             text not null,
  remind_at               timestamp with time zone not null,
  timezone                text not null,
  role_id                 text,
  status                  text default 'pending'::text not null,
  attempts                integer default 0 not null,
  next_attempt_at         timestamp with time zone,
  claimed_at              timestamp with time zone,
  sent_at                 timestamp with time zone,
  last_error              text,
  created_at              timestamp with time zone default now() not null,
  announcement_message_id text,
  event_at                timestamp with time zone not null,
  presale_code            text,
  display_id              integer not null,
  constraint presale_reminders_code_key unique (code),
  constraint presale_reminders_pkey primary key (id),
  constraint presale_reminders_attempts_check check (attempts >= 0),
  constraint presale_reminders_code_check check (code ~ '^[a-f0-9]{8}$'::text),
  constraint presale_reminders_description_check check ((char_length(description) >= 1) and (char_length(description) <= 200)),
  constraint presale_reminders_status_check check (status in ('pending', 'sending', 'sent', 'cancelled', 'failed'))
);
alter table public.presale_reminders enable row level security;

-- Administrative audit log
-- ------------------------
-- The administrative audit log: one event per transaction, with its changes, written by triggers and the audit helpers and readable only through
-- the administrator functions. Refs: MIG-039, MIG-048, MIG-050.

create table private.audit_events (
  id             bigint generated always as identity not null,
  occurred_at    timestamp with time zone default now() not null,
  tx             xid8 default pg_current_xact_id() not null,
  actor_kind     text not null,
  actor_id       uuid,
  actor_name     text,
  actor_username text,
  actor_is_admin boolean default false not null,
  summary        jsonb,
  constraint audit_events_pkey primary key (id),
  constraint audit_events_actor_kind check (actor_kind in ('member', 'system', 'operator', 'migration'))
);
alter table private.audit_events enable row level security;
comment on table private.audit_events is
  'One audited transaction. No foreign key to people, so history survives account deletion.';

create table private.audit_changes (
  id            bigint generated always as identity not null,
  event_id      bigint not null,
  entity_type   text not null,
  entity_id     uuid not null,
  entity_label  text not null,
  entity_detail text,
  operation     text not null,
  changes       jsonb not null,
  replaced      jsonb,
  constraint audit_changes_one_per_record unique (event_id, entity_type, entity_id),
  constraint audit_changes_pkey primary key (id),
  constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist', 'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching')),
  constraint audit_changes_operation check (operation in ('created', 'updated', 'deleted'))
);
alter table private.audit_changes enable row level security;
comment on table private.audit_changes is
  'One record affected by an audited transaction. No foreign key to it, so history survives deletion.';

-- Bulk show import
-- ----------------
-- Operation records of the administrative bulk show import: one import per operation, resumable, with posters recorded as they are stored.
-- Refs: MIG-045, MIG-046.

create table private.show_imports (
  id               uuid not null,
  created_by       uuid not null,
  created_at       timestamp with time zone default now() not null,
  batch_digest     text not null,
  show_count       integer not null,
  expected_posters text[] default '{}'::text[] not null,
  posters          jsonb default '{}'::jsonb not null,
  status           text default 'pending'::text not null,
  completed_at     timestamp with time zone,
  result           jsonb,
  approved_plan    jsonb,
  constraint show_imports_pkey primary key (id),
  constraint show_imports_digest check (batch_digest ~ '^[0-9a-f]{64}$'::text),
  constraint show_imports_expected check (cardinality(expected_posters) <= 100),
  constraint show_imports_show_count check (show_count between 1 and 100),
  constraint show_imports_status check (status in ('pending', 'completed'))
);
alter table private.show_imports enable row level security;
comment on table private.show_imports is
  'MAINT-17 bulk show import operations (MIG-045): idempotency, poster ownership and outcome. No API privileges.';

-- Apple Music: artist profiles, release links and the shared request budget
-- -------------------------------------------------------------------------
-- Optional Apple Music identities for artists, release links with automatic matching (off by default), and the shared request budget that
-- administrator and worker calls both draw on. Refs: MIG-050, MIG-051.

create table private.release_apple_music (
  release_id      uuid not null,
  link_method     text,
  search_disabled boolean default false not null,
  searched_at     timestamp with time zone,
  search_outcome  text,
  failures        integer default 0 not null,
  next_search_at  timestamp with time zone,
  claim_token     uuid,
  claimed_until   timestamp with time zone,
  changed_at      timestamp with time zone default now() not null,
  constraint release_apple_music_pkey primary key (release_id),
  constraint release_apple_music_failures check (failures >= 0),
  constraint release_apple_music_method check (link_method in ('automatic', 'manual')),
  constraint release_apple_music_outcome check (search_outcome in ('matched', 'unmatched', 'ambiguous', 'failed'))
);
alter table private.release_apple_music enable row level security;
comment on table private.release_apple_music is
  'MAINT-21 (MIG-051): per-release Apple Music matching state. No row means never searched. Written only by the MIG-051 functions.';

create table private.apple_music_release_matching (
  id           boolean default true not null,
  enabled      boolean default false not null,
  changed_at   timestamp with time zone,
  changed_by   uuid,
  worker_run   bigint,
  worker_until timestamp with time zone,
  constraint apple_music_release_matching_pkey primary key (id),
  constraint apple_music_release_matching_one check (id)
);
alter table private.apple_music_release_matching enable row level security;
comment on table private.apple_music_release_matching is
  'MAINT-21 (MIG-051): the administrator switch for automatic Apple Music release matching (off by default) and the one worker lease.';

create table private.apple_music_release_runs (
  id          bigint generated always as identity not null,
  trigger     text not null,
  started_by  uuid,
  started_at  timestamp with time zone default clock_timestamp() not null,
  finished_at timestamp with time zone,
  claimed     integer default 0 not null,
  linked      integer default 0 not null,
  unmatched   integer default 0 not null,
  ambiguous   integer default 0 not null,
  failed      integer default 0 not null,
  stale       integer default 0 not null,
  released    integer default 0 not null,
  requests    integer default 0 not null,
  stop_reason text,
  constraint apple_music_release_runs_pkey primary key (id),
  constraint apple_music_release_runs_stop check (stop_reason in ('done', 'time', 'budget', 'rate_limited', 'error')),
  constraint apple_music_release_runs_trigger check (trigger in ('scheduled', 'administrator'))
);
alter table private.apple_music_release_runs enable row level security;
comment on table private.apple_music_release_runs is
  'MAINT-21 (MIG-051): one row per Apple Music release matching run, counts only. Pruned after 60 days.';

create table private.apple_music_requests (
  id         bigint generated always as identity not null,
  kind       text not null,
  claimed_at timestamp with time zone default clock_timestamp() not null,
  constraint apple_music_requests_pkey primary key (id),
  constraint apple_music_requests_kind check (kind in ('interactive', 'bulk', 'background', 'penalty'))
);
alter table private.apple_music_requests enable row level security;
comment on table private.apple_music_requests is
  'Recent outbound Apple iTunes Search API requests (MIG-050), for the shared per-minute budget. Rows older than ten minutes are deleted by every claim.';

-- Deployment identity marker
-- --------------------------
-- At most one row, written once by the reviewed production setup step and then immutable: evidence about which deployment this database is, as
-- hashes, for the production import executor. Never a credential. Refs: MIG-060, BD-5.

create table private.deployment_identity (
  singleton          boolean default true not null,
  environment        text not null,
  project_ref_sha256 text not null,
  token_sha256       text not null,
  recorded_at        timestamp with time zone default now() not null,
  constraint deployment_identity_pkey primary key (singleton),
  constraint deployment_identity_environment check (environment in ('development', 'production')),
  constraint deployment_identity_project check (project_ref_sha256 ~ '^[0-9a-f]{64}$'::text),
  constraint deployment_identity_singleton check (singleton),
  constraint deployment_identity_token check (token_sha256 ~ '^[0-9a-f]{64}$'::text)
);
alter table private.deployment_identity enable row level security;
comment on table private.deployment_identity is
  'At most one row (MIG-060): which deployment this database is, as hashes (environment, project reference, owner token). Written once by the reviewed setup step; evidence for the production import executor, never a credential.';

-- ====================================================================================================================
-- Foreign keys
-- ====================================================================================================================
alter table public.profiles
  add constraint profiles_id_fkey foreign key (id) references auth.users(id) on delete cascade;
alter table public.profiles
  add constraint profiles_username_owned foreign key (username, id) references public.member_usernames(username, user_id);
alter table public.app_admins
  add constraint app_admins_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.invitations
  add constraint invitations_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.invitations
  add constraint invitations_used_by_fkey foreign key (used_by) references auth.users(id) on delete set null;
alter table public.legacy_identities
  add constraint legacy_identities_claimed_via_invitation_id_fkey foreign key (claimed_via_invitation_id) references public.invitations(id) on delete set null;
alter table public.legacy_identities
  add constraint legacy_identities_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.invitation_legacy_identities
  add constraint invitation_legacy_identities_approved_by_fkey foreign key (approved_by) references auth.users(id) on delete set null;
alter table public.invitation_legacy_identities
  add constraint invitation_legacy_identities_invitation_id_fkey foreign key (invitation_id) references public.invitations(id) on delete cascade;
alter table public.invitation_legacy_identities
  add constraint invitation_legacy_identities_legacy_identity_id_fkey foreign key (legacy_identity_id) references public.legacy_identities(id) on delete restrict;
alter table public.member_usernames
  add constraint member_usernames_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.member_preferences
  add constraint member_preferences_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.artist_identity_decisions
  add constraint artist_identity_decisions_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete set null;
alter table public.artist_identity_decisions
  add constraint artist_identity_decisions_decided_by_fkey foreign key (decided_by) references auth.users(id) on delete set null;
alter table public.artist_identity_decisions
  add constraint artist_identity_decisions_reviewed_by_fkey foreign key (reviewed_by) references auth.users(id) on delete set null;
alter table public.venue_aliases
  add constraint venue_aliases_venue_id_fkey foreign key (venue_id) references public.venues(id) on delete cascade;
alter table public.releases
  add constraint releases_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete cascade;
alter table public.shows
  add constraint shows_series_id_fkey foreign key (series_id) references public.show_series(id) on delete set null;
alter table public.shows
  add constraint shows_venue_id_fkey foreign key (venue_id) references public.venues(id) on delete restrict;
alter table public.show_lineup
  add constraint show_lineup_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete restrict;
alter table public.show_lineup
  add constraint show_lineup_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table public.rsvps
  add constraint rsvps_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table public.rsvps
  add constraint rsvps_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.show_ticket_status
  add constraint show_ticket_status_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table public.show_ticket_status
  add constraint show_ticket_status_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.show_ticket_private
  add constraint show_ticket_private_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table public.show_ticket_private
  add constraint show_ticket_private_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.show_costs
  add constraint show_costs_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table public.show_costs
  add constraint show_costs_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.merch_items
  add constraint merch_items_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete set null;
alter table public.merch_items
  add constraint merch_items_show_id_fkey foreign key (show_id) references public.shows(id) on delete set null;
alter table public.merch_items
  add constraint merch_items_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.merch_item_images
  add constraint merch_item_images_merch_item_id_fkey foreign key (merch_item_id) references public.merch_items(id) on delete cascade;
alter table public.user_artists
  add constraint user_artists_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete cascade;
alter table public.user_artists
  add constraint user_artists_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table public.show_attendance_entries
  add constraint show_attendance_entries_entry_fkey foreign key (show_id, entry_id) references public.show_lineup(show_id, id) on delete cascade;
alter table public.show_attendance_entries
  add constraint show_attendance_entries_selection_fkey foreign key (user_id, show_id) references public.show_attendance_selections(user_id, show_id) on delete cascade;
alter table public.show_attendance_selections
  add constraint show_attendance_selections_show_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table public.show_attendance_selections
  add constraint show_attendance_selections_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.member_attendance_state
  add constraint member_attendance_state_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.user_badges
  add constraint user_badges_user_id_fkey foreign key (user_id) references auth.users(id) on delete restrict;
alter table private.badge_archive
  add constraint badge_archive_user_id_fkey foreign key (user_id) references auth.users(id) on delete set null;
alter table private.legacy_reconciliations
  add constraint legacy_reconciliations_legacy_identity_id_fkey foreign key (legacy_identity_id) references public.legacy_identities(id) on delete cascade;
alter table private.legacy_reconciliations
  add constraint legacy_reconciliations_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.discord_artist_follows
  add constraint discord_artist_follows_artist_id_fkey foreign key (artist_id) references public.artists(id) on delete cascade;
alter table public.discord_release_posts
  add constraint discord_release_posts_release_id_fkey foreign key (release_id) references public.releases(id) on delete set null;
alter table public.discord_rsvps
  add constraint discord_rsvps_discord_user_id_fkey foreign key (discord_user_id) references public.discord_user_mapping(discord_user_id);
alter table public.discord_rsvps
  add constraint discord_rsvps_show_id_fkey foreign key (show_id) references public.shows(id) on delete cascade;
alter table public.presale_reminder_subscribers
  add constraint presale_reminder_subscribers_reminder_id_fkey foreign key (reminder_id) references public.presale_reminders(id) on delete cascade;
alter table private.audit_changes
  add constraint audit_changes_event_id_fkey foreign key (event_id) references private.audit_events(id);
alter table private.release_apple_music
  add constraint release_apple_music_release_id_fkey foreign key (release_id) references public.releases(id) on delete cascade;

-- ====================================================================================================================
-- Indexes
-- ====================================================================================================================
-- Access: registration policy, members, administrators and legacy identities
-- --------------------------------------------------------------------------
create index idx_invitations_used_by
  on public.invitations using btree (used_by);
create unique index invitations_one_open_per_email
  on public.invitations using btree (email) where ((used_at is null) and (revoked_at is null));
create index idx_legacy_identities_user_id
  on public.legacy_identities using btree (user_id);
create index idx_invitation_legacy_identities_identity
  on public.invitation_legacy_identities using btree (legacy_identity_id);

-- Catalog: artists, venues, releases, slugs and search
-- ----------------------------------------------------
create index idx_artists_active
  on public.artists using btree (is_active) where (is_active = true);
create index idx_artists_last_checked
  on public.artists using btree (last_checked);
create index idx_artists_name_lower
  on public.artists using btree (lower(artist_name));
create index artist_identity_decisions_artist
  on public.artist_identity_decisions using btree (artist_id) where (artist_id is not null);
create index artist_identity_decisions_status
  on public.artist_identity_decisions using btree (status, created_at desc);
create index idx_venues_name_lower
  on public.venues using btree (lower(name));
create index venue_aliases_key_idx
  on public.venue_aliases using btree (alias_key);
create index entity_slugs_entity_idx
  on public.entity_slugs using btree (entity_type, entity_id);
create index idx_releases_artist_id
  on public.releases using btree (artist_id);
create index idx_releases_release_date
  on public.releases using btree (release_date desc);
create index releases_artists_credits_idx
  on public.releases using gin (artists jsonb_path_ops);

-- Shows: lineups, series, RSVPs, tickets, expenses and merchandise
-- ----------------------------------------------------------------
create index idx_shows_artists_gin
  on public.shows using gin (show_artists);
create index idx_shows_date_city
  on public.shows using btree (date_time, city);
create index idx_shows_series_id
  on public.shows using btree (series_id, date_time) where (series_id is not null);
create index idx_shows_title_gin
  on public.shows using gin (to_tsvector('english'::regconfig, title));
create index idx_shows_upcoming
  on public.shows using btree (date_time);
create index idx_shows_venue_gin
  on public.shows using gin (to_tsvector('english'::regconfig, venue));
create index idx_shows_venue_id
  on public.shows using btree (venue_id, date_time) where (venue_id is not null);
create index idx_show_lineup_artist
  on public.show_lineup using btree (artist_id, show_id) where (artist_id is not null);
create index idx_rsvps_name_lower
  on public.rsvps using btree (lower(name));
create index idx_rsvps_show_id
  on public.rsvps using btree (show_id);
create index idx_rsvps_show_status
  on public.rsvps using btree (show_id, status);
create index idx_rsvps_user_id
  on public.rsvps using btree (user_id);
create index idx_show_ticket_status_user_id
  on public.show_ticket_status using btree (user_id);
create index idx_show_ticket_private_user_id
  on public.show_ticket_private using btree (user_id);
create index idx_show_costs_category
  on public.show_costs using btree (category);
create index idx_show_costs_legacy_user_name
  on public.show_costs using btree (legacy_user_name);
create index idx_show_costs_legacy_user_show
  on public.show_costs using btree (legacy_user_name, show_id);
create index idx_show_costs_show_id
  on public.show_costs using btree (show_id);
create index idx_show_costs_user_id
  on public.show_costs using btree (user_id);
create index idx_show_costs_user_show
  on public.show_costs using btree (user_id, show_id);
create index idx_merch_items_artist_id
  on public.merch_items using btree (artist_id);
create index idx_merch_items_category
  on public.merch_items using btree (category);
create index idx_merch_items_created_at
  on public.merch_items using btree (created_at desc);
create index idx_merch_items_legacy_user_artist
  on public.merch_items using btree (legacy_user_name, artist_name);
create index idx_merch_items_legacy_user_category
  on public.merch_items using btree (legacy_user_name, category);
create index idx_merch_items_legacy_user_name
  on public.merch_items using btree (legacy_user_name);
create index idx_merch_items_show_id
  on public.merch_items using btree (show_id);
create index idx_merch_items_signed
  on public.merch_items using btree (is_signed) where (is_signed = true);
create index idx_merch_items_user_artist
  on public.merch_items using btree (user_id, artist_name);
create index idx_merch_items_user_category
  on public.merch_items using btree (user_id, category);
create index idx_merch_items_user_id
  on public.merch_items using btree (user_id);
create index idx_merch_item_images_item_id
  on public.merch_item_images using btree (merch_item_id);
create index idx_user_artists_artist_id
  on public.user_artists using btree (artist_id);
create index idx_user_artists_legacy_user_name
  on public.user_artists using btree (legacy_user_name);
create index idx_user_artists_user_id
  on public.user_artists using btree (user_id);

-- Attendance: artist attendance selections and review state
-- ---------------------------------------------------------
create index idx_attendance_entries_entry
  on public.show_attendance_entries using btree (show_id, entry_id);
create index idx_attendance_selections_show
  on public.show_attendance_selections using btree (show_id);

-- Badges: awards, secret badges, the evaluation epoch and historical reconciliation
-- ---------------------------------------------------------------------------------
create index idx_user_badges_badge_key
  on public.user_badges using btree (badge_key);
create index idx_user_badges_legacy_user_name
  on public.user_badges using btree (legacy_user_name);
create index idx_user_badges_legacy_user_scope
  on public.user_badges using btree (legacy_user_name, scope_year);
create index idx_user_badges_unlocked_at
  on public.user_badges using btree (unlocked_at desc);
create index idx_user_badges_user_id
  on public.user_badges using btree (user_id);
create index idx_user_badges_user_scope
  on public.user_badges using btree (user_id, scope_year);
create unique index uq_user_badges_legacy_scoped
  on public.user_badges using btree (legacy_user_name, badge_key, coalesce(scope_year, 0));
create unique index uq_user_badges_scoped
  on public.user_badges using btree (user_id, badge_key, coalesce(scope_year, 0));

-- Discord bot tables (V1-compatible) and RSVP synchronization (retired)
-- ---------------------------------------------------------------------
create index idx_dap_channel
  on public.discord_annual_posts using btree (guild_id, channel_id);
create index idx_dap_event_year
  on public.discord_annual_posts using btree (event_key, event_year);
create index idx_daf_artist
  on public.discord_artist_follows using btree (artist_id);
create index idx_daf_guild_channel
  on public.discord_artist_follows using btree (guild_id, channel_id);
create index idx_daf_paused
  on public.discord_artist_follows using btree (is_paused) where (is_paused = false);
create index discord_release_posts_release_id_idx
  on public.discord_release_posts using btree (release_id);
create index idx_drp_channel
  on public.discord_release_posts using btree (guild_id, channel_id);
create index idx_drp_spotify_release
  on public.discord_release_posts using btree (release_spotify_id);
create index idx_discord_rsvps_guild_id
  on public.discord_rsvps using btree (discord_guild_id);
create index idx_discord_rsvps_show_id
  on public.discord_rsvps using btree (show_id);
create index idx_discord_rsvps_status
  on public.discord_rsvps using btree (status);
create index idx_discord_rsvps_updated_at
  on public.discord_rsvps using btree (updated_at);
create index idx_discord_rsvps_user_id
  on public.discord_rsvps using btree (discord_user_id);
create index idx_discord_user_mapping_guild_id
  on public.discord_user_mapping using btree (discord_guild_id);
create index idx_discord_user_mapping_user_name
  on public.discord_user_mapping using btree (user_name);
create index presale_reminder_subscribers_user_idx
  on public.presale_reminder_subscribers using btree (user_id, subscribed_at);
create index presale_reminders_due_idx
  on public.presale_reminders using btree (status, remind_at, next_attempt_at);
create unique index presale_reminders_guild_display_id_idx
  on public.presale_reminders using btree (guild_id, display_id);
create index presale_reminders_guild_idx
  on public.presale_reminders using btree (guild_id, status, remind_at);

-- Administrative audit log
-- ------------------------
create index audit_events_newest
  on private.audit_events using btree (occurred_at desc, id desc);
create index audit_changes_entity
  on private.audit_changes using btree (entity_id);

-- Bulk show import
-- ----------------
create unique index show_imports_one_completed_batch
  on private.show_imports using btree (batch_digest) where (status = 'completed'::text);
create index show_imports_owner
  on private.show_imports using btree (created_by, created_at desc);

-- Apple Music: artist profiles, release links and the shared request budget
-- -------------------------------------------------------------------------
create index release_apple_music_next
  on private.release_apple_music using btree (next_search_at);
create index apple_music_release_runs_started
  on private.apple_music_release_runs using btree (started_at desc);
create index apple_music_requests_claimed
  on private.apple_music_requests using btree (claimed_at);

-- ====================================================================================================================
-- Fail closed until the security file
-- ====================================================================================================================
-- Objects created in a schema receive the platform's default privileges: on a hosted project the API roles get TRUNCATE, REFERENCES and TRIGGER on every
-- table, on a local stack every privilege on tables, sequences and functions, and PUBLIC may execute any function. Row-level security does not restrict TRUNCATE,
-- REFERENCES or TRIGGER and the service role bypasses it, so an installation that stops after this file must not depend on it: every privilege on every object
-- this file created is revoked now, by name, so a platform object in public is never touched (this file refuses a database that holds any relation in public).
-- The security file grants exactly what each object needs. Nothing is granted here.
revoke all on table private.apple_music_release_matching,
  private.apple_music_release_runs,
  private.apple_music_requests,
  private.audit_changes,
  private.audit_events,
  private.badge_archive,
  private.badge_input_epoch,
  private.deployment_identity,
  private.legacy_reconciliations,
  private.member_removals,
  private.registration_policy,
  private.registration_policy_audit,
  private.release_apple_music,
  private.show_imports,
  public.app_admins,
  public.artist_identity_decisions,
  public.artists,
  public.discord_annual_posts,
  public.discord_artist_follows,
  public.discord_release_posts,
  public.discord_rsvps,
  public.discord_user_mapping,
  public.entity_slugs,
  public.invitation_legacy_identities,
  public.invitations,
  public.legacy_identities,
  public.member_attendance_state,
  public.member_preferences,
  public.member_usernames,
  public.merch_item_images,
  public.merch_items,
  public.presale_guild_settings,
  public.presale_reminder_subscribers,
  public.presale_reminders,
  public.profiles,
  public.releases,
  public.rsvps,
  public.secret_badge_definitions,
  public.show_attendance_entries,
  public.show_attendance_selections,
  public.show_costs,
  public.show_lineup,
  public.show_series,
  public.show_ticket_private,
  public.show_ticket_status,
  public.shows,
  public.user_artists,
  public.user_badges,
  public.venue_aliases,
  public.venues
  from public, anon, authenticated, service_role;
revoke all on sequence private.apple_music_release_runs_id_seq,
  private.apple_music_requests_id_seq,
  private.audit_changes_id_seq,
  private.audit_events_id_seq
  from public, anon, authenticated, service_role;
revoke all on function private.is_reserved_username(p_username text),
  private.counting_dependent_badge(p_key text)
  from public, anon, authenticated, service_role;

-- ====================================================================================================================
-- Initialization records
-- ====================================================================================================================
-- Exactly three rows, and nothing else is seeded: registration is invite-only at revision 0, the badge input epoch is 1 (the value
-- the historical chain leaves an empty installation at; every badge-input write raises it), and automatic Apple Music matching is off.
-- No member, administrator, invitation, identity, token or deployment marker is created here (the deployment
-- identity row is written once by the reviewed production setup step).
insert into private.registration_policy (mode) values ('invite_only');
insert into private.badge_input_epoch (epoch) values (1);
insert into private.apple_music_release_matching (id, enabled) values (true, false);

commit;
