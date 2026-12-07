// Recap 2.0 statistics (Phase 8). Pure functions over rows the member's own session reads, so the route stays a thin
// fetch-and-call and every figure is testable without a database. The metric register (meaning, source, calculation,
// year boundaries, unresolved identities, privacy) is in docs/v2/ARCHITECTURE.md, "Recap metric register".
//
// Shared rules, the same as Home, My Shows, member pages and entity pages:
//   * attended = the show's stored start is before `now` AND the RSVP is Going (lib/attendance.ts, DEC-117). Maybe,
//     Not Going, a removed RSVP and an upcoming Going never count;
//   * a year is an Eastern calendar year of the show's start (lib/show-calendar.ts, B-44);
//   * every show counts on its own: series membership plays no part;
//   * an attendee is a member account (user_id) or, for imported history not yet claimed, the stored legacy name.
//     Legacy names are never linked to a member page;
//   * artists come from the normalized lineup (show_lineup, Phase 6). An entry linked to an identity counts as that
//     identity; an unresolved entry counts under its exact billed name, kept apart from every identity (never merged
//     by name, never dropped). One show counts an artist once, however often the lineup lists them;
//   * venues count the venue identity when the show has one, otherwise the stored venue text and city. Placeholder
//     text (TBA, Unknown and the like, the MIG-030 list) and empty text are not a venue;
//   * the distinct-artist headline count is confirmed identities only (the member page's figure); unresolved billed
//     names are reported beside it, never folded in silently. The distinct-venue count is every venue (identity or
//     stored text), with the unlinked ones reported beside it;
//   * rankings are complete (every artist or venue of the year) and carry competition ranks: equal counts share a
//     rank (1, 2, 2, 4). The order inside a tie is deterministic but implies nothing;
//   * per month divides by the months the year covers: 12 for a finished year, January through the current Eastern
//     month (counted whole) for the current year.
// No expense, ticket, badge or authentication data is read or returned here: spending stays in the owner-only costs
// summary and badges in the owner-only badges endpoint.
import { hasShowStarted, isAttended } from '@/lib/attendance'
import { showDay, showMonth, showWeekday, showYear } from '@/lib/show-calendar'
import { isPlaceholderVenueText, isTrustedArtworkUrl, type LineupPosition } from '@/lib/entities'

/** The first year with recorded shows; Recap offers this year through the current Eastern year. */
export const FIRST_RECAP_YEAR = 2023

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

// ---- Input rows ------------------------------------------------------------------------------------------------

export interface RecapRsvpRow { user_id: string | null; name: string | null; status: string | null }
export interface RecapShowRow {
  id: string
  title: string
  date_time: string
  venue: string | null
  city: string | null
  venue_id: string | null
  /** The lineup JSON, used only for artwork and for a show that has no normalized lineup rows. */
  show_artists: unknown
  /** The show's flyer. Only the member's own attended shows' trusted addresses are returned, for Recap artwork. */
  poster_url?: string | null
  rsvps: RecapRsvpRow[] | null
}
export interface RecapLineupRow { show_id: string; slot: number; billed_name: string; billing: string | null; artist_id: string | null }
export interface RecapArtistRow { id: string; artist_name: string; disambiguation: string | null; image_url: string | null }
export interface RecapVenueRow { id: string; name: string; city: string; image_url: string | null }
export interface RecapMemberRow { display_name: string; username?: string | null; avatar_url?: string | null }

export interface RecapInput {
  year: number
  viewerId: string
  now: Date
  /** The year's shows, already limited to [Eastern Jan 1, min(now, next Jan 1)). */
  shows: readonly RecapShowRow[]
  lineup: readonly RecapLineupRow[]
  artists: ReadonlyMap<string, RecapArtistRow>
  venues: ReadonlyMap<string, RecapVenueRow>
  /** Profiles of the member accounts that attended (display name, username, avatar). */
  members: ReadonlyMap<string, RecapMemberRow>
}

// ---- Output ----------------------------------------------------------------------------------------------------

export interface ShowRef { id: string; title: string; dateTime: string }

