import type { SupabaseClient } from '@supabase/supabase-js'
import { identityTier, type IdentityTier } from '@/lib/artist-identity-match'

// MAINT-18 (decision 13, B-91): an informational hint, never a block and never a merge. When a Spotify artist is about
// to be tracked, an existing artist with the same or a close name but no Spotify link may be the same act; tracking would
// create a second identity next to it. This finds those artists so the person can look first. A failed read gives no hint.
// WP-02 (G-50): built on the one matching rule (lib/artist-identity-match.ts), not the importer's looser `similarNames`, so
// "Chozen" no longer flags "Cho$en" or "The Chosen". The guard, not this hint, is what asks for a choice.

export interface LookalikeArtist { id: string; slug: string | null; artist_name: string; disambiguation: string | null; tier?: IdentityTier }

const LIMIT = 3
const SCAN = 500

/** One read of the artists that have no Spotify link (a small set), reused for every name in a request. */
export async function readUnlinkedArtists(supabase: SupabaseClient): Promise<LookalikeArtist[]> {
  const { data, error } = await supabase
    .from('artists').select('id, slug, artist_name, disambiguation').is('spotify_id', null).limit(SCAN)
  if (error) {
    console.error('Error reading unlinked artists:', error.code ?? 'unexpected')
    return []
  }
  return (data ?? []) as LookalikeArtist[]
}

export function lookalikesFor(unlinked: readonly LookalikeArtist[], spotifyName: string): LookalikeArtist[] {
  if (!spotifyName.trim()) return []
  const found: LookalikeArtist[] = []
  for (const artist of unlinked) {
    const tier = identityTier(artist.artist_name, spotifyName)
    if (tier) found.push({ ...artist, tier })
  }
  return [...found.filter((a) => a.tier === 'same_name'), ...found.filter((a) => a.tier === 'close_name')].slice(0, LIMIT)
}
