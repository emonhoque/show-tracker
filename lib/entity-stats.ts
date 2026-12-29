// Statistics for artist, venue and member pages (Phase 6 and 6A). Pure functions over rows the member's own session
// already reads, so every figure follows the established definitions:
//   * attended = the show took place before now AND the member's own RSVP is Going (lib/attendance.ts);
//   * a postponed or cancelled show counts nowhere, neither as past nor as upcoming;
//   * years are calendar years of the show's date at its venue (lib/show-calendar.ts);
//   * shows are counted individually (a series never counts), each show once however often an artist is billed on it;
//   * artists use shared canonical-or-normalized-name identities; unresolved artists count normally;
//   * venues use canonical identities or valid historical name + city, just as Recap does.
import { isAttended, tookPlace } from '@/lib/attendance'
import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'
import { showDay, showYear } from '@/lib/show-calendar'
import { venueAttendanceKey } from '@/lib/entities'
import { attendeeKey, BILLING_RANK, type ArtistEntry } from '@/lib/artist-attendance'
import { attendanceCounts, type ArtistSetCounts, type PerformanceEntry } from '@/lib/performances'

export interface StatRsvp { user_id: string | null; name?: string | null; status: string | null }
export interface StatShow {
  id: string
  date_time: string
  lifecycle_status?: LifecycleStatus | null
  venue_id?: string | null
  rsvps?: StatRsvp[] | null
}

export interface CommunityStats {
  pastShows: number
  upcomingShows: number
  /** Distinct attendees, including unclaimed historical identities, with a past Going RSVP. */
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
  /** An artist page only: the sets the viewer saw by this artist (V2.1 Task 6). Shows stay in `attended`. */
  sets?: ArtistSetCounts
}

/**
 * Community and personal figures for the shows of one artist or venue. `shows` must hold each show once. For an artist,
 * `saw` says whether a member who attended the show saw that artist (their artist selection); an attendance that did not
 * is not counted. Show counts and upcoming plans are about the shows, not the artist, and are unaffected.
 */
export function entityShowStats(shows: readonly StatShow[], viewerId: string, now: Date = new Date(), includeHistorical = false,
  saw: (showId: string, userId: string | null) => boolean = () => true) {
  const unique = [...new Map(shows.map((show) => [show.id, show])).values()].filter(goesAhead)
  const community: CommunityStats = { pastShows: 0, upcomingShows: 0, membersAttended: 0, attendances: 0 }
  const personal: PersonalStats = { attended: 0, firstAttended: null, lastAttended: null, upcomingGoing: 0, upcomingMaybe: 0 }
  const members = new Set<string>()
  const attendedDates: string[] = []
  for (const show of unique) {
    const past = tookPlace(show, now)
    if (past) community.pastShows++
    else community.upcomingShows++
    const seen = new Set<string>()
    for (const rsvp of show.rsvps ?? []) {
      const key = attendeeKey(rsvp)
      if (!key || (!includeHistorical && !rsvp.user_id) || (rsvp.status !== 'going' && rsvp.user_id !== viewerId) || seen.has(key)) continue
      seen.add(key)
      const attended = isAttended(show, rsvp.status, now)
      const counted = attended && saw(show.id, rsvp.user_id)
      if (counted) {
        community.attendances++
        members.add(key)
      }
      if (rsvp.user_id !== viewerId) continue
      if (counted) attendedDates.push(show.date_time)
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
  const best = new Map<string, string | null>()
  for (const entry of entries) {
    const current = best.get(entry.show_id)
    if (current === undefined || (BILLING_RANK[entry.billing ?? ''] ?? 0) > (BILLING_RANK[current ?? ''] ?? 0)) best.set(entry.show_id, entry.billing)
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
  /** The zone of its venue: the show counts on its date there. */
  venue_time_zone?: string | null
  venue_id: string | null
  venue?: string | null
  city?: string | null
  /**
   * The show's lineup entries the member saw: artist identity, or null when unresolved. Sets are counted from `allEntries`
   * and `selected` when they are given (the whole lineup and the member's selection); a caller with only this list counts the
   * sets of the entries it lists.
   */
  lineup: readonly ArtistEntry[]
  allEntries?: readonly PerformanceEntry[]
  selected?: ReadonlySet<string> | null
  /** The show belongs to a Festival group. */
  festival?: boolean
}

export interface MemberPeriodStats {
  shows: number
  uniqueArtists: number
  uniqueVenues: number
  /** Attended shows without a venue identity; valid historical text still counts. */
  showsWithoutVenue: number
  /** Performances seen: a back-to-back set is one, an artist's second set at a show is another (V2.1 Task 6). */
  sets: number
  b2bSets: number
  specialtySets: number
  repeatSets: number
  /** Calendar days with an attended show of a Festival group. */
  festivalDays: number
}

function periodStats(shows: readonly AttendedShowRow[]): MemberPeriodStats {
  const venues = new Set<string>()
  let showsWithoutVenue = 0
  for (const show of shows) {
    const key = venueAttendanceKey(show)
    if (key) venues.add(key)
    if (!show.venue_id) showsWithoutVenue++
  }
  // Shows are the caller's attended shows; artists and sets come from the one counting engine (lib/performances.ts).
  const counts = attendanceCounts(shows.map((show) => ({
    id: show.id, festivalDay: show.festival ? showDay(show.date_time, show.venue_time_zone) : null, lineup: show.allEntries ?? show.lineup, selected: show.allEntries ? show.selected : undefined,
  })))
  return {
    shows: shows.length, uniqueArtists: counts.uniqueArtists, uniqueVenues: venues.size, showsWithoutVenue,
    sets: counts.sets, b2bSets: counts.b2bSets, specialtySets: counts.specialtySets, repeatSets: counts.repeatSets, festivalDays: counts.festivalDays,
  }
}

/**
 * All-time and per-year statistics of one member's attended shows. The caller passes only shows the member attended
 * (own Going RSVP and started); each show is counted once even if listed twice. Years are newest first.
 */
export function memberAttendanceStats(attended: readonly AttendedShowRow[]) {
  const unique = [...new Map(attended.map((show) => [show.id, show])).values()]
  const byYear = new Map<number, AttendedShowRow[]>()
  for (const show of unique) {
    const year = showYear(show.date_time, show.venue_time_zone)
    byYear.set(year, [...(byYear.get(year) ?? []), show])
  }
  const years = [...byYear.keys()].sort((a, b) => b - a)
  return {
    allTime: periodStats(unique),
    years,
    byYear: Object.fromEntries(years.map((year) => [year, periodStats(byYear.get(year)!)])) as Record<number, MemberPeriodStats>,
  }
}
