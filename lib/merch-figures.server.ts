// FT-0198: reads the member's own merchandise for one Recap period. merch_items is own-rows-only under RLS with no
// administrator exception (DEC-012); the query is filtered to the member as well. Counting rules: lib/merch-figures.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { summarizeMerch, type MerchFigures } from '@/lib/merch-figures'
import { logStatisticsError, readAll } from '@/lib/statistics-read'

interface Stored {
  id: string
  quantity: number
  is_signed: boolean
  is_limited_edition: boolean
  purchase_date: string | null
  /** The linked show's date decides the year. */
  show: { date_time: string; place: { time_zone: string | null } | null } | null
}

/** Read the member's own merchandise completely and count it; null on a failed read (the spending figures still show). */
export async function readMerchFigures(db: SupabaseClient, userId: string, period: number | 'all'): Promise<MerchFigures | null> {
  try {
    const stored = await readAll<Stored>((from, to) => db.from('merch_items')
      .select('id, quantity, is_signed, is_limited_edition, purchase_date, show:shows(date_time, place:venues(time_zone))', { count: 'exact' })
      .eq('user_id', userId).order('id').range(from, to).overrideTypes<Stored[], { merge: false }>(), (row) => row.id)
    return summarizeMerch(stored.map((row) => ({
      quantity: row.quantity, is_signed: row.is_signed, is_limited_edition: row.is_limited_edition, purchase_date: row.purchase_date,
      show_date_time: row.show?.date_time ?? null, show_time_zone: row.show?.place?.time_zone ?? null,
    })), period)
  } catch (error) {
    logStatisticsError('merchandise figures', error)
    return null
  }
}
