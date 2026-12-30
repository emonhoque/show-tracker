import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ARTIST_IDENTITY_COLUMNS, type ArtistIdentity } from '@/lib/entities'
import {
  APPLE_MUSIC_ID, isAppleMusicArtistId, isAppleMusicArtistUrl,
} from '@/lib/apple-music'
import { parseAppleMusicArtistInput } from '@/lib/artist-link-input'
import { claimThrough, lookupAppleArtist } from '@/lib/apple-music.server'

// MAINT-20 (20C): link, change or unlink one artist's Apple Music profile, and apply a bulk selection. The caller is an
// administrator (the route checked); the writes go through the SECURITY DEFINER functions of MIG-050 on that
// administrator's own session, which check the administrator again, compare against the identifier the administrator saw
// (a changed artist is never overwritten) and leave every other column alone. A chosen or pasted identifier is verified
// against Apple's fixed lookup endpoint before it is stored; a pasted link is parsed, never requested.

const expected = { expected_apple_music_id: z.string().regex(APPLE_MUSIC_ID).nullable() }
export const appleLinkSchema = z.union([
  // `url` is a pasted profile link or a bare artist number; the server reads only the number out of it.
  z.strictObject({ url: z.string().max(500), ...expected }),
  z.strictObject({ apple_music_id: z.string().regex(APPLE_MUSIC_ID, 'That is not an Apple Music artist ID.'), ...expected }),
  z.strictObject({ unlink: z.literal(true), ...expected }),
])
export type AppleLinkRequest = z.infer<typeof appleLinkSchema>

export const appleApplySchema = z.strictObject({
  items: z.array(z.strictObject({
    artist_id: z.string().uuid(),
    apple_music_id: z.string().regex(APPLE_MUSIC_ID),
    apple_music_url: z.string().max(300).refine(isAppleMusicArtistUrl, 'Not an Apple Music artist link.'),
  }).refine((item) => item.apple_music_url.endsWith(`/${item.apple_music_id}`), 'The link does not match the Apple Music ID.')).min(1).max(50),
})

export type AppleLinkResult =
  | { ok: true; artist: ArtistIdentity; outcome: 'linked' | 'unlinked' | 'unchanged'; apple_name?: string }
  | { ok: false; status: number; error: string; holder?: { id: string; artist_name: string }; retry_after?: number }

type Fail = Extract<AppleLinkResult, { ok: false }>
const fail = (status: number, error: string, extra: Partial<Fail> = {}): Fail => ({ ok: false, status, error, ...extra })

export interface Deps { lookup?: typeof lookupAppleArtist }

export async function setArtistAppleMusic(supabase: SupabaseClient, artistId: string, request: AppleLinkRequest, deps: Deps = {}): Promise<AppleLinkResult> {
  const lookup = deps.lookup ?? lookupAppleArtist
  const { data: current, error: readError } = await supabase.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', artistId).maybeSingle()
  if (readError) return fail(500, 'Could not read the artist. Try again.')
  if (!current) return fail(404, 'Artist not found.')
  const artist = current as unknown as ArtistIdentity

  // Stale protection: the administrator saw this artist with this Apple Music identifier. Anything else changed it since.
  if (request.expected_apple_music_id !== (artist.apple_music_artist_id ?? null)) {
    return fail(409, 'This artist changed since you opened it. Reload and try again.')
  }

  let id: string | null = null
  let url: string | null = null
  let appleName: string | undefined
  if (!('unlink' in request)) {
    let storefront = 'us'
    if ('url' in request) {
      const parsed = parseAppleMusicArtistInput(request.url)
      if (!parsed.ok) return fail(400, parsed.error)
      id = parsed.id
      storefront = parsed.storefront
    } else {
      id = request.apple_music_id
    }
    if (!isAppleMusicArtistId(id)) return fail(400, 'That is not an Apple Music artist ID.')
    if (id === artist.apple_music_artist_id && 'apple_music_id' in request) return fail(409, 'This artist is already linked to that Apple Music profile.')

    // Cheap pre-check before spending an Apple request; the database repeats it atomically.
    const { data: holder, error: holderError } = await supabase.from('artists').select('id, artist_name').eq('apple_music_artist_id', id).neq('id', artistId).maybeSingle()
    if (holderError) return fail(500, 'Could not check the Apple Music profile. Try again.')
    if (holder) return fail(409, `Another artist already uses that Apple Music profile: ${holder.artist_name}. Nothing was changed.`, { holder })

    const found = await lookup(id, storefront, claimThrough(supabase))
    if (!found.ok) return fail(found.status, found.error, found.retry_after ? { retry_after: found.retry_after } : {})
    if (!found.value) {
      return fail(400, 'Apple Music has no artist with that number. It may be an album or song link, or the artist may not be available in that storefront.')
    }
    url = found.value.profile_url
    appleName = found.value.name
  }

  const { data, error } = await supabase.rpc('set_artist_apple_music', {
    p_artist_id: artistId, p_apple_music_id: id, p_apple_music_url: url, p_expected_id: request.expected_apple_music_id,
  })
  if (error) {
    if (error.code === '42501') return fail(403, 'You don’t have permission to change an Apple Music profile.')
    console.error('Error saving the Apple Music profile:', error.code ?? 'unknown')
    return fail(500, 'Could not save the artist. Try again.')
  }
  const result = data as { status?: string; holder?: { id: string; artist_name: string } } | null
  switch (result?.status) {
    case 'linked': case 'unlinked': case 'unchanged': break
    case 'stale': return fail(409, 'This artist changed since you opened it. Reload and try again.')
    case 'conflict':
      return fail(409, result.holder ? `Another artist already uses that Apple Music profile: ${result.holder.artist_name}. Nothing was changed.` : 'Another artist already uses that Apple Music profile. Nothing was changed.', result.holder ? { holder: result.holder } : {})
    case 'not_found': return fail(404, 'Artist not found.')
    default: return fail(400, 'That Apple Music profile could not be saved. Nothing was changed.')
  }
  const { data: updated, error: updatedError } = await supabase.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', artistId).maybeSingle()
  if (updatedError || !updated) return fail(500, 'The change was saved but the artist could not be read back. Reload the page.')
  return { ok: true, artist: updated as unknown as ArtistIdentity, outcome: result.status as 'linked' | 'unlinked' | 'unchanged', ...(appleName ? { apple_name: appleName } : {}) }
}

export type BulkItemStatus = 'linked' | 'unchanged' | 'stale' | 'conflict' | 'invalid' | 'not_found'
export interface BulkItemResult { artist_id: string | null; status: BulkItemStatus; holder?: { id: string; artist_name: string } }

/** Applies approved matches. Every item gets its own result; nothing is reported as linked unless the database linked it. */
export async function applyAppleMusicMatches(
  supabase: SupabaseClient,
  items: z.infer<typeof appleApplySchema>['items'],
): Promise<{ ok: true; results: BulkItemResult[] } | { ok: false; status: number; error: string }> {
  const { data, error } = await supabase.rpc('link_artists_apple_music', { p_items: items })
  if (error) {
    if (error.code === '42501') return { ok: false, status: 403, error: 'You don’t have permission to link artists to Apple Music.' }
    console.error('Error applying Apple Music matches:', error.code ?? 'unknown')
    return { ok: false, status: 500, error: 'Could not apply the matches. Nothing was reported as saved; reload and check.' }
  }
  const results = (data as { results?: BulkItemResult[] } | null)?.results
  if (!Array.isArray(results) || results.length !== items.length) {
    return { ok: false, status: 500, error: 'The database answered unexpectedly. Reload and check which artists were linked.' }
  }
  return { ok: true, results }
}
