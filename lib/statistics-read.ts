import type { SupabaseClient } from '@supabase/supabase-js'
import { tookPlace } from '@/lib/attendance'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { artistKey, type ArtistEntry, type Overrides, type Selections } from '@/lib/artist-attendance'
import type { AwardRow } from '@/lib/achievements/present'

/** The most rows one request asks for. The hosted API serves at most 1000 rows; a server with a lower limit is noticed and followed. */
const PAGE = 1000
const CHUNK = 100
export const idChunks = <T,>(ids: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK))

/** How many chunks of one read run at once: enough to hide round trips on a long history, few enough to stay polite. */
const CHUNK_CONCURRENCY = 4

/**
 * Reads every chunk of ids with `read` and returns the results in chunk order. Chunks are independent reads, so up to
 * CHUNK_CONCURRENCY run together instead of one after another; the first failure fails the whole read, as before.
 */
export function readChunks<T, R>(ids: readonly T[], read: (chunk: T[]) => Promise<R>): Promise<R[]> {
  return together(idChunks(ids), read)
}

/**
 * The same for a database function: its ids travel in the request body, where the address's length does not limit them, so a long
 * history is one or two calls. Not for attendance_review_shows, which answers at most CHUNK shows.
 */
const FUNCTION_CHUNK = 1000
function callChunks<T, R>(ids: readonly T[], read: (chunk: T[]) => Promise<R>): Promise<R[]> {
  return together(Array.from({ length: Math.ceil(ids.length / FUNCTION_CHUNK) }, (_, i) => ids.slice(i * FUNCTION_CHUNK, (i + 1) * FUNCTION_CHUNK)), read)
}

/** Runs independent reads, at most CHUNK_CONCURRENCY at once, and returns their results in order. The first failure fails them all. */
export async function together<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await read(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(CHUNK_CONCURRENCY, items.length) }, worker))
  return results
}

interface PageResult<T> { data: T[] | null; error: { message: string; code?: string } | null; count: number | null }

/** Keep the database cause for diagnosis, but never log row values, member ids, SQL, details or credentials. */
export function logStatisticsError(operation: string, error: unknown) {
  let cause = error
  while (cause instanceof Error && cause.cause) cause = cause.cause
  const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : undefined
  const message = cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : ''
  const permission = /^permission denied for (?:table|schema) [a-z_]+$/.test(message)
  console.error('[statistics]', { operation, code: code && /^[A-Z0-9]{5,12}$/.test(code) ? code : undefined,
    message: permission ? message : 'Read or persistence failed; database values omitted' })
}

/**
 * Read a deterministically ordered query completely. Exact counts detect short responses, changed totals and
 * server row limits smaller than our page. The key rejects overlapping pages rather than showing partial stats.
 * This is not a transactional snapshot; callers must not use it as concurrency control for writes.
 *
 * The first page says how many rows there are and how many the server serves at once, so the rest are asked for together
 * (up to CHUNK_CONCURRENCY at a time) instead of one after another.
 */
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<PageResult<T>>, key: (row: T) => string): Promise<T[]> {
  const read = async (from: number, to: number, expected: number | null) => {
    const result = await page(from, to)
    if (result.error || !result.data || result.count === null) throw new Error('Could not load complete statistics', { cause: result.error })
    if (expected !== null && result.count !== expected) throw new Error('Statistics changed while loading; retry')
    return { data: result.data, count: result.count }
  }
  const first = await read(0, PAGE - 1, null)
  const total = first.count
  const step = first.data.length
  if (step === 0 && total > 0) throw new Error('Incomplete statistics response')
  const pages = [first.data]
  if (step < total) {
    const starts = Array.from({ length: Math.ceil(total / step) - 1 }, (_, index) => (index + 1) * step)
    pages.push(...await together(starts, async (from) => {
      const { data } = await read(from, from + step - 1, total)
      if (data.length < Math.min(step, total - from)) throw new Error('Incomplete statistics response')
      return data
    }))
  }
  const rows: T[] = []
  const seen = new Set<string>()
  for (const row of pages.flat()) {
    const id = key(row)
    if (seen.has(id)) throw new Error('Statistics changed while loading; retry')
    seen.add(id)
    rows.push(row)
  }
  if (rows.length > total) throw new Error('Inconsistent statistics response')
  return rows
}

export interface StatisticsLineupRow extends ArtistEntry { id: string; show_id: string; slot: number; billing: string | null; added_revision: number; set_tag: string | null; b2b_group: number | null }

