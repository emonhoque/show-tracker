import type { SupabaseClient } from '@supabase/supabase-js'
import { BADGE_MAP, getBadgeImageUrl } from '@/lib/badge-definitions'
import { SHOW_TIME_ZONE, showDay, showYear } from '@/lib/show-calendar'
import { myTicketFrom, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'
import type { Release } from '@/lib/types'
import { validTicketUrl } from './format'
import { selectRecentBadges, selectUpcomingShows } from './selection'
import type {
  AttendanceStats, BadgeCounts, DashboardBadge, DashboardPlans, DashboardShow, EarnedBadgeRow, Loaded,
} from './types'

/*
 * Home dashboard reads. Every function takes the signed-in member's own
 * session-scoped client (never the service-role client) and the member's id from
 * the verified session. RLS here lets any member read every member's RSVPs and
 * badges, so each query also filters by that id explicitly. Every query is bounded
 * and runs once per request; nothing here writes or contacts Spotify.
 *
 * Definitions are the shared ones (lib/attendance.ts, lib/show-calendar.ts): a past
 * show is one with date_time before now; "attended" is a past show with the member's
 * own Going RSVP (My Shows, Recap, badges); unique artists are lower-cased, trimmed
 * show_artists names (badges); calendar dates and years are in the show time zone,
 * America/New_York.
 */

export { SHOW_TIME_ZONE, showDay }
export const NEW_MUSIC_COUNT = 6
export const NEW_MUSIC_WINDOW_WEEKS = 13
/** PostgREST returns at most 1000 rows; a member above this is reported as an error, never truncated silently. */
const ROW_CAP = 1000

type Db = SupabaseClient

/** Runs one section's read. A failure is logged without payload and returned as `ok: false`. */
export async function settle<T>(label: string, work: Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, value: await work }
  } catch (error) {
    console.error(`Home dashboard: ${label} failed`, error instanceof Error ? error.message : 'unknown error')
    return { ok: false }
  }
}

function must<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error || result.data === null) throw new Error(result.error?.message ?? 'No data returned')
  return result.data
}

export interface DashboardProfile {
  displayName: string | null
  avatarUrl: string | null
}

/** The member's own name (greeting) and photo (mobile header), from the one profile row. */
export async function fetchProfile(db: Db, userId: string): Promise<DashboardProfile> {
  const { data, error } = await db.from('profiles').select('display_name, avatar_url').eq('id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  return {
    displayName: typeof data?.display_name === 'string' && data.display_name.trim() ? data.display_name.trim() : null,
    avatarUrl: typeof data?.avatar_url === 'string' && data.avatar_url ? data.avatar_url : null,
  }
}

interface PlanRow {
  id: string
  title: string
  date_time: string
  time_local: string | null
  venue: string
  city: string
  ticket_url: string | null
  ticket_provider: string | null
  poster_url: string | null
  rsvps: Array<{ status: string }>
  show_ticket_status: TicketStatusRow[]
  show_ticket_private: TicketPrivateRow[]
}

const planColumns = `id, title, date_time, time_local, venue, city, ticket_url, ticket_provider, poster_url, rsvps!inner(status), ${TICKET_EMBEDS}`

function toDashboardShow(row: PlanRow, userId: string): DashboardShow | null {
  const status = row.rsvps[0]?.status
  if (status !== 'going' && status !== 'maybe') return null
  return {
    id: row.id,
    title: row.title,
    startsAt: row.date_time,
    date: showDay(row.date_time),
    time: row.time_local,
    venue: row.venue,
    city: row.city,
    status,
    artworkUrl: row.poster_url,
    ticketUrl: validTicketUrl(row.ticket_url),
    ticketProvider: row.ticket_provider ?? null,
    myTicket: myTicketFrom(row.show_ticket_status, row.show_ticket_private, userId),
  }
}

/**
 * The featured show and Coming up. Two bounded reads: the five soonest upcoming Going or Maybe
 * shows, and the single soonest Going show. Together they always contain the featured show (earliest
 * Going, else earliest Maybe) and the four earliest others, however many Maybes precede a Going show.
 * "Upcoming" is date_time >= now, the Shows page's own boundary.
 */
