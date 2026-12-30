import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ARTIST_IDENTITY_COLUMNS, type ArtistIdentity } from '@/lib/entities'
import { isSoundCloudProfileUrl, parseSoundCloudProfileUrl } from '@/lib/soundcloud'

// FT-0124 (DEC-572): link, change or unlink one artist's SoundCloud profile by hand. The caller is an administrator (the route
// checked); the write goes through the SECURITY DEFINER function set_artist_soundcloud on that administrator's own session,
// which checks the administrator again, compares against the link the administrator saw (a changed artist is never
// overwritten) and leaves every other column alone. A pasted link is parsed and normalised, never requested: there is no
// SoundCloud lookup, API or search.

const expected = { expected_soundcloud_url: z.string().max(300).refine(isSoundCloudProfileUrl, 'Not a SoundCloud profile link.').nullable() }
export const soundcloudLinkSchema = z.union([
  z.strictObject({ url: z.string().max(500), ...expected }),
  z.strictObject({ unlink: z.literal(true), ...expected }),
])
export type SoundCloudLinkRequest = z.infer<typeof soundcloudLinkSchema>

export type SoundCloudLinkResult =
  | { ok: true; artist: ArtistIdentity; outcome: 'linked' | 'unlinked' | 'unchanged' }
  | { ok: false; status: number; error: string; holder?: { id: string; artist_name: string } }

type Fail = Extract<SoundCloudLinkResult, { ok: false }>
const fail = (status: number, error: string, extra: Partial<Fail> = {}): Fail => ({ ok: false, status, error, ...extra })

const STALE = 'This artist changed since you opened it. Reload and try again.'

export async function setArtistSoundCloud(supabase: SupabaseClient, artistId: string, request: SoundCloudLinkRequest): Promise<SoundCloudLinkResult> {
  let url: string | null = null
  if (!('unlink' in request)) {
    const parsed = parseSoundCloudProfileUrl(request.url)
    if (!parsed.ok) return fail(400, parsed.error)
    url = parsed.url
  }
  const { data, error } = await supabase.rpc('set_artist_soundcloud', {
    p_artist_id: artistId, p_url: url, p_expected_url: request.expected_soundcloud_url,
  })
  if (error) {
    if (error.code === '42501') return fail(403, 'You don’t have permission to change a SoundCloud profile.')
    console.error('Error saving the SoundCloud profile:', error.code ?? 'unknown')
    return fail(500, 'Could not save the artist. Try again.')
  }
  const result = data as { status?: string; holder?: { id: string; artist_name: string } } | null
  switch (result?.status) {
    case 'linked': case 'unlinked': case 'unchanged': break
    case 'stale': return fail(409, STALE)
    case 'conflict':
      return fail(409, result.holder ? `Another artist already uses that SoundCloud profile: ${result.holder.artist_name}. Nothing was changed.` : 'Another artist already uses that SoundCloud profile. Nothing was changed.', result.holder ? { holder: result.holder } : {})
    case 'not_found': return fail(404, 'Artist not found.')
    default: return fail(400, 'That SoundCloud profile could not be saved. Nothing was changed.')
  }
  const { data: updated, error: updatedError } = await supabase.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', artistId).maybeSingle()
  if (updatedError || !updated) return fail(500, 'The change was saved but the artist could not be read back. Reload the page.')
  return { ok: true, artist: updated as unknown as ArtistIdentity, outcome: result.status as 'linked' | 'unlinked' | 'unchanged' }
}
