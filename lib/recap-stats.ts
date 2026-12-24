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
//     identity; an unresolved entry counts under its conservatively normalized billed name, kept apart from every identity (never merged
//     by name, never dropped). One show counts an artist once, however often the lineup lists them;
//   * a member's artist figures include only the artists they saw (lib/artist-attendance entriesSeen); a community
//     artist count is the number of attendees who saw that artist. Show, venue and billing facts of the event do not
//     change, and an unclaimed name always saw every artist;
//   * venues count the venue identity when the show has one, otherwise the stored venue text and city. Placeholder
//     text (TBA, Unknown and the like, the MIG-030 list) and empty text are not a venue;
//   * the distinct-artist headline includes canonical and unresolved artists. Member-facing totals do not disclose
//     linkage status. Distinct venues keep their existing identity-or-text definition;
//   * rankings are complete (every artist or venue of the year). The order inside a tie is the shared presentation
//     order (lib/attendance-order.ts) and never changes a count. Competition ranks (1, 2, 2, 4) are carried for the
//     community lists; personal lists show counts only;
//   * per month divides by the months the year covers: 12 for a finished year, January through the current Eastern
//     month (counted whole) for the current year;
//   * All time (MAINT-14) is the same calculation over every show, never a sum of annual results. Only its time buckets
//     differ: Eastern years (zero years from the first attended one), specific months of specific years, and streaks and
//     breaks that carry across New Year. It has no per-month figure.
// No expense, ticket, badge or authentication data is read or returned here: spending stays in the owner-only costs
// summary and badges in the owner-only badges endpoint.
import { hasShowStarted, isAttended } from '@/lib/attendance'
import { showDay, showMonth, showWeekday, showYear } from '@/lib/show-calendar'
import { venueAttendanceKey, isTrustedArtworkUrl, type LineupPosition } from '@/lib/entities'
import { artistsAtShow, attendeeKey, entriesSeen, type Overrides } from '@/lib/artist-attendance'
import { placeLabel } from '@/lib/place-label'
import { attendanceCounts, type SetFigures } from '@/lib/performances'
import { compareArtistAttendance, compareVenueAttendance } from '@/lib/attendance-order'
import { DEFINITIONS, TRACKS } from '@/lib/achievements/catalogue'
export { attendeeKey } from '@/lib/artist-attendance'

/** A Recap covers one Eastern calendar year, or the whole recorded history. */
export type RecapPeriod = number | 'all'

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
  /** Optional trusted display artwork only; never used for artist attendance calculations. */
  show_artists?: unknown
  /** The show's flyer. Trusted addresses only: the member's own attended shows and the community's biggest turnout. */
  poster_url?: string | null
  /** The show belongs to a Festival group, so it is a festival day (V2.1 Task 6). */
  festival?: boolean
  /** The group's type as read; the route turns it into `festival` and never returns it. */
  series?: { type: string | null } | Array<{ type: string | null }> | null
  rsvps?: RecapRsvpRow[] | null
}
export interface RecapLineupRow {
  id?: string; show_id: string; slot: number; billed_name: string; billing: string | null; artist_id: string | null
  /** A specialty set label and a back-to-back group (V2.1 Task 6); absent for a regular, solo set. */
  set_tag?: string | null
  b2b_group?: number | null
}
export interface RecapArtistRow { id: string; artist_name: string; disambiguation: string | null; image_url: string | null }
export interface RecapVenueRow { id: string; name: string; city: string; image_url: string | null; region?: string | null; country?: string | null }
export interface RecapMemberRow { display_name: string; username?: string | null; avatar_url?: string | null }

export interface RecapInput {
  year: number
  viewerId: string
  now: Date
  /** The year's shows, already limited to [Eastern Jan 1, min(now, next Jan 1)). */
  shows: readonly RecapShowRow[]
  lineup: readonly RecapLineupRow[]
  /** Artist selections of members who did not see every artist (MAINT-09). Everyone else saw the whole lineup. */
  overrides?: Overrides
  artists: ReadonlyMap<string, RecapArtistRow>
  venues: ReadonlyMap<string, RecapVenueRow>
  /** Profiles of the member accounts that attended (display name, username, avatar). */
  members: ReadonlyMap<string, RecapMemberRow>
}

// ---- Output ----------------------------------------------------------------------------------------------------

export interface ShowRef { id: string; title: string; dateTime: string }

/** What a show's poster needs: its trusted address, or the words its generated artwork is drawn from. */
export interface PosterShow extends ShowRef { venue: string; city: string | null; poster: string | null }

