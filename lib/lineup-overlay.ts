// MAINT-18 (18C, decision 6): present a lineup with the CURRENT Spotify identity and artwork of the artist each entry
// links to. A saved lineup keeps a copy of those fields (shows.show_artists); nothing updates the copy when the artist is
// linked to Spotify or its artwork is refreshed later. Overlaying at read time fixes what is shown without rewriting any
// stored history. The billed name, position, entry order, artist id and every unlinked entry are never changed.
import { isSpotifyArtistUrl, isTrustedArtworkUrl } from '@/lib/entities'

export interface LineupArtistFields { artist_name?: string | null; slug?: string | null; spotify_id: string | null; spotify_url: string | null; image_url: string | null }
type Entry = Record<string, unknown> & { artist_id?: string | null }

/**
 * `artists` holds the current rows of the linked artists that could be read. An entry whose artist is not in the map
 * (unlinked, or the read failed) keeps its stored copy untouched. Values are shaped like the stored copy: Spotify
 * fields are empty strings when absent, and image_url is omitted when the artist has no trusted artwork.
 */
export function overlayLineup<T extends Entry>(lineup: readonly T[], artists: ReadonlyMap<string, LineupArtistFields>): T[] {
  return lineup.map((entry) => {
    const artist = typeof entry.artist_id === 'string' ? artists.get(entry.artist_id) : undefined
    if (!artist) return entry
    const { image_url: _stored, ...rest } = entry
    void _stored
    return {
      ...rest,
      spotify_id: artist.spotify_id ?? '',
      spotify_url: isSpotifyArtistUrl(artist.spotify_url) ? artist.spotify_url : '',
      ...(isTrustedArtworkUrl(artist.image_url) ? { image_url: artist.image_url } : {}),
      ...(artist.slug ? { artist_slug: artist.slug } : {}),
      ...(artist.artist_name && artist.artist_name !== entry.artist ? { artist_name: artist.artist_name } : {}),
    } as unknown as T
  })
}
