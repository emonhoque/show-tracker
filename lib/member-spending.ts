import type { SupabaseClient } from '@supabase/supabase-js'
import { showYear, showYearBounds } from '@/lib/show-calendar'
import { idChunks, readAll, logStatisticsError } from '@/lib/statistics-read'
import type { ShowCost } from '@/lib/costs'

/**
 * Reads behind My Shows and the spending summary (B-43, B-44). Everything is the signed-in member's own,
 * through their session client: RSVPs and expenses are filtered by their id and also by RLS.
 *
 * A show is in a member's year when its start falls in that Eastern calendar year and the member either
 * has a Going RSVP for it or has recorded an expense on it (regardless of RSVP). A Maybe, a Not Going or
 * no RSVP without an expense is not listed. Expenses are never gated by RSVP, so removing a RSVP or
 * attendance leaves a show with expenses here, and removing its last expense (with no Going RSVP) removes
 * it. `statusByShow` still carries every RSVP status so a listed show with expenses is labelled correctly.
 * Annual attribution is by the show's date (no transaction dates). All time (MAINT-14) is every such show whatever
 * its date, later years included.
 */

export interface MemberShowRow {
  id: string
  title: string
  date_time: string
  time_local: string
  venue: string
  city: string
  poster_url: string | null
  show_artists: Array<{ artist: string; position: string; image_url?: string }> | null
}

export type MemberYear =
  | { ok: true; shows: MemberShowRow[]; statusByShow: Map<string, string>; costs: ShowCost[] }
  | { ok: false; message: string }

/**
 * Eastern calendar year for the request: the `year` parameter, or the current Eastern year. The bounds only reject
 * malformed input; no recorded year is excluded (MAINT-14).
 */
export function requestedYear(param: string | null, now: Date): number | null {
  const year = param ? Number(param) : showYear(now)
  return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null
}

export async function fetchMemberYear(db: SupabaseClient, userId: string, year: number | 'all'): Promise<MemberYear> {
  try {
    const [rsvps, costs] = await Promise.all([
      readAll<{ show_id: string; status: string }>((from, to) => db.from('rsvps').select('show_id, status', { count: 'exact' }).eq('user_id', userId).order('show_id').range(from, to), (row) => row.show_id),
      readAll<ShowCost>((from, to) => db.from('show_costs').select('*', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
    ])
    const statusByShow = new Map<string, string>(rsvps.map((r) => [r.show_id, r.status]))
    const allCosts = costs
    const goingIds = [...statusByShow].filter(([, status]) => status === 'going').map(([showId]) => showId)
    const showIds = [...new Set([...goingIds, ...allCosts.map((c) => c.show_id)])]
    if (showIds.length === 0) return { ok: true, shows: [], statusByShow, costs: [] }

    const bounds = year === 'all' ? null : showYearBounds(year)
    const rows: MemberShowRow[] = []
    for (const ids of idChunks(showIds)) {
      rows.push(...await readAll<MemberShowRow>((from, to) => {
        const query = db.from('shows').select('id, title, date_time, time_local, venue, city, poster_url, show_artists', { count: 'exact' }).in('id', ids)
        const within = bounds ? query.gte('date_time', bounds.start.toISOString()).lt('date_time', bounds.end.toISOString()) : query
        return within.order('date_time').order('id').range(from, to)
      }, (row) => row.id))
    }
    rows.sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
    const inYear = new Set(rows.map((s) => s.id))
    return { ok: true, shows: rows, statusByShow, costs: allCosts.filter((c) => inYear.has(c.show_id)) }
  } catch (error) {
    logStatisticsError('spending history', error)
    return { ok: false, message: 'Could not load complete spending history' }
  }
}
