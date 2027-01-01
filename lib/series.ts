import { hasShowStarted, isAhead, tookPlace } from '@/lib/attendance'
import { artistKey } from '@/lib/artist-attendance'
import { selectAttendeeNames } from '@/lib/attendee-names'
import { currentEdition, festivalEditions, goesAhead, isUpcomingListShow, type ShowLifecycle } from '@/lib/show-lifecycle'
import { dayText } from '@/lib/day-text'
import { displayPerformances, tagLabel } from '@/lib/lineup-display'
import { showDay, appDay } from '@/lib/show-calendar'
import { cityIdentity } from '@/lib/place-identity'
import { showPlace } from '@/lib/place-label'
import { memberIdentityKey } from '@/lib/rsvp-attendance'
import { type MemberIdentity, type RSVPSummary, type SeriesRef, type SeriesType, type Show, type ShowArtist } from '@/lib/types'

// Show series (Phase 5C, DEC-108, DEC-130). A series is a manually assigned container for display and navigation;
// it never changes what a show is or how anything is counted. Pure and client-safe: the Shows list, the series page
// and the routes share these rules.

export const SERIES_NAME_MAX = 120
export const SERIES_DESCRIPTION_MAX = 2000

/** PostgREST select of a series row (one definition for the routes). */
export const SERIES_COLUMNS = 'id, slug, name, description, artwork_url, type'
/** Embedded on a `shows` select: the show's series, many-to-one. */
export const SERIES_EMBED = `series:show_series(${SERIES_COLUMNS})`

// ---- Display -------------------------------------------------------------------------------------------------

export const SERIES_TYPE_LABELS: Record<SeriesType, string> = { tour: 'Tour', festival: 'Festival', other: 'Other' }

export function seriesTypeLabel(type: SeriesRef['type']): string {
  return type && type !== 'other' ? SERIES_TYPE_LABELS[type] : 'Group'
}

/** Postponed and cancelled dates are no stops or days: the page names them apart (offDates, lib/show-lifecycle-text.ts). */
export function seriesCountLabel(type: SeriesRef['type'], all: readonly Pick<Show, 'date_time' | 'venue_time_zone' | 'lifecycle_status'>[], filtered = false): string {
  const shows = all.filter(goesAhead)
  const count = type === 'festival' ? new Set(shows.map((show) => showDay(show.date_time, show.venue_time_zone))).size : shows.length
  const unit = type === 'festival' ? 'day' : type === 'tour' ? 'stop' : 'show'
  return `${count} ${unit}${count === 1 ? '' : 's'}${filtered ? ' shown' : ''}`
}

/** One entry of the Shows list: a normal card, or a collapsible series card with its matching dates. */
export type ShowListItem =
  | { kind: 'show'; show: Show }
  | { kind: 'series'; series: SeriesRef; shows: Show[] }

/**
 * Builds the Shows list from the individual shows that already match the tab, search and filters (DEC-130: filters
 * apply to individual shows first, so a series card can only ever list matching dates). `shows` arrives in display
 * order. With grouping on, shows of one series become one card at the position of the first of them, listing its
 * matching dates in that order; a series with a single matching date stays a normal card (which links to its
 * series). Nothing is grouped unless a member assigned the show to a series.
 */
export function groupForList(shows: readonly Show[], grouped: boolean): ShowListItem[] {
  if (!grouped) return shows.map((show) => ({ kind: 'show', show }))
  const bySeries = new Map<string, Show[]>()
  for (const show of shows) {
    if (show.series_id && show.series) bySeries.set(show.series_id, [...(bySeries.get(show.series_id) ?? []), show])
  }
  const items: ShowListItem[] = []
  const placed = new Set<string>()
  for (const show of shows) {
    const members = show.series_id && show.series ? bySeries.get(show.series_id) : undefined
    if (!members || members.length < 2) {
      items.push({ kind: 'show', show })
    } else if (!placed.has(show.series_id!)) {
      placed.add(show.series_id!)
      items.push({ kind: 'series', series: show.series!, shows: members })
    }
  }
  return items
}