export async function readLineups(db: SupabaseClient, showIds: readonly string[]): Promise<StatisticsLineupRow[]> {
  const chunks = await readChunks([...new Set(showIds)], (ids) => readAll<StatisticsLineupRow>((from, to) => db.from('show_lineup')
    .select(LINEUP_COLUMNS, { count: 'exact' }).in('show_id', ids)
    .order('show_id').order('slot').range(from, to), (row) => `${row.show_id}:${row.slot}`))
  return chunks.flat()
}

export function lineupsByShow(rows: readonly StatisticsLineupRow[]): Map<string, StatisticsLineupRow[]> {
  const result = new Map<string, StatisticsLineupRow[]>()
  for (const row of rows) {
    const entries = result.get(row.show_id) ?? []
    entries.push(row)
    result.set(row.show_id, entries)
  }
  return result
}

/**
 * Artist selections as a signed-in member may know them (public.attendance_overrides, MIG-035): past shows, members who
 * are Going, and only where a member did not see every artist. Everyone else is the default. Includes the caller's own.
 */
export async function readOverrides(db: SupabaseClient, showIds: readonly string[]): Promise<Overrides> {
  const result = new Map<string, Map<string, ReadonlySet<string>>>()
  const chunks = await callChunks([...new Set(showIds)], (ids) => readAll<{ show_id: string; user_id: string; entry_ids: string[] }>((from, to) => db
    .rpc('attendance_overrides', { p_show_ids: ids }, { count: 'exact' })
    .order('show_id').order('user_id').range(from, to), (row) => `${row.show_id}:${row.user_id}`))
  for (const rows of chunks) {
    for (const row of rows) {
      const members = result.get(row.show_id) ?? new Map<string, ReadonlySet<string>>()
      members.set(row.user_id, new Set(row.entry_ids))
      result.set(row.show_id, members)
    }
  }
  return result
}

// Reads shared within one request. The client a page or route creates lives for that request only, so the memo is keyed on
// it and is dropped with it; nothing is kept between requests, between members or between clients. Callers must not mutate
// the shared rows. A failed read is not kept, so a retry in the same request reads again.
const sharedReads = new WeakMap<object, Map<string, Promise<unknown>>>()
function shared<T>(db: SupabaseClient, key: string, read: () => Promise<T>): Promise<T> {
  let reads = sharedReads.get(db)
  if (!reads) sharedReads.set(db, (reads = new Map()))
  const held = reads.get(key) as Promise<T> | undefined
  if (held) return held
  const started = read()
  reads.set(key, started)
  started.catch(() => { if (reads!.get(key) === started) reads!.delete(key) })
  return started
}
/** The columns of a lineup entry, for a read that joins the lineup to its show. */
export const LINEUP_COLUMNS = 'id, show_id, slot, billed_name, billing, artist_id, added_revision, set_tag, b2b_group'

/** A member's own Artists Seen selection, for a read that joins it to its show. The read must filter `picks.user_id` by the member. */
export const OWN_PICKS = 'picks:show_attendance_selections(entries:show_attendance_entries(entry_id))'
export type JoinedPicks = Array<{ entries: Array<{ entry_id: string }> | null }> | null
/** The selection joined to a show, as readSelections answers it: undefined without one, and an empty set for a member who saw nobody. */
export const joinedSelection = (picks: JoinedPicks | undefined): ReadonlySet<string> | undefined =>
  picks?.length ? new Set(picks.flatMap((selection) => (selection.entries ?? []).map((entry) => entry.entry_id))) : undefined
/** Every selection joined to these shows. */
export const joinedSelections = (shows: ReadonlyArray<{ id: string; picks?: JoinedPicks }>): Selections =>
  new Map(shows.flatMap((show) => { const selected = joinedSelection(show.picks); return selected ? [[show.id, selected] as const] : [] }))

export const bySlot = (a: { slot: number }, b: { slot: number }) => a.slot - b.slot

const GOING_SHOW_COLUMNS = `id, slug, title, date_time, lifecycle_status, venue, city, venue_id, poster_url, series_id, series:show_series(type), lineup:show_lineup(${LINEUP_COLUMNS}), place:venues(id, name, city, image_url, region, country, time_zone, stamp_design), ${OWN_PICKS}`

