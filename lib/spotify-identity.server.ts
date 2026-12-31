import 'server-only'
import { getActiveMember } from '@/lib/active-member.server'
import {
  choiceRequiredBody, choiceRequiredStatus, createSpotifyIdentity, isAdministrator, type IdentityDecision,
} from '@/lib/artist-identity-guard'
import { entityWriteError, isSpotifyImageUrl, spotifyArtistUrl } from '@/lib/entities'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { couldNotCheck, heldState } from '@/lib/supabase/unchecked'
import { HELD_TEXTS } from '@/lib/account-state'

// The artist a goal names when the member picked it from Spotify (FT-0201). It runs only while the goal is being saved, so choosing a
// result or cancelling the form creates nothing. The artist that already holds the Spotify profile is reused; otherwise one identity is
// created through the same guard every other path uses (WP-02), never tracked (`is_active: false`), so no release tracking or follow
// starts as a side effect. The name and picture come from Spotify, never from the browser.

export type SpotifyIdentityResult =
  | { ok: true; id: string; /** Remove the artist again: only when this request created it, for a goal that could not be saved. */ undo: () => Promise<void> }
  | { ok: false; status: number; body: Record<string, unknown> }

const refuse = (status: number, error: string): SpotifyIdentityResult => ({ ok: false, status, body: { error } })
const keep = async () => {}

export async function ensureSpotifyArtist(spotifyId: string, decision: IdentityDecision | undefined): Promise<SpotifyIdentityResult> {
  // The creation below uses the secret-key client, so the person must be an active member, not only signed in (SEC-041).
  const { supabase, user } = await getActiveMember()
  const state = user ? null : heldState(supabase)
  if (state) return refuse(403, HELD_TEXTS[state])
  if (!user) return couldNotCheck(supabase) ? refuse(503, 'Your sign-in could not be checked. Try again in a moment.') : refuse(401, 'Unauthorized')
  const existing = async () => supabase.from('artists').select('id').eq('spotify_id', spotifyId).maybeSingle()

  const { data: held, error: heldError } = await existing()
  if (heldError) { console.error('Error reading the artist of a goal:', heldError.code ?? 'unexpected'); return refuse(500, 'Could not check the artist. Try again.') }
  if (held) return { ok: true, id: held.id as string, undo: keep }

  if (!isSpotifyConfigured) return refuse(503, 'Spotify is not available right now. Choose an artist already in Show Tracker, or try again later.')
  let found
  try { found = await getArtist(spotifyId, AbortSignal.timeout(8000)) } catch (error) {
    const status = (error as { status?: number })?.status
    if (status === 400 || status === 404) return refuse(400, 'Spotify has no artist with that ID.')
    return refuse(503, 'Spotify did not answer. Your goal was not saved. Try again in a moment.')
  }
  const image = found.images?.[0]?.url

  const catalog = createSupabaseAdminClient({ auditActorId: user.id })
  const role = (await isAdministrator(catalog, user.id)) ? 'administrator' : 'member'
  const result = await createSpotifyIdentity<{ id: string }>({
    userClient: supabase, catalog, userId: user.id, role, decision, select: 'id',
    row: { artist_name: found.name, spotify_id: spotifyId, spotify_url: spotifyArtistUrl(spotifyId), image_url: isSpotifyImageUrl(image) ? image : null, is_active: false },
  })
  switch (result.kind) {
    case 'choice_required': return { ok: false, status: choiceRequiredStatus, body: choiceRequiredBody(result.candidates, role) }
    case 'forbidden': return refuse(403, 'Only administrators can link an artist to a Spotify profile.')
    case 'linked': return { ok: true, id: result.artist.id, undo: keep }
    case 'created': return {
      ok: true, id: result.artist.id,
      // `is_active` false: an artist someone started tracking in the meantime stays. One on a lineup is kept by the database (restrict).
      undo: async () => {
        const { error } = await catalog.from('artists').delete().eq('id', result.artist.id).eq('is_active', false)
        if (error) console.error('Could not remove the artist of a goal that was not saved:', error.code ?? 'unexpected')
      },
    }
    case 'failed': {
      if (result.error.code === '23505') {
        // Someone else added the same Spotify profile between the read and the insert: that artist is the one to use.
        const { data: raced } = await existing()
        if (raced) return { ok: true, id: raced.id as string, undo: keep }
      }
      const mapped = entityWriteError(result.error)
      if (mapped.status === 500) console.error('Error creating the artist of a goal:', result.error)
      return refuse(mapped.status, mapped.message)
    }
  }
}