/** An attendee. `userId` is set only for a member account with a profile, so only those are ever linked. */
export interface MemberRef {
  key: string
  displayName: string
  userId: string | null
  username: string | null
  avatarUrl: string | null
  /** Imported history not yet claimed by an account: shown by its stored name, never linked. */
  historical: boolean
}

export interface ArtistStat {
  key: string
  name: string
  disambiguation: string | null
  count: number
  /** Competition rank in the list it appears in: equal counts share a rank. */
  rank: number
  /** Billed as a headliner at least once (the first tie-break of the All view). */
  headlined: boolean
  /** Shows (or, for the community, sightings) per billing, for the Headliners, Support and Local views. */
  positions: Record<LineupPosition, number>
  /** Set only for a confirmed identity: the artist page link. */
  artistId: string | null
  imageUrl: string | null
  confirmed: boolean
}

export interface VenueStat {
  key: string
  name: string
  city: string | null
  count: number
  /** Competition rank: equal counts share a rank. */
  rank: number
  /** Set only for a confirmed venue identity: the venue page link. */
  venueId: string | null
  imageUrl: string | null
  confirmed: boolean
}

export type Tied<T> = T & { tiedWith: number }

export interface ArtistSummary {
  /** Every artist of the year, ranked (All view). Headliners, Support and Local views come from rankArtists. */
  ranking: ArtistStat[]
  mostSeen: Tied<ArtistStat> | null
  unique: { confirmed: number; unresolvedNames: number; total: number }
  /** Lineup entries (one per show and billed name) without a confirmed identity. */
  unresolvedEntries: number
}

export interface VenueSummary {
  /** Every venue of the year, ranked. */
  ranking: VenueStat[]
  topVenue: Tied<VenueStat> | null
  unique: { confirmed: number; unresolvedNames: number; total: number }
  /** Attended shows with no venue identity (unresolved text, placeholder or empty). */
  showsWithoutVenue: number
}

export interface LeaderboardEntry extends MemberRef {
  totalShows: number
  mostActiveMonthCount: number
  /** Competition rank on total shows: equal totals share a rank (1, 2, 2, 4). */
  rank: number
}

export interface RecapData {
  year: number
  /** True once the Eastern year has ended; false for the current year so far. */
  complete: boolean
  /** Months the year covers: 12 when complete, otherwise January through the current Eastern month. */
  monthsCovered: number
  personal: {
    totalShows: number
    /** totalShows / monthsCovered. */
    avgPerMonth: number
    monthlyCounts: number[]
    busiestMonth: Tied<{ month: string; monthIndex: number; count: number }> | null
    /** Competition rank among the year's attendees; `tiedWith` counts the others on the same total. */
    rank: { position: number; total: number; tiedWith: number } | null
    firstShow: ShowRef | null
    lastShow: ShowRef | null
    longestGap: { days: number; from: ShowRef; to: ShowRef } | null
    backToBack: { count: number; runs: string[][] }
    mostCommonDay: Tied<{ day: string; count: number }> | null
    solos: number
    artistDiversity: number
    artists: ArtistSummary
    venues: VenueSummary
    /** One trusted flyer address per attended show that has one, oldest first (MAINT-08.4). */
    flyers: string[]
  }
  community: {
    showsHeld: number
    attendances: number
    attendees: number
    averagePerAttendee: number
    busiestMonth: Tied<{ month: string; monthIndex: number; count: number }> | null
    mostPopularDay: Tied<{ day: string; count: number }> | null
    mostPeopleInOneShow: Tied<{ show: ShowRef; count: number }> | null
    mostActive: Tied<{ member: MemberRef; count: number }> | null
    mostSolos: Tied<{ member: MemberRef; count: number }> | null
    biggestStreak: Tied<{ member: MemberRef; streak: number }> | null
    mostDiverse: Tied<{ member: MemberRef; diversity: number }> | null
    artists: ArtistSummary
    venues: VenueSummary
    leaderboard: LeaderboardEntry[]
    monthlyData: Array<{ key: string; displayName: string; monthlyCounts: number[]; color: string }>
  }
}