export interface GoingShow {
  id: string; slug: string | null; title: string; date_time: string; lifecycle_status: LifecycleStatus | null; venue: string | null; city: string | null
  venue_id: string | null; poster_url: string | null; series_id: string | null
  series: { type: string | null } | null
  lineup: StatisticsLineupRow[]
  /** The show's venue record, when it has one. */
  place: { id: string; name: string; city: string; image_url: string | null; region: string | null; country: string | null; time_zone: string | null; stamp_design: number } | null
  /** The member's own artist selection there, when they made one. */
  picks: JoinedPicks
}

/**
 * Every show the member answered Going to that took or takes place, past and ahead, in time order, each with its lineup, venue, group and the
 * member's artist selection: the one read that
 * Home's figures, the goals, the Passport and the Profile count from. The database finds the shows and joins them, so a long history
 * asks no more than a short one, and it is read once per request however many of those want it. On the member's own session.
 */
export function readGoingShows(db: SupabaseClient, userId: string): Promise<GoingShow[]> {
  return shared(db, `going:${userId}`, async () => {
    const shows = await readAll<GoingShow>((from, to) => db.from('shows')
      .select(`${GOING_SHOW_COLUMNS}, mine:rsvps!inner(status)`, { count: 'exact' })
      .eq('mine.user_id', userId).eq('mine.status', 'going').eq('picks.user_id', userId).is('lifecycle_status', null)
      .order('date_time').order('id').range(from, to).overrideTypes<GoingShow[], { merge: false }>(), (row) => row.id)
    return shows.map((show) => ({ ...show, lineup: [...(show.lineup ?? [])].sort(bySlot) }))
  })
}

/** One show in the same shape, whatever the member answers today and whatever became of it; null when they cannot see it. */
export async function readShowOfMember(db: SupabaseClient, userId: string, showId: string): Promise<GoingShow | null> {
  const { data, error } = await db.from('shows').select(GOING_SHOW_COLUMNS).eq('id', showId).eq('picks.user_id', userId).maybeSingle()
  if (error) throw error
  const show = data as unknown as GoingShow | null
  return show && { ...show, lineup: [...(show.lineup ?? [])].sort(bySlot) }
}

/**
 * The same for server code that works for a member without their session (the preview of a venue's correction and the dry run, FT-0404). The
 * service client sees shows in the recycling bin too, so they are left out here, and of a venue it asks for the place only: before MIG-127 it
 * may not read a venue's name and pictures, and the dry run has to work there. Postponed and cancelled shows are here too, with their status,
 * because a preview may ask what it means that one takes place after all: the caller leaves them out after its reading.
 */
export async function readGoingShowsOf(service: SupabaseClient, userId: string): Promise<GoingShow[]> {
  const shows = await readAll<GoingShow>((from, to) => service.from('shows')
    .select(`id, slug, title, date_time, lifecycle_status, venue, city, venue_id, poster_url, series_id, series:show_series(type), mine:rsvps!inner(status), lineup:show_lineup(${LINEUP_COLUMNS}), place:venues(id, city, region, country, time_zone), ${OWN_PICKS}`, { count: 'exact' })
    .eq('mine.user_id', userId).eq('mine.status', 'going').eq('picks.user_id', userId).is('recycled_at', null)
    .order('date_time').order('id').range(from, to).overrideTypes<GoingShow[], { merge: false }>(), (row) => row.id)
  return shows.map((show) => ({ ...show, lineup: [...(show.lineup ?? [])].sort(bySlot), place: show.place && { ...show.place, name: show.venue ?? '', image_url: null, stamp_design: 0 } }))
}

/** The member's own stored selections, read once per request on their session (row-level security shows them no one else's). */
export const ownSelections = (db: SupabaseClient, userId: string) => shared(db, `selections:${userId}`, () => readSelections(db, userId))

/**
 * What the member's own selections change on their past Going shows, exactly as public.attendance_overrides answers it (MIG-035): only
 * entries still on the lineup count, and a selection that covers every one of them is the default and is left out. Shows read with
 * OWN_PICKS bring their selections; for any others they are read.
 */
