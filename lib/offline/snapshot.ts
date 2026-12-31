import type { FestivalCompanion, ShowCompanion } from '@/lib/companion/read.server'
import { showPlace } from '@/lib/place-label'

/*
 * The offline copy (FT-0275): a read-only snapshot of the signed-in member's own upcoming shows and festivals, written by the
 * online application and read by the offline page (app/offline). Pure rules only; storage is lib/offline/store.ts and the
 * server side is lib/offline/snapshot.server.ts. Nothing here is ever sent back to the server: offline is read-only.
 */

/** Bumped when the stored shape changes; a stored copy of another version is discarded and fetched again. */
export const OFFLINE_SCHEMA = 1

/** Shows and festivals that start within this many days are saved (a festival edition is saved whole). */
export const OFFLINE_WINDOW_DAYS = 30

/** Shows that started up to this long ago are still saved: an overnight show, and the morning after. */
export const OFFLINE_LOOKBACK_HOURS = 36

/**
 * The oldest copy the offline page shows. Past this the copy is deleted: it can no longer be trusted, and a device that has
 * not been online for a month should not keep a member's plans.
 */
export const OFFLINE_MAX_AGE_DAYS = 30

/** How often an open application refreshes the copy by itself, at most. */
export const OFFLINE_REFRESH_MS = 15 * 60_000
/** The longer waits after a copy has been confirmed unchanged several times and no event is close (see offlineRefreshInterval). */
export const OFFLINE_REFRESH_RELAXED_MS = 30 * 60_000
export const OFFLINE_REFRESH_QUIET_MS = 60 * 60_000
/** An event this close keeps the 15-minute rhythm: schedules and plans change most around the day. */
const EVENT_NEAR_MS = 36 * 3_600_000

/**
 * How long the application waits before it checks for a newer copy by itself. Even a check the server answers "unchanged" wakes the
 * device and the server, so after several in a row, and only while nothing saved starts within a day and a half (or ended less than that
 * ago), the wait grows to 30 and then 60 minutes. Anything that changes the member's plans, coming back online or asking
 * for a refresh checks at once regardless; changes by other members to a show far away wait at most the longer interval.
 */
export function offlineRefreshInterval(unchangedStreak: number, snapshot: OfflineSnapshot | null, now: number = Date.now()): number {
  if (!snapshot || unchangedStreak < 2) return OFFLINE_REFRESH_MS
  const times = [
    ...snapshot.shows.map((show) => Date.parse(show.show.date_time)),
    ...snapshot.festivals.flatMap((festival) => festival.days.map((day) => Date.parse(day.show.date_time))),
  ]
  if (times.some((time) => !Number.isFinite(time) || Math.abs(time - now) <= EVENT_NEAR_MS)) return OFFLINE_REFRESH_MS
  return unchangedStreak >= 4 ? OFFLINE_REFRESH_QUIET_MS : OFFLINE_REFRESH_RELAXED_MS
}

export interface OfflineSnapshot {
  schema: typeof OFFLINE_SCHEMA
  /** Which database the copy came from (lib/offline/environment.ts); a copy from another one is never shown. */
  environment: string
  userId: string
  /** When the server read it. */
  generatedAt: string
  windowDays: number
  shows: ShowCompanion[]
  festivals: FestivalCompanion[]
  /** Festivals and shows the server could not read this time: the page says that something is missing. */
  incomplete: Array<{ kind: 'show' | 'festival'; id: string }>
}

