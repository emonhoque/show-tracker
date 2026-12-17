// Zod schemas for API route input that lib/validation.ts's hand-rolled
// validators don't already cover (P1-APP-09). Existing adequate validation
// elsewhere is left as-is per AGENTS.md — this file is additive, not a
// replacement.
import { z } from 'zod'

export const uuidParam = z.string().uuid()

/** Spotify's base62 resource IDs. Interpolated into Spotify API URLs by
 *  lib/spotify.ts, so a malformed value must be rejected before it gets
 *  anywhere near a fetch() call. */
export const spotifyIdParam = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{10,30}$/, 'Invalid Spotify ID')

/** The body of the guest-count route (FT-0315): the member's own count for one show, 0 to clear. */
export const guestCountBody = z.strictObject({ guests: z.number().int().min(0).max(5) })

export const searchQueryParam = z.string().trim().min(1).max(100)

/** Accepts only IANA zone names `Intl` actually recognizes, since an
 *  unvalidated string is handed straight to date-fns-tz's `toZonedTime`. */
export const ianaTimezoneParam = z.string().max(100).refine((tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}, 'Invalid timezone')

export interface PaginationResult {
  page: number
  limit: number
}

/**
 * Parses and bounds-checks `page`/`limit` query params. `URLSearchParams`
 * returns `null` for an absent key; `z.coerce.number()` would coerce that
 * to 0 rather than falling through to a default, so `null` is normalized
 * to `undefined` first.
 */
export function parsePagination(
  searchParams: URLSearchParams,
  opts: { defaultLimit: number; maxLimit: number },
): { success: true; data: PaginationResult } | { success: false; error: string } {
  const schema = z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(opts.maxLimit).default(opts.defaultLimit),
  })
  const result = schema.safeParse({
    page: searchParams.get('page') ?? undefined,
    limit: searchParams.get('limit') ?? undefined,
  })
  if (!result.success) return { success: false, error: 'Invalid page or limit parameter' }
  return { success: true, data: result.data }
}

export interface ReleaseWindowResult {
  days: number
  weeks: number
}

export function parseReleaseWindow(
  searchParams: URLSearchParams,
): { success: true; data: ReleaseWindowResult } | { success: false; error: string } {
  const schema = z.object({
    days: z.coerce.number().int().min(1).max(365).default(30),
    weeks: z.coerce.number().int().min(0).max(52).default(0),
  })
  const result = schema.safeParse({
    days: searchParams.get('days') ?? undefined,
    weeks: searchParams.get('weeks') ?? undefined,
  })
  if (!result.success) return { success: false, error: 'Invalid days or weeks parameter' }
  return { success: true, data: result.data }
}