/** One show the member attended: the poster chart, the highlights that point into it and the posters beside a venue. */
export interface AttendedShow extends PosterShow {
  /** The venue ranking's key; null for a placeholder venue. */
  venueKey: string | null
  festival: boolean
  /** The other artists the member saw: everyone at a festival, otherwise everyone below the headliner. */
  acts: string[]
  /** No other member went. */
  solo: boolean
}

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
  /** Shows (or, for the community, sightings) per billing, for the Headliners, Support and Local views. */
  positions: Record<LineupPosition, number>
  /** Start of the most recent counted show (milliseconds), overall and per billing; 0 when never. Tie order only. */
  lastSeen: number
  lastSeenAs: Record<LineupPosition, number>
  /** Set only for a confirmed identity: the artist page link. */
  artistId: string | null
  imageUrl: string | null
  confirmed: boolean
  /** Spotify monthly listeners from the stored snapshot (WS-H). Orders equals in the Festival Lineup artwork only; absent or null = unknown. Never shown. */
  popularity?: number | null
}

export interface VenueStat {
  key: string
  name: string
  city: string | null
  count: number
  /** Competition rank: equal counts share a rank. */
  rank: number
  /** Start of the most recent counted visit (milliseconds). Tie order only. */
  lastSeen: number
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

/** The member's figures that mean the same for a year and for All time. */
export interface PersonalFigures {
  totalShows: number
  /** Every attended show, oldest first: exactly `totalShows` of them. */
  shows: AttendedShow[]
  /** Competition rank among the period's attendees; `tiedWith` counts the others on the same total. */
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
  /** Sets seen, back-to-back and specialty sets, repeated sets and festival days (the shared engine, lib/performances.ts). Shows are unchanged. */
  sets: SetFigures
}

export interface CommunityFigures {
  showsHeld: number
  attendances: number
  attendees: number
  averagePerAttendee: number
  mostPopularDay: Tied<{ day: string; count: number }> | null
  mostPeopleInOneShow: Tied<{ show: PosterShow; count: number }> | null
  mostActive: Tied<{ member: MemberRef; count: number }> | null
  mostSolos: Tied<{ member: MemberRef; count: number }> | null
  biggestStreak: Tied<{ member: MemberRef; streak: number }> | null
  mostDiverse: Tied<{ member: MemberRef; diversity: number }> | null
  artists: ArtistSummary
  venues: VenueSummary
  leaderboard: LeaderboardEntry[]
}

export interface RecapData {
  year: number
  /** True once the Eastern year has ended; false for the current year so far. */
  complete: boolean
  /** Months the year covers: 12 when complete, otherwise January through the current Eastern month. */
  monthsCovered: number
  /** The years Recap offers, newest first (added by the route). */
  availableYears?: number[]
  /** FT-0197: the earlier year's figures for the year-over-year line (added by the route); null or absent when there is nothing to compare. */
  comparison?: import('@/lib/recap-comparison').RecapComparison | null
  personal: PersonalFigures & {
    /** totalShows / monthsCovered. */
    avgPerMonth: number
    monthlyCounts: number[]
    busiestMonth: Tied<{ month: string; monthIndex: number; count: number }> | null
    /** Equal positive show counts in at least `EQUAL_MONTH_RUN_MINIMUM` consecutive finished months of the year. */
    equalMonthRun: EqualMonthRun | null
    /** One trusted flyer address per attended show that has one, oldest first (MAINT-08.4). */
    flyers: string[]
  }
  community: CommunityFigures & {
    busiestMonth: Tied<{ month: string; monthIndex: number; count: number }> | null
    monthlyData: Array<{ key: string; displayName: string; monthlyCounts: number[]; color: string }>
  }
}

export interface YearCount { year: number; count: number }
export interface MonthRef { year: number; monthIndex: number }
/** The highest year or month; the earliest is named and the others on the same count are listed. */
export interface TopYear { year: number; count: number; ties: number[] }
export interface TopMonth extends MonthRef { count: number; ties: MonthRef[] }
/** The longest run of consecutive calendar months with a show; `tiedWith` counts other runs as long. */
export interface MonthStreak { months: number; from: MonthRef; to: MonthRef; tiedWith: number }
/**
 * The most notable run of consecutive calendar months in which the member attended the same positive number of shows
 * (for example three shows in each of March, April and May). It is not the nonzero streak (any count, `MonthStreak`) and
 * not a tied top month. `otherRuns` counts the other qualifying runs, so a copy line can say there were more.
 */
export interface EqualMonthRun { months: number; showsPerMonth: number; from: MonthRef; to: MonthRef; otherRuns: number }
/** The member's nth attended show, for the Show Attendance badge counts. */
export interface Milestone { n: number; show: ShowRef; venue: string; poster: string | null }

export interface LifetimeRecap {
  year: 'all'
  /** The Eastern year still in progress. */
  currentYear: number
  availableYears?: number[]
  personal: PersonalFigures & {
    /** The member's first attended year to the current one, years without a show included. */
    years: YearCount[]
    activeYears: number
    busiestYear: TopYear | null
    busiestMonth: TopMonth | null
    streak: MonthStreak | null
    /** As the annual run; it may cross New Year. */
    equalMonthRun: EqualMonthRun | null
    milestones: Milestone[]
    /** As the annual flyers, each with its show's year so that artwork can balance them. */
    flyers: Array<{ url: string; year: number }>
  }
  community: CommunityFigures & {
    /** Attendances per year, from the first year anyone attended. */
    years: YearCount[]
    busiestYear: TopYear | null
    busiestMonth: TopMonth | null
    yearlyData: Array<{ key: string; displayName: string; counts: number[]; color: string }>
  }
}

export type AnyRecap = RecapData | LifetimeRecap
export const isLifetime = (recap: AnyRecap): recap is LifetimeRecap => recap.year === 'all'

/** Every Eastern year with a show that has started, plus the current year; newest first. */
export function availableYears(shows: ReadonlyArray<{ date_time: string }>, now: Date): number[] {
  const years = new Set([showYear(now)])
  for (const show of shows) if (hasShowStarted(show.date_time, now)) years.add(showYear(show.date_time))
  return [...years].sort((a, b) => b - a)
}

// ---- Helpers ---------------------------------------------------------------------------------------------------

const CHART_MEMBERS = 8
const DAY_MS = 86_400_000

const showRef = (show: RecapShowRow): ShowRef => ({ id: show.id, title: show.title, dateTime: show.date_time })
const posterShow = (show: RecapShowRow, venues: ReadonlyMap<string, RecapVenueRow>): PosterShow & { venueKey: string | null } => {
  const venue = showVenueOf(show, venues)
  return {
    ...showRef(show), venue: venue?.name ?? '', city: venue?.city ?? null, venueKey: venue?.key ?? null,
    poster: isTrustedArtworkUrl(show.poster_url) ? show.poster_url : null,
  }
}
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
 * An artist ranking for one view: All, or one billing. Both follow the shared order; in a billing view every figure,
 * tie-breaks included, comes from the appearances in that billing alone.
 */
export function rankArtists(ranking: readonly ArtistStat[], position: LineupPosition | null = null): ArtistStat[] {
  const facts = (artist: ArtistStat) => {
    const count = position ? artist.positions[position] : artist.count
    return {
      key: artist.key,
      name: artist.name,
      count,
      headlined: position ? (position === 'Headliner' ? count : 0) : artist.positions.Headliner,
      supported: position ? (position === 'Support' ? count : 0) : artist.positions.Support,
      lastSeen: position ? artist.lastSeenAs[position] : artist.lastSeen,
    }
  }
  const sorted = ranking
    .map((artist) => ({ artist, facts: facts(artist) }))
    .filter((entry) => entry.facts.count > 0)
    .sort((a, b) => compareArtistAttendance(a.facts, b.facts))
  const ranks = competitionRanks(sorted, (entry) => entry.facts.count)
  return sorted.map(({ artist, facts }, index) => ({ ...artist, count: facts.count, rank: ranks[index] }))
}

/** Series colours for the community trend chart, stable per attendee key. */
const SERIES_COLOURS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)',
  'var(--primary)', 'var(--palette-warning)', 'var(--muted-foreground)']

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

