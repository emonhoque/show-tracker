import type { SupabaseClient } from '@supabase/supabase-js'
import type { ArtistEntry } from '@/lib/artist-attendance'

const PAGE = 500
const CHUNK = 100
export const idChunks = <T,>(ids: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK))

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
 */
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<PageResult<T>>, key: (row: T) => string): Promise<T[]> {
  const rows: T[] = []
  const seen = new Set<string>()
  let total: number | null = null
  do {
    const result = await page(rows.length, rows.length + PAGE - 1)
    if (result.error || !result.data || result.count === null) throw new Error('Could not load complete statistics', { cause: result.error })
    if (total !== null && total !== result.count) throw new Error('Statistics changed while loading; retry')
    total = result.count
    if (result.data.length === 0 && rows.length < total) throw new Error('Incomplete statistics response')
    for (const row of result.data) {
      const id = key(row)
      if (seen.has(id)) throw new Error('Statistics changed while loading; retry')
      seen.add(id)
      rows.push(row)
    }
    if (rows.length > total) throw new Error('Inconsistent statistics response')
  } while (rows.length < total!)
  return rows
}

export interface StatisticsLineupRow extends ArtistEntry { show_id: string; slot: number; billing: string | null }

export async function readLineups(db: SupabaseClient, showIds: readonly string[]): Promise<StatisticsLineupRow[]> {
  const rows: StatisticsLineupRow[] = []
  for (const ids of idChunks([...new Set(showIds)])) {
    rows.push(...await readAll<StatisticsLineupRow>((from, to) => db.from('show_lineup')
      .select('show_id, slot, billed_name, billing, artist_id', { count: 'exact' }).in('show_id', ids)
      .order('show_id').order('slot').range(from, to), (row) => `${row.show_id}:${row.slot}`))
  }
  return rows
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

export interface StatisticsRsvp { id: string; show_id: string; user_id: string | null; name: string | null; status: string | null }

/** Separate paging avoids the independent row cap on embedded RSVP arrays. */
export async function readShowRsvps(db: SupabaseClient, showIds: readonly string[]): Promise<StatisticsRsvp[]> {
  const rows: StatisticsRsvp[] = []
  for (const ids of idChunks([...new Set(showIds)])) {
    rows.push(...await readAll<StatisticsRsvp>((from, to) => db.from('rsvps')
      .select('id, show_id, user_id, name, status', { count: 'exact' }).in('show_id', ids)
      .order('id').range(from, to), (row) => row.id))
  }
  return rows
}

export interface StatisticsMember { id: string; display_name: string; username: string | null; avatar_url: string | null }

/** Only the existing community identity fields; missing profiles keep the existing anonymous member fallback. */
export async function readAttendanceMembers(db: SupabaseClient, rsvps: ReadonlyArray<{ user_id: string | null }>): Promise<Map<string, StatisticsMember>> {
  const members = new Map<string, StatisticsMember>()
  for (const ids of idChunks([...new Set(rsvps.flatMap((row) => row.user_id ? [row.user_id] : []))])) {
    const rows = await readAll<StatisticsMember>((from, to) => db.from('profiles')
      .select('id, display_name, username, avatar_url', { count: 'exact' }).in('id', ids)
      .order('id').range(from, to), (row) => row.id)
    for (const row of rows) members.set(row.id, row)
  }
  return members
}