/** What the device keeps beside the snapshot. */
export interface OfflineRecord {
  snapshot: OfflineSnapshot
  /** When this device last received or confirmed the copy. */
  syncedAt: string
  etag: string | null
  /** The member's theme as the online page showed it, so the offline page looks the same (never sent anywhere). */
  appearance?: { theme: string | null; mode: string | null }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isString = (value: unknown): value is string => typeof value === 'string'
const isInstant = (value: unknown) => isString(value) && Number.isFinite(Date.parse(value))

function isShowLike(value: unknown): boolean {
  return isObject(value) && isString(value.id) && isString(value.title) && isInstant(value.date_time) && isObject(value.rsvps)
}

function isWindow(value: unknown): boolean {
  return isObject(value) && isInstant(value.opensAt) && isInstant(value.closesAt)
}

function isShowCompanion(value: unknown): value is ShowCompanion {
  return isObject(value) && isString(value.viewerId) && isShowLike(value.show) && Array.isArray(value.schedule)
    && Array.isArray(value.lineup) && Array.isArray(value.checklist) && Array.isArray(value.myPicks) && isObject(value.planners)
    && isWindow(value.window)
}

function isFestivalCompanion(value: unknown): value is FestivalCompanion {
  return isObject(value) && isString(value.viewerId) && isObject(value.festival) && isString(value.festival.id)
    && isString(value.festival.name) && Array.isArray(value.days) && Array.isArray(value.checklist) && Array.isArray(value.myPicks)
    && isObject(value.planners)
    && value.days.every((day) => isObject(day) && isShowLike(day.show) && Array.isArray(day.schedule) && isWindow(day.window))
}

/**
 * Whether a value read back from storage (or received from the server) is a usable snapshot for this member and database.
 * Anything else, a damaged or older copy included, is treated as no copy at all.
 */
export function isOfflineSnapshot(value: unknown, expected?: { userId?: string; environment?: string }): value is OfflineSnapshot {
  if (!isObject(value) || value.schema !== OFFLINE_SCHEMA || !isString(value.userId) || !isString(value.environment)) return false
  if (expected?.userId && value.userId !== expected.userId) return false
  if (expected?.environment && value.environment !== expected.environment) return false
  if (!isInstant(value.generatedAt) || typeof value.windowDays !== 'number') return false
  if (!Array.isArray(value.shows) || !Array.isArray(value.festivals) || !Array.isArray(value.incomplete)) return false
  // Every entry must belong to the same member: a mixed copy is never shown.
  const owner = value.userId
  return value.shows.every((show) => isShowCompanion(show) && show.viewerId === owner)
    && value.festivals.every((festival) => isFestivalCompanion(festival) && festival.viewerId === owner)
}

/** Whether the copy is too old to show (and should be deleted). */
export function isExpired(record: Pick<OfflineRecord, 'syncedAt'>, now: Date = new Date()): boolean {
  const at = Date.parse(record.syncedAt)
  return !Number.isFinite(at) || now.getTime() - at > OFFLINE_MAX_AGE_DAYS * 86_400_000
}

/** When a saved show stops being useful: its companion window closed more than a day ago. */
const finished = (closesAt: string, now: Date) => Date.parse(closesAt) + 86_400_000 < now.getTime()

/** The copy without the shows and festivals that ended more than a day ago (the copy itself is never stretched). */
export function pruneFinished(snapshot: OfflineSnapshot, now: Date = new Date()): OfflineSnapshot {
  return {
    ...snapshot,
    shows: snapshot.shows.filter((entry) => !finished(entry.window.closesAt, now)),
    festivals: snapshot.festivals.filter((entry) => !entry.window || !finished(entry.window.closesAt, now)),
  }
}

// ---- Addresses the offline page can answer --------------------------------------------------------------------------------

export type OfflineRoute =
  | { kind: 'home' }
  | { kind: 'show'; entry: ShowCompanion }
  | { kind: 'festival'; entry: FestivalCompanion; dayId?: string }
  | { kind: 'unsaved-show' }
  | { kind: 'unsaved-festival' }
  | { kind: 'online-only' }

const matches = (key: string, entity: { id: string; slug?: string | null }) => key === entity.id || (!!entity.slug && key === entity.slug)

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * What the offline page shows for an address. Home, Shows and Today open the saved list; a show page and its Concert Day
 * open the saved show; a festival group and its Festival Mode open the saved festival; anything else needs a connection.
 */
export function resolveOfflineRoute(pathname: string, snapshot: OfflineSnapshot | null): OfflineRoute {
  const parts = pathname.split('/').filter(Boolean).map(decode)
  if (parts.length === 0 || (parts.length === 1 && ['shows', 'companion', 'offline'].includes(parts[0]))) return { kind: 'home' }
  if (parts[0] === 'shows' && (parts.length === 2 || (parts.length === 3 && parts[2] === 'day'))) {
    const entry = snapshot?.shows.find((show) => matches(parts[1], show.show))
    if (entry) return { kind: 'show', entry }
    // A festival day opened by itself: its festival is saved, and the day is in it.
    const festival = snapshot?.festivals.find((saved) => saved.days.some((day) => matches(parts[1], day.show)))
    const day = festival?.days.find((saved) => matches(parts[1], saved.show))
    return festival && day ? { kind: 'festival', entry: festival, dayId: day.show.id } : { kind: 'unsaved-show' }
  }
  if (parts[0] === 'series' && (parts.length === 2 || (parts.length === 3 && parts[2] === 'festival'))) {
    const entry = snapshot?.festivals.find((festival) => matches(parts[1], festival.festival))
    return entry ? { kind: 'festival', entry } : { kind: 'unsaved-festival' }
  }
  return { kind: 'online-only' }
}

/** Whether the offline page draws this address itself (instead of a full page load). */
export function isOfflinePath(pathname: string): boolean {
  return resolveOfflineRoute(pathname, null).kind !== 'online-only'
}

// ---- The saved list -------------------------------------------------------------------------------------------------------

export interface OfflineListItem {
  kind: 'show' | 'festival'
  id: string
  title: string
  /** The first start, for ordering and the date line. */
  start: string
  /** The last start (a festival's last day). */
  end: string
  /** The venue's own zone, where it has one, and the start time as the member typed it. */
  timeZone: string | null
  timeLocal: string
  venue: string
  /** The place as it is written everywhere (lib/place-label.ts). */
  city: string
  href: string
  poster: string | null
  status: 'going' | 'maybe' | 'not_going' | null
  opensAt: string
  closesAt: string
}

/** The member's answers, strongest first: a festival shows the strongest answer across its days. */
const ANSWERS = ['going', 'maybe', 'not_going'] as const

/**
 * The saved shows and festivals in the order they happen, a festival once (never each of its days as a separate show).
 * A Concert Day address for shows, Festival Mode for festivals.
 */
export function offlineList(snapshot: OfflineSnapshot): OfflineListItem[] {
  const festivalIds = new Set(snapshot.festivals.map((entry) => entry.festival.id))
  const items: OfflineListItem[] = []
  for (const entry of snapshot.shows) {
    if (entry.show.series_id && festivalIds.has(entry.show.series_id)) continue
    const status = ANSWERS.find((answer) => answer === entry.show.myStatus) ?? null
    items.push({
      kind: 'show', id: entry.show.id, title: entry.show.title, start: entry.show.date_time, end: entry.show.date_time,
      timeZone: entry.show.venue_time_zone ?? null, timeLocal: entry.show.time_local,
      venue: entry.show.venue, city: showPlace(entry.show), href: `/shows/${entry.show.slug || entry.show.id}/day`,
      poster: entry.show.poster_url ?? null, status, opensAt: entry.window.opensAt, closesAt: entry.window.closesAt,
    })
  }
  for (const entry of snapshot.festivals) {
    if (entry.days.length === 0 || !entry.window) continue
    const first = entry.days[0].show
    const last = entry.days[entry.days.length - 1].show
    const statuses = entry.days.map((day) => day.show.myStatus)
    items.push({
      kind: 'festival', id: entry.festival.id, title: entry.festival.name, start: first.date_time, end: last.date_time,
      timeZone: first.venue_time_zone ?? null, timeLocal: first.time_local,
      venue: first.venue, city: showPlace(first), href: `/series/${entry.festival.slug || entry.festival.id}/festival`,
      poster: first.poster_url ?? entry.festival.artwork_url ?? null,
      status: ANSWERS.find((answer) => statuses.includes(answer)) ?? null,
      opensAt: entry.window.opensAt, closesAt: entry.window.closesAt,
    })
  }
  return items.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title))
}

