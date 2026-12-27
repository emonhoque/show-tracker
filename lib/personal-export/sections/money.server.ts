import 'server-only'
import { getCategoryLabel } from '@/lib/costs'
import { getCategoryLabel as merchLabel, PURCHASE_SOURCES } from '@/lib/merch'
import { byDate, readOwn, SHOW, showWords, type JoinedShow, type ReadSection } from '@/lib/personal-export/own.server'

interface Cost { id: string; category: string; amount_minor: number; currency: string; note: string | null; created_at: string | null }
const COST = 'id, category, amount_minor, currency, note, created_at'
const costWords = (row: Cost) => ({ category: getCategoryLabel(row.category), amount: row.amount_minor, currency: row.currency, note: row.note, added_at: row.created_at })
const COST_COLUMNS = [{ key: 'category', label: 'For' }, { key: 'amount', label: 'Amount', kind: 'money' }, { key: 'currency', label: 'Currency' }, { key: 'note', label: 'Note' }, { key: 'added_at', label: 'Added', kind: 'moment' }] as const

interface Merch {
  id: string; artist_name: string; name: string; category: string; variant: string | null; quantity: number; condition: string | null; purchase_date: string | null; purchase_price_minor: number | null
  currency: string; purchase_source: string | null; is_signed: boolean; is_limited_edition: boolean; is_custom: boolean; notes: string | null; show: JoinedShow | null
  pictures: Array<{ image_url: string; display_order: number }> | null
}

export const readMoneySection: ReadSection = async (own) => {
  const [costs, festivals, merch] = await Promise.all([
    readOwn<Cost & { show: JoinedShow | null }>(own, 'show_costs', `${COST}, ${SHOW}`, ['id']),
    readOwn<Cost & { series_id: string; festival: { name: string } | null }>(own, 'festival_costs', `${COST}, series_id, festival:show_series(name)`, ['id']),
    readOwn<Merch>(own, 'merch_items', `id, artist_name, name, category, variant, quantity, condition, purchase_date, purchase_price_minor, currency, purchase_source, is_signed, is_limited_edition, is_custom, notes, ${SHOW}, pictures:merch_item_images(image_url, display_order)`, ['id']),
  ])
  return {
    title: 'Money and merch',
    tables: [
      {
        key: 'show_expenses', title: 'Spending per show', columns: [{ key: 'show_id', label: 'Show id', id: true }, { key: 'date', label: 'Date' }, { key: 'show', label: 'Show' }, ...COST_COLUMNS],
        rows: byDate(costs.filter((row) => row.show).map((row) => ({ ...showWords(row.show), ...costWords(row) }))),
      },
      {
        key: 'festival_expenses', title: 'Spending per festival', columns: [{ key: 'festival_id', label: 'Festival id', id: true }, { key: 'festival', label: 'Festival' }, ...COST_COLUMNS],
        rows: festivals.map((row) => ({ festival_id: row.series_id, festival: row.festival?.name ?? null, ...costWords(row) })),
      },
      {
        key: 'merch', title: 'Merch',
        columns: [{ key: 'show_id', label: 'Show id', id: true }, { key: 'item', label: 'Item' }, { key: 'artist', label: 'Artist' }, { key: 'category', label: 'Kind' }, { key: 'variant', label: 'Size or version' }, { key: 'quantity', label: 'Quantity' },
          { key: 'condition', label: 'Condition' }, { key: 'price', label: 'Price', kind: 'money' }, { key: 'currency', label: 'Currency' }, { key: 'bought_on', label: 'Bought' }, { key: 'bought_at', label: 'Bought at' }, { key: 'show', label: 'Show' },
          { key: 'signed', label: 'Signed' }, { key: 'limited', label: 'Limited' }, { key: 'custom', label: 'Custom' }, { key: 'notes', label: 'Notes' }, { key: 'pictures', label: 'Pictures', kind: 'link' }],
        rows: merch.sort((a, b) => (a.purchase_date ?? '').localeCompare(b.purchase_date ?? '')).map((row) => ({
          show_id: row.show?.id ?? null, item: row.name, artist: row.artist_name, category: merchLabel(row.category), variant: row.variant, quantity: row.quantity,
          condition: row.condition && row.condition[0].toUpperCase() + row.condition.slice(1), price: row.purchase_price_minor, currency: row.currency, bought_on: row.purchase_date,
          bought_at: PURCHASE_SOURCES.find((source) => source.value === row.purchase_source)?.label ?? null, show: row.show?.title ?? null,
          signed: row.is_signed, limited: row.is_limited_edition, custom: row.is_custom, notes: row.notes,
          pictures: [...(row.pictures ?? [])].sort((a, b) => a.display_order - b.display_order).map((picture) => picture.image_url),
        })),
      },
    ],
  }
}
