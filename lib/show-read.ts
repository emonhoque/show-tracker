import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { summarizeRsvps } from '@/lib/rsvp-display'
import { readSelfDeleteWindows } from '@/lib/show-self-delete.server'
import { SERIES_EMBED } from '@/lib/series'
import {
  memberDirectory, readAttendanceMembers, readAttendanceReviewShows, readClaimedDuplicates, rsvpsByShow,
  type StatisticsRsvp,
} from '@/lib/statistics-read'
import { isAttended } from '@/lib/attendance'
import { overlayLineup, type LineupArtistFields } from '@/lib/lineup-overlay'
import { myTicketFrom, ticketStatusByMember, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'
import type { VenuePlace } from '@/lib/place-label'
import { forecastPlace } from '@/lib/weather/sources.server'
import { asksToReconfirm, wasRescheduled, type LifecycleStatus } from '@/lib/show-lifecycle'
import type { RSVPSummary, Show } from '@/lib/types'

// The one place a show is read together with the signed-in member's own data: RSVPs, the community ticket
// indicators, and the member's private ticket record. Used by the upcoming list and the dedicated show page,
// always through the member's own session client, so RLS decides what is visible (never the service role).

/**
 * What every show is shaped from, read with the show itself in the one query that finds it: who answered and how many guests they
 * bring, the venue's address and zone, and the linked artists' current identity. The database joins them, each table under its own
 * row-level security, instead of the application asking for each after it knows the ids.
 */
const VENUE_LINK = 'venue_link:venues(slug, time_zone, city, region, country)'
export const LINEUP_LINKS = 'lineup_links:show_lineup(artists(id, artist_name, slug, spotify_id, spotify_url, image_url))'
/** A `shows` select without the ticket records (the Past list never shows them). */
export const SHOW_WITH_PEOPLE = `*, ${SERIES_EMBED}, rsvps(id, user_id, name, status, rsvp_guests(guests)), ${VENUE_LINK}, ${LINEUP_LINKS}`
/** A `shows` select that carries everything the card needs. */
export const SHOW_WITH_MEMBER_DATA = `${SHOW_WITH_PEOPLE}, ${TICKET_EMBEDS}`

type Guests = { guests: number }
type EmbeddedRsvp = Omit<StatisticsRsvp, 'show_id'> & { rsvp_guests?: Guests | Guests[] | null }
type LineupLink = { artists: ({ id: string } & LineupArtistFields) | null }
type Row = Record<string, unknown> & {
  id: string
  date_time: string
  lifecycle_status?: LifecycleStatus | null
  lifecycle_changed_at?: string | null
  rescheduled_from?: string | null
  created_at?: string
  rsvps?: EmbeddedRsvp[] | null
  venue_link?: ({ slug: string; time_zone: string | null; city: string } & VenuePlace) | null
  lineup_links?: LineupLink[] | null
  show_ticket_status?: TicketStatusRow[] | null
  show_ticket_private?: TicketPrivateRow[] | null
}
export type ShowRow = Row

/** Only a show added in the last hour can still be deleted by the member who added it (MIG-088), so older ones are not asked about. */
const SELF_DELETE_ASKED_MS = 24 * 3_600_000

export type ShowWithMemberData = Show & { rsvps: RSVPSummary }

/**
 * The RSVPs of rows read with SHOW_WITH_PEOPLE, without the claimed duplicates (B-81), as readShowRsvps answers them. Only a show
 * with a name-only answer can hold a duplicate, so the database is asked about those shows alone, and usually about none.
 */
export async function rowRsvps(supabase: SupabaseClient, rows: ReadonlyArray<{ id: string; rsvps?: Array<Omit<StatisticsRsvp, 'show_id'>> | null }>): Promise<StatisticsRsvp[]> {
  const all = rows.flatMap((show) => (show.rsvps ?? []).map(({ id, user_id, name, status }) => ({ id, show_id: show.id, user_id, name, status })))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
  const named = all.filter((rsvp) => rsvp.user_id === null).map((rsvp) => rsvp.show_id)
  if (named.length === 0) return all
  const duplicates = await readClaimedDuplicates(supabase, named)
  return all.filter((rsvp) => !duplicates.has(rsvp.id))
}

const guestsOf = (rsvp: EmbeddedRsvp) => (Array.isArray(rsvp.rsvp_guests) ? rsvp.rsvp_guests[0] : rsvp.rsvp_guests)?.guests ?? 0

/**
 * Shapes rows read with SHOW_WITH_MEMBER_DATA (the private embed filtered to the viewer by the caller) or SHOW_WITH_PEOPLE. What is
 * left to ask runs at once, and a caller that starts memberDirectory beside its own read has the names by now.
 */
export async function shapeShows(supabase: SupabaseClient, rows: Row[], viewerId: string, projectedRsvps?: StatisticsRsvp[]): Promise<ShowWithMemberData[]> {
  const now = new Date()
  const eligible = rows.filter((show) => isAttended(show,
    show.rsvps?.find((rsvp) => rsvp.user_id === viewerId)?.status ?? null, now))
  const recent = rows.filter((show) => !show.created_at || now.getTime() - Date.parse(show.created_at) < SELF_DELETE_ASKED_MS)
  void memberDirectory(supabase)
  const reading = projectedRsvps ?? rowRsvps(supabase, rows)
  const [rsvps, profiles, reviewShows, selfDelete] = await Promise.all([
    reading,
    Promise.resolve(reading).then((found) => readAttendanceMembers(supabase, found)),
    readAttendanceReviewShows(supabase, eligible.map((show) => show.id)),
    readSelfDeleteWindows(supabase, recent.map((show) => show.id)),
  ])
  const byShow = rsvpsByShow(rsvps)
  return rows.map(({ show_ticket_status, show_ticket_private, rsvps: answers, venue_link, lineup_links, ...show }) => {
    const guests = new Map((answers ?? []).flatMap((rsvp) => (rsvp.user_id && guestsOf(rsvp) ? [[rsvp.user_id, guestsOf(rsvp)] as const] : [])))
    return {
      ...show,
      ...withLinks(show, venue_link, lineup_links),
      ...summarizeRsvps(byShow.get(show.id) ?? [], profiles, viewerId, ticketStatusByMember(show_ticket_status), guests),
      ...(guests.get(viewerId) ? { myGuests: guests.get(viewerId) } : {}),
      myTicket: myTicketFrom(show_ticket_status, show_ticket_private, viewerId),
      ...(reviewShows.has(show.id) ? { artistsSeenReview: true } : {}),
      ...(selfDelete.has(show.id) ? { selfDelete: selfDelete.get(show.id) } : {}),
    }
  }) as unknown as ShowWithMemberData[]
}

type LineupJson = Array<Record<string, unknown> & { artist_id?: string | null }>
const linkedArtists = (links: readonly LineupLink[] | null | undefined) =>
  new Map((links ?? []).flatMap(({ artists: artist }) => (artist ? [[artist.id, artist] as const] : [])))

/**
 * The readable addresses of the venue and lineup artists a show links to (MAINT-15), plus the linked artists' current Spotify
 * identity and artwork (MAINT-18, decision 6). An unlinked entry, or one whose record the member cannot read, is shown as saved.
 */
function withLinks(show: Record<string, unknown>, venue: Row['venue_link'], links: Row['lineup_links']) {
  const lineup = Array.isArray(show.show_artists) ? show.show_artists as LineupJson : null
  return {
    ...(venue?.slug ? { venue_slug: venue.slug } : {}),
    ...(venue?.time_zone ? { venue_time_zone: venue.time_zone } : {}),
    ...(venue?.country ? { venue_place: { region: venue.region, country: venue.country } } : {}),
    ...(lineup ? { show_artists: overlayLineup(lineup, linkedArtists(links)) } : {}),
  }
}

/**
 * The same presentation overlay for a surface that reads shows by its own select with LINEUP_LINKS (My Shows): the lineup shows
 * each linked artist's current Spotify identity and artwork. Billed names, positions and every other field are unchanged.
 */
export function withCurrentLineupArtists<T extends { show_artists?: unknown; lineup_links?: LineupLink[] | null }>(shows: readonly T[]): Omit<T, 'lineup_links'>[] {
  return shows.map(({ lineup_links, ...show }) => (Array.isArray(show.show_artists)
    ? { ...show, show_artists: overlayLineup(show.show_artists as LineupJson, linkedArtists(lineup_links)) } : show)) as Omit<T, 'lineup_links'>[]
}

/** Whether the member is asked if their answer holds for the new day. Only a moved show asks the database; without its answer nobody is asked. */
async function readReconfirm(supabase: SupabaseClient, row: Row, viewerId: string): Promise<boolean> {
  if (!wasRescheduled(row)) return false
  const { data } = await supabase.from('rsvps').select('status, updated_at').eq('show_id', row.id).eq('user_id', viewerId).maybeSingle<{ status: string; updated_at: string }>()
  return asksToReconfirm(row, data)
}

export type ReadShowResult =
  | { status: 'ok'; show: ShowWithMemberData }
  | { status: 'missing' }
  | { status: 'error' }

export async function readShow(supabase: SupabaseClient, viewerId: string, id: string): Promise<ReadShowResult> {
  void memberDirectory(supabase)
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
    const row = data as unknown as Row
    const [[show], reconfirm] = await Promise.all([shapeShows(supabase, [row], viewerId), readReconfirm(supabase, row, viewerId)])
    return { status: 'ok', show: { ...show, ...(forecastPlace(row.venue_link) ? { forecast_place: true } : {}), ...(reconfirm ? { reconfirm } : {}) } }
  } catch {
    return { status: 'error' }
  }
}
