// The V1 source contract: the 18 public tables the Phase 9 import accounts for, with every column, its type, and the
// row key used for ordering and digests. Verified against the snapshot's own schema.sql and COPY headers; any table,
// column or enum value that is not listed here stops the run (DATABASE section 5.2: "fail on an unmapped table, field
// or enum value").

const T = (columns, key, extra = {}) => ({ columns, key, ...extra })

export const SOURCE_TABLES = {
  artists: T({
    id: 'uuid', artist_name: 'text', spotify_id: 'text', spotify_url: 'text', image_url: 'text', genres: 'text[]',
    popularity: 'int', followers_count: 'int', last_checked: 'timestamptz', created_at: 'timestamptz',
    created_by: 'text', is_active: 'bool',
  }, ['id']),
  discord_annual_posts: T({
    id: 'uuid', event_key: 'text', event_year: 'int', guild_id: 'text', channel_id: 'text', posted_at: 'timestamptz',
  }, ['id']),
  discord_artist_follows: T({
    id: 'uuid', guild_id: 'text', channel_id: 'text', artist_id: 'uuid', latest_posted_release_spotify_id: 'text',
    latest_posted_release_date: 'date', is_paused: 'bool', notify_types: 'text[]', inserted_at: 'timestamptz',
  }, ['id']),
  discord_release_posts: T({
    id: 'uuid', guild_id: 'text', channel_id: 'text', release_spotify_id: 'text', release_id: 'uuid', posted_at: 'timestamptz',
  }, ['id']),
  discord_rsvps: T({
    show_id: 'uuid', discord_user_id: 'text', discord_guild_id: 'text', discord_channel_id: 'text',
    discord_message_id: 'text', status: 'text', updated_at: 'timestamptz', created_at: 'timestamptz',
  }, ['show_id', 'discord_user_id', 'discord_guild_id']),
  discord_user_mapping: T({
    discord_user_id: 'text', user_name: 'text', discord_username: 'text', discord_guild_id: 'text',
    created_at: 'timestamptz', updated_at: 'timestamptz',
  }, ['discord_user_id']),
  merch_item_images: T({
    id: 'uuid', merch_item_id: 'uuid', image_url: 'text', display_order: 'int', created_at: 'timestamptz',
  }, ['id']),
  merch_items: T({
    id: 'uuid', user_id: 'text', artist_name: 'text', artist_id: 'uuid', show_id: 'uuid', name: 'text',
    category: 'enum:merch_category', variant: 'text', quantity: 'int', condition: 'enum:merch_condition',
    purchase_date: 'date', purchase_price_minor: 'int', currency: 'text', purchase_source: 'enum:purchase_source',
    is_signed: 'bool', is_limited_edition: 'bool', is_custom: 'bool', notes: 'text', created_at: 'timestamptz',
    updated_at: 'timestamptz',
  }, ['id']),
  presale_guild_settings: T({
    guild_id: 'text', role_id: 'text', timezone: 'text', configured_by: 'text', created_at: 'timestamptz', updated_at: 'timestamptz',
  }, ['guild_id']),
  presale_reminder_subscribers: T({ reminder_id: 'uuid', user_id: 'text', subscribed_at: 'timestamptz' }, ['reminder_id', 'user_id']),
  presale_reminders: T({
    id: 'uuid', code: 'text', guild_id: 'text', channel_id: 'text', created_by: 'text', description: 'text',
    remind_at: 'timestamptz', timezone: 'text', role_id: 'text', status: 'text', attempts: 'int',
    next_attempt_at: 'timestamptz', claimed_at: 'timestamptz', sent_at: 'timestamptz', last_error: 'text',
    created_at: 'timestamptz', announcement_message_id: 'text', event_at: 'timestamptz', presale_code: 'text', display_id: 'int',
  }, ['id']),
  releases: T({
    id: 'uuid', artist_id: 'uuid', spotify_id: 'text', name: 'text', release_type: 'text', release_date: 'date',
    spotify_url: 'text', image_url: 'text', total_tracks: 'int', external_urls: 'jsonb', created_at: 'timestamptz', artists: 'jsonb',
  }, ['id']),
  rsvps: T({ show_id: 'uuid', name: 'text', status: 'text', updated_at: 'timestamptz' }, ['show_id', 'name']),
  secret_badge_definitions: T({
    id: 'uuid', key: 'text', spotify_id: 'text', name: 'text', description: 'text', image_url: 'text',
    created_at: 'timestamptz', scope: 'text',
  }, ['id']),
  show_costs: T({
    id: 'uuid', show_id: 'uuid', user_id: 'text', category: 'enum:cost_category', amount_minor: 'int', currency: 'text',
    note: 'text', created_at: 'timestamptz', updated_at: 'timestamptz',
  }, ['id']),
  shows: T({
    id: 'uuid', title: 'text', date_time: 'timestamptz', venue: 'text', ticket_url: 'text', notes: 'text',
    created_at: 'timestamptz', time_local: 'text', city: 'text', spotify_url: 'text', apple_music_url: 'text',
    google_photos_url: 'text', poster_url: 'text', show_artists: 'jsonb',
  }, ['id']),
  user_artists: T({ user_id: 'text', artist_id: 'uuid', added_at: 'timestamptz' }, ['user_id', 'artist_id']),
  user_badges: T({
    user_id: 'text', badge_key: 'text', unlocked_at: 'timestamptz', metadata: 'jsonb', scope_year: 'int',
  }, ['user_id', 'badge_key', 'scope_year']),
}

export const SOURCE_TABLE_NAMES = Object.keys(SOURCE_TABLES)

// Source enum domains, compared with the snapshot's schema.sql (and the target catalog during preflight).
export const SOURCE_ENUMS = {
  cost_category: null, // values are read from the snapshot schema and checked against the target; no copy is kept here
  merch_category: null,
  merch_condition: null,
  purchase_source: null,
}

// Tables the snapshot is expected to hold no rows in (V1 has no Supabase Auth users and no Storage objects). A
// non-empty one is reported and stops a strict run, because the importer has no rule for it.
export const SOURCE_EMPTY_EXPECTED = ['auth.users', 'auth.identities', 'storage.objects']
