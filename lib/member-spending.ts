import type { SupabaseClient } from '@supabase/supabase-js'
import { showYear, showYearBounds } from '@/lib/show-calendar'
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
 * Annual attribution is by the show's date (no transaction dates).
 */

export interface MemberShowRow {
  id: string
  title: string
  date_time: string
  venue: string
  city: string
  poster_url: string | null
  show_artists: Array<{ artist: string; position: string; image_url?: string }> | null
}

export type MemberYear =
  | { ok: true; shows: MemberShowRow[]; statusByShow: Map<string, string>; costs: ShowCost[] }
  | { ok: false; message: string }

/** Eastern calendar year for the request: the `year` parameter, or the current Eastern year. */
export function requestedYear(param: string | null, now: Date): number | null {
  const year = param ? parseInt(param) : showYear(now)
  return isNaN(year) || year < 2020 || year > 2100 ? null : year
}

export async function fetchMemberYear(db: SupabaseClient, userId: string, year: number): Promise<MemberYear> {
  const [rsvps, costs] = await Promise.all([
    db.from('rsvps').select('show_id, status').eq('user_id', userId),
    db.from('show_costs').select('*').eq('user_id', userId).order('created_at', { ascending: true }),
  ])
  if (rsvps.error) {
    console.error('Error fetching RSVPs:', rsvps.error)
    return { ok: false, message: 'Failed to fetch RSVPs' }
  }
  if (costs.error) {
    console.error('Error fetching costs:', costs.error)
    return { ok: false, message: 'Failed to fetch costs' }
  }

  const statusByShow = new Map<string, string>((rsvps.data ?? []).map((r) => [r.show_id as string, r.status as string]))
  const allCosts = (costs.data ?? []) as ShowCost[]
  const goingIds = [...statusByShow].filter(([, status]) => status === 'going').map(([showId]) => showId)
  const showIds = [...new Set([...goingIds, ...allCosts.map((c) => c.show_id)])]
  if (showIds.length === 0) return { ok: true, shows: [], statusByShow, costs: [] }

  const { start, end } = showYearBounds(year)
  const shows = await db
    .from('shows')
    .select('id, title, date_time, venue, city, poster_url, show_artists')
    .in('id', showIds)
    .gte('date_time', start.toISOString())
    .lt('date_time', end.toISOString())
    .order('date_time', { ascending: true })
  if (shows.error) {
    console.error('Error fetching shows:', shows.error)
    return { ok: false, message: 'Failed to fetch shows' }
  }

  const rows = (shows.data ?? []) as MemberShowRow[]
  const inYear = new Set(rows.map((s) => s.id))
  return { ok: true, shows: rows, statusByShow, costs: allCosts.filter((c) => inYear.has(c.show_id)) }
}
