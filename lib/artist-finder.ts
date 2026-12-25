// What the artist finder lists (components/artists/ArtistFinder.tsx). Pure and client-safe.
import type { SpotifyCandidate } from '@/lib/spotify-suggestions'

export interface KnownArtist { id: string; artist_name: string; disambiguation: string | null; image_url: string | null; spotify_id: string | null; lineup_count?: number }

/** The most of our own matches shown at once. */
const SHOWN = 8
const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')

/** The same name first, then names that start with the words, then the rest, each A to Z. */
export function rankByName<T extends { artist_name: string }>(artists: readonly T[], term: string): T[] {
  const wanted = plain(term)
  const rank = (name: string) => (name === wanted ? 0 : name.startsWith(wanted) ? 1 : 2)
  return artists.map((artist) => ({ artist, name: plain(artist.artist_name) }))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, 'en-US'))
    .map(({ artist }) => artist)
}

/**
 * Artists already in Show Tracker, then the Spotify artists that are not. A Spotify profile Show Tracker holds is an existing artist,
 * possibly under another name, so it is listed once, with ours, and never offered as a new one.
 */
export function finderResults(own: readonly KnownArtist[], candidates: readonly SpotifyCandidate[], term: string): { local: KnownArtist[]; fresh: SpotifyCandidate[] } {
  const ranked = rankByName(own, term).slice(0, SHOWN)
  const local = [...ranked]
  const fresh: SpotifyCandidate[] = []
  for (const candidate of candidates) {
    const known = candidate.show_tracker
    const mine = own.find((artist) => artist.id === known?.id || artist.spotify_id === candidate.id)
    if (mine) { if (!local.includes(mine)) local.push(mine) }
    else if (known) local.push({ id: known.id, artist_name: known.artist_name, disambiguation: null, image_url: candidate.image_url, spotify_id: candidate.id })
    else fresh.push(candidate)
  }
  return { local, fresh }
}
