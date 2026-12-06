// Statistics for artist, venue and member pages (Phase 6 and 6A). Pure functions over rows the member's own session
// already reads, so every figure follows the established definitions:
//   * attended = the show's stored start is before now AND the member's own RSVP is Going (lib/attendance.ts);
//   * years are Eastern calendar years of the show date (lib/show-calendar.ts);
//   * shows are counted individually (a series never counts), each show once however often an artist is billed on it;
//   * distinct artists and venues count confirmed identities only. Unresolved lineup entries and shows without a
//     venue identity are never merged by name; they are reported separately so the figures are honest.
import { hasShowStarted, isAttended } from '@/lib/attendance'
import { showYear } from '@/lib/show-calendar'

export interface StatRsvp { user_id: string | null; status: string | null }
export interface StatShow {
  id: string
  date_time: string
  venue_id?: string | null
  rsvps?: StatRsvp[] | null
}

export interface CommunityStats {
  pastShows: number
  upcomingShows: number
  /** Distinct members (claimed accounts) with a past Going RSVP. */
  membersAttended: number
  /** Past Going RSVPs of members, counted once per member and show. */
  attendances: number
}

export interface PersonalStats {
  attended: number
  firstAttended: string | null
  lastAttended: string | null
  upcomingGoing: number
  upcomingMaybe: number
}

/** Community and personal figures for the shows of one artist or venue. `shows` must hold each show once. */
export function entityShowStats(shows: readonly StatShow[], viewerId: string, now: Date = new Date()) {
  const unique = [...new Map(shows.map((show) => [show.id, show])).values()]
  const community: CommunityStats = { pastShows: 0, upcomingShows: 0, membersAttended: 0, attendances: 0 }
  const personal: PersonalStats = { attended: 0, firstAttended: null, lastAttended: null, upcomingGoing: 0, upcomingMaybe: 0 }
  const members = new Set<string>()
  const attendedDates: string[] = []
  for (const show of unique) {
    const past = hasShowStarted(show.date_time, now)
    if (past) community.pastShows++
    else community.upcomingShows++
    const seen = new Set<string>()
    for (const rsvp of show.rsvps ?? []) {
      if (!rsvp.user_id || seen.has(rsvp.user_id)) continue
      seen.add(rsvp.user_id)
      if (isAttended(show.date_time, rsvp.status, now)) {
        community.attendances++
        members.add(rsvp.user_id)
      }
      if (rsvp.user_id !== viewerId) continue
      if (isAttended(show.date_time, rsvp.status, now)) attendedDates.push(show.date_time)
      else if (!past && rsvp.status === 'going') personal.upcomingGoing++
      else if (!past && rsvp.status === 'maybe') personal.upcomingMaybe++
    }
  }
  community.membersAttended = members.size
  attendedDates.sort((a, b) => new Date(a).getTime() - new Date(b).getTime())
  personal.attended = attendedDates.length
  personal.firstAttended = attendedDates[0] ?? null
  personal.lastAttended = attendedDates.at(-1) ?? null
  return { community, personal }
}

/** How often an artist was billed in each position, one count per show (its highest billing on that show). */
export function billingBreakdown(entries: ReadonlyArray<{ show_id: string; billing: string | null }>) {
  const rank: Record<string, number> = { Headliner: 3, Support: 2, Local: 1 }
  const best = new Map<string, string | null>()
  for (const entry of entries) {
    const current = best.get(entry.show_id)
    if (current === undefined || (rank[entry.billing ?? ''] ?? 0) > (rank[current ?? ''] ?? 0)) best.set(entry.show_id, entry.billing)
  }
  const counts = { Headliner: 0, Support: 0, Local: 0, Unspecified: 0 }
  for (const billing of best.values()) {
    if (billing === 'Headliner' || billing === 'Support' || billing === 'Local') counts[billing]++
    else counts.Unspecified++
  }
  return counts
}

export interface AttendedShowRow {
  id: string
  date_time: string
  venue_id: string | null
  /** The show's lineup entries: artist identity, or null when unresolved. */
  lineup: ReadonlyArray<{ artist_id: string | null }>
}

export interface MemberPeriodStats {
  shows: number
  uniqueArtists: number
  uniqueVenues: number
  /** Lineup entries on attended shows that are not linked to an identity (not counted as artists). */
  unlinkedArtistEntries: number
  /** Attended shows without a venue identity (not counted as venues). */
  showsWithoutVenue: number
}

function periodStats(shows: readonly AttendedShowRow[]): MemberPeriodStats {
  const artists = new Set<string>()
  const venues = new Set<string>()
  let unlinkedArtistEntries = 0
  let showsWithoutVenue = 0
  for (const show of shows) {
    for (const entry of show.lineup) {
      if (entry.artist_id) artists.add(entry.artist_id)
      else unlinkedArtistEntries++
    }
    if (show.venue_id) venues.add(show.venue_id)
    else showsWithoutVenue++
  }
  return { shows: shows.length, uniqueArtists: artists.size, uniqueVenues: venues.size, unlinkedArtistEntries, showsWithoutVenue }
}

/**
 * All-time and per-year statistics of one member's attended shows. The caller passes only shows the member attended
 * (own Going RSVP and started); each show is counted once even if listed twice. Years are newest first.
 */
export function memberAttendanceStats(attended: readonly AttendedShowRow[]) {
  const unique = [...new Map(attended.map((show) => [show.id, show])).values()]
  const byYear = new Map<number, AttendedShowRow[]>()
  for (const show of unique) {
    const year = showYear(show.date_time)
    byYear.set(year, [...(byYear.get(year) ?? []), show])
  }
  const years = [...byYear.keys()].sort((a, b) => b - a)
  return {
    allTime: periodStats(unique),
    years,
    byYear: Object.fromEntries(years.map((year) => [year, periodStats(byYear.get(year)!)])) as Record<number, MemberPeriodStats>,
  }
}