/** The artwork a series shows: its own, else the poster of the next upcoming date that has one, else the latest past one. */
export function seriesArtwork(series: Pick<SeriesRef, 'artwork_url'>, shows: readonly Show[], now: Date = new Date()): string | null {
  if (series.artwork_url) return series.artwork_url
  const byTime = (a: Show, b: Show) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id)
  const upcoming = shows.filter((show) => isUpcomingListShow(show, now)).sort(byTime)
  const rest = shows.filter((show) => !isUpcomingListShow(show, now)).sort((a, b) => byTime(b, a))
  return [...upcoming, ...rest].find((show) => show.poster_url)?.poster_url ?? null
}

const monthDayText = dayText({ month: 'short', day: 'numeric' })
/** One date of a group: its instant and its venue's zone, which decide its calendar day (lib/show-calendar.ts). */
export interface GroupDate { date_time: string; venue_time_zone?: string | null }
const dateOf = (show: GroupDate) => showDay(show.date_time, show.venue_time_zone)
const monthDay = (show: GroupDate) => monthDayText(dateOf(show))
const year = (show: GroupDate) => dateOf(show).slice(0, 4)

/**
 * A series is archived once every one of its shows has started: it has at least one show and its latest one is past,
 * by the same instant comparison as everywhere else (`hasShowStarted`). A series with no shows, or with any upcoming
 * show, is active. Derived from the show dates on every read (no column, job or stored flag), so adding an upcoming
 * date to an archived series makes it active again by itself and nothing is ever moved or deleted. `last_date` is the last date that takes
 * or took place, so a cancelled date never keeps a series open, and a series that waits for the new date of a postponed show is active.
 */
export function isSeriesArchived(series: { show_count: number; last_date: string | null; postponed?: boolean }, now: Date = new Date()): boolean {
  return series.show_count > 0 && !series.postponed && series.last_date !== null && hasShowStarted(series.last_date, now)
}

/** "Dec 14", "Dec 14 – Dec 18", or with years when the dates span or leave the current year. */
export function formatDateSpan(first: GroupDate, last: GroupDate, now: Date = new Date()): string {
  const withYear = year(first) !== year(last) || year(first) !== appDay(now).slice(0, 4)
  const label = (value: GroupDate) => `${monthDay(value)}${withYear ? `, ${year(value)}` : ''}`
  return dateOf(first) === dateOf(last) ? label(first) : `${label(first)} – ${label(last)}`
}

export interface SeriesSummary {
  count: number
  upcoming: number
  past: number
  /** Eastern date span of the dates, or '' with none. */
  span: string
  /** "Boston", or "3 cities". */
  places: string
  /** The member's own Going RSVPs on upcoming dates. */
  goingUpcoming: number
  /** Past dates the member attended (past and Going). */
  attended: number
  /** The same figures as calendar days, which is how a festival is described. */
  days: number
  goingDays: number
  attendedDays: number
}

/** The city of a show as Goals, badges and the Passport tell cities apart: "Boston" and "Boston, MA" are one when the venue says so. */
const cityOf = (show: Show) => cityIdentity({ city: show.city, region: show.venue_place?.region, country: show.venue_place?.country })?.key

const dayCount = (shows: readonly Show[]) => new Set(shows.map((show) => showDay(show.date_time, show.venue_time_zone))).size

/** Over the dates that take place. Only a group without any describes the others, so that its card still says when and where. */
export function summarizeSeries(all: readonly Show[], now: Date = new Date()): SeriesSummary {
  const held = all.filter(goesAhead)
  const shows = held.length > 0 ? held : all
  const upcomingShows = held.filter((show) => isUpcomingListShow(show, now))
  const inOrder = [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time))
  const placed = shows.filter(cityOf)
  const cities = new Set(placed.map(cityOf))
  const going = held.filter((show) => isAhead(show, now) && show.myStatus === 'going')
  const attended = held.filter((show) => tookPlace(show, now) && show.myStatus === 'going')
  return {
    count: held.length,
    upcoming: upcomingShows.length,
    past: held.length - upcomingShows.length,
    span: shows.length ? formatDateSpan(inOrder[0], inOrder[inOrder.length - 1], now) : '',
    places: cities.size > 1 ? `${cities.size} cities` : shows[0] ? showPlace(placed[0] ?? shows[0]) : '',
    goingUpcoming: going.length,
    attended: attended.length,
    days: dayCount(held),
    goingDays: dayCount(going),
    attendedDays: dayCount(attended),
  }
}

