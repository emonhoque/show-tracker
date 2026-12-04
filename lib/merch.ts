import type { MerchCategory, MerchCondition, PurchaseSource } from '@/lib/types'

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

// ── Condition definitions ───────────────────────────────
export const MERCH_CONDITIONS: { value: MerchCondition; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'good', label: 'Good' },
  { value: 'worn', label: 'Worn' },
  { value: 'sealed', label: 'Sealed' },
]

export function getConditionLabel(condition: string): string {
  return MERCH_CONDITIONS.find(c => c.value === condition)?.label || condition
}

// ── Purchase source definitions ─────────────────────────
export const PURCHASE_SOURCES: { value: PurchaseSource; label: string }[] = [
  { value: 'concert', label: 'Concert' },
  { value: 'online', label: 'Online' },
  { value: 'resale', label: 'Resale' },
  { value: 'gift', label: 'Gift' },
  { value: 'other', label: 'Other' },
]

export function getSourceLabel(source: string): string {
  return PURCHASE_SOURCES.find(s => s.value === source)?.label || source
}

// ── Price helpers (mirror lib/costs.ts pattern) ─────────
export function formatPriceMinor(amountMinor: number): string {
  const dollars = amountMinor / 100
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  }).format(dollars)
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
