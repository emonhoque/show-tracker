// FT-0198: the member's own merchandise counts for one Recap period (pure: the year rule, the counts, the note). Owner-only:
// the rows are read by merch-figures.server.ts on the member's own session, and the figures travel only in the member's own
// spending response, never in the story, the artwork, the copied summary or Community.

import { showYear } from '@/lib/show-calendar'

export interface MerchFigures {
  /** Units: each row counts its quantity. */
  items: number
  /** Units on rows marked signed. */
  signed: number
  /** Units on rows marked limited edition. */
  limited: number
}

export interface MerchRow {
  quantity: number
  is_signed: boolean
  is_limited_edition: boolean
  /** `YYYY-MM-DD`, or null. */
  purchase_date: string | null
  /** The linked show's date, or null when the item is not linked to a show. */
  show_date_time: string | null
}

/** The Eastern year an item belongs to: its linked show's date, else its purchase date; null when it has neither. */
export function merchYear(row: Pick<MerchRow, 'purchase_date' | 'show_date_time'>): number | null {
  if (row.show_date_time) {
    const year = showYear(row.show_date_time)
    if (Number.isFinite(year)) return year
  }
  if (row.purchase_date && /^\d{4}-\d{2}-\d{2}$/.test(row.purchase_date)) return Number(row.purchase_date.slice(0, 4))
  return null
}

/** Counts for a year, or for all time (which also holds the items with no year). Null when there is no merchandise. */
export function summarizeMerch(rows: readonly MerchRow[], period: number | 'all'): MerchFigures | null {
  const figures: MerchFigures = { items: 0, signed: 0, limited: 0 }
  for (const row of rows) {
    if (period !== 'all' && merchYear(row) !== period) continue
    figures.items += row.quantity
    if (row.is_signed) figures.signed += row.quantity
    if (row.is_limited_edition) figures.limited += row.quantity
  }
  return figures.items > 0 ? figures : null
}

/** "7 items · 2 signed · 1 limited": zero parts are left out. */
export function merchNote(figures: MerchFigures): string {
  return [`${figures.items} ${figures.items === 1 ? 'item' : 'items'}`,
    figures.signed > 0 ? `${figures.signed} signed` : '', figures.limited > 0 ? `${figures.limited} limited` : ''].filter(Boolean).join(' · ')
}
