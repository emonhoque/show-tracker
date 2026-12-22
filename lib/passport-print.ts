// Which security print a Passport page carries, chosen from the city's key. The lines are drawn by components/passport/print.ts. Pure.

import { stableHash } from '@/lib/passport-stamps'

export const PRINT_FIELDS = ['waves', 'fans', 'columns', 'bells', 'weave', 'ripples'] as const
export type PrintField = (typeof PRINT_FIELDS)[number] | 'plain' | 'none'

/** Two line colours and the heading ink that goes with them (4.5:1 on light paper; the dark paper deepens it in CSS). */
export const PRINT_TINTS = [
  { field: '#4f86a6', medallion: '#b06a72', heading: '#23506b' }, { field: '#6d8f5b', medallion: '#8a6fa8', heading: '#3f5730' },
  { field: '#6f7fa9', medallion: '#b58440', heading: '#4a3f63' }, { field: '#5c927d', medallion: '#b0745a', heading: '#2c5746' },
  { field: '#7d8fb0', medallion: '#b0606c', heading: '#6d2836' }, { field: '#6a83ab', medallion: '#a8705e', heading: '#33466b' },
] as const

export interface PagePrint {
  field: PrintField
  tint: number
  /** Which woven medallion, 0 to 5. */
  medallion: number
  /** The second and later pages of a city carry the field on and a different medallion. */
  part: number
}

const after = (size: number, wanted: number, taken: number | null) => (wanted === taken ? (wanted + 1) % size : wanted)

/** The print of each city, in page order. A city never looks like the one before it. */
export function cityPrints(cityKeys: readonly string[]): PagePrint[] {
  const prints: PagePrint[] = []
  let last: { field: number; tint: number; medallion: number } | null = null
  for (const key of cityKeys) {
    const next: { field: number; tint: number; medallion: number } = {
      field: after(PRINT_FIELDS.length, stableHash(key, 101) % PRINT_FIELDS.length, last?.field ?? null),
      tint: after(PRINT_TINTS.length, stableHash(key, 103) % PRINT_TINTS.length, last?.tint ?? null),
      medallion: after(6, stableHash(key, 107) % 6, last?.medallion ?? null),
    }
    prints.push({ field: PRINT_FIELDS[next.field], tint: next.tint, medallion: next.medallion, part: 0 })
    last = next
  }
  return prints
}