/** "both days" or "all 3 days"; only for two days or more. */
const everyDay = (count: number) => (count === 2 ? 'both days' : `all ${count} days`)
const someDays = (count: number) => `${count} day${count === 1 ? '' : 's'}`

/**
 * The member's own line on a series card, or null with nothing to say: days for a festival, shows otherwise.
 * `partial` means the card does not hold every date of the group (search, filters, or dates on the other tab), so a
 * festival line must not claim "both" or "all".
 */
export function seriesAttendanceLine(
  type: SeriesRef['type'], shows: readonly Show[], isPast: boolean, partial = false, now: Date = new Date(),
): string | null {
  const summary = summarizeSeries(shows, now)
  const festival = type === 'festival'
  const mine = isPast
    ? (festival ? summary.attendedDays : summary.attended)
    : (festival ? summary.goingDays : summary.goingUpcoming)
  if (mine === 0) return null
  const lead = isPast ? 'You attended' : 'You’re going to'
  if (!festival) return `${lead} ${mine} show${mine === 1 ? '' : 's'}`
  if (partial) return `${lead} ${someDays(mine)}`
  if (summary.days === 1) return isPast ? 'You attended' : 'You’re going'
  return mine === summary.days ? `${lead} ${everyDay(mine)}` : `${lead} ${mine} of ${summary.days} days`
}

// ---- The group page's sentence and a festival's years --------------------------------------------------------------

/** How many dates without a ticket are named; more are a number. */
const NAMED_DATES = 3

const joined = (parts: readonly string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)

/**
 * The member's own part in a group, in one sentence at the top of its page, or null with nothing to say: days for a
 * festival, stops for a tour, shows otherwise. A ticket status belongs to a date, and one festival ticket can cover
 * several, so a ticket is only ever named for dates and never counted.
 */
export function groupSentence(type: SeriesRef['type'], shows: readonly Show[], now: Date = new Date()): string | null {
  const festival = type === 'festival'
  const unit = festival ? 'day' : type === 'tour' ? 'stop' : 'show'
  const count = (list: readonly Show[]) => (festival ? dayCount(list) : list.length)
  const past = shows.filter((show) => tookPlace(show, now))
  const ahead = shows.filter((show) => isAhead(show, now))
  const goingShows = ahead.filter((show) => show.myStatus === 'going')
  const P = count(past), A = count(ahead), going = count(goingShows)
  const went = count(past.filter((show) => show.myStatus === 'going'))
  const every = (total: number) => (total === 2 ? 'both' : `all ${total}`)

  const parts: string[] = []
  if (went > 0) {
    parts.push(P === 1 ? (A > 0 ? `you went to the first ${unit}` : 'you went')
      : `you went to ${went === P ? `${every(P)} ${unit}s` : `${went} of the ${P} ${unit}s`}${A > 0 ? ' so far' : ''}`)
  }
  if (going > 0) {
    parts.push(went > 0
      ? `you’re going to ${A === 1 ? 'the one' : going === A ? every(A) : `${going} of the ${A}`} ahead`
      : A === 1 ? (P > 0 ? `you’re going to the ${unit} ahead` : 'you’re going')
        : `you’re going to ${going === A ? `${every(A)} ${unit}s` : `${going} of the ${A} ${unit}s`}${P > 0 ? ' ahead' : ''}`)
  }
  if (parts.length === 0) return null
  const lead = `${parts.join(', and ').replace(/^y/, 'Y')}.`
  if (going === 0) return lead

  // A day with two Going shows is covered only when both are.
  const open = new Map(goingShows.filter((show) => show.myTicket?.status !== 'secured').map((show) => [festival ? showDay(show.date_time, show.venue_time_zone) : show.id, show]))
  if (open.size === 0) return `${lead} ${going === 1 ? 'Ticket secured.' : festival ? `Ticket secured for ${everyDay(going)}.` : 'Tickets secured.'}`
  const dates = [...open.values()].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time))
  if (dates.length > NAMED_DATES) return `${lead} ${dates.length === going ? 'No tickets marked yet.' : `No ticket marked yet for ${dates.length} of them.`}`
  return `${lead} No ticket marked yet for ${joined(dates.map(monthDay))}.`
}