export async function fetchPlans(db: Db, userId: string, now: Date): Promise<DashboardPlans> {
  const upcoming = (statuses: string[], limit: number) =>
    db.from('shows').select(planColumns)
      .eq('rsvps.user_id', userId)
      .in('rsvps.status', statuses)
      // Only the member's own ticket rows; the private relation is owner-only by RLS as well.
      .eq('show_ticket_status.user_id', userId)
      .eq('show_ticket_private.user_id', userId)
      .gte('date_time', now.toISOString())
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit)
      .overrideTypes<PlanRow[], { merge: false }>()

  const [soonest, soonestGoing] = await Promise.all([upcoming(['going', 'maybe'], 5), upcoming(['going'], 1)])
  const byId = new Map<string, DashboardShow>()
  for (const row of [...must(soonest), ...must(soonestGoing)]) {
    const show = toDashboardShow(row, userId)
    if (show && !byId.has(show.id)) byId.set(show.id, show)
  }
  return selectUpcomingShows([...byId.values()], showDay(now))
}

interface AttendedRow {
  date_time: string
  show_artists: unknown
}

function artistNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const name = entry && typeof entry === 'object' && 'artist' in entry && typeof entry.artist === 'string'
      ? entry.artist.toLowerCase().trim()
      : ''
    return name ? [name] : []
  })
}

/** Past shows the member RSVP'd Going to, and the distinct artists across them, for this year and all time. */
export async function fetchAttendance(db: Db, userId: string, now: Date): Promise<AttendanceStats> {
  const result = await db.from('shows')
    .select('date_time, show_artists, rsvps!inner(status)', { count: 'exact' })
    .eq('rsvps.user_id', userId)
    .eq('rsvps.status', 'going')
    .lt('date_time', now.toISOString())
    .order('date_time', { ascending: false })
    .order('id', { ascending: true })
    .range(0, ROW_CAP - 1)
    .overrideTypes<AttendedRow[], { merge: false }>()
  const rows = must(result)
  if ((result.count ?? rows.length) > rows.length) throw new Error('Attendance history exceeds the dashboard row cap')

  const year = showYear(now)
  const tally = (shows: AttendedRow[]) => ({
    pastShows: shows.length,
    uniqueArtists: new Set(shows.flatMap((show) => artistNames(show.show_artists))).size,
  })
  return {
    year,
    thisYear: tally(rows.filter((row) => showYear(row.date_time) === year)),
    allTime: tally(rows),
  }
}

/** The member's own earned badge rows. Evaluation (which writes) happens elsewhere; Home only reads. */
export async function fetchEarnedBadges(db: Db, userId: string): Promise<EarnedBadgeRow[]> {
  const result = await db.from('user_badges')
    .select('badge_key, scope_year, unlocked_at', { count: 'exact' })
    .eq('user_id', userId)
    .order('unlocked_at', { ascending: false })
    .range(0, ROW_CAP - 1)
    .overrideTypes<EarnedBadgeRow[], { merge: false }>()
  const rows = must(result)
  if ((result.count ?? rows.length) > rows.length) throw new Error('Badge history exceeds the dashboard row cap')
  return rows
}

/**
 * Badges unlocked in the current calendar year and in total, by the recorded `unlocked_at` (not the
 * qualification year in `scope_year`). Every owned unlock record counts, lifetime and year-scoped,
 * secret artist badges included. Historical timestamps are used as stored.
 */
export function countBadges(rows: readonly EarnedBadgeRow[], now: Date): BadgeCounts {
  const year = showDay(now).slice(0, 4)
  return { allTime: rows.length, thisYear: rows.filter((row) => showDay(row.unlocked_at).startsWith(year)).length }
}

/**
 * The three most recently earned badges that have a public definition. Secret artist badges are
 * defined in a service-role-only table, so they are counted above but never named or listed here.
 */
export function recentBadgesFrom(rows: readonly EarnedBadgeRow[]): DashboardBadge[] {
  const named = rows.flatMap((row) => {
    const definition = BADGE_MAP[row.badge_key]
    if (!definition) return []
    return [{
      key: `${row.badge_key}|${row.scope_year ?? ''}`,
      name: row.scope_year ? `${definition.name} (${row.scope_year})` : definition.name,
      category: definition.category,
      unlockedAt: row.unlocked_at,
      earnedAt: showDay(row.unlocked_at),
      imageUrl: getBadgeImageUrl(row.badge_key),
    }]
  })
  return selectRecentBadges(named)
}

const releaseColumns =
  'id, artist_id, spotify_id, name, release_type, release_date, spotify_url, image_url, total_tracks, artists, created_at'

/** The community catalog's newest releases, within the same 13-week window as the Music page. */
export async function fetchRecentReleases(db: Db, now: Date): Promise<Release[]> {
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - NEW_MUSIC_WINDOW_WEEKS * 7)
  const result = await db.from('releases')
    .select(releaseColumns)
    .gte('release_date', cutoff.toISOString().split('T')[0])
    .order('release_date', { ascending: false })
    .order('id', { ascending: true })
    .limit(NEW_MUSIC_COUNT)
    .overrideTypes<Release[], { merge: false }>()
  return must(result)
}