export interface ShowArtist { key: string; name: string; billing: string | null; artistId: string | null; jsonImage: string | null }

/** Worked out once per show and set of lineups: every attendee of a show asks for the same artists. */
const artistsOfLineups = new WeakMap<ReadonlyMap<string, RecapLineupRow[]>, Map<RecapShowRow, readonly ShowArtist[]>>()

/** The distinct artists of one show, from the authoritative normalized lineup. `lineupByShow` is complete before the first call. */
export function showArtistsOf(show: RecapShowRow, lineupByShow: ReadonlyMap<string, RecapLineupRow[]>): readonly ShowArtist[] {
  let known = artistsOfLineups.get(lineupByShow)
  if (!known) artistsOfLineups.set(lineupByShow, known = new Map())
  let artists = known.get(show)
  if (!artists) known.set(show, artists = readShowArtists(show, lineupByShow))
  return artists
}

function readShowArtists(show: RecapShowRow, lineupByShow: ReadonlyMap<string, RecapLineupRow[]>): ShowArtist[] {
  // Retain trusted display artwork from billing JSON, without deriving identities, billing or credits from it.
  const json = Array.isArray(show.show_artists) ? show.show_artists as Array<Record<string, unknown>> : []
  return artistsAtShow(lineupByShow.get(show.id) ?? []).map((artist) => {
    const image = json.find((entry) => typeof entry?.artist === 'string' && entry.artist.trim() === artist.name)?.image_url
    return { ...artist, jsonImage: isTrustedArtworkUrl(image) ? image : null }
  })
}

