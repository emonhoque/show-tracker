import { z } from 'zod'

/*
 * Festival information and branding (FT-0174, D-06, MIG-091): reference text an administrator keeps for one festival group.
 * It is information, never a chat: plain text, https links, no markup. Members read it inside Festival Mode; only
 * administrators write it (the database enforces that, the routes only shape the request). Maps are links (no map service
 * is called), and branding is one accent colour that the page fits to the member's own theme (lib/companion/accent.ts), so
 * it can never make text unreadable. The festival group's own artwork is the banner.
 */

export const FESTIVAL_INFO_KINDS = [
  { id: 'announcement', label: 'Announcements', one: 'Announcement', hint: 'A change or reminder everyone should see. Newest first.' },
  { id: 'map', label: 'Maps', one: 'Map', hint: 'A link to the official map, with a line on what it shows.' },
  { id: 'transport', label: 'Getting around', one: 'Transport', hint: 'Shuttles, ferries, parking, the last ride home.' },
  { id: 'facility', label: 'Facilities', one: 'Facility', hint: 'Water, first aid, charging, lockers, accessibility.' },
  { id: 'policy', label: 'Policies', one: 'Policy', hint: 'Bags, ID, re-entry, what to leave at home.' },
] as const

export type FestivalInfoKind = (typeof FESTIVAL_INFO_KINDS)[number]['id']

export interface FestivalInfoItem {
  id: string
  kind: FestivalInfoKind
  title: string
  body: string | null
  url: string | null
  sort_order: number
  created_at?: string
}

export interface FestivalBranding { accent: string | null }

export const INFO_TITLE_MAX = 120
export const INFO_BODY_MAX = 2000
export const INFO_URL_MAX = 500
export const INFO_ITEMS_MAX = 60

export const isFestivalInfoKind = (value: unknown): value is FestivalInfoKind => FESTIVAL_INFO_KINDS.some((kind) => kind.id === value)

/** An https link with no whitespace; anything else (javascript:, http:, data:) is refused. */
export const isInfoUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > INFO_URL_MAX || /\s/.test(value)) return false
  try { return new URL(value).protocol === 'https:' } catch { return false }
}

const text = (max: number) => z.string().trim().min(1).max(max)
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((value) => (value ? value : null))
const optionalUrl = z.string().trim().nullish().transform((value) => (value ? value : null)).refine((value) => value === null || isInfoUrl(value), 'Use a link that starts with https://.')

export const infoInput = z.strictObject({
  kind: z.enum(FESTIVAL_INFO_KINDS.map((kind) => kind.id) as [FestivalInfoKind, ...FestivalInfoKind[]]),
  title: text(INFO_TITLE_MAX),
  body: optionalText(INFO_BODY_MAX),
  url: optionalUrl,
  sort_order: z.number().int().min(0).max(9999).optional(),
})
export const infoPatch = infoInput.partial()

export const brandingInput = z.strictObject({
  accent: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #2f9e6f.').nullable(),
})

/** Items of a kind in display order: announcements newest first, the rest by the administrator's order. */
export function itemsOfKind(items: readonly FestivalInfoItem[], kind: FestivalInfoKind): FestivalInfoItem[] {
  const own = items.filter((item) => item.kind === kind)
  if (kind === 'announcement') return own.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.sort_order - b.sort_order)
  return own.sort((a, b) => a.sort_order - b.sort_order || (a.created_at ?? '').localeCompare(b.created_at ?? ''))
}

/** How old a saved copy is before the festival page says it may be out of date, while the festival is on. */
export const FESTIVAL_STALE_AFTER_MS = 6 * 3_600_000

/** What the page says about a saved copy: null online or when fresh enough. */
export function festivalStaleness(savedAt: string | null | undefined, festivalOn: boolean, now: Date): 'saved' | 'stale' | null {
  if (!savedAt) return null
  const age = now.getTime() - Date.parse(savedAt)
  if (!Number.isFinite(age)) return 'stale'
  return festivalOn && age > FESTIVAL_STALE_AFTER_MS ? 'stale' : 'saved'
}
