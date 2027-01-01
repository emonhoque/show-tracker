import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ongoingListCutoff, ongoingListEnd, type ShowLifecycle, type TimedEntry } from '@/lib/show-lifecycle'
import { readAll } from '@/lib/statistics-read'

export interface ShowListTiming {
  recent: ReadonlyMap<string, string>
  ongoing: ReadonlyMap<string, string>
}

/** Read the bounded range that can overlap Upcoming. Times returned by PostgreSQL are instants at every venue. */
export async function readShowListTiming(supabase: SupabaseClient, now: Date, seriesId?: string): Promise<ShowListTiming> {
  type Row = ShowLifecycle & { id: string; schedule: TimedEntry[] }
  const rows = await readAll<Row>((from, to) => {
    const query = supabase.from('shows')
      .select('id, date_time, lifecycle_status, schedule:show_schedule_items(kind, starts_at, ends_at)', { count: 'exact' })
      .gte('date_time', ongoingListCutoff(now))
      .lte('date_time', now.toISOString())
    if (seriesId) query.eq('series_id', seriesId)
    return query.order('date_time', { ascending: false }).order('id', { ascending: true })
      .range(from, to).overrideTypes<Row[], { merge: false }>()
  }, (row) => row.id)
  const recent = new Map<string, string>()
  const ongoing = new Map<string, string>()
  for (const row of rows) {
    recent.set(row.id, row.date_time)
    const end = ongoingListEnd(row, row.schedule ?? [], now)
    if (end) ongoing.set(row.id, end)
  }
  return { recent, ongoing }
}

export function markOngoingShows<T extends { id: string }>(shows: readonly T[], ongoing: ReadonlyMap<string, string>): T[] {
  return shows.map((show) => {
    const ongoingUntil = ongoing.get(show.id)
    return ongoingUntil ? { ...show, ongoingUntil } : show
  })
}
