import { z } from 'zod'

// FT-0304 / FT-0310: the show recycling bin. Pure and client-safe (no server imports). Every normal show deletion moves the
// show to the bin (public.recycle_shows); only an administrator's explicit, typed confirmation deletes one for good
// (public.purge_recycled_shows). The database functions repeat every limit below, so these schemas are the friendly layer.

export const RECYCLE_MAX_SHOWS = 100
export const RECYCLE_NOTE_MAX = 500
/** The word an administrator types to delete shows permanently. */
export const PURGE_CONFIRMATION = 'DELETE'

const ids = z.array(z.string().uuid()).min(1, 'Choose at least one show.').max(RECYCLE_MAX_SHOWS, `Choose ${RECYCLE_MAX_SHOWS} shows or fewer at a time.`)
  .refine((list) => new Set(list).size === list.length, 'Each show can be chosen once.')

export const recyclingAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('preview'), ids }),
  z.strictObject({ action: z.literal('recycle'), ids, note: z.string().trim().max(RECYCLE_NOTE_MAX, `A reason is ${RECYCLE_NOTE_MAX} characters or fewer.`).optional() }),
  z.strictObject({ action: z.literal('restore'), ids }),
  z.strictObject({ action: z.literal('purge'), ids, confirm: z.literal(PURGE_CONFIRMATION) }),
])
export type RecyclingAction = z.infer<typeof recyclingAction>

export const recyclingListQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

/** What a show holds that stays with it in the bin (counts only; nothing private is shown). */
export interface ShowDependencyCounts {
  rsvps: number
  going: number
  expenses: number
  ticket_records: number
  attendance_selections: number
  guests: number
  companion_records: number
  presales: number
  merchandise_links: number
}

export interface RecyclePreviewShow extends ShowDependencyCounts {
  id: string
  slug: string | null
  title: string
  date_time: string
  venue: string
  city: string
  upcoming: boolean
}
export interface RecyclePreview { shows: RecyclePreviewShow[]; unavailable: string[] }

export interface RecycledShow extends ShowDependencyCounts {
  id: string
  slug: string | null
  title: string
  date_time: string
  venue: string
  city: string
  upcoming: boolean
  recycled_at: string
  recycle_note: string | null
  recycled_by: { name: string | null; username: string | null } | null
  lineup: string[]
  possible_duplicate: boolean
}
export interface RecycledPage { total: number; offset: number; limit: number; shows: RecycledShow[] }

const noun = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** The plain-language list of what stays with a show (or a set of shows) in the bin; empty when it holds nothing. */
export function dependencySummary(counts: ShowDependencyCounts): string[] {
  const out: string[] = []
  if (counts.rsvps > 0) out.push(`${noun(counts.rsvps, 'RSVP')}${counts.going > 0 ? ` (${counts.going} going)` : ''}`)
  if (counts.guests > 0) out.push(noun(counts.guests, 'guest'))
  if (counts.expenses > 0) out.push(noun(counts.expenses, 'expense record'))
  if (counts.ticket_records > 0) out.push(noun(counts.ticket_records, 'ticket record'))
  if (counts.attendance_selections > 0) out.push(noun(counts.attendance_selections, 'attendance record'))
  if (counts.companion_records > 0) out.push(noun(counts.companion_records, 'companion record'))
  if (counts.presales > 0) out.push(`${noun(counts.presales, 'presale')} (cancelled when the show is recycled)`)
  if (counts.merchandise_links > 0) out.push(`${noun(counts.merchandise_links, 'merchandise link')}`)
  return out
}

export function sumDependencies(shows: ShowDependencyCounts[]): ShowDependencyCounts {
  const total: ShowDependencyCounts = { rsvps: 0, going: 0, expenses: 0, ticket_records: 0, attendance_selections: 0, guests: 0, companion_records: 0, presales: 0, merchandise_links: 0 }
  for (const show of shows) for (const key of Object.keys(total) as (keyof ShowDependencyCounts)[]) total[key] += show[key] ?? 0
  return total
}

/** Admin-facing messages for the stale and failure cases, shared by the routes and the interface. */
export const RECYCLING_MESSAGES = {
  stale: 'One of the shows changed since you reviewed it. Nothing was changed. Review the list and try again.',
  forbidden: 'You don’t have permission to manage the recycling bin.',
  purge: 'Only a full administrator can delete shows permanently.',
  failed: 'The shows could not be updated. Nothing was changed.',
} as const