// ---- Helpers ---------------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BILLING_RANK: Record<string, number> = { Headliner: 3, Support: 2, Local: 1 }
const CHART_MEMBERS = 8
const DAY_MS = 86_400_000

const showRef = (show: RecapShowRow): ShowRef => ({ id: show.id, title: show.title, dateTime: show.date_time })
const dayNumber = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / DAY_MS
}

/** The highest entry by `value` (the first in `items` order wins a tie) and how many others share that value. */
function pickTop<T>(items: readonly T[], value: (item: T) => number): { item: T; tiedWith: number } | null {
  let best: T | null = null
  let bestValue = 0
  let tied = 0
  for (const item of items) {
    const v = value(item)
    if (v <= 0) continue
    if (best === null || v > bestValue) { best = item; bestValue = v; tied = 0 }
    else if (v === bestValue) tied++
  }
  return best === null ? null : { item: best, tiedWith: tied }
}

/**
 * Competition ranks over a list already sorted best first: an entry shares the rank of the one before it when their
 * values are equal (1, 2, 2, 4).
 */
export function competitionRanks<T>(sorted: readonly T[], value: (item: T) => number): number[] {
  const ranks: number[] = []
  sorted.forEach((item, index) => {
    ranks.push(index > 0 && value(item) === value(sorted[index - 1]) ? ranks[index - 1] : index + 1)
  })
  return ranks
}

/**
 * An artist ranking for one view: All (by shows, then ever headlined, then name) or one billing (by shows in that
 * billing, then name). Ties keep a deterministic order (name, then key) and share a competition rank.
 */
export function rankArtists(ranking: readonly ArtistStat[], position: LineupPosition | null = null): ArtistStat[] {
  const count = (artist: ArtistStat) => (position ? artist.positions[position] : artist.count)
  const sorted = ranking
    .filter((artist) => count(artist) > 0)
    .sort((a, b) => count(b) - count(a)
      || (position ? 0 : Number(b.headlined) - Number(a.headlined))
      || a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
  const ranks = competitionRanks(sorted, count)
  return sorted.map((artist, index) => ({ ...artist, count: count(artist), rank: ranks[index] }))
}

/** Series colours for the community trend chart, stable per attendee key. */
const SERIES_COLOURS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)',
  'var(--primary)', 'var(--palette-warning)', 'var(--muted-foreground)']

/** An attendee key: the account id, or the trimmed stored name of unclaimed imported history. */
export function attendeeKey(rsvp: RecapRsvpRow): string | null {
  if (rsvp.user_id) return rsvp.user_id
  const name = rsvp.name?.trim()
  return name ? `legacy:${name}` : null
}

/** The attendees of one show (deduplicated), or [] before it starts. */
export function showAttendees(show: RecapShowRow, now: Date): string[] {
  if (!hasShowStarted(show.date_time, now)) return []
  const keys = new Set<string>()
  for (const rsvp of show.rsvps ?? []) {
    if (!isAttended(show.date_time, rsvp.status, now)) continue
    const key = attendeeKey(rsvp)
    if (key) keys.add(key)
  }
  return [...keys]
}

interface ShowArtist { key: string; name: string; billing: string | null; artistId: string | null; jsonImage: string | null }

