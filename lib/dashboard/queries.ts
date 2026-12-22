import type { SupabaseClient } from '@supabase/supabase-js'
import {
  accomplishment, artworkKeyOf, collectionTotals, countAchievedIn, recentAwards, secretArtworkOf, toAwards, type Award, type AwardRow,
} from '@/lib/achievements/present'
import { SHOW_TIME_ZONE, showDay, showYear } from '@/lib/show-calendar'
import { VENUE_PLACE_EMBED, showPlace, type VenuePlace } from '@/lib/place-label'
import { myTicketFrom, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'
import type { Release } from '@/lib/types'
import { withReleaseCredits } from '@/lib/release-credits'
import { attendanceCounts } from '@/lib/performances'
import { readAll, sharedLineups, lineupsByShow, sharedOverrides, readProjectedBadges } from '@/lib/statistics-read'
import { validTicketUrl } from './format'
import { RECENT_BADGE_LIMIT, selectUpcomingShows } from './selection'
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
 * own Going RSVP (My Shows, Recap, badges); artists use the shared normalized-lineup
 * identities (lib/artist-attendance.ts); calendar dates and years are in the show time zone,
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
  slug: string | null
  title: string
  date_time: string
  time_local: string | null
  venue: string
  city: string
  venue_place: VenuePlace | null
  ticket_url: string | null
  ticket_provider: string | null
  poster_url: string | null
  rsvps: Array<{ status: string }>
  show_ticket_status: TicketStatusRow[]
  show_ticket_private: TicketPrivateRow[]
}

const planColumns = `id, slug, title, date_time, time_local, venue, city, ticket_url, ticket_provider, poster_url, rsvps!inner(status), ${VENUE_PLACE_EMBED}, ${TICKET_EMBEDS}`

function toDashboardShow(row: PlanRow, userId: string): DashboardShow | null {
  const status = row.rsvps[0]?.status
  if (status !== 'going' && status !== 'maybe') return null
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    startsAt: row.date_time,
    date: showDay(row.date_time),
    time: row.time_local,
    venue: row.venue,
    city: showPlace(row),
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
  id: string
  date_time: string
  /** The show's group, when it has one: a Festival group makes it a festival day. */
  series?: { type: string | null } | Array<{ type: string | null }> | null
}

const isFestivalDay = (row: AttendedRow) => (Array.isArray(row.series) ? row.series[0] : row.series)?.type === 'festival'

/** Past shows the member RSVP'd Going to, and the distinct artists across them, for this year and all time. */
export async function fetchAttendance(db: Db, userId: string, now: Date): Promise<AttendanceStats> {
  const rows = await readAll<AttendedRow>((from, to) => db.from('shows')
    .select('id, date_time, series:show_series(type), rsvps!inner(status)', { count: 'exact' })
    .eq('rsvps.user_id', userId)
    .eq('rsvps.status', 'going')
    .lt('date_time', now.toISOString())
    .order('date_time', { ascending: false })
    .order('id', { ascending: true })
    .range(from, to), (row) => row.id)
  const ids = rows.map((row) => row.id)
  const [entries, overrides] = await Promise.all([sharedLineups(db, ids), sharedOverrides(db, ids)])
  const lineup = lineupsByShow(entries)

  const year = showYear(now)
  // The one counting engine (lib/performances.ts): shows are shows, artists are distinct identities, sets are performances.
  const tally = (shows: AttendedRow[]) => {
    const counts = attendanceCounts(shows.map((show) => ({
      id: show.id,
      festival: isFestivalDay(show),
      lineup: lineup.get(show.id) ?? [],
      selected: overrides.get(show.id)?.get(userId),
    })))
    return {
      pastShows: counts.showsAttended, uniqueArtists: counts.uniqueArtists, sets: counts.sets, b2bSets: counts.b2bSets,
      specialtySets: counts.specialtySets, repeatSets: counts.repeatSets, festivalDays: counts.festivalDays,
    }
  }
  return {
    year,
    thisYear: tally(rows.filter((row) => showYear(row.date_time) === year)),
    allTime: tally(rows),
  }
}

/** The member's own earned badge rows with their metadata. Evaluation (which writes) happens elsewhere; Home only reads. */
export async function fetchEarnedBadges(db: Db, userId: string): Promise<EarnedBadgeRow[]> {
  const result = await db.from('user_badges')
    .select('badge_key, scope_year, unlocked_at, metadata', { count: 'exact' })
    .eq('user_id', userId)
    .order('unlocked_at', { ascending: false })
    .range(0, ROW_CAP - 1)
    .overrideTypes<EarnedBadgeRow[], { merge: false }>()
  const rows = must(result)
  if ((result.count ?? rows.length) > rows.length) throw new Error('Badge history exceeds the dashboard row cap')
  return rows
}

