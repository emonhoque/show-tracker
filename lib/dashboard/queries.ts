import type { SupabaseClient } from '@supabase/supabase-js'
import {
  accomplishment, artworkKeyOf, collectionTotals, recentAwards, secretArtworkOf, toAwards, yearAwards, type Award, type AwardRow,
} from '@/lib/achievements/present'
import { hasShowStarted } from '@/lib/attendance'
import { SHOW_TIME_ZONE, showDay, showYear, appYear, appDay } from '@/lib/show-calendar'
import { showPlace, type VenuePlace } from '@/lib/place-label'
import { formatInTimeZone } from 'date-fns-tz'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { FESTIVAL_REACH_DAYS, candidateStartRange, goesAhead, isPending, type LifecycleStatus, type TimedEntry } from '@/lib/show-lifecycle'
import { SERIES_EMBED } from '@/lib/series'
import { onThisDay, type Memory } from '@/lib/on-this-day'
import { showPath } from '@/lib/show-share'
import { formatNameForDisplay } from '@/lib/validation'
import { myTicketFrom, TICKET_EMBEDS, type TicketPrivateRow, type TicketStatusRow } from '@/lib/tickets'
import type { Release, SeriesRef, ShowArtist } from '@/lib/types'
import { withReleaseCredits } from '@/lib/release-credits'
import { attendanceCounts } from '@/lib/performances'
import { readAll, readAttendanceMembers, readGoingShows, readOwnOverrides, readShowRsvps, readProjectedBadges, type GoingShow } from '@/lib/statistics-read'
import type { OwnAccount } from '@/lib/own-account'
import { validTicketUrl } from './format'
import { RECENT_BADGE_LIMIT, currentDay, remainingDays, selectPlans, toPlans } from './selection'
import type {
  AttendanceStats, BadgeCounts, DashboardBadge, DashboardPlans, DashboardShow, EarnedBadgeRow, GoingByShow, HomeRelease, Loaded, Plan, PlannedArtist,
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

/** The member's own name (greeting) and photo (mobile header), from their own account as the page reads it once. */
export async function fetchProfile(own: Promise<OwnAccount>): Promise<DashboardProfile> {
  const { profile: data } = await own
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
  lifecycle_status: LifecycleStatus | null
  time_local: string | null
  venue: string
  city: string
  venue_place: (VenuePlace & { time_zone?: string | null }) | null
  ticket_url: string | null
  ticket_provider: string | null
  poster_url: string | null
  show_artists: ShowArtist[] | null
  series: SeriesRef | null
  rsvps: Array<{ status: string }>
  show_ticket_status: TicketStatusRow[]
  show_ticket_private: TicketPrivateRow[]
}

const showColumns = `id, slug, title, date_time, lifecycle_status, time_local, venue, city, ticket_url, ticket_provider, poster_url, show_artists, venue_place:venues(region, country, time_zone), ${SERIES_EMBED}, ${TICKET_EMBEDS}`
const ANSWERS: readonly string[] = ['going', 'maybe', 'not_going']

function toDashboardShow(row: PlanRow, userId: string): DashboardShow {
  const status = row.rsvps?.[0]?.status ?? '', zone = row.venue_place?.time_zone
  return {
    id: row.id,
    slug: row.slug ?? null,
    title: row.title,
    startsAt: row.date_time,
    zone: isCalendarTimeZone(zone) ? zone : null,
    time: row.time_local,
    venue: row.venue,
    city: showPlace(row),
    status: ANSWERS.includes(status) ? status as DashboardShow['status'] : null,
    artworkUrl: row.poster_url,
    ticketUrl: validTicketUrl(row.ticket_url),
    ticketProvider: row.ticket_provider ?? null,
    myTicket: myTicketFrom(row.show_ticket_status, row.show_ticket_private, userId),
    series: row.series ?? null,
    artists: Array.isArray(row.show_artists) ? row.show_artists : [],
  }
}

const HOUR = 3_600_000
/** Plans sent in full: the lead, the four beside it, and a few more so the page can move on by itself when a show ends. */
const PLANS_IN_FULL = 9

type Timetable = Map<string, Array<TimedEntry & { label: string }>>

/**
 * The published times of the shows that are on or about to be: they decide when a show is over (lib/show-lifecycle.ts). Later
 * shows have no use for them yet. A failed read is not fatal: the default length applies, as everywhere else.
 */
async function readTimetables(db: Db, shows: readonly DashboardShow[], now: Date): Promise<Timetable> {
  const timetables: Timetable = new Map(), near = candidateStartRange(now)
  const ids = shows.filter((show) => Date.parse(show.startsAt) >= Date.parse(near.from) && Date.parse(show.startsAt) <= Date.parse(near.to)).map((show) => show.id)
  if (ids.length === 0) return timetables
  const { data, error } = await db.from('show_schedule_items').select('show_id, kind, label, starts_at, ends_at').in('show_id', ids)
    .overrideTypes<Array<TimedEntry & { show_id: string; label: string }>, { merge: false }>()
  if (error) return timetables
  for (const { show_id, ...entry } of data ?? []) timetables.set(show_id, [...(timetables.get(show_id) ?? []), entry])
  return timetables
}

/**
 * The member's plans: every Going or Maybe show that is not over. One read, with the published times of the shows near now. It reaches
 * back FESTIVAL_REACH_DAYS so that a show that has started, and the earlier dates of a festival that is still on, are there; whether
 * a show is over is the companion's own rule (lib/dashboard/selection.ts), never its start. A show that was postponed or cancelled is no plan
 * and comes apart, as `pending`.
 */
export async function fetchPlans(db: Db, userId: string, now: Date): Promise<DashboardPlans> {
  const since = new Date(now.getTime() - FESTIVAL_REACH_DAYS * 24 * HOUR).toISOString()
  const rows = await readAll<PlanRow>((from, to) => db.from('shows').select(`${showColumns}, rsvps!inner(status)`, { count: 'exact' })
    .eq('rsvps.user_id', userId)
    .in('rsvps.status', ['going', 'maybe'])
    // Only the member's own ticket rows; the private relation is owner-only by RLS as well.
    .eq('show_ticket_status.user_id', userId)
    .eq('show_ticket_private.user_id', userId)
    // A postponed show waits for its new date however long ago the old one was.
    .or(`date_time.gte.${since},lifecycle_status.eq.postponed`)
    .order('date_time', { ascending: true })
    .order('id', { ascending: true })
    .range(from, to)
    .overrideTypes<PlanRow[], { merge: false }>(), (row) => row.id)
  const pending = rows.filter((row) => isPending(row, now)).map((row) => {
    const { id, title, startsAt, zone } = toDashboardShow(row, userId)
    return { id, href: showPath(row), title, startsAt, zone, status: row.lifecycle_status! }
  })
  const shows = rows.filter(goesAhead).map((row) => toDashboardShow(row, userId))
  const plans = toPlans(shows, await readTimetables(db, shows, now))
  const { lead, others } = selectPlans(plans, now)
  if (!lead) return { plans: [], later: [], artists: [], pending }
  const ordered = [lead, ...others]
  const ahead = new Set(ordered.flatMap((plan) => remainingDays(plan, now).map((day) => day.id)))
  return {
    plans: ordered.slice(0, PLANS_IN_FULL),
    later: ordered.slice(PLANS_IN_FULL).flatMap((plan) => { const day = currentDay(plan, now); return day ? [{ startsAt: day.startsAt, zone: day.zone }] : [] }),
    artists: plannedArtists(shows.filter((show) => ahead.has(show.id))),
    pending,
  }
}

/** Each linked artist on the shows ahead, with the first one they play. `shows` arrives in time order. */
function plannedArtists(shows: readonly DashboardShow[]): PlannedArtist[] {
  const first = new Map<string, PlannedArtist>()
  for (const show of shows) {
    for (const { artist_id: artistId } of show.artists) {
      if (artistId && !first.has(artistId)) first.set(artistId, { artistId, href: showPath(show), startsAt: show.startsAt, zone: show.zone })
    }
  }
  return [...first.values()]
}

const COMMUNITY_SHOWS = 3
/** Enough dates to find three events when one of them is a festival with several days. */
const COMMUNITY_READ = 12

/** The community's next events with the member's own answer, for a member with no plans. Read only then. */
export async function fetchCommunityPlans(db: Db, userId: string, now: Date): Promise<Plan[]> {
  const rows = must(await db.from('shows').select(`${showColumns}, rsvps(status)`)
    .eq('rsvps.user_id', userId)
    .eq('show_ticket_status.user_id', userId)
    .eq('show_ticket_private.user_id', userId)
    .is('lifecycle_status', null)
    .gte('date_time', now.toISOString())
    .order('date_time', { ascending: true })
    .order('id', { ascending: true })
    .limit(COMMUNITY_READ)
    .overrideTypes<PlanRow[], { merge: false }>())
  const plans = toPlans(rows.map((row) => toDashboardShow(row, userId)))
  return plans.sort((a, b) => Date.parse(a.days[0].startsAt) - Date.parse(b.days[0].startsAt)).slice(0, COMMUNITY_SHOWS)
}

/** The other members going to each show, by name. The member's own answer is on the card itself. */
export async function fetchGoing(db: Db, userId: string, showIds: readonly string[]): Promise<GoingByShow> {
  const going: GoingByShow = {}
  if (showIds.length === 0) return going
  const rows = (await readShowRsvps(db, showIds)).filter((row) => row.status === 'going' && row.user_id !== userId)
  const members = await readAttendanceMembers(db, rows)
  for (const row of rows) {
    const member = row.user_id ? members.get(row.user_id) : undefined
    // A member who can no longer be read is left out; a name from before accounts stays as it was written.
    const name = row.user_id ? member?.display_name : row.name && formatNameForDisplay(row.name)
    if (name) (going[row.show_id] ??= []).push({ id: row.user_id ?? row.id, name, avatarUrl: trustedAvatarUrl(member?.avatar_url) })
  }
  for (const people of Object.values(going)) people.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return going
}

/** On this day (FT-0392): the member's shows on today's date in earlier years. The shows are the ones their figures are counted from; only on such a day are the people read. */
export async function fetchMemories(db: Db, userId: string, now: Date): Promise<Memory[]> {
  const found = onThisDay(await readGoingShows(db, userId), now)
  const going = await fetchGoing(db, userId, found.map(({ show }) => show.id))
  return found.map(({ show, years }) => ({
    id: show.id, href: showPath(show), title: show.title, venue: show.venue, city: show.city, artworkUrl: show.poster_url, years,
    people: (going[show.id] ?? []).map((person) => person.name),
  }))
}

/** The shows whose people Home names: the lead, and the next two, which are written out when there are no more. */
export const peopleShows = (plans: readonly Plan[], now: Date, count = 3) => plans.slice(0, count).flatMap((plan) => remainingDays(plan, now).map((day) => day.id))

/** Whether the member ever answered Going, from the same shows their figures are counted from. */
export const hasAnyGoing = (db: Db, userId: string): Promise<boolean> => readGoingShows(db, userId).then((shows) => shows.length > 0)

/** Past shows the member RSVP'd Going to, and the distinct artists across them, for this year and all time. */
export async function fetchAttendance(db: Db, userId: string, now: Date): Promise<AttendanceStats> {
  const going = readGoingShows(db, userId)
  const [shows, selected] = await Promise.all([going, readOwnOverrides(db, userId, going, now)])
  const rows = shows.filter((show) => hasShowStarted(show.date_time, now))

  const year = appYear(now)
  // The one counting engine (lib/performances.ts): shows are shows, artists are distinct identities, sets are performances.
  const tally = (shows: GoingShow[]) => {
    const counts = attendanceCounts(shows.map((show) => ({
      id: show.id,
      festivalDay: show.series?.type === 'festival' ? showDay(show.date_time, show.place?.time_zone) : null,
      lineup: show.lineup,
      selected: selected.get(show.id),
    })))
    return {
      pastShows: counts.showsAttended, uniqueArtists: counts.uniqueArtists, sets: counts.sets, b2bSets: counts.b2bSets,
      specialtySets: counts.specialtySets, repeatSets: counts.repeatSets, festivalDays: counts.festivalDays,
    }
  }
  return {
    year,
    thisYear: tally(rows.filter((row) => showYear(row.date_time, row.place?.time_zone) === year)),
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
 * New. Missing row: null. A failed read marks nothing New rather than failing the section.
 */
export async function fetchBadgeWatermark(own: Promise<OwnAccount>): Promise<{ through: string | null } | null> {
  return own.then(({ preferences }) => ({ through: preferences?.badges_acknowledged_through ?? null }), () => null)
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
 * Home's badge figures (MAINT-12 §8, M12-D8): this year is what the Recap page and the Badges year drawer count
 * (`yearAwards`: achieved this year, the highest tier of each track); all time counts every visible award. Retired, financial, unknown
 * and orphaned rows never count; two versions of one edition count once.
 */
export function countBadges(awards: readonly Award[], now: Date): BadgeCounts {
  return { allTime: collectionTotals(awards).awards, thisYear: yearAwards(awards, appYear(now)).length }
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
    earnedAt: appDay(award.recordedAt),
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

/** Artists asked about at once, soonest show first: a festival bill can hold hundreds. */
const PLANNED_ARTISTS = 100
const CONNECTED_RELEASES = 60

/**
 * New music on Home: stored releases of the Music page's 13-week window. The artists at the member's own upcoming shows come first, in
 * the order of those shows, then the newest. An artist is matched by its record, never by name, and the show is named on the release.
 * `artists` arrives with the plans; without them, or when they could not be read, these are simply the newest releases.
 */
export async function fetchHomeReleases(db: Db, now: Date, artists: Promise<readonly PlannedArtist[]>): Promise<HomeRelease[]> {
  const [newest, planned] = await Promise.all([fetchRecentReleases(db, now), artists])
  const shows = new Map(planned.map((artist) => [artist.artistId, artist]))
  const ids = planned.slice(0, PLANNED_ARTISTS).map((artist) => artist.artistId)
  // Extra by nature: without it the newest releases still carry the shows they belong to.
  const theirs = ids.length ? await fetchRecentReleases(db, now, ids).catch(() => []) : []
  const releases = [...new Map([...theirs, ...newest].map((release) => [release.id, release])).values()].map((release) => {
    const artist = [release.artist_id, ...(release.credits ?? []).map((credit) => credit.artistId)].flatMap((id) => (id && shows.get(id)) || [])
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0]
    return { release, artist }
  })
  const day = (value: string) => Date.parse(value)
  releases.sort((a, b) => Number(!!b.artist) - Number(!!a.artist)
    || (a.artist && b.artist ? day(a.artist.startsAt) - day(b.artist.startsAt) : 0)
    || day(b.release.release_date) - day(a.release.release_date) || a.release.id.localeCompare(b.release.id))
  return releases.slice(0, NEW_MUSIC_COUNT).map(({ release, artist }) => ({
    ...release, ...(artist ? { show: { href: artist.href, label: `Your ${formatInTimeZone(artist.startsAt, artist.zone ?? SHOW_TIME_ZONE, 'MMM d')} show` } } : {}),
  }))
}

/** The community catalog's newest releases, or these artists' own, within the same 13-week window as the Music page. */
export async function fetchRecentReleases(db: Db, now: Date, artistIds?: readonly string[]): Promise<Release[]> {
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - NEW_MUSIC_WINDOW_WEEKS * 7)
  const window = (columns: string) => {
    const releases = db.from('releases').select(columns).gte('release_date', cutoff.toISOString().split('T')[0])
    return artistIds ? releases.in('artist_id', [...artistIds]) : releases
  }
  const read = (columns: string) => window(columns)
    .order('release_date', { ascending: false })
    .order('id', { ascending: true })
    .limit(artistIds ? CONNECTED_RELEASES : NEW_MUSIC_COUNT)
    .overrideTypes<Release[], { merge: false }>()
  let result = await read(`${releaseColumns}, ${appleReleaseColumns}`)
  // Apple Music is never blocking (MAINT-21): where the Apple Music columns do not exist yet (code deployed before MIG-051),
  // New Music is read exactly as before, without Apple Music links.
  if (result.error?.code === '42703') result = await read(releaseColumns)
  // Each credited artist links on its own (MAINT-15 part D).
  return withReleaseCredits(db, must(result))
}