/** The artwork worth keeping on the device for the saved copy: posters and festival artwork, each once. */
export function offlineArtwork(snapshot: OfflineSnapshot): string[] {
  const urls = new Set<string>()
  const add = (url: string | null | undefined) => { if (url && /^https:\/\//.test(url)) urls.add(url) }
  for (const entry of snapshot.shows) add(entry.show.poster_url)
  for (const entry of snapshot.festivals) {
    add(entry.festival.artwork_url)
    for (const day of entry.days) add(day.show.poster_url)
  }
  return [...urls]
}

// ---- Wording ----------------------------------------------------------------------------------------------------------------

/** "today at 2:35 PM", "yesterday at 9:05 AM", "Dec 12 at 6:00 PM": when the copy was last updated, in the device's time. */
export function savedAtText(iso: string, now: Date = new Date(), timeZone?: string): string {
  const at = new Date(iso)
  if (!Number.isFinite(at.getTime())) return 'at an unknown time'
  const dayKey = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
  const clock = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(at)
  const yesterday = new Date(now.getTime() - 86_400_000)
  if (dayKey(at) === dayKey(now)) return `today at ${clock}`
  if (dayKey(at) === dayKey(yesterday)) return `yesterday at ${clock}`
  const date = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(at)
  return `${date} at ${clock}`
}