/** The distinct artists of one show: normalized lineup rows when it has any, otherwise its JSON (all unresolved). */
function showArtistsOf(show: RecapShowRow, lineupByShow: ReadonlyMap<string, RecapLineupRow[]>): ShowArtist[] {
  const json = Array.isArray(show.show_artists) ? (show.show_artists as Array<Record<string, unknown>>) : []
  const jsonImage = (name: string): string | null => {
    const match = json.find((entry) => typeof entry?.artist === 'string' && entry.artist.trim() === name)
    return match && isTrustedArtworkUrl(match.image_url) ? match.image_url : null
  }
  const rows = lineupByShow.get(show.id)
  const entries: Array<Omit<ShowArtist, 'key' | 'jsonImage'>> = rows && rows.length > 0
    ? [...rows].sort((a, b) => a.slot - b.slot).map((row) => ({
      name: row.billed_name.trim(),
      billing: row.billing,
      artistId: row.artist_id && UUID.test(row.artist_id) ? row.artist_id : null,
    }))
    : json.map((entry) => ({
      name: typeof entry?.artist === 'string' ? entry.artist.trim() : '',
      billing: typeof entry?.position === 'string' ? entry.position : null,
      artistId: null,
    }))
  const byKey = new Map<string, ShowArtist>()
  for (const entry of entries) {
    if (!entry.name && !entry.artistId) continue
    const key = entry.artistId ? `artist:${entry.artistId}` : `name:${entry.name}`
    const existing = byKey.get(key)
    if (!existing) byKey.set(key, { ...entry, key, jsonImage: jsonImage(entry.name) })
    else if ((BILLING_RANK[entry.billing ?? ''] ?? 0) > (BILLING_RANK[existing.billing ?? ''] ?? 0)) existing.billing = entry.billing
  }
  return [...byKey.values()]
}

interface ShowVenue { key: string; name: string; city: string | null; venueId: string | null }

/** The venue a show counts toward, or null for a placeholder or empty venue without an identity. */
function showVenueOf(show: RecapShowRow, venues: ReadonlyMap<string, RecapVenueRow>): ShowVenue | null {
  const venueId = show.venue_id && UUID.test(show.venue_id) ? show.venue_id : null
  if (venueId) {
    const identity = venues.get(venueId)
    return { key: `venue:${venueId}`, name: identity?.name ?? show.venue?.trim() ?? '', city: identity?.city ?? show.city, venueId }
  }
  const name = show.venue?.trim() ?? ''
  if (!name || isPlaceholderVenueText(name)) return null
  const city = show.city?.trim() || null
  return { key: `text:${name}|${city ?? ''}`, name, city, venueId: null }
}

/** Ranks artist counts: count, then ever-headlined, then name (the original Recap order), then key. */
function artistSummary(
  counts: ReadonlyMap<string, { artist: ShowArtist; count: number; headlined: boolean; positions: Record<LineupPosition, number> }>,
  artists: ReadonlyMap<string, RecapArtistRow>,
  unresolvedEntries: number,
): ArtistSummary {
  const entries = [...counts.values()]
  const ranking = rankArtists(entries.map(({ artist, count, headlined, positions }): ArtistStat => {
    const identity = artist.artistId ? artists.get(artist.artistId) : undefined
    const identityImage = identity && isTrustedArtworkUrl(identity.image_url) ? identity.image_url : null
    return {
      key: artist.key,
      name: identity?.artist_name ?? artist.name,
      disambiguation: identity?.disambiguation ?? null,
      count,
      rank: 0,
      headlined,
      positions: { ...positions },
      artistId: artist.artistId,
      imageUrl: identityImage ?? artist.jsonImage,
      confirmed: artist.artistId !== null,
    }
  }))
  const best = ranking[0]
  const confirmed = entries.filter((entry) => entry.artist.artistId).length
  return {
    ranking,
    mostSeen: best ? { ...best, tiedWith: ranking.filter((artist) => artist.count === best.count).length - 1 } : null,
    unique: { confirmed, unresolvedNames: entries.length - confirmed, total: entries.length },
    unresolvedEntries,
  }
}

