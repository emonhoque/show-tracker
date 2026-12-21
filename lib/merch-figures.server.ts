// FT-0198: reads the member's own merchandise for one Recap period. merch_items is own-rows-only under RLS with no
// administrator exception (DEC-012); the query is filtered to the member as well. Counting rules: lib/merch-figures.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { summarizeMerch, type MerchFigures } from '@/lib/merch-figures'
import { idChunks, logStatisticsError, readAll } from '@/lib/statistics-read'

interface Stored {
  id: string
  quantity: number
  is_signed: boolean
  is_limited_edition: boolean
  purchase_date: string | null
  show_id: string | null
}

/** Read the member's own merchandise completely and count it; null on a failed read (the spending figures still show). */
export async function readMerchFigures(db: SupabaseClient, userId: string, period: number | 'all'): Promise<MerchFigures | null> {
  try {
    const stored = await readAll<Stored>((from, to) => db.from('merch_items')
      .select('id, quantity, is_signed, is_limited_edition, purchase_date, show_id', { count: 'exact' })
      .eq('user_id', userId).order('id').range(from, to), (row) => row.id)
    // A linked show's date decides the year, so the dates of the linked shows are read in batches (no per-item query).
    const showDates = new Map<string, string>()
    for (const ids of idChunks([...new Set(stored.flatMap((row) => row.show_id ? [row.show_id] : []))])) {
      for (const show of await readAll<{ id: string; date_time: string }>((from, to) => db.from('shows')
        .select('id, date_time', { count: 'exact' }).in('id', ids).order('id').range(from, to), (row) => row.id)) showDates.set(show.id, show.date_time)
    }
    return summarizeMerch(stored.map((row) => ({
      quantity: row.quantity, is_signed: row.is_signed, is_limited_edition: row.is_limited_edition, purchase_date: row.purchase_date,
      show_date_time: row.show_id ? showDates.get(row.show_id) ?? null : null,
    })), period)
  } catch (error) {
    logStatisticsError('merchandise figures', error)
    return null
  }
}
