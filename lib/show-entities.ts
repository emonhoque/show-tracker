import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { entityWriteError, type LineupEntry } from '@/lib/entities'
import { lineupSchema } from '@/lib/entity-schemas'
import { madeBefore, once, type CreateRequest } from '@/lib/create-once.server'

// Show writes and the Phase 6 identities (DEC-137, DEC-141). Add, Edit and Duplicate Show save the show row and its
// lineup through public.save_show, one transaction on the member's session (the lineup part is set_show_lineup, which
// writes show_lineup and show_artists together), and link a venue identity by id. Nothing here runs with elevated
// privileges.

export type ParsedLineup = { ok: true; lineup: LineupEntry[] | null } | { ok: false; error: string }

/**
 * The lineup from a show request. Accepts the editor's entries ({ name, position, artist_id, ... }) and the stored
 * show_artists shape ({ artist, position, ... }), so existing callers keep working. `null` means the request did not
 * include a lineup.
 */
export function parseShowLineup(body: Record<string, unknown>): ParsedLineup {
  if (!Object.hasOwn(body, 'show_artists') || body.show_artists === undefined) return { ok: true, lineup: null }
  const raw = body.show_artists ?? []
  if (!Array.isArray(raw)) return { ok: false, error: 'The lineup must be a list.' }
  const entries = raw.map((entry) => {
    if (!entry || typeof entry !== 'object') return entry
    const value = entry as Record<string, unknown>
    return {
      name: typeof value.name === 'string' ? value.name : value.artist,
      position: value.position,
      artist_id: value.artist_id || null,
      ...(typeof value.spotify_id === 'string' ? { spotify_id: value.spotify_id } : {}),
      ...(typeof value.spotify_url === 'string' ? { spotify_url: value.spotify_url } : {}),
      ...(typeof value.image_url === 'string' ? { image_url: value.image_url } : {}),
      ...(value.entry_id ? { entry_id: value.entry_id } : {}),
      ...(typeof value.same_act === 'boolean' ? { same_act: value.same_act } : {}),
      ...(Object.hasOwn(value, 'set_tag') ? { set_tag: typeof value.set_tag === 'string' ? value.set_tag : null } : {}),
      ...(Object.hasOwn(value, 'b2b_group') ? { b2b_group: typeof value.b2b_group === 'number' ? value.b2b_group : null } : {}),
    }
  })
  const parsed = lineupSchema.safeParse(entries)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid lineup.' }
  return { ok: true, lineup: parsed.data }
}

const venueIdSchema = z.union([z.string().uuid(), z.literal(''), z.null()]).transform((value) => value || null)

export type ResolvedVenue =
  | { ok: true; present: false }
  | { ok: true; present: true; venueId: string | null; name?: string; city?: string }
  | { ok: false; status: number; error: string }

/**
 * The venue identity a show request links. When the request names a venue, its current name and city are copied into
 * the show's own venue and city text, which every existing reader (cards, calendar export, Discord) still uses; a show
 * without a venue identity keeps its text as entered (unresolved, never matched by name).
 */
export async function resolveShowVenue(supabase: SupabaseClient, body: Record<string, unknown>): Promise<ResolvedVenue> {
  if (!Object.hasOwn(body, 'venue_id')) return { ok: true, present: false }
  const parsed = venueIdSchema.safeParse(body.venue_id)
  if (!parsed.success) return { ok: false, status: 400, error: 'Invalid venue' }
  if (!parsed.data) return { ok: true, present: true, venueId: null }
  const { data, error } = await supabase.from('venues').select('id, name, city').eq('id', parsed.data).maybeSingle()
  if (error) return { ok: false, status: 500, error: 'Could not load the venue' }
  if (!data) return { ok: false, status: 400, error: 'That venue no longer exists' }
  return { ok: true, present: true, venueId: data.id, name: data.name, city: data.city }
}

/** The show fields `public.save_show` accepts. Only the keys present are written. */
export type ShowFields = Partial<Record<'title' | 'date_time' | 'time_local' | 'venue' | 'city' | 'ticket_url' | 'ticket_provider'
  | 'google_photos_url' | 'poster_url' | 'notes' | 'series_id' | 'venue_id', string | null>>

/** What `public.save_show_details` saves with the show: changed set times and one new presale (V2.2.5, DEC-946). */
export interface SaveDetails {
  setTimes: Array<{ slot: number; entry_id: string | null; item_id: string | null; was: { starts_at: string; ends_at: string | null } | null; starts_at: string | null; ends_at: string | null }>
  presale: { type: string; starts_at: string; time_zone: string; provider: string; link: string | null; code: string | null } | null
}

/** The effect on members an administrator saw, saved with a corrected past show: `public.save_show_correction` (V2.3.1, MIG-139). */
export interface SeenEffect { holds: unknown[]; epoch: string }

