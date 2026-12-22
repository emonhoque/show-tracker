import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { summarizeRsvps } from '@/lib/rsvp-display'
import { readShowGuests } from '@/lib/show-guests.server'
import { readSelfDeleteWindows } from '@/lib/show-self-delete.server'
import { SERIES_EMBED } from '@/lib/series'
import {
  idChunks, logStatisticsError, readAll, readAttendanceMembers, readAttendanceReviewShows, readShowRsvps, rsvpsByShow,
  type StatisticsRsvp,
} from '@/lib/statistics-read'
import { isAttended } from '@/lib/attendance'
import { overlayLineup, type LineupArtistFields } from '@/lib/lineup-overlay'
import { myTicketFrom, ticketStatusByMember, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'
import type { VenuePlace } from '@/lib/place-label'
import type { RSVPSummary, Show } from '@/lib/types'

// The one place a show is read together with the signed-in member's own data: RSVPs, the community ticket
// indicators, and the member's private ticket record. Used by the upcoming list and the dedicated show page,
// always through the member's own session client, so RLS decides what is visible (never the service role).

/** A `shows` select that carries everything the card needs. */
export const SHOW_WITH_MEMBER_DATA = `*, ${SERIES_EMBED}, ${TICKET_EMBEDS}`

type Row = Record<string, unknown> & {
  id: string
  date_time: string
  show_ticket_status?: TicketStatusRow[] | null
  show_ticket_private?: TicketPrivateRow[] | null
}

export type ShowWithMemberData = Show & { rsvps: RSVPSummary }

/** Shapes rows read with SHOW_WITH_MEMBER_DATA (the private embed filtered to the viewer by the caller). */
export async function shapeShows(supabase: SupabaseClient, rows: Row[], viewerId: string, projectedRsvps?: StatisticsRsvp[]): Promise<ShowWithMemberData[]> {
  const rsvps = projectedRsvps ?? await readShowRsvps(supabase, rows.map((show) => show.id))
  const byShow = rsvpsByShow(rsvps)
  const now = new Date()
  const eligible = rows.filter((show) => isAttended(show.date_time,
    byShow.get(show.id)?.find((rsvp) => rsvp.user_id === viewerId)?.status ?? null, now))
  const [profiles, reviewShows, slugs, guests, selfDelete] = await Promise.all([
    readAttendanceMembers(supabase, rsvps),
    readAttendanceReviewShows(supabase, eligible.map((show) => show.id)),
    readLinkSlugs(supabase, rows),
    readShowGuests(supabase, rows.map((show) => show.id)),
    readSelfDeleteWindows(supabase, rows.map((show) => show.id)),
  ])
  return rows.map(({ show_ticket_status, show_ticket_private, ...show }) => ({
    ...show,
    ...withLinkSlugs(show, slugs),
    ...summarizeRsvps(byShow.get(show.id) ?? [], profiles, viewerId, ticketStatusByMember(show_ticket_status), guests.get(show.id)),
    ...(guests.get(show.id)?.get(viewerId) ? { myGuests: guests.get(show.id)!.get(viewerId) } : {}),
    myTicket: myTicketFrom(show_ticket_status, show_ticket_private, viewerId),
    ...(reviewShows.has(show.id) ? { artistsSeenReview: true } : {}),
    ...(selfDelete.has(show.id) ? { selfDelete: selfDelete.get(show.id) } : {}),
  })) as unknown as ShowWithMemberData[]
}

type LinkSlugs = { venues: Map<string, string>; venueZones: Map<string, string>; venuePlaces: Map<string, VenuePlace>; artists: Map<string, LineupArtistFields> }
type LineupJson = Array<Record<string, unknown> & { artist_id?: string | null }>

/**
 * Readable addresses of the venues and lineup artists the shows link to (MAINT-15), plus the linked artists' current
 * Spotify identity and artwork (MAINT-18, decision 6), read under the member's session. A failure is not fatal: the
 * links then use UUIDs, which the pages redirect to the current slug, and the stored lineup copies are shown as saved.
 */
async function readLinkSlugs(supabase: SupabaseClient, rows: Row[]): Promise<LinkSlugs> {
  const slugs: LinkSlugs = { venues: new Map(), venueZones: new Map(), venuePlaces: new Map(), artists: new Map() }
  const venueIds = new Set<string>()
  const artistIds = new Set<string>()
  for (const row of rows) {
    if (typeof row.venue_id === 'string') venueIds.add(row.venue_id)
    for (const entry of (Array.isArray(row.show_artists) ? row.show_artists as LineupJson : [])) {
      if (typeof entry.artist_id === 'string') artistIds.add(entry.artist_id)
    }
  }
  // Venues and artists are independent reads, so they run together (P9-27); a failure in either keeps the fallback above.
  const readVenues = async () => {
    for (const chunk of idChunks([...venueIds])) {
      const found = await readAll<{ id: string; slug: string; time_zone: string | null } & VenuePlace>((from, to) => supabase.from('venues')
        .select('id, slug, time_zone, region, country', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id)
      for (const row of found) {
        slugs.venues.set(row.id, row.slug)
        if (row.time_zone) slugs.venueZones.set(row.id, row.time_zone)
        if (row.country) slugs.venuePlaces.set(row.id, { region: row.region, country: row.country })
      }
    }
  }
  const readArtists = async () => {
    for (const chunk of idChunks([...artistIds])) {
      const found = await readAll<{ id: string } & LineupArtistFields>((from, to) => supabase.from('artists')
        .select('id, slug, spotify_id, spotify_url, image_url', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id)
      for (const row of found) slugs.artists.set(row.id, { slug: row.slug, spotify_id: row.spotify_id, spotify_url: row.spotify_url, image_url: row.image_url })
    }
  }
  // Both settle before the maps are used, so neither is still being filled when the shows are shaped.
  for (const result of await Promise.allSettled([readVenues(), readArtists()])) {
    if (result.status === 'rejected') logStatisticsError('link slugs', result.reason)
  }
  return slugs
}

function withLinkSlugs(show: Record<string, unknown>, slugs: LinkSlugs) {
  const venue = typeof show.venue_id === 'string' ? slugs.venues.get(show.venue_id) : undefined
  const zone = typeof show.venue_id === 'string' ? slugs.venueZones.get(show.venue_id) : undefined
  const place = typeof show.venue_id === 'string' ? slugs.venuePlaces.get(show.venue_id) : undefined
  const lineup = Array.isArray(show.show_artists) ? show.show_artists as LineupJson : null
  return {
    ...(venue ? { venue_slug: venue } : {}),
    ...(zone ? { venue_time_zone: zone } : {}),
    ...(place ? { venue_place: place } : {}),
    ...(lineup ? { show_artists: overlayLineup(lineup, slugs.artists) } : {}),
  }
}

/**
 * The same presentation overlay for a surface that reads shows by its own select (the Costs page): the lineup shows each
 * linked artist's current Spotify identity and artwork. Billed names, positions and every other field are unchanged,
 * and a failed read leaves the stored copies as saved.
 */
export async function withCurrentLineupArtists<T extends { show_artists?: unknown }>(supabase: SupabaseClient, shows: T[]): Promise<T[]> {
  const slugs = await readLinkSlugs(supabase, shows as unknown as Row[])
  return shows.map((show) => Array.isArray(show.show_artists)
    ? { ...show, show_artists: overlayLineup(show.show_artists as LineupJson, slugs.artists) } : show)
}

export type ReadShowResult =
  | { status: 'ok'; show: ShowWithMemberData }
  | { status: 'missing' }
  | { status: 'error' }

export async function readShow(supabase: SupabaseClient, viewerId: string, id: string): Promise<ReadShowResult> {
  const { data, error } = await supabase
    .from('shows')
    .select(SHOW_WITH_MEMBER_DATA)
    // The private relation is owner-only by RLS; the filter states the same intent.
    .eq('show_ticket_private.user_id', viewerId)
    .eq('id', id)
    .maybeSingle()
  if (error) {
    console.error('Database error:', error)
    return { status: 'error' }
  }
  if (!data) return { status: 'missing' }
  try {
    const [show] = await shapeShows(supabase, [data as unknown as Row], viewerId)
    return { status: 'ok', show }
  } catch {
    return { status: 'error' }
  }
}
