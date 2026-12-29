import { adminReply, permissionSession } from '@/lib/admin-session.server'
import type { DirectoryArtist } from '@/lib/artist-directory'
import { showsBilledOn } from '@/lib/artist-identity-match'

// MAINT-18 (18D, decision 8): every artist identity with show and release counts, for Artist Management. Whoever
// may manage artists, checked on the server. It reads with that person's own session, so row-level security applies as it does
// everywhere else; a count that cannot be read comes back null, never zero. Nothing is written.

const COLUMNS = 'id, slug, artist_name, disambiguation, spotify_id, spotify_url, apple_music_artist_id, apple_music_url, soundcloud_url, spotify_absent, apple_music_absent, soundcloud_absent, image_url, is_active, created_at'
const PAGE = 1000
const MAX_PAGES = 20

type Row = Omit<DirectoryArtist, 'show_count' | 'release_count'> & { show_lineup?: { show_id: string }[] | null; releases?: { count: number }[] | null }
const countOf = (value: { count: number }[] | null | undefined) => (Array.isArray(value) && value[0] ? Number(value[0].count) : null)

export async function GET() {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const { supabase } = session

    const rows: Row[] = []
    let counts = true
    for (let page = 0; page < MAX_PAGES; page++) {
      const range = [page * PAGE, page * PAGE + PAGE - 1] as const
      const select = counts ? `${COLUMNS}, show_lineup(show_id), releases(count)` : COLUMNS
      const { data, error } = await supabase.from('artists').select(select).order('artist_name', { ascending: true }).order('id', { ascending: true }).range(...range)
      if (error) {
        // The counts are the only optional part: list the artists without them rather than showing a zero.
        if (counts && page === 0) { counts = false; page = -1; continue }
        console.error('Error reading the artist directory:', error.code ?? 'unknown')
        return adminReply({ error: 'Could not load artists' }, 500)
      }
      const batch = (data ?? []) as unknown as Row[]
      rows.push(...batch)
      if (batch.length < PAGE) break
    }
    const artists: DirectoryArtist[] = rows.map(({ show_lineup, releases, ...artist }) => ({
      ...artist,
      show_count: counts && Array.isArray(show_lineup) ? showsBilledOn(show_lineup) : null,
      release_count: counts ? countOf(releases) : null,
    }))
    return adminReply({ artists, counts })
  } catch (error) {
    console.error('Error in GET /api/artists/directory:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
