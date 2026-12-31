import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { LineupRecordEntry, TransferKind, TransferRecord, TransferRecords } from '@/lib/data-transfer/kinds'
import { asText } from '@/lib/data-transfer/kinds'
import { tookPlace } from '@/lib/attendance'
import { spotifyArtistUrl } from '@/lib/entities'
import { zoneOfShow } from '@/lib/show-calendar'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { readAll } from '@/lib/statistics-read'
import { showClockOf } from '@/lib/time'
import { VENUE_GUIDE_COLUMNS, pointOf, pointText, type VenueGuide } from '@/lib/venue-guide'

// The present records of one kind, complete, as an export writes them and an import compares with (V2.2.5). Read on the administrator's own
// session, so row level security applies; shows in the recycling bin are not among them. No member data is read.

type Row = Record<string, unknown>
const all = <T extends Row>(db: SupabaseClient, table: string, columns: string, order: string[] = ['id']) => readAll<T>((from, to) => {
  let query = db.from(table).select(columns, { count: 'exact' })
  for (const column of order) query = query.order(column)
  return query.range(from, to).overrideTypes<T[], { merge: false }>()
}, (row) => order.map((column) => String(row[column])).join(':'))

const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value))
/** "2027-06-12T21:30" on the venue's clock. */
const localTime = (instant: string, zone: string | null) => { const { date, time } = showClockOf(instant, zone); return `${date}T${time}` }

async function artists(db: SupabaseClient): Promise<TransferRecord[]> {
  const [rows, lineup] = await Promise.all([
    all<{ id: string; slug: string | null; artist_name: string; disambiguation: string | null; spotify_id: string | null; apple_music_url: string | null; soundcloud_url: string | null
      genres: string[] | null; followers_count: number | null; is_active: boolean | null; image_url: string | null; spotify_absent: boolean; apple_music_absent: boolean; soundcloud_absent: boolean }>(db, 'artists',
      'id, slug, artist_name, disambiguation, spotify_id, apple_music_url, soundcloud_url, genres, followers_count, is_active, image_url, spotify_absent, apple_music_absent, soundcloud_absent'),
    all<{ id: string; show_id: string; artist_id: string | null }>(db, 'show_lineup', 'id, show_id, artist_id'),
  ])
  const shows = new Map<string, Set<string>>()
  for (const { artist_id, show_id } of lineup) if (artist_id) shows.set(artist_id, (shows.get(artist_id) ?? new Set()).add(show_id))
  return rows.map((row) => ({
    id: row.id, slug: row.slug, name: row.artist_name, detail: row.disambiguation,
    values: {
      name: row.artist_name, note: row.disambiguation, spotify: row.spotify_id && spotifyArtistUrl(row.spotify_id), apple_music: row.apple_music_url, soundcloud: row.soundcloud_url,
      genres: row.genres ?? [], followers: text(row.followers_count), tracked: row.is_active ? 'yes' : 'no', shows: String(shows.get(row.id)?.size ?? 0), picture: row.image_url,
    },
    absent: [...(row.spotify_absent ? ['spotify'] : []), ...(row.apple_music_absent ? ['apple_music'] : []), ...(row.soundcloud_absent ? ['soundcloud'] : [])],
  }))
}

const counted = <T extends Row>(rows: readonly T[], key: keyof T) => {
  const counts = new Map<string, number>()
  for (const row of rows) if (row[key]) counts.set(String(row[key]), (counts.get(String(row[key])) ?? 0) + 1)
  return counts
}