/** `city` is for display only (lib/place-label.ts); the key is what is counted. */
export interface ShowVenue { key: string; name: string; city: string | null; venueId: string | null }

/** The venue a show counts toward, or null for a placeholder or empty venue without an identity. */
export function showVenueOf(show: RecapShowRow, venues: ReadonlyMap<string, RecapVenueRow>): ShowVenue | null {
  const key = venueAttendanceKey(show)
  if (!key) return null
  const venueId = key.startsWith('venue:') ? show.venue_id : null
  if (venueId) {
    const identity = venues.get(venueId)
    return { key, name: identity?.name ?? show.venue?.trim() ?? '', city: identity ? placeLabel(identity) : show.city, venueId }
  }
  const name = show.venue?.trim() ?? ''
  const city = show.city?.trim() || null
  return { key, name, city, venueId: null }
}

interface ArtistTally {
  artist: ShowArtist
  count: number
  positions: Record<LineupPosition, number>
  lastSeen: number
  lastSeenAs: Record<LineupPosition, number>
}

/** Ranks artist counts in the shared order. */
function artistSummary(
  counts: ReadonlyMap<string, ArtistTally>,
  artists: ReadonlyMap<string, RecapArtistRow>,
  unresolvedEntries: number,
): ArtistSummary {
  const entries = [...counts.values()]
  const ranking = rankArtists(entries.map(({ artist, count, positions, lastSeen, lastSeenAs }): ArtistStat => {
    const identity = artist.artistId ? artists.get(artist.artistId) : undefined
    const identityImage = identity && isTrustedArtworkUrl(identity.image_url) ? identity.image_url : null
    return {
      key: artist.key,
      name: identity?.artist_name ?? artist.name,
      disambiguation: identity?.disambiguation ?? null,
      count,
      rank: 0,
      positions: { ...positions },
      lastSeen,
      lastSeenAs: { ...lastSeenAs },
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

interface VenueTally { venue: ShowVenue; count: number; lastSeen: number }

function venueSummary(
  counts: ReadonlyMap<string, VenueTally>,
  venues: ReadonlyMap<string, RecapVenueRow>,
  showsWithoutVenue: number,
): VenueSummary {
  const facts = ({ venue, count, lastSeen }: VenueTally) => ({ key: venue.key, name: venue.name, count, lastSeen })
  const ranked = [...counts.values()].sort((a, b) => compareVenueAttendance(facts(a), facts(b)))
  const ranks = competitionRanks(ranked, (entry) => entry.count)
  const stat = ({ venue, count, lastSeen }: VenueTally, index: number): VenueStat => {
    const identity = venue.venueId ? venues.get(venue.venueId) : undefined
    return {
      key: venue.key,
      name: venue.name,
      city: venue.city,
      count,
      rank: ranks[index],
      lastSeen,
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

/** The artist keys one attendee saw at a show, or null for all of them. */
export function seenBy(showId: string, attendee: string, lineupByShow: ReadonlyMap<string, RecapLineupRow[]>, overrides?: Overrides) {
  const selected = overrides?.get(showId)?.get(attendee)
  return selected ? new Set(artistsAtShow(entriesSeen(lineupByShow.get(showId) ?? [], selected)).map((artist) => artist.key)) : null
}

/**
 * Artist and venue counts over a set of shows for the given attendees (one member, or everyone for the community). A
 * venue counts every attendee; an artist counts the attendees who saw them.
 */
function tally(
  shows: ReadonlyArray<{ show: RecapShowRow; attendees: readonly string[] }>,
  lineupByShow: ReadonlyMap<string, RecapLineupRow[]>,
  venues: ReadonlyMap<string, RecapVenueRow>,
  overrides?: Overrides,
) {
  const artistCounts = new Map<string, ArtistTally>()
  const venueCounts = new Map<string, VenueTally>()
  let unresolvedEntries = 0
  let showsWithoutVenue = 0
  for (const { show, attendees } of shows) {
    const when = Date.parse(show.date_time)
    const selections = attendees.flatMap((attendee) => seenBy(show.id, attendee, lineupByShow, overrides) ?? [])
    for (const artist of showArtistsOf(show, lineupByShow)) {
      const weight = attendees.length - selections.filter((seen) => !seen.has(artist.key)).length
      if (weight <= 0) continue
      if (!artist.artistId) unresolvedEntries++
      const entry = artistCounts.get(artist.key) ?? {
        artist, count: 0, positions: { Headliner: 0, Support: 0, Local: 0 }, lastSeen: 0, lastSeenAs: { Headliner: 0, Support: 0, Local: 0 },
      }
      entry.count += weight
      entry.lastSeen = Math.max(entry.lastSeen, when)
      if (artist.billing === 'Headliner' || artist.billing === 'Support' || artist.billing === 'Local') {
        entry.positions[artist.billing] += weight
        entry.lastSeenAs[artist.billing] = Math.max(entry.lastSeenAs[artist.billing], when)
      }
      if (!entry.artist.jsonImage && artist.jsonImage) entry.artist = { ...entry.artist, jsonImage: artist.jsonImage }
      artistCounts.set(artist.key, entry)
    }
    const venue = showVenueOf(show, venues)
    if (!venue) { showsWithoutVenue++; continue }
    if (!venue.venueId) showsWithoutVenue++
    const entry = venueCounts.get(venue.key) ?? { venue, count: 0, lastSeen: 0 }
    entry.count += attendees.length
    entry.lastSeen = Math.max(entry.lastSeen, when)
    venueCounts.set(venue.key, entry)
  }
  return { artistCounts, venueCounts, unresolvedEntries, showsWithoutVenue }
}

/** One calendar month of one year, as a number that counts on across New Year. */
const monthNumber = (iso: string) => showYear(iso) * 12 + showMonth(iso)
const monthRef = (value: number): MonthRef => ({ year: Math.floor(value / 12), monthIndex: value % 12 })

function countBy<T>(items: readonly T[], key: (item: T) => number): Map<number, number> {
  const counts = new Map<number, number>()
  for (const item of items) {
    const value = key(item)
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return counts
}

/** The highest count: the earliest key is named, the others on that count follow in order. */
function highest(counts: ReadonlyMap<number, number>) {
  const count = Math.max(0, ...counts.values())
  const [key, ...ties] = [...counts].filter((entry) => entry[1] === count).map((entry) => entry[0]).sort((a, b) => a - b)
  return count > 0 ? { key, count, ties } : null
}

const topYear = (counts: ReadonlyMap<number, number>): TopYear | null => {
  const best = highest(counts)
  return best ? { year: best.key, count: best.count, ties: best.ties } : null
}

const topMonth = (counts: ReadonlyMap<number, number>): TopMonth | null => {
  const best = highest(counts)
  return best ? { ...monthRef(best.key), count: best.count, ties: best.ties.map(monthRef) } : null
}

/** Every year from the first counted one to `last`, years without a count included. */
function yearSpan(counts: ReadonlyMap<number, number>, last: number): YearCount[] {
  if (!counts.size) return []
  const first = Math.min(...counts.keys())
  return Array.from({ length: last - first + 1 }, (_, i) => ({ year: first + i, count: counts.get(first + i) ?? 0 }))
}

function busiestMonth(monthly: readonly number[]) {
  const best = pickTop(monthly.map((count, monthIndex) => ({ monthIndex, count })), (m) => m.count)
  return best ? { month: MONTH_NAMES[best.item.monthIndex], monthIndex: best.item.monthIndex, count: best.item.count, tiedWith: best.tiedWith } : null
}

function busiestDay(counts: readonly number[]) {
  const best = pickTop(counts.map((count, index) => ({ index, count })), (d) => d.count)
  return best ? { day: WEEKDAY_NAMES[best.item.index], count: best.item.count, tiedWith: best.tiedWith } : null
}

/** The longest run of consecutive months with at least one show, from the shows' month numbers. */
function monthStreak(months: readonly number[]): MonthStreak | null {
  const sorted = [...new Set(months)].sort((a, b) => a - b)
  let best: [number, number] | null = null
  let tiedWith = 0
  let start = sorted[0]
  sorted.forEach((month, i) => {
    if (i && month !== sorted[i - 1] + 1) start = month
    if (sorted[i + 1] === month + 1) return
    const length = month - start + 1
    const longest = best ? best[1] - best[0] + 1 : 0
    if (length > longest) { best = [start, month]; tiedWith = 0 } else if (length === longest) tiedWith++
  })
  if (!best) return null
  const [from, to] = best as [number, number]
  return { months: to - from + 1, from: monthRef(from), to: monthRef(to), tiedWith }
}

/** The fewest consecutive months with the same positive show count that Recap names (FT-0194, PL-54). */
export const EQUAL_MONTH_RUN_MINIMUM = 3

/**
 * The most notable run of consecutive months with the same positive show count, from each month's attended shows
 * (month number to count, as `monthNumber` counts them; a month without an entry or with 0 shows breaks a run).
 * Months after `lastCountedMonth` are ignored: a month still in progress is not a finished count, so it neither starts
 * nor extends a run. A run is maximal (3, 3, 3, 3 is one run of four, never two of three). The most notable run is the
 * longest; then the higher count per month; then the earliest, as every Recap tie names the earliest first (DEC-150).
 */
export function equalMonthRun(counts: ReadonlyMap<number, number>, lastCountedMonth = Infinity): EqualMonthRun | null {
  const months = [...counts].filter(([month, count]) => count > 0 && month <= lastCountedMonth).sort((a, b) => a[0] - b[0])
  const runs: Array<{ from: number; to: number; count: number }> = []
  months.forEach(([month, count], index) => {
    const last = runs.at(-1)
    if (index > 0 && last && last.to === month - 1 && last.count === count) last.to = month
    else runs.push({ from: month, to: month, count })
  })
  const qualifying = runs.filter((run) => run.to - run.from + 1 >= EQUAL_MONTH_RUN_MINIMUM)
  const best = qualifying.reduce<(typeof qualifying)[number] | null>((top, run) => {
    if (!top) return run
    const [length, topLength] = [run.to - run.from, top.to - top.from]
    return length > topLength || (length === topLength && run.count > top.count) ? run : top
  }, null)
  return best
    ? { months: best.to - best.from + 1, showsPerMonth: best.count, from: monthRef(best.from), to: monthRef(best.to), otherRuns: qualifying.length - 1 }
    : null
}

/** The last month whose count is final: the month before the Eastern month `now` falls in. */
const lastFinishedMonth = (now: Date) => showYear(now) * 12 + showMonth(now) - 1

// ---- The recap -------------------------------------------------------------------------------------------------

/** The counting shared by a year and All time, over whatever shows it is given. */
function figures(input: Omit<RecapInput, 'year'>) {
  const { viewerId, now, venues, artists, members } = input
  const shows = [...new Map(input.shows.map((show) => [show.id, show])).values()]
    .filter((show) => hasShowStarted(show.date_time, now))
    .sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
  const lineupByShow = new Map<string, RecapLineupRow[]>()
  for (const row of input.lineup) lineupByShow.set(row.show_id, [...(lineupByShow.get(row.show_id) ?? []), row])

  // Attendees per show, and every attendee's shows (chronological).
  const attendeesByShow = new Map<string, string[]>()
  const showsByAttendee = new Map<string, RecapShowRow[]>()
  const nameOf = new Map<string, string>()
  for (const show of shows) {
    const keys = showAttendees(show, now)
    attendeesByShow.set(show.id, keys)
    for (const key of keys) {
      const theirs = showsByAttendee.get(key)
      if (theirs) theirs.push(show)
      else showsByAttendee.set(key, [show])
    }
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

  // ---- Leaderboard ----
  // The second key is the attendee's best single month (within one year, the same as its best month of the year).
  const monthsByAttendee = new Map([...showsByAttendee].map(([key, list]) => [key, list.map((show) => monthNumber(show.date_time))]))
  const board = [...showsByAttendee.entries()].map(([key, list]) => ({
    ...memberRef(key), totalShows: list.length, mostActiveMonthCount: Math.max(...countBy(monthsByAttendee.get(key)!, (month) => month).values()),
  })).sort((a, b) => b.totalShows - a.totalShows || b.mostActiveMonthCount - a.mostActiveMonthCount
    || a.displayName.localeCompare(b.displayName) || a.key.localeCompare(b.key))
  const leaderboard: LeaderboardEntry[] = board.map((entry) => ({
    ...entry,
    rank: 1 + board.filter((other) => other.totalShows > entry.totalShows).length,
  }))

  // ---- Personal ----
  const mine = showsByAttendee.get(viewerId) ?? []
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
  const myTally = tally(mine.map((show) => ({ show, attendees: [viewerId] })), lineupByShow, venues, input.overrides)
  const myArtists = artistSummary(myTally.artistCounts, artists, myTally.unresolvedEntries)
  const myEntry = leaderboard.find((entry) => entry.key === viewerId)
  // ---- Community ----
  const attended = shows.filter((show) => (attendeesByShow.get(show.id) ?? []).length > 0)
  const groupWeekdays = new Array<number>(7).fill(0)
  for (const show of attended) groupWeekdays[showWeekday(show.date_time)] += attendeesByShow.get(show.id)!.length
  const groupTally = tally(
    attended.map((show) => ({ show, attendees: attendeesByShow.get(show.id)! })),
    lineupByShow,
    venues,
    input.overrides,
  )
  const soloCounts = new Map<string, number>()
  for (const show of attended) {
    const people = attendeesByShow.get(show.id)!
    if (people.length === 1) soloCounts.set(people[0], (soloCounts.get(people[0]) ?? 0) + 1)
  }
  const diversity = (list: readonly RecapShowRow[], attendee: string) => {
    const keys = new Set<string>()
    for (const show of list) {
      const seen = seenBy(show.id, attendee, lineupByShow, input.overrides)
      for (const artist of showArtistsOf(show, lineupByShow)) if (!seen || seen.has(artist.key)) keys.add(artist.key)
    }
    return list.length > 0 ? keys.size / list.length : 0
  }
  const attendances = leaderboard.reduce((sum, entry) => sum + entry.totalShows, 0)
  const crowd = pickTop(attended, (show) => attendeesByShow.get(show.id)!.length)
  const memberTop = <K extends string>(field: K, value: (entry: LeaderboardEntry) => number) => {
    const best = pickTop(leaderboard, value)
    return best ? { member: memberRef(best.item.key), [field]: value(best.item), tiedWith: best.tiedWith } as Tied<{ member: MemberRef } & Record<K, number>> : null
  }

  const attendedShow = (show: RecapShowRow): AttendedShow => {
    const seen = seenBy(show.id, viewerId, lineupByShow, input.overrides)
    const lineup = showArtistsOf(show, lineupByShow)
    // Without a recorded headliner, the first name on the bill is the show's own.
    const headliners = lineup.some((artist) => artist.billing === 'Headliner')
    return {
      ...posterShow(show, venues),
      festival: show.festival === true,
      acts: lineup
        .filter((artist, index) => show.festival || (headliners ? artist.billing !== 'Headliner' : index > 0))
        .filter((artist) => !seen || seen.has(artist.key))
        .map((artist) => (artist.artistId && artists.get(artist.artistId)?.artist_name) || artist.name),
      solo: attendeesByShow.get(show.id)!.length === 1,
    }
  }
  const turnout = (show: RecapShowRow): PosterShow => {
    const { id, title, dateTime, venue, city, poster } = posterShow(show, venues)
    return { id, title, dateTime, venue, city, poster }
  }

  const personal: PersonalFigures = {
    totalShows: mine.length,
    shows: mine.map(attendedShow),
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
    sets: (({ sets, b2bSets, specialtySets, repeatSets, festivalDays }) => ({ sets, b2bSets, specialtySets, repeatSets, festivalDays }))(
      attendanceCounts(mine.map((show) => ({ id: show.id, festival: show.festival, lineup: lineupByShow.get(show.id) ?? [], selected: input.overrides?.get(show.id)?.get(viewerId) })))),
  }
  const community: CommunityFigures = {
    showsHeld: shows.length,
    attendances,
    attendees: leaderboard.length,
    averagePerAttendee: leaderboard.length > 0 ? attendances / leaderboard.length : 0,
    mostPopularDay: busiestDay(groupWeekdays),
    mostPeopleInOneShow: crowd ? { show: turnout(crowd.item), count: attendeesByShow.get(crowd.item.id)!.length, tiedWith: crowd.tiedWith } : null,
    mostActive: memberTop('count', (entry) => entry.totalShows),
    mostSolos: memberTop('count', (entry) => soloCounts.get(entry.key) ?? 0),
    biggestStreak: memberTop('streak', (entry) => monthStreak(monthsByAttendee.get(entry.key)!)?.months ?? 0),
    mostDiverse: memberTop('diversity', (entry) => diversity(showsByAttendee.get(entry.key)!, entry.key)),
    artists: artistSummary(groupTally.artistCounts, artists, groupTally.unresolvedEntries),
    venues: venueSummary(groupTally.venueCounts, venues, groupTally.showsWithoutVenue),
    leaderboard,
  }
  /** One entry per attendance, for the community's time buckets. */
  const attendanceShows = attended.flatMap((show) => attendeesByShow.get(show.id)!.map(() => show))
  /** The leading attendees' own shows, for the community trend chart. */
  const trend = leaderboard.slice(0, CHART_MEMBERS).map((entry, index) => ({
    key: entry.key,
    displayName: entry.displayName,
    shows: showsByAttendee.get(entry.key)!,
    color: SERIES_COLOURS[index % SERIES_COLOURS.length],
  }))
  return { personal, community, mine, attendanceShows, trend }
}

export function buildRecap(input: RecapInput): RecapData {
  const { year, now } = input
  const { personal, community, mine, attendanceShows, trend } = figures(input)
  const monthlyOf = (list: readonly RecapShowRow[]) => {
    const counts = new Array<number>(12).fill(0)
    for (const show of list) counts[showMonth(show.date_time)]++
    return counts
  }
  const myMonthly = monthlyOf(mine)
  const currentYear = showYear(now)
  const complete = year < currentYear
  const monthsCovered = complete ? 12 : year === currentYear ? showMonth(now) + 1 : 0
  return {
    year,
    complete,
    monthsCovered,
    personal: {
      ...personal,
      avgPerMonth: monthsCovered > 0 ? mine.length / monthsCovered : 0,
      monthlyCounts: myMonthly,
      busiestMonth: busiestMonth(myMonthly),
      equalMonthRun: equalMonthRun(new Map(myMonthly.map((count, index) => [year * 12 + index, count])), lastFinishedMonth(now)),
      flyers: mine.map((show) => show.poster_url).filter(isTrustedArtworkUrl),
    },
    community: {
      ...community,
      busiestMonth: busiestMonth(monthlyOf(attendanceShows)),
      monthlyData: trend.map(({ key, displayName, shows, color }) => ({ key, displayName, monthlyCounts: monthlyOf(shows), color })),
    },
  }
}

/** The Show Attendance badge counts, which the milestone shows follow. */
const MILESTONES = TRACKS.find((track) => track.id === 'show_attendance')!.keys.map((key) => DEFINITIONS[key].tier!.threshold)

/** All time: every show recorded, counted as one period. `shows` is every started show. */
export function buildLifetimeRecap(input: Omit<RecapInput, 'year'>): LifetimeRecap {
  const { personal, community, mine, attendanceShows, trend } = figures(input)
  const currentYear = showYear(input.now)
  const years = (list: readonly RecapShowRow[]) => countBy(list, (show) => showYear(show.date_time))
  const months = (list: readonly RecapShowRow[]) => countBy(list, (show) => monthNumber(show.date_time))
  const myYears = years(mine)
  const groupYears = years(attendanceShows)
  const span = yearSpan(groupYears, currentYear)
  return {
    year: 'all',
    currentYear,
    personal: {
      ...personal,
      years: yearSpan(myYears, currentYear),
      activeYears: myYears.size,
      busiestYear: topYear(myYears),
      busiestMonth: topMonth(months(mine)),
      streak: monthStreak(mine.map((show) => monthNumber(show.date_time))),
      equalMonthRun: equalMonthRun(months(mine), lastFinishedMonth(input.now)),
      milestones: MILESTONES.filter((n) => n <= mine.length).map((n) => {
        const show = mine[n - 1]
        return {
          n,
          show: showRef(show),
          venue: showVenueOf(show, input.venues)?.name ?? '',
          poster: isTrustedArtworkUrl(show.poster_url) ? show.poster_url : null,
        }
      }),
      flyers: mine.flatMap((show) => (isTrustedArtworkUrl(show.poster_url) ? [{ url: show.poster_url, year: showYear(show.date_time) }] : [])),
    },
    community: {
      ...community,
      years: span,
      busiestYear: topYear(groupYears),
      busiestMonth: topMonth(months(attendanceShows)),
      yearlyData: trend.map(({ key, displayName, shows, color }) => {
        const own = years(shows)
        return { key, displayName, counts: span.map((entry) => own.get(entry.year) ?? 0), color }
      }),
    },
  }
}