const lineupRevisionSchema = z.number().int().min(0).max(2147483647).nullish()

/** The lineup revision a show request started from; null when it sends none, undefined when it is not a revision. */
export function parseLineupRevision(body: Record<string, unknown>): number | null | undefined {
  const parsed = lineupRevisionSchema.safeParse(body.lineup_revision)
  return parsed.success ? parsed.data ?? null : undefined
}

/** Messages for a refused show save. The foreign key that failed names the venue, the series or a lineup artist. */
export function showSaveError(error: { code?: string; message?: string }): { status: number; message: string } {
  if (error.code === '23503') {
    const message = error.message ?? ''
    if (/venue/.test(message)) return { status: 400, message: 'That venue no longer exists' }
    if (/artist/i.test(message)) return { status: 400, message: 'An artist in this lineup no longer exists.' }
    return { status: 400, message: 'That group no longer exists' }
  }
  if (error.code === 'P0002') return { status: 404, message: 'Show not found' }
  if (error.message === 'presale_too_soon') return { status: 422, message: 'The presale starts too soon: there must be time to remind the group. Nothing was saved.' }
  if (error.code === '23502') return { status: 400, message: 'A required show detail is missing.' }
  return entityWriteError(error)
}

/**
 * Creates (showId null) or updates a show together with its lineup in ONE database call, `public.save_show` (B-54,
 * DEC-141): the row and the lineup are saved or refused together. `lineup` null leaves the lineup unchanged (a new show
 * starts with none). Changing an existing lineup needs the revision it was read at (MIG-034); otherwise the call is a
 * conflict and nothing is saved. `details` adds set times and a presale to the same transaction. Runs on the member's session; the shows grants and RLS apply as for a direct write.
 */
export async function saveShow(supabase: SupabaseClient, showId: string | null, show: ShowFields, lineup: LineupEntry[] | null, lineupRevision: number | null = null,
  expected?: ShowFields, details: SaveDetails | null = null, seen: SeenEffect | null = null, create: CreateRequest | null = null) {
  // A new show has no stored entries, so ids copied from another show's lineup are dropped.
  const entries = showId === null && lineup ? lineup.map((entry) => ({ ...entry, entry_id: undefined, same_act: undefined })) : lineup
  const args = { p_show_id: showId, p_show: show, p_lineup: entries, p_lineup_revision: lineupRevision }
  let { data, error } = seen
    ? await supabase.rpc('save_show_correction', { ...args, p_expected: expected ?? null, p_set_times: details?.setTimes ?? [], p_holds: seen.holds, p_badge_epoch: seen.epoch })
    : details
    ? await once(supabase.rpc('save_show_details', { ...args, p_expected: expected ?? null, p_set_times: details.setTimes, p_presale: details.presale }), create)
    : expected === undefined
    ? await once(supabase.rpc('save_show', args), create)
    : await supabase.rpc('save_show_checked', { ...args, p_expected: expected })
  // The same edit again: its presale is there already, and the rest is saved as usual.
  if (showId && details?.presale && madeBefore('presales', error, create)) {
    return saveShow(supabase, showId, show, lineup, lineupRevision, expected, { ...details, presale: null }, seen)
  }
  // The same request again: the show, its lineup and its presale were saved the first time, together.
  const made = madeBefore('shows', error, create)
  if (made) ({ data, error } = await supabase.from('shows').select('*').eq('id', made).single())
  if (error || !data) {
    const mapped = error ? showSaveError(error) : { status: 500, message: 'Something went wrong. Try again.' }
    if (mapped.status === 500) console.error('Error saving show:', error)
    const reason = error?.code === 'PT409' ? (error.details === 'show_details_changed' ? 'details' : error.details === 'show_fields_changed' ? 'fields' : error.details === 'show_set_times_changed' ? 'set_times' : error.details === 'import_effect_changed' ? 'effect' : 'lineup') : undefined
    return { ok: false as const, status: mapped.status, error: mapped.message, reason }
  }
  return { ok: true as const, show: data as Record<string, unknown> & { id: string; title: string; date_time: string; venue: string; city: string } }
}

/**
 * The time zone a show's typed date and clock are read in (FT-0321): that of the venue the show will be linked to, or null when the venue
 * is unlinked or has no zone, which means the one show zone, as before. A failed read also answers null, so a show is never refused for it.
 */
export async function readVenueTimeZone(supabase: SupabaseClient, venueId: string | null | undefined): Promise<string | null> {
  if (!venueId) return null
  const { data } = await supabase.from('venues').select('time_zone').eq('id', venueId).maybeSingle()
  return typeof data?.time_zone === 'string' ? data.time_zone : null
}