async function venues(db: SupabaseClient): Promise<TransferRecord[]> {
  const [rows, aliases, shows] = await Promise.all([
    all<{ id: string; slug: string | null; name: string; city: string; address: string | null; region: string | null; country: string | null; time_zone: string | null; image_url: string | null } & { [K in keyof VenueGuide]: VenueGuide[K] }>(db, 'venues',
      `id, slug, name, city, address, region, country, time_zone, image_url, ${VENUE_GUIDE_COLUMNS}`),
    all<{ id: string; venue_id: string; alias: string }>(db, 'venue_aliases', 'id, venue_id, alias'),
    all<{ id: string; venue_id: string | null }>(db, 'shows', 'id, venue_id'),
  ])
  const names = new Map<string, string[]>()
  for (const { venue_id, alias } of aliases) names.set(venue_id, [...(names.get(venue_id) ?? []), alias])
  const count = counted(shows, 'venue_id')
  return rows.map((row) => ({
    id: row.id, slug: row.slug, name: row.name, detail: row.city,
    values: {
      name: row.name, city: row.city, address: row.address, region: row.region, country: row.country, time_zone: row.time_zone,
      other_names: [...(names.get(row.id) ?? [])].sort((a, b) => a.localeCompare(b)),
      coordinates: pointText(pointOf(row)), coordinates_source: row.coordinates_source, coordinates_point: row.coordinates_point, website: row.website_url, directions_page: row.directions_url,
      stations: row.stations ?? [], transit_note: row.transit_note, parking: row.parking_places ?? [], parking_note: row.parking_note, places_source: row.places_source, entry_note: row.entry_note, access_note: row.access_note,
      coordinates_checked: row.coordinates_checked_on, guide_checked: row.guide_checked_on, shows: String(count.get(row.id) ?? 0), picture: row.image_url,
    },
  }))
}

async function groups(db: SupabaseClient): Promise<TransferRecord[]> {
  const [rows, shows] = await Promise.all([
    all<{ id: string; slug: string | null; name: string; type: string | null; description: string | null; artwork_url: string | null }>(db, 'show_series', 'id, slug, name, type, description, artwork_url'),
    all<{ id: string; series_id: string | null; date_time: string; place: { time_zone: string | null } | null }>(db, 'shows', 'id, series_id, date_time, place:venues(time_zone)'),
  ])
  const days = new Map<string, string[]>()
  for (const show of shows) if (show.series_id) days.set(show.series_id, [...(days.get(show.series_id) ?? []), showClockOf(show.date_time, show.place?.time_zone).date])
  return rows.map((row) => {
    const own = [...(days.get(row.id) ?? [])].sort()
    return { id: row.id, slug: row.slug, name: row.name, detail: row.type,
      values: { name: row.name, type: row.type, description: row.description, first_date: own[0] ?? null, last_date: own.at(-1) ?? null, shows: String(own.length), artwork: row.artwork_url } }
  })
}