function venueSummary(
  counts: ReadonlyMap<string, { venue: ShowVenue; count: number; first: number }>,
  venues: ReadonlyMap<string, RecapVenueRow>,
  showsWithoutVenue: number,
): VenueSummary {
  // Order inside a tie: the venue attended first in the year, as in the original Recap; the tie still shares a rank.
  const ranked = [...counts.values()].sort((a, b) => b.count - a.count || a.first - b.first || a.venue.key.localeCompare(b.venue.key))
  const ranks = competitionRanks(ranked, (entry) => entry.count)
  const stat = ({ venue, count }: { venue: ShowVenue; count: number }, index: number): VenueStat => {
    const identity = venue.venueId ? venues.get(venue.venueId) : undefined
    return {
      key: venue.key,
      name: venue.name,
      city: venue.city,
      count,
      rank: ranks[index],
      venueId: venue.venueId,
      imageUrl: identity && isTrustedArtworkUrl(identity.image_url) ? identity.image_url : null,
      confirmed: venue.venueId !== null,
    }
  }
  const ranking = ranked.map(stat)
  const confirmed = ranked.filter((entry) => entry.venue.venueId).length
  return {
    ranking,
    topVenue: ranking[0] ? { ...ranking[0], tiedWith: ranking.filter((venue) => venue.count === ranking[0].count).length - 1 } : null,
    unique: { confirmed, unresolvedNames: ranked.length - confirmed, total: ranked.length },
    showsWithoutVenue,
  }
}

/** Artist and venue counts over a set of shows, each show weighted (1 for one member; attendees for the community). */
function tally(
  shows: ReadonlyArray<{ show: RecapShowRow; weight: number; order: number }>,
  lineupByShow: ReadonlyMap<string, RecapLineupRow[]>,
  venues: ReadonlyMap<string, RecapVenueRow>,
) {
  const artistCounts = new Map<string, { artist: ShowArtist; count: number; headlined: boolean; positions: Record<LineupPosition, number> }>()
  const venueCounts = new Map<string, { venue: ShowVenue; count: number; first: number }>()
  let unresolvedEntries = 0
  let showsWithoutVenue = 0
  for (const { show, weight, order } of shows) {
    for (const artist of showArtistsOf(show, lineupByShow)) {
      if (!artist.artistId) unresolvedEntries++
      const entry = artistCounts.get(artist.key)
        ?? { artist, count: 0, headlined: false, positions: { Headliner: 0, Support: 0, Local: 0 } }
      entry.count += weight
      if (artist.billing === 'Headliner') entry.headlined = true
      if (artist.billing === 'Headliner' || artist.billing === 'Support' || artist.billing === 'Local') entry.positions[artist.billing] += weight
      if (!entry.artist.jsonImage && artist.jsonImage) entry.artist = { ...entry.artist, jsonImage: artist.jsonImage }
      artistCounts.set(artist.key, entry)
    }
    const venue = showVenueOf(show, venues)
    if (!venue) { showsWithoutVenue++; continue }
    if (!venue.venueId) showsWithoutVenue++
    const entry = venueCounts.get(venue.key) ?? { venue, count: 0, first: order }
    entry.count += weight
    venueCounts.set(venue.key, entry)
  }
  return { artistCounts, venueCounts, unresolvedEntries, showsWithoutVenue }
}

function busiestMonth(monthly: readonly number[]) {
  const best = pickTop(monthly.map((count, monthIndex) => ({ monthIndex, count })), (m) => m.count)
  return best ? { month: MONTH_NAMES[best.item.monthIndex], monthIndex: best.item.monthIndex, count: best.item.count, tiedWith: best.tiedWith } : null
}

function busiestDay(counts: readonly number[]) {
  const best = pickTop(counts.map((count, index) => ({ index, count })), (d) => d.count)
  return best ? { day: WEEKDAY_NAMES[best.item.index], count: best.item.count, tiedWith: best.tiedWith } : null
}

/** Longest run of consecutive months with at least one show. */
function monthStreak(monthly: readonly number[]): number {
  let best = 0
  let run = 0
  for (const count of monthly) {
    run = count > 0 ? run + 1 : 0
    best = Math.max(best, run)
  }
  return best
}

// ---- The recap -------------------------------------------------------------------------------------------------