export interface FestivalYear<T> { year: number; shows: T[] }

/**
 * A festival's shows by the year it was held, oldest first, each in time order. Days that belong together (an edition,
 * lib/show-lifecycle.ts) are never split, so a festival over New Year's Eve belongs to the year it began; two
 * weekends of one year are one year.
 */
export function festivalYears<T extends GroupDate>(shows: readonly T[]): FestivalYear<T>[] {
  const years: FestivalYear<T>[] = []
  for (const edition of festivalEditions(shows)) {
    const held = Number(year(edition[0]))
    const last = years.at(-1)
    if (last?.year === held) last.shows.push(...edition)
    else years.push({ year: held, shows: [...edition] })
  }
  return years
}

/** The year the festival page opens on: the one Festival Mode is about (the next edition, or the one that just ended), else the latest. */
export function currentFestivalYear<T extends { date_time: string }>(years: readonly FestivalYear<T>[], now: Date = new Date()): FestivalYear<T> | null {
  const first = currentEdition(years.flatMap((entry) => entry.shows), now)[0]
  return years.find((entry) => entry.shows.includes(first)) ?? null
}

// ---- Who's going: people by date -------------------------------------------------------------------------------------

/** A tour or another group needs this many dates ahead for the table to say more than its cards; a festival needs two. */
const TABLE_DATES = 3

/** The dates of the group page's "Who's going" table: only dates ahead, and none where a table would say no more than the cards. */
export function whosGoingDates<T extends ShowLifecycle>(type: SeriesRef['type'], shows: readonly T[], now: Date = new Date()): T[] {
  const ahead = shows.filter((show) => isAhead(show, now))
  return ahead.length >= (type === 'festival' ? 2 : TABLE_DATES) ? ahead : []
}

export interface WhosGoingRow {
  key: string
  member: MemberIdentity
  you: boolean
  /** One answer for each date, in the order given; null without one. */
  answers: Array<keyof RSVPSummary | null>
}

/**
 * Everyone who answered Going or Maybe to one of these dates, the viewer first and then by name: never ordered or counted
 * by how much they go. It holds only what each date's own card shows.
 */
export function whosGoingRows(dates: readonly { rsvps: RSVPSummary }[], viewerId: string | null | undefined): WhosGoingRow[] {
  const rows = new Map<string, WhosGoingRow>()
  dates.forEach(({ rsvps }, index) => {
    for (const status of ['going', 'maybe', 'not_going'] as const) {
      for (const member of rsvps[status]) {
        const key = memberIdentityKey(member)
        const row = rows.get(key) ?? { key, member, you: !!viewerId && member.userId === viewerId, answers: dates.map(() => null) }
        row.answers[index] ??= status
        rows.set(key, row)
      }
    }
  })
  return [...rows.values()]
    .filter((row) => row.answers.some((answer) => answer === 'going' || answer === 'maybe'))
    .sort((a, b) => Number(b.you) - Number(a.you) || a.member.displayName.localeCompare(b.member.displayName, 'en') || a.key.localeCompare(b.key))
}

/** People named on a closed earlier year; the rest are a number, and every name is on the shows inside. */
const YEAR_NAMES = 8