/**
 * The member's notification watermark (MIG-040): awards recorded after it have not been celebrated yet and are marked
 * New. Missing row or column: null. A failed read marks nothing New rather than failing the section.
 */
export async function fetchBadgeWatermark(db: Db, userId: string): Promise<{ through: string | null } | null> {
  const { data, error } = await db.from('member_preferences').select('badges_acknowledged_through').eq('user_id', userId).maybeSingle()
  if (error) return null
  return { through: (data as { badges_acknowledged_through: string | null } | null)?.badges_acknowledged_through ?? null }
}

/**
 * Display fields of the member's own earned secret achievements. Their definitions are service-role-only, so they come
 * from the community projection (public.member_badges), which names an earned secret and never a locked one. Called
 * only when a secret row exists; a failure leaves those awards out rather than failing the section.
 */
export async function fetchSecretBadgeRows(db: Db, userId: string, rows: readonly EarnedBadgeRow[]): Promise<AwardRow[]> {
  if (!rows.some((row) => row.badge_key.startsWith('secret_'))) return []
  try {
    return (await readProjectedBadges(db, userId)).filter((row) => row.secret_kind)
  } catch {
    return []
  }
}

/** Stored rows → visible awards, with the projection's display fields on earned secrets (MAINT-12 present.ts). */
export function dashboardAwards(rows: readonly EarnedBadgeRow[], secrets: readonly AwardRow[] = []): Award[] {
  const projected = new Map(secrets.map((row) => [`${row.badge_key}|${row.scope_year ?? ''}`, row]))
  return toAwards(rows.map((row) => {
    const secret = projected.get(`${row.badge_key}|${row.scope_year ?? ''}`)
    return secret ? { ...secret, ...row } : row
  }))
}

/**
 * Home's badge figures (MAINT-12 §8, M12-D8): this year counts awards achieved this year (yearly editions by their
 * year, lifetime awards by their achievement date); all time counts every visible award. Retired, financial, unknown
 * and orphaned rows never count; two versions of one edition count once.
 */
export function countBadges(awards: readonly Award[], now: Date): BadgeCounts {
  return { allTime: collectionTotals(awards).awards, thisYear: countAchievedIn(awards, showYear(now)) }
}

/**
 * The three most recently recorded awards, with the highest tier only when several tiers of a track arrived together.
 * An award recorded after the watermark is New (it has not been celebrated yet).
 */
export function recentBadgesFrom(awards: readonly Award[], watermark: { through: string | null } | null = null): DashboardBadge[] {
  const through = watermark?.through ? Date.parse(watermark.through) : -Infinity
  return recentAwards(awards, RECENT_BADGE_LIMIT).map((award) => ({
    key: award.id,
    name: award.scopeYear !== null ? `${award.name} (${award.scopeYear})` : award.name,
    accomplishment: accomplishment(award),
    unlockedAt: award.recordedAt,
    earnedAt: showDay(award.recordedAt),
    achievedOn: award.achievedOn,
    artworkKey: artworkKeyOf(award),
    secretArtwork: secretArtworkOf(award),
    ...(award.secret ? { secret: true } : {}),
    ...(watermark && award.origin && award.origin !== 'backfill' && Date.parse(award.recordedAt) > through ? { isNew: true } : {}),
  }))
}

const releaseColumns =
  'id, artist_id, spotify_id, name, release_type, release_date, spotify_url, image_url, total_tracks, artists, created_at'
/** MAINT-21 (MIG-051): the optional Apple Music link. */
const appleReleaseColumns = 'apple_music_id, apple_music_url, apple_music_kind'

/** The community catalog's newest releases, within the same 13-week window as the Music page. */
export async function fetchRecentReleases(db: Db, now: Date): Promise<Release[]> {
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - NEW_MUSIC_WINDOW_WEEKS * 7)
  const read = (columns: string) => db.from('releases')
    .select(columns)
    .gte('release_date', cutoff.toISOString().split('T')[0])
    .order('release_date', { ascending: false })
    .order('id', { ascending: true })
    .limit(NEW_MUSIC_COUNT)
    .overrideTypes<Release[], { merge: false }>()
  let result = await read(`${releaseColumns}, ${appleReleaseColumns}`)
  // Apple Music is never blocking (MAINT-21): where the Apple Music columns do not exist yet (code deployed before MIG-051),
  // New Music is read exactly as before, without Apple Music links.
  if (result.error?.code === '42703') result = await read(releaseColumns)
  // Each credited artist links on its own (MAINT-15 part D).
  return withReleaseCredits(db, must(result))
}