export function buildRecap(input: RecapInput): RecapData {
  const { year, viewerId, now, venues, artists, members } = input
  const shows = [...new Map(input.shows.map((show) => [show.id, show])).values()]
    .filter((show) => hasShowStarted(show.date_time, now))
    .sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time))
  const lineupByShow = new Map<string, RecapLineupRow[]>()
  for (const row of input.lineup) lineupByShow.set(row.show_id, [...(lineupByShow.get(row.show_id) ?? []), row])

  // Attendees per show, and every attendee's shows (chronological).
  const attendeesByShow = new Map<string, string[]>()
  const showsByAttendee = new Map<string, RecapShowRow[]>()
  const nameOf = new Map<string, string>()
  for (const show of shows) {
    const keys = showAttendees(show, now)
    attendeesByShow.set(show.id, keys)
    for (const key of keys) showsByAttendee.set(key, [...(showsByAttendee.get(key) ?? []), show])
    for (const rsvp of show.rsvps ?? []) {
      const key = attendeeKey(rsvp)
      if (key && !rsvp.user_id && !nameOf.has(key)) nameOf.set(key, rsvp.name!.trim())
    }
  }

  const memberRef = (key: string): MemberRef => {
    if (key.startsWith('legacy:')) {
      return { key, displayName: nameOf.get(key) ?? key.slice(7), userId: null, username: null, avatarUrl: null, historical: true }
    }
    const profile = members.get(key)
    return {
      key,
      displayName: profile?.display_name ?? 'Member',
      userId: profile ? key : null,
      username: profile?.username ?? null,
      avatarUrl: profile?.avatar_url ?? null,
      historical: false,
    }
  }

  const monthlyOf = (list: readonly RecapShowRow[]) => {
    const counts = new Array<number>(12).fill(0)
    for (const show of list) counts[showMonth(show.date_time)]++
    return counts
  }

  // ---- Leaderboard ----
  const monthlyByAttendee = new Map([...showsByAttendee].map(([key, list]) => [key, monthlyOf(list)]))
  const board = [...showsByAttendee.entries()].map(([key, list]) => ({
    ...memberRef(key), totalShows: list.length, mostActiveMonthCount: Math.max(...monthlyByAttendee.get(key)!),
  })).sort((a, b) => b.totalShows - a.totalShows || b.mostActiveMonthCount - a.mostActiveMonthCount
    || a.displayName.localeCompare(b.displayName) || a.key.localeCompare(b.key))
  const leaderboard: LeaderboardEntry[] = board.map((entry) => ({
    ...entry,
    rank: 1 + board.filter((other) => other.totalShows > entry.totalShows).length,
  }))

  // ---- Personal ----
  const mine = showsByAttendee.get(viewerId) ?? []
  const myMonthly = monthlyOf(mine)
  const myDays = [...new Set(mine.map((show) => showDay(show.date_time)))].sort()
  let longestGap: RecapData['personal']['longestGap'] = null
  for (let i = 0; i + 1 < mine.length; i++) {
    const days = dayNumber(showDay(mine[i + 1].date_time)) - dayNumber(showDay(mine[i].date_time))
    if (days > 0 && (!longestGap || days > longestGap.days)) longestGap = { days, from: showRef(mine[i]), to: showRef(mine[i + 1]) }
  }
  const runs: string[][] = []
  let backToBackCount = 0
  for (let i = 0; i + 1 < myDays.length; i++) {
    if (dayNumber(myDays[i + 1]) - dayNumber(myDays[i]) !== 1) continue
    backToBackCount++
    const run = runs.at(-1)
    if (run && run.at(-1) === myDays[i]) run.push(myDays[i + 1])
    else runs.push([myDays[i], myDays[i + 1]])
  }
  const myWeekdays = new Array<number>(7).fill(0)
  for (const show of mine) myWeekdays[showWeekday(show.date_time)]++
  const myTally = tally(mine.map((show, order) => ({ show, weight: 1, order })), lineupByShow, venues)
  const myArtists = artistSummary(myTally.artistCounts, artists, myTally.unresolvedEntries)
  const myEntry = leaderboard.find((entry) => entry.key === viewerId)
  const currentYear = showYear(now)
  const complete = year < currentYear
  const monthsCovered = complete ? 12 : year === currentYear ? showMonth(now) + 1 : 0

  // ---- Community ----
  const attended = shows.filter((show) => (attendeesByShow.get(show.id) ?? []).length > 0)
  const groupMonthly = new Array<number>(12).fill(0)
  const groupWeekdays = new Array<number>(7).fill(0)
  for (const show of attended) {
    const people = attendeesByShow.get(show.id)!.length
    groupMonthly[showMonth(show.date_time)] += people
    groupWeekdays[showWeekday(show.date_time)] += people
  }
  const groupTally = tally(
    attended.map((show, order) => ({ show, weight: attendeesByShow.get(show.id)!.length, order })),
    lineupByShow,
    venues,
  )
  const soloCounts = new Map<string, number>()
  for (const show of attended) {
    const people = attendeesByShow.get(show.id)!
    if (people.length === 1) soloCounts.set(people[0], (soloCounts.get(people[0]) ?? 0) + 1)
  }
  const diversity = (list: readonly RecapShowRow[]) => {
    const keys = new Set<string>()
    for (const show of list) for (const artist of showArtistsOf(show, lineupByShow)) keys.add(artist.key)
    return list.length > 0 ? keys.size / list.length : 0
  }
  const attendances = leaderboard.reduce((sum, entry) => sum + entry.totalShows, 0)
  const crowd = pickTop(attended, (show) => attendeesByShow.get(show.id)!.length)
  const memberTop = <K extends string>(field: K, value: (entry: LeaderboardEntry) => number) => {
    const best = pickTop(leaderboard, value)
    return best ? { member: memberRef(best.item.key), [field]: value(best.item), tiedWith: best.tiedWith } as Tied<{ member: MemberRef } & Record<K, number>> : null
  }

  return {
    year,
    complete,
    monthsCovered,
    personal: {
      totalShows: mine.length,
      avgPerMonth: monthsCovered > 0 ? mine.length / monthsCovered : 0,
      monthlyCounts: myMonthly,
      busiestMonth: busiestMonth(myMonthly),
      rank: myEntry
        ? { position: myEntry.rank, total: leaderboard.length, tiedWith: leaderboard.filter((entry) => entry.rank === myEntry.rank).length - 1 }
        : null,
      firstShow: mine[0] ? showRef(mine[0]) : null,
      lastShow: mine.at(-1) ? showRef(mine.at(-1)!) : null,
      longestGap,
      backToBack: { count: backToBackCount, runs },
      mostCommonDay: busiestDay(myWeekdays),
      solos: soloCounts.get(viewerId) ?? 0,
      artistDiversity: mine.length > 0 ? myArtists.unique.total / mine.length : 0,
      artists: myArtists,
      venues: venueSummary(myTally.venueCounts, venues, myTally.showsWithoutVenue),
      flyers: mine.map((show) => show.poster_url).filter(isTrustedArtworkUrl),
    },
    community: {
      showsHeld: shows.length,
      attendances,
      attendees: leaderboard.length,
      averagePerAttendee: leaderboard.length > 0 ? attendances / leaderboard.length : 0,
      busiestMonth: busiestMonth(groupMonthly),
      mostPopularDay: busiestDay(groupWeekdays),
      mostPeopleInOneShow: crowd ? { show: showRef(crowd.item), count: attendeesByShow.get(crowd.item.id)!.length, tiedWith: crowd.tiedWith } : null,
      mostActive: memberTop('count', (entry) => entry.totalShows),
      mostSolos: memberTop('count', (entry) => soloCounts.get(entry.key) ?? 0),
      biggestStreak: memberTop('streak', (entry) => monthStreak(monthlyByAttendee.get(entry.key)!)),
      mostDiverse: memberTop('diversity', (entry) => diversity(showsByAttendee.get(entry.key)!)),
      artists: artistSummary(groupTally.artistCounts, artists, groupTally.unresolvedEntries),
      venues: venueSummary(groupTally.venueCounts, venues, groupTally.showsWithoutVenue),
      leaderboard,
      monthlyData: board.slice(0, CHART_MEMBERS).map((entry, index) => ({
        key: entry.key,
        displayName: entry.displayName,
        monthlyCounts: monthlyByAttendee.get(entry.key)!,
        color: SERIES_COLOURS[index % SERIES_COLOURS.length],
      })),
    },
  }
}
