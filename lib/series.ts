import { z } from 'zod'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { hasShowStarted } from '@/lib/attendance'
import { showDay } from '@/lib/show-calendar'
import { SERIES_TYPES, type SeriesRef, type SeriesType, type Show } from '@/lib/types'

// Show series (Phase 5C, DEC-108, DEC-130). A series is a manually assigned container for display and navigation;
// it never changes what a show is or how anything is counted. Pure and client-safe: the Shows list, the series page
// and the routes share these rules.

export const SERIES_NAME_MAX = 120
export const SERIES_DESCRIPTION_MAX = 2000

/** PostgREST select of a series row (one definition for the routes). */
export const SERIES_COLUMNS = 'id, slug, name, description, artwork_url, type'
/** Embedded on a `shows` select: the show's series, many-to-one. */
export const SERIES_EMBED = `series:show_series(${SERIES_COLUMNS})`

const trimmed = z.string().trim()
// Empty text clears an optional field (null); a field that was not sent stays undefined, so an edit that omits it
// leaves it as it is instead of wiping it.
const emptyToNull = (value: string | null | undefined) => (value === undefined ? undefined : value || null)
const artworkUrl = z.string().max(2048).refine(isTrustedBlobUrl, 'Artwork must be an image uploaded to Show Tracker')
const seriesTypeSchema = z.enum(SERIES_TYPES, { error: 'Choose a group type' })

/** Fields of a series a member may write. Empty text clears the optional fields. */
export const seriesFieldsSchema = z.object({
  name: trimmed.min(1, 'Give the group a name').max(SERIES_NAME_MAX, `Use at most ${SERIES_NAME_MAX} characters for the name`),
  description: z.union([z.literal(''), trimmed.max(SERIES_DESCRIPTION_MAX, `Use at most ${SERIES_DESCRIPTION_MAX} characters for the description`), z.null()])
    .optional().transform(emptyToNull),
  artwork_url: z.union([z.literal(''), artworkUrl, z.null()]).optional().transform(emptyToNull),
}).strict()

export const seriesCreateSchema = seriesFieldsSchema.extend({ type: seriesTypeSchema })

/** Edits are partial: only the keys sent change. */
export const seriesPatchSchema = z.object({
  name: seriesFieldsSchema.shape.name.optional(),
  description: seriesFieldsSchema.shape.description,
  artwork_url: seriesFieldsSchema.shape.artwork_url,
  type: seriesTypeSchema.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Nothing to change')

export const seriesShowIdsSchema = z.object({ show_ids: z.array(z.string().uuid()).min(1).max(100) }).strict()

/** `series_id` accepted by Add Show and Edit Show: a UUID, or empty/null for none. */
export const showSeriesIdSchema = z.union([z.string().uuid(), z.literal(''), z.null()])

// ---- Display -------------------------------------------------------------------------------------------------

export const SERIES_TYPE_LABELS: Record<SeriesType, string> = { tour: 'Tour', festival: 'Festival', other: 'Other' }

export function seriesTypeLabel(type: SeriesRef['type']): string {
  return type && type !== 'other' ? SERIES_TYPE_LABELS[type] : 'Group'
}

export function seriesCountLabel(type: SeriesRef['type'], shows: readonly Pick<Show, 'date_time'>[], filtered = false): string {
  const count = type === 'festival' ? new Set(shows.map((show) => showDay(show.date_time))).size : shows.length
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
  const upcoming = shows.filter((show) => !hasShowStarted(show.date_time, now)).sort(byTime)
  const past = shows.filter((show) => hasShowStarted(show.date_time, now)).sort((a, b) => byTime(b, a))
  return [...upcoming, ...past].find((show) => show.poster_url)?.poster_url ?? null
}

const monthDay = (value: string) => new Date(`${showDay(value)}T00:00:00Z`)
  .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const year = (value: string) => showDay(value).slice(0, 4)

/**
 * A series is archived once every one of its shows has started: it has at least one show and its latest one is past,
 * by the same instant comparison as everywhere else (`hasShowStarted`). A series with no shows, or with any upcoming
 * show, is active. Derived from the show dates on every read (no column, job or stored flag), so adding an upcoming
 * date to an archived series makes it active again by itself and nothing is ever moved or deleted.
 */
export function isSeriesArchived(series: { show_count: number; last_date: string | null }, now: Date = new Date()): boolean {
  return series.show_count > 0 && series.last_date !== null && hasShowStarted(series.last_date, now)
}

/** "Dec 14", "Dec 14 – Dec 18", or with years when the dates span or leave the current year. */
export function formatDateSpan(first: string, last: string, now: Date = new Date()): string {
  const withYear = year(first) !== year(last) || year(first) !== showDay(now).slice(0, 4)
  const label = (value: string) => `${monthDay(value)}${withYear ? `, ${year(value)}` : ''}`
  return showDay(first) === showDay(last) ? label(first) : `${label(first)} – ${label(last)}`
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
  /** Upcoming Going dates for which the member has marked their ticket secured. */
  ticketsSecured: number
}

export function summarizeSeries(shows: readonly Show[], now: Date = new Date()): SeriesSummary {
  const upcomingShows = shows.filter((show) => !hasShowStarted(show.date_time, now))
  const times = shows.map((show) => Date.parse(show.date_time))
  const cities = new Set(shows.map((show) => show.city.trim().toLowerCase()))
  const cityName = shows[0]?.city
  return {
    count: shows.length,
    upcoming: upcomingShows.length,
    past: shows.length - upcomingShows.length,
    span: shows.length ? formatDateSpan(new Date(Math.min(...times)).toISOString(), new Date(Math.max(...times)).toISOString(), now) : '',
    places: cities.size > 1 ? `${cities.size} cities` : cityName ?? '',
    goingUpcoming: upcomingShows.filter((show) => show.myStatus === 'going').length,
    attended: shows.filter((show) => hasShowStarted(show.date_time, now) && show.myStatus === 'going').length,
    ticketsSecured: upcomingShows.filter((show) => show.myStatus === 'going' && show.myTicket?.status === 'secured').length,
  }
}
