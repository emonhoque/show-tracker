// "Artists you've seen here" on a venue page (FT-0377): the artists the viewer actually saw at the shows they attended there, by
// their own Artists Seen and the normalized lineup, exactly as Recap and Goals count them. Pure. The caller passes the viewer's own
// selections only; nobody else's are needed and none are returned.

import { artistsAtShow, entriesSeen, type Selections } from '@/lib/artist-attendance'
import type { StatisticsLineupRow } from '@/lib/statistics-read'
import type { ShowArtist } from '@/lib/types'

export interface ArtistSeenHere {
  key: string
  /** Null for a billed name that is not linked to an artist. */
  id: string | null
  slug: string | null
  name: string
  image: string | null
  /** How many of the viewer's shows here. */
  shows: number
}

/** `attended` is oldest first. Most often seen first, then most recently seen, then in lineup order. */
export function artistsSeenHere(
  attended: ReadonlyArray<{ id: string; show_artists?: readonly ShowArtist[] }>,
  lineups: ReadonlyMap<string, readonly StatisticsLineupRow[]>,
  selections: Selections,
): ArtistSeenHere[] {
  const found = new Map<string, ArtistSeenHere & { last: number }>()
  attended.forEach((show, index) => {
    for (const artist of artistsAtShow(entriesSeen(lineups.get(show.id) ?? [], selections.get(show.id)))) {
      const billed = artist.artistId ? show.show_artists?.find((entry) => entry.artist_id === artist.artistId) : undefined
      const known = found.get(artist.key)
      // The newest show's lineup has the last word on the name; the address and artwork are the artist's current ones on every show.
      found.set(artist.key, {
        key: artist.key, id: artist.artistId, name: artist.name, slug: billed?.artist_slug ?? known?.slug ?? null, image: billed?.image_url ?? known?.image ?? null,
        shows: (known?.shows ?? 0) + 1, last: index,
      })
    }
  })
  return [...found.values()]
    .sort((a, b) => b.shows - a.shows || b.last - a.last)
    .map(({ key, id, slug, name, image, shows }) => ({ key, id, slug, name, image, shows }))
}