export async function readOwnOverrides(db: SupabaseClient, userId: string, shows: Promise<ReadonlyArray<{ id: string; date_time: string; lifecycle_status?: LifecycleStatus | null; lineup: readonly StatisticsLineupRow[]; picks?: JoinedPicks }>>, now: Date): Promise<Map<string, ReadonlySet<string>>> {
  const own = await shows
  const selections = own.every((show) => show.picks !== undefined) ? joinedSelections(own) : await ownSelections(db, userId)
  const result = new Map<string, ReadonlySet<string>>()
  for (const show of own) {
    const selected = selections.get(show.id)
    if (!selected || !tookPlace(show, now)) continue
    const billed = show.lineup.filter((entry) => artistKey(entry) !== null)
    const picked = billed.filter((entry) => selected.has(entry.id))
    if (picked.length < billed.length) result.set(show.id, new Set(picked.map((entry) => entry.id)))
  }
  return result
}

/**
 * One member's stored selections: on their own session, or for server code that works for a member without it (the badge evaluator).
 * The caller passes a client that may read the selection tables for that member and the member's authenticated id.
 */
export async function readSelections(db: SupabaseClient, userId: string): Promise<Selections> {
  const [customized, entries] = await Promise.all([
    readAll<{ show_id: string }>((from, to) => db.from('show_attendance_selections')
      .select('show_id', { count: 'exact' }).eq('user_id', userId).order('show_id').range(from, to), (row) => row.show_id),
    readAll<{ show_id: string; entry_id: string }>((from, to) => db.from('show_attendance_entries')
      .select('show_id, entry_id', { count: 'exact' }).eq('user_id', userId)
      .order('show_id').order('entry_id').range(from, to), (row) => `${row.show_id}:${row.entry_id}`),
  ])
  const result = new Map<string, Set<string>>(customized.map((row) => [row.show_id, new Set<string>()]))
  for (const row of entries) result.get(row.show_id)?.add(row.entry_id)
  return result
}

/**
 * Confirmed duplicate RSVP ids (B-81). An account RSVP takes precedence over claimed legacy rows for the same show.
 * Only row ids are returned; the identity claim and the stored RSVP history stay private.
 */
export async function readClaimedDuplicates(db: SupabaseClient, showIds: readonly string[]): Promise<ReadonlySet<string>> {
  const result = new Set<string>()
  const chunks = await callChunks([...new Set(showIds)], (ids) => readAll<{ rsvp_id: string }>((from, to) => db
    .rpc('claimed_duplicate_rsvps', { p_show_ids: ids }, { count: 'exact' })
    .order('rsvp_id').range(from, to), (row) => row.rsvp_id))
  for (const rows of chunks) for (const row of rows) result.add(row.rsvp_id)
  return result
}

export interface StatisticsRsvp {
  id: string
  show_id: string
  user_id: string | null
  name: string | null
  status: 'going' | 'maybe' | 'not_going'
}

/** Complete, consistently projected RSVPs for both attendance lists and community statistics. */
export async function readShowRsvps(db: SupabaseClient, showIds: readonly string[]): Promise<StatisticsRsvp[]> {
  const unique = [...new Set(showIds)]
  const readRows = async () => (await readChunks(unique, (ids) => readAll<StatisticsRsvp>((from, to) => db.from('rsvps')
    .select('id, show_id, user_id, name, status', { count: 'exact' }).in('show_id', ids)
    .order('id').range(from, to), (row) => row.id))).flat()
  // The duplicate check needs only show ids, so it runs alongside the RSVP read instead of after it (P9-27). It is asked about
  // every requested show: claimed_duplicate_rsvps answers each show on its own, so the shows without name-only RSVPs add nothing,
  // and an id that is not among the rows read changes nothing below.
  const [rows, duplicates] = await Promise.all([readRows(), readClaimedDuplicates(db, unique)])
  return rows.filter((row) => !duplicates.has(row.id))
}

export function rsvpsByShow(rows: readonly StatisticsRsvp[]): Map<string, StatisticsRsvp[]> {
  const byShow = new Map<string, StatisticsRsvp[]>()
  for (const rsvp of rows) {
    const list = byShow.get(rsvp.show_id) ?? []
    list.push(rsvp)
    byShow.set(rsvp.show_id, list)
  }
  return byShow
}

/** Only the session owner's past Going shows with an artist added since they last saved or confirmed their selection. */
export async function readAttendanceReviewShows(db: SupabaseClient, showIds: readonly string[]): Promise<ReadonlySet<string>> {
  const result = new Set<string>()
  const chunks = await readChunks([...new Set(showIds)], (ids) => readAll<{ show_id: string }>((from, to) => db
    .rpc('attendance_review_shows', { p_show_ids: ids }, { count: 'exact' })
    .order('show_id').range(from, to), (row) => row.show_id))
  for (const rows of chunks) for (const { show_id } of rows) result.add(show_id)
  return result
}