/** Who went to any show of a festival's earlier year: "You, Avery and Maya went". */
export function whoWent(shows: readonly (Pick<ShowLifecycle, 'lifecycle_status'> & { rsvps: RSVPSummary })[], viewerId: string | null | undefined): string {
  const people = new Map(shows.filter(goesAhead).flatMap(({ rsvps }) => rsvps.going).map((member) => [memberIdentityKey(member), member]))
  if (people.size === 0) return 'No attendance recorded'
  const you = !!viewerId && people.delete(viewerId)
  const others = [...people.values()].map((member) => member.displayName).sort((a, b) => a.localeCompare(b, 'en'))
  const { names, more } = selectAttendeeNames(others, others.length, YEAR_NAMES)
  return `${joined([...(you ? ['You'] : []), ...names, ...(more > 0 ? [`${more} ${more === 1 ? 'other' : 'others'}`] : [])])} went`
}

// ---- Consolidated festival lineup (FT-0167) ------------------------------------------------------------------------

/** One act of a festival's combined lineup and the festival days (`yyyy-MM-dd`, show time zone, ascending) it plays. */
export type FestivalLineupEntry = ShowArtist & { days: string[] }

const BILLING_RANK = { Headliner: 0, Support: 1, Local: 2 } as const

/**
 * Every set across a festival's days, each once. A festival lineup is built from SETS, not artists, because one artist
 * can play several differently shaped sets: Excision solo on Friday, Excision b2b Slander and a separate Excision (Detox)
 * set on Sunday are three entries, each with its own days.
 *
 * Each day's lineup is first read the way the day's own card reads it (displayPerformances), so a back-to-back set stays
 * together. Sets are the same across days only by canonical artist identity (`artist_id`): the same artists with the same
 * set labels are one entry carrying every day they play, with its best billing. A set with any unresolved entry (DR-158)
 * is never matched by name; it stays its own entry on its own day. A back-to-back number only means something inside one
 * show, so it is rewritten here: entries of one joint set share a fresh number and every other entry has none, which
 * keeps sets from different days from merging into each other. Entries come out in first-appearance order, which the
 * lineup component then groups by billing. The shows' own lineups are not changed.
 */
export function festivalLineup(shows: readonly Pick<Show, 'id' | 'date_time' | 'venue_time_zone' | 'show_artists'>[]): FestivalLineupEntry[] {
  const sets = new Map<string, { entries: ShowArtist[]; days: string[] }>()
  const ordered = [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
  for (const show of ordered) {
    const day = showDay(show.date_time, show.venue_time_zone)
    displayPerformances(show.show_artists ?? []).forEach((performance, index) => {
      const linked = performance.entries.every((entry) => entry.artist_id)
      const key = linked
        ? `set:${performance.entries.map((entry) => `${entry.artist_id}|${tagLabel(entry.set_tag).toLowerCase()}`).sort().join('+')}`
        : `entry:${show.id}:${index}`
      const known = sets.get(key)
      if (!known) {
        sets.set(key, { entries: performance.entries.map((entry) => ({ ...entry })), days: [day] })
        return
      }
      if (!known.days.includes(day)) known.days.push(day)
      for (const entry of performance.entries) {
        const same = known.entries.find((other) => other.artist_id === entry.artist_id)
        if (!same) continue
        if (BILLING_RANK[entry.position] < BILLING_RANK[same.position]) same.position = entry.position
        same.image_url ??= entry.image_url
        same.artist_slug ??= entry.artist_slug
      }
    })
  }
  let group = 0
  return [...sets.values()].flatMap(({ entries, days }) => {
    const joint = entries.length > 1 ? ++group : null
    return entries.map((entry): FestivalLineupEntry => ({ ...entry, b2b_group: joint, days: [...days] }))
  })
}

/** How many different artists a lineup names, by the identity every statistic uses (`artistKey`): one with several sets, or an act without an artist page that plays on several days, counts once (DR-522). */
export const distinctArtistCount = (artists: readonly Pick<ShowArtist, 'artist' | 'artist_id'>[]): number =>
  new Set(artists.flatMap((entry) => artistKey({ artist_id: entry.artist_id ?? null, billed_name: entry.artist }) ?? [])).size
