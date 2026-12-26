import type { MerchCategory, MerchItem, PurchaseSource } from '@/lib/types'

// ── Category definitions ────────────────────────────────
export const MERCH_CATEGORIES: { value: MerchCategory; label: string }[] = [
  { value: 'shirt', label: 'Shirt' },
  { value: 'hoodie', label: 'Hoodie' },
  { value: 'vinyl', label: 'Vinyl' },
  { value: 'poster', label: 'Poster' },
  { value: 'hat', label: 'Hat' },
  { value: 'pin', label: 'Pin' },
  { value: 'sticker', label: 'Sticker' },
  { value: 'flag', label: 'Flag' },
  { value: 'jersey', label: 'Jersey' },
  { value: 'jacket', label: 'Jacket' },
  { value: 'accessory', label: 'Accessory' },
  { value: 'other', label: 'Other' },
]

export function getCategoryLabel(category: string): string {
  return MERCH_CATEGORIES.find(c => c.value === category)?.label || category
}

// ── Purchase source definitions ─────────────────────────
export const PURCHASE_SOURCES: { value: PurchaseSource; label: string }[] = [
  { value: 'concert', label: 'Concert' },
  { value: 'online', label: 'Online' },
  { value: 'resale', label: 'Resale' },
  { value: 'gift', label: 'Gift' },
  { value: 'other', label: 'Other' },
]

/** Where an item came from, in the words of a caption; null where the category says more. */
export function merchOrigin(item: Pick<MerchItem, 'show' | 'purchase_source'>): string | null {
  if (item.show) return item.show.title
  switch (item.purchase_source) {
    case 'concert': return 'Bought at a concert'
    case 'online': return 'Bought online'
    case 'resale': return 'Bought resale'
    case 'gift': return 'A gift'
    default: return null
  }
}

const CONDITIONS: Record<MerchItem['condition'], string> = { new: 'New', good: 'Good', worn: 'Worn', sealed: 'Sealed' }
/** Every item is saved as new unless something says otherwise, and no form asks, so only another condition is worth a line. */
export const merchConditionLabel = (item: Pick<MerchItem, 'condition'>): string | null =>
  item.condition === 'new' ? null : CONDITIONS[item.condition] ?? null

// ── Price helpers (mirror lib/costs.ts pattern) ─────────
const PRICE = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

export function formatPriceMinor(amountMinor: number): string {
  return PRICE.format(amountMinor / 100)
}

export function parsePriceToMinor(amountString: string): number | null {
  if (!amountString || typeof amountString !== 'string') return null
  const cleaned = amountString.replace(/[$,]/g, '').replace(/\s/g, '').trim()
  if (!cleaned) return null
  if (!/^\d+(\.\d*)?$/.test(cleaned)) return null
  const num = parseFloat(cleaned)
  if (isNaN(num) || num < 0 || !isFinite(num)) return null
  const cents = Math.round(num * 100)
  if (cents > 1_000_000_000) return null
  return cents
}

// ── Sorting (FT-0114) ───────────────────────────────────

export const MERCH_SORTS = [
  { value: 'newest', label: 'Newest added' },
  { value: 'oldest', label: 'Oldest added' },
  { value: 'artist', label: 'Artist A to Z' },
  { value: 'price-high', label: 'Price, high to low' },
  { value: 'price-low', label: 'Price, low to high' },
] as const
export type MerchSort = (typeof MERCH_SORTS)[number]['value']
export const isPriceSort = (sort: MerchSort) => sort === 'price-high' || sort === 'price-low'

/**
 * A sorted copy of the collection. Newest and oldest follow when an item was added, which is what the collection
 * has always listed by; every sort breaks ties by newest added, then by id, so the order is stable. Price sorts use
 * the price a card shows, and items without a price always come last. The caller offers a price sort only while
 * prices are revealed (DEC-012): an order by price would otherwise show how the hidden amounts compare.
 */
export function sortMerch(items: readonly MerchItem[], sort: MerchSort): MerchItem[] {
  const added = (a: MerchItem, b: MerchItem) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id)
  const price = (item: MerchItem) => (item.purchase_price_minor ?? 0) > 0 ? item.purchase_price_minor as number : null
  return [...items].sort((a, b) => {
    switch (sort) {
      case 'oldest': return Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id)
      case 'artist': return a.artist_name.localeCompare(b.artist_name, 'en', { sensitivity: 'base' }) || added(a, b)
      case 'price-high':
      case 'price-low': {
        const [pa, pb] = [price(a), price(b)]
        if (pa === null || pb === null) return pa === pb ? added(a, b) : pa === null ? 1 : -1
        return (sort === 'price-high' ? pb - pa : pa - pb) || added(a, b)
      }
      default: return added(a, b)
    }
  })
}