export interface StatisticsMember { id: string; display_name: string; username: string | null; avatar_url: string | null }

const MEMBER_COLUMNS = 'id, display_name, username, avatar_url'
interface Directory { byId: ReadonlyMap<string, StatisticsMember>; total: number; complete: boolean }

/** One page of the community, in a fixed order. */
const directoryPage = (db: SupabaseClient, from: number) => db.from('profiles').select(MEMBER_COLUMNS, { count: 'exact' }).order('id').range(from, from + PAGE - 1)

/**
 * The community's names and photos, read once per request: the first PAGE of them, or null when they cannot be read.
 * `complete` says that this is the whole community; if not, readAttendanceMembers looks up whoever is not among them. It asks nothing about the shows, so a reader that will need names starts it beside
 * its first read and waits for no extra round trip. The same columns, session and row-level security as the read by id.
 */
export function memberDirectory(db: SupabaseClient): Promise<Directory | null> {
  return shared(db, 'members', async () => {
    const { data, error, count } = await directoryPage(db, 0)
    if (error || !data || count === null) return null
    return { byId: new Map((data as StatisticsMember[]).map((row) => [row.id, row])), total: count, complete: data.length === count }
  }).catch(() => null)
}

/**
 * The pages after the first, all of them side by side and once per request. When somebody joined or left in between, a page may have moved:
 * then it is not `complete`, and whoever is missing is looked up.
 */
const restOfDirectory = (db: SupabaseClient, first: Directory): Promise<Directory> => shared(db, 'members:rest', async () => {
  const step = first.byId.size
  const pages = await together(Array.from({ length: Math.ceil(first.total / step) - 1 }, (_, index) => (index + 1) * step), async (from) => {
    const { data, error, count } = await directoryPage(db, from)
    if (error || !data) throw new Error('Could not load complete statistics', { cause: error })
    // A page may hold more than the server served first; only its own part counts, so that no page overlaps the next.
    return { rows: (data as StatisticsMember[]).slice(0, step), total: count }
  })
  const byId = new Map([...first.byId, ...pages.flatMap(({ rows }) => rows.map((row) => [row.id, row] as const))])
  return { byId, total: first.total, complete: byId.size === first.total && pages.every(({ total }) => total === first.total) }
})

/** From this share of the members who are left, reading all of them is less work than looking them up in groups of CHUNK. */
const MOST_OF_THE_REST = 0.25

/** Only the existing community identity fields; missing profiles keep the existing anonymous member fallback. */
export async function readAttendanceMembers(db: SupabaseClient, rsvps: ReadonlyArray<{ user_id: string | null }>): Promise<Map<string, StatisticsMember>> {
  const members = new Map<string, StatisticsMember>()
  const wanted = [...new Set(rsvps.flatMap((row) => row.user_id ? [row.user_id] : []))]
  if (wanted.length === 0) return members
  /** Takes who is there and answers who is still missing. Only the whole community says that an id it does not hold has no profile. */
  const take = (ids: readonly string[], directory: Directory | null) => {
    if (!directory) return ids
    const missing = ids.filter((id) => { const member = directory.byId.get(id); if (member) members.set(id, member); return !member })
    return directory.complete ? [] : missing
  }
  const directory = await memberDirectory(db)
  let missing = take(wanted, directory)
  if (directory?.byId.size && missing.length > CHUNK && missing.length >= (directory.total - directory.byId.size) * MOST_OF_THE_REST) {
    missing = take(missing, await restOfDirectory(db, directory))
  }
  const chunks = await readChunks(missing, (ids) => readAll<StatisticsMember>((from, to) => db.from('profiles')
    .select(MEMBER_COLUMNS, { count: 'exact' }).in('id', ids)
    .order('id').range(from, to), (row) => row.id))
  for (const rows of chunks) for (const row of rows) members.set(row.id, row)
  return members
}

/** The membership-checked projection exposes held display rows only. Its SQL supplies a stable order. */
export function readProjectedBadges(db: SupabaseClient, memberId: string): Promise<AwardRow[]> {
  return readAll<AwardRow>((from, to) => db.rpc('member_badges', { p_member: memberId }, { count: 'exact' })
    .range(from, to), (row) => `${row.badge_key}|${row.scope_year ?? ''}`)
}
