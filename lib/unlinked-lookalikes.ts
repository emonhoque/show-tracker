import type { SupabaseClient } from '@supabase/supabase-js'
import { similarNames } from '@/lib/show-import/review'

// MAINT-18 (decision 13, B-91): an informational hint, never a block and never a merge. When a Spotify artist is about
// to be tracked, an existing artist with a similar name but no Spotify link may be the same act; tracking would create
// a second identity next to it. This finds those artists so the person can look first. A failed read gives no hint.

export interface LookalikeArtist { id: string; slug: string | null; artist_name: string; disambiguation: string | null }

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

export const lookalikesFor = (unlinked: readonly LookalikeArtist[], spotifyName: string): LookalikeArtist[] =>
  spotifyName.trim() ? unlinked.filter((artist) => similarNames(artist.artist_name, spotifyName)).slice(0, LIMIT) : []