async function shows(db: SupabaseClient, now: Date): Promise<TransferRecords> {
  const [rows, lineup, items, series, venues, aliases, artists] = await Promise.all([
    all<{ id: string; slug: string | null; title: string; date_time: string; lifecycle_status: LifecycleStatus | null; time_local: string; venue_id: string | null; venue: string; city: string; series_id: string | null; ticket_url: string | null; ticket_provider: string | null
      google_photos_url: string | null; notes: string | null; poster_url: string | null; lineup_revision: number; place: { time_zone: string | null } | null }>(db, 'shows',
      'id, slug, title, date_time, lifecycle_status, time_local, venue_id, venue, city, series_id, ticket_url, ticket_provider, google_photos_url, notes, poster_url, lineup_revision, place:venues(time_zone)', ['date_time', 'id']),
    all<{ show_id: string; slot: number; id: string; billed_name: string; billing: string | null; artist_id: string | null; set_tag: string | null; b2b_group: number | null }>(db, 'show_lineup',
      'id, show_id, slot, billed_name, billing, artist_id, set_tag, b2b_group', ['show_id', 'slot']),
    all<{ id: string; show_id: string; kind: string; label: string; entry_id: string | null; stage: string | null; starts_at: string; ends_at: string | null }>(db, 'show_schedule_items',
      'id, show_id, kind, label, entry_id, stage, starts_at, ends_at'),
    all<{ id: string; name: string }>(db, 'show_series', 'id, name'),
    all<{ id: string; name: string; city: string; time_zone: string | null }>(db, 'venues', 'id, name, city, time_zone'),
    all<{ id: string; venue_id: string; alias: string }>(db, 'venue_aliases', 'id, venue_id, alias'),
    all<{ id: string; artist_name: string }>(db, 'artists', 'id, artist_name'),
  ])
  const zones = new Map(rows.map((row) => [row.id, row.place?.time_zone ?? null]))
  const sets = new Map<string, LineupRecordEntry['sets']>()
  for (const item of [...items].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
    if (item.kind !== 'set' || !item.entry_id || !zones.has(item.show_id)) continue
    const zone = zones.get(item.show_id)!
    sets.set(item.entry_id, [...(sets.get(item.entry_id) ?? []), { item_id: item.id, starts: localTime(item.starts_at, zone), ends: item.ends_at && localTime(item.ends_at, zone), stage: item.stage }])
  }
  const byName = new Map<string, string[]>()
  for (const item of items) if (item.kind === 'set' && !item.entry_id) byName.set(item.show_id, [...(byName.get(item.show_id) ?? []), item.label])
  const entries = new Map<string, LineupRecordEntry[]>()
  for (const entry of lineup) {
    const billing = (entry.billing ?? 'Support').toLowerCase() as LineupRecordEntry['billing']
    entries.set(entry.show_id, [...(entries.get(entry.show_id) ?? []), { entry_id: entry.id, artist: entry.billed_name, artist_id: entry.artist_id, billing, set_label: entry.set_tag, b2b: entry.b2b_group, sets: sets.get(entry.id) ?? [] }])
  }
  const names = new Map(series.map(({ id, name }) => [id, name]))
  const records = rows.map((row): TransferRecord => {
    const { date, time } = showClockOf(row.date_time, zones.get(row.id))
    return {
      id: row.id, slug: row.slug, name: row.title, detail: `${date}, ${row.venue}`,
      values: {
        title: row.title, date, time, time_zone: zoneOfShow(zones.get(row.id)), status: row.lifecycle_status, venue: row.venue, city: row.city, group: (row.series_id && names.get(row.series_id)) || null,
        ticket_link: row.ticket_url, ticket_provider: row.ticket_provider, photo_link: row.google_photos_url, notes: row.notes, poster: row.poster_url,
      },
      past: tookPlace(row, now), status: row.lifecycle_status, group_id: row.series_id, start: row.date_time, written_time: row.time_local, venue_id: row.venue_id,
      lineup: { revision: row.lineup_revision, entries: entries.get(row.id) ?? [], ...(byName.has(row.id) ? { by_name: byName.get(row.id) } : {}) },
    }
  })
  return { kind: 'shows', records, groups: series.map(({ id, name }) => ({ id, name })), artists: artists.map(({ id, artist_name }) => ({ id, name: artist_name })),
    venues: venues.map((venue) => ({ ...venue, other_names: aliases.flatMap(({ venue_id, alias }) => (venue_id === venue.id ? [alias] : [])) })) }
}

async function releases(db: SupabaseClient): Promise<TransferRecord[]> {
  const rows = await all<{ id: string; name: string; release_type: string | null; release_date: string; spotify_url: string | null; apple_music_url: string | null; artist: { artist_name: string } | null }>(db, 'releases',
    'id, name, release_type, release_date, spotify_url, apple_music_url, artist:artists(artist_name)')
  return rows.map((row) => ({
    id: row.id, slug: null, name: row.name, detail: row.artist?.artist_name ?? null,
    values: { title: row.name, artist: row.artist?.artist_name ?? null, type: row.release_type, date: row.release_date, spotify: row.spotify_url, apple_music: row.apple_music_url },
  }))
}

export async function readTransferRecords(db: SupabaseClient, kind: TransferKind, now = new Date()): Promise<TransferRecords> {
  if (kind === 'shows') return shows(db, now)
  const records = await { artists, venues, groups, releases }[kind](db)
  // By name; releases newest first, so a cut-off list still holds what is likely to be worked on.
  records.sort(kind === 'releases' ? (a, b) => asText(b.values.date).localeCompare(asText(a.values.date)) || a.id.localeCompare(b.id)
    : (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return { kind, records }
}
